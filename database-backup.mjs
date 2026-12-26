import {DatabaseSync,backup} from 'node:sqlite'
import {mkdir,mkdtemp,lstat,realpath,open,copyFile,rm,readdir,chmod} from 'node:fs/promises'
import {constants} from 'node:fs'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {pipeline} from 'node:stream/promises'
import {Transform} from 'node:stream'
import {check,json} from './files.mjs'

const MAX=64*1024*1024,MAX_BACKUPS=20
const safeId=/^[a-zA-Z][a-zA-Z0-9_]{0,39}-[0-9]{13}-[a-f0-9]{12}$/
const magic=Buffer.from('SQLite format 3\0')
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
function checkSize(db){
 const bytes=db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size
 check(bytes>0&&bytes<=MAX,'Database exceeds the 64 MiB snapshot limit',413)
}
async function regular(file){
 const stat=await lstat(file)
 check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&same(await realpath(file),file),'Invalid database file')
 return stat
}
async function validate(file,imported=false){
 const info=await regular(file);check(info.size>=100&&info.size<=MAX,'Choose a SQLite database of 64 MiB or less',413)
 const handle=await open(file,'r')
 try{
  const bytes=Buffer.alloc(16);await handle.read(bytes,0,16,0);check(bytes.equals(magic),'Not a SQLite database')
 }finally{await handle.close()}
 const db=new DatabaseSync(file,{readOnly:true,timeout:500})
 try{
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
  checkSize(db)
  // Reject active schema objects from uploaded databases; do not execute them.
  if(imported)check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') LIMIT 1").get()&&!db.prepare('PRAGMA table_list').all().some(t=>['virtual','shadow'].includes(t.type)),'Imports may contain ordinary tables and indexes only; views, triggers and virtual tables are not supported')
  const result=db.prepare('PRAGMA quick_check(1)').get()
  check(Object.values(result||{})[0]==='ok','Database integrity check failed')
 }finally{db.close()}
}
async function snapshot(source,dest){
 const db=new DatabaseSync(source,{readOnly:true,timeout:500})
 try{
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
  checkSize(db)
  await backup(db,dest,{rate:256})
 }finally{db.close()}
 await validate(dest)
 await chmod(dest,0o600)
}
async function download(res,file,name,type='application/octet-stream'){
 const info=await regular(file),handle=await open(file,'r')
 try{
  const stat=await handle.stat()
  check(stat.dev===info.dev&&stat.ino===info.ino&&stat.nlink===1,'File changed; retry')
  res.writeHead(200,{'Content-Type':type,'Content-Disposition':'attachment; filename="'+name+'"','Content-Length':stat.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  if(stat.size===0)return res.end()
  await pipeline(handle.createReadStream({start:0,end:stat.size-1,autoClose:false}),res)
 }finally{await handle.close().catch(()=>{})}
}
export function databaseBackups(store){
 let busy=false,downloads=0
 async function backupDir(){
  await store.directory()
  const dir=join(store.root,'.db-backups');await mkdir(dir,{recursive:true,mode:0o700})
  const info=await lstat(dir);check(info.isDirectory()&&!info.isSymbolicLink()&&same(await realpath(dir),dir),'Invalid backup directory')
  return dir
 }
 async function list(){
  const dir=await backupDir(),result=[]
  for(const entry of (await readdir(dir,{withFileTypes:true})).slice(0,1000)){
   if(!entry.isFile()||!entry.name.endsWith('.sqlite'))continue
   const id=entry.name.slice(0,-7)
   if(!safeId.test(id))continue
   try{const stat=await regular(join(dir,entry.name));result.push({id,name:id.split('-')[0],at:Number(id.split('-')[1]),size:stat.size})}catch{}
  }
  return result.sort((a,b)=>b.at-a.at)
 }
 async function saved(id){
  check(typeof id==='string'&&safeId.test(id),'Choose an existing backup')
  const file=join(await backupDir(),id+'.sqlite');await regular(file);return file
 }
 async function temp(fn){
  await store.directory()
  const dir=await mkdtemp(join(store.root,'.db-stage-'))
  try{return await fn(join(dir,'snapshot.sqlite'))}finally{await rm(dir,{recursive:true,force:true}).catch(()=>{})}
 }
 async function run(req,res,action,data){
  if(action==='backups')return json(res,{backups:await list()})
  // A staged export is read-only and isolated; its asynchronous download/cleanup
  // must not keep the mutation lock after the client has received the bytes.
  if(action==='export'||action==='download-backup'){
   check(downloads<2,'Two database downloads are already running',429);downloads++
   try{
    if(action==='download-backup')return await download(res,await saved(data.id),data.id+'.sqlite')
    const source=await store.path(data.name)
    return await temp(async file=>{await snapshot(source,file);await download(res,file,data.name+'.sqlite')})
   }finally{downloads--}
  }
  check(!busy,'Another database transfer is running',409);busy=true
  try{
   if(action==='backup'){
    check((await list()).length<MAX_BACKUPS,'20 local backup limit; download and remove older backups first')
    const source=await store.path(data.name)
    const id=data.name+'-'+Date.now()+'-'+randomBytes(6).toString('hex')
    await temp(async file=>{await snapshot(source,file);await copyFile(file,join(await backupDir(),id+'.sqlite'),constants.COPYFILE_EXCL)})
    return json(res,{id,backups:await list()})
   }
   if(action==='remove-backup'){
    check(data.confirm===true,'Confirm backup deletion')
    await rm(await saved(data.id));return json(res,{backups:await list()})
   }
   if(action==='restore'){
    check(data.confirm===true,'Confirm restore as a new database')
    const source=await saved(data.id);await validate(source,true)
    // Refuse overwrites, including active databases.
    await copyFile(source,await store.destination(data.name),constants.COPYFILE_EXCL)
    return json(res,{name:data.name})
   }
   if(action==='import'){
    check(data.trusted===true,'Confirm you trust the uploaded SQLite file')
    const length=Number(req.headers['content-length'])
    check(Number.isSafeInteger(length)&&length>=100&&length<=MAX,'SQLite import requires a valid size up to 64 MiB',413)
    const dest=await store.destination(data.name)
    await temp(async file=>{
     let bytes=0
     const handle=await open(file,'wx',0o600)
     try{await pipeline(req,new Transform({transform(chunk,_enc,cb){bytes+=chunk.length;cb(bytes>MAX?Error('Import too large'):null,chunk)}}),handle.createWriteStream());check(bytes===length,'Incomplete import')}finally{await handle.close().catch(()=>{})}
     await validate(file,true)
     await copyFile(file,dest,constants.COPYFILE_EXCL)
    })
    return json(res,{name:data.name})
   }
   check(false,'Unknown backup action')
  }finally{busy=false}
 }
 return {run}
}
