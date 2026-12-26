import {randomBytes,randomInt,createHmac,timingSafeEqual} from 'node:crypto'
import {check,body,json} from './files.mjs'
import {begin,finish,deliver,social,emails,phones} from './providers.mjs'
import {defaults,renderMail} from './mail.js'
const token=()=>randomBytes(32).toString('base64url')
const pepper=randomBytes(32)
const digest=(id,code)=>createHmac('sha256',pepper).update(id+code).digest()
const mail=x=>typeof x==='string'&&x.length<=254&&/^[a-zA-Z0-9._+%-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(x)
const clean=(v,n=256)=>typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x1f]/.test(v)
const groups={email:emails,sms:phones}
export function configure(old,d){
 const config={client:old?.client||'',database:d.database,required:d.required,providers:{...old?.providers},template:old?.template||defaults}
 const secrets={...old?.secrets}
 const k=d.slot||'google'
 check(['google','email','sms','template',...social].includes(k),'Invalid provider')
 if(k==='template'){
  const t={}
  for(const key of Object.keys(defaults)){
   const v=d.template?.[key]
   check(clean(v,600),'Complete all template fields without line breaks')
   t[key]=v.trim()
  }
  check(t.sms.includes('{{code}}')&&t.sms.length<=280,'SMS requires {{code}} and a maximum of 280 characters')
  check([t.accent,t.background].every(s=>/^#[a-f0-9]{6}$/i.test(s)),'Invalid colour')
  check(t.brand.length<=60&&t.subject.length<=150,'Brand or subject too long')
  config.template=t
 }else if(k==='google'){
  check(d.remove||typeof d.client==='string'&&/^\d+[-a-zA-Z0-9_]*\.apps\.googleusercontent\.com$/.test(d.client)&&d.client.length<=256,'Enter a valid Google Web Client ID')
  config.client=d.remove?'':d.client
 }else if(d.remove){delete config.providers[k];delete secrets[k]}
 else{
  const c={id:d.account||'',provider:d.provider||k,from:d.from||'',issuer:d.issuer||''}
  if(groups[k]){
   check(groups[k].includes(c.provider),'Invalid delivery provider')
   if(k==='email')check(mail(c.from),'Enter a verified sender email')
   else check(clean(c.id,100)&&clean(c.from,30),'Enter account and sender details')
  }else{
   check(clean(c.id)&&c.provider===k,'Client ID required')
   if(k==='oidc'){
    check(clean(c.issuer)&&/^https:\/\/[a-zA-Z0-9.-]+(?:\/[a-zA-Z0-9_.~-]+)*\/?$/.test(c.issuer),'Use a trusted HTTPS issuer exactly as registered')
   }
  }
  check(clean(d.secret,2000),'Enter the provider credential')
  config.providers[k]=c
  secrets[k]=d.secret
 }
 check(config.client||Object.keys(config.providers).length,'Use Disable authentication to remove the last provider')
 check(!config.required||config.client||Object.keys(config.providers).length,'Configure a login method first')
 return {config,secrets}
}
function prune(map){
 for(const [k,v] of map)if(v.until<=Date.now())map.delete(k)
 check(map.size<500,'Please retry later',429)
}
export function channels(a,isPublic){
 return Object.keys(a.providers||{}).filter(k=>a.secrets[k]&&(k!=='apple'||isPublic))
}
export async function channelRequest(ctx){
 const {a,endpoint,req,res,origin,isPublic,lanSecure,cookie,set,complete,send}=ctx
 const names=channels(a,isPublic).filter(k=>!lanSecure||k==='email'||k==='sms')
 if(endpoint==='methods'&&req.method==='GET')return json(res,{google:!lanSecure&&Boolean(a.client),names})
 const callback=endpoint.startsWith('callback/')
 if(!callback)check(req.method==='POST'&&req.headers.origin===origin&&req.headers['x-pocket-node']==='login','Invalid origin',403)
 if(endpoint==='authorize'){
  const {key}=await body(req)
  check(names.includes(key)&&social.includes(key),'Provider unavailable')
  prune(a.flows)
  const flow=await begin(key,a.providers[key],origin,send)
  const id=token()
  a.flows.set(id,flow)
  const value=set('f',id,300)
  res.setHeader('Set-Cookie',key==='apple'?value.replace('SameSite=Lax','SameSite=None'):value)
  return json(res,{url:flow.url})
 }
 if(callback){
  const key=endpoint.slice(9),id=cookie('f'),flow=a.flows.get(id)
  check(flow&&names.includes(key)&&flow.key===key&&flow.origin===origin&&flow.until>Date.now(),'Sign-in expired. Return to the site and try again.',401)
  let params
  if(key==='apple'){
   check(req.method==='POST'&&isPublic&&req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'),'Invalid Apple callback')
   let raw=''
   req.setEncoding('utf8')
   for await(const chunk of req){raw+=chunk;check(raw.length<16384)}
   params=new URLSearchParams(raw)
  }else{
   check(req.method==='GET','Invalid callback')
   params=new URL(req.url,origin).searchParams
  }
  check(params.get('state')===flow.state&&a.flows.delete(id),'Invalid login state',401)
  const code=params.get('code')
  check(code&&code.length<8192,'Authorization was declined',401)
  return complete(await finish(flow,a.providers[key],a.secrets[key],code,send),true)
 }
 if(endpoint==='send'){
  const d=await body(req),key=d.key
  check(['email','sms'].includes(key)&&names.includes(key),'Method unavailable')
  check(typeof d.to==='string','Recipient required')
  const to=key==='email'?d.to.trim().toLowerCase():d.to.trim()
  check(key==='email'?mail(to):/^\+[1-9]\d{7,14}$/.test(to),'Enter a valid email or international phone number')
  const now=Date.now()
  a.delivery=a.delivery.filter(x=>now-x.time<3600000)
  const attempts=a.delivery.filter(x=>x.to===to)
  check(a.delivery.length<30&&attempts.length<5&&(!attempts.length||now-attempts.at(-1).time>=60000),'Send limit reached. Please try later.',429)
  a.delivery.push({to,time:now})
  prune(a.codes)
  const id=token(),code=String(randomInt(100000,1000000))
  const message=renderMail(a.template,code)
  await deliver(a.providers[key],a.secrets[key],to,key==='email'?message:{text:message.sms},send)
  for(const [old,x] of a.codes)if(x.to===to)a.codes.delete(old)
  a.codes.set(id,{origin,to,key,hash:digest(id,code),tries:5,until:Date.now()+300000})
  res.setHeader('Set-Cookie',set('o',id,300))
  return json(res,{ok:true})
 }
 if(endpoint==='verify'){
  const data=await body(req),id=cookie('o'),item=a.codes.get(id)
  check(item&&item.origin===origin&&item.until>Date.now(),'Code expired. Request another.',401)
  if(--item.tries===0)a.codes.delete(id)
  check(typeof data.code==='string'&&/^\d{6}$/.test(data.code)&&timingSafeEqual(item.hash,digest(id,data.code)),'Incorrect code',401)
  a.codes.delete(id)
  return complete({provider:item.key,sub:item.to,email:item.key==='email'?item.to:'',name:item.to})
 }
 check(false,'Unknown endpoint',404)
}
