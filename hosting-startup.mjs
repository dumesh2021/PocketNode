import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {lstat,realpath} from 'node:fs/promises'
import {check,samePath} from './files.mjs'

// Local static-site recovery only; no private keys, secrets, tunnels or backend commands.
export function startupStore(store){
 async function run(fn){
  await store.directory()
  const file=join(store.root,'.pocket-hosting.sqlite')
  try{const s=await lstat(file);check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&samePath(await realpath(file),file),'Invalid startup database')}catch(e){if(e.code!=='ENOENT')throw e}
  const db=new DatabaseSync(file,{timeout:500})
  try{
   db.exec('PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS startup(root TEXT PRIMARY KEY, output TEXT NOT NULL, port INTEGER NOT NULL, spa INTEGER NOT NULL) STRICT')
   return fn(db)
  }finally{db.close()}
 }
 return {
  list:async()=>{try{await lstat(join(store.root,'.pocket-hosting.sqlite'))}catch(e){if(e.code==='ENOENT')return [];throw e}return run(db=>db.prepare('SELECT root,output,port,spa FROM startup ORDER BY root LIMIT 10').all().map(x=>({...x,spa:Boolean(x.spa)})))},
  put:site=>run(db=>{
   const existing=db.prepare('SELECT root FROM startup WHERE root=?').get(site.projectRoot)
   check(existing||db.prepare('SELECT count(*) AS n FROM startup').get().n<10,'Startup site limit reached')
   db.prepare('INSERT OR REPLACE INTO startup VALUES(?,?,?,?)').run(site.projectRoot,site.root,site.port,site.spa?1:0)
  }),
  remove:root=>run(db=>db.prepare('DELETE FROM startup WHERE root=?').run(root))
 }
}
