import {defaults,renderMail} from './mail.js'
const $=id=>document.getElementById(id)
const labels={google:'Google',facebook:'Facebook',apple:'Apple',github:'GitHub',microsoft:'Microsoft',discord:'Discord',gitlab:'GitLab',linkedin:'LinkedIn',slack:'Slack',oidc:'OpenID Connect',resend:'Resend',postmark:'Postmark',sendgrid:'SendGrid',brevo:'Brevo',twilio:'Twilio',vonage:'Vonage'}
const groups={identity:Object.keys(labels).slice(0,10),email:['resend','postmark','sendgrid','brevo'],sms:['twilio','vonage']}
const keys={brand:'Brand name',subject:'Email subject',heading:'Heading',message:'Message',footer:'Footer',accent:'Accent colour',background:'Background colour',sms:'SMS message'}
let sites=[],tab='identity',provider='google',busy=false
const site=()=>sites.find(x=>x.id===$('site').value)
const slot=()=>tab==='identity'?provider:tab
for(const [key,title] of Object.entries(keys)){
 const label=document.createElement('label'),input=document.createElement('input')
 input.type=['accent','background'].includes(key)?'color':'text'
 input.id='t-'+key;input.required=true;input.maxLength=600
 label.textContent=title;label.append(input);$('fields').append(label)
}
const values=()=>Object.fromEntries(Object.keys(keys).map(k=>[k,$('t-'+k).value]))
function preview(){
 const m=renderMail(values(),'482913')
 $('subjectLine').textContent=m.subject;$('preview').srcdoc=m.html;$('smsText').textContent=m.sms
}
function fill(t){$('palette').value='';for(const k of Object.keys(keys))$('t-'+k).value=t[k];preview()}
$('fields').oninput=()=>{$('palette').value='';preview()}
$('palette').onchange=()=>{
 const colours={charcoal:['#18202b','#f1f3f5'],forest:['#145346','#e6f1ea'],indigo:['#403293','#eeedfc'],copper:['#8c3e1a','#f8f0e8']}
 const pair=colours[$('palette').value]
 if(pair){$('t-accent').value=pair[0];$('t-background').value=pair[1];preview()}
}
$('export').onclick=()=>{
 const url=URL.createObjectURL(new Blob([renderMail(values(),'{{code}}').html],{type:'text/html;charset=utf-8'}))
 const a=document.createElement('a');a.href=url;a.download='verification-email.html';a.click()
 setTimeout(()=>URL.revokeObjectURL(url),2000)
}
$('reset').onclick=()=>fill(defaults)
$('size').onclick=()=>{$('size').textContent=$('preview').classList.toggle('mobile')?'Desktop':'Mobile'}
function show(){
 const s=site(),c=s?.config
 $('empty').hidden=Boolean(s);$('panel').hidden=!s||!s.supported
 $('siteNotice').hidden=!s||!s.reason
 $('siteMode').textContent=s?.mode==='lan-https'?'LAN HTTPS':'LAN HTTP · Sign-in unavailable'
 $('siteReason').textContent=s?.reason||''
 $('siteFingerprint').textContent=s?.fingerprint?'Certificate SHA-256: '+s.fingerprint+' — expires '+new Date(s.certExpires).toLocaleString():''
 if(!s||!s.supported)return
 const isLan=s.mode==='lan-https'
 for(const b of document.querySelectorAll('nav button'))b.hidden=isLan&&b.dataset.tab==='identity'
 if(isLan&&tab==='identity'){tab='email';provider=groups.email[0]}

 $('database').value=c?.database||'';$('required').checked=c?.required??true
 $('enabled').hidden=!c
 if(c){
  $('stats').textContent=(c.users??'Unavailable')+' identities · '+c.sessions+' active sessions'
  $('login').href=s.local+'/_pn/login'
 }
 fill(c?.template||defaults);choose()
}
function choose(){
 const s=site(),c=s.config,k=slot()
 $('secret').value='';$('persist').checked=false
 for(const button of document.querySelectorAll('nav button'))button.dataset.on=button.dataset.tab===tab
 $('settings').hidden=tab==='template';$('designer').hidden=tab!=='template'
 if(tab==='template')return
 $('choices').replaceChildren()
 const active=p=>p==='google'?!!c?.client:c?.providers?.[tab==='identity'?p:tab]?.provider===p
 for(const p of groups[tab]){
  const b=document.createElement('button'),status=document.createElement('small')
  b.dataset.on=p===provider;b.textContent=labels[p]
  if(active(p))status.textContent=p==='google'||c.ready.includes(tab==='identity'?p:tab)?'Enabled':c.vaultSlots?.includes(tab==='identity'?p:tab)?'Vault locked':'Key needed'
  b.append(status);b.onclick=()=>{provider=p;choose()};$('choices').append(b)
 }
 const g=k==='google',email=k==='email',sms=k==='sms',apple=k==='apple'
 const row=active(provider)?c?.providers?.[k]:null
 $('provider').textContent=labels[provider];$('remove').hidden=!active(provider)
 $('account').value=g?c?.client||'':row?.id||''
 $('from').value=row?.from||'';$('issuer').value=row?.issuer||''
 $('idLabel').hidden=email;$('issuerLabel').hidden=k!=='oidc'
 $('secretLabel').hidden=$('security').hidden=$('persistLabel').hidden=g;$('senderLabel').hidden=!email&&!sms
 $('idLabel').firstChild.textContent=g?'Web Client ID':apple?'Services ID':sms?provider==='twilio'?'Account SID':'API key':k==='facebook'?'App ID':'Client ID'
 $('senderLabel').firstChild.textContent=email?'Verified sender email':'Registered sender or number'
 $('secretLabel').firstChild.textContent=apple?'Apple client secret (signed JWT)':email?'API key or server token':sms?provider==='twilio'?'Auth token':'API secret':'Client secret'
 $('help').textContent=g?'Register these JavaScript origins in Google Auth Platform.':email||sms?'One active provider per channel. Verify your sender with the provider. Each code expires after five minutes.':apple?'Apple needs a registered HTTPS domain and a signed client secret. Register the return URL.':k==='oidc'?'Use a trusted OpenID Connect issuer with discovery, authorization code flow, PKCE and RS256. Register these callbacks.':'Register these exact callback URLs in your OAuth app. Some providers require HTTPS.'
 $('urls').textContent=email||sms?'':g?['http://localhost',s.local,s.domain].filter(Boolean).join('\n'):[!apple&&s.local,s.domain].filter(Boolean).map(x=>x+'/_pn/callback/'+k).join('\n')||'Connect a custom domain first.'
}
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>{tab=b.dataset.tab;provider=groups[tab]?.[0];choose()}
async function update(action='state',remove=false){
 if(busy)return
 const id=$('site').value
 if(action!=='state'&&!site()?.supported){$('message').textContent='Choose a supported hosting mode.';return}
 if(action==='save'&&!$('database').value){$('message').textContent='Select a users database first.';return}
 if(action==='save'&&!$('required').checked&&!confirm('Allow public access to all static files?'))return
 busy=true;$('panel').inert=true;$('site').disabled=true;$('message').textContent=''
 try{
  const data={id,slot:slot(),database:$('database').value,required:$('required').checked,confirm:action==='disable',remove}
  if(tab==='template')data.template=values()
  else if(provider==='google')data.client=$('account').value.trim()
  else Object.assign(data,{provider,account:$('account').value.trim(),from:$('from').value.trim(),issuer:$('issuer').value.trim(),secret:$('secret').value.trim(),persist:$('persist').checked})
  const res=await fetch('./auth/'+action,action==='state'?{}:{method:'POST',headers:{'X-Pocket-Node':'auth'},body:JSON.stringify(data)})
  const result=await res.json()
  if(!res.ok)throw Error(result.error)
  sites=result.sites
  let names=[],databaseAvailable=true
  try{
   const db=await fetch('./database/list'),value=await db.json()
   if(!db.ok||!Array.isArray(value.names))throw Error('Database list unavailable')
   names=value.names
  }catch{databaseAvailable=false}
  $('database').replaceChildren(new Option('Select database',''),...names.map(n=>new Option(n,n)))
  $('site').replaceChildren(...sites.map(s=>new Option((s.mode==='lan-http'?'LAN HTTP · ':s.mode==='lan-https'?'LAN HTTPS · ':'Local · ')+s.root+' · '+s.local,s.id)))
  if(!sites.length)$('site').add(new Option('No websites running',''))
  if(sites.some(s=>s.id===id))$('site').value=id
  show()
  if(wizardStep)wizardRender()
  if(!databaseAvailable)$('message').textContent='Websites loaded, but the database list is unavailable. Check Databases and refresh.'
  else if(action!=='state')$('message').textContent={save:'Settings saved.',disable:'Authentication disabled. Files are public.',revoke:'Sessions revoked.'}[action]
 }catch(e){$('message').textContent=e.message}
 finally{busy=false;$('panel').inert=false;$('site').disabled=false}
}
$('site').onchange=show;$('refresh').onclick=()=>update()
$('settings').onsubmit=$('designer').onsubmit=e=>{e.preventDefault();update('save')}
$('remove').onclick=()=>{if(confirm('Remove this provider?'))update('save',true)}
$('revoke').onclick=()=>{if(confirm('Sign everyone out?'))update('revoke')}
$('disable').onclick=()=>{if(confirm('Disable authentication and make this website public?'))update('disable')}

// The wizard intentionally supports the simplest first methods; advanced OAuth providers
// remain available in the regular settings. Protection is enabled only after an actual session.
let wizardStep=0,wizardSite='',wizardDb='',wizardBusy=false
function wizardMessage(value){$('wizError').textContent=value||''}
function wizardClose(){wizardStep=0;wizardSite='';$('wizard').hidden=true;$('advancedAuth').hidden=false;$('openWizard').disabled=false;$('wizSecret').value='';wizardMessage('')}
function wizardRender(step=wizardStep){
 wizardStep=step
 const s=site()
 if(!s||s.id!==wizardSite||!s.supported){wizardClose();return}
 $('wizard').hidden=false;$('advancedAuth').hidden=true
 $('openWizard').disabled=true
 $('wizTitle').textContent=['','1. Users database','2. Sign-in method','3. Test and protect'][step]
 for(let i=1;i<=3;i++)$('wiz'+i).hidden=i!==step
 if(step===1){
  const previous=wizardDb||s.config?.database||''
  $('wizDatabase').replaceChildren(...Array.from($('database').options,o=>new Option(o.text,o.value)))
  $('wizDatabase').value=previous
 }
 if(step===2)$('wizDbLabel').textContent='Database: '+wizardDb
 if(step===3){
  const c=s.config
  $('wizTestText').textContent=c?.required?'Login is already required. Test a sign-in to verify your configuration.':'Your site is still public while you test. Complete sign-in before enabling the login requirement.'
  $('wizTestLink').href=s.local+'/_pn/login'
  const count=c?.sessions||0
  $('wizTestStatus').textContent=count?'A successful sign-in session was detected.':'No successful sign-in detected yet. Sign in using the test page, then click Check sign-in.'
  $('wizProtect').disabled=!count||Boolean(c?.required)
  $('wizProtect').textContent=c?.required?'Login already required':'Require login'
 }
}
function wizardProvider(){
 const [kind,key]=$('wizProvider').value.split(':')
 const g=kind==='identity',email=kind==='email'
 $('wizAccountLabel').hidden=email
 $('wizAccountLabel').firstElementChild.textContent=g?'Google Web Client ID':key==='twilio'?'Account SID':'API key'
 $('wizSenderLabel').hidden=g
 $('wizSenderLabel').firstElementChild.textContent=email?'Verified sender email':'Registered sender or number'
 $('wizSecretLabel').hidden=$('wizPersistLabel').hidden=g;$('wizPersist').checked=false
 $('wizSecretLabel').firstElementChild.textContent=key==='twilio'?'Auth token':'API key / secret'
 $('wizAccount').value=g?site().config?.client||'':''
 $('wizSender').value='';$('wizSecret').value=''
 $('wizProviderHelp').textContent=g?'Register these JavaScript origins with your Google Web Client: http://localhost and '+site().local+(site().domain?' and '+site().domain:'')+'.':email?'Verify a sender address with '+labels[key]+' and use its API credential.':'Set up '+labels[key]+' and a registered sender. Use your account ID/API key and secret.'
}
function wizardOpen(){
 const s=site();if(!s?.supported)return
 wizardSite=s.id;wizardDb=s.config?.database||''
 const choices=[...(s.mode==='local'?[['identity:google','Google sign-in']]:[]),...groups.email.map(k=>['email:'+k,'Email OTP · '+labels[k]]),...groups.sms.map(k=>['sms:'+k,'SMS OTP · '+labels[k]])]
 $('wizProvider').replaceChildren(...choices.map(([v,t])=>new Option(t,v)))
 wizardProvider();wizardMessage('');wizardRender(1)
}
async function wizardRequest(path,data){
 const r=await fetch('./'+path,{method:'POST',headers:{'x-pocket-node':path.split('/')[0],'Content-Type':'application/json'},body:JSON.stringify(data)})
 const j=await r.json();if(!r.ok)throw Error(j.error||'Request failed');return j
}
async function wizardTask(fn){
 if(wizardBusy||busy)return
 wizardBusy=true;$('wizard').inert=true;wizardMessage('')
 const expected=wizardSite
 try{await fn();if(wizardSite!==expected)return}
 catch(e){wizardMessage(e.message)}
 finally{wizardBusy=false;$('wizard').inert=false}
}
$('openWizard').onclick=wizardOpen
$('closeWizard').onclick=wizardClose
$('wizProvider').onchange=wizardProvider
$('wizCreate').onclick=()=>wizardTask(async()=>{
 const name=$('wizName').value.trim()
 if(!name)throw Error('Enter a database name first.')
 await wizardRequest('database/create',{name})
 wizardDb=name
 await update()
 if(wizardStep)wizardRender(1)
 wizardMessage('Database created. Continue to provider setup.')
})
$('wizNext1').onclick=()=>{
 wizardDb=$('wizDatabase').value
 if(!wizardDb){wizardMessage('Select or create a database.');return}
 wizardMessage('');wizardRender(2)
}
$('wizBack2').onclick=()=>wizardRender(1)
$('wizBack3').onclick=()=>wizardRender(2)
$('wizForm').onsubmit=e=>{e.preventDefault();wizardTask(async()=>{
 const s=site();if(!s||s.id!==wizardSite)throw Error('Website changed. Reopen the wizard.')
 const [kind,key]=$('wizProvider').value.split(':')
 const data={id:s.id,database:wizardDb,required:s.config?.required===true,slot:kind==='identity'?key:kind}
 if(key==='google')data.client=$('wizAccount').value.trim()
 else Object.assign(data,{provider:key,account:$('wizAccount').value.trim(),from:$('wizSender').value.trim(),secret:$('wizSecret').value.trim(),persist:$('wizPersist').checked})
 await wizardRequest('auth/save',data)
 $('wizSecret').value=''
 await update()
 if(wizardStep)wizardRender(3)
})}
$('wizCheck').onclick=()=>wizardTask(async()=>{await update();if(wizardStep)wizardRender(3)})
$('wizProtect').onclick=()=>wizardTask(async()=>{
 if(!confirm('Require a successful login to access all static files?'))return
 await wizardRequest('auth/protect',{id:wizardSite})
 await update()
 if(wizardStep){wizardRender(3);wizardMessage('Login is now required for this website.')}
})
$('site').addEventListener('change',()=>{if(wizardStep)wizardClose()})

update()
