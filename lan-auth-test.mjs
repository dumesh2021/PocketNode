import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import https from 'node:https'
import tls from 'node:tls'
import {X509Certificate} from 'node:crypto'
import {launch} from './monitor.mjs'

const ip='127.0.0.1'
const interfaces=()=>[{name:'Test loopback LAN',ip,mask:'255.0.0.0'}]
test('LAN HTTP sites are listed and mutation is blocked; HTTPS supports pinned TLS and OTP', async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pn-lan-auth-'))
 const siteRoot=join(dir,'site')
 await mkdir(siteRoot)
 await writeFile(join(siteRoot,'index.html'),'<h1>Private LAN site</h1>')
 let delivered=''
 const send=async(url,options)=>{
  delivered=typeof options.body==='string'?JSON.parse(options.body).text:options.body.get('Body')
  return {}
 }
 const server=launch(0,interfaces,join(dir,'data'),undefined,undefined,send)
 await once(server,'listening')
 t.after(async()=>{server.close();server.closeAllConnections();await rm(dir,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+server.address().port,base=origin+server.localPath
 async function admin(path,data,expected=200){
  const r=await fetch(base+path,data===undefined?{}:{method:'POST',headers:{origin,'x-pocket-node':path.split('/')[0]},body:JSON.stringify(data)})
  const value=await r.json();assert.equal(r.status,expected,JSON.stringify(value));return value
 }
 await admin('database/create',{name:'Users'})
 let {sites:[site]}=await admin('hosting/start',{root:siteRoot,mode:'lan',ip})
 let {sites:[auth]}=await admin('auth/state')
 assert.equal(auth.mode,'lan-http');assert.equal(auth.supported,false);assert.ok(auth.reason)
 const config={required:true,database:'Users',slot:'email',provider:'resend',from:'owner@example.org',secret:'fixture-secret'}
 await admin('auth/save',{...config,id:auth.id},409)
 assert.equal((await fetch(site.url)).status,200)
 await admin('hosting/stop',{port:site.port})
 ;({sites:[site]}=await admin('hosting/start',{root:siteRoot,mode:'lan',ip,tls:true}))
 ;({sites:[auth]}=await admin('auth/state'))
 assert.equal(auth.mode,'lan-https');assert.equal(auth.supported,true);assert.equal(auth.fingerprint,site.fingerprint)
 assert.match(site.url,/^https:/)
 assert.ok(site.certExpires>Date.now())
 assert.ok(!JSON.stringify(site).includes('PRIVATE KEY'))
 // First connect with no application payload, verify the admin fingerprint, then pin that certificate.
 const cert=await new Promise((resolve,reject)=>{
  const socket=tls.connect({host:ip,port:site.port,rejectUnauthorized:false},()=>{
   try{const peer=socket.getPeerCertificate();assert.equal(peer.fingerprint256,auth.fingerprint);resolve(new X509Certificate(peer.raw).toString())}
   catch(e){reject(e)}finally{socket.end()}
  })
  socket.once('error',reject)
 })
 await admin('auth/save',{...config,id:auth.id,slot:'google',client:'123-test.apps.googleusercontent.com'},409)
 await admin('auth/save',{...config,id:auth.id,required:false})
 await admin('auth/protect',{id:auth.id},409)
 const address=site.url.replace(/\/$/,'')
 function request(path,data,cookie='',requestOrigin=address){
  return new Promise((resolve,reject)=>{
   const req=https.request(address+path,{agent:false,ca:cert,method:data===undefined?'GET':'POST',headers:{origin:requestOrigin,cookie,'x-pocket-node':'login',...(data===undefined?{}:{'content-type':'application/json','content-length':Buffer.byteLength(JSON.stringify(data))})}},res=>{
    let body='';res.setEncoding('utf8');res.on('data',c=>body+=c)
    res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}))
   })
   req.once('error',reject);req.end(data===undefined?undefined:JSON.stringify(data))
  })
 }
 assert.equal((await request('/')).status,200)
 const methods=JSON.parse((await request('/_pn/methods')).body)
 assert.deepEqual(methods,{google:false,names:['email']})
 assert.equal((await request('/_pn/challenge',{})).status,400)
 assert.equal((await request('/_pn/authorize',{key:'github'})).status,400)
 assert.equal((await request('/_pn/send',{key:'email',to:'visitor@example.org'},'','http://evil.test')).status,403)
 const sent=await request('/_pn/send',{key:'email',to:'visitor@example.org'})
 assert.equal(sent.status,200,sent.body)
 assert.match(sent.headers['set-cookie'][0],/^__Host-pn/)
 assert.match(sent.headers['set-cookie'][0],/; Secure/)
 const code=delivered.match(/\d{6}/)[0]
 const verified=await request('/_pn/verify',{code},sent.headers['set-cookie'][0].split(';')[0])
 assert.equal(verified.status,200,verified.body)
 const session=verified.headers['set-cookie'][0].split(';')[0]
 assert.match(verified.headers['set-cookie'][0],/; Secure/)
 assert.equal(JSON.parse((await request('/_pn/session',undefined,session)).body).user.provider,'email')
 assert.equal((await request('/',undefined,session)).status,200)
 assert.equal((await request('/')).status,200)
 const protectedState=(await admin('auth/protect',{id:auth.id})).sites[0]
 assert.equal(protectedState.config.required,true)
 assert.equal((await request('/')).status,302)
 const restarted=(await admin('hosting/restart',{port:site.port})).sites[0]
 assert.equal(restarted.fingerprint,site.fingerprint)
 assert.equal((await request('/',undefined,session)).status,200)
 await admin('auth/revoke',{id:auth.id})
 assert.equal((await request('/',undefined,session)).status,302)
 await admin('hosting/stop',{port:site.port})
 await admin('hosting/start',{root:siteRoot,mode:'lan',ip},400)
 assert.equal((await admin('auth/state')).sites.length,0)
})
