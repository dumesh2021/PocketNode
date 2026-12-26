import {createServer} from 'node:https'
import {randomBytes} from 'node:crypto'
import {networkInterfaces} from 'node:os'
import {readFileSync} from 'node:fs'
import {once} from 'node:events'
import {resolve,relative,isAbsolute,sep} from 'node:path'
import {collections} from './cloud-collections.mjs'
import {bundle} from './cloud-bundle.mjs'
import {identity,matrix} from './identity.mjs'
import {check,json,body,folder,files,fail} from './files.mjs'
import {limiter,limited} from './security-limits.mjs'
import {transferBudget} from './transfer.mjs'

export function adapters(){
 let devices
 try{devices=networkInterfaces()}catch{return []}
 return Object.entries(devices).flatMap(([name,items])=>items.filter(i=>i.family==='IPv4'&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)).map(i=>({name,ip:i.address,mask:i.netmask})))
}
const assetCache=new Map()
function asset(res,url,admin){
 const type={'/':'text/html','/cloud.js':'text/javascript','/cloud.css':'text/css','/visibility.js':'text/javascript','/guide.css':'text/css','/guide.html':'text/html','/guide.js':'text/javascript','/guide-content.js':'text/javascript','/privacy.html':'text/html','/terms.html':'text/html'}[url.pathname]
 if(!type||admin&&['/guide.html','/guide.js','/guide-content.js','/privacy.html','/terms.html'].includes(url.pathname))return false
 res.setHeader('Content-Type',type+'; charset=utf-8')
 const file=url.pathname==='/'?'cloud.html':url.pathname.slice(1)
 const key=file+':'+(file==='cloud.html'||file==='guide.html'?admin:'static')
 if(!assetCache.has(key))assetCache.set(key,readFileSync(new URL(file,import.meta.url),'utf8').replace('MODE',admin?'admin':'phone').replaceAll('SUPPORT_BASE',admin?'../':'./').replace('data-audience="admin"',admin?'data-audience="admin"':'data-audience="phone"'))
 res.end(assetCache.get(key))
 return true
}
export function cloud(interfaces=adapters,store,security,{networkCheckMs=5000}={}){
 let root='',server,share=null,busy=false,scans=0,bundles=0,lists=0,closed=false,networkTimer,expiryTimer,notice=''
 const budget=transferBudget(),pendingPaths=new Map()
 const keyPath=p=>process.platform==='win32'?p.toLowerCase():p
 function pending(target){const key=keyPath(target);pendingPaths.set(key,(pendingPaths.get(key)||0)+1);return ()=>{const value=pendingPaths.get(key)-1;if(value>0)pendingPaths.set(key,value);else pendingPaths.delete(key)}}
 const sessions=new Map()
 function expire(){
  for(const [id,s] of sessions)if(Date.now()-s.last>1800000)sessions.delete(id)
 }
 function stop(reason=''){
  sessions.clear();share=null;notice=reason
  clearInterval(networkTimer);clearTimeout(expiryTimer);networkTimer=expiryTimer=undefined
  if(server){const old=server;server=null;old.close();old.closeAllConnections()}
 }
 async function routeFiles(req,res,url,writable,admin=false){
  const selectedRoot=root,selectedServer=server
  const cancelled=()=>closed||res.destroyed||root!==selectedRoot||(!admin&&server!==selectedServer)
  const hidden=path=>pendingPaths.has(keyPath(resolve(selectedRoot,path)))
  const options={cancelled,hidden,pending}
  if(url.pathname==='/collections')return collections(req,res,url,selectedRoot,store,admin)
  if(['GET','HEAD'].includes(req.method)&&url.pathname==='/bundle'){
   check(!url.searchParams.getAll('path').some(hidden),'File transfer in progress; retry',409)
   check(bundles<2,'Two archive downloads are already running',429);bundles++
   try{return await budget.run(false,()=>bundle(req,res,url,selectedRoot))}finally{bundles--}
  }
  if(req.method==='GET'&&url.pathname==='/photos'){
   check(scans<2,'Photo library is scanning. Retry shortly.',429);scans++
   try{return await files(req,res,url,selectedRoot,writable,options)}finally{scans--}
  }
  if(req.method==='GET'&&url.pathname==='/list'){
   check(lists<3,'Folder listing busy. Retry shortly.',429);lists++
   try{return await files(req,res,url,selectedRoot,writable,options)}finally{lists--}
  }
  if(req.method==='POST'&&url.pathname==='/upload'||['GET','HEAD'].includes(req.method)&&['/preview','/video','/download'].includes(url.pathname)){
   return budget.run(req.method==='POST',()=>files(req,res,url,selectedRoot,writable,options))
  }
  return files(req,res,url,selectedRoot,writable,options)
 }
 async function start(ip,write){
  check(!closed&&root&&!server&&interfaces().some(i=>i.ip===ip),'Choose a private network and folder')
  const {cert,key,fingerprint}=identity(ip)
  const password=randomBytes(9).toString('base64url')
  let attempts=[]
  const totalLimit=limiter({max:1200}),peerLimit=limiter({max:300})
  const listener=createServer({cert,key},async(req,res)=>{
   try{
    const origin=share?.url
    check(server===listener&&origin==='https://'+req.headers.host,'Unavailable',403)
    const url=prepare(req,res,origin)
    const retry=totalLimit('all')||peerLimit(req.socket.remoteAddress||'unknown')
    if(retry){security?.publicEvent('cloud rate limit');return limited(res,retry)}
    if(req.method==='GET'&&asset(res,url,false))return
    expire()
    if(url.pathname==='/login'&&req.method==='POST'){
     attempts=attempts.filter(t=>Date.now()-t<60000)
     if(attempts.length>=10){security?.publicEvent('cloud login rate limit');return limited(res,60)}
     attempts.push(Date.now())
     if((await body(req)).password!==password){security?.publicEvent('cloud login denied');check(false,'Incorrect password',401)}
     check(server===listener&&sessions.size<20,'Unavailable',403)
     const id=randomBytes(24).toString('hex')
     sessions.set(id,{ip:req.socket.remoteAddress,last:Date.now()})
     res.setHeader('Set-Cookie','__Host-node'+listener.address().port+'='+id+'; Path=/; HttpOnly; Secure; SameSite=Strict')
     return json(res,{write})
    }
    const id=req.headers.cookie?.split('; ').find(x=>x.startsWith('__Host-node'+listener.address().port+'='))?.split('=')[1]
    const s=sessions.get(id)
    check(s&&s.ip===req.socket.remoteAddress,'Sign in',401)
    s.last=Date.now()
    if(url.pathname==='/state')return json(res,{write})
    if(url.pathname==='/logout'&&req.method==='POST'){sessions.delete(id);return json(res,{})}
    await routeFiles(req,res,url,write)
   }catch(e){fail(res,e)}
  })
  listener.requestTimeout=300000;listener.headersTimeout=15000
  listener.listen(0,ip)
  try{await once(listener,'listening')}catch{throw Object.assign(Error('Could not bind this network'),{status:409})}
  if(closed){listener.close();listener.closeAllConnections();check(false,'Application is closing',409)}
  server=listener;notice=''
  listener.on('error',()=>{if(server===listener)stop('Sharing stopped after a network listener error. Start sharing again.')})
  listener.once('close',()=>{if(server===listener)stop('Sharing listener closed. Start sharing again.')})
  const url='https://'+ip+':'+listener.address().port
  share={url,password,fingerprint,write,qr:matrix(url)}
  expiryTimer=setTimeout(()=>{if(server===listener)stop('Wi-Fi sharing expired. Start a new share.')},8*3600000);expiryTimer.unref()
  let missing=0
  networkTimer=setInterval(()=>{
   if(server!==listener)return
   try{missing=interfaces().some(i=>i.ip===ip)?0:missing+1}catch{missing++; }
   if(missing>=2)stop('Network address lost. Select an available network and start a new share.')
  },networkCheckMs);networkTimer.unref()
 }
 function prepare(req,res,origin){
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  check(['GET','HEAD'].includes(req.method)||req.method==='POST'&&req.headers.origin===origin,'Invalid origin',403)
  return new URL(req.url,origin)
 }
 async function admin(req,res,path){
  try{
   check(!closed,'Application is closing',409)
   req.url='/'+path
   const url=prepare(req,res,'http://'+req.headers.host)
   if(req.method==='GET'&&asset(res,url,true))return
   if(url.pathname==='/state'){
    expire()
    return json(res,{root,share,notice,interfaces:interfaces(),devices:[...sessions.values()]})
   }
   if(req.method==='POST'&&['/select','/start','/stop'].includes(url.pathname)){
    check(!busy,'Please retry',409);busy=true
    try{
     const data=await body(req)
     if(url.pathname==='/select'){
      check(!server,'Stop sharing first');const chosen=await folder(data.path)
      await store.directory()
      const inside=(a,b)=>{const rel=relative(resolve(a),resolve(b));return rel===''||(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel))}
      check(!inside(chosen,store.root)&&!inside(store.root,chosen),'Choose a folder outside PocketNode-data')
      root=chosen;notice=''
     }
     if(url.pathname==='/start')await start(data.ip,data.write===true)
     if(url.pathname==='/stop')stop()
     return json(res,{})
    }finally{busy=false}
   }
   await routeFiles(req,res,url,true,true)
  }catch(e){fail(res,e)}
 }
 return {admin,stop,active:()=>Boolean(share),close(){closed=true;stop()},diagnostics:()=>({...budget.status(),activeScans:scans,activeLists:lists,activeBundles:bundles,sharing:Boolean(share),sessions:sessions.size})}
}

