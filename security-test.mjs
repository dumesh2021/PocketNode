import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {launch} from './monitor.mjs'
import {limiter} from './security-limits.mjs'
import {credentialVault} from './credential-vault.mjs'
import {securityStore} from './security-store.mjs'

test('bounded rate limiter rejects saturation and resets without evicting active peers',()=>{
 let now=0
 const allow=limiter({max:2,windowMs:1000,maxKeys:2,now:()=>now})
 assert.equal(allow('a'),0);assert.equal(allow('a'),0);assert.equal(allow('a'),1)
 assert.equal(allow('b'),0);assert.equal(allow('c'),1);assert.equal(allow('a'),1)
 now=1001;assert.equal(allow('c'),0);assert.equal(allow('a'),0)
})
test('encrypted vault denies wrong passphrase, persists only ciphertext, and rejects linked private files',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-vault-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const v=credentialVault(root),pass='A test passphrase 123!',secret='vault-test-secret-very-specific',id='a'.repeat(64)+':email',ref='b'.repeat(32)
 await v.unlock(pass,true);v.put(id,ref,secret);assert.equal(v.get(id,ref),secret)
 assert.equal(v.get(id,'c'.repeat(32)),undefined);v.lock();assert.equal(v.get(id,ref),undefined)
 const disk=await readFile(join(root,'.pocket-vault.sqlite'));assert.equal(disk.includes(secret),false);assert.equal(disk.includes(pass),false)
 const restarted=credentialVault(root);await assert.rejects(restarted.unlock('Wrong password 123'),/Incorrect passphrase/)
 await assert.rejects(restarted.unlock(pass),/Too many attempts/)
 const fresh=credentialVault(root);await fresh.unlock(pass);assert.equal(fresh.get(id,ref),secret);fresh.remove(id);assert.equal(fresh.get(id,ref),undefined);fresh.lock()
 if(process.platform!=='win32'){
  const other=join(root,'target');await writeFile(other,'untouched')
  await symlink(other,join(root,'.pocket-security.sqlite'))
  const logs=securityStore(root);assert.throws(()=>logs.status(),/Invalid private database/)
  assert.equal(await readFile(other,'utf8'),'untouched')
 }
})
test('management origin and rate limits, persistent DB/dashboard write lock, vault provider lifecycle and redacted audit',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-security-'))
 let srv,delivered=''
 t.after(async()=>{if(srv?.listening){srv.close();srv.closeAllConnections();await once(srv,'close')}await rm(root,{recursive:true,force:true})})
 const start=async()=>{
  srv=launch(0,undefined,root,undefined,undefined,async(_url,options)=>{delivered=JSON.parse(options.body).text;return {}});await once(srv,'listening')
  const origin='http://127.0.0.1:'+srv.address().port,base=origin+srv.localPath
  return {base,origin,call:(route,data)=>fetch(base+route,data===undefined?{}:{method:'POST',headers:{origin,'X-Pocket-Node':route.split('/')[0]},body:JSON.stringify(data)})}
 }
 let {base,origin,call}=await start()
 let r=await call('security.html');assert.equal(r.status,200);assert.match(await r.text(),/Credential vault/)
 assert.equal(r.headers.get('x-frame-options'),'DENY');assert.equal(r.headers.get('x-content-type-options'),'nosniff')
 assert.equal((await fetch(base+'security/state',{headers:{'sec-fetch-site':'same-site'}})).status,403)
 assert.equal((await fetch(base+'security/vault-create',{method:'POST',headers:{origin:'https://example.org','X-Pocket-Node':'security'},body:'{}'})).status,403)
 assert.equal((await fetch(base+'security/vault-create',{method:'POST',headers:{origin},body:'{}'})).status,403)
 const passphrase='This is a test vault passphrase',secret='test-resend-key-DO-NOT-LOG'
 assert.equal((await call('security/vault-create',{passphrase})).status,200)
 assert.equal((await call('database/create',{name:'Users'})).status,200)
 assert.equal((await call('database/createTable',{name:'Users',table:'notes',columns:[{name:'value',type:'TEXT'}]})).status,200)
 assert.equal((await call('security/write-lock',{name:'Users',enabled:true,confirm:true})).status,200)
 assert.equal((await call('database/insert',{name:'Users',table:'notes',values:{value:'private note'}})).status,403)
 assert.equal((await call('database/createTable',{name:'Users',table:'second',columns:[{name:'value',type:'TEXT'}]})).status,403)
 assert.equal((await call('database/query',{name:'Users',sql:'SELECT * FROM notes'})).status,200)
 const {example}=await (await call('hosting/state')).json()
 assert.equal((await call('hosting/start',{root:example})).status,200)
 let site=(await (await call('auth/state')).json()).sites[0]
 assert.equal((await call('auth/save',{id:site.id,database:'Users',required:true,slot:'email',provider:'resend',from:'sender@example.org',secret,persist:true})).status,200)
 site=(await (await call('auth/state')).json()).sites[0]
 assert.deepEqual(site.config.ready,['email']);assert.deepEqual(site.config.vaultSlots,['email'])
 const login=(endpoint,data,cookie='')=>fetch(site.local+'/_pn/'+endpoint,{method:data?'POST':'GET',headers:{origin:site.local,'X-Pocket-Node':'login',cookie},body:data?JSON.stringify(data):undefined,redirect:'manual'})
 const sent=await login('send',{key:'email',to:'test@example.org'});assert.equal(sent.status,200)
 const code=delivered.match(/\d{6}/)[0],verified=await login('verify',{code},sent.headers.getSetCookie()[0].split(';')[0])
 assert.equal(verified.status,200);const session=verified.headers.getSetCookie()[0].split(';')[0]
 assert.ok((await (await login('session',null,session)).json()).user)
 assert.equal((await call('security/vault-lock',{})).status,200)
 site=(await (await call('auth/state')).json()).sites[0];assert.deepEqual(site.config.ready,[]);assert.equal(site.config.required,true);assert.equal((await (await login('session',null,session)).json()).user,null)
 assert.equal((await fetch(site.local+'/_pn/methods').then(r=>r.json())).names.includes('email'),false)
 assert.equal((await call('security/vault-unlock',{passphrase})).status,200)
 site=(await (await call('auth/state')).json()).sites[0];assert.deepEqual(site.config.ready,['email'])
 let audit=await (await call('security/state')).json();assert.ok(audit.events.some(x=>x.event==='auth save'&&x.outcome==='ok'));assert.ok(audit.events.some(x=>x.event==='database insert'&&x.outcome==='blocked'))
 assert.equal(JSON.stringify(audit).includes(secret),false);assert.equal(JSON.stringify(audit).includes(passphrase),false)
 for(const file of ['.pocket-auth.sqlite','.pocket-security.sqlite','.pocket-vault.sqlite'])assert.equal((await readFile(join(root,file))).includes(secret),false)
 srv.close();srv.closeAllConnections();await once(srv,'close')
 ;({base,origin,call}=await start())
 assert.equal((await call('database/insert',{name:'Users',table:'notes',values:{value:'after restart'}})).status,403)
 assert.equal((await call('hosting/start',{root:example})).status,200)
 site=(await (await call('auth/state')).json()).sites[0];assert.deepEqual(site.config.ready,[])
 assert.equal((await call('security/vault-unlock',{passphrase})).status,200)
 site=(await (await call('auth/state')).json()).sites[0];assert.deepEqual(site.config.ready,['email'])
 assert.equal((await call('security/write-lock',{name:'Users',enabled:false,confirm:true})).status,200)
 assert.equal((await call('database/insert',{name:'Users',table:'notes',values:{value:'after unlock'}})).status,200)
 // Hosted sign-in listener has an independent, tighter budget.
 for(let i=0;i<61;i++){r=await login('unknown',{});if(r.status===429)break}
 assert.equal(r.status,429);assert.ok(Number(r.headers.get('retry-after'))>0)
 // Actual listener limiter: valid origin, unknown harmless command.
 for(let i=0;i<120;i++){r=await call('security/nonexistent',{});if(r.status===429)break}
 assert.equal(r.status,429);assert.ok(Number(r.headers.get('retry-after'))>0)
})
test('audit retains only the latest 500 events and ignores untrusted event strings',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pn-audit-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const log=securityStore(root)
 for(let i=0;i<505;i++)log.record('database update','ok')
 log.record('secret=123','ok')
 const view=log.status();assert.equal(view.events.length,100);assert.ok(view.events.every(e=>e.event==='database update'))
 const {DatabaseSync}=process.getBuiltinModule('node:sqlite'),db=new DatabaseSync(join(root,'.pocket-security.sqlite'),{readOnly:true})
 try{assert.equal(db.prepare('SELECT count(*) AS n FROM audit').get().n,500)}finally{db.close()}
})
