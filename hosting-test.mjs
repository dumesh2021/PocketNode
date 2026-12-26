import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inspectProject,validateOutput} from './hosting-project.mjs'
import {launch} from './monitor.mjs'

const html='<!doctype html><title>Production</title><script type="module" src="/assets/app.js"></script><link rel="stylesheet" href="/assets/app.css">'
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'pocket-smart-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 const source=join(dir,'project')
 await mkdir(source)
 return {dir,source}
}
async function output(root,path='dist'){
 const out=join(root,path)
 await mkdir(join(out,'assets'),{recursive:true})
 await writeFile(join(out,'index.html'),html)
 await writeFile(join(out,'assets','app.js'),'console.log("ready")')
 await writeFile(join(out,'assets','app.css'),'body{color:black}')
 return out
}
async function admin(t,dir,interfaces=()=>[]){
 const server=launch(0,interfaces,join(dir,'data'))
 await once(server,'listening')
 t.after(()=>{server.close();server.closeAllConnections()})
 const origin='http://127.0.0.1:'+server.address().port
 const base=origin+server.localPath
 const cmd=(action,data,headers={})=>fetch(base+'hosting/'+action,data===undefined?{}:{method:'POST',headers:{origin,'x-pocket-node':'hosting',...headers},body:JSON.stringify(data)})
 const get=async(action='state')=>{const r=await cmd(action);assert.equal(r.status,200);return r.json()}
 return {cmd,get,base,origin}
}
async function ok(r){const value=await r.json();assert.equal(r.status,200,JSON.stringify(value));return value}
test('detects React/Vite source and safely selects its production build',async t=>{
 const {source}=await fixture(t)
 await writeFile(join(source,'package.json'),JSON.stringify({scripts:{build:'vite build'},devDependencies:{vite:'1'},dependencies:{react:'1'}}))
 await writeFile(join(source,'index.html'),'<script type="module" src="/src/main.tsx"></script>')
 await mkdir(join(source,'src'))
 await writeFile(join(source,'src','main.tsx'),'private source')
 let p=await inspectProject(source)
 assert.equal(p.framework,'React / Vite')
 assert.equal(p.recommendation,null)
 assert.equal(p.buildable,true)
 assert.equal((await validateOutput(source)).valid,false)
 const dist=await output(source)
 p=await inspectProject(source)
 assert.equal(p.recommendation,dist)
 assert.equal(p.spaSuggested,true)
 const second=await output(source,'build')
 p=await inspectProject(source)
 assert.deepEqual(p.outputs,[dist,second])
 assert.equal(p.recommendation,null)
 assert.equal((await inspectProject(dist)).recommendation,dist)
})
test('Angular nested browser export, Next.js static output, and invalid assets',async t=>{
 const {dir,source}=await fixture(t)
 await writeFile(join(source,'angular.json'),'{}')
 await writeFile(join(source,'package.json'),JSON.stringify({dependencies:{'@angular/core':'1'}}))
 const angular=await output(source,'dist/myapp/browser')
 assert.equal((await inspectProject(source)).recommendation,angular)
 await rm(join(angular,'assets','app.css'))
 const missing=await inspectProject(source)
 assert.equal(missing.recommendation,null)
 assert.ok(missing.warnings.some(w=>w.includes('Missing asset')))
 const next=join(dir,'next')
 await mkdir(next)
 await writeFile(join(next,'package.json'),JSON.stringify({dependencies:{next:'1'}}))
 await output(next,'.next')
 assert.equal((await inspectProject(next)).recommendation,null)
 const out=await output(next,'out')
 assert.equal((await inspectProject(next)).recommendation,out)
})
test('hosting source path serves only build, handles SPA routes, logs and stable restart',async t=>{
 const {dir,source}=await fixture(t)
 await writeFile(join(source,'package.json'),JSON.stringify({scripts:{build:'vite build'},devDependencies:{vite:'1'}}))
 const dist=await output(source)
 await writeFile(join(source,'secret.txt'),'NEVER SHARE')
 const {cmd,get,base}=await admin(t,dir)
 assert.equal((await fetch(base+'hosting.css')).status,200)
 assert.equal((await cmd('inspect',{root:source},{origin:'http://evil.test'})).status,403)
 assert.equal((await cmd('inspect',{root:source},{'x-pocket-node':''})).status,403)
 const p=await ok(await cmd('inspect',{root:source}))
 assert.equal(p.recommendation,dist)
 assert.equal((await cmd('start',{root:source,output:source})).status,400)
 const {sites:[site]}=await ok(await cmd('start',{root:source,spa:true}))
 assert.equal(site.root,dist)
 assert.equal(site.projectRoot,source)
 assert.match(await (await fetch(site.url)).text(),/Production/)
 const route=await fetch(site.url+'products/42',{headers:{accept:'text/html,application/xhtml+xml'}})
 assert.equal(route.status,200);assert.match(await route.text(),/Production/)
 for(const path of ['assets/missing.js','api/profile','_pn/test','secret.txt','node_modules/x','.env','..%2Fsecret.txt']){
  assert.equal((await fetch(site.url+path,{headers:{accept:'text/html'}})).status,404,path)
 }
 assert.equal((await fetch(site.url+'not-a-navigation')).status,404)
 assert.equal((await fetch(site.url+'assets/app.js')).headers.get('content-type'),'text/javascript')
 assert.equal((await fetch(site.url+'assets/no.js?token=never-log-this')).status,404)
 const current=(await get()).sites[0]
 assert.ok(current.errors>=9)
 assert.ok(current.logs.some(x=>x.status===404&&x.path==='/assets/no.js'))
 assert.ok(!JSON.stringify(current.logs).includes('never-log-this'))
 const restarted=(await ok(await cmd('restart',{port:site.port}))).sites[0]
 assert.equal(restarted.url,site.url)
 assert.equal(restarted.spa,true)
 assert.equal((await fetch(site.url)).status,200)
 await ok(await cmd('stop',{port:site.port}))
 await assert.rejects(fetch(site.url))
})
test('multiple outputs require explicit choice; missing assets block start; plain static hosting remains opt-in SPA',async t=>{
 const {dir,source}=await fixture(t)
 await writeFile(join(source,'package.json'),JSON.stringify({scripts:{build:'vite build'},devDependencies:{vite:'1'}}))
 const dist=await output(source),build=await output(source,'build')
 const {cmd}=await admin(t,dir)
 assert.equal((await cmd('start',{root:source})).status,400)
 const selected=(await ok(await cmd('start',{root:source,output:build}))).sites[0]
 assert.equal(selected.root,build)
 assert.equal((await fetch(selected.url+'different-route',{headers:{accept:'text/html'}})).status,404)
 await rm(join(dist,'assets','app.js'))
 assert.equal((await cmd('start',{root:dist})).status,400)
})
test('symlinked output is not a valid build', {skip:process.platform==='win32'},async t=>{
 const {dir,source}=await fixture(t)
 const privateFolder=await output(dir,'private')
 await writeFile(join(source,'package.json'),JSON.stringify({scripts:{build:'vite build'}}))
 await symlink(privateFolder,join(source,'dist'),'dir')
 assert.equal((await inspectProject(source)).recommendation,null)
})
test('trusted npm build runs locally, reports output, and refuses building a running site',async t=>{
 const {dir,source}=await fixture(t)
 await writeFile(join(source,'package.json'),JSON.stringify({scripts:{build:'node build.cjs'},devDependencies:{vite:'1'}}))
 await writeFile(join(source,'build.cjs'),"const fs=require('fs');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html','<title>Built!</title>');console.log('build fixture complete')")
 const {cmd,get}=await admin(t,dir)
 assert.equal((await cmd('build',{root:source})).status,403)
 assert.equal((await cmd('build',{root:source,trusted:true},{'x-pocket-node':''})).status,403)
 await ok(await cmd('build',{root:source,trusted:true}))
 const limit=Date.now()+15000
 let state
 do{await new Promise(r=>setTimeout(r,150));state=await get()}while(state.building&&Date.now()<limit)
 assert.equal(state.build.phase,'Ready',JSON.stringify(state.build))
 assert.equal(state.build.project.recommendation,join(source,'dist'))
 assert.match(state.build.logs.join(''),/build fixture complete/)
 const {sites:[site]}=await ok(await cmd('start',{root:source}))
 assert.match(await (await fetch(site.url)).text(),/Built!/)
 assert.equal((await cmd('build',{root:source,trusted:true})).status,409)
 await ok(await cmd('stop',{port:site.port}))
 await writeFile(join(source,'build.cjs'),'process.exit(7)')
 await ok(await cmd('build',{root:source,trusted:true}))
 const deadline=Date.now()+15000
 do{await new Promise(r=>setTimeout(r,150));state=await get()}while(state.building&&Date.now()<deadline)
 assert.equal(state.build.phase,'Failed')
 assert.equal(state.build.code,7)
})
test('stopping an active trusted build terminates its managed process',async t=>{
 const {dir,source}=await fixture(t)
 await writeFile(join(source,'package.json'),JSON.stringify({scripts:{build:'node build.cjs'}}))
 await writeFile(join(source,'build.cjs'),'setTimeout(()=>{},30000)')
 const {cmd,get}=await admin(t,dir)
 await ok(await cmd('build',{root:source,trusted:true}))
 await new Promise(r=>setTimeout(r,500))
 assert.equal((await get()).building,true)
 await ok(await cmd('cancel-build',{}))
 const deadline=Date.now()+10000
 let state
 do{await new Promise(r=>setTimeout(r,150));state=await get()}while(state.building&&Date.now()<deadline)
 assert.equal(state.build.phase,'Stopped',JSON.stringify(state.build))
 assert.equal(state.building,false)
})

test('BOM, quoted paths and damaged manifests no longer block valid production output',async t=>{
 const {dir,source}=await fixture(t)
 await writeFile(join(source,'package.json'),'\uFEFF'+JSON.stringify({scripts:{build:'vite build'},devDependencies:{vite:'1'},dependencies:{react:'1'}}))
 await writeFile(join(source,'index.html'),'<script src="/src/main.tsx"></script>')
 const dist=await output(source,'DiSt')
 let p=await inspectProject(' "'+source+'" ')
 assert.equal(p.framework,'React / Vite');assert.equal(p.recommendation,dist);assert.equal(p.buildable,true)
 await writeFile(join(source,'package.json'),'{ malformed json')
 p=await inspectProject(source)
 assert.equal(p.recommendation,dist);assert.equal(p.buildable,false)
 assert.ok(p.warnings.some(x=>x.includes('package.json')))
 const {cmd}=await admin(t,dir)
 const {sites:[site]}=await ok(await cmd('start',{root:source}))
 assert.equal(site.root,dist);assert.equal((await fetch(site.url)).status,200)
})

test('generic nested build detection and data-src do not cause a false white-screen rejection',async t=>{
 const {source}=await fixture(t)
 await writeFile(join(source,'package.json'),'{"name":"fixture","scripts":{"build":"custom"}}')
 const dist=await output(source,'dist/market/browser')
 await writeFile(join(dist,'index.html'),'<script data-src="/not-a-script.js" src="/assets/app.js"></script>')
 const result=await inspectProject(source)
 assert.equal(result.recommendation,dist)
 assert.equal((await validateOutput(dist)).valid,true)
})
