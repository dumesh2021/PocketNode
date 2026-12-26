import {execFile} from 'node:child_process'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {check,body,json,fail} from './files.mjs'
import {securityStore} from './security-store.mjs'
import {credentialVault} from './credential-vault.mjs'
import {limiter,limited,dashboardHeaders} from './security-limits.mjs'
const run=promisify(execFile)
export async function firewallStatus(){
 if(process.platform!=='win32')return {supported:false,profiles:[],message:'Windows firewall status is available on Windows only.'}
 try{
  const exe=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const {stdout}=await run(exe,['-NoProfile','-NonInteractive','-Command','Get-NetFirewallProfile -PolicyStore ActiveStore | Select-Object Name,@{Name="Enabled";Expression={$_.Enabled.ToString()}},@{Name="DefaultInboundAction";Expression={$_.DefaultInboundAction.ToString()}},@{Name="DefaultOutboundAction";Expression={$_.DefaultOutboundAction.ToString()}} | ConvertTo-Json -Compress'],{windowsHide:true,timeout:5000,maxBuffer:16384})
  const parsed=JSON.parse(stdout)
  const profiles=(Array.isArray(parsed)?parsed:[parsed]).filter(p=>['Domain','Private','Public'].includes(p.Name)&&['True','False','NotConfigured'].includes(p.Enabled)).map(p=>({name:p.Name,enabled:p.Enabled==='True'?true:p.Enabled==='False'?false:null,inbound:String(p.DefaultInboundAction),outbound:String(p.DefaultOutboundAction)}))
  check(profiles.length===3)
  return {supported:true,profiles,message:'Read-only profile status; rules and effective policy are not audited.'}
 }catch{return {supported:true,profiles:[],message:'Firewall status unavailable. Check Windows Security manually.'}}
}
const operations=new Set(['hosting/start','hosting/stop','hosting/restart','hosting/build','hosting/proxy-enable','hosting/proxy-disable','hosting/reload-tls','auth/save','auth/protect','auth/disable','auth/revoke','publish/start','publish/stop','plugins/install','plugins/cancel','plugins/uninstall','plugins/verify','backend/start','backend/stop','backend/restart','backend/install','database/create','database/createTable','database/insert','database/update','database/delete','database/import','database/restore','database/backup','database/remove-backup','cloud/start','cloud/stop','cloud/select','security/vault-create','security/vault-unlock','security/vault-lock','security/write-lock','start','stop','restart'])
export function security(store){
 const log=securityStore(store.root),vault=credentialVault(store.root)
 const mutations=limiter({max:120}),reads=limiter({max:900})
 const denied=limiter({max:1,windowMs:60000,maxKeys:64})
 let blocked=0,busy=false,firewallCache,firewallPending,firewallAt=0
 async function cachedFirewall(){
  if(firewallCache&&Date.now()-firewallAt<30000)return firewallCache
  if(!firewallPending)firewallPending=firewallStatus().then(value=>{firewallCache=value;firewallAt=Date.now();return value}).finally(()=>{firewallPending=null})
  return firewallPending
 }
 function event(event,outcome){log.record(event,outcome)}
 function reject(res,kind,status=403,retry=0){
  blocked++
  if(!denied(kind))event(kind,'blocked')
  if(retry)return limited(res,retry)
  if(status===404){res.writeHead(404);res.end();return}
  return json(res,{error:'Invalid request'},status)
 }
 function guard(req,res,base,port){
  dashboardHeaders(res)
  if(req.headers.host!=='127.0.0.1:'+port||!req.url.startsWith(base)){
   reject(res,'dashboard access denied',404);return false
  }
  const origin='http://'+req.headers.host,site=req.headers['sec-fetch-site']
  if((site&&site!=='same-origin'&&site!=='none')||(req.headers.origin&&req.headers.origin!==origin)||(!['GET','HEAD','POST'].includes(req.method))||(req.method==='POST'&&req.headers.origin!==origin)){
   reject(res,'dashboard origin denied');return false
  }
  const retry=(req.method==='POST'?mutations:reads)('dashboard')
  if(retry){reject(res,'dashboard rate limit',429,retry);return false}
  const path=req.url.slice(base.length).split('?')[0]
  if(req.method==='POST'&&operations.has(path)){
   res.once('finish',()=>event(path.replace('/',' ').replaceAll(/[A-Z]/g,m=>' '+m.toLowerCase()),res.statusCode<400?'ok':res.statusCode===401||res.statusCode===403||res.statusCode===429?'blocked':'failed'))
  }
  return true
 }
 function publicEvent(kind){if(!denied(kind))event(kind,'blocked')}
 async function route(req,res,action,auth){
  try{
   if(action==='state'&&req.method==='GET')return json(res,{...log.status(),vault:vault.status(),blocked})
   if(action==='firewall'&&req.method==='GET')return json(res,await cachedFirewall())
   check(req.method==='POST'&&req.headers['x-pocket-node']==='security','Invalid request',403)
   check(!busy,'Security operation in progress',409);busy=true
   try{
    const data=await body(req)
    if(action==='vault-create'||action==='vault-unlock'){
     await vault.unlock(data.passphrase,action==='vault-create')
     auth.refreshVault()
    }else if(action==='vault-lock'){vault.lock();auth.refreshVault(true)}
    else if(action==='write-lock'){
     check(typeof data.enabled==='boolean'&&data.confirm===true,'Confirm the dashboard write lock')
     await store.path(data.name);log.lock(data.name,data.enabled)
    }else check(false,'Unknown security action',404)
    return json(res,{...log.status(),vault:vault.status(),blocked})
   }finally{busy=false}
  }catch(e){fail(res,e)}
 }
 return {guard,route,vault,publicEvent,close:()=>vault.lock(),writeLocked:log.locked}
}
