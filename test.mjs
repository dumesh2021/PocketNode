import {test} from 'node:test'
import assert from 'node:assert/strict'
import {launch,sample} from './monitor.mjs'
import {rate,bytes} from './view.js'
import {once} from 'node:events'
test('units and counter reset',()=>{
 assert.equal(bytes(2**30),'1.0 GiB')
 assert.equal(rate(5,6,1000),null)
 assert.equal(rate(1000,0,2000),500)
})
test('loopback and hardware',async t=>{
 const server=launch();t.after(()=>server.close())
 await once(server,'listening')
 const base='http://127.0.0.1:'+server.address().port
 assert.equal((await fetch(base)).status,404)
 await new Promise(r=>setTimeout(r,250))
 for(const file of ["","view.js","style.css","local.js"]){const res=await fetch(base+server.localPath+file);assert.equal(res.status,200);assert.ok((await res.text()).length>50)}
 const d=await (await fetch(base+server.localPath+"sample")).json()
 assert.ok(d.total>=d.used&&d.used>0&&d.cores>0&&d.volumes.length&&Number.isFinite(d.cpu))
})

import {drives,parseCounters} from './engine.mjs'
test('volume filtering and network parsing',async()=>{
 assert.deepEqual((await drives(['C','D','E'],async name=>{if(name==='D')throw Error();return {blocks:10,bsize:100,bavail:2}})).map(v=>v.name),['C','E'])
 assert.deepEqual(parseCounters('Bytes  120  400'),{rx:120,tx:400})
 assert.deepEqual(parseCounters('unavailable'),{})
})
test('local server commands and origin checks',async t=>{
 const server=launch();t.after(()=>server.close())
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const cmd=(action,site=origin)=>fetch(origin+server.localPath+action,{method:'POST',headers:{origin:site}})
 assert.equal((await cmd('start','http://example.org')).status,403)
 for(const action of ['start','restart']){
 const data=await (await cmd(action)).json()
 assert.ok(data.port)
 assert.equal((await (await fetch('http://127.0.0.1:'+data.port+'/health')).json()).ok,true)
 }
 assert.equal((await (await cmd('stop')).json()).port,null)
 assert.equal((await fetch(origin+server.localPath+'sample')).status,200)
})
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import https from 'node:https'
test('folder sandbox, mobile TLS, login, transfer and shutdown',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-'))
 const server=launch(0,()=>[{name:'test',ip:'127.0.0.1'}])
 t.after(async()=>{server.close();await rm(root,{recursive:true,force:true})})
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const admin=(path,data)=>fetch(origin+server.localPath+'cloud/'+path,data===undefined?{}:{method:'POST',headers:{origin},body:typeof data==='string'?data:JSON.stringify(data)})
 assert.match(await (await admin('')).text(),/data-mode="admin"/)
 assert.equal((await admin('select',{path:root})).status,200)
 assert.equal((await admin('mkdir?name=docs',{})).status,200)
 assert.equal((await admin('upload?path=docs&name=hello.txt','hello')).status,200)
 assert.equal((await admin('upload?path=docs&name=hello.txt','different')).status,409)
 assert.equal((await admin('list?path=..')).status,400)
 assert.equal((await admin('upload?name=..%5Cfile','a')).status,400)
 for(const write of [false,true]){
 assert.equal((await admin('start',{ip:'127.0.0.1',write})).status,200)
 const {share}=await (await admin('state')).json()
 let cookie=''
 function phone(route,data){
  return new Promise((resolve,reject)=>{
   const req=https.request(share.url+'/'+route,{agent:false,rejectUnauthorized:false,method:data===undefined?'GET':'POST',headers:{origin:share.url,cookie,...(data===undefined?{}:{'content-length':Buffer.byteLength(data)})}},res=>{
    if(res.socket.getPeerCertificate().fingerprint256!==share.fingerprint)return reject(Error('Certificate mismatch'))
    if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0]
    let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve([res.statusCode,text]))
   })
   req.on('error',reject);req.end(data)
  })
 }
 assert.match((await phone(''))[1],/data-mode="phone"/)
 assert.equal((await phone('list'))[0],401)
 assert.equal((await phone('login','{}'))[0],401)
 assert.equal((await phone('login',JSON.stringify({password:share.password})))[0],200)
 assert.deepEqual(await phone('download?path=docs%2Fhello.txt'),[200,'hello'])
 assert.equal((await phone('upload?name=phone.txt','mobile'))[0],write?200:403)
 assert.equal((await (await admin('state')).json()).devices.length,1)
 assert.equal((await phone('logout','{}'))[0],200)
 assert.equal((await phone('list'))[0],401)
 await admin('stop',{})
 await assert.rejects(phone('list'))
 }
})

test('static hosting, isolated ports, file restrictions and stop',async t=>{
 const server=launch()
 await once(server,'listening')
 const root=await mkdtemp(join(tmpdir(),'pn-site-'))
 t.after(async()=>{server.close();await rm(root,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath
 const command=(action,data,source=origin)=>fetch(base+'hosting/'+action,{method:'POST',headers:{origin:source},body:JSON.stringify(data)})
 for(const file of ['hosting.html','hosting.js','cloud.css'])assert.equal((await fetch(base+file)).status,200)
 const {example}=await (await fetch(base+'hosting/state')).json()
 assert.equal((await command('start',{root})).status,400)
 assert.equal((await command('start',{root:example},'http://example.org')).status,403)
 const result=await (await command('start',{root:example})).json()
 const port=result.sites[0].port
 const url='http://127.0.0.1:'+port
 assert.match(await (await fetch(url)).text(),/Your website/)
 assert.equal((await fetch(url+'/site.css?v=1')).headers.get('content-type'),'text/css')
 assert.equal((await fetch(url,{method:'POST'})).status,405)
 const {writeFile}=await import('node:fs/promises')
 await writeFile(join(root,'index.html'),'Second')
 await writeFile(join(root,'.hidden.txt'),'Private')
 assert.equal((await command('start',{root,port})).status,409)
 const two=await (await command('start',{root})).json()
 assert.equal(two.sites.length,2)
 const second='http://127.0.0.1:'+two.sites[1].port
 assert.equal((await fetch(second+'/.hidden.txt')).status,404)
 assert.equal((await fetch(url+'/..%2Fview.js')).status,404)
 assert.equal((await command('stop',{port})).status,200)
 await assert.rejects(fetch(url))
 assert.equal(await (await fetch(second)).text(),'Second')
 await command('stop',{port:two.sites[1].port})
})

import {sameNetwork} from './hosting.mjs'
import {matrix} from './identity.mjs'
test('LAN selection, QR address, recent clients and stop',async t=>{
 assert.ok(sameNetwork('192.168.1.7','192.168.1.9','255.255.255.0'))
 assert.ok(!sameNetwork('192.168.1.7','192.168.2.9','255.255.255.0'))
 const ip='127.0.0.1'
 let devices=[{name:'Simulated',ip,mask:'255.0.0.0'}]
 const server=launch(0,()=>devices)
 await once(server,'listening')
 t.after(()=>server.close())
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath+'hosting/'
 const state=async()=>await (await fetch(base+'state')).json()
 const cmd=(action,data)=>fetch(base+action,{method:'POST',headers:{origin},body:JSON.stringify(data)})
 const {example:root}=await state()
 assert.equal((await cmd('start',{root,mode:'lan',ip:'0.0.0.0'})).status,400)
 const {sites:[site]}=await (await cmd('start',{root,mode:'lan',ip})).json()
 assert.ok(site.lan)
 assert.deepEqual(site.qr,matrix(site.url))
 assert.equal((await fetch(site.url)).status,200)
 assert.equal((await fetch(site.url+'hosting/state')).status,404)
 assert.equal((await state()).sites[0].recent[0][0],ip)
 devices=[]
 assert.equal((await state()).sites[0].available,false)
 await cmd('stop',{port:site.port})
 await assert.rejects(fetch(site.url))
})

test('backend inspection, environment, API, logs, restart, stop and crash recovery',async t=>{
 const server=launch()
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath+'backend/'
 const state=async()=>await (await fetch(base+'state')).json()
 const cmd=(action,data={},source=origin)=>fetch(base+action,{method:'POST',headers:{origin:source,'X-Pocket-Node':'backend'},body:JSON.stringify(data)})
 const scratch=await mkdtemp(join(tmpdir(),'pn-crash-'))
 t.after(async()=>{await cmd('stop');server.close();await rm(scratch,{recursive:true,force:true})})
 const root=(await state()).example
 const wait=async fn=>{
  for(let n=0;n<80;n++){
   const result=await state()
   if(fn(result))return result
   await new Promise(r=>setTimeout(r,75))
  }
  throw Error(JSON.stringify(await state()))
 }
 assert.equal((await cmd('inspect',{root},'http://example.org')).status,403)
 assert.equal((await (await cmd('inspect',{root})).json()).entry,'server.js')
 const data={root,worker:true,trusted:true,env:'GREETING=local-example'}
 assert.equal((await cmd('start',{...data,trusted:false})).status,400)
 assert.equal((await cmd('start',{...data,env:'PORT=9'})).status,400)
 assert.equal((await cmd('start',{...data,entry:'../monitor.mjs'})).status,400)
 assert.equal((await cmd('start',data)).status,200)
 const live=await wait(s=>s.url)
 assert.equal((await (await fetch(live.url)).json()).message,'local-example')
 await wait(s=>s.logs.some(l=>l.includes('GET /')))
 assert.ok(!JSON.stringify(await state()).includes('local-example'))
 assert.equal((await cmd('restart')).status,200)
 await wait(s=>s.url)
 assert.equal((await cmd('stop')).status,200)
 await assert.rejects(fetch(live.url))
 const {writeFile}=await import('node:fs/promises')
 await writeFile(join(scratch,'package.json'),'{"main":"index.js"}')
 await writeFile(join(scratch,'index.js'),'process.exit(2)')
 assert.equal((await cmd('start',{...data,root:scratch,auto:true})).status,200)
 await wait(s=>s.attempts===2&&s.phase==='Retry pending')
 await cmd('stop')
 assert.equal((await state()).active,false)
})

test('SQLite management, persistence, read-only SQL and backend binding',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pn-data-'))
 const server=launch(0,undefined,dir)
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath
 async function post(action,data={},scope='database',site=origin){
  const response=await fetch(base+scope+'/'+action,{method:'POST',headers:{origin:site,'X-Pocket-Node':scope},body:JSON.stringify({name:'Shop',table:'items',...data})})
  return {code:response.status,...await response.json()}
 }
 t.after(async()=>{await post('stop',{},'backend');server.close();await rm(dir,{recursive:true,force:true})})
 for(const file of ['database.html','database.js','database.css'])assert.equal((await fetch(base+file)).status,200)
 assert.equal((await post('create',{},'database','http://example.org')).code,403)
 assert.equal((await post('create',{name:'../escape'})).code,400)
 assert.equal((await post('create')).code,200)
 assert.equal((await post('create')).code,409)
 assert.deepEqual((await (await fetch(base+'database/list')).json()).names,['Shop'])
 const columns=[{name:'product',type:'TEXT'},{name:'qty',type:'INTEGER'}]
 assert.deepEqual((await post('createTable',{columns})).tables,['items'])
 const values={product:"Bob's Tea",qty:'12'}
 assert.equal((await post('insert',{values})).id,1)
 assert.equal((await post('rows')).rows[0].product,values.product)
 assert.equal((await post('update',{id:1,values:{...values,qty:'24'}})).code,200)
 const query=await post('query',{sql:'SELECT SUM(qty) AS total FROM items;'})
 assert.deepEqual(query.rows,[['24']],JSON.stringify(query))
 for(const sql of ['DROP TABLE items','SELECT 1; DELETE FROM items','SELECT load_extension(1)','ATTACH DATABASE 1 AS x'])assert.equal((await post('query',{sql})).code,400)
 assert.equal((await post('delete',{id:1})).code,400)
 const {example}=await (await fetch(base+'backend/state')).json()
 const started=await post('start',{root:example,worker:true,trusted:true,database:'Shop'},'backend')
 assert.equal(started.code,200)
 let state
 for(let i=0;i<50;i++){
  state=await (await fetch(base+'backend/state')).json()
  if(state.url)break
  await new Promise(r=>setTimeout(r,50))
 }
 assert.ok(state.url,JSON.stringify(state))
 assert.deepEqual(await (await fetch(state.url+'database')).json(),{tables:1})
 await post('stop',{},'backend')
 assert.equal((await post('delete',{id:1,confirm:true})).code,200)
 assert.deepEqual((await post('rows')).rows,[])
})

import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {get as httpGet} from 'node:http'
import {readFileSync,existsSync} from 'node:fs'
test('public hosting with simulated connector, consent, domain routing and shutdown',async t=>{
 let child,args
 const connector={find:()=>'/mock/cloudflared',exists:file=>file.endsWith('.json'),launch:(_,params)=>{
  args=params
  child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){this.killed=true}})
  return child
 }}
 const server=launch(0,undefined,undefined,connector)
 t.after(()=>server.close())
 await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath
 const get=async path=>(await fetch(base+path)).json()
 const post=async(path,data,source=origin)=>{
  const res=await fetch(base+path,{method:'POST',headers:{origin:source,'X-Pocket-Node':'publish'},body:JSON.stringify(data)})
  return {status:res.status,...await res.json()}
 }
 const {example}=await get('hosting/state')
 const {sites:[local]}=await post('hosting/start',{root:example})
 const {sites:[site]}=await get('publish/state')
 const data={...site,kind:'quick',confirm:true}
 const read=(host,path='/')=>new Promise((resolve,reject)=>{
  httpGet(local.url.slice(0,-1)+path,{headers:{host}},res=>{
   let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({text,status:res.statusCode}))
  }).on('error',reject)
 })
 assert.equal((await post('publish/start',{...data,confirm:false})).status,400)
 assert.equal((await post('publish/start',data,'http://example.org')).status,403)
 assert.equal((await post('publish/start',{...data,port:server.address().port})).status,400)
 assert.equal((await post('publish/start',data)).status,200)
 assert.deepEqual(args,['tunnel','--url',local.url.slice(0,-1)])
 child.stderr.write('https://preview.trycloud')
 child.stderr.write('flare.com |')
 const {active}=await get('publish/state')
 assert.equal(active.host,'preview.trycloudflare.com')
 assert.equal((await read(active.host)).status,200)
 assert.equal((await read(active.host,'/__pocket_node_verify')).text,active.proof)
 assert.equal((await read(active.host,server.localPath+'database/list')).status,404)
 assert.equal((await read('unrelated.example.org')).status,404)
 await post('publish/stop',{})
 assert.ok(child.killed)
 assert.equal((await read(active.host)).status,404)
 assert.equal((await fetch(local.url)).status,200)
 const custom={...data,kind:'custom',domain:'app.example.org',uuid:'11111111-1111-1111-1111-111111111111'}
 assert.equal((await post('publish/start',{...custom,domain:'bad/path'})).status,400)
 const result=await post('publish/start',custom)
 assert.equal(result.active.target,custom.uuid+'.cfargotunnel.com')
 const config=args[2]
 const yaml=readFileSync(config,'utf8')
 assert.ok(yaml.includes('hostname: app.example.org')&&yaml.includes('http_status:404'))
 assert.equal((await read(custom.domain)).status,200)
 await post('hosting/stop',{port:site.port})
 assert.ok(child.killed&&!existsSync(config))
 assert.equal((await get('publish/state')).active,null)
})
import {desktop} from './desktop.mjs'
test('desktop monitor has private URL and closes on tray exit or lost parent',async()=>{
 for(const shutdown of [true,false]){
  const input=new PassThrough()
  const server=await desktop(input,0)
  const base='http://127.0.0.1:'+server.address().port
  assert.equal((await fetch(base)).status,404)
  assert.equal((await fetch(base+server.localPath)).status,200)
  const closed=once(server,'close')
  if(shutdown)input.write('shutdown\r\n')
  else input.end()
  await closed
  await assert.rejects(fetch(base+server.localPath))
 }
})

import {generateKeyPairSync,sign} from 'node:crypto'
test('Google sign-in, protected files, account storage, expiry, replay and session revocation',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pn-auth-'))
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
 const keys=async()=>[{kid:'fixture',...publicKey.export({format:'jwk'})}]
 const server=launch(0,undefined,dir,undefined,keys)
 await once(server,'listening')
 t.after(async()=>{server.close();await rm(dir,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath
 async function admin(path,data){
  const r=await fetch(base+path,data?{method:'POST',headers:{origin,'X-Pocket-Node':path.split('/')[0]},body:JSON.stringify(data)}:{})
  const result=await r.json()
  assert.ok(r.ok,JSON.stringify(result));return result
 }
 const {example}=await admin('hosting/state')
 await admin('database/create',{name:'Accounts'})
 await admin('hosting/start',{root:example})
 const {id,local}= (await admin('auth/state')).sites[0]
 const client='123456-test.apps.googleusercontent.com'
 await admin('auth/save',{id,client,required:true,database:'Accounts'})
 const send=(route,data,cookie='',from=local)=>fetch(local+route,{redirect:'manual',method:data?'POST':'GET',headers:{origin:from,cookie,'X-Pocket-Node':'login'},body:data?JSON.stringify(data):undefined})
 assert.equal((await send('/')).status,302)
 assert.equal((await send('/site.css')).status,302)
 assert.equal((await send('/_pn/challenge',{},'','https://unrelated.example')).status,403)
 assert.equal((await send('/_pn/login')).status,200)
 assert.equal((await send('/_pn/sdk.js')).status,200)
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
 async function login(changes={}){
  const r=await send('/_pn/challenge',{})
  const {nonce}=await r.json(),now=Math.floor(Date.now()/1000)
  const cookie=r.headers.get('set-cookie').split(';')[0]
  const claims={iss:'https://accounts.google.com',aud:client,sub:'fixture-account',iat:now,exp:now+600,email:'visitor@example.org',email_verified:true,nonce,...changes}
  const header=encode({alg:'RS256',kid:'fixture'})+'.'+encode(claims)
  const credential=header+'.'+sign('sha256',Buffer.from(header),privateKey).toString('base64url')
  const response=await send('/_pn/google',{credential},cookie)
  assert.equal((await send('/_pn/google',{credential},cookie)).status,401)
  return response
 }
 for(const change of [{exp:1},{aud:'other'},{nonce:'other'},{iss:'other'},{email_verified:false}])assert.equal((await login(change)).status,401)
 const good=await login()
 assert.equal(good.status,200)
 const sid=good.headers.getSetCookie()[0].split(';')[0]
 assert.equal((await send('/',null,sid)).status,200)
 assert.equal((await (await send('/_pn/session',null,sid)).json()).user.sub,'fixture-account')
 await admin('hosting/restart',{port:Number(new URL(local).port)})
 assert.equal((await admin('auth/state')).sites[0].id,id)
 assert.equal((await send('/',null,sid)).status,200)
 assert.equal((await send('/')).status,302)
 await send('/_pn/logout',{},sid)
 assert.equal((await send('/',null,sid)).status,302)
 const sid2=(await login()).headers.getSetCookie()[0].split(';')[0]
 assert.equal((await admin('auth/state')).sites[0].config.users,1)
 assert.equal((await admin('database/query',{name:'Accounts',sql:'SELECT name, email, last_login, sub, site FROM pn_google_users ORDER BY last_login DESC LIMIT 100'})).rows[0][1],'visitor@example.org')
 await admin('auth/revoke',{id})
 assert.equal((await send('/',null,sid2)).status,302)
 await admin('hosting/stop',{port:Number(new URL(local).port)})
 const restarted=await admin('hosting/start',{root:example})
 assert.equal((await fetch(restarted.sites[0].url,{redirect:'manual'})).status,302)
 const site=(await admin('auth/state')).sites[0]
 assert.equal(site.config.client,client)
 await admin('auth/disable',{id:site.id,confirm:true})
 assert.equal((await fetch(site.local)).status,200)
})

import {begin,finish,deliver,emails,phones,social} from './providers.mjs'
import {renderMail,defaults} from './mail.js'
test('email HTML escaping and all delivery formats using mock transport',async()=>{
 const message=renderMail({...defaults,brand:'<Example>'},'912345')
 assert.ok(message.html.includes('&lt;Example&gt;')&&!message.html.includes('<Example>'))
 for(const provider of [...emails,...phones]){
  let payload
  await deliver({provider,id:'account',from:'sender@example.org'},'dummy','+12025550123',message,async(url,options)=>{
   assert.equal(new URL(url).protocol,'https:')
   assert.equal(options.method,'POST')
   payload=String(options.body)
   return {messages:[{status:'0'}]}
  })
  assert.match(payload,/912345/)
 }
})
test('provider redirects, code exchange and signed OIDC responses with test keys',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
 const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url')
 for(const key of social){
  const c={id:'client',issuer:'https://id.example.org/'}
  const flow=await begin(key,c,'https://app.example.org',async()=>({issuer:c.issuer,authorization_endpoint:c.issuer+'authorize',token_endpoint:c.issuer+'token',jwks_uri:c.issuer+'keys'}))
  assert.equal(new URL(flow.url).searchParams.get('redirect_uri'),'https://app.example.org/_pn/callback/'+key)
  const send=async url=>{
   if(url===flow.ep.jwks)return {keys:[{kid:'k',...publicKey.export({format:'jwk'})}]}
   if(url===flow.ep.profile)return {id:'id',sub:'id'}
   const now=Math.floor(Date.now()/1000)
   const unsigned=encode({alg:'RS256',kid:'k'})+'.'+encode({iss:flow.ep.issuer,aud:'client',iat:now,exp:now+300,nonce:flow.nonce,sub:'id'})
   return {access_token:'fixture',id_token:unsigned+'.'+sign('sha256',Buffer.from(unsigned),privateKey).toString('base64url')}
  }
  assert.equal((await finish(flow,c,'secret','fixture',send)).sub,'id')
 }
})
test('multi-provider admin, OAuth state, email and SMS OTP, throttling and secret isolation',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pn-channels-'))
 let delivered=''
 const send=async (url,options)=>{
  if(url.includes('access_token'))return {access_token:'mock'}
  if(url.includes('api.github.com'))return {id:90,login:'demo'}
  delivered=typeof options.body==='string'?JSON.parse(options.body).text:options.body.get('Body')
  return {}
 }
 const server=launch(0,undefined,dir,undefined,undefined,send)
 await once(server,'listening')
 t.after(async()=>{server.close();await rm(dir,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath
 async function admin(path,data){
  const response=await fetch(base+path,data?{method:'POST',headers:{origin,'X-Pocket-Node':path.split('/')[0]},body:JSON.stringify(data)}:{})
  const value=await response.json()
  assert.ok(response.ok,JSON.stringify(value))
  assert.ok(!JSON.stringify(value).includes('mock-secret'))
  return value
 }
 for(const name of ['auth.html','auth.js','auth.css','mail.js'])assert.equal((await fetch(base+name)).status,200)
 const {example}=await admin('hosting/state')
 await admin('database/create',{name:'Users'})
 await admin('hosting/start',{root:example})
 const {id,local}= (await admin('auth/state')).sites[0]
 const options={id,required:true,database:'Users',secret:'mock-secret'}
 await admin('auth/save',{...options,slot:'email',provider:'resend',from:'me@example.org'})
 await admin('auth/save',{...options,slot:'template',template:{...defaults,brand:'Demo'}})
 await admin('auth/save',{...options,slot:'sms',provider:'twilio',account:'AC123',from:'+12025550100'})
 await admin('auth/save',{...options,slot:'github',provider:'github',account:'testid'})
 assert.ok(!readFileSync(join(dir,'.pocket-auth.sqlite')).includes('mock-secret'))
 const call=(route,data,cookie='')=>fetch(local+'/_pn/'+route,{redirect:'manual',method:data?'POST':'GET',headers:{origin:local,cookie,'X-Pocket-Node':'login'},body:data?JSON.stringify(data):undefined})
 const cookie=r=>r.headers.getSetCookie()[0].split(';')[0]
 for(const key of ['email','sms']){
  const to=key==='email'?'visitor@example.org':'+12025550123'
  const r=await call('send',{key,to})
  assert.equal(r.status,200)
  assert.match(delivered,/Demo/)
  const code=delivered.match(/\d{6}/)[0]
  assert.equal((await call('send',{key,to})).status,429)
  assert.equal((await call('verify',{code:'000000'},cookie(r))).status,401)
  const success=await call('verify',{code},cookie(r))
  assert.equal((await success.json()).user.provider,key)
  assert.equal((await call('verify',{code},cookie(r))).status,401)
 }
 const start=await call('authorize',{key:'github'})
 const state=new URL((await start.json()).url).searchParams.get('state')
 const path='callback/github?code=fixture&state='
 assert.equal((await call(path+'wrong',null,cookie(start))).status,401)
 const response=await call(path+state,null,cookie(start))
 assert.equal(response.status,303)
 assert.equal((await (await call('session',null,cookie(response))).json()).user.name,'demo')
 assert.equal((await call(path+state,null,cookie(start))).status,401)
 assert.equal((await admin('auth/state')).sites[0].config.users,3)
})
