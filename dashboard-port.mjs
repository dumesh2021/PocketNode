import {once} from 'node:events'
export async function listenDashboard(launch,preferred=51329){
 try{
  const server=launch(preferred)
  await once(server,'listening')
  return server
 }catch(e){
  if(e.code!=='EADDRINUSE'&&e.code!=='EACCES'||preferred===0)throw e
  const server=launch(0)
  await once(server,'listening')
  return server
 }
}
