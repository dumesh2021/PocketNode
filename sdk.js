async function request(path,data){
 const response=await fetch('/_pn/'+path,data===undefined?{cache:'no-store'}:{
  method:'POST',headers:{'X-Pocket-Node':'login','Content-Type':'application/json'},body:JSON.stringify(data)
 })
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Enable authentication for this site first.')
 const result=await response.json()
 if(!response.ok)throw Error(result.error)
 return result
}
export async function session(){return (await request('session')).user}
export async function logout(){await request('logout',{});window.google?.accounts?.id?.disableAutoSelect()}
let loading
function library(){
 if(window.google?.accounts?.id)return Promise.resolve()
 if(!loading)loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  script.src='https://accounts.google.com/gsi/client'
  script.onload=resolve
  script.onerror=()=>reject(Error('Cannot load Google Sign-In. Check internet access and browser settings.'))
  document.head.append(script)
 })
 return loading
}
export async function mount(node){
 const user=await session()
 node.replaceChildren()
 if(user){
  const label=document.createElement('p'),button=document.createElement('button')
  label.textContent=user.email||user.name||user.provider;button.textContent='Sign out'
  button.onclick=async()=>{try{await logout();location.reload()}catch(e){label.textContent=e.message}}
  node.append(label,button)
  if(node.dataset.page){
   const link=document.createElement('a')
   link.href='/';link.textContent='Open website';node.append(link)
  }
  return
 }
 const methods=await request('methods')
 const notice=document.createElement('p')
 notice.setAttribute('role','alert')
 const googleButton=document.createElement('div')
 node.append(googleButton)
 const labels={facebook:'Facebook',apple:'Apple',github:'GitHub',gitlab:'GitLab',microsoft:'Microsoft',discord:'Discord',linkedin:'LinkedIn',slack:'Slack',oidc:'OpenID Connect'}
 for(const key of methods.names){
  if(labels[key]){
   const button=document.createElement('button')
   button.type='button';button.textContent='Continue with '+labels[key]
   button.onclick=async()=>{
    button.disabled=true
    try{location.assign((await request('authorize',{key})).url)}
    catch(e){notice.textContent=e.message;button.disabled=false}
   }
   node.append(button)
  }else{
   const sms=key==='sms'
   const form=document.createElement('form'),input=document.createElement('input'),button=document.createElement('button')
   input.type=sms?'tel':'email';input.required=true
   input.placeholder=sms?'Phone with country code':'Email address'
   input.setAttribute('aria-label',input.placeholder)
   input.autocomplete=sms?'tel':'email'
   button.textContent=sms?'Send SMS code':'Send email code'
   form.append(input,button);node.append(form)
   form.onsubmit=async e=>{
    e.preventDefault();button.disabled=true
    try{
     await request('send',{key,to:input.value})
     node.replaceChildren(form,notice)
     notice.textContent='Code requested. Enter it within five minutes. Reload to start over.'
     input.value='';input.type='text';input.inputMode='numeric';input.autocomplete='one-time-code';input.placeholder='Six-digit code';input.maxLength=6;input.setAttribute('aria-label',input.placeholder)
     button.textContent='Verify and sign in';input.focus()
     form.onsubmit=async event=>{
      event.preventDefault();button.disabled=true
      try{await request('verify',{code:input.value.trim()});if(node.dataset.page)location.replace('/');else location.reload()}
      catch(err){notice.textContent=err.message;button.disabled=false}
     }
    }catch(err){notice.textContent=err.message}
    finally{button.disabled=false}
   }
  }
 }
 node.append(notice)
 if(!methods.google){
  if(!methods.names.length)notice.textContent='No sign-in method is available. Contact the site owner.'
  return
 }
 try{
 const {client,nonce}=await request('challenge',{})
 await library()
 google.accounts.id.initialize({client_id:client,nonce,ux_mode:'popup',auto_select:false,callback:async result=>{
  try{
   await request('google',{credential:result.credential})
   if(node.dataset.page)location.replace('/')
   else location.reload()
  }catch(e){node.textContent=e.message+' Reload to retry.'}
 }})
 google.accounts.id.renderButton(googleButton,{theme:'outline',size:'large',text:'signin_with'})
 }catch(e){notice.textContent=e.message}
}
const node=document.querySelector('[data-pocket-login]')
if(node)mount(node).catch(e=>node.textContent=e.message)
