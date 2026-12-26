import {isHidden} from './visibility.js'

const $=id=>document.getElementById(id)
const fmt=n=>n>=2**20?(n/2**20).toFixed(1)+' MiB':n>=1024?(n/1024).toFixed(1)+' KiB':n+' B'
let timer=null,busy=false,currentState=null

function el(tag,props={},...children){
 const node=document.createElement(tag)
 for(const [k,v] of Object.entries(props)){
  if(k==='className')node.className=v
  else if(k==='hidden')node.hidden=Boolean(v)
  else if(k==='disabled')node.disabled=Boolean(v)
  else if(k==='textContent')node.textContent=v
  else node.setAttribute(k,v)
 }
 for(const c of children)if(c!=null)node.append(c)
 return node
}

function renderJob(job,list){
 const box=$('job-box')
 if(!job){box.hidden=true;return}
 box.hidden=false
 const item=list.find(p=>p.id===job.id)
 $('job-title').textContent='Installing '+(item?.name||job.id)
 $('job-phase').textContent=job.phase
 const prog=$('job-progress')
 if(job.totalBytes>0){
  prog.max=job.totalBytes
  prog.value=Math.min(job.receivedBytes,job.totalBytes)
  const pct=Math.round((job.receivedBytes/job.totalBytes)*100)
  $('job-detail').textContent=`${job.message} (${fmt(job.receivedBytes)} / ${fmt(job.totalBytes)} · ${pct}%)`
 }else{
  prog.removeAttribute('value')
  $('job-detail').textContent=job.receivedBytes>0?`${job.message} (${fmt(job.receivedBytes)})`:job.message
 }
}

function render(state){
 currentState=state
 $('plugin-root').textContent=state.pluginRoot
 renderJob(state.activeJob,state.plugins)
 const active=Boolean(state.activeJob)
 const cards=state.plugins.map(p=>{
  const statusText=p.installed?(p.source==='system'?'Ready (System PATH)':p.source==='app'?'Ready (App folder)':'Ready (Plugin)'):'Not installed'
  const pill=el('span',{className:'pill '+(p.installed?'ready':''),textContent:statusText})
  const head=el('div',{className:'plugin-top'},
   el('div',{},el('span',{className:'plugin-cat',textContent:p.category}),el('h2',{textContent:p.name})),
   pill
  )
  const meta=el('div',{className:'plugin-meta'},
   el('span',{},'Size: ',el('strong',{textContent:p.sizeLabel})),
   el('span',{},'Idle RAM: ',el('strong',{textContent:p.idleRam})),
   el('span',{},'Version: ',el('strong',{textContent:p.detectedVersion||p.version}))
  )
  const steps=el('ol',{className:'plugin-steps'},...p.instructions.map(s=>el('li',{textContent:s})))
  const details=el('details',{},
   el('summary',{textContent:'Manual / offline instructions'}),
   el('p',{className:'plugin-note'},'Place the official binary or package in: ',el('code',{textContent:p.manualPath})),
   p.manualUrl?el('p',{className:'plugin-note'},el('a',{href:p.manualUrl,target:'_blank',rel:'noreferrer',textContent:'Official download documentation'})):null
  )
  const result=p.lastResult?el('p',{className:'plugin-note '+(p.lastResult.ok?'ok':'bad'),textContent:p.lastResult.message}):null
  const reason=!p.installed&&!p.autoInstall&&p.autoReason?el('p',{className:'plugin-note',textContent:p.autoReason}):null
  const actions=el('div',{className:'plugin-actions'})
  if(!p.installed){
   const installBtn=el('button',{type:'button',className:'primary',disabled:busy||active||!p.autoInstall,textContent:p.autoInstall?`1-Click Install (${p.sizeLabel})`:'Manual install required'})
   installBtn.onclick=()=>act('install',{id:p.id,confirm:true})
   actions.append(installBtn)
  }else{
   const verifyBtn=el('button',{type:'button',disabled:busy||active,textContent:'Verify'})
   verifyBtn.onclick=()=>act('verify',{id:p.id})
   actions.append(verifyBtn)
   if(p.uninstallable){
    const removeBtn=el('button',{type:'button',disabled:busy||active,textContent:'Uninstall'})
    removeBtn.onclick=()=>{if(confirm(`Remove ${p.name} from PocketNode-data?`))act('uninstall',{id:p.id})}
    actions.append(removeBtn)
   }
  }
  return el('article',{className:'plugin-card'},head,el('p',{textContent:p.summary}),meta,steps,reason,result,details,actions)
 })
 $('plugin-list').replaceChildren(...cards)
 schedule(state.activeJob)
}

function schedule(active){
 clearTimeout(timer)
 if(active&&!isHidden())timer=setTimeout(refresh,500)
}

async function refresh(){
 try{
  const res=await fetch('./plugins/state')
  const data=await res.json()
  if(!res.ok)throw Error(data.error||'Could not load plugins')
  $('message').textContent=''
  render(data)
 }catch(e){$('message').textContent=e.message}
}

async function act(action,payload){
 if(busy)return
 busy=true
 if(currentState)render(currentState)
 try{
  const res=await fetch('./plugins/'+action,{
   method:'POST',
   headers:{'X-Pocket-Node':'plugins'},
   body:JSON.stringify(payload)
  })
  const data=await res.json()
  if(!res.ok)throw Error(data.error||'Plugin action failed')
  $('message').textContent=''
  render(data)
 }catch(e){$('message').textContent=e.message}
 finally{busy=false;if(currentState)render(currentState)}
}

$('refresh').onclick=refresh
$('job-cancel').onclick=()=>act('cancel',{})
refresh()
