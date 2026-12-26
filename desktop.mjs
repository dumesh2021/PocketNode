import {launch} from './monitor.mjs'
import {createInterface} from 'node:readline'
import {listenDashboard} from './dashboard-port.mjs'

export async function desktop(input,port=51329){
 const server=await listenDashboard(launch,port)
 const lines=createInterface({input,terminal:false})
 let stopping=false
 function stop(){
  if(stopping)return
  stopping=true
  server.close()
  server.closeAllConnections()
  lines.close()
  input.unref?.()
 }
 lines.on('line',line=>{if(line.trim()==='shutdown')stop()})
 lines.once('close',stop)
 return server
}
async function main(){
 const test=process.argv.includes('--self-test')
 const server=await desktop(process.stdin,test?0:51329)
 if(test){
  try{
   const response=await fetch('http://127.0.0.1:'+server.address().port+server.localPath)
   if(!response.ok||!(await response.text()).includes('Pocket Node'))throw Error('Dashboard check failed')
   console.log('Desktop check passed')
  }finally{process.stdin.destroy();server.close();server.closeAllConnections()}
 }
}
if(import.meta.main)main().catch(e=>{
 console.error('Startup failed: '+e.message)
 process.exitCode=1
})
