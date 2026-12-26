import os from 'node:os'
import {performance} from 'node:perf_hooks'
import {drives,counters} from './engine.mjs'

// At most one probe of each kind; stale values remain usable while a slow
// drive/network probe is outstanding. Initial wait is bounded, not a cancel.
export function cachedProbe(probe,{ttl=1000,wait=1500,initial,now=Date.now}={}){
 let value=initial,at=null,attempt=null,pending=null
 function refresh(){
  if(!pending){
   pending=Promise.resolve().then(probe).then(result=>{
    value=result;at=now();attempt=at
   },()=>{attempt=now()}).finally(()=>{pending=null})
  }
  return pending
 }
 return {
  async read(){
   if(attempt!==null&&now()-attempt<ttl)return value
   const work=refresh()
   if(at!==null||attempt!==null)return value
   let timer
   try{await Promise.race([work,new Promise(resolve=>{timer=setTimeout(resolve,wait)})])}
   finally{clearTimeout(timer)}
   return value
  },
  status:()=>({sampledAt:at,pending:Boolean(pending)})
 }
}
const cpuTicks=()=>os.cpus().reduce(([idle,total],{times})=>[idle+times.idle,total+Object.values(times).reduce((a,b)=>a+b,0)],[0,0])
export function createSampler({disk=drives,network=counters,now=Date.now}={}){
 const storage=cachedProbe(disk,{ttl:30000,wait:1500,initial:[],now})
 const traffic=cachedProbe(network,{ttl:2000,wait:1500,initial:{},now})
 const cpus=os.cpus(),hardware={host:os.hostname(),os:os.type()+' '+os.release(),processor:cpus[0]?.model,cores:cpus.length,total:os.totalmem()}
 let last=cpuTicks(),loop=performance.eventLoopUtilization()
 const metrics=cachedProbe(async()=>{
  const current=cpuTicks(),elapsed=current[1]-last[1],cpu=elapsed>0?Math.max(0,Math.min(100,100*(1-(current[0]-last[0])/elapsed))):null
  last=current
  const utilization=performance.eventLoopUtilization(loop);loop=performance.eventLoopUtilization()
  const memory=process.memoryUsage()
  const [volumes,net]=await Promise.all([storage.read(),traffic.read()])
  return {...hardware,...net,cpu,used:hardware.total-os.freemem(),uptime:os.uptime(),volumes,sampledAt:now(),counterAt:traffic.status().sampledAt,
   process:{rss:memory.rss,heapUsed:memory.heapUsed,heapTotal:memory.heapTotal,loopUtilization:utilization.utilization,uptime:Math.floor(process.uptime())},
   probes:{storage:storage.status(),network:traffic.status()}}
 },{ttl:1000,wait:3200,now})
 return {read:async()=>await metrics.read()||{...hardware,cpu:null,used:hardware.total-os.freemem(),uptime:os.uptime(),volumes:[],sampledAt:now(),probes:{storage:storage.status(),network:traffic.status()}}}
}
