import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {launch} from './monitor.mjs'

test('SQLite record view and edits preserve signed 64-bit values and zero IDs',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-regression-'))
 const srv=launch(0,undefined,root);await once(srv,'listening')
 try{
  const origin='http://127.0.0.1:'+srv.address().port
  const base=origin+srv.localPath+'database/'
  const post=(action,data)=>fetch(base+action,{method:'POST',headers:{origin,'X-Pocket-Node':'database'},body:JSON.stringify({name:'demo',table:'items',...data})})
  const create=await post('create',{});assert.equal(create.status,200)
  const db=new DatabaseSync(join(root,'demo.sqlite'))
  try{db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, value INTEGER NOT NULL, label TEXT NOT NULL) STRICT; INSERT INTO items VALUES (9007199254740993,9223372036854775807,'big'), (0,-9223372036854775808,'zero'),(-1,7,'negative')")}finally{db.close()}
  let response=await post('rows',{});assert.equal(response.status,200,await response.clone().text())
  const {rows}=await response.json()
  assert.deepEqual(rows.map(r=>[r.id,r.value]),[['9007199254740993','9223372036854775807'],[0,'-9223372036854775808'],[-1,7]])
  response=await post('update',{id:0,values:{value:'-9223372036854775808',label:'edited'}});assert.equal(response.status,200,await response.clone().text())
  response=await post('update',{id:'9007199254740993',values:{value:'9007199254740995',label:'precise'}});assert.equal(response.status,200,await response.clone().text())
  response=await post('insert',{values:{value:'9223372036854775808',label:'overflow'}});assert.equal(response.status,400)
  response=await post('insert',{values:{value:'9223372036854775807',label:'inserted'}});assert.equal(response.status,200,await response.clone().text())
  assert.equal((await response.json()).id,'9007199254740994')
  response=await post('delete',{id:-1,confirm:true});assert.equal(response.status,200)
  response=await post('delete',{id:'9007199254740993',confirm:true});assert.equal(response.status,200)
  const after=await (await post('rows',{})).json()
  assert.deepEqual(after.rows.map(r=>[r.id,r.value,r.label]),[['9007199254740994','9223372036854775807','inserted'],[0,'-9223372036854775808','edited']])
 }finally{const end=once(srv,'close');srv.close();srv.closeAllConnections();await end;await rm(root,{recursive:true,force:true})}
})

test('JSON serialization failures leave headers uncommitted for a normal error response',async()=>{
 const {json}=await import('./files.mjs')
 let written=false
 const res={writeHead(){written=true},end(){}}
 assert.throws(()=>json(res,{bad:1n}),TypeError)
 assert.equal(written,false)
 json(res,{ok:true})
 assert.equal(written,true)
})
