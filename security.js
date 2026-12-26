const $=id=>document.getElementById(id)
let state,busy=false
async function request(path,data){
 const r=await fetch('./'+path,data===undefined?{}:{method:'POST',headers:{'X-Pocket-Node':'security'},body:JSON.stringify(data)})
 const v=await r.json();if(!r.ok)throw Error(v.error||'Request failed');return v
}
function handle(fn){
 return async e=>{
  e?.preventDefault();if(busy)return
  busy=true;$('message').textContent='';document.querySelector('main').inert=true
  try{await fn()}catch(e){$('message').textContent=e.message}
  finally{busy=false;document.querySelector('main').inert=false}
 }
}
function render(s,names){
 state=s;const v=s.vault
 $('vault-metric').textContent=v.unlocked?'Unlocked':v.exists?'Locked':'Not set up'
 $('vault-info').textContent=v.unlocked?'Ready to save provider credentials. Existing encrypted credentials are available to matching sites.':v.exists?'Enter your passphrase to unlock saved credentials.':'Create a vault before choosing to remember a provider credential.'
 $('vault-form').hidden=v.unlocked;$('lock-vault').hidden=!v.unlocked
 $('confirm-label').hidden=$('confirm-pass').hidden=v.exists
 $('confirm-pass').required=!v.exists;$('unlock').textContent=v.exists?'Unlock vault':'Create vault'
 $('blocked').textContent=s.blocked
 $('audit-state').textContent=s.degraded?'Logging unavailable':'Local log'
 $('audit').replaceChildren();$('audit-empty').hidden=Boolean(s.events.length)
 for(const event of s.events){
  const row=$('audit').insertRow()
  for(const value of [new Date(event.at).toLocaleString(),event.event,event.outcome])row.insertCell().textContent=value
 }
 $('db-list').replaceChildren()
 if(!names.length)$('db-list').textContent='No databases yet.'
 for(const name of names){
  const locked=s.locks.includes(name.toLowerCase()),row=document.createElement('div');row.className='db-row'
  const info=document.createElement('div'),title=document.createElement('b'),detail=document.createElement('p')
  title.textContent=name;detail.textContent=locked?'Dashboard read-only':'Dashboard writes allowed';info.append(title,detail)
  const button=document.createElement('button');button.textContent=locked?'Allow writes':'Protect from writes'
  button.onclick=handle(async()=>{if(!confirm((locked?'Allow dashboard writes to ':'Protect from dashboard writes: ')+name+'?'))return;await request('security/write-lock',{name,enabled:!locked,confirm:true});await refresh()})
  row.append(info,button);$('db-list').append(row)
 }
}
async function refresh(){
 const [s,db]=await Promise.all([request('security/state'),request('database/list')])
 render(s,db.names)
}
async function firewall(){
 const f=await request('security/firewall');$('firewall-info').textContent=f.message;$('profiles').replaceChildren()
 for(const p of f.profiles){
  const row=document.createElement('div');row.className='profile'
  const name=document.createElement('div'),title=document.createElement('b'),detail=document.createElement('p'),status=document.createElement('span')
  title.textContent=p.name;detail.textContent='Default inbound policy: '+p.inbound;status.textContent=p.enabled===null?'Not configured':p.enabled?'Enabled':'Disabled';name.append(title,detail);row.append(name,status);$('profiles').append(row)
 }
 $('firewall-open').hidden=!(f.supported&&window.chrome?.webview)
}
$('firewall-open').onclick=()=>window.chrome?.webview?.postMessage('open-firewall-settings')
$('refresh').onclick=handle(async()=>{await refresh();await firewall()})
$('vault-form').onsubmit=handle(async()=>{
 const passphrase=$('passphrase').value
 if(!state.vault.exists&&passphrase!==$('confirm-pass').value)throw Error('Passphrases do not match.')
 try{await request('security/vault-'+(state.vault.exists?'unlock':'create'),{passphrase})}
 finally{$('passphrase').value='';$('confirm-pass').value=''}
 await refresh()
})
$('lock-vault').onclick=handle(async()=>{if(!confirm('Lock the vault and revoke sessions at sites using saved credentials?'))return;await request('security/vault-lock',{});await refresh()})
handle(async()=>{await refresh();await firewall()})()
