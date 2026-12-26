import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'

export function engine(){
 let listener, started, busy=false,closed=false
 const status=()=>({port:listener?.address()?.port||null,seconds:listener?Math.floor((Date.now()-started)/1000):0})
 async function stop(){
  if(!listener)return
  const old=listener
  listener=null
  await new Promise(resolve=>{old.close(resolve);old.closeAllConnections()})
 }
 async function control(action){
  if(busy||closed)throw Error('Busy')
  busy=true
  try{
   if(action==='stop'||action==='restart')await stop()
   if(!listener&&(action==='start'||action==='restart')){
    const next=createServer((req,res)=>{
     res.setHeader('Content-Type','application/json')
     res.setHeader('Cache-Control','no-store')
     if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);return res.end()}
     res.end(JSON.stringify({ok:true,uptime:status().seconds}))
    })
    next.listen(0,'127.0.0.1')
    await once(next,'listening')
    if(closed){next.close();next.closeAllConnections();throw Error('Engine closed')}
    listener=next
    started=Date.now()
   }
   return status()
  }finally{busy=false}
 }
 return {control,status,stop,close(){closed=true;return stop()}}
}

export async function drives(names=process.platform==='win32'?
 [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(c=>c+':\\'):['/'],inspect=statfs){
 const result=new Array(names.length)
 let next=0
 async function worker(){
  while(next<names.length){
   const i=next++,name=names[i]
   try{const s=await inspect(name);if(s.blocks>0)result[i]={name,total:s.blocks*s.bsize,free:s.bavail*s.bsize}}catch{/* Missing, locked or empty drive. */}
  }
 }
 await Promise.all(Array.from({length:Math.min(4,names.length)},worker))
 return result.filter(Boolean)
}
export function parseCounters(output){
 const row=output.split(/\r?\n/).find(line=>/\s\d+\s+\d+\s*$/.test(line))
 if(!row)return {}
 const [rx,tx]=row.trim().split(/\s+/).slice(-2).map(Number)
 return {rx,tx}
}
export function counters(){
 if(process.platform!=='win32')return Promise.resolve({})
 return new Promise(resolve=>{
  execFile(join(process.env.SystemRoot,'System32','netstat.exe'),['-e'],{windowsHide:true,timeout:1500},
   (err,out)=>resolve(err?{}:parseCounters(out)))
 })
}
