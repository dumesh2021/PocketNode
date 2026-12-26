import {languages,sections,labels,guide} from './guide-content.js'
const $=id=>document.getElementById(id)
const phone=document.body.dataset.audience==='phone'
const allowed=phone?['cloud']:sections
const paths={setup:'setup.html',overview:'?page=Overview',monitor:'?page=System%20monitor',storage:'?page=Storage',settings:'?page=Settings',hosting:'hosting.html',publish:'publish.html',cloud:'cloud/',backend:'backend.html',database:'database.html',auth:'auth.html',security:'security.html',diagnostics:'diagnostics.html',release:'release.html'}
const key='pocketNodeGuideLanguage'
let language='en',section=allowed.includes(new URLSearchParams(location.search).get('section'))?new URLSearchParams(location.search).get('section'):phone?'cloud':'overview'
let version=0,saveQueue=Promise.resolve()
const valid=code=>languages.some(([id])=>id===code)
try{const saved=localStorage.getItem(key);if(valid(saved))language=saved}catch{}
function render(){
 const t=labels[language],data=guide(language,section)
 document.documentElement.lang=language
 document.title=t[0]+' · Pocket Node'
 $('language-label').textContent=t[1];$('guide-heading').textContent=t[0];$('guide-nav').setAttribute('aria-label',t[2]);$('guide-language').value=language
 $('guide-nav').replaceChildren(...allowed.map(id=>{
  const b=document.createElement('button');b.type='button';b.textContent=guide(language,id).title;b.setAttribute('aria-current',String(id===section))
  b.onclick=()=>{section=id;const url=new URL(location.href);url.searchParams.set('section',id);history.replaceState(null,'',url);render()};return b
 }))
 $('feature-name').textContent=guide('en',section).title
 $('section-title').textContent=data.title
 $('guide-steps').replaceChildren(...data.steps.map(text=>{const li=document.createElement('li');li.textContent=text;return li}))
 $('important-label').textContent=t[4];$('important-text').textContent=data.important
 $('open-section').textContent=t[3];$('open-section').href=phone?'./':'./'+paths[section]
 $('back-link').textContent='← '+t[5];$('back-link').href=phone?'./':'./'
 $('privacy-link').textContent=t[7];$('terms-link').textContent=t[8]
}
for(const [id,name] of languages)$('guide-language').append(new Option(name,id))
render()
$('guide-language').onchange=()=>{
 const requested=$('guide-language').value;if(!valid(requested))return
 language=requested;const turn=++version
 try{localStorage.setItem(key,language)}catch{}
 render()
 if(!phone){
  saveQueue=saveQueue.then(async()=>{
   try{const r=await fetch('./release/guide-language',{method:'POST',headers:{'Content-Type':'application/json','X-Pocket-Node':'release'},body:JSON.stringify({language:requested})});if(!r.ok)throw Error();if(turn===version)$('guide-status').textContent=''}
   catch{if(turn===version)$('guide-status').textContent='Language changed for this visit. Could not save it on the PC.'}
  })
 }
}
if(!phone){
 const turn=version
 try{const res=await fetch('./release/guide-language');if(res.ok){const d=await res.json();if(turn===version&&valid(d.language)){language=d.language;render()}}}catch{}
}
