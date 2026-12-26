import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import https from 'node:https'
import {launch} from './monitor.mjs'
import {guide,languages,labels,sections} from './guide-content.js'

test('all 14 sections have English and ten distinct regional guides with steps and cautions',()=>{
 assert.equal(languages.length,11);assert.equal(sections.length,14)
 assert.equal(new Set(languages.map(([id])=>id)).size,11)
 for(const [lang] of languages){
  assert.equal(labels[lang].length,9)
  for(const section of sections){
   const data=guide(lang,section)
   assert.ok(data.title);assert.equal(data.steps.length,3)
   assert.ok(data.steps.every(x=>x.length>15));assert.ok(data.important.length>15)
   if(lang!=='en')assert.notEqual(data.steps.join(' '),guide('en',section).steps.join(' '))
  }
 }
})
async function close(server){if(server?.listening){const done=once(server,'close');server.close();server.closeAllConnections();await done}}
test('contextual guides, legal pages and language persistence across dashboard ports',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-guide-'));let s
 async function open(){s=launch(0,undefined,root);await once(s,'listening');return 'http://127.0.0.1:'+s.address().port+s.localPath}
 try{
  let base=await open()
  for(const [section,path] of Object.entries({setup:'setup.html',overview:'?page=Overview',monitor:'?page=System%20monitor',storage:'?page=Storage',settings:'?page=Settings',hosting:'hosting.html',publish:'publish.html',cloud:'cloud/',backend:'backend.html',database:'database.html',auth:'auth.html',security:'security.html',diagnostics:'diagnostics.html',release:'release.html'})){
   const page=await fetch(base+path);assert.equal(page.status,200,path)
   const content=await page.text();assert.match(content,/Developed by Neuradesk/)
   const response=await fetch(base+'guide.html?section='+section);assert.equal(response.status,200,section)
  }
  for(const file of ['guide.js','guide-content.js','guide.css','privacy.html','terms.html'])assert.equal((await fetch(base+file)).status,200,file)
  assert.equal((await fetch(base+'DOC.md')).status,404,'source docs must not become an arbitrary file reader')
  assert.equal((await (await fetch(base+'release/guide-language')).json()).language,null)
  const save=(language,headers={})=>fetch(base+'release/guide-language',{method:'POST',headers:{origin:new URL(base).origin,'X-Pocket-Node':'release',...headers},body:JSON.stringify({language})})
  assert.equal((await save('invalid')).status,400)
  assert.equal((await save('hi',{'X-Pocket-Node':'x'})).status,403)
  assert.equal((await save('hi',{origin:'https://example.com'})).status,403)
  assert.equal((await save('mr')).status,200)
  assert.equal((await (await fetch(base+'release/state')).json()).preferences,null,'saving language cannot bypass first-run setup')
  await close(s);base=await open()
  assert.equal((await (await fetch(base+'release/guide-language')).json()).language,'mr')
  assert.equal((await fetch(new URL('/guide.html',base))).status,404)
 }finally{await close(s);await rm(root,{recursive:true,force:true})}
})
test('LAN cloud phone gets static cloud guide and legal notices but not dashboard settings or files',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-phone-guide-'));const shared=join(root,'shared');await mkdir(shared)
 const s=launch(0,()=>[{name:'test',ip:'127.0.0.1'}],join(root,'data'));await once(s,'listening')
 try{
  const origin='http://127.0.0.1:'+s.address().port,base=origin+s.localPath+'cloud/'
  const post=(action,data)=>fetch(base+action,{method:'POST',headers:{origin},body:JSON.stringify(data)})
  assert.equal((await post('select',{path:shared})).status,200)
  assert.equal((await post('start',{ip:'127.0.0.1',write:false})).status,200)
  const {share}=await (await fetch(base+'state')).json()
  const phone=route=>new Promise((resolve,reject)=>{
   const req=https.get(share.url+'/'+route,{agent:false,rejectUnauthorized:false},res=>{
    if(res.socket.getPeerCertificate().fingerprint256!==share.fingerprint){res.destroy();return reject(Error('TLS fingerprint mismatch'))}
    const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,text:Buffer.concat(chunks).toString()}))
   });req.on('error',reject)
  })
  assert.match((await phone('')).text,/href="\.\/guide\.html\?section=cloud"/)
  const page=await phone('guide.html?section=hosting');assert.equal(page.status,200);assert.match(page.text,/data-audience="phone"/)
  for(const file of ['guide.css','guide.js','guide-content.js','privacy.html','terms.html'])assert.equal((await phone(file)).status,200)
  assert.equal((await phone('release/guide-language')).status,401)
  assert.equal((await phone('list')).status,401)
  assert.match(await (await fetch(base)).text(),/href="\.\.\/guide\.html\?section=cloud"/)
 }finally{await close(s);await rm(root,{recursive:true,force:true})}
})

test('guide client renders the selected translation and confines phone navigation to cloud',async()=>{
 // Lightweight DOM contract harness; the real browser/WebView still needs visual QA.
 const keys=['document','location','history','localStorage','Option','fetch'],previous=new Map(keys.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
 const make=()=>({children:[],attrs:{},textContent:'',value:'',append(...c){this.children.push(...c)},replaceChildren(...c){this.children=c},setAttribute(name,value){this.attrs[name]=value}})
 const create=(audience,query)=>{
  const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)}
  globalThis.document={body:{dataset:{audience}},documentElement:{lang:''},getElementById:get,createElement:make}
  globalThis.location={search:query,href:'http://localhost/guide.html'+query}
  globalThis.history={replaceState(){}}
  globalThis.Option=class{constructor(text,value){this.text=text;this.value=value}}
  return get
 }
 let stored=null,requests=[]
 try{
  globalThis.localStorage={getItem:()=>stored,setItem:(_,v)=>{stored=v}}
  globalThis.fetch=async(url,options)=>{requests.push([url,options]);return {ok:true,json:async()=>({language:'hi'})}}
  let get=create('admin','?section=hosting')
  await import('./guide.js?test-admin')
  assert.equal(document.documentElement.lang,'hi')
  assert.equal(get('guide-nav').children.length,14)
  assert.equal(get('section-title').textContent,guide('hi','hosting').title)
  for(const [code] of languages){get('guide-language').value=code;get('guide-language').onchange();assert.equal(document.documentElement.lang,code);assert.equal(get('guide-steps').children.length,3)}
  get('guide-nav').children[2].onclick();assert.equal(get('section-title').textContent,guide('or','monitor').title)
  assert.equal(get('open-section').href,'./?page=System%20monitor')
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(requests.some(([url,opt])=>url==='./release/guide-language'&&opt?.method==='POST'))
  requests=[]
  get=create('phone','?section=auth')
  await import('./guide.js?test-phone')
  assert.equal(get('guide-nav').children.length,1)
  assert.equal(get('section-title').textContent,guide('or','cloud').title)
  get('guide-language').value='ta';get('guide-language').onchange()
  assert.equal(document.documentElement.lang,'ta')
  assert.equal(get('open-section').href,'./')
  assert.equal(requests.length,0)
 }finally{
  for(const [k,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,k,descriptor);else delete globalThis[k]}
 }
})
