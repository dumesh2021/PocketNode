import {launch} from './monitor.mjs'
import {createInterface} from 'node:readline'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {listenDashboard} from './dashboard-port.mjs'

export async function desktop(input,port=51329,launchFn=launch){
 const server=await listenDashboard(launchFn,port)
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
 if(!test){await desktop(process.stdin);return}
 const temp=await mkdtemp(join(tmpdir(),'pn-self-test-'))
 let server
 try{
  server=await listenDashboard(p=>launch(p,undefined,temp),0)
  const url='http://127.0.0.1:'+server.address().port+server.localPath
  const response=await fetch(url)
  if(!response.ok||!(await response.text()).includes('Pocket Node'))throw Error('Dashboard check failed')
  const state=await fetch(url+'release/state')
  if(!state.ok||!(await state.json()).checks.every(c=>c.ok))throw Error('Setup checks failed')
  console.log('Desktop check passed')
 }finally{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  await rm(temp,{recursive:true,force:true})
 }
}
if(import.meta.main)main().catch(e=>{
 console.error('Startup failed: '+e.message)
 process.exitCode=1
})
