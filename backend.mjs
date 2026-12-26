import {spawn} from 'node:child_process'
import {Worker} from 'node:worker_threads'
import {randomUUID} from 'node:crypto'
import {createServer,createConnection} from 'node:net'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {folder,locate,body,check,json,fail} from './files.mjs'

const host='127.0.0.1'
const example=fileURLToPath(new URL('./example-api/',import.meta.url))
async function inspect(path,entry){
 const root=await folder(path)
 let pkg={}
 try{
  const {file,info}=await locate(root,'package.json')
  check(info.size<1048576,'Manifest too large')
  pkg=JSON.parse(await readFile(file,'utf8'))
 }catch(e){if(e.status)throw e;check(false,'Select a folder with valid package.json')}
 const start=typeof pkg.scripts?.start==='string'?pkg.scripts.start.match(/^node\s+([\w./-]+)$/)?.[1]:null
 const choices=entry?[entry]:[start,pkg.main,'server.js','index.js','app.js','server.mjs','index.mjs']
 let script=''
 for(const item of choices){
  if(typeof item!=='string'||!/[.](mjs|cjs|js)$/i.test(item))continue
  const name=item.replace(/^\.\//,'')
  if((await locate(root,name).catch(()=>null))?.info.isFile()){script=name;break}
 }
 return {root,name:String(pkg.name||'Node application'),entry:script,dependencies:Object.keys(pkg.dependencies||{}).length}
}
function variables(text=''){
 check(typeof text==='string')
 const env=Object.create(null)
 for(const line of text.split(/\r?\n/)){
  if(!line.trim()||line.trim().startsWith('#'))continue
  const match=/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
  check(match&&!/^(HOST|PORT|PATH|SYSTEMROOT|NODE_OPTIONS|NODE_PATH)$/i.test(match[1])&&!line.includes('\0'),'Use KEY=value per line. HOST, PORT and runtime paths are reserved.')
  env[match[1]]=match[2]
 }
 return env
}
async function available(port){
 check(Number.isInteger(port)&&(port===0||port>=1024&&port<=65535),'Invalid port')
 const probe=createServer()
 try{
  probe.listen(port,host);await once(probe,'listening')
  return probe.address().port
 }catch{check(false,'Port unavailable',409)}
 finally{probe.close()}
}
function ready(port){
 return new Promise(resolve=>{
  const s=createConnection({host,port})
  const finish=ok=>{s.destroy();resolve(ok)}
  s.setTimeout(350,()=>finish(false))
  s.once('connect',()=>finish(true));s.once('error',()=>finish(false))
 })
}
export function backend(store){
 let config,job,timer,closed=false,busy=false,attempts=0,phase='Idle',generation=0,recovering=false
 const logs=[]
 function log(text){
  let line=String(text).slice(-4096).trimEnd()
  for(const value of Object.values(config?.env||{}))if(value)line=line.replaceAll(value,'[hidden]')
  logs.push(new Date().toLocaleTimeString()+'  '+line)
  if(logs.length>100)logs.shift()
 }
 async function probe(current){
  if(!current||job!==current||current.stopping||phase!=='Running')return false
  if(current.probedAt&&Date.now()-current.probedAt<500)return current.ready
  if(!current.probe)current.probe=ready(current.port).then(value=>{
   current.ready=Boolean(value&&job===current&&!current.stopping);current.probedAt=Date.now();return current.ready
  }).finally(()=>{current.probe=null})
  return current.probe
 }
 function warm(current){
  if(job!==current||current.stopping||closed)return
  probe(current).then(ok=>{if(!ok&&job===current&&!current.stopping&&!closed&&Date.now()-current.started<10000){
   current.readyTimer=setTimeout(()=>warm(current),500);current.readyTimer.unref()
  }}).catch(()=>{})
 }
 async function state(){
  const current=job
  const live=await probe(current)&&job===current
  return {example,phase,logs,attempts,active:Boolean(job||timer||recovering),installing:phase==='Installing',
   app:config?.app,mode:config?.mode,port:config?.port,url:live?'http://'+host+':'+config.port+'/':null}
 }
 function run(install=false){
  check(!closed&&!job,'Backend busy',409)
  const {app,env,port,mode}=config
  const options={cwd:app.root,windowsHide:true,stdio:['ignore','pipe','pipe']}
  let child
  const worker=!install&&mode==='worker'
  try{
   if(install){
    const cli=join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js')
    child=spawn(process.execPath,[cli,'install','--ignore-scripts','--no-audit','--no-fund'],options)
   }else{
    const file=join(app.root,app.entry)
    const runtime={...process.env,...env,HOST:host,PORT:String(port)}
    delete runtime.POCKET_NODE_DB
    if(config.database)runtime.POCKET_NODE_DB=config.database
    child=worker?new Worker(file,{env:runtime,execArgv:[],stdout:true,stderr:true}):spawn(process.execPath,[file],{...options,env:runtime})
   }
  }catch(e){phase='Failed';log(e.message);check(false,'Launch failed: '+e.code)}
  phase=install?'Installing':'Running'
  if(!install)config.id=randomUUID()
  const current=job={child,worker,port,ready:false,started:Date.now()}
  log(phase+' '+app.name)
  for(const stream of [child.stdout,child.stderr])stream?.on('data',data=>{if(job===current)log(data)})
  child.on('error',e=>{if(job===current)log(e.message)})
  const finished=code=>{
   if(job!==current)return
   clearTimeout(current.readyTimer);job=null
   log('Exit code '+code)
   phase=current.stopping?'Stopped':install?(code===0?'Installed':'Install failed'):code===0?'Stopped':'Crashed'
   if(phase==='Crashed'&&config.auto&&!closed&&attempts<3){
    phase='Retry pending'
    const delay=1000*2**attempts++
    const token=generation,previous=config
    timer=setTimeout(async()=>{
     timer=null;recovering=true
     try{
      await locate(previous.app.root,previous.app.entry)
      await available(previous.port)
      if(closed||generation!==token||config!==previous||job)return
      run()
     }catch{
      if(generation===token&&!closed){phase='Recovery blocked';log('Recovery blocked: original port or entry unavailable. Check the project and restart manually.')}
     }finally{if(generation===token)recovering=false}
    },delay)
   }
  }
  child.once('exit',finished)
  if(!worker)child.once('close',finished)
  if(!install)warm(current)
 }
 async function stop(){
  generation++;recovering=false;clearTimeout(timer);timer=null
  const current=job
  if(current){
   current.stopping=true;current.ready=false;clearTimeout(current.readyTimer)
   if(current.worker)await current.child.terminate()
   else await new Promise((resolve,reject)=>{
    const force=setTimeout(()=>{try{current.child.kill('SIGKILL')}catch{}},2500)
    const done=()=>{clearTimeout(force);clearTimeout(timeout);current.child.off('exit',done);current.child.off('close',done);resolve()}
    const timeout=setTimeout(()=>{clearTimeout(force);current.child.off('exit',done);current.child.off('close',done);reject(Error('Stop timed out'))},5000)
    current.child.once('exit',done);current.child.once('close',done)
    current.child.kill()
   })
  }
  phase='Stopped'
 }
 async function route(req,res,action){
  try{
   if(action==='state'&&req.method==='GET')return json(res,await state())
   check(req.method==='POST'&&req.headers.origin==='http://'+req.headers.host&&req.headers['x-pocket-node']==='backend','Invalid request',403)
   const data=await body(req)
   if(action==='inspect')return json(res,await inspect(data.root))
   check(!busy&&!closed,'Busy',409);busy=true
   try{
    if(action==='stop')await stop()
    else if(action==='restart'){
     check(config?.app.entry&&config.mode!=='install','Start an app first')
     await stop();attempts=0
     await locate(config.app.root,config.app.entry)
     await available(config.port);run()
    }else{
     check(action==='start'||action==='install','Invalid action')
     check(!job&&!timer&&!recovering,'Stop the current job first',409)
     check(data.trusted===true,'Confirm the project is trusted')
     const app=await inspect(data.root,data.entry)
     const install=action==='install'
     check(install||app.entry,'Choose an existing .js, .mjs or .cjs entry file')
     const database=!install&&data.database?await store.path(data.database):null
     config={id:randomUUID(),app,database,mode:install?'install':data.worker?'worker':'process',auto:data.auto===true,
      port:install?0:await available(data.port??0),env:install?{}:variables(data.env)}
     logs.length=0;attempts=0;run(install)
    }
    json(res,await state())
   }finally{busy=false}
  }catch(e){fail(res,e)}
 }
 return {route,proxyTarget(){return !closed&&phase==='Running'&&job?.ready&&!job.stopping?{id:config.id,port:config.port,name:config.app.name}:null},diagnostics:()=>({phase,attempts,active:Boolean(job||timer||recovering),ready:Boolean(job?.ready),port:config?.port||null}),close(){closed=true;return stop()}}
}
