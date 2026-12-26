import {configure,channelRequest} from './channels.mjs'
import {randomBytes,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {check,body,json,fail} from './files.mjs'
import {verifyGoogle} from './google.mjs'
import {privateDb} from './security-store.mjs'

const random=()=>randomBytes(32).toString('base64url')
const fingerprint=root=>createHash('sha256').update(root).digest('hex')
const assets=new Map([['login',['login.html','text/html']],['sdk.js',['sdk.js','text/javascript']]])
function withDb(file,fn){
 const {DatabaseSync}=process.getBuiltinModule('node:sqlite')
 const db=new DatabaseSync(file,{timeout:300})
 try{db.exec('PRAGMA trusted_schema=OFF');return fn(db)}finally{db.close()}
}
function remember(file,site,user){
 return withDb(file,db=>{
  db.exec('CREATE TABLE IF NOT EXISTS pn_google_users (site TEXT NOT NULL, sub TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, last_login TEXT NOT NULL, PRIMARY KEY(site,sub)) STRICT')
  db.exec('CREATE TABLE IF NOT EXISTS pn_identities (site TEXT NOT NULL, provider TEXT NOT NULL, sub TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, last_login TEXT NOT NULL, PRIMARY KEY(site,provider,sub)) STRICT')
  if(user?.provider&&user.provider!=='google')db.prepare('INSERT INTO pn_identities VALUES(?,?,?,?,?,?) ON CONFLICT(site,provider,sub) DO UPDATE SET name=excluded.name,email=excluded.email,last_login=excluded.last_login')
   .run(site,user.provider,user.sub,user.email,user.name,new Date().toISOString())
  else if(user)db.prepare('INSERT INTO pn_google_users VALUES(?,?,?,?,?) ON CONFLICT(site,sub) DO UPDATE SET name=excluded.name,email=excluded.email,last_login=excluded.last_login')
    .run(site,user.sub,user.email,user.name,new Date().toISOString())
  return db.prepare('SELECT count(*) AS n FROM pn_identities WHERE site=?').get(site).n+db.prepare('SELECT count(*) AS n FROM pn_google_users WHERE site=?').get(site).n
 })
}
function runtime(config){return {...config,secrets:{},flows:new Map(),codes:new Map(),delivery:[],sessions:new Map(),challenges:new Map()}}
function expire(map,limit){
 for(const [k,v] of map)if(v.until<=Date.now())map.delete(k)
 if(map.size>=limit)map.delete(map.keys().next().value)
}
export function authentication(sites,store,getKeys,send,vault){
 const vaultId=(root,slot)=>fingerprint(root)+':'+slot
 function applyVault(site,locking=false){
  const a=site.auth;if(!a)return
  let changed=false
  for(const [slot,ref] of Object.entries(a.vaultRefs||{})){
   const next=locking?undefined:vault?.get(vaultId(site.root,slot),ref)
   if(next){a.secrets[slot]=next;changed=true}
   else if(Object.hasOwn(a.secrets,slot)){delete a.secrets[slot];changed=true}
  }
  if(locking&&changed){
   // Replace the runtime so an in-flight provider callback cannot create a new session.
   const {client,database,required,providers,template,vaultRefs,secrets,delivery}=a
   site.auth=Object.assign(runtime({client,database,required,providers,template,vaultRefs}),{secrets:{...secrets},delivery})
   a.sessions.clear();a.flows.clear();a.codes.clear();a.challenges.clear()
  }
 }
 function settings(root,value){
  return privateDb(store.root,'.pocket-auth.sqlite',db=>{
   db.exec('CREATE TABLE IF NOT EXISTS settings (site TEXT PRIMARY KEY, config TEXT NOT NULL)')
   const key=fingerprint(root)
   if(value===null)db.prepare('DELETE FROM settings WHERE site=?').run(key)
   else if(value)db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key,JSON.stringify(value))
   const row=db.prepare('SELECT config FROM settings WHERE site=?').get(key)
   return row?runtime(JSON.parse(row.config)):null
  })
 }
 async function load(site){
  await store.directory()
  site.auth=settings(site.root)
  if(site.auth)check(!site.lan||site.secure,'This website already has authentication configured. Choose LAN HTTPS or This computer only.')
 }
 let busy=false
 async function route(req,res,action){
  try{
   if(action!=='state'||req.method!=='GET'){
    check(req.method==='POST'&&req.headers.origin==='http://'+req.headers.host&&req.headers['x-pocket-node']==='auth','Invalid request',403)
    const d=await body(req)
    const site=[...sites.values()].find(s=>s.id===d.id)
    check(site&&!busy,'Refresh the site list and retry',409)
    check(!site.lan||site.secure,'LAN HTTP cannot safely transmit sign-in credentials. Restart with LAN HTTPS or This computer only.',409)
    busy=true
    try{
     if(action==='save'){
      if(site.lan)check(['email','sms','template'].includes(d.slot),'LAN HTTPS supports email and SMS OTP only. Use local mode or a custom HTTPS domain for OAuth.',409)
      const previous=site.auth
      const {config,secrets}=configure(previous,d)
      check(typeof d.required==='boolean','Choose an access mode')
      if(site.lan)check(config.providers.email||config.providers.sms,'Set up an email or SMS provider for LAN sign-in.')
      check(!d.required||site.publication?.kind!=='quick','Stop the temporary public link before requiring sign-in')
      const file=await store.path(d.database)
      check(sites.get(site.port)===site&&site.auth===previous,'Site or credential state changed. Retry.',409)
      remember(file,fingerprint(site.root))
      config.vaultRefs={...site.auth?.vaultRefs}
      const slot=d.slot||'google'
      if(!['google','template'].includes(slot)){
       delete config.vaultRefs[slot]
       if(!d.remove&&d.persist===true){
        const ref=randomBytes(16).toString('hex')
        check(vault,'Credential vault unavailable',409)
        vault.put(vaultId(site.root,slot),ref,secrets[slot]);config.vaultRefs[slot]=ref
       }else vault?.remove(vaultId(site.root,slot))
      }
      const next=settings(site.root,config)
      next.delivery=site.auth?.delivery||[]
      next.secrets=secrets
      site.auth=next
      applyVault(site)
     }else if(action==='protect'){
      const a=site.auth
      check(a,'Configure and test a sign-in method first',409)
      expire(a.sessions,Infinity)
      check(a.sessions.size>0,'Complete a real sign-in in the test page before requiring login.',409)
      check(site.publication?.kind!=='quick','Stop the temporary public link before requiring sign-in',409)
      await store.path(a.database)
      check(sites.get(site.port)===site&&site.auth===a,'Site or settings changed. Refresh and retry.',409)
      settings(site.root,{client:a.client,database:a.database,required:true,providers:a.providers,template:a.template,vaultRefs:a.vaultRefs})
      a.required=true
     }else if(action==='disable'&&d.confirm===true){
      for(const slot of Object.keys(site.auth?.vaultRefs||{}))vault?.remove(vaultId(site.root,slot))
      site.auth=settings(site.root,null)
     }
     else if(action==='revoke'&&site.auth)site.auth=Object.assign(settings(site.root),{secrets:site.auth.secrets,delivery:site.auth.delivery})
     else check(false,'Invalid action')
    }finally{busy=false}
   }
   const result=[]
   for(const site of sites.values()){
    const a=site.auth
    let users=null
    if(a){
     expire(a.sessions,Infinity)
     try{users=remember(await store.path(a.database),fingerprint(site.root))}catch{}
    }
    result.push({id:site.id,root:site.root,local:site.lan?site.url.replace(/\/$/,''):'http://localhost:'+site.port,
     mode:site.lan?(site.secure?'lan-https':'lan-http'):'local',supported:!site.lan||site.secure,
     fingerprint:site.secure?site.fingerprint:null,certExpires:site.secure?site.certExpires:null,tlsSource:site.tlsSource||null,
     reason:site.lan?(site.secure?(site.tlsSource==='import'?'Email/SMS OTP only. Verify the imported certificate is trusted by your client before signing in.':'Email/SMS OTP only. Verify the temporary certificate fingerprint before signing in. OAuth requires local mode or a registered HTTPS domain.'):'Authentication is disabled over LAN HTTP. Stop the site and start it with LAN HTTPS or This computer only.'):null,
     domain:site.publication?.kind==='custom'?'https://'+site.publication.host:null,
     config:a?{providers:a.providers,template:a.template,ready:Object.keys(a.secrets),vaultSlots:Object.keys(a.vaultRefs||{}),client:a.client,database:a.database,required:a.required,sessions:a.sessions.size,users}:null})
   }
   json(res,{sites:result})
  }catch(e){fail(res,e)}
 }
 async function handle(site,req,res,isPublic){
  const a=site.auth
  if(!a)return false
  const path=req.url.split('?')[0]
  const endpoint=path.startsWith('/_pn/')?path.slice(5):null
  if(isPublic&&site.publication.kind!=='custom'){
   if(endpoint!==null||a.required){json(res,{error:'Use a registered custom domain'},403);return true}
   return false
  }
  const lanSecure=site.lan&&site.secure
  const origin=isPublic?'https://'+site.publication.host:lanSecure?site.url.replace(/\/$/,''):'http://localhost:'+site.port
  if(!isPublic&&!lanSecure&&req.headers.host!=='localhost:'+site.port){
   res.writeHead(302,{Location:origin+req.url});res.end();return true
  }
  res.setHeader('Referrer-Policy',isPublic?'strict-origin-when-cross-origin':'no-referrer-when-downgrade')
  res.setHeader('Cross-Origin-Opener-Policy','same-origin-allow-popups')
  const prefix=(isPublic||lanSecure?'__Host-':'')+'pn'+site.port
  const cookie=k=>(req.headers.cookie||'').split(/;\s*/).find(s=>s.startsWith(prefix+k+'='))?.split('=')[1]
  const set=(k,v,age)=>prefix+k+'='+v+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(isPublic||lanSecure?'; Secure':'')
  const id=cookie('s'),session=a.sessions.get(id)
  const user=session?.origin===origin&&session.until>Date.now()?session.user:null
  if(endpoint===null){
   if(!a.required||user)return false
   res.writeHead(302,{Location:'/_pn/login'});res.end();return true
  }
  try{
   if(req.method==='GET'&&assets.has(endpoint)){
    const [file,mime]=assets.get(endpoint)
    res.setHeader('Content-Type',mime+'; charset=utf-8')
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://accounts.google.com; style-src 'unsafe-inline' https://accounts.google.com; connect-src 'self' https://accounts.google.com; frame-src https://accounts.google.com; frame-ancestors 'none'; base-uri 'none'")
    res.end(readFileSync(new URL(file,import.meta.url)));return true
   }
   if(endpoint==='session'&&req.method==='GET'){json(res,{user});return true}
   async function complete(identity,redirect=false){
    const file=await store.path(a.database)
    check(site.auth===a&&sites.get(site.port)===site,'Settings changed. Reload.',409)
    remember(file,fingerprint(site.root),identity)
    a.sessions.delete(id);expire(a.sessions,5000)
    const token=random()
    a.sessions.set(token,{origin,user:identity,until:Date.now()+28800000})
    res.setHeader('Set-Cookie',[set('s',token,28800),set('c','',0),set('f','',0),set('o','',0)])
    if(redirect){res.writeHead(303,{Location:'/'});res.end()}
    else json(res,{user:identity})
   }
   if(!['challenge','google','logout'].includes(endpoint)){
    await channelRequest({a,endpoint,req,res,origin,isPublic,lanSecure,cookie,set,complete,send})
    return true
   }
   check(endpoint==='logout'||(!lanSecure&&a.client),'Google unavailable in this hosting mode')
   check(req.method==='POST'&&req.headers.origin===origin&&req.headers['x-pocket-node']==='login','Invalid origin',403)
   if(endpoint==='challenge'){
    expire(a.challenges,1000)
    const key=random(),nonce=random()
    a.challenges.set(key,{origin,nonce,until:Date.now()+300000})
    res.setHeader('Set-Cookie',set('c',key,300))
    json(res,{nonce,client:a.client})
   }else if(endpoint==='google'){
    const data=await body(req),key=cookie('c'),challenge=a.challenges.get(key)
    a.challenges.delete(key)
    check(challenge?.origin===origin&&challenge.until>Date.now(),'Sign-in expired. Reload the page.',401)
    const identity=await verifyGoogle(data.credential,a.client,challenge.nonce,getKeys)
    await complete({...identity,provider:'google'})
   }else if(endpoint==='logout'){
    a.sessions.delete(id);a.challenges.delete(cookie('c'));a.codes.delete(cookie('o'));a.flows.delete(cookie('f'))
    res.setHeader('Set-Cookie',[set('s','',0),set('c','',0)])
    json(res,{ok:true})
   }else check(false,'Unknown endpoint',404)
  }catch(e){fail(res,e)}
  return true
 }
 return {load,route,handle,refreshSite:applyVault,refreshVault:locking=>{for(const site of sites.values())applyVault(site,locking)}}
}
