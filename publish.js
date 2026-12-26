import {isHidden} from './visibility.js'
const $=id=>document.getElementById(id)
let current=null,busy=false,installed=false,pluginTimer=null,pluginBusy=false
function configure(){
 const custom=$('mode').value==='custom'
 $('custom').hidden=!custom
 $('quick').hidden=custom
 $('domain').required=$('uuid').required=custom
 $('start').disabled=busy||!installed||!$('site').value
 const id=$('uuid').value.trim()
 $('dns').textContent='In Cloudflare DNS, add a proxied CNAME for '+($('domain').value.trim()||'your hostname')+' pointing to '+(id||'<UUID>')+'.cfargotunnel.com. Pocket Node does not change DNS.'
}
for(const field of ['mode','domain','uuid','site'])$(field).oninput=()=>{$('consent').checked=false;configure()}
function display(state){
 installed=state.installed
 $('status').textContent=installed?'cloudflared detected':'cloudflared was not found. Install the plugin in 1 click below or place it manually.'
 $('install').open=!installed
 if(installed){clearTimeout(pluginTimer);$('plugin-box').hidden=true}else checkPlugin()
 const a=state.active
 $('setup').hidden=Boolean(a)
 $('running').hidden=!a
 if(state.notice)$('message').textContent=state.notice
 if(!a){
  current=null
  $('site').replaceChildren(...state.sites.map(s=>new Option(s.root+' · '+s.port,s.id)))
  if(!state.sites.length)$('site').add(new Option('No local sites running',''))
  $('consent').checked=false
  $('site').onchange=()=>{$('consent').checked=false;configure()}
  $('site').selectedIndex=0
  $('site').dataset.sites=JSON.stringify(state.sites)
  return
 }
 $('folder').textContent=a.root
 if(current?.proof!==a.proof||current.host!==a.host){
  $('result').textContent=a.host?'Address assigned. Verify HTTPS to check the route.':'Waiting for a temporary address…'
  $('link').removeAttribute('href')
  $('link').textContent=''
  if(a.host)$('link').href=$('link').textContent='https://'+a.host+'/'
  $('verify').disabled=$('copy').disabled=!a.host
 }
 current=a
}
async function request(action='state',data){
 if(busy)return
 busy=true;configure()
 try{
  const res=await fetch('./publish/'+action,data?{method:'POST',headers:{'X-Pocket-Node':'publish'},body:JSON.stringify(data)}:{})
  const state=await res.json()
  if(!res.ok)throw Error(state.error)
  $('message').textContent=''
  display(state)
 }catch(e){$('message').textContent=e.message}
 finally{busy=false;configure()}
}
async function checkPlugin(){
 try{
  const res=await fetch('./plugins/state')
  if(!res.ok)return
  const data=await res.json()
  const cf=data.plugins?.find(p=>p.id==='cloudflared')
  const job=data.activeJob?.id==='cloudflared'?data.activeJob:null
  if(cf?.installed){$('plugin-box').hidden=true;if(!installed)request();return}
  $('plugin-box').hidden=false
  $('install-plugin').hidden=Boolean(job)
  $('install-plugin').disabled=pluginBusy||Boolean(data.activeJob)||!cf?.autoInstall
  $('cancel-plugin').hidden=!job
  if(job){
   const mb=n=>(n/2**20).toFixed(1)+' MiB'
   $('plugin-status').textContent=job.totalBytes>0?`${job.phase}: ${mb(job.receivedBytes)} / ${mb(job.totalBytes)}`:`${job.phase}: ${job.message}`
   clearTimeout(pluginTimer)
   if(!isHidden())pluginTimer=setTimeout(checkPlugin,500)
  }else if(cf?.lastResult&&!cf.lastResult.ok){
   $('plugin-status').textContent=cf.lastResult.message
  }else if(cf&&!cf.autoInstall){
   $('install-plugin').hidden=true
   $('plugin-status').textContent=cf.autoReason||'Manual installation required on this platform.'
  }else{$('plugin-status').textContent='Downloads official Windows x64 binary (SHA-256 verified) into PocketNode-data/plugins/.'}
 }catch{}
}
async function pluginAction(action,payload){
 if(pluginBusy)return
 pluginBusy=true
 try{
  const res=await fetch('./plugins/'+action,{method:'POST',headers:{'X-Pocket-Node':'plugins'},body:JSON.stringify(payload)})
  const data=await res.json()
  if(!res.ok)throw Error(data.error||'Plugin action failed')
  checkPlugin()
 }catch(e){$('plugin-status').textContent=e.message}
 finally{pluginBusy=false}
}
$('form').onsubmit=e=>{
 e.preventDefault()
 const site=JSON.parse($('site').dataset.sites).find(s=>s.id===$('site').value)
 if(site&&confirm('Publish '+site.root+' on the internet?'))request('start',{port:site.port,id:site.id,kind:$('mode').value,domain:$('domain').value.trim(),uuid:$('uuid').value.trim(),confirm:$('consent').checked})
}
$('refresh').onclick=()=>request()
$('stop').onclick=()=>request('stop',{})
$('install-plugin').onclick=()=>pluginAction('install',{id:'cloudflared',confirm:true})
$('cancel-plugin').onclick=()=>pluginAction('cancel',{})
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('link').href);$('copy').textContent='Copied';setTimeout(()=>$('copy').textContent='Copy URL',1500)}catch{$('message').textContent='Select the address to copy it manually.'}}
$('verify').onclick=async()=>{
 const proof=current.proof
 $('result').textContent='Checking the HTTPS endpoint…'
 try{
  const res=await fetch($('link').href+'__pocket_node_verify',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(9000)})
  if(!res.ok||await res.text()!==proof)throw Error()
  if(current?.proof===proof)$('result').textContent='HTTPS verified at '+new Date().toLocaleTimeString()
 }catch{if(current?.proof===proof)$('result').textContent='Could not verify this site. Check the tunnel, DNS and certificate, then retry.'}
}
request()
setInterval(()=>{if(current&&!isHidden())request()},2500)
