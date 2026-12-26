import {randomBytes,createHash,verify,createPublicKey} from 'node:crypto'
import {check} from './files.mjs'
const random=()=>randomBytes(32).toString('base64url')
const hash=x=>createHash('sha256').update(x).digest('base64url')
const fixed={
 linkedin:['https://www.linkedin.com/oauth/v2/authorization','https://www.linkedin.com/oauth/v2/accessToken','https://api.linkedin.com/v2/userinfo','openid profile email'],
 facebook:['https://www.facebook.com/v27.0/dialog/oauth','https://graph.facebook.com/v27.0/oauth/access_token','https://graph.facebook.com/v27.0/me?fields=id,name','public_profile'],
 github:['https://github.com/login/oauth/authorize','https://github.com/login/oauth/access_token','https://api.github.com/user','read:user'],
 discord:['https://discord.com/oauth2/authorize','https://discord.com/api/oauth2/token','https://discord.com/api/users/@me','identify'],
 gitlab:['https://gitlab.com/oauth/authorize','https://gitlab.com/oauth/token','https://gitlab.com/api/v4/user','read_user'],
 microsoft:['https://login.microsoftonline.com/common/oauth2/v2.0/authorize','https://login.microsoftonline.com/common/oauth2/v2.0/token','https://graph.microsoft.com/v1.0/me?$select=id,displayName','User.Read']
}
export const social=['linkedin','slack','facebook','apple','github','microsoft','discord','gitlab','oidc']
export const emails=['resend','postmark','sendgrid','brevo']
export const phones=['twilio','vonage']
const https=url=>{
 const u=new URL(url)
 check(u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&u.hostname.includes('.')&&!/^\d+\./.test(u.hostname),'Use a trusted HTTPS provider')
 return u
}
export async function remote(url,options={}){
 try{
  const res=await fetch(https(url),{...options,signal:AbortSignal.timeout(12000),redirect:'error'})
  if(!res.ok)throw Error()
  const text=await res.text()
  return text?JSON.parse(text):{}
 }catch{check(false,'Provider request failed. Check credentials, network and provider settings.',502)}
}
async function endpoints(key,c,send){
 if(key==='slack')return {issuer:'https://slack.com',auth:'https://slack.com/openid/connect/authorize',token:'https://slack.com/api/openid.connect.token',jwks:'https://slack.com/openid/connect/keys',scope:'openid profile email'}
 if(key==='apple')return {issuer:'https://appleid.apple.com',auth:'https://appleid.apple.com/auth/authorize',token:'https://appleid.apple.com/auth/token',jwks:'https://appleid.apple.com/auth/keys',scope:'name email'}
 if(key==='oidc'){
  const issuer=c.issuer
  const meta=await send(https(issuer.replace(/\/$/,'')+'/.well-known/openid-configuration').href)
  check(meta.issuer===issuer,'Issuer mismatch')
  const {authorization_endpoint:auth,token_endpoint:token,jwks_uri:jwks}=meta
  for(const url of [auth,token,jwks])https(url)
  return {auth,token,jwks,issuer,scope:'openid profile email',basic:!meta.token_endpoint_auth_methods_supported?.includes('client_secret_post')}
 }
 check(Object.hasOwn(fixed,key),'Unknown provider')
 const [auth,token,profile,scope]=fixed[key]
 return {auth,token,profile,scope}
}
export async function begin(key,c,origin,send=remote){
 check(key!=='apple'||origin.startsWith('https://'),'Apple requires the custom HTTPS domain')
 const ep=await endpoints(key,c,send)
 const state=random(),nonce=random(),redirect=origin+'/_pn/callback/'+key,verifier=random()
 const url=https(ep.auth)
 const params={client_id:c.id,redirect_uri:redirect,response_type:'code',scope:ep.scope,state}
 if(ep.issuer)params.nonce=nonce
 if(key==='apple')params.response_mode='form_post'
 const pkce=['github','gitlab','microsoft','oidc'].includes(key)
 if(pkce)Object.assign(params,{code_challenge_method:'S256',code_challenge:hash(verifier)})
 for(const [k,v] of Object.entries(params))url.searchParams.set(k,v)
 return {url:url.href,state,nonce,redirect,origin,key,ep,verifier:pkce?verifier:null,until:Date.now()+300000}
}
async function claims(jwt,ep,c,nonce,send){
 const reject=()=>check(false,'Identity validation failed',401)
 if(typeof jwt!=='string'||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(jwt)||jwt.length>16384)reject()
 const [head,data,sig]=jwt.split('.')
 const decode=s=>JSON.parse(Buffer.from(s,'base64url').toString())
 const h=decode(head),p=decode(data)
 if(h?.alg!=='RS256'||!h.kid)reject()
 const key=(await send(ep.jwks)).keys.find(x=>x.kid===h.kid&&x.kty==='RSA'&&(!x.use||x.use==='sig')&&(!x.alg||x.alg==='RS256'))
 if(!key||!verify('RSA-SHA256',Buffer.from(head+'.'+data),createPublicKey({key,format:'jwk'}),Buffer.from(sig,'base64url')))reject()
 const now=Date.now()/1000
 if(!p||p.iss!==ep.issuer||p.nonce!==nonce||!Number.isInteger(p.exp)||p.exp<=now||!Number.isInteger(p.iat)||p.iat>now+60||p.exp<=p.iat||
  !(p.aud===c.id||Array.isArray(p.aud)&&p.aud.includes(c.id)&&p.azp===c.id)||(p.azp!==undefined&&p.azp!==c.id)||typeof p.sub!=='string')reject()
 return {id:p.sub,name:p.name,email:[true,'true'].includes(p.email_verified)?p.email:''}
}
export async function finish(flow,c,secret,code,send=remote){
 const {key,ep,redirect,nonce,verifier}=flow
 const data=new URLSearchParams({client_id:c.id,client_secret:secret,redirect_uri:redirect,code,grant_type:'authorization_code'})
 const headers={Accept:'application/json'}
 if(verifier)data.set('code_verifier',verifier)
 if(ep.basic){
  data.delete('client_secret');data.delete('client_id')
  headers.Authorization='Basic '+Buffer.from(c.id+':'+secret).toString('base64')
 }
 let tokens
 if(key==='facebook'){
  data.delete('grant_type')
  tokens=await send(ep.token+'?'+data,{headers})
 }else tokens=await send(ep.token,{method:'POST',headers,body:data})
 let profile
 if(ep.issuer)profile=await claims(tokens.id_token,ep,c,nonce,send)
 else{
  check(typeof tokens.access_token==='string'&&tokens.access_token.length>0,'Provider denied sign-in',401)
  profile=await send(ep.profile,{headers:{Authorization:'Bearer '+tokens.access_token,Accept:'application/json','User-Agent':'PocketNode'}})
 }
 if(key==='linkedin')profile.id=profile.sub
 check((typeof profile.id==='string'||Number.isSafeInteger(profile.id))&&String(profile.id).length>0,'Profile unavailable',401)
 const provider=key==='oidc'?key+':'+ep.issuer:key
 return {provider,sub:String(profile.id),name:String(profile.name||profile.login||profile.username||profile.displayName||key).slice(0,200),email:ep.issuer?String(profile.email||''):''}
}
const basic=(id,key)=>'Basic '+Buffer.from(id+':'+key).toString('base64')
export async function deliver(c,secret,to,message,send=remote){
 const {provider:p,from,id}=c,{subject,text,html}=message
 const post=(url,headers,data)=>send(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)})
 const bearer={Authorization:'Bearer '+secret}
 if(p==='resend')return post('https://api.resend.com/emails',bearer,{from,to:[to],subject,html,text})
 if(p==='postmark')return post('https://api.postmarkapp.com/email',{'X-Postmark-Server-Token':secret,Accept:'application/json'},{From:from,To:to,Subject:subject,TextBody:text,HtmlBody:html})
 if(p==='brevo')return post('https://api.brevo.com/v3/smtp/email',{'api-key':secret},{sender:{email:from},to:[{email:to}],subject,htmlContent:html,textContent:text})
 if(p==='sendgrid')return post('https://api.sendgrid.com/v3/mail/send',bearer,{from:{email:from},personalizations:[{to:[{email:to}]}],subject,content:[{type:'text/plain',value:text},{type:'text/html',value:html}]})
 if(p==='twilio')return send('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(id)+'/Messages.json',{method:'POST',headers:{Authorization:basic(id,secret)},body:new URLSearchParams({To:to,From:from,Body:text})})
 if(p==='vonage'){
  const result=await send('https://rest.nexmo.com/sms/json',{method:'POST',headers:{Authorization:basic(id,secret)},body:new URLSearchParams({to:to.slice(1),from,text,type:'unicode'})})
  check(String(result.messages?.[0]?.status)==='0','SMS provider rejected the request',502)
  return
 }
 check(false,'Unknown delivery provider')
}
