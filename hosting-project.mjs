import {readFile,readdir,stat} from 'node:fs/promises'
import {join,dirname,relative,isAbsolute,sep,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {folder,locate,check} from './files.mjs'

const exists=async(root,path)=>locate(root,path).catch(()=>null)
export function overlaps(a,b){
 const within=(parent,child)=>{const r=relative(parent,child);return !r||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep))}
 return within(a,b)||within(b,a)
}
async function manifest(root){
 const item=await exists(root,'package.json')
 if(!item?.info.isFile())return {pkg:null,warning:null}
 try{
  check(item.info.size<=1048576,'package.json is too large')
  const pkg=JSON.parse((await readFile(item.file,'utf8')).replace(/^\uFEFF/,''))
  check(pkg&&typeof pkg==='object'&&!Array.isArray(pkg),'Invalid manifest')
  return {pkg,warning:null}
 }catch{return {pkg:null,warning:'package.json could not be read; existing production output can still be hosted, but automatic builds are disabled.'}}
}
function identify(pkg,angular){
 const deps={...pkg?.dependencies,...pkg?.devDependencies,...pkg?.peerDependencies}
 if(angular||deps['@angular/core'])return 'Angular'
 if(deps.next)return 'Next.js'
 if(deps.nuxt)return 'Nuxt'
 if(deps.vite)return deps.react?'React / Vite':deps.vue?'Vue / Vite':deps.svelte?'Svelte / Vite':'Vite'
 if(deps['react-scripts'])return 'React (CRA)'
 if(deps.react)return 'React'
 if(deps.vue)return 'Vue'
 return pkg?'Node / custom project':'Static HTML'
}
const script=/(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
const href=/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
function attr(tag,re){const m=tag.match(re);return m&&(m[1]??m[2]??m[3])}
/** A bounded preflight for direct scripts and styles, not a browser or full dependency crawler. */
export async function validateOutput(root){
 const entry=await exists(root,'index.html')
 if(!entry?.info.isFile())return {valid:false,issues:['No index.html found.']}
 if(entry.info.size>2*1024*1024)return {valid:false,issues:['index.html exceeds the 2 MiB preflight limit.']}
 const html=await readFile(entry.file,'utf8'),issues=[]
 if(!html.trim())issues.push('index.html is empty.')
 let count=0
 for(const match of html.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<(script|link)\b[^>]*>/gi)){
  const tag=match[0]
  if(match[1].toLowerCase()==='link'&&!/\b(?:stylesheet|modulepreload)\b/i.test(tag))continue
  const value=attr(tag,match[1].toLowerCase()==='script'?script:href)
  if(!value||/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(value))continue
  if(++count>100)break
  try{
   const path=decodeURIComponent(new URL(value,'http://local.invalid/').pathname.slice(1))
   if(/\.(?:tsx?|jsx)$/i.test(path)||/(^|\/)node_modules\//i.test(path)){
    issues.push('Uncompiled source reference: '+path.slice(0,160));continue
   }
   if(!(await exists(root,path))?.info.isFile())issues.push('Missing asset: '+path.slice(0,160))
  }catch{issues.push('Invalid asset reference: '+value.slice(0,160))}
  if(issues.length>=8)break
 }
 return {valid:!issues.length,issues}
}
export async function inspectProject(path){
 check(typeof path==='string','Enter a local project folder')
 const root=await folder(path.trim().replace(/^"|"$/g,''))
 const {pkg,warning}=await manifest(root)
 const angular=Boolean(await exists(root,'angular.json')),framework=identify(pkg,angular)
 const buildable=typeof pkg?.scripts?.build==='string'&&!!pkg.scripts.build.trim()
 const hasSource=angular||Boolean(await exists(root,'vite.config.js'))||Boolean(await exists(root,'vite.config.ts'))
 const candidates=[]
 // Use actual directory names (including mixed-case names on Windows).
 const dirs=framework==='Next.js'?['out']:framework==='Angular'?['dist','build']:['dist','build','out']
 const entries=await readdir(root,{withFileTypes:true})
 const isProject=Boolean(pkg||warning||hasSource||entries.some(x=>x.name.toLowerCase()==='package.json'))
 for(const wanted of dirs){
  for(const dir of entries.filter(x=>x.isDirectory()&&x.name.toLowerCase()===wanted)){
   const name=dir.name
   const item=await exists(root,name)
   if(!item?.info.isDirectory())continue
   const children=(await readdir(item.file,{withFileTypes:true})).filter(x=>x.isDirectory()).slice(0,100)
   // Angular and other tools may place their exported browser app one level deeper.
   for(const child of children){
    const prefix=name+'/'+child.name
    if(child.name.toLowerCase()==='browser')candidates.push(prefix)
    if(framework==='Angular'||!(await exists(item.file,'index.html'))?.info.isFile()){
     const nested=await exists(root,prefix)
     if(nested?.info.isDirectory()){
      const browser=(await readdir(nested.file,{withFileTypes:true})).find(x=>x.isDirectory()&&x.name.toLowerCase()==='browser')
      if(browser)candidates.push(prefix+'/'+browser.name)
      candidates.push(prefix)
     }
    }
   }
   candidates.push(name)
  }
 }
 // A real static root is allowed if the conventional subfolders contain no valid build.
 if(!isProject)candidates.push('')
 const outputs=[],invalid=[]
 for(const name of [...new Set(candidates)]){
  const item=name?await exists(root,name):{file:root,info:{isDirectory:()=>true}}
  if(!item?.info.isDirectory())continue
  if(!(await exists(item.file,'index.html'))?.info.isFile())continue
  // Do not choose a directory containing its own source project or package metadata.
  if(name&&(await exists(item.file,'package.json'))){invalid.push({path:item.file,issues:['Contains package.json; choose a dedicated static output folder.']});continue}
  const result=await validateOutput(item.file)
  ;(result.valid?outputs:invalid).push({path:item.file,issues:result.issues})
 }
 // Prefer a ready production subfolder over the source index, even without a readable manifest.
 const ready=outputs.some(x=>x.path!==root)?outputs.filter(x=>x.path!==root):outputs
 const recommendation=ready.length===1?ready[0].path:null
 const warnings=warning?[warning]:[]
 if(ready.length>1)warnings.push('Multiple valid output folders found. Select the intended build explicitly.')
 if(!recommendation&&!ready.length)warnings.push(isProject?'No ready static build found. Build the project or select its exported HTML folder.':'Select a folder with a valid index.html and its public assets.')
 if(isProject&&ready.length)warnings.push('Existing build detected. Rebuild if the source has changed.')
 if(framework==='Next.js'||framework==='Nuxt')warnings.push('Only static exports are supported here. Server-rendered apps require a backend runtime.')
 if(invalid.length)warnings.push(...invalid[0].issues)
 return {root,framework,buildable,buildCommand:buildable?'npm run build':null,recommendation,outputs:ready.map(o=>o.path),warnings,spaSuggested:isProject&&/React|Vue|Vite|Angular|Svelte/.test(framework)}
}

export async function npmCli(){
 const base=dirname(process.execPath)
 for(const file of [join(base,'node_modules','npm','bin','npm-cli.js'),resolve(base,'../lib/node_modules/npm/bin/npm-cli.js'),resolve(base,'../node_modules/npm/bin/npm-cli.js')]){
  try{if((await stat(file)).isFile())return file}catch{}
 }
 check(false,'npm CLI not found beside Node.js. Install npm or build manually.')
}
// A trusted local build script executes with the current user's privileges.
export function builds(){
 let current=null,closed=false,status={phase:'Idle',logs:[]}
 function log(value){
  status.logs.push(String(value).slice(-4096))
  if(status.logs.length>60)status.logs.shift()
 }
 function terminate(job){
  if(!job?.child.pid)return
  try{
   if(process.platform==='win32'){
    const taskkill=join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe')
    const killer=spawn(taskkill,['/PID',String(job.child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
    killer.on('error',()=>job.child.kill())
   }else process.kill(-job.child.pid,'SIGKILL')
  }catch{try{job.child.kill()}catch{}}
 }
 return {
  get active(){return current?.root||null},
  state:()=>status,
  async start(project){
   check(!closed&&!current,'A build is already running or Pocket Node is closing',409)
   check(project.buildable,'No npm build script found')
   const cli=await npmCli()
   check(!closed,'Pocket Node is closing',409)
   const child=spawn(process.execPath,[cli,'run','build'],{cwd:project.root,windowsHide:true,stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'})
   status={phase:'Building',root:project.root,logs:[],code:null}
   log('Running npm run build (existing dependencies must be installed).')
   const job=current={child,root:project.root,cancelled:false}
   for(const stream of [child.stdout,child.stderr])stream.on('data',log)
   child.once('error',e=>log(e.message))
   job.timer=setTimeout(()=>{job.cancelled=true;log('Build exceeded 5 minutes; stopping.');terminate(job)},300000).unref()
   child.once('close',async code=>{
    clearTimeout(job.timer)
    if(current!==job)return
    job.finishing=true
    status.code=code
    if(job.cancelled)status.phase='Stopped'
    else if(code!==0){status.phase='Failed';log('Build failed. Check the output and install required dependencies in your project if needed.')}
    else{
     try{status.project=await inspectProject(project.root);status.phase=status.project.outputs.length?'Ready':'No static output';log(status.project.outputs.length?'Build completed. Review the output before hosting.':'Build completed, but no valid static output was detected.')}
     catch(e){status.phase='No static output';log(e.message)}
    }
    current=null
   })
  },
  cancel(){check(current&&!current.finishing,'No build process running',409);current.cancelled=true;log('Stopping build…');terminate(current)},
  close(){closed=true;if(current&&!current.finishing){current.cancelled=true;clearTimeout(current.timer);terminate(current)}}
 }
}
