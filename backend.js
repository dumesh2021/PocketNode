import {isHidden} from './visibility.js'
const $=id=>document.getElementById(id)
let busy=false,example='',polling=false,revision=0
function display(state){
 example=state.example
 $('status').textContent=state.phase
 $('summary').textContent=state.app?[state.app.name,state.mode,state.app.root,state.port?'Port '+state.port:''].filter(Boolean).join(' · '):'No application selected'
 $('url').textContent=state.url||''
 if(state.url)$('url').href=state.url
 else $('url').removeAttribute('href')
 $('start').disabled=$('install').disabled=state.active
 $('stop').disabled=!state.active
 $('restart').disabled=!state.app||state.mode==='install'
 const logs=$('logs'),text=state.logs.join('\n')
 if(text!==logs.textContent){
  const bottom=logs.scrollHeight-logs.scrollTop-logs.clientHeight<20
  logs.textContent=text
  if(bottom)logs.scrollTop=logs.scrollHeight
 }
}
async function request(action){
 if(busy)return
 const poll=action==='state'
 if(poll&&polling)return
 if(poll)polling=true
 else {busy=true;revision++}
 const version=revision
 if(action!=='state')$('message').textContent=''
 try{
  const data={database:$('database').value,root:$('root').value.trim().replace(/^"|"$/g,''),entry:$('entry').value.trim(),port:Number($('port').value),
   env:$('env').value,worker:$('worker').checked,auto:$('auto').checked,trusted:$('trust').checked}
  if(action==='install'&&!confirm('Install dependencies in '+data.root+'?'))return
  const response=await fetch('./backend/'+action,action==='state'?{}:{method:'POST',headers:{'X-Pocket-Node':'backend'},body:JSON.stringify(action==='inspect'?{root:data.root}:data)})
  const result=await response.json()
  if(version!==revision)return
  if(!response.ok)throw Error(result.error)
  if(action==='inspect'){
   $('info').textContent=result.name+' · '+result.dependencies+' dependencies'
   $('entry').value=result.entry
  }else{
   display(result)
   if(action==='start')$('env').value=''
  }
 }catch(e){$('message').textContent=e.message}
 finally{if(poll)polling=false;else busy=false}
}
fetch('./database/list').then(r=>r.json()).then(d=>{for(const name of d.names)$('database').add(new Option(name,name))}).catch(()=>{$('message').textContent='Database list unavailable'})
function reset(){
 $('database').value=''
 $('trust').checked=false
 $('entry').value=$('info').textContent=$('env').value=''
}
$('root').oninput=reset
$('example').onclick=()=>{reset();$('root').value=example;$('worker').checked=true;request('inspect')}
for(const action of ['inspect','start','stop','restart','install'])$(action).onclick=()=>request(action)
request('state')
setInterval(()=>{if(!isHidden())request('state')},1500)
