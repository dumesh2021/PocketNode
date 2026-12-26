import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import https from 'node:https'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {launch} from './monitor.mjs'
import {identity} from './identity.mjs'

const ip='127.0.0.1',interfaces=()=>[{name:'Fixture LAN',ip,mask:'255.0.0.0'}]
async function prepare(t){
 const dir=await mkdtemp(join(tmpdir(),'pn18-')),root=join(dir,'site'),backend=join(dir,'backend'),data=join(dir,'data'),servers=[]
 await mkdir(root);await mkdir(backend)
 await writeFile(join(root,'index.html'),'<h1>Test</h1>')
 await writeFile(join(backend,'package.json'),JSON.stringify({name:'fixture-api',type:'module',main:'server.mjs'}))
 await writeFile(join(backend,'server.mjs'),`import {createServer} from 'node:http'
 createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;res.setHeader('Content-Type','application/json');res.setHeader('Set-Cookie','backend=secret');res.setHeader('Access-Control-Allow-Origin','*');res.end(JSON.stringify({path:req.url,method:req.method,cookie:req.headers.cookie||null,host:req.headers.host,body,forwarded:req.headers['x-forwarded-host']||null}))}).listen(Number(process.env.PORT),'127.0.0.1')`)
 t.after(async()=>{for(const s of servers){if(s.listening)await close(s)}await rm(dir,{recursive:true,force:true})})
 async function close(server){const done=once(server,'close');server.close();server.closeAllConnections();await done}
 async function start(){
  const server=launch(0,interfaces,data);servers.push(server);await once(server,'listening')
  const origin='http://'+ip+':'+server.address().port,base=origin+server.localPath
  async function admin(route,data,expected=200){
   const r=await fetch(base+route,data===undefined?{}:{method:'POST',headers:{origin,'x-pocket-node':route.split('/')[0]},body:JSON.stringify(data)})
   const body=await r.json();assert.equal(r.status,expected,JSON.stringify(body));return body
  }
  return {server,admin,close:()=>close(server)}
 }
 return {dir,root,backend,data,start}
}
async function until(fn){
 for(let i=0;i<100;i++){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,30))}
 throw Error('Not ready')
}
test('local API proxy attaches only the managed backend, isolates cookies and blocks public/LAN/foreign origins',async t=>{
 const f=await prepare(t),{admin}=await f.start()
 const {sites:[site]}=await admin('hosting/start',{root:f.root,spa:true})
 assert.equal((await fetch(site.url+'api/test')).status,404)
 await admin('backend/start',{root:f.backend,trusted:true,worker:true})
 await until(async()=> (await admin('backend/state')).url)
 const target=(await admin('hosting/state')).backend
 await admin('hosting/proxy-enable',{port:site.port,backendId:'wrong',confirm:true},400)
 await admin('hosting/proxy-enable',{port:site.port,backendId:target.id,confirm:true})
 const origin=new URL(site.url).origin
 let response=await fetch(site.url+'api/test?q=1',{method:'POST',headers:{origin,'content-type':'text/plain',cookie:'pn=secret','x-forwarded-host':'fake'},body:'hello'})
 assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),null);assert.equal(response.headers.get('access-control-allow-origin'),null)
 assert.deepEqual(await response.json(),{path:'/api/test?q=1',method:'POST',cookie:null,host:'127.0.0.1:'+target.port,body:'hello',forwarded:null})
 response=await fetch(site.url+'api/test',{method:'POST',headers:{origin:'https://other.example'},body:'bad'});assert.equal(response.status,403)
 response=await fetch(site.url+'api/test',{headers:{'sec-fetch-site':'cross-site'}});assert.equal(response.status,403)
 const {sites}=await admin('publish/state');await admin('publish/start',{port:site.port,id:sites[0].id,kind:'quick',confirm:true},400)
 await admin('backend/stop',{})
 assert.equal((await fetch(site.url+'api/test')).status,503)
 await admin('backend/start',{root:f.backend,trusted:true,worker:true})
 await until(async()=> (await admin('backend/state')).url)
 assert.equal((await fetch(site.url+'api/test')).status,503)
 await admin('hosting/proxy-disable',{port:site.port})
 assert.equal((await fetch(site.url+'api/test')).status,404)
 await admin('backend/stop',{})
 // LAN proxy attachment is prohibited even with a running backend.
 const lanRoot=join(f.dir,'lan');await mkdir(lanRoot);await writeFile(join(lanRoot,'index.html'),'LAN')
 const lan=(await admin('hosting/start',{root:lanRoot,mode:'lan',ip})).sites.find(x=>x.lan)
 await admin('hosting/proxy-enable',{port:lan.port,backendId:target.id,confirm:true},400)
})
test('opt-in local site recovery keeps same address, fails closed on occupied port, stop forgets',async t=>{
 const f=await prepare(t),first=await f.start()
 await first.admin('hosting/start',{root:f.root,mode:'lan',ip,remember:true},400)
 const {sites:[site]}=await first.admin('hosting/start',{root:f.root,remember:true})
 assert.equal(site.remember,true);await first.close()
 const second=await f.start()
 const restored=await until(async()=>{const s=await second.admin('hosting/state');return !s.restoring?s.sites.find(x=>x.port===site.port):null})
 assert.equal(restored.url,site.url);assert.equal((await fetch(restored.url)).status,200)
 await second.close()
 const other=createServer((req,res)=>res.end('other'));other.listen(site.port,ip);await once(other,'listening')
 t.after(()=>{other.close();other.closeAllConnections()})
 const third=await f.start()
 const s=await until(async()=>{const x=await third.admin('hosting/state');return !x.restoring?x:null})
 assert.equal(s.sites.length,0);assert.equal(s.restoreFailures[0].port,site.port);assert.equal(await(await fetch(site.url)).text(),'other')
 await third.admin('hosting/forget-startup',{root:f.root});await third.close()
 await new Promise(r=>other.close(r))
 const fourth=await f.start()
 const empty=await until(async()=>{const x=await fourth.admin('hosting/state');return !x.restoring?x:null})
 assert.equal(empty.sites.length,0);assert.equal(empty.restoreFailures.length,0)
 const again=(await fourth.admin('hosting/start',{root:f.root,remember:true})).sites[0]
 await fourth.admin('hosting/stop',{port:again.port});await fourth.close()
 const fifth=await f.start();const result=await until(async()=>{const x=await fifth.admin('hosting/state');return !x.restoring?x:null})
 assert.equal(result.sites.length,0)
})
test('imported certificate reload validates replacement before swapping active TLS context',async t=>{
 const f=await prepare(t),{admin}=await f.start(),host='pocket.example.test'
 const a=identity(ip,host),b=identity(ip,host),certPath=join(f.dir,'cert.pem'),keyPath=join(f.dir,'key.pem')
 await writeFile(certPath,a.cert);await writeFile(keyPath,a.key)
 const {sites:[site]}=await admin('hosting/start',{root:f.root,mode:'lan',ip,tls:true,tlsSource:'import',hostname:host,certPath,keyPath})
 const fingerprint=ca=>new Promise((resolve,reject)=>{
  const req=https.request(site.url,{ca,agent:false,lookup:(h,o,cb)=>o.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4)},res=>{const fp=res.socket.getPeerCertificate().fingerprint256;res.resume();res.on('end',()=>resolve(fp))});req.on('error',reject);req.end()
 })
 assert.equal(await fingerprint(a.cert),a.fingerprint)
 await writeFile(certPath,b.cert)
 await admin('hosting/reload-tls',{port:site.port},400)
 assert.equal(await fingerprint(a.cert),a.fingerprint)
 await writeFile(keyPath,b.key)
 const result=await admin('hosting/reload-tls',{port:site.port})
 assert.equal(result.sites[0].fingerprint,b.fingerprint)
 assert.equal(await fingerprint(b.cert),b.fingerprint)
})
