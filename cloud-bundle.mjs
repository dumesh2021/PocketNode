import {open,realpath} from 'node:fs/promises'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {crc32} from 'node:zlib'
import {check,locate,mediaFile} from './files.mjs'

// Store-only UTF-8 ZIP32, streamed without writing any archive to disk.
const MAX=512*1024*1024
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b
export async function bundle(req,res,url,root){
 const paths=url.searchParams.getAll('path')
 check(paths.length>0&&paths.length<=25&&new Set(paths).size===paths.length&&url.search.length<=12000,'Select 1–25 unique media files',400)
 const entries=[]
 try{
  let total=0
  for(const path of paths){
   check(mediaFile(path)&&path.length<=2048,'Only photos and videos can be bundled')
   const {file,info}=await locate(root,path);check(info.isFile(),'Choose files')
   const handle=await open(file,'r')
   try{
    const stat=await handle.stat()
    check(stat.isFile()&&stat.nlink===1&&stat.dev===info.dev&&stat.ino===info.ino&&same(await realpath(file),file),'File changed; retry',409)
    total+=stat.size;check(total<=MAX,'ZIP maximum is 512 MiB',413)
    entries.push({handle,size:stat.size,name:Buffer.from(path,'utf8')})
   }catch(e){await handle.close();throw e}
  }
  const length=22+entries.reduce((n,e)=>n+30+e.name.length+e.size+16+46+e.name.length,0)
  res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="PocketNode-media.zip"','Content-Length':length,'X-Content-Type-Options':'nosniff'})
  if(req.method==='HEAD')return res.end()
  async function* zip(){
   let offset=0;const central=[]
   for(const e of entries){
    const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(0x808,6);h.writeUInt16LE(0x21,12);h.writeUInt16LE(e.name.length,26)
    const start=offset;yield h;yield e.name;offset+=h.length+e.name.length
    let crc=0,count=0
    if(e.size)for await(const chunk of e.handle.createReadStream({start:0,end:e.size-1,autoClose:false})){crc=crc32(chunk,crc);count+=chunk.length;yield chunk}
    check(count===e.size,'File changed while downloading',409)
    const descriptor=Buffer.alloc(16);descriptor.writeUInt32LE(0x08074b50,0);descriptor.writeUInt32LE(crc,4);descriptor.writeUInt32LE(count,8);descriptor.writeUInt32LE(count,12);yield descriptor;offset+=count+16
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x808,8);c.writeUInt16LE(0x21,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(count,20);c.writeUInt32LE(count,24);c.writeUInt16LE(e.name.length,28);c.writeUInt32LE(start,42);central.push(c,e.name)
   }
   const size=central.reduce((n,c)=>n+c.length,0);for(const c of central)yield c
   const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(size,12);end.writeUInt32LE(offset,16);yield end
  }
  await pipeline(Readable.from(zip()),res)
 }finally{await Promise.all(entries.map(e=>e.handle.close().catch(()=>{})))}
}
