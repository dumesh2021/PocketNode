import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm,symlink,link,utimes} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import https from 'node:https'
import {launch} from './monitor.mjs'
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=','base64')
test('pre-existing local and LAN files: previews, Unicode names, download headers, auth and isolation',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-gallery-'))
 const shared=join(root,'shared')
 await mkdir(shared);await mkdir(join(shared,'Albums'))
 const name="नमस्ते & photo's.png",path='Albums/'+name
 await writeFile(join(shared,'Albums',name),png)
 await writeFile(join(shared,'empty.txt'),'')
 await writeFile(join(shared,'active.svg'),'<svg onload="alert(1)"/>')
 await writeFile(join(shared,'Albums','.private.png'),png)
 await writeFile(join(root,'outside.png'),png)
 if(process.platform!=='win32'){await symlink(join(root,'outside.png'),join(shared,'escape.png'));await link(join(root,'outside.png'),join(shared,'hard.png'))}
 const srv=launch(0,()=>[{name:'test',ip:'127.0.0.1'}],join(root,'data'))
 t.after(async()=>{srv.close();srv.closeAllConnections();await rm(root,{recursive:true,force:true})})
 await once(srv,'listening')
 const origin='http://127.0.0.1:'+srv.address().port,base=origin+srv.localPath+'cloud/'
 const admin=(route,data)=>fetch(base+route,data===undefined?{}:{method:'POST',headers:{origin},body:JSON.stringify(data)})
 assert.equal((await admin('select',{path:shared})).status,200)
 const rows=await (await admin('list?path=Albums')).json()
 assert.equal(rows.length,1);assert.equal(rows[0].name,name);assert.equal(rows[0].size,png.length);assert.equal(rows[0].preview,true)
 const url=encodeURIComponent(path)
 let r=await admin('preview?path='+url)
 assert.equal(r.headers.get('content-type'),'image/png');assert.equal(Number(r.headers.get('content-length')),png.length);assert.deepEqual(Buffer.from(await r.arrayBuffer()),png)
 r=await admin('download?path='+url)
 assert.match(r.headers.get('content-disposition'),/attachment;.*filename\*=UTF-8''/);assert.match(r.headers.get('content-disposition'),/%27/);assert.equal(Number(r.headers.get('content-length')),png.length);assert.deepEqual(Buffer.from(await r.arrayBuffer()),png)
 r=await fetch(base+'download?path='+url,{method:'HEAD'});assert.equal(r.status,200);assert.equal(Number(r.headers.get('content-length')),png.length)
 assert.equal((await admin('download?path=empty.txt')).headers.get('content-length'),'0')
 assert.equal((await admin('preview?path=active.svg')).status,415)
 assert.notEqual((await admin('preview?path=..%2Foutside.png')).status,200)
 assert.notEqual((await admin('preview?path=escape.png')).status,200)
 assert.notEqual((await admin('download?path=hard.png')).status,200)
 assert.equal((await admin('start',{ip:'127.0.0.1',write:false})).status,200)
 const {share}=await (await admin('state')).json()
 let cookie=''
 const phone=(route,data)=>new Promise((resolve,reject)=>{
  const req=https.request(share.url+'/'+route,{agent:false,rejectUnauthorized:false,method:data===undefined?'GET':'POST',headers:{origin:share.url,cookie,...(data===undefined?{}:{'content-length':Buffer.byteLength(data)})}},res=>{
   if(res.socket.getPeerCertificate().fingerprint256!==share.fingerprint)return reject(Error('TLS fingerprint mismatch'))
   if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0]
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}))
  });req.on('error',reject);req.end(data)
 })
 assert.equal((await phone('photos')).status,401)
 assert.equal((await phone('preview?path='+url)).status,401)
 assert.equal((await phone('download?path='+url)).status,401)
 assert.equal((await phone('login',JSON.stringify({password:share.password}))).status,200)
 const library=JSON.parse((await phone('photos')).body)
 assert.deepEqual(library.photos.map(x=>x.path),[path]);assert.equal(library.dateSource,'modified')
 assert.deepEqual((await phone('preview?path='+url)).body,png)
 assert.deepEqual((await phone('download?path='+url)).body,png)
 assert.equal((await phone('logout','{}')).status,200)
 assert.equal((await phone('download?path='+url)).status,401)
 assert.equal((await phone('photos')).status,401)
})

import {photoLibrary} from './files.mjs'
test('recursive photo library preserves relative paths, order, bounds and original file identity',async t=>{
 const base=await mkdtemp(join(tmpdir(),'pn-photo-library-')),root=join(base,'shared')
 t.after(()=>rm(base,{recursive:true,force:true}))
 await mkdir(join(root,'2025','Family'),{recursive:true})
 await mkdir(join(root,'2026'),{recursive:true})
 await mkdir(join(root,'.hidden'))
 await writeFile(join(root,'2025','Family','same.jpg'),png)
 await writeFile(join(root,'2026','same.jpg'),png)
 await writeFile(join(root,'top.png'),png)
 await writeFile(join(root,'.hidden','secret.png'),png)
 await writeFile(join(root,'2026','document.txt'),'not image')
 await writeFile(join(root,'script.svg'),'<svg/>')
 await writeFile(join(base,'outside.jpg'),png)
 if(process.platform!=='win32'){
  await symlink(base,join(root,'link-outside'),'dir')
  await link(join(base,'outside.jpg'),join(root,'hard.jpg'))
 }
 const old=new Date('2025-03-01T10:00:00Z'),recent=new Date('2026-12-01T10:00:00Z')
 await utimes(join(root,'2025','Family','same.jpg'),old,old)
 await utimes(join(root,'2026','same.jpg'),recent,recent)
 const newest=new Date('2026-12-25T10:00:00Z');await utimes(join(root,'top.png'),newest,newest)
 const data=await photoLibrary(root)
 assert.equal(data.partial,false)
 assert.deepEqual(data.photos.map(p=>p.path),['top.png','2026/same.jpg','2025/Family/same.jpg'])
 assert.equal(data.photos.every(p=>p.preview&&p.size===png.length&&!p.dir),true)
 const bounded=await photoLibrary(root,{maxPhotos:1})
 assert.equal(bounded.photos.length,1);assert.equal(bounded.partial,true)
 assert.equal((await photoLibrary(root,{maxEntries:1})).partial,true)
 assert.equal((await photoLibrary(root,{maxDepth:0})).partial,true)
 assert.equal((await photoLibrary(root,{cancelled:()=>true})).partial,true)
})
