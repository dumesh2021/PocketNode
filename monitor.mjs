import {databases} from './database.mjs'
import {backend} from './backend.mjs'
import {hosting} from './hosting.mjs'
import {cloud} from './cloud.mjs'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {engine} from './engine.mjs'
import {createSampler} from './telemetry.mjs'
import {fail} from './files.mjs'
import {listenDashboard} from './dashboard-port.mjs'
import {security} from './security.mjs'
import {releaseInfo} from './release-info.mjs'
import {plugins} from './plugins.mjs'
const defaultSampler=createSampler()
export const sample=()=>defaultSampler.read()
const assets=new Map()
const dashboardSupport='<div class="pn-support" role="contentinfo"><span>Developed by Neuradesk</span><a id="pn-context-guide" href="./guide.html?section=overview">User guide</a><a href="./privacy.html">Privacy Policy</a><a href="./terms.html">Terms &amp; Conditions</a></div>'
function asset(path){
 const name=path||'index.html'
 if(!assets.has(name)){
  const file=readFileSync(new URL(name,import.meta.url))
  assets.set(name,path?file:file.toString('utf8').replace('/main.tsx','./local.js').replace('</head>','<link rel="stylesheet" href="./style.css"><link rel="stylesheet" href="./guide.css"></head>').replace('<div id="root"></div>','<div id="root"></div>'+dashboardSupport))
 }
 return assets.get(name)
}
export function launch(port=0,interfaces,dataRoot,connector,getKeys,send,options={}){
 const store=databases(dataRoot),guard=security(store),apps=backend(store),pluginManager=plugins(store,{isPublishing:()=>sites?.isPublishing(),...options.plugins}),sites=hosting(interfaces,connector||{find:()=>pluginManager.find('cloudflared')},store,getKeys,send,apps.proxyTarget,guard),service=engine(), sharing=cloud(interfaces,store,guard,{networkCheckMs:options.networkCheckMs??5000})
 store.setWriteGuard(guard.writeLocked)
 const release=releaseInfo(store)
 const sampler=createSampler()
 const key=randomBytes(16).toString('hex')
 const server=createServer(async(req,res)=>{
 try{
 const base='/'+key+'/'
 const address=server.address();if(!address){res.writeHead(503);return res.end()}
 if(!guard.guard(req,res,base,address.port))return
 const path=req.url.slice(base.length),pagePath=path.split('?')[0]
 if(path.startsWith('cloud/'))return await sharing.admin(req,res,path.slice(6))
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
 if(pagePath==='auth.html')res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self' about:; frame-ancestors 'none'; base-uri 'none'")
 if(pagePath==='publish.html')res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 if(path.startsWith('release/'))return await release(req,res,path.slice(8))
 if(path.startsWith('plugins/'))return await pluginManager.route(req,res,path.slice(8))
 if(path.startsWith('security/'))return await guard.route(req,res,path.slice(9),sites)
 if(path.startsWith('auth/'))return await sites.auth(req,res,path.slice(5))
 if(path.startsWith('publish/'))return await sites.publish(req,res,path.slice(8))
 if(path.startsWith('database/'))return await store.route(req,res,path.slice(9))
 if(path.startsWith('backend/'))return await apps.route(req,res,path.slice(8))
 if(path.startsWith('hosting/'))return await sites.route(req,res,path.slice(8))
 if(req.method==='POST'&&['start','stop','restart'].includes(path)&&req.headers.origin==='http://'+req.headers.host){
  res.setHeader('Content-Type','application/json')
  try{return res.end(JSON.stringify(await service.control(path)))}catch{res.writeHead(409);return res.end()}
 }
 if(req.method!=='GET'){res.writeHead(403);return res.end()}
 if(path==='sample'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({...await sampler.read(),service:service.status(),sharing:sharing.active()}))}
 if(path==='diagnostics'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({sample:await sampler.read(),hosting:sites.diagnostics(),backend:apps.diagnostics(),cloud:sharing.diagnostics(),service:service.status()}))}
 if(!['','guide.html','guide.js','guide-content.js','guide.css','privacy.html','terms.html','setup.html','setup.js','release.html','release.js','release.css','plugins.html','plugins.js','plugins.css','visibility.js','diagnostics.html','diagnostics.js','diagnostics.css','view.js','style.css','local.js','mail.js','auth.css','auth.html','auth.js','publish.html','publish.js','database.html','database.js','database.css','security.html','security.js','security.css','backend.html','backend.js','backend.css','hosting.html','hosting.js','hosting.css','cloud.css'].includes(pagePath)){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',pagePath.endsWith('js')?'text/javascript':pagePath.endsWith('.css')?'text/css':'text/html; charset=utf-8')
 res.end(asset(pagePath))
 }catch(e){if(!res.destroyed)fail(res,e)}
 })
 server.headersTimeout=15000;server.requestTimeout=300000
 let cleaned=false
 function cleanup(){if(cleaned)return;cleaned=true;pluginManager.close();guard.close();apps.close().catch(()=>{});sites.close();sharing.close();service.close().catch(()=>{})}
 server.on('close',cleanup)
 server.once('error',()=>{if(!server.listening)cleanup()})
 server.listen(port,'127.0.0.1',()=>{sites.beginRecovery();console.log('Open http://127.0.0.1:'+server.address().port+'/'+key+'/')})
 server.localPath="/"+key+"/"; return server
}
if(import.meta.main){
 try{
  const main=await listenDashboard(launch)
  process.once('SIGINT',()=>{main.close();main.closeAllConnections()})
 }catch(e){console.error('Startup failed: '+e.message);process.exitCode=1}
}
