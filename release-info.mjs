import {DatabaseSync,backup} from 'node:sqlite'
import {crc32} from 'node:zlib'
import {hostname} from 'node:os'
import {basename,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {existsSync,readdirSync} from 'node:fs'
import {languages} from './guide-content.js'
import {privateDb} from './security-store.mjs'
import {body,check,json} from './files.mjs'
export const VERSION='0.23.0'
export function releaseInfo(store,appRoot=dirname(fileURLToPath(import.meta.url))){
 const prefs=fn=>privateDb(store.root,'.pocket-preferences.sqlite',db=>{
  db.exec('CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, interval INTEGER NOT NULL CHECK(interval IN (2,5,10))) STRICT')
  return fn(db)
 })
 const guidePrefs=fn=>privateDb(store.root,'.pocket-preferences.sqlite',db=>{
  db.exec('CREATE TABLE IF NOT EXISTS guide_settings(id INTEGER PRIMARY KEY CHECK(id=1), language TEXT NOT NULL) STRICT')
  return fn(db)
 })
 function state(){
  let preferences=null,storage=true
  try{preferences=prefs(db=>db.prepare('SELECT name,interval FROM preferences WHERE id=1').get()??null)}catch{storage=false}
  const [major,minor]=process.versions.node.split('.').map(Number)
  const runtime=(major>24||major===24&&minor>=18)&&typeof DatabaseSync.prototype.setAuthorizer==='function'&&typeof backup==='function'&&typeof crc32==='function'
  const storeMode=Boolean(process.env.POCKET_NODE_DATA)&&existsSync(join(appRoot,'AppxManifest.xml'))
  const installed=basename(appRoot)==='app-'+VERSION&&basename(dirname(appRoot))==='PocketNode'&&existsSync(join(appRoot,'PocketNode.manifest'))
  let versions=[]
  if(installed)try{versions=readdirSync(dirname(appRoot),{withFileTypes:true}).filter(d=>d.isDirectory()&&/^app-\d+\.\d+\.\d+$/.test(d.name)).map(d=>d.name.slice(4)).sort()}catch{}
  return {version:VERSION,preferences,host:hostname().slice(0,40),dataFolder:store.root,mode:storeMode?'Microsoft Store':installed?'Installed':'Portable',versions,checks:[
   {name:'Node.js and SQLite',ok:runtime,detail:process.versions.node},
   {name:'Local data storage',ok:storage,detail:storage?'Private settings database available':'Cannot open private settings database'},
  ],platform:process.platform+' / '+process.arch}
 }
 return async(req,res,path)=>{
  if(path==='guide-language'&&req.method==='GET'){
   const row=guidePrefs(db=>db.prepare('SELECT language FROM guide_settings WHERE id=1').get())
   return json(res,{language:row&&languages.some(([id])=>id===row.language)?row.language:null})
  }
  if(path==='guide-language'&&req.method==='POST'){
   check(req.headers['x-pocket-node']==='release','Guide preference request denied',403)
   const d=await body(req,256)
   check(languages.some(([id])=>id===d?.language),'Choose a supported guide language')
   guidePrefs(db=>db.prepare('INSERT INTO guide_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET language=excluded.language').run(d.language))
   return json(res,{language:d.language})
  }
  if(req.method==='GET'&&path==='state')return json(res,state())
  if(req.method==='POST'&&path==='preferences'){
   check(req.headers['x-pocket-node']==='release','Setup request denied',403)
   const d=await body(req,1024)
   check(typeof d?.name==='string'&&d.name.trim().length>=1&&d.name.trim().length<=40&&!/[\x00-\x1f\x7f]/.test(d.name),'Enter a valid node name (1–40 characters)')
   check([2,5,10].includes(d.interval),'Invalid refresh interval')
   check(state().checks.every(c=>c.ok),'Resolve setup checks first',409)
   prefs(db=>db.prepare('INSERT INTO preferences VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,interval=excluded.interval').run(d.name.trim(),d.interval))
   return json(res,{name:d.name.trim(),interval:d.interval})
  }
  return json(res,{error:'Not found'},404)
 }
}
