import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdtemp,readdir,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {launch} from './monitor.mjs'

async function stop(s){
 if(s?.listening){
  const done=once(s,'close')
  s.close()
  s.closeAllConnections()
  await done
 }
}

async function waitDone(base){
 for(let i=0;i<60;i++){
  const data=await (await fetch(base+'plugins/state')).json()
  if(!data.activeJob)return data
  await new Promise(r=>setTimeout(r,25))
 }
 throw Error('Plugin job did not finish in time')
}

test('plugins UI, strict guards, 1-click SHA-256 install, publish detection and uninstall',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-plugins-'))
 const payload=Buffer.from('mock-cloudflared-binary-payload-v1')
 const sha256=createHash('sha256').update(payload).digest('hex')
 let serveBad=false
 const dl=createServer((req,res)=>{
  const data=serveBad?Buffer.from('tampered-binary'):payload
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':data.length})
  res.end(data)
 })
 dl.listen(0,'127.0.0.1')
 await once(dl,'listening')
 const dlUrl='http://127.0.0.1:'+dl.address().port+'/cloudflared-windows-amd64.exe'
 const binaryName=process.platform==='win32'?'cloudflared.exe':'cloudflared'
 let srv
 try{
  srv=launch(0,undefined,root,undefined,undefined,undefined,{
   plugins:{
    findSystem:()=>null,
    execFn:async(file,args)=>{
     assert.deepEqual(args,['--version'])
     const info=await stat(file)
     assert.equal(info.size,payload.length)
     return {stdout:'cloudflared version 2026.11.0 (test)',stderr:''}
    },
    downloads:{cloudflared:{url:dlUrl,sha256,filename:'cloudflared.exe',maxBytes:1024*1024}}
   }
  })
  await once(srv,'listening')
  const origin='http://127.0.0.1:'+srv.address().port
  const base=origin+srv.localPath
  for(const f of ['plugins.html','plugins.js','plugins.css']){
   const r=await fetch(base+f)
   assert.equal(r.status,200,f)
  }
  assert.equal((await fetch(origin+'/plugins/state')).status,404)

  const post=(action,data,headers={})=>fetch(base+'plugins/'+action,{
   method:'POST',
   headers:{origin,'X-Pocket-Node':'plugins',...headers},
   body:JSON.stringify(data)
  })
  assert.equal((await post('install',{id:'cloudflared',confirm:true},{origin:'https://evil.example'})).status,403)
  assert.equal((await post('install',{id:'cloudflared',confirm:true},{'X-Pocket-Node':'wrong'})).status,403)
  assert.equal((await post('install',{id:'cloudflared'})).status,400)

  // Tampered payload must be rejected by SHA-256 and cleaned up.
  serveBad=true
  assert.equal((await post('install',{id:'cloudflared',confirm:true})).status,200)
  let st=await waitDone(base)
  let cf=st.plugins.find(p=>p.id==='cloudflared')
  assert.equal(cf.installed,false)
  assert.equal(cf.lastResult.phase,'Failed')
  assert.match(cf.lastResult.message,/SHA-256/)
  assert.deepEqual(await readdir(join(root,'plugins','cloudflared')),[])

  // Valid 1-click install should verify SHA-256, run --version, and unlock Public hosting immediately.
  serveBad=false
  assert.equal((await post('install',{id:'cloudflared',confirm:true})).status,200)
  st=await waitDone(base)
  cf=st.plugins.find(p=>p.id==='cloudflared')
  assert.equal(cf.installed,true)
  assert.equal(cf.source,'plugin')
  assert.equal(cf.uninstallable,true)
  assert.match(cf.detectedVersion,/2026\.11\.0/)
  assert.deepEqual(await readdir(join(root,'plugins','cloudflared')),[binaryName])

  const pub=await (await fetch(base+'publish/state')).json()
  assert.equal(pub.installed,true)

  assert.equal((await post('verify',{id:'cloudflared'})).status,200)
  assert.equal((await post('uninstall',{id:'cloudflared'})).status,200)
  const after=await (await fetch(base+'plugins/state')).json()
  assert.equal(after.plugins.find(p=>p.id==='cloudflared').installed,false)
  assert.equal((await (await fetch(base+'publish/state')).json()).installed,false)

  const sec=await (await fetch(base+'security/state')).json()
  assert.ok(sec.events.some(e=>e.event==='plugins install'&&e.outcome==='ok'))
 }finally{
  await stop(srv)
  await stop(dl)
  await rm(root,{recursive:true,force:true})
 }
})

test('plugins cancel cleans up partial download and uninstall blocks while tunnel is active',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-plugins-cancel-'))
 let releaseStream
 const dl=createServer((req,res)=>{
  res.writeHead(200,{'Content-Type':'application/octet-stream'})
  res.write('chunk-1')
  releaseStream=()=>res.end()
 })
 dl.listen(0,'127.0.0.1')
 await once(dl,'listening')
 const dlUrl='http://127.0.0.1:'+dl.address().port+'/cloudflared-windows-amd64.exe'
 let publishing=false,srv
 try{
  srv=launch(0,undefined,root,undefined,undefined,undefined,{
   plugins:{
    findSystem:()=>null,
    isPublishing:()=>publishing,
    downloads:{cloudflared:{url:dlUrl,sha256:'0'.repeat(64),filename:'cloudflared.exe',maxBytes:1024*1024}}
   }
  })
  await once(srv,'listening')
  const origin='http://127.0.0.1:'+srv.address().port,base=origin+srv.localPath
  const post=(action,data)=>fetch(base+'plugins/'+action,{method:'POST',headers:{origin,'X-Pocket-Node':'plugins'},body:JSON.stringify(data)})
  assert.equal((await post('install',{id:'cloudflared',confirm:true})).status,200)
  await new Promise(r=>setTimeout(r,50))
  assert.equal((await post('cancel',{})).status,200)
  releaseStream?.()
  const st=await waitDone(base)
  assert.equal(st.plugins.find(p=>p.id==='cloudflared').lastResult.phase,'Cancelled')
  assert.deepEqual(await readdir(join(root,'plugins','cloudflared')),[])

  // Uninstall protection while public tunnel is running.
  publishing=true
  assert.equal((await post('uninstall',{id:'cloudflared'})).status,409)
 }finally{
  releaseStream?.()
  await stop(srv)
  await stop(dl)
  await rm(root,{recursive:true,force:true})
 }
})
