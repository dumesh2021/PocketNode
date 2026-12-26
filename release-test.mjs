import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,writeFile,readFile,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {once} from 'node:events'
import {launch} from './monitor.mjs'
import {VERSION} from './release-info.mjs'
import {buildManifest,packageFiles,binaries} from './release-package.mjs'
async function stop(s){if(s?.listening){const done=once(s,'close');s.close();s.closeAllConnections();await done}}
test('first-run settings persist across dashboard restarts, with strict route guards',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-release-'));let s
 try{
  async function open(){s=launch(0,undefined,root);await once(s,'listening');return 'http://127.0.0.1:'+s.address().port+s.localPath}
  let base=await open()
  let state=await (await fetch(base+'release/state')).json()
  assert.equal(state.version,VERSION);assert.equal(state.preferences,null);assert.ok(state.checks.every(c=>c.ok))
  for(const file of ['setup.html','setup.js','release.html','release.js','release.css'])assert.equal((await fetch(base+file)).status,200)
  const save=(data,headers={})=>fetch(base+'release/preferences',{method:'POST',headers:{origin:new URL(base).origin,'X-Pocket-Node':'release',...headers},body:JSON.stringify(data)})
  assert.equal((await save({name:'Node',interval:3})).status,400)
  assert.equal((await save({name:'  ',interval:2})).status,400)
  assert.equal((await save({name:'x'.repeat(41),interval:2})).status,400)
  assert.equal((await save({name:'Node',interval:2},{origin:'https://example.com'})).status,403)
  assert.equal((await save({name:'Node',interval:2},{'X-Pocket-Node':'wrong'})).status,403)
  assert.equal((await fetch(new URL('/release/state',base))).status,404)
  assert.equal((await save({name:' Home node ',interval:5})).status,200)
  await stop(s);base=await open()
  state=await (await fetch(base+'release/state')).json()
  assert.deepEqual({...state.preferences},{name:'Home node',interval:5})
 }finally{await stop(s);await rm(root,{recursive:true,force:true})}
})
test('source package inventory includes UI and imports, not local user data',async()=>{
 const files=packageFiles(),set=new Set(files)
 assert.ok(files.every(f=>!/(^|\/)PocketNode-data|\.sqlite|\.env/i.test(f)))
 assert.ok(buildManifest(undefined,{sourceOnly:true}).startsWith('PocketNode package v1\t'+VERSION+'\n'))
 for(const f of files.filter(f=>/\.(mjs|js|html)$/.test(f))){
  const code=await readFile(f,'utf8')
  for(const match of code.matchAll(/(?:from\s*|import\s*|(?:src|href)=)["']\.\/([^"'?#]+)["']/g)){
   const target=join(dirname(f),match[1]).replaceAll('\\','/')
   if(match[1].endsWith('/')||!/(\.mjs|\.js|\.css|\.html)$/.test(target))continue
   assert.ok(set.has(target),f+' missing '+target)
  }
 }
 for(const f of binaries)assert.ok(set.has(f))
})
test('manifest hashes change after tampering; rejects missing files, links and unsafe inventory',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pn-payload-'))
 try{
  await mkdir(join(root,'windows'))
  const list=join(root,'windows/package-files.txt')
  await writeFile(list,'asset.js\n')
  const asset=join(root,'asset.js');await writeFile(asset,'original')
  const first=buildManifest(root);assert.equal(buildManifest(root),first)
  await writeFile(asset,'modified');assert.notEqual(buildManifest(root),first)
  await rm(asset);assert.throws(()=>buildManifest(root))
  await writeFile(join(root,'actual.js'),'data')
  try{await symlink(join(root,'actual.js'),asset);assert.throws(()=>buildManifest(root))}catch(e){if(e.code!=='EPERM')throw e}
  await writeFile(list,'asset.js\nASSET.js\n');assert.throws(()=>packageFiles(root))
  await writeFile(list,'../asset.js\n');assert.throws(()=>packageFiles(root))
 }finally{await rm(root,{recursive:true,force:true})}
})
