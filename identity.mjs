import {generateKeyPairSync,randomBytes,sign,X509Certificate} from 'node:crypto'
import QR from './qr/index.js'

// DER encoding for a short-lived EC certificate bound to one IPv4 address.
function der(tag,...parts){
 const body=Buffer.concat(parts), n=body.length
 return Buffer.concat([Buffer.from([tag,...(n<128?[n]:n<256?[129,n]:[130,n>>8,n&255])]),body])
}
const seq=(...args)=>der(48,...args)
const hex=s=>Buffer.from(s,'hex')
const date=t=>der(24,Buffer.from(new Date(t).toISOString().replace(/[-:T]/g,'').slice(0,14)+'Z'))
export function identity(ip,dnsName){
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
 const alg=hex('300a06082a8648ce3d040302')
 const name=seq(der(49,seq(hex('0603550403'),der(12,Buffer.from('Pocket Node')))))
 const alt=seq(hex('0603551d11'),der(4,seq(der(135,Buffer.from(ip.split('.').map(Number))),...(dnsName?[der(130,Buffer.from(dnsName,'ascii'))]:[]))))
 const tbs=seq(hex('a003020102'),der(2,Buffer.from([1]),randomBytes(15)),alg,name,
  seq(date(Date.now()-300000),date(Date.now()+86400000)),name,
  publicKey.export({format:'der',type:'spki'}),der(163,seq(alt)))
 const cert=new X509Certificate(seq(tbs,alg,der(3,Buffer.from([0]),sign('sha256',tbs,privateKey))))
 return {cert:cert.toString(),key:privateKey.export({format:'pem',type:'pkcs8'}),fingerprint:cert.fingerprint256}
}
export function matrix(url){
 const code=new QR(-1,0)
 code.addData(url);code.make()
 return code.modules
}
