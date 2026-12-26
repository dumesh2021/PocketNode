import {realpath,lstat,open} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {isIP} from 'node:net'
import {X509Certificate,createPrivateKey} from 'node:crypto'
import {createSecureContext} from 'node:tls'
import {check} from './files.mjs'
import {overlaps} from './hosting-project.mjs'
const hostPattern=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
async function readPem(value,excluded){
 check(typeof value==='string','Enter a local PEM file path')
 const path=value.trim().replace(/^"|"$/g,'')
 check(isAbsolute(path)&&!path.startsWith('\\\\'),'Enter an absolute local PEM path')
 let canonical
 try{canonical=await realpath(path)}catch{check(false,'Certificate or key file could not be read')}
 check(!excluded.some(root=>overlaps(root,canonical)),'Keep certificate and key files outside all website/project folders')
 const info=await lstat(canonical)
 check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size>0&&info.size<=262144,'Choose a regular PEM file under 256 KB')
 const handle=await open(canonical,'r')
 try{
  const stat=await handle.stat()
  check(stat.ino===info.ino&&stat.dev===info.dev&&stat.nlink===1&&stat.size===info.size,'File changed while opening')
  const bytes=Buffer.alloc(stat.size)
  const {bytesRead}=await handle.read(bytes,0,bytes.length,0)
  check(bytesRead===bytes.length,'File changed while reading')
  return {content:bytes.toString('utf8'),path:canonical}
 }finally{await handle.close()}
}
export async function importTLS(data,ip,excluded){
 const host=String(data.hostname||ip).trim().toLowerCase()
 check(host===ip||(!isIP(host)&&hostPattern.test(host)),'Enter your DNS hostname or leave it blank to use the selected LAN IP')
 const [certificate,privateKey]=await Promise.all([readPem(data.certPath,excluded),readPem(data.keyPath,excluded)])
 check(certificate.path!==privateKey.path,'Use separate certificate-chain and private-key files')
 try{
  const blocks=certificate.content.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)||[]
  check(blocks.length>0&&blocks.length<=12,'Provide a PEM certificate or full chain (leaf first)')
  const certs=blocks.map(pem=>new X509Certificate(pem)),leaf=certs[0]
  check(!leaf.ca,'Use a server certificate, not a CA certificate')
  const now=Date.now()
  const expiry=Math.min(...certs.map(c=>Date.parse(c.validTo)))
  check(certs.every(c=>Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now),'Certificate chain is expired or not yet valid')
  check(host===ip?leaf.checkIP(ip):leaf.checkHost(host,{subject:'never',partialWildcards:false}),'Certificate SAN does not match the selected IP or hostname')
  check(leaf.checkPrivateKey(createPrivateKey(privateKey.content)),'Certificate and private key do not match (use an unencrypted PEM key)')
  for(let i=0;i<certs.length-1;i++)check(certs[i+1].ca&&certs[i].checkIssued(certs[i+1])&&certs[i].verify(certs[i+1].publicKey),'Certificate chain is not in leaf-to-issuer order')
  createSecureContext({cert:blocks.join('\n'),key:privateKey.content,minVersion:'TLSv1.2'})
  return {host,cert:blocks.join('\n'),key:privateKey.content,fingerprint:leaf.fingerprint256,expires:expiry,files:[certificate.path,privateKey.path]}
 }catch(e){if(e.status)throw e;check(false,'Cannot parse the certificate or key. Use PEM files and an unencrypted private key.')}
}
