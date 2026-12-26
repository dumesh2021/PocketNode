import {request} from 'node:http'
import {pipeline} from 'node:stream/promises'
import {check} from './files.mjs'

const methods=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'])
const hop=new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade','host','cookie','set-cookie','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto','x-forwarded-port','x-real-ip','content-length'])
const MAX=8*1024*1024
export function apiPath(url){
 return typeof url==='string'&&/^\/api(?:\/|\?|$)/.test(url)
}
function clean(headers){
 const blocked=new Set([...hop,...String(headers.connection||'').split(',').map(x=>x.trim().toLowerCase())])
 return Object.fromEntries(Object.entries(headers).filter(([k,v])=>!blocked.has(k)&&!k.startsWith('access-control-')&&!k.startsWith('x-forwarded-')&&v!==undefined))
}
function reply(res,status,message){
 if(res.headersSent)return res.destroy()
 res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
 res.end(JSON.stringify({error:message}))
}
export async function proxy(site,req,res,backend,publicRequest){
 if(!site.proxy||site.lan||publicRequest||site.publication)return reply(res,403,'API proxy is available only on an explicitly attached local website.')
 const target=backend?.()
 if(!target||target.id!==site.proxy.id||target.port!==site.proxy.port)return reply(res,503,'Managed backend is stopped or changed. Reattach it in Web hosting.')
 if(!methods.has(req.method))return reply(res,405,'Unsupported API method')
 const path=req.url.split('?')[0]
 try{
  const decoded=decodeURIComponent(path)
  check(apiPath(decoded)&&!decoded.includes('\\')&&!decoded.includes('//')&&!decoded.split('/').some(p=>p==='..'||p==='.')&&!/[\x00-\x20\x7f]/.test(decoded),'Invalid API path')
 }catch{return reply(res,400,'Invalid API path')}
 const origin='http://'+req.headers.host
 if(req.headers['sec-fetch-site']==='cross-site'||req.headers.origin&&req.headers.origin!==origin||!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin!==origin)return reply(res,403,'Same-origin API requests required')
 if((site.proxyActive||0)>=8)return reply(res,429,'Too many API requests')
 site.proxyActive=(site.proxyActive||0)+1
 let upstream,timer
 const abort=()=>upstream?.destroy()
 res.once('close',abort)
 try{
  if(Number(req.headers['content-length']||0)>MAX)return reply(res,413,'API request body exceeds 8 MiB')
  const chunks=[];let size=0
  for await(const chunk of req){size+=chunk.length;if(size>MAX)return reply(res,413,'API request body exceeds 8 MiB');chunks.push(chunk)}
  // A replacement backend must never inherit an earlier site's attachment.
  const current=backend?.()
  if(current?.id!==target.id||current?.port!==target.port||site.publication||site.proxy?.id!==target.id)return reply(res,503,'Backend changed; reattach it.')
  const headers=clean(req.headers);headers.host='127.0.0.1:'+target.port
  if(size||req.headers['content-length']!==undefined||req.headers['transfer-encoding'])headers['content-length']=size
  await new Promise((resolve,reject)=>{
   upstream=request({host:'127.0.0.1',port:target.port,path:req.url,method:req.method,headers,agent:false},incoming=>{
    const h=clean(incoming.headers)
    // Cookies from the app are deliberately not relayed into the Pocket Node origin.
    if(typeof h.location==='string'&&!/^\/api(?:\/|\?|$)/.test(h.location))delete h.location
    if(incoming.headers['content-length']!==undefined)h['content-length']=incoming.headers['content-length']
    h['cache-control']='no-store';h['x-content-type-options']='nosniff'
    res.writeHead(incoming.statusCode||502,h)
    if(incoming.statusCode&&incoming.statusCode<400)site.requests++
    pipeline(incoming,res).then(resolve,reject)
   })
   upstream.once('error',reject)
   upstream.on('upgrade',(_r,socket)=>{socket.destroy();reject(Error('Unsupported upgrade'))})
   timer=setTimeout(()=>upstream.destroy(Error('Backend timed out')),15000)
   upstream.end(size?Buffer.concat(chunks,size):undefined)
  })
 }catch{if(!res.destroyed)reply(res,502,'Backend request failed or timed out')}
 finally{clearTimeout(timer);res.off('close',abort);site.proxyActive--}
}
