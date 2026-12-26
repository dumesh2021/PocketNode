import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,lstatSync,realpathSync,openSync,closeSync} from 'node:fs'
import {join} from 'node:path'
import {check} from './files.mjs'
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
// Application-owned files are not part of the user database list.
export function privateDb(root,name,fn){
 mkdirSync(root,{recursive:true,mode:0o700})
 const dir=lstatSync(root)
 check(dir.isDirectory()&&!dir.isSymbolicLink()&&same(realpathSync(root),root),'Invalid private data directory')
 const file=join(root,name)
 try{closeSync(openSync(file,'wx',0o600))}catch(e){if(e.code!=='EEXIST')throw e}
 const info=lstatSync(file)
 check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&same(realpathSync(file),file),'Invalid private database')
 const db=new DatabaseSync(file,{timeout:500})
 try{db.exec('PRAGMA trusted_schema=OFF');return fn(db)}finally{db.close()}
}
export function securityStore(root){
 const run=fn=>privateDb(root,'.pocket-security.sqlite',db=>{
  db.exec('CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL, outcome TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS write_locks(name TEXT PRIMARY KEY) STRICT')
  return fn(db)
 })
 let degraded=false
 function record(event,outcome){
  // Only fixed event names, no request URLs, data, account identifiers or secrets.
  if(!/^[a-z][a-z ._-]{0,79}$/.test(event)||!['ok','blocked','failed','info'].includes(outcome))return
  try{run(db=>{
   db.prepare('INSERT INTO audit(at,event,outcome) VALUES(?,?,?)').run(Date.now(),event,outcome)
   db.exec('DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY id DESC LIMIT 500)')
  });degraded=false}catch{degraded=true}
 }
 function locked(name){return run(db=>Boolean(db.prepare('SELECT 1 FROM write_locks WHERE name=?').get(name.toLowerCase())))}
 function lock(name,on){run(db=>{if(on){check(db.prepare('SELECT count(*) AS n FROM write_locks').get().n<1000||db.prepare('SELECT 1 FROM write_locks WHERE name=?').get(name.toLowerCase()),'Write lock limit reached');db.prepare('INSERT OR IGNORE INTO write_locks VALUES(?)').run(name.toLowerCase())}else db.prepare('DELETE FROM write_locks WHERE name=?').run(name.toLowerCase())})}
 return {record,locked,lock,status:()=>run(db=>({degraded,locks:db.prepare('SELECT name FROM write_locks ORDER BY name').all().map(x=>x.name),events:db.prepare('SELECT at,event,outcome FROM audit ORDER BY id DESC LIMIT 100').all()}))}
}
