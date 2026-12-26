import {createHash,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {lstat,realpath} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {body,check,json,locate,mediaFile,samePath} from './files.mjs'

// Collection metadata is scoped to the canonical selected root, outside the share.
export async function collections(req,res,url,root,store,admin){
 await locate(root,'');await store.directory()
 const file=join(store.root,'.pocket-cloud.sqlite')
 try{const i=await lstat(file);check(i.isFile()&&!i.isSymbolicLink()&&i.nlink===1&&samePath(await realpath(file),file),'Invalid collection database')}catch(e){if(e.code!=='ENOENT')throw e}
 const scope=createHash('sha256').update(process.platform==='win32'?root.toLowerCase():root).digest('hex')
 check(req.method==='GET'||admin&&req.method==='POST','Only the local administrator can edit collections',403)
 const data=req.method==='POST'?await body(req,65536):null
 let paths=[]
 if(data&&['favorite','add'].includes(data.action)){
  paths=data.paths
  check(Array.isArray(paths)&&paths.length>0&&paths.length<=25,'Choose up to 25 photos or videos')
  paths=[...new Set(paths)]
  for(const path of paths){check(typeof path==='string'&&path.length<=2048&&mediaFile(path),'Choose media files');const {info}=await locate(root,path);check(info.isFile(),'Choose media files')}
 }
 const db=new DatabaseSync(file,{timeout:1000})
 try{
  db.exec('PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS favorites(scope TEXT,path TEXT, PRIMARY KEY(scope,path)); CREATE TABLE IF NOT EXISTS albums(scope TEXT,id TEXT,name TEXT,PRIMARY KEY(scope,id)); CREATE TABLE IF NOT EXISTS members(scope TEXT,id TEXT,path TEXT,PRIMARY KEY(scope,id,path));')
  if(data){
   db.exec('BEGIN IMMEDIATE')
   try{
    if(data.action==='create'){
     const name=String(data.name??'').trim();check(name&&name.length<=80&&!/[\x00-\x1f]/.test(name),'Enter an album name (80 characters max)')
     check(db.prepare('SELECT count(*) AS n FROM albums WHERE scope=?').get(scope).n<100,'100 album limit')
     db.prepare('INSERT INTO albums VALUES(?,?,?)').run(scope,randomUUID(),name)
    }else if(data.action==='favorite'){
     const insert=db.prepare('INSERT OR IGNORE INTO favorites VALUES(?,?)'),remove=db.prepare('DELETE FROM favorites WHERE scope=? AND path=?')
     check(typeof data.value==='boolean','Choose favorite state')
     for(const path of paths)(data.value?insert:remove).run(scope,path)
     check(db.prepare('SELECT count(*) AS n FROM favorites WHERE scope=?').get(scope).n<=3000,'Favorite limit reached')
    }else if(['add','remove','delete'].includes(data.action)){
     check(typeof data.id==='string'&&db.prepare('SELECT id FROM albums WHERE scope=? AND id=?').get(scope,data.id),'Album not found',404)
     if(data.action==='delete'){
      db.prepare('DELETE FROM members WHERE scope=? AND id=?').run(scope,data.id);db.prepare('DELETE FROM albums WHERE scope=? AND id=?').run(scope,data.id)
     }else if(data.action==='add'){
      const insert=db.prepare('INSERT OR IGNORE INTO members VALUES(?,?,?)');for(const path of paths)insert.run(scope,data.id,path)
      check(db.prepare('SELECT count(*) AS n FROM members WHERE scope=?').get(scope).n<=5000,'Album membership limit reached')
     }else{
      check(Array.isArray(data.paths)&&data.paths.length<=25&&data.paths.every(p=>typeof p==='string'&&p.length<=2048),'Choose up to 25 items')
      const remove=db.prepare('DELETE FROM members WHERE scope=? AND id=? AND path=?');for(const p of data.paths)remove.run(scope,data.id,p)
     }
    }else check(false,'Invalid collection action')
    db.exec('COMMIT')
   }catch(e){db.exec('ROLLBACK');throw e}
  }
  const favorites=db.prepare('SELECT path FROM favorites WHERE scope=? ORDER BY path').all(scope).map(x=>x.path)
  const albums=db.prepare('SELECT id,name FROM albums WHERE scope=? ORDER BY name,id').all(scope)
  const member=db.prepare('SELECT path FROM members WHERE scope=? AND id=? ORDER BY path')
  return json(res,{favorites,albums:albums.map(a=>({...a,paths:member.all(scope,a.id).map(x=>x.path)}))})
 }finally{db.close()}
}
