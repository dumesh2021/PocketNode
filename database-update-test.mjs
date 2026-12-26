import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {launch} from './monitor.mjs'
import {connectionConfig,externalDatabases} from './database-external.mjs'

test('database snapshots, table exports, safe imports and non-overwriting restores',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-db-')),data=join(root,'data')
 const srv=launch(0,undefined,data);await once(srv,'listening')
 t.after(async()=>{srv.close();srv.closeAllConnections();await rm(root,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+srv.address().port,base=origin+srv.localPath+'database/'
 const post=(action,body)=>fetch(base+action,{method:'POST',headers:{origin,'X-Pocket-Node':'database'},body:JSON.stringify(body)})
 const get=action=>fetch(base+action)
 const upload=(name,bytes,trusted=true)=>fetch(base+'import?name='+name+'&trusted='+trusted,{method:'POST',headers:{origin,'X-Pocket-Node':'database'},body:bytes})
 assert.equal((await post('create',{name:'demo'})).status,200)
 assert.equal((await post('createTable',{name:'demo',table:'notes',columns:[{name:'text',type:'TEXT'}]})).status,200)
 assert.equal((await post('insert',{name:'demo',table:'notes',values:{text:'=1+2'}})).status,200)
 assert.equal((await (await post('describe',{name:'demo',table:'notes'})).json()).editable,true)
 const b=await post('backup',{name:'demo'});assert.equal(b.status,200,await b.clone().text())
 const {id}=await b.json()
 assert.equal((await (await get('backups')).json()).backups.length,1)
 assert.equal((await post('insert',{name:'demo',table:'notes',values:{text:'later'}})).status,200)
 let r=await get('export?name=demo');assert.equal(r.status,200);assert.match(r.headers.get('content-disposition'),/demo.sqlite/)
 const exported=Buffer.from(await r.arrayBuffer())
 const imported=await upload('imported',exported);assert.equal(imported.status,200,await imported.clone().text())
 assert.equal((await upload('imported',exported)).status,409)
 assert.equal((await upload('untrusted',exported,false)).status,400)
 assert.equal((await upload('invalid',Buffer.alloc(128))).status,400)
 assert.equal((await post('restore',{name:'demo',id,confirm:true})).status,409)
 assert.equal((await post('restore',{name:'restored',id,confirm:true})).status,200)
 r=await get('export-table?name=restored&table=notes&format=json')
 assert.deepEqual(await r.json(),{columns:['id','text'],rows:[['1','=1+2']]})
 r=await get('export-table?name=imported&table=notes&format=csv')
 assert.match(await r.text(),/"'=1\+2"/)
 r=await get('download-backup?id='+id);assert.equal(r.status,200);assert.ok((await r.arrayBuffer()).byteLength>100)
 assert.equal((await get('download-backup?id=..%2Fdemo')).status,400)
 assert.equal((await fetch(base+'export?name=demo',{headers:{'sec-fetch-site':'cross-site'}})).status,403)
 assert.equal((await fetch(origin+'/database/export?name=demo')).status,404)
 assert.equal((await fetch(base+'backup',{method:'POST',body:'{}'})).status,403)
 assert.equal((await post('remove-backup',{id})).status,400)
 assert.equal((await post('remove-backup',{id,confirm:true})).status,200)
 assert.equal((await (await get('backups')).json()).backups.length,0)
 const custom=join(root,'custom.sqlite'),db=new DatabaseSync(custom);db.exec('CREATE TABLE records (label TEXT); INSERT INTO records VALUES (\'hi\');');db.close()
 assert.equal((await upload('custom',await readFile(custom))).status,200)
 assert.equal((await (await post('describe',{name:'custom',table:'records'})).json()).editable,false)
 const wal=join(data,'live.sqlite'),live=new DatabaseSync(wal)
 try{
  live.exec("PRAGMA journal_mode=WAL; CREATE TABLE values_table (name TEXT); INSERT INTO values_table VALUES ('uncheckpointed')")
  const snap=await post('backup',{name:'live'});assert.equal(snap.status,200,await snap.clone().text())
  const snapshot=await snap.json()
  assert.equal((await post('restore',{id:snapshot.id,name:'live_copy',confirm:true})).status,200)
  assert.deepEqual(await (await get('export-table?name=live_copy&table=values_table&format=json')).json(),{columns:['name'],rows:[['uncheckpointed']]})
 }finally{live.close()}
 const unsafe=join(root,'unsafe.sqlite'),u=new DatabaseSync(unsafe);u.exec('CREATE TABLE z (x); CREATE VIEW v AS SELECT x FROM z');u.close()
 assert.equal((await upload('unsafe',await readFile(unsafe))).status,400)
})
test('external connection validation and read-only bounded preview with injected driver',async()=>{
 const cfg={engine:'postgres',host:'127.0.0.1',user:'reader',database:'example',password:'secret',trusted:true,tls:false}
 assert.equal(connectionConfig(cfg).port,5432)
 assert.throws(()=>connectionConfig({...cfg,host:'example.com'}),/TLS/)
 assert.throws(()=>connectionConfig({...cfg,host:'http://localhost'}),/hostname/)
 assert.throws(()=>connectionConfig({...cfg,trusted:false}),/Confirm/)
 const calls=[];let closed=false
 const ext=externalDatabases(async c=>({query:async(sql,values)=>{
  calls.push([sql,values]);if(sql.includes('pg_catalog.pg_tables'))return [{schema:'public',name:'items'}]
  if(sql.includes('information_schema.columns'))return [{name:'weird"name'}]
  if(sql.startsWith('SELECT left'))return Array.from({length:26},()=>({'weird"name':'a'.repeat(1200)}))
  return []
 },close:async()=>{closed=true}}))
 let response
 const res={writeHead(){},end(data){response=JSON.parse(data)}}
 await ext.run(res,'external-preview',{...cfg,schema:'public',table:'items'})
 assert.equal(calls[0][0],'BEGIN READ ONLY');assert.equal(calls.at(-1)[0],'ROLLBACK');assert.equal(closed,true)
 assert.equal(response.rows.length,25);assert.equal(response.rows[0][0].length,1000);assert.equal(response.more,true)
 assert.match(calls[3][0],/"weird""name"/)
 await assert.rejects(ext.run(res,'external-preview',{...cfg,schema:'public',table:'unknown'}),/Choose a table/)
})
