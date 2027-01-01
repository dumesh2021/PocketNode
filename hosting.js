import {isHidden} from './visibility.js'
const $=id=>document.getElementById(id)
let revision=0,busy=false,polling=false,building=false,project=null,checkedInput='',seenBuild=null,managedBackend=null,availableNetworks=[]
const root=()=>$('root').value.trim().replace(/^"|"$/g,'')
function mode(){
 const lan=$('mode').value==='lan'
 $('lan').hidden=!lan
 $('lanHint').hidden=!lan||Boolean($('network').value)
 $('lanHint').textContent=availableNetworks.length?'Select a Wi-Fi / LAN network adapter above to enable Start site.':'No private Wi-Fi / LAN IPv4 adapter found. Connect to Wi-Fi or Ethernet and click Refresh.'
 $('remember').disabled=lan;if(lan)$('remember').checked=false
 $('tlsOptions').hidden=!lan||!$('tls').checked
 $('tlsHint').hidden=$('tlsSource').value!=='temporary'
 $('importFields').hidden=$('tlsSource').value!=='import'
 $('start').disabled=busy||building||(lan&&!$('network').value)||(project&&checkedInput===root()&&!$('output').value)
 $('inspect').disabled=busy||building
 $('browseFolder').disabled=busy||building
 $('build').disabled=busy||building||!$('trusted').checked||!project?.buildable
 $('cancelBuild').disabled=busy||!building
}
$('mode').onchange=mode
$('network').onchange=mode
$('tls').onchange=mode
$('tlsSource').onchange=mode
$('trusted').onchange=mode
$('output').onchange=mode
$('root').oninput=()=>{project=null;checkedInput='';$('inspection').hidden=true;$('trusted').checked=false;mode()}
function draw(canvas,grid){
 const c=canvas.getContext('2d')
 canvas.width=canvas.height=(grid.length+8)*8
 c.fillStyle='white';c.fillRect(0,0,canvas.width,canvas.height)
 c.fillStyle='black'
 grid.forEach((row,y)=>row.forEach((on,x)=>{if(on)c.fillRect((x+4)*8,(y+4)*8,8,8)}))
}
function element(tag,text,cls){
 const node=document.createElement(tag)
 if(text!==undefined)node.textContent=text
 if(cls)node.className=cls
 return node
}
function button(text,action){
 const b=element('button',text);b.type='button';b.onclick=action;return b
}
function presentProject(result,input,suggest=true){
 project=result;checkedInput=input
 $('inspection').hidden=false
 $('framework').textContent=result.framework
 $('readiness').textContent=result.outputs.length?'Build detected':'Build needed'
 $('readiness').className='pill '+(result.outputs.length?'ready':'warn')
 $('output').replaceChildren()
 if(!result.recommendation)$('output').add(new Option(result.outputs.length?'Select an output folder':'No valid output found',''))
 result.outputs.forEach(path=>$('output').add(new Option(path,path)))
 if(result.recommendation)$('output').value=result.recommendation
 $('warnings').replaceChildren(...result.warnings.map(w=>element('li',w)))
 $('buildControls').hidden=!result.buildable
 $('trusted').checked=false
 if(suggest)$('spa').checked=Boolean(result.spaSuggested)
 mode()
}
function render(site,opened){
 const card=element('article')
 const top=element('div',undefined,'bar compact')
 const link=element('a',site.url,'site-address')
 link.href=site.url;link.target='_blank';link.rel='noopener noreferrer'
 top.append(link)
 const actions=element('div',undefined,'site-actions')
 actions.append(
  button(site.lan?'Switch to Local':'Switch to LAN',()=>switchMode(site)),
  button('Restart',()=>update('restart',{port:site.port})),
  button('Stop',()=>update('stop',{port:site.port}))
 )
 top.append(actions);card.append(top)
 card.append(element('p',site.root),element('small',site.framework+' · '+(site.lan?(site.secure?'LAN HTTPS':'LAN HTTP'):'This computer')+' · '+(site.spa?'SPA routing enabled':'Static routing')))
 const stats=element('div',undefined,'site-stats')
 stats.append(element('span',site.requests+' successful requests'),element('span',site.errors+' HTTP errors',site.errors?'bad':undefined))
 card.append(stats)
 if(!site.lan){
  const settings=element('div',undefined,'inset')
  settings.append(element('h2','Local server settings'),element('p',site.remember?'Startup recovery enabled · same port':'Startup recovery off','hint'))
  settings.append(button(site.remember?'Disable startup recovery':'Enable startup recovery',()=>update('remember',{port:site.port,enabled:!site.remember})))
  const title=element('h2','API reverse proxy')
  settings.append(title,element('p','Forward same-origin /api requests to the currently managed local Node backend. Not available for LAN or public sites. Backend cookies are not forwarded.','hint'))
  if(site.proxy){
   settings.append(element('p',site.proxy.name+' · Port '+site.proxy.port+' · '+(site.proxy.connected?'Attached':'Backend stopped or changed')))
   settings.append(button('Detach API proxy',()=>update('proxy-disable',{port:site.port})))
  }else if(managedBackend){
   settings.append(button('Attach '+managedBackend.name,()=>{if(confirm('Allow this local website to send /api requests to '+managedBackend.name+'? Only attach a trusted project.'))update('proxy-enable',{port:site.port,backendId:managedBackend.id,confirm:true})}))
  }else settings.append(element('p','Start a Node backend in Backend, then attach it here.','hint'))
  card.append(settings)
 }

 if(site.requestedPort&&site.requestedPort!==site.port)card.append(element('p','Requested port '+site.requestedPort+' unavailable; using '+site.port+' instead.','hint'))
 if(site.lan){
  const info=element('div',undefined,'site-info')
  const box=element('div')
  box.append(element('p',site.available?'Scan with a phone on the same Wi-Fi.':'Network unavailable. Stop the site and choose another adapter.'))
  if(site.secure){box.append(element('p',(site.tlsSource==='import'?'Imported PEM certificate (trust depends on client CA store)':'Temporary certificate')+' · SHA-256 fingerprint:'),element('code',site.fingerprint),element('p','Expires '+new Date(site.certExpires).toLocaleString()+'. Do not enter credentials if the certificate cannot be verified.'))}
  if(site.secure){
   const days=Math.ceil((site.certExpires-Date.now())/86400000)
   if(days<=14)box.append(element('p',days<=0?'Certificate expired. Replace it.':'Certificate expires in '+days+' day(s).','bad'))
   if(site.tlsSource==='import')box.append(button('Reload renewed PEM files',()=>update('reload-tls',{port:site.port})))
  }
  box.append(element('small','Recent visitors · Last 10 minutes'))
  for(const [ip,time] of site.recent)box.append(element('div',ip+' · '+new Date(time).toLocaleTimeString(),'row'))
  if(!site.recent.length)box.append(element('p','No requests yet'))
  if(site.available&&site.qr){
   const canvas=element('canvas')
   canvas.setAttribute('aria-label','QR code for '+site.url)
   draw(canvas,site.qr);info.append(canvas)
  }
  info.append(box);card.append(info)
 }
 const details=element('details')
 details.dataset.port=site.port;details.open=opened.has(String(site.port))
 details.append(element('summary','Request logs · Last '+site.logs.length+' requests'))
 const logs=site.logs.slice().reverse().map(row=>new Date(row.at).toLocaleTimeString()+'  '+row.status+'  '+row.method+'  '+row.path)
 details.append(element('pre',logs.join('\n')||'No requests yet.','terminal'))
 card.append(details)
 $('sites').append(card)
}
async function api(action,data){
 const response=await fetch('./hosting/'+action,data?{method:'POST',headers:{'x-pocket-node':'hosting','Content-Type':'application/json'},body:JSON.stringify(data)}:{})
 const result=await response.json()
 if(!response.ok)throw Error(result.error||'Request failed')
 return result
}
function renderState(result){
 building=result.building
 managedBackend=result.backend
 availableNetworks=result.networks||[]
 const previous=$('network').value
 const networks=availableNetworks.map(n=>[n.name+' · '+n.ip,n.ip])
 if(networks.length!==1)networks.unshift([networks.length?'Select a network':'No private IPv4 adapter found',''])
 // Avoid resetting the adapter selector on every poll.
 if(JSON.stringify([...$('network').options].map(o=>[o.text,o.value]))!==JSON.stringify(networks)){
  $('network').replaceChildren(...networks.map(n=>new Option(...n)))
  if(previous&&networks.some(n=>n[1]===previous))$('network').value=previous
 }
 $('example').onclick=()=>{$('root').value=result.example;$('port').value='';$('root').oninput();inspect()}
 const opened=new Set([...$('sites').querySelectorAll('details[open]')].map(d=>d.dataset.port))
 $('restoreStatus').replaceChildren()
 for(const failure of result.runtimeFailures||[])$('restoreStatus').append(element('p','Port '+failure.port+': '+failure.message))
 if(result.restoring)$('restoreStatus').append(element('p','Restoring saved local websites…'))
 for(const failure of result.restoreFailures||[]){
  const row=element('article');row.append(element('p',(failure.root||'Startup recovery')+(failure.port?' · Port '+failure.port:'')+': '+failure.message))
  if(failure.root)row.append(button('Forget startup setting',()=>update('forget-startup',{root:failure.root})))
  $('restoreStatus').append(row)
 }
 $('sites').replaceChildren()
 if(!result.sites.length)$('sites').append(element('div','No sites running','empty'))
 result.sites.forEach(site=>render(site,opened))
 const build=result.build
 $('buildStatus').hidden=build.phase==='Idle'
 $('buildRoot').textContent=build.root||''
 $('buildPhase').textContent=build.phase
 $('buildPhase').className='pill '+(build.phase==='Ready'?'ready':build.phase==='Failed'?'warn':'')
 $('cancelBuild').hidden=!building
 if($('buildLogs').textContent!==build.logs.join('')){$('buildLogs').textContent=build.logs.join('');$('buildLogs').scrollTop=$('buildLogs').scrollHeight}
 const signature=JSON.stringify([build.root,build.phase,build.code,build.logs.length])
 if(signature!==seenBuild&&['Ready','No static output'].includes(build.phase)&&build.project&&project?.root===build.root&&root()===checkedInput)presentProject(build.project,checkedInput,false)
 seenBuild=signature
 mode()
}
async function inspect(){
 if(busy||!root())return
 const input=root()
 revision++;busy=true;mode();$('message').textContent=''
 try{const result=await api('inspect',{root:input});if(root()===input)presentProject(result,input)}
 catch(e){$('message').textContent=e.message}
 finally{busy=false;mode()}
}
async function update(action='state',data,quiet=false){
 if(busy||polling&&quiet)return
 if(quiet){const ticket=revision;polling=true;try{const state=await api('state');if(!busy&&ticket===revision)renderState(state)}catch{}finally{polling=false}return}
 revision++;busy=true;mode()
 if(!quiet)$('message').textContent=''
 try{
  const result=await api(action,data)
  renderState(result)
  if(action==='start'){
   $('root').value='';$('port').value='';$('spa').checked=false;$('remember').checked=false;$('trusted').checked=false
   $('inspection').hidden=true;project=null;checkedInput=''
   $('message').textContent=data?.mode==='lan'?'Website started on LAN! Open the URL or scan the QR code below.':'Website started! Open its address below.'
   $('sites').scrollIntoView?.({behavior:'smooth',block:'nearest'})
  }
  if(action==='restart')$('message').textContent='Website restarted on the same address.'
  if(action==='stop')$('message').textContent='Website stopped.'
  if(action==='reload-tls')$('message').textContent='Certificate reloaded. Verify the new fingerprint on clients.'
  if(action==='proxy-enable')$('message').textContent='Local API proxy attached.'
 }catch(e){$('message').textContent=e.message}
 finally{busy=false;mode()}
}
$('newSite').onsubmit=async e=>{
 e.preventDefault()
 if(!project||checkedInput!==root())await inspect()
 if(!project||checkedInput!==root()||!$('output').value){
  if(!$('message').textContent)$('message').textContent=project?.warnings?.[0]||'Select a valid website folder with index.html before starting.'
  return
 }
 update('start',{root:root(),output:$('output').value,port:Number($('port').value),mode:$('mode').value,ip:$('network').value,tls:$('tls').checked,tlsSource:$('tlsSource').value,hostname:$('tlsHostname').value.trim(),certPath:$('certPath').value.trim(),keyPath:$('keyPath').value.trim(),autoPort:$('autoPort').checked,spa:$('spa').checked,remember:$('remember').checked})
}
async function switchMode(site){
 if(busy)return
 const toLan=!site.lan
 const ip=toLan?($('network').value||availableNetworks[0]?.ip):''
 if(toLan&&!ip){$('message').textContent='Connect to a private Wi-Fi or LAN network before switching to LAN mode.';return}
 revision++;busy=true;mode();$('message').textContent=''
 try{
  await api('stop',{port:site.port})
  const result=await api('start',{root:site.projectRoot,output:site.root,port:0,mode:toLan?'lan':'local',ip,spa:site.spa,autoPort:true})
  renderState(result)
  $('message').textContent=toLan?'Switched to LAN! Open the URL or scan the QR code below.':'Switched to This computer only.'
 }catch(e){
  $('message').textContent=e.message
  try{renderState(await api('state'))}catch{}
 }finally{busy=false;mode()}
}
if(window.chrome?.webview){
 $('browseFolder').hidden=false
 $('browseFolder').onclick=()=>window.chrome.webview.postMessage('choose-hosting-folder')
 window.chrome.webview.addEventListener('message',e=>{
  if(typeof e.data==='string'&&e.data.startsWith('hosting-folder:')){
   $('root').value=e.data.slice('hosting-folder:'.length)
   $('root').oninput();inspect()
  }
 })
}
$('inspect').onclick=inspect
$('build').onclick=()=>{if(project&&checkedInput===root()&&$('trusted').checked)update('build',{root:root(),trusted:true})}
$('cancelBuild').onclick=()=>update('cancel-build',{})
$('refresh').onclick=()=>update()
update()
setInterval(()=>{if(!isHidden())update('state',undefined,true)},3000)
