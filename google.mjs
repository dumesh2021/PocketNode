import {createPublicKey,verify} from 'node:crypto'
import {check} from './files.mjs'

let keys=[],until=0,pending
export async function googleKeys(){
 if(Date.now()<until)return keys
 if(!pending)pending=(async()=>{
  const response=await fetch('https://www.googleapis.com/oauth2/v3/certs',{redirect:'error',signal:AbortSignal.timeout(7000)})
  if(!response.ok)throw Error('Google keys unavailable')
  const result=await response.json()
  const ttl=Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/i)?.[1]??300)
  keys=result.keys.filter(k=>k.kty==='RSA'&&k.alg==='RS256'&&k.use==='sig')
  until=Date.now()+Math.min(ttl,86400)*1000
  return keys
 })().finally(()=>{pending=null})
 return pending
}
export async function verifyGoogle(token,client,nonce,getKeys=googleKeys){
 const invalid=()=>check(false,'Google credential rejected. Try signing in again.',401)
 if(typeof token!=='string'||token.length>4096||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))invalid()
 const [head,data,sig]=token.split('.')
 const decode=v=>JSON.parse(Buffer.from(v,'base64url').toString())
 let header,p
 try{header=decode(head);p=decode(data)}catch{invalid()}
 if(header?.alg!=='RS256'||typeof header.kid!=='string'||!p)invalid()
 let keys
 try{keys=await getKeys()}catch{check(false,'Cannot reach Google. Check the server internet connection.',503)}
 const key=keys.find(k=>k.kid===header.kid&&k.kty==='RSA')
 if(!key||!verify('RSA-SHA256',Buffer.from(head+'.'+data),createPublicKey({key,format:'jwk'}),Buffer.from(sig,'base64url')))invalid()
 const now=Date.now()/1000
 if(!['accounts.google.com','https://accounts.google.com'].includes(p.iss)||p.aud!==client||
  (p.azp!==undefined&&p.azp!==client)||!Number.isInteger(p.exp)||p.exp<=now||!Number.isInteger(p.iat)||
  p.iat>now+60||p.exp<=p.iat||!nonce||p.nonce!==nonce||typeof p.sub!=='string'||!p.sub||p.sub.length>255||
  typeof p.email!=='string'||!p.email||p.email_verified!==true)invalid()
 return {sub:p.sub,email:p.email,name:typeof p.name==='string'?p.name:''}
}
