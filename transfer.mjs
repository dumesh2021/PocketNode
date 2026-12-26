import {createHash,randomBytes} from 'node:crypto'
import {open,link,unlink,copyFile,lstat,realpath} from 'node:fs/promises'
import {constants} from 'node:fs'
import {join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {Transform} from 'node:stream'
const check=(ok,message,status=400)=>{if(!ok)throw Object.assign(Error(message),{status})}

const MAX_UPLOAD=512*1024*1024
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
// Metadata validator for a normal file on this device; not a content checksum.
export function fileTag(stat){
 return '"'+createHash('sha256').update([stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':')).digest('base64url')+'"'
}
export function byteRange(range,ifRange,stat){
 const tag=fileTag(stat),modified=new Date(stat.mtimeMs).toUTCString()
 const base={status:200,start:0,end:stat.size-1,tag,modified}
 if(!range||ifRange&&ifRange!==tag)return base
 const m=/^bytes=(\d*)-(\d*)$/.exec(range)
 if(!m||!(m[1]||m[2])||!stat.size)return {...base,status:416}
 let start,end=stat.size-1
 if(m[1]){start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]))}
 else{const suffix=Number(m[2]);if(!Number.isSafeInteger(suffix)||suffix<=0)return {...base,status:416};start=Math.max(0,stat.size-suffix)}
 if((m[2]&&!Number.isSafeInteger(Number(m[2])))||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=stat.size)return {...base,status:416}
 return {...base,status:206,start,end}
}
export function transferBudget({reads=16,writes=4}={}){
 const totals={activeReads:0,activeWrites:0,completed:0,failed:0,rejected:0}
 return {
  async run(write,fn){
   const key=write?'activeWrites':'activeReads',limit=write?writes:reads
   if(totals[key]>=limit){totals.rejected++;check(false,'Transfer limit reached. Retry shortly.',429)}
   totals[key]++
   try{const result=await fn();totals.completed++;return result}
   catch(e){totals.failed++;throw e}
   finally{totals[key]--}
  },
  status:()=>({...totals,readLimit:reads,writeLimit:writes})
 }
}
// Incomplete uploads are hidden from cloud listing. Publish using an exclusive
// hard link when supported; exclusive copy fallback never replaces a file.
export async function stagedUpload(req,folder,folderInfo,name,{cancelled=()=>false,pending=()=>()=>{}}={}){
 const size=Number(req.headers['content-length'])
 check(req.headers['content-length']!==undefined&&Number.isSafeInteger(size)&&size>=0&&size<=MAX_UPLOAD,'512 MiB maximum per file',413)
 const target=join(folder,name),temp=join(folder,'.pn-upload-'+randomBytes(16).toString('hex')+'.part')
 let handle,count=0,created=false,unmark=()=>{}
 try{
  // Fast conflict check; the final publish still enforces no overwrite.
  try{await lstat(target);check(false,'Name already exists',409)}catch(e){if(e.code!=='ENOENT')throw e}
  handle=await open(temp,'wx',0o600);created=true
  await pipeline(req,new Transform({transform(chunk,_,cb){
   count+=chunk.length
   cb(count>size||cancelled()?Object.assign(Error('Upload interrupted or too large'),{status:400}):null,chunk)
  }}),handle.createWriteStream())
  check(count===size&&!cancelled(),'Incomplete upload')
  await handle.close();handle=null
  const current=await lstat(folder)
  check(current.isDirectory()&&!current.isSymbolicLink()&&current.ino===folderInfo.ino&&current.dev===folderInfo.dev&&same(await realpath(folder),folder),'Folder changed; retry',409)
  check(!cancelled(),'Upload cancelled',409)
  unmark=pending(target)
  try{await link(temp,target)}
  catch(e){
   if(!['ENOTSUP','EOPNOTSUPP','EPERM','EXDEV','ENOSYS','EINVAL'].includes(e.code))throw e
   // FAT/exFAT may not support hard links: keep the destination hidden in
   // Pocket Node while it is being copied. OS-level readers may see the copy.
   await copyFile(temp,target,constants.COPYFILE_EXCL)
  }
 }finally{
  if(handle)await handle.close().catch(()=>{})
  if(created)await unlink(temp).catch(()=>{})
  unmark()
 }
}
