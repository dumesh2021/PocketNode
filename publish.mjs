import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {homedir,tmpdir} from 'node:os'
import {join,delimiter,isAbsolute} from 'node:path'
import {existsSync,mkdtempSync,writeFileSync,rmSync,statSync} from 'node:fs'
import {check,body,json,fail} from './files.mjs'

const credentials=join(homedir(),'.cloudflared')
export function executable(){
 const binary=process.platform==='win32'?'cloudflared.exe':'cloudflared'
 const dirs=[...['ProgramFiles','ProgramFiles(x86)'].filter(k=>process.env[k]).map(k=>join(process.env[k],'cloudflared')),
  ...(process.env.PATH||'').split(delimiter)]
 for(const dir of dirs){
  if(!isAbsolute(dir))continue
  const file=join(dir,binary)
  try{if(statSync(file).isFile())return file}catch{}
 }
 return null
}
export function customSettings(domain,id,origin){
 check(typeof domain==='string'&&typeof id==='string','Enter a hostname and tunnel UUID')
 const host=domain.trim().toLowerCase()
 check(host.length<254&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)&&!/[.](local|internal|localhost|invalid|test)$/.test(host),'Enter a domain such as app.example.com')
 check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id),'Invalid tunnel UUID')
 const uuid=id.toLowerCase(),file=join(credentials,uuid+'.json')
 return {host,file,uuid,target:uuid+'.cfargotunnel.com',yaml:[
  'tunnel: '+uuid,'credentials-file: '+JSON.stringify(file),'ingress:',
  '  - hostname: '+host,'    service: '+origin,'  - service: http_status:404',''
 ].join('\n')}
}
export function publisher(sites,{find=executable,launch=spawn,exists=existsSync}={}){
 let active=null,notice=''
 function stop(message=''){
  const a=active
  if(!a)return
  active=null;notice=message
  clearTimeout(a.timer)
  delete a.site.publication
  if(a.child&&!a.child.killed){try{a.child.kill()}catch{}}
  if(a.dir){try{rmSync(a.dir,{recursive:true,force:true})}catch{}}
 }
 function start(data){
  check(!active,'Stop the current publication first',409)
  const site=sites.get(data.port)
  check(site&&!site.lan&&site.id===data.id,'Select a running local website')
  check(!site.proxy,'Detach the local API proxy before public hosting')
  check(!site.auth?.required||data.kind==='custom','Protected sites require a registered custom HTTPS domain')
  check(data.confirm===true,'Confirm public access')
  check(['quick','custom'].includes(data.kind),'Invalid mode')
  const binary=find()
  check(binary,'Install cloudflared and restart Pocket Node',409)
  const origin='http://127.0.0.1:'+site.port
  const settings=data.kind==='custom'?customSettings(data.domain,data.uuid,origin):null
  if(settings)check(exists(settings.file),'Tunnel credentials missing in your .cloudflared folder')
  else check(!['config.yml','config.yaml'].some(f=>exists(join(credentials,f))),'An existing Cloudflare configuration may conflict. Use a dedicated named tunnel.')
  const a=active={site,host:settings?.host||'',proof:randomBytes(24).toString('hex'),kind:data.kind,target:settings?.target}
  notice=''
  site.publication=a
  try{
   let args=['tunnel','--url',origin]
   if(settings){
    a.dir=mkdtempSync(join(tmpdir(),'pocket-node-'))
    const config=join(a.dir,'site.yml')
    writeFileSync(config,settings.yaml,{mode:0o600})
    args=['tunnel','--config',config,'run',settings.uuid]
   }
   const child=a.child=launch(binary,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],shell:false})
   for(const stream of [child.stdout,child.stderr]){
    let tail=''
    stream.on('data',chunk=>{
     if(active!==a||a.host)return
     tail=(tail+chunk).slice(-8192)
     const match=tail.match(/https:\/\/([a-z0-9-]{1,63}\.trycloudflare\.com)(?=[\s/|]|$)/i)
     if(match){a.host=match[1].toLowerCase();clearTimeout(a.timer)}
    })
   }
   child.on('error',()=>{if(active===a)stop('Connector failed to launch. Check cloudflared permissions.')})
   child.once('close',()=>{if(active===a)stop('Connector exited. Check network, credentials and configuration.')})
   if(!settings)a.timer=setTimeout(()=>{if(active===a)stop('No temporary address received within 60 seconds.')},60000).unref()
  }catch{stop();check(false,'Cannot launch cloudflared. Check installation and permissions.',409)}
 }
 function state(){
  return {installed:Boolean(find()),notice,sites:[...sites.values()].filter(s=>!s.lan).map(({port,id,root})=>({port,id,root})),
   active:active?{kind:active.kind,port:active.site.port,root:active.site.root,host:active.host,target:active.target,proof:active.proof}:null}
 }
 async function route(req,res,action){
  try{
   if(action==='state'&&req.method==='GET')return json(res,state())
   check(req.method==='POST'&&req.headers.origin==='http://'+req.headers.host&&req.headers['x-pocket-node']==='publish','Invalid request',403)
   const data=await body(req)
   if(action==='start')start(data)
   else if(action==='stop')stop()
   else check(false,'Invalid action')
   json(res,state())
  }catch(e){fail(res,e)}
 }
 return {route,stop,isActive:()=>Boolean(active),remove(site){if(active?.site===site)stop('Local site stopped.')}}
}
