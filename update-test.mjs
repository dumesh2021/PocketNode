import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import https from 'node:https'
import {PassThrough} from 'node:stream'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {launch} from './monitor.mjs'
import {desktop} from './desktop.mjs'
import {identity} from './identity.mjs'

const ip='127.0.0.1',interfaces=()=>[{name:'Fixture LAN',ip,mask:'255.0.0.0'}]
async function occupied(t){
 const other=createServer((req,res)=>res.end('existing process'))
 other.listen(0,ip);await once(other,'listening')
 t.after(()=>{other.close();other.closeAllConnections()})
 return other.address().port
}
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'pn14-'))
 const siteRoot=join(dir,'site');await mkdir(siteRoot)
 await writeFile(join(siteRoot,'index.html'),'<h1>Test site</h1>')
 const server=launch(0,interfaces,join(dir,'data'))
 await once(server,'listening')
 t.after(async()=>{server.close();server.closeAllConnections();await rm(dir,{recursive:true,force:true})})
 const origin='http://'+ip+':'+server.address().port,base=origin+server.localPath
 async function admin(path,data,expected=200){
  const res=await fetch(base+path,data===undefined?{}:{method:'POST',headers:{origin,'x-pocket-node':path.split('/')[0]},body:JSON.stringify(data)})
  const result=await res.json();assert.equal(res.status,expected,JSON.stringify(result));return result
 }
 return {dir,siteRoot,admin}
}
test('desktop dashboard automatically avoids an occupied port without killing its owner',async t=>{
 const port=await occupied(t)
 const input=new PassThrough()
 const server=await desktop(input,port)
 t.after(()=>{input.end();server.close();server.closeAllConnections()})
 assert.notEqual(server.address().port,port)
 assert.equal(await(await fetch('http://'+ip+':'+port)).text(),'existing process')
 assert.equal((await fetch('http://'+ip+':'+server.address().port+server.localPath)).status,200)
 const closed=once(server,'close');input.write('shutdown\n');await closed
})
test('site manual port remains strict unless auto-fallback is explicitly selected',async t=>{
 const port=await occupied(t),{siteRoot,admin}=await fixture(t)
 await admin('hosting/start',{root:siteRoot,port},409)
 const {sites:[site]}=await admin('hosting/start',{root:siteRoot,port,autoPort:true})
 assert.equal(site.requestedPort,port);assert.notEqual(site.port,port)
 assert.equal((await fetch(site.url)).status,200)
 assert.equal(await(await fetch('http://'+ip+':'+port)).text(),'existing process')
})
test('imported LAN PEM matches its hostname and key; trusted client and reserved host work',async t=>{
 const {dir,siteRoot,admin}=await fixture(t)
 const hostname='pocket.example.test',pem=identity(ip,hostname),wrong=identity(ip)
 const certPath=join(dir,'cert.pem'),keyPath=join(dir,'key.pem'),badKey=join(dir,'wrong.pem')
 await writeFile(certPath,pem.cert)
 await writeFile(keyPath,pem.key)
 await writeFile(badKey,wrong.key)
 const data={root:siteRoot,mode:'lan',ip,tls:true,tlsSource:'import',hostname,certPath,keyPath}
 await admin('hosting/start',{...data,hostname:'wrong.example.test'},400)
 await admin('hosting/start',{...data,keyPath:badKey},400)
 const nested=join(siteRoot,'key.pem');await writeFile(nested,pem.key)
 await admin('hosting/start',{...data,keyPath:nested},400)
 const {sites:[site]}=await admin('hosting/start',data)
 assert.equal(site.tlsSource,'import');assert.equal(site.fingerprint,pem.fingerprint)
 assert.equal(site.url,'https://'+hostname+':'+site.port+'/')
 assert.ok(!JSON.stringify(site).includes('PRIVATE KEY'));assert.ok(!JSON.stringify(site).includes(keyPath))
 const get=(host=hostname)=>new Promise((resolve,reject)=>{
  const req=https.request(site.url,{ca:pem.cert,agent:false,lookup:(h,o,cb)=>o.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4),headers:{host:host+':'+site.port}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))})
  req.once('error',reject);req.end()
 })
 // Explicit test trust for this fixture only. Self-signed is never claimed publicly trusted.
 assert.equal(await get(),200)
 assert.equal(await get(ip),404)
 assert.equal((await admin('auth/state')).sites[0].tlsSource,'import')
 await admin('hosting/restart',{port:site.port})
 assert.equal(await get(),200)
})
