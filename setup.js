const $=id=>document.getElementById(id)
let state
const legacy=key=>{try{return localStorage.getItem(key)}catch{return null}}
function step(n){
 for(const [i,id] of ['checks-panel','prefs-panel','finish-panel'].entries())$(id).hidden=i!==n
 for(const [i,el] of [...$('steps').children].entries())el.classList.toggle('active',i===n)
 $('status').textContent=''
}
async function load(){
 $('continue').disabled=true;$('retry').disabled=true
 $('status').textContent='Checking your local environment…'
 try{
  const res=await fetch('./release/state');if(!res.ok)throw Error()
  state=await res.json();$('checks').replaceChildren()
  for(const c of state.checks){
   const row=document.createElement('div');row.className='check-row'
   const label=document.createElement('span');label.textContent=c.name
   const detail=document.createElement('small');detail.textContent=c.detail;label.append(detail)
   const result=document.createElement('b');result.textContent=c.ok?'✓ Ready':'Needs attention'
   row.append(label,result);$('checks').append(row)
  }
  $('name').value=state.preferences?.name||legacy('nodeName')||state.host
  const interval=state.preferences?.interval||Number(legacy('interval'))
  $('interval').value=[2,5,10].includes(interval)?String(interval):'2'
  $('continue').disabled=!state.checks.every(c=>c.ok)
  $('status').textContent=$('continue').disabled?'Resolve the failed checks before continuing.':''
 }catch{$('status').textContent='Could not read setup status. Check again.'}
 finally{$('retry').disabled=false}
}
$('retry').onclick=load
$('continue').onclick=()=>{step(1);$('name').focus()}
$('back').onclick=()=>{step(0);load()}
$('preferences').onsubmit=async e=>{
 e.preventDefault();$('save').disabled=true;$('back').disabled=true
 try{
  const res=await fetch('./release/preferences',{method:'POST',headers:{'Content-Type':'application/json','X-Pocket-Node':'release'},body:JSON.stringify({name:$('name').value,interval:Number($('interval').value)})})
  const result=await res.json();if(!res.ok)throw Error(result.error||'Save failed')
  step(2)
 }catch(e){$('status').textContent=e.message||'Could not save preferences.'}
 finally{$('save').disabled=false;$('back').disabled=false}
}
step(0);load()
