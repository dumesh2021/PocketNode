import {databases} from './database.mjs'
import {backend} from './backend.mjs'
import {hosting} from './hosting.mjs'
import {cloud} from './cloud.mjs'
import os from 'node:os'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {engine,drives,counters} from './engine.mjs'
import {listenDashboard} from './dashboard-port.mjs'
const ticks=()=>os.cpus().reduce(([idle,total],{times})=>[idle+times.idle,total+Object.values(times).reduce((a,b)=>a+b,0)],[0,0])
let last=ticks()
export async function sample(){
 const now=ticks(), elapsed=now[1]-last[1]
 const cpu=elapsed>0?100*(1-(now[0]-last[0])/elapsed):null
 last=now
 const [volumes,net]=await Promise.all([drives(),counters().catch(()=>({}))])
 return {...net,cpu,host:os.hostname(),os:os.type()+' '+os.release(),processor:os.cpus()[0]?.model,cores:os.cpus().length,total:os.totalmem(),used:os.totalmem()-os.freemem(),uptime:os.uptime(),volumes}
}
export function launch(port=0,interfaces,dataRoot,connector,getKeys,send){
 const store=databases(dataRoot),apps=backend(store),sites=hosting(interfaces,connector,store,getKeys,send),service=engine(), sharing=cloud(interfaces,store)
 const key=randomBytes(16).toString('hex')
 const server=createServer(async(req,res)=>{
 const base='/'+key+'/'
 res.setHeader('Cache-Control','no-store')
 if(req.headers.host!=='127.0.0.1:'+server.address().port||!req.url.startsWith(base)){res.writeHead(404);return res.end()}
 const path=req.url.slice(base.length)
 if(path.startsWith('cloud/'))return sharing.admin(req,res,path.slice(6))
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
 if(path==='auth.html')res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self' about:; frame-ancestors 'none'; base-uri 'none'")
 if(path==='publish.html')res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 if(path.startsWith('auth/'))return sites.auth(req,res,path.slice(5))
 if(path.startsWith('publish/'))return sites.publish(req,res,path.slice(8))
 if(path.startsWith('database/'))return store.route(req,res,path.slice(9))
 if(path.startsWith('backend/'))return apps.route(req,res,path.slice(8))
 if(path.startsWith('hosting/'))return sites.route(req,res,path.slice(8))
 if(req.method==='POST'&&['start','stop','restart'].includes(path)&&req.headers.origin==='http://'+req.headers.host){
  res.setHeader('Content-Type','application/json')
  try{return res.end(JSON.stringify(await service.control(path)))}catch{res.writeHead(409);return res.end()}
 }
 if(req.method!=='GET'){res.writeHead(403);return res.end()}
 if(path==='sample'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({...await sample(),service:service.status(),sharing:sharing.active()}))}
 if(!['','view.js','style.css','local.js','mail.js','auth.css','auth.html','auth.js','publish.html','publish.js','database.html','database.js','database.css','backend.html','backend.js','backend.css','hosting.html','hosting.js','hosting.css','cloud.css'].includes(path)){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',path.endsWith('js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html; charset=utf-8')
 if(path)return res.end(readFileSync(new URL(path,import.meta.url)))
 res.end(readFileSync(new URL(path||'index.html',import.meta.url),'utf8').replace('/main.tsx','./local.js').replace('</head>','<link rel="stylesheet" href="./style.css"></head>'))
 })
 server.on('close',()=>{apps.close().catch(console.error);sites.close();sharing.stop();service.stop()})
 server.listen(port,'127.0.0.1',()=>console.log('Open http://127.0.0.1:'+server.address().port+'/'+key+'/'))
 server.localPath="/"+key+"/"; return server
}
if(import.meta.main){
 try{
  const main=await listenDashboard(launch)
  process.once('SIGINT',()=>{main.close();main.closeAllConnections()})
 }catch(e){console.error('Startup failed: '+e.message);process.exitCode=1}
}
