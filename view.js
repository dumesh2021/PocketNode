export const bytes=n=>n==null?'—':n>=2**30?(n/2**30).toFixed(1)+' GiB':n>=2**20?(n/2**20).toFixed(1)+' MiB':(n/1024).toFixed(1)+' KiB'
export const rate=(a,b,ms)=>a==null||b==null||a<b||ms<=0?null:(a-b)*1000/ms
const percent=n=>n==null?'—':Math.round(n)+'%'
const esc=s=>String(s??'Unavailable').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=i=>'<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="none" aria-hidden="true"><path d="'+[
 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 'M1 12h5l4-9 4 18 4-9h5',
 'M3 16l3-12h12l3 12v4H3z M3 14h18 M15 17h3',
 'M3 6h5m4 0h9M3 18h11m4 0h3M8 4h4v4H8zM14 16h4v4h-4z'
][i]+'"/></svg>'
const logo='<svg width="30" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M16 2 29 9 16 16 3 9Z M3 16l13 7 13-7M3 23l13 7 13-7"/></svg>'
function graph(history,key){
 const points=history.map((d,i)=>d[key]==null?'':((!i||history[i-1][key]==null)?'M':'L')+((d.time-history.at(-1).time+60000)/100)+' '+(100-d[key])).join(' ')
 return '<svg class="chart" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true"><path d="'+points+'" stroke="currentColor" fill="none" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>'
}
export function mount(root,read,control=null){
 let name=localStorage.getItem('nodeName')||'', page=name?'Overview':'Setup',history=[],timer,done=false,error=false,interval=Number(localStorage.getItem('interval'))||2
 let pending=false,notice=''
 const pages=['Overview','System monitor','Storage','Settings']
 function render(){
 const d=history.at(-1)
 const brand='<header>'+logo+'Pocket Node</header>'
 if(page==='Setup'||page==='Settings'){
 root.innerHTML='<form>'+brand+'<h1>'+(name?'Settings':'Set up your node')+'</h1><p>'+esc(d?d.host+' · '+d.cores+' logical CPUs · '+bytes(d.total)+' RAM':error?'Hardware unavailable. Retrying…':'Detecting hardware…')+'</p><label>Node name<input required maxlength="40" value="'+esc(name||d?.host||'')+'"></label><label>Refresh interval<select>'+[2,5,10].map(n=>'<option value="'+n+'" '+(interval===n?'selected':'')+'>'+n+' seconds</option>').join('')+'</select></label><p>Manage Wi-Fi sharing in Personal cloud.</p><button>'+(name?'Save settings':'Open dashboard')+'</button>'+(name?'<button type="button" data-page="Overview">Cancel</button>':'')+'</form>'
 root.querySelector('form').onsubmit=e=>{
 e.preventDefault()
 const input=root.querySelector('input')
 if(!input.value.trim()){input.focus();return}
 name=input.value.trim();interval=Number(root.querySelector('select').value)
 localStorage.setItem('nodeName',name);localStorage.setItem('interval',interval)
 page='Overview';render()
 }
 return
 }
 const card=(title,value,detail,key)=>'<article><small>'+title+'</small><strong>'+value+'</strong>'+(key?graph(history,key):'')+'<p>'+detail+'</p></article>'
 const drives=d?.volumes.map(v=>'<article><b>'+esc(v.name)+'</b><p>'+bytes(v.free)+' free of '+bytes(v.total)+'</p><progress max="'+v.total+'" value="'+(v.total-v.free)+'"></progress></article>').join('')||'<p>No accessible volumes</p>'
 const row=(label,value)=>'<section>'+label+'<span>'+esc(value)+'</span></section>'
 const speed=n=>n==null?'—':bytes(n)+'/s'
 let html=''
 if(d){
 if(page!=='Storage'){
 html='<div class="grid">'+card('CPU usage',percent(d.cpu),d.cores+' logical processors','cpu')+card('Memory',percent(d.mem),bytes(d.used)+' of '+bytes(d.total),'mem')+'</div><p>Last 60 seconds · Scale 0–100%</p>'
 if(page==='Overview'&&control&&d.service){
 const {port,seconds}=d.service
 const controls=(port?['restart','stop']:['start']).map(a=>'<button data-action="'+a+'" '+(pending?'disabled':'')+'>'+a+'</button>').join('')
 html='<div class="service"><div><b>Local HTTP server</b><p>'+(port?'<a href="http://127.0.0.1:'+port+'/health" target="_blank" rel="noreferrer">127.0.0.1:'+port+'</a> · '+Math.floor(seconds/60)+'m '+seconds%60+'s':'Stopped')+esc(notice)+'</p></div><div>'+controls+'</div></div>'+html
 }
 if(d.sharing)html='<p><a class=\u0022cloud\u0022 href=\u0022./cloud/\u0022>Wi-Fi sharing is active · Manage access</a></p>'+html; if(page==='System monitor')html+='<h2>Hardware</h2>'+row('Processor',d.processor)+row('System',d.os)+row('Host',d.host)+row('Uptime',Math.floor(d.uptime/3600)+'h '+Math.floor(d.uptime%3600/60)+'m')
 html+='<div class="network"><span>Download &nbsp; '+speed(d.down)+'</span><span>Upload &nbsp; '+speed(d.up)+'</span><span>System uptime &nbsp; '+Math.floor(d.uptime/3600)+'h '+Math.floor(d.uptime%3600/60)+'m</span></div>'
 }
 if(page!=='System monitor')html+='<h2>Local storage</h2>'+drives
 }
 root.innerHTML='<aside>'+brand+pages.map((p,i)=>'<button data-page="'+p+'" class="'+(p===page?'active':'')+'">'+icon(i)+p+'</button>').join('')+(control?'<a class="cloud" href="./cloud/"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 19a5 5 0 0 1-1-10 7 7 0 0 1 14 1 4.5 4.5 0 0 1 0 9Z"/></svg>Personal cloud</a><a class="cloud" href="./hosting.html"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>Web hosting</a><a class="cloud" href="./publish.html"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 16V3m-6 6 6-6 6 6M3 14v6h18v-6"/></svg>Public hosting</a><a class="cloud" href="./backend.html"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M8 6l-6 6 6 6M16 6l6 6-6 6M14 3l-4 18"/></svg>Backend</a><a class="cloud" href="./database.html"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0"/></svg>Databases</a><a class="cloud" href="./auth.html"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v3"/></svg>Authentication</a>':'')+'<footer>'+esc(name)+'</footer></aside><main><small>'+esc(name)+'</small><h1>'+page+'</h1><p>'+(error?'Monitor disconnected · Retrying':d?'Last sample '+new Date(d.time).toLocaleTimeString():'Reading system…')+'</p>'+html+'</main>'
 }
 root.onclick=async e=>{
 const action=e.target.closest('[data-action]')?.dataset.action
 if(action&&control&&!pending){
 pending=true;notice='';render()
 try{history.at(-1).service=await control(action)}catch{notice=' · Command failed'}
 pending=false
 if(page==='Overview')render()
 return
 }
 const p=e.target.closest('[data-page]')?.dataset.page;if(p){page=p;render()}}
 render()
 async function poll(){
 const first=!history.length
 try{
 const d=await read(), prev=history.at(-1)
 if(done)return
 d.time=Date.now();d.mem=d.used/d.total*100
 if(!prev)d.cpu=null
 d.down=rate(d.rx,prev?.rx,d.time-prev?.time);d.up=rate(d.tx,prev?.tx,d.time-prev?.time)
 history=history.filter(x=>d.time-x.time<=60000);history.push(d);error=false
 }catch{error=true}
 if(done)return
 if(pages.slice(0,3).includes(page))render()
 else if(first){
 const p=root.querySelector('p'),d=history.at(-1)
 p.textContent=d?d.host+' · '+d.cores+' logical CPUs · '+bytes(d.total)+' RAM':'Hardware unavailable. Retrying…'
 const input=root.querySelector('input')
 if(d&&!input.value&&document.activeElement!==input)input.value=d.host||''
 }
 timer=setTimeout(poll,interval*1000)
 }
 poll()
 return ()=>{done=true;clearTimeout(timer);root.onclick=null}
}

