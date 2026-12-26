import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,readFile,writeFile,readdir,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {request,createServer} from 'node:http'
import {cachedProbe,createSampler} from './telemetry.mjs'
import {drives} from './engine.mjs'
import {byteRange,transferBudget} from './transfer.mjs'
import {launch} from './monitor.mjs'
import {listenDashboard} from './dashboard-port.mjs'

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(fn,timeout=6000){
 const end=Date.now()+timeout
 while(Date.now()<end){const v=await fn();if(v)return v;await sleep(25)}
 throw Error('Condition not reached before deadline')
}
async function close(server){if(server.listening){const end=once(server,'close');server.close();server.closeAllConnections();await end}}
async function admin(server){
 if(!server.listening)await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port,base=origin+server.localPath
 const call=(route,data)=>fetch(base+route,data===undefined?{}:{method:'POST',headers:{origin,'X-Pocket-Node':route.split('/')[0]},body:JSON.stringify(data)})
 return {origin,base,call}
}
test('telemetry probes coalesce concurrent calls, cache expensive scans and bound drive concurrency',async()=>{
 let now=0,calls=0,release
 const probe=cachedProbe(()=>{calls++;return new Promise(r=>{release=r})},{ttl:100,wait:50,initial:[],now:()=>now})
 const first=Array.from({length:12},()=>probe.read());await until(()=>release)
 assert.equal(calls,1);release(['first']);assert.deepEqual(await Promise.all(first),Array.from({length:12},()=>['first']))
 now=99;assert.deepEqual(await probe.read(),['first']);assert.equal(calls,1)
 now=100;assert.deepEqual(await probe.read(),['first']);await until(()=>calls===2);release(['second']);await until(()=>!probe.status().pending)
 assert.deepEqual(await probe.read(),['second'])
 let active=0,peak=0
 const rows=await drives(Array.from({length:26},(_,i)=>String(i)),async()=>{active++;peak=Math.max(peak,active);await sleep(2);active--;return {blocks:100,bsize:1,bavail:50}})
 assert.equal(rows.length,26);assert.equal(peak,4)
 let diskCalls=0,netCalls=0
 const sampler=createSampler({disk:async()=>{diskCalls++;return rows},network:async()=>{netCalls++;return {rx:1,tx:2}}})
 await Promise.all(Array.from({length:20},()=>sampler.read()))
 assert.equal(diskCalls,1);assert.equal(netCalls,1)
})
test('transfer budget rejects excess operations and releases slots after errors; byte ranges validate',async()=>{
 const budget=transferBudget({reads:1,writes:1});let release
 const reading=budget.run(false,()=>new Promise(r=>{release=r}))
 await assert.rejects(budget.run(false,async()=>{}),/Transfer limit/)
 await assert.rejects(budget.run(true,async()=>{throw Error('failure')}),/failure/)
 release();await reading;await budget.run(true,async()=>{})
 assert.deepEqual(budget.status(),{activeReads:0,activeWrites:0,completed:2,failed:1,rejected:1,readLimit:1,writeLimit:1})
 const stat={size:100,mtimeMs:1,ctimeMs:2,ino:3,dev:4}
 assert.equal(byteRange('bytes=-10',null,stat).start,90)
 assert.equal(byteRange('bytes=10-20',null,stat).status,206)
 assert.equal(byteRange('bytes=0-9007199254740992',null,stat).status,416)
 assert.equal(byteRange('bytes=-0',null,stat).status,416)
 assert.equal(byteRange('bytes=2-3','"old"',stat).status,200)
})
test('large cloud download ranges, upload cancellation and no overwrite, local diagnostics and network loss',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-reliability-')),shared=join(root,'shared'),data=join(root,'data')
 await mkdir(shared)
 let online=true
 const server=launch(0,()=>online?[{name:'Fixture',ip:'127.0.0.1',mask:'255.0.0.0'}]:[],data,undefined,undefined,undefined,{networkCheckMs:120})
 t.after(async()=>{await close(server);await rm(root,{force:true,recursive:true})})
 const {base,origin,call}=await admin(server)
 assert.equal((await call('cloud/select',{path:shared})).status,200)
 const bytes=Buffer.alloc(8*1024*1024,42)
 const upload=(name,body)=>fetch(base+'cloud/upload?name='+encodeURIComponent(name),{method:'POST',headers:{origin},body})
 assert.equal((await upload('large.bin',bytes)).status,200)
 const location=base+'cloud/download?path=large.bin'
 let response=await fetch(location,{headers:{range:'bytes=1048576-2097151'}})
 assert.equal(response.status,206);assert.equal(response.headers.get('content-range'),'bytes 1048576-2097151/'+bytes.length)
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes.subarray(1048576,2097152))
 const etag=response.headers.get('etag')
 response=await fetch(location,{headers:{range:'bytes=-32','if-range':etag}})
 assert.equal(response.status,206);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes.subarray(-32))
 response=await fetch(location,{method:'HEAD',headers:{range:'bytes=0-1','if-range':'"changed"'}})
 assert.equal(response.status,200);assert.equal(Number(response.headers.get('content-length')),bytes.length)
 response=await fetch(location,{headers:{range:'bytes=999999999-'}});assert.equal(response.status,416)
 // Half-open upload never appears as a final file; disconnect releases its slot.
 const req=request(base+'cloud/upload?name=interrupted.bin',{method:'POST',headers:{origin,'content-length':1048576}})
 req.on('error',()=>{});req.write(Buffer.alloc(65536))
 await until(async()=> (await readdir(shared)).some(n=>n.startsWith('.pn-upload-')))
 assert.equal((await (await call('cloud/list')).json()).some(x=>x.name==='interrupted.bin'),false)
 req.destroy()
 await until(async()=> !(await readdir(shared)).some(n=>n.startsWith('.pn-upload-')))
 assert.equal((await readdir(shared)).includes('interrupted.bin'),false)
 assert.equal((await upload('interrupted.bin',Buffer.from('retry'))).status,200)
 const simultaneous=await Promise.all([upload('race.bin',Buffer.from('a')),upload('race.bin',Buffer.from('b'))])
 assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409])
 assert.ok(['a','b'].includes(await readFile(join(shared,'race.bin'),'utf8')))
 assert.equal((await upload('large.bin',Buffer.from('overwrite'))).status,409)
 assert.equal((await lstat(join(shared,'large.bin'))).size,bytes.length)
 assert.equal((await call('cloud/start',{ip:'127.0.0.1',write:true})).status,200)
 const share=(await (await call('cloud/state')).json()).share
 online=false
 const lost=await until(async()=>{const s=await (await call('cloud/state')).json();return !s.share&&s})
 assert.match(lost.notice,/Network address lost/);assert.equal(lost.devices.length,0)
 assert.equal((await call('diagnostics.html')).status,200)
 const diag=await (await call('diagnostics')).json()
 assert.equal(diag.cloud.activeWrites,0);assert.ok(diag.cloud.completed>=4);assert.ok(diag.cloud.failed>=1);assert.equal(diag.cloud.sharing,false)
 assert.ok(diag.sample.process.rss>0);assert.ok(!JSON.stringify(diag).includes(share.password))
})
test('backend recovery stops if its original port is occupied and leaves unrelated listener alone',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-recovery-')),project=join(root,'project'),data=join(root,'data')
 await mkdir(project);await writeFile(join(project,'package.json'),'{"main":"index.js","type":"module"}')
 await writeFile(join(project,'index.js'),`import {createServer} from 'node:http'
 import {existsSync,writeFileSync} from 'node:fs'
 const marker=name=>new URL(name,import.meta.url)
 const server=createServer((q,r)=>r.end('managed')).listen(Number(process.env.PORT),'127.0.0.1')
 const timer=setInterval(()=>{
  if(!existsSync(marker('release')))return
  clearInterval(timer)
  server.close(()=>{writeFileSync(marker('released'),'ok');setInterval(()=>{if(existsSync(marker('crash')))process.exit(2)},25)})
 },25)`)
 const server=launch(0,undefined,data);let other
 t.after(async()=>{if(other)await close(other);await close(server);await rm(root,{force:true,recursive:true})})
 const {call}=await admin(server)
 assert.equal((await call('backend/start',{root:project,worker:true,auto:true,trusted:true})).status,200)
 const running=await until(async()=>{const s=await (await call('backend/state')).json();return s.url&&s},20000)
 await writeFile(join(project,'release'),'go')
 await until(async()=>{try{return await lstat(join(project,'released'))}catch{return false}},20000)
 other=createServer((q,r)=>r.end('unrelated'));other.listen(running.port,'127.0.0.1');await once(other,'listening')
 await writeFile(join(project,'crash'),'go')
 const blocked=await until(async()=>{const s=await (await call('backend/state')).json();return s.phase==='Recovery blocked'&&s},20000)
 assert.equal(blocked.active,false);assert.equal(blocked.url,null)
 assert.equal(await (await fetch('http://127.0.0.1:'+running.port)).text(),'unrelated')
 assert.equal((await (await call('hosting/state')).json()).backend,null)
})
test('dashboard port fallback restores remembered sites only from successful listener',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-fallback-')),site=join(root,'site'),data=join(root,'data')
 await mkdir(site);await writeFile(join(site,'index.html'),'fixture')
 const first=launch(0,undefined,data);let second,occupied
 t.after(async()=>{if(second)await close(second);if(occupied)await close(occupied);await close(first);await rm(root,{force:true,recursive:true})})
 const a=await admin(first)
 const {sites:[saved]}=await (await a.call('hosting/start',{root:site,remember:true})).json()
 await close(first)
 occupied=createServer((q,r)=>r.end('occupied'));occupied.listen(0,'127.0.0.1');await once(occupied,'listening')
 second=await listenDashboard(port=>launch(port,undefined,data),occupied.address().port)
 const b=await admin(second)
 const state=await until(async()=>{const s=await (await b.call('hosting/state')).json();return !s.restoring&&s})
 assert.equal(state.sites.length,1);assert.equal(state.sites[0].url,saved.url);assert.equal(state.restoreFailures.length,0)
 assert.equal(await (await fetch(saved.url)).text(),'fixture')
})
