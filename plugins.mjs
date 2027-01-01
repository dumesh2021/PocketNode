import {execFile as execFileCb,spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {accessSync,constants,existsSync,lstatSync,realpathSync} from 'node:fs'
import {chmod,mkdir,open,rename,rm} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {body,check,fail,json,samePath} from './files.mjs'
import {npmCli} from './hosting-project.mjs'
import {executable as systemCloudflared} from './publish.mjs'

const execFile=promisify(execFileCb)
const defaultRoot=dirname(fileURLToPath(import.meta.url))
const CLOUDFLARED_VERSION='2026.11.0'
const CLOUDFLARED_WIN64={
 url:`https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-windows-amd64.exe`,
 sha256:'d5c1d82031da6253dcdcff64c944cd0fe063016edeb2e4fd088075fc9bd52d0a',
 filename:'cloudflared.exe',
 maxBytes:128*1024*1024
}

function safeFile(dir,file){
 try{
  const s=lstatSync(file)
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)return null
  const realDir=realpathSync(dir),realFile=realpathSync(file)
  if(!samePath(dirname(realFile),realDir))return null
  return realFile
 }catch{return null}
}

function hasModule(id){
 try{import.meta.resolve(id);return true}catch{return false}
}

function killTree(child){
 if(!child?.pid)return
 try{
  if(process.platform==='win32'){
   const killer=spawn(join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
   killer.on('error',()=>child.kill())
  }else process.kill(-child.pid,'SIGKILL')
 }catch{try{child.kill()}catch{}}
}

/** Manages optional downloadable Pocket Node plugins kept outside the base package. */
export function plugins(store,{
 fetchFn=globalThis.fetch,
 execFn=execFile,
 spawnFn=spawn,
 npmPath=npmCli,
 findSystem=systemCloudflared,
 moduleCheck=hasModule,
 isPublishing=()=>false,
 platform=process.platform,
 arch=process.arch,
 appRoot=defaultRoot,
 downloads=null
}={}){
 const root=join(store.root,'plugins')
 const binaryName=platform==='win32'?'cloudflared.exe':'cloudflared'
 let activeJob=null,closed=false,busy=false
 const lastResults=new Map(),versions=new Map()

 function cloudflaredDownload(){
  if(downloads?.cloudflared)return downloads.cloudflared
  if(platform==='win32'&&arch==='x64')return CLOUDFLARED_WIN64
  return null
 }

 function pluginBinary(id){
  if(id!=='cloudflared')return null
  const dir=join(root,'cloudflared')
  return safeFile(dir,join(dir,binaryName))
 }

 function detect(id){
  if(id==='cloudflared'){
   const local=pluginBinary('cloudflared')
   if(local)return {installed:true,source:'plugin',path:local}
   const sys=findSystem()
   if(sys)return {installed:true,source:'system',path:sys}
   return {installed:false,source:null,path:null}
  }
  if(id==='db-drivers'){
   const pg=moduleCheck('pg'),mysql=moduleCheck('mysql2/promise')
   return {installed:pg&&mysql,source:pg&&mysql?'app':null,path:null,details:{pg,mysql}}
  }
  return {installed:false,source:null,path:null}
 }

 async function verifyBinary(id,file){
  if(id==='cloudflared'){
   const {stdout,stderr}=await execFn(file,['--version'],{windowsHide:true,timeout:8000,maxBuffer:16384})
   const line=String(stdout||stderr||'').trim().split(/\r?\n/)[0]?.slice(0,120)||'Verified'
   versions.set(id,line)
   return line
  }
  if(id==='db-drivers'){
   const d=detect('db-drivers')
   check(d.installed,'PostgreSQL or MySQL driver could not be resolved after install.')
   versions.set(id,'pg + mysql2')
   return 'pg + mysql2'
  }
  return 'Verified'
 }

 function appRootWritable(){
  if(existsSync(join(appRoot,'AppxManifest.xml')))return false
  try{accessSync(appRoot,constants.W_OK);return true}catch{return false}
 }
 function catalog(){
  const cfSpec=cloudflaredDownload(),cfState=detect('cloudflared'),dbState=detect('db-drivers'),canInstallDb=appRootWritable()
  return [
   {
    id:'cloudflared',
    name:'Cloudflare Tunnel',
    category:'Public hosting',
    summary:'Publish a local static website over HTTPS to the internet with a temporary or custom link.',
    sizeLabel:'~38 MB',
    idleRam:'0 MB when idle',
    version:cfSpec?CLOUDFLARED_VERSION:'Manual',
    installed:cfState.installed,
    source:cfState.source,
    uninstallable:cfState.source==='plugin',
    autoInstall:Boolean(cfSpec),
    autoReason:cfSpec?null:`Automatic download is provided for Windows 64-bit. Place ${binaryName} manually in the plugin folder.`,
    manualPath:join(root,'cloudflared',binaryName),
    manualUrl:'https://developers.cloudflare.com/tunnel/downloads/',
    detectedVersion:versions.get('cloudflared')||null,
    lastResult:lastResults.get('cloudflared')||null,
    instructions:[
     'Click Install plugin to download the official Cloudflare Tunnel binary (SHA-256 verified) into PocketNode-data.',
     'Wait until status shows Ready. No Windows administrator prompt or PATH edit is required.',
     'Open Public hosting, choose your running local website, and publish over HTTPS.'
    ]
   },
   {
    id:'db-drivers',
    name:'MySQL & PostgreSQL Connectors',
    category:'Databases',
    summary:'Optional read-only database drivers so Databases can browse tables on existing MySQL or PostgreSQL servers.',
    sizeLabel:'~5 MB',
    idleRam:'Loaded only on external DB queries',
    version:'pg + mysql2',
    installed:dbState.installed,
    source:dbState.source,
    uninstallable:false,
    autoInstall:canInstallDb,
    autoReason:canInstallDb?null:'Microsoft Store package directory is read-only. Use SQLite locally, or install drivers in a portable build.',
    manualPath:join(appRoot,'node_modules'),
    manualUrl:null,
    detectedVersion:dbState.installed?(versions.get('db-drivers')||'pg + mysql2'):null,
    lastResult:lastResults.get('db-drivers')||null,
    instructions:[
     'Click Install plugin to run npm optional dependency install with install scripts disabled (--ignore-scripts).',
     'Wait until both PostgreSQL (pg) and MySQL (mysql2) drivers show Ready.',
     'Open Databases and switch to MySQL / PostgreSQL using a dedicated read-only account.'
    ]
   }
  ]
 }

 function state(){
  return {
   pluginRoot:root,
   activeJob:activeJob?{
    id:activeJob.id,
    phase:activeJob.phase,
    receivedBytes:activeJob.receivedBytes,
    totalBytes:activeJob.totalBytes,
    message:activeJob.message
   }:null,
   plugins:catalog()
  }
 }

 async function installCloudflared(job,spec){
  await store.directory()
  const dir=join(root,'cloudflared')
  await mkdir(dir,{recursive:true})
  const part=join(dir,spec.filename+'.partial')
  const target=join(dir,binaryName)
  job.phase='Downloading';job.message='Connecting to official download…'
  let handle
  try{
   const res=await fetchFn(spec.url,{signal:job.controller.signal,redirect:'follow'})
   check(res&&res.ok,'Download failed (HTTP '+(res?.status||'error')+')',502)
   const lenHeader=Number(res.headers?.get?.('content-length')||0)
   if(lenHeader>0){
    check(lenHeader<=spec.maxBytes,'Download exceeds maximum allowed plugin size')
    job.totalBytes=lenHeader
   }
   check(res.body,'Download stream unavailable',502)
   handle=await open(part,'w',0o700)
   const hash=createHash('sha256')
   for await(const chunk of res.body){
    if(job.cancelled||closed)throw Object.assign(Error('Installation cancelled'),{cancelled:true})
    const buf=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)
    job.receivedBytes+=buf.length
    check(job.receivedBytes<=spec.maxBytes,'Download exceeded maximum allowed plugin size')
    hash.update(buf)
    await handle.write(buf)
    job.message='Downloading…'
   }
   await handle.close();handle=null
   job.phase='Verifying';job.message='Checking SHA-256 signature…'
   const digest=hash.digest('hex').toLowerCase()
   check(digest===spec.sha256.toLowerCase(),'SHA-256 verification failed. The downloaded file was discarded.')
   await rm(target,{force:true})
   await rename(part,target)
   if(platform!=='win32')await chmod(target,0o755)
   job.message='Verifying executable…'
   try{
    const ver=await verifyBinary('cloudflared',target)
    lastResults.set('cloudflared',{ok:true,phase:'Ready',message:'Installed and verified ('+ver+').',at:Date.now()})
   }catch(e){
    await rm(target,{force:true}).catch(()=>{})
    throw Error('Downloaded file failed startup verification: '+(e.message||'unknown error'))
   }
  }finally{
   if(handle)await handle.close().catch(()=>{})
   await rm(part,{force:true}).catch(()=>{})
  }
 }

 async function installDbDrivers(job){
  job.phase='Installing';job.message='Running npm optional driver install…'
  const cli=await npmPath()
  if(job.cancelled||closed)throw Object.assign(Error('Installation cancelled'),{cancelled:true})
  await new Promise((resolve,reject)=>{
   const child=spawnFn(process.execPath,[cli,'install','--omit=dev','--include=optional','--ignore-scripts','--no-audit','--no-fund'],{
    cwd:appRoot,windowsHide:true,stdio:['ignore','pipe','pipe'],detached:platform!=='win32'
   })
   job.child=child
   let tail=''
   for(const s of [child.stdout,child.stderr])s?.on('data',d=>{tail=(tail+d).slice(-2048)})
   const timer=setTimeout(()=>{job.cancelled=true;killTree(child);reject(Error('Driver installation timed out'))},180000).unref()
   child.once('error',e=>{clearTimeout(timer);reject(e)})
   child.once('close',code=>{
    clearTimeout(timer)
    job.child=null
    if(job.cancelled||closed)return reject(Object.assign(Error('Installation cancelled'),{cancelled:true}))
    if(code!==0)return reject(Error('npm install failed (exit '+code+'). Check internet connection.'))
    resolve()
   })
  })
  job.phase='Verifying';job.message='Verifying installed drivers…'
  const ver=await verifyBinary('db-drivers')
  lastResults.set('db-drivers',{ok:true,phase:'Ready',message:'Installed and verified ('+ver+').',at:Date.now()})
 }

 function startInstall(id){
  check(!closed&&!activeJob,'Another plugin operation is already running',409)
  const item=catalog().find(p=>p.id===id)
  check(item,'Unknown plugin',404)
  check(item.autoInstall,item.autoReason||'Automatic installation is not available on this platform')
  const controller=new AbortController()
  const job=activeJob={id,phase:'Starting',receivedBytes:0,totalBytes:0,message:'Starting installation…',controller,cancelled:false,child:null}
  lastResults.delete(id)
  job.promise=(async()=>{
   try{
    if(id==='cloudflared')await installCloudflared(job,cloudflaredDownload())
    else if(id==='db-drivers')await installDbDrivers(job)
   }catch(e){
    const cancelled=Boolean(job.cancelled||e?.cancelled||e?.name==='AbortError')
    const phase=cancelled?'Cancelled':'Failed'
    lastResults.set(id,{ok:false,phase,message:cancelled?'Installation cancelled.':(e.message||'Plugin installation failed.'),at:Date.now()})
   }finally{
    if(activeJob===job)activeJob=null
   }
  })()
  return state()
 }

 async function uninstall(id){
  check(!activeJob,'Wait for the current plugin operation to finish',409)
  check(id==='cloudflared','Only downloaded standalone plugins can be uninstalled here')
  check(!isPublishing(),'Stop active public hosting before uninstalling Cloudflare Tunnel',409)
  const local=pluginBinary('cloudflared')
  check(local,'Cloudflare Tunnel is not installed as a Pocket Node plugin',404)
  await rm(join(root,'cloudflared'),{recursive:true,force:true})
  versions.delete('cloudflared')
  lastResults.set('cloudflared',{ok:true,phase:'Removed',message:'Plugin removed from PocketNode-data.',at:Date.now()})
  return state()
 }

 async function verify(id){
  check(!activeJob,'Wait for the current plugin operation to finish',409)
  const item=catalog().find(p=>p.id===id)
  check(item,'Unknown plugin',404)
  const d=detect(id)
  check(d.installed,'Plugin is not installed yet',404)
  const ver=await verifyBinary(id,d.path)
  lastResults.set(id,{ok:true,phase:'Ready',message:'Verified ('+ver+').',at:Date.now()})
  return state()
 }

 function cancel(){
  check(activeJob,'No plugin installation is running',409)
  activeJob.cancelled=true
  activeJob.message='Cancelling…'
  activeJob.controller.abort()
  if(activeJob.child)killTree(activeJob.child)
  return state()
 }

 async function route(req,res,action){
  try{
   if(action==='state'&&req.method==='GET')return json(res,state())
   check(req.method==='POST'&&req.headers.origin==='http://'+req.headers.host&&req.headers['x-pocket-node']==='plugins','Invalid request',403)
   check(!busy,'Please wait for the current request to finish',409)
   busy=true
   try{
    const data=await body(req,4096)
    if(action==='install'){
     check(data.confirm===true,'Confirm plugin installation')
     return json(res,startInstall(data.id))
    }
    if(action==='cancel')return json(res,cancel())
    if(action==='uninstall')return json(res,await uninstall(data.id))
    if(action==='verify')return json(res,await verify(data.id))
    check(false,'Unknown plugin action',404)
   }finally{busy=false}
  }catch(e){fail(res,e)}
 }

 return {
  route,
  state,
  find:id=>detect(id).path,
  whenIdle:()=>activeJob?.promise||Promise.resolve(),
  close(){
   closed=true
   if(activeJob){
    activeJob.cancelled=true
    activeJob.controller.abort()
    if(activeJob.child)killTree(activeJob.child)
   }
  }
 }
}
