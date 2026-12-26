import {authentication} from './auth.mjs'
import {publisher} from './publish.mjs'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {createServer as createSecureServer} from 'node:https'
import {once} from 'node:events'
import {extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {open} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {body,check,fail,json,locate} from './files.mjs'

import {adapters} from './cloud.mjs'
import {identity,matrix} from './identity.mjs'
import {isIPv4} from 'node:net'
import {builds,inspectProject,overlaps,validateOutput} from './hosting-project.mjs'
import {importTLS} from './hosting-tls.mjs'
import {proxy,apiPath} from './hosting-proxy.mjs'
import {startupStore} from './hosting-startup.mjs'
import {limiter,limited} from './security-limits.mjs'

export function sameNetwork(ip,peer,mask){
 if(![ip,peer,mask].every(isIPv4)||mask==='0.0.0.0')return false
 const subnet=addr=>addr.split('.').map((v,i)=>v&mask.split('.')[i]).join('.')
 return subnet(ip)===subnet(peer)
}
const mime=new Map(Object.entries({
 '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
 '.json':'application/json','.png':'image/png','.jpeg':'image/jpeg','.jpg':'image/jpeg',
 '.svg':'image/svg+xml','.webp':'image/webp','.avif':'image/avif','.gif':'image/gif',
 '.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf',
 '.wasm':'application/wasm','.webmanifest':'application/manifest+json','.txt':'text/plain'
}))
// Never rewrite requests for assets, protected endpoints, or suspicious paths.
function spaRoute(path,req){
 return /(?:^|,)\s*text\/html(?:[;,]|$)/i.test(req.headers.accept||'')&&
  path.replace(/\/$/,'').split('/').every(part=>/^[a-z0-9_~-]+$/i.test(part)&&
   !/^(api|_pn|__pocket_node_verify|assets|static|node_modules|src)$/i.test(part))
}
function accessLog(site,req,res){
 const path=(req.url||'').split('?')[0]
 const redacted=path.startsWith('/_pn/')?'/_pn/[auth]':path.slice(0,180).replace(/[\x00-\x1f\x7f]/g,'')
 res.once('finish',()=>{
  if(res.statusCode>=400)site.errors++
  site.logs.push({at:Date.now(),method:req.method,path:redacted,status:res.statusCode})
  if(site.logs.length>100)site.logs.shift()
 })
}
async function serve(site,req,res){
 accessLog(site,req,res)
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Referrer-Policy','no-referrer')
 try{
  const publication=site.publication
  const publicRequest=Boolean(publication?.host)&&req.headers.host===publication.host
  check(publicRequest||req.headers.host===(site.host||site.ip)+':'+site.port||(!site.lan&&req.headers.host==='localhost:'+site.port))
  if(publication&&req.url==='/__pocket_node_verify'&&req.method==='GET'){
   res.setHeader('Access-Control-Allow-Origin','*')
   res.setHeader('Content-Type','text/plain')
   return res.end(publication.proof)
  }
  const peer=req.socket.remoteAddress
  if(site.lan)check(sameNetwork(site.ip,peer,site.mask))
  const authEndpoint=req.url.startsWith('/_pn/')&&!['/_pn/login','/_pn/sdk.js','/_pn/methods','/_pn/session'].includes(req.url.split('?')[0])
  const retry=site.totalLimit('all')||site.peerLimit(peer||'unknown')||(authEndpoint&&(site.authTotal('all')||site.authPeer(peer||'unknown')))
  if(retry){site.securityEvent?.('hosted site rate limit');return limited(res,retry)}
  if(authEndpoint)res.once('finish',()=>{if([401,403,429].includes(res.statusCode))site.securityEvent?.('hosted sign in denied')})
  if(site.secure&&Date.now()>=site.certExpires){res.writeHead(503,{'Content-Type':'text/plain'});return res.end('Certificate expired. Stop and start with a valid certificate.')}
  if(await site.access(site,req,res,publicRequest))return
  if(site.proxy&&apiPath(req.url)){await proxy(site,req,res,site.backend,publicRequest);return}
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'});return res.end()}
  const requested=decodeURIComponent(req.url.split('?')[0].slice(1))
  let path=requested
  if(!path||path.endsWith('/'))path+='index.html'
  check(!path.split('/').some(n=>/^(node_modules|package\.json|package-lock\.json)$/i.test(n)))
  let found
  try{
   found=await locate(site.root,path)
   if(found.info.isDirectory()){path+='/index.html';found=await locate(site.root,path)}
  }catch(e){
   // Only a genuinely absent route is eligible, never a rejected sandbox path.
   if(!site.spa||e.code!=='ENOENT'||!spaRoute(requested,req))throw e
   path='index.html';found=await locate(site.root,path)
  }
  const type=mime.get(extname(path).toLowerCase())
  check(type)
  const {file,info}=found
  check(info.isFile())
  const handle=await open(file,'r')
  try{
   const stat=await handle.stat()
   check(stat.ino===info.ino&&stat.dev===info.dev&&stat.nlink===1)
   res.writeHead(200,{'Content-Type':type,'Content-Length':stat.size})
   site.requests++
   site.clients.delete(peer)
   site.clients.set(peer,Date.now())
   if(site.clients.size>64)site.clients.delete(site.clients.keys().next().value)
   if(req.method==='HEAD')res.end()
   else await pipeline(handle.createReadStream(),res)
  }finally{await handle.close()}
 }catch{
  if(res.headersSent)return res.destroy()
  res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found')
 }
}
export function hosting(interfaces=adapters,connector,store,getKeys,send,backend,security){
 const sites=new Map(),builder=builds()
 const publishing=publisher(sites,connector)
 const auth=authentication(sites,store,getKeys,send,security?.vault)
 const example=fileURLToPath(new URL('./example-site/',import.meta.url))
 let busy=false,closed=false,restoring=true,restoreFailures=[],runtimeFailures=[]
 const startup=startupStore(store)
 function stop(port){
  const site=sites.get(port)
  check(site,'Site already stopped',404)
  publishing.remove(site)
  sites.delete(port)
  site.server.close()
  site.server.closeAllConnections()
 }
 async function start(data,restored=false){
  check(sites.size<10,'Stop a site first')
  const project=await inspectProject(data.root)
  const chosen=data.output??project.recommendation
  check(chosen&&project.outputs.includes(chosen),project.outputs.length?'Select one of the detected output folders':project.warnings[0]||'Choose a folder containing index.html')
  const root=chosen
  check(!builder.active||!overlaps(root,builder.active),'Wait for the build to finish before hosting',409)
  check(![...sites.values()].some(s=>s.root===root),'Folder already running',409)
  const result=await validateOutput(root)
  check(result.valid,result.issues[0]||'Invalid build output')
  let port=data.port??0
  const requestedPort=port
  check(Number.isInteger(port)&&(port===0||port>=1024&&port<=65535),'Choose a port from 1024 to 65535')
  const lan=data.mode==='lan'
  check(!data.mode||lan||data.mode==='local','Invalid network mode')
  check(!data.remember||!lan,'Only local websites may be restored automatically')
  check(!overlaps(root,store.root)&&!overlaps(project.root,store.root),'Keep website/project folders outside PocketNode-data')
  const adapter=lan?interfaces().find(i=>i.ip===data.ip):null
  if(lan)check(adapter&&sameNetwork(adapter.ip,adapter.ip,adapter.mask),'Select an available network')
  const ip=lan?adapter.ip:'127.0.0.1'
  const secure=lan&&data.tls===true
  if(sites.has(port)&&data.autoPort===true)port=0
  check(!sites.has(port),'Port already used by another site',409)
  const site={id:randomUUID(),root,projectRoot:project.root,framework:project.framework,spa:data.spa===true,requests:0,errors:0,logs:[],lan,secure,ip,host:ip,requestedPort,mask:adapter?.mask,clients:new Map()}
  // Reject hosting or rebuilding folders containing any loaded PEM key.
  check(![...sites.values()].some(s=>s.tlsFiles?.some(f=>overlaps(root,f))),'This folder contains a certificate or key used by a running site.')
  if(secure){
   if(data.tlsSource==='import'){
    const imported=await importTLS(data,ip,[root,project.root,...[...sites.values()].flatMap(s=>[s.root,s.projectRoot])])
    site.identity=imported;site.host=imported.host;site.fingerprint=imported.fingerprint;site.certExpires=imported.expires
    site.tlsSource='import';site.tlsFiles=imported.files
   }else{
    site.identity=identity(ip);site.fingerprint=site.identity.fingerprint;site.certExpires=Date.now()+86400000;site.tlsSource='temporary'
   }
  }
  site.totalLimit=limiter({max:1800})
  site.peerLimit=limiter({max:600})
  site.authTotal=limiter({max:180})
  site.authPeer=limiter({max:60})
  site.securityEvent=security?.publicEvent
  site.access=auth.handle
  site.backend=backend
  await auth.load(site)
  for(let attempt=0;;attempt++){
   try{await bind(site,port);break}catch(e){
    if(e.code!=='EADDRINUSE'||attempt>=4||port&&data.autoPort!==true)throw e
    port=0
   }
  }
  if(closed){site.server?.close();return}
  sites.set(site.port,site)
  auth.refreshSite(site)
  if(data.remember||restored){
   try{if(!restored)await startup.put(site);site.remember=true}catch(e){stop(site.port);throw e}
  }
  return site
 }
 async function bind(site,port){
  const listener=(req,res)=>serve(site,req,res)
  const server=site.secure?createSecureServer({key:site.identity.key,cert:site.identity.cert,minVersion:'TLSv1.2'},listener):createServer(listener)
  server.requestTimeout=30000;server.headersTimeout=15000
  server.listen(port,site.ip)
  try{await once(server,'listening')}catch(e){throw Object.assign(Error('Port unavailable. Leave it blank for automatic selection or enable fallback.'),{status:409,code:e.code})}
  Object.assign(site,{server,port:server.address().port})
  if(closed){server.close();return}
  if(sites.has(site.port)&&sites.get(site.port)!==site){server.close();server.closeAllConnections();throw Object.assign(Error('Port already used. Try again.'),{status:409,code:'EADDRINUSE'})}
  server.on('error',()=>{if(sites.get(site.port)===site&&site.server===server){publishing.remove(site);sites.delete(site.port);server.close();server.closeAllConnections();runtimeFailures.push({root:site.projectRoot,port:site.port,message:'Listener stopped unexpectedly. Start the site again.'});if(runtimeFailures.length>10)runtimeFailures.shift()}})
  site.url=(site.secure?'https://':'http://')+(site.host||site.ip)+':'+site.port+'/'
  if(site.lan)site.qr=matrix(site.url)
 }
 async function restart(port){
  const site=sites.get(port)
  check(site,'Site already stopped',404)
  check(!builder.active||!overlaps(site.root,builder.active),'Wait for the build to finish',409)
  if(site.lan){
   const adapter=interfaces().find(n=>n.ip===site.ip)
   check(adapter&&sameNetwork(adapter.ip,adapter.ip,adapter.mask),'Network unavailable. Stop and select another adapter.',409)
   site.mask=adapter.mask
  }
  check(!site.secure||site.certExpires>Date.now(),'Certificate expired. Stop and start with a valid certificate.')
  const result=await validateOutput(site.root)
  check(result.valid,result.issues[0]||'Invalid build output')
  // Keep auth configuration, sessions, ID and public connector bound to the same origin.
  await new Promise(resolve=>{site.server.close(resolve);site.server.closeAllConnections()})
  if(closed)return
  try{await bind(site,port)}catch(e){publishing.remove(site);sites.delete(port);throw e}
 }
 async function reloadTLS(site){
  check(site?.secure&&site.tlsSource==='import','Only imported certificates can be reloaded.')
  const [certPath,keyPath]=site.tlsFiles
  const imported=await importTLS({hostname:site.host,certPath,keyPath},site.ip,[...sites.values()].flatMap(s=>[s.root,s.projectRoot]))
  check(sites.get(site.port)===site,'Site stopped',409)
  site.server.setSecureContext({key:imported.key,cert:imported.cert,minVersion:'TLSv1.2'})
  site.identity=imported;site.fingerprint=imported.fingerprint;site.certExpires=imported.expires;site.tlsFiles=imported.files
 }
 async function recover(){
  try{
   const saved=await startup.list()
   for(const item of saved){
    if(closed)break
    try{await start({...item,mode:'local',remember:true,autoPort:false},true)}
    catch(e){restoreFailures.push({root:item.root,port:item.port,message:e.status?e.message:'Could not restore website'})}
   }
  }catch{restoreFailures.push({root:null,port:null,message:'Could not read startup configuration.'})}
  finally{restoring=false}
 }
 let recovery=Promise.resolve(),recoveryStarted=false
 function beginRecovery(){if(!recoveryStarted&&!closed){recoveryStarted=true;recovery=recover()}return recovery}
 function state(){
  const networks=interfaces()
  return {example,networks,restoring,restoreFailures,runtimeFailures,backend:backend?.()||null,build:builder.state(),building:Boolean(builder.active),sites:[...sites.values()].map(({root,projectRoot,framework,spa,port,requests,errors,logs,url,qr,lan,secure,tlsSource,fingerprint,certExpires,requestedPort,clients,ip,proxy,remember})=>({
   root,projectRoot,framework,spa,port,requests,errors,logs,url,qr,lan,secure,tlsSource,fingerprint,certExpires,requestedPort,remember:Boolean(remember),proxy:proxy?{name:proxy.name,port:proxy.port,connected:backend?.()?.id===proxy.id}:null,available:!lan||networks.some(n=>n.ip===ip),
   recent:[...clients].reverse().filter(([,time])=>Date.now()-time<600000)
  }))}
 }
 async function route(req,res,action){
  try{
   if(action==='state'&&req.method==='GET')return json(res,state())
   check(['start','stop','restart','inspect','build','cancel-build','proxy-enable','proxy-disable','remember','forget-startup','reload-tls'].includes(action)&&req.method==='POST'&&req.headers.origin==='http://'+req.headers.host,'Invalid request',403)
   // Additional header for new browser-triggered inspection and execution routes.
   if(['inspect','build','cancel-build','restart','proxy-enable','proxy-disable','remember','forget-startup','reload-tls'].includes(action))check(req.headers['x-pocket-node']==='hosting','Invalid request',403)
   const data=await body(req)
   await recovery
   check(!busy&&!closed,'Please retry',409)
   busy=true
   try{
    if(action==='inspect')return json(res,await inspectProject(data.root))
    if(action==='start')await start(data)
    else if(action==='stop'){
     const site=sites.get(data.port);check(site,'Site already stopped',404)
     if(site.remember)await startup.remove(site.projectRoot)
     stop(data.port)
    }
    else if(action==='remember'){
     const site=sites.get(data.port);check(site&&!site.lan,'Only local websites may be restored automatically')
     check(typeof data.enabled==='boolean','Choose restore setting')
     if(data.enabled)await startup.put(site);else await startup.remove(site.projectRoot)
     site.remember=data.enabled
    }
    else if(action==='forget-startup'){
     check(restoreFailures.some(x=>x.root===data.root)&&typeof data.root==='string','Unknown saved site')
     await startup.remove(data.root);restoreFailures=restoreFailures.filter(x=>x.root!==data.root)
    }
    else if(action==='proxy-enable'){
     const site=sites.get(data.port),target=backend?.()
     check(site&&!site.lan&&!site.publication,'Use an unpublished local website')
     check(target&&data.confirm===true&&data.backendId===target.id,'Start the managed backend and confirm attachment')
     site.proxy={...target}
    }
    else if(action==='proxy-disable'){
     const site=sites.get(data.port);check(site,'Choose a running website');delete site.proxy
    }
    else if(action==='reload-tls')await reloadTLS(sites.get(data.port))
    else if(action==='restart')await restart(data.port)
    else if(action==='cancel-build')builder.cancel()
    else{
     check(data.trusted===true,'Confirm you trust the project and its build scripts',403)
     const project=await inspectProject(data.root)
     check(![...sites.values()].some(s=>s.tlsFiles?.some(f=>overlaps(project.root,f))),'Build folder contains a certificate or key used by a running site.')
     check(![...sites.values()].some(s=>overlaps(s.root,project.root)),'Stop sites using this folder before building',409)
     await builder.start(project)
    }
   }finally{busy=false}
   json(res,state())
  }catch(e){fail(res,e)}
 }
 return {route,beginRecovery,diagnostics:()=>({sites:sites.size,lan:[...sites.values()].filter(s=>s.lan).length,requests:[...sites.values()].reduce((n,s)=>n+s.requests,0),errors:[...sites.values()].reduce((n,s)=>n+s.errors,0),restoring,restoreFailures:restoreFailures.length,runtimeFailures:runtimeFailures.length}),auth:auth.route,refreshVault:auth.refreshVault,publish:publishing.route,isPublishing:()=>publishing.isActive(),count:()=>sites.size,close(){closed=true;builder.close();for(const port of sites.keys())stop(port)}}
}
