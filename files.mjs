import {lstat,realpath,opendir,mkdir,open} from 'node:fs/promises'
import {join,parse,isAbsolute,resolve,extname} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {byteRange,stagedUpload} from './transfer.mjs'
export function check(ok,message='Invalid path',status=400){
 if(!ok)throw Object.assign(Error(message),{status})
}
export function json(res,data,status=200){
 const content=JSON.stringify(data)
 res.writeHead(status,{'Content-Type':'application/json'})
 res.end(content)
}
export function fail(res,e){
 if(res.headersSent)return res.destroy()
 if(e.code==='EEXIST')return json(res,{error:'Name already exists'},409)
 if(e.status===429)res.setHeader('Retry-After','2')
 json(res,{error:e.status?e.message:'Folder or file unavailable'},e.status||400)
}
export async function body(req,limit=4096){
 let text=''
 req.setEncoding('utf8')
 for await(const chunk of req){text+=chunk;check(text.length<=limit)}
 return JSON.parse(text)
}
export async function folder(path){
 check(typeof path==='string'&&isAbsolute(path)&&!path.startsWith('\\\\'),'Enter a local folder path')
 const root=await realpath(resolve(path))
 check(root!==parse(root).root&&(await lstat(root)).isDirectory(),'Choose a folder inside a drive')
 return root
}
function valid(name){
 return name&&name.length<=240&&!/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)&&!name.startsWith('.')&&!/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(name)
}
const imageTypes=new Map(Object.entries({".jpg":"image/jpeg",".jpeg":"image/jpeg",".png":"image/png",".webp":"image/webp",".gif":"image/gif",".avif":"image/avif",".bmp":"image/bmp",".ico":"image/x-icon"}))
const imageType=name=>imageTypes.get(extname(name).toLowerCase())
const previewLimit=30*1024*1024
const videoTypes=new Map(Object.entries({'.mp4':'video/mp4','.m4v':'video/mp4','.webm':'video/webm','.ogv':'video/ogg','.mov':'video/quicktime'}))
export const videoType=name=>videoTypes.get(extname(name).toLowerCase())
export const mediaFile=name=>Boolean(imageType(name)||videoType(name))
export const samePath=(a,b)=>process.platform==="win32"?a.toLowerCase()===b.toLowerCase():a===b
export async function locate(root,path){
 check(root,'Select a folder first')
 let file=root,info=await lstat(file)
 check(info.isDirectory()&&!info.isSymbolicLink()&&samePath(await realpath(file),root))
 for(const name of path?path.split('/'):[]){
  check(valid(name)&&info.isDirectory())
  file=join(file,name)
  info=await lstat(file)
  check(!info.isSymbolicLink()&&(info.isDirectory()||info.isFile()&&info.nlink===1)&&samePath(await realpath(file),file))
 }
 return {file,info}
}
// A bounded, read-only library walk. Every entry uses the same path sandbox
// as Drive; the returned path is relative to the chosen root, never absolute.
export async function photoLibrary(root,{maxEntries=20000,maxPhotos=3000,maxDepth=32,maxMs=12000,cancelled=()=>false,hidden=()=>false}={}){
 await locate(root,'')
 const started=Date.now(),photos=[],queue=[{path:'',depth:0}]
 let visited=0,partial=false,skipped=0
 const limited=()=>visited>=maxEntries||photos.length>=maxPhotos||Date.now()-started>=maxMs||cancelled()
 for(let index=0;index<queue.length;index++){
  if(limited()){partial=true;break}
  const current=queue[index]
  let directory
  try{
   const {file,info}=await locate(root,current.path)
   check(info.isDirectory())
   directory=await opendir(file)
   for await(const entry of directory){
    if(limited()){partial=true;break}
    visited++
    if(!valid(entry.name)||!(entry.isDirectory()||entry.isFile()))continue
    if(entry.isFile()&&!mediaFile(entry.name))continue
    const child=current.path?current.path+'/'+entry.name:entry.name
    if(hidden(child))continue
    try{
     const {info:stat}=await locate(root,child)
     if(stat.isDirectory()){
      if(current.depth<maxDepth)queue.push({path:child,depth:current.depth+1})
      else partial=true
     }else if(stat.isFile()&&mediaFile(entry.name)){
      photos.push({name:entry.name,path:child,size:stat.size,modified:stat.mtimeMs,image:Boolean(imageType(entry.name)),video:Boolean(videoType(entry.name)),preview:Boolean(videoType(entry.name))||stat.size<=previewLimit,dir:false})
     }
    }catch{skipped++}
   }
  }catch{skipped++}
  finally{if(directory)await directory.close().catch(()=>{})}
  if(limited()){partial=true;break}
 }
 photos.sort((a,b)=>b.modified-a.modified||a.path.localeCompare(b.path))
 return {photos,partial,visited,skipped,dateSource:'modified'}
}
export async function files(req,res,url,root,writable,{cancelled=()=>res.destroyed,hidden=()=>false,pending}={}){
 const path=url.searchParams.get('path')||''
 if(req.method==='GET'&&url.pathname==='/photos'){
  check(!path,'Photo library starts at the shared folder')
  const data=await photoLibrary(root,{cancelled,hidden})
  if(!res.destroyed){check(!cancelled(),'Folder changed; retry',409);return json(res,data)}
  return
 }
 check(!hidden(path),'File transfer in progress; retry',409)
 const {file,info}=await locate(root,path)
 if(req.method==='GET'&&url.pathname==='/list'){
  check(info.isDirectory())
  const rows=[],entries=[],limit=20000
  let examined=0,partial=false
  async function batch(){
   const part=await Promise.all(entries.splice(0).map(async x=>{
    try{
     const child=path?path+'/'+x.name:x.name
     if(hidden(child))return null
     const {info:stat}=await locate(root,child)
     return {name:x.name,dir:stat.isDirectory(),size:stat.isFile()?stat.size:0,modified:stat.mtimeMs,image:stat.isFile()&&Boolean(imageType(x.name)),video:stat.isFile()&&Boolean(videoType(x.name)),preview:stat.isFile()&&(Boolean(videoType(x.name))||Boolean(imageType(x.name))&&stat.size<=previewLimit)}
    }catch{return null}
   }))
   rows.push(...part.filter(Boolean))
  }
  const directory=await opendir(file)
  try{
   for await(const x of directory){
    if(cancelled()){if(!res.destroyed)check(false,'Folder changed; retry',409);return}
    if(examined++>=limit){partial=true;break}
    if(!valid(x.name)||!(x.isDirectory()||x.isFile()))continue
    entries.push(x)
    if(entries.length===24)await batch()
   }
   if(entries.length&&!cancelled())await batch()
  }finally{await directory.close().catch(()=>{})}
  if(cancelled()){if(!res.destroyed)check(false,'Folder changed; retry',409);return}
  if(partial)res.setHeader('X-Pocket-Node-Partial','true')
  return json(res,rows.sort((a,b)=>b.dir-a.dir||a.name.localeCompare(b.name)))
 }
 if(['GET','HEAD'].includes(req.method)&&['/download','/preview','/video'].includes(url.pathname)){
  check(info.isFile(),'Choose a file',404)
  const name=path.split('/').pop(),preview=url.pathname==='/preview',video=url.pathname==='/video'
  if(video)check(videoType(name),'Unsupported video format; download the original',415)
  if(preview)check(imageType(name)&&info.size<=previewLimit,'Preview unavailable; download the original instead',415)
  let handle
  try{
   handle=await open(file,'r')
   const stat=await handle.stat()
   check(stat.isFile()&&stat.nlink===1&&stat.dev===info.dev&&stat.ino===info.ino&&samePath(await realpath(file),file),'File changed; refresh and try again',409)
   if(preview)check(stat.size<=previewLimit,'Preview unavailable; download the original instead',415)
   const encoded=encodeURIComponent(name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())
   const fallback=name.replace(/[^a-zA-Z0-9. _-]/g,'_')
   const ranges=video||!preview
   const {start,end,status,tag,modified}=byteRange(ranges?req.headers.range:null,req.headers['if-range'],stat)
   const headers={'Content-Type':video?videoType(name):preview?imageType(name):'application/octet-stream','Content-Disposition':(preview||video?'inline':'attachment')+"; filename=\""+fallback+"\"; filename*=UTF-8''"+encoded,'X-Content-Type-Options':'nosniff'}
   if(ranges){
    headers['Accept-Ranges']='bytes';headers.ETag=tag;headers['Last-Modified']=modified
    if(status===416){res.writeHead(416,{'Content-Range':'bytes */'+stat.size,'Accept-Ranges':'bytes'});return res.end()}
    if(status===206)headers['Content-Range']='bytes '+start+'-'+end+'/'+stat.size
   }
   headers['Content-Length']=Math.max(0,end-start+1)
   res.writeHead(status,headers)
   if(req.method==='HEAD'||stat.size===0)return res.end()
   await pipeline(handle.createReadStream({start,end,autoClose:false,highWaterMark:256*1024}),res)
  }finally{if(handle)await handle.close().catch(()=>{})}
  return
 }
 check(writable&&req.method==='POST'&&info.isDirectory(),'Read only',403)
 const name=url.searchParams.get('name')
 check(valid(name),'Invalid name')
 const target=join(file,name)
 if(url.pathname==='/mkdir')await mkdir(target)
 else{
  check(url.pathname==='/upload')
  await stagedUpload(req,file,info,name,{cancelled,pending})

 }
 json(res,{ok:true})
}
