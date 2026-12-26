import {isHidden,onVisibility} from './visibility.js'
const $=id=>document.getElementById(id)
const memory=n=>Number.isFinite(n)?(n/1048576).toFixed(1)+' MiB':'Unavailable'
const percent=n=>Number.isFinite(n)?Math.round(n)+'%':'Unavailable'
const seconds=n=>Number.isFinite(n)?Math.floor(n/3600)+'h '+Math.floor(n%3600/60)+'m':'Unavailable'
let polling=false,timer
function rows(id,data){
 const root=$(id);root.replaceChildren()
 for(const [label,value] of data){
  const row=document.createElement('div');row.className='diagnostic-row'
  const name=document.createElement('b'),text=document.createElement('span')
  name.textContent=label;text.textContent=String(value??'Unavailable');row.append(name,text);root.append(row)
 }
}
function probe(p){return p?.sampledAt?new Date(p.sampledAt).toLocaleTimeString()+(p.pending?' · refreshing':''):p?.pending?'Waiting for OS response':'Unavailable'}
async function refresh(){
 clearTimeout(timer)
 if(polling||isHidden())return
 polling=true;$('refresh').disabled=true
 try{
  const r=await fetch('./diagnostics');if(!r.ok)throw Error('Diagnostics unavailable')
  const {sample:s,hosting:h,backend:b,cloud:c,service}=await r.json()
  $('sample-time').textContent='Last sample '+new Date(s.sampledAt).toLocaleTimeString()
  $('rss').textContent=memory(s.process?.rss);$('heap').textContent=memory(s.process?.heapUsed);$('heap-total').textContent=memory(s.process?.heapTotal)+' heap allocated'
  $('loop').textContent=percent(s.process?.loopUtilization==null?null:s.process.loopUtilization*100)
  rows('system',[['System CPU',percent(s.cpu)],['System memory',memory(s.used)+' / '+memory(s.total)],['Node uptime',seconds(s.process?.uptime)],['Storage probe',probe(s.probes?.storage)],['Network probe',probe(s.probes?.network)],['Local health server',service.port?'Running · port '+service.port:'Stopped']])
  rows('hosting',[['Running websites',h.sites],['LAN websites',h.lan],['Successful responses',h.requests],['Error responses',h.errors],['Listener failures',h.runtimeFailures],['Startup recovery',h.restoring?'Checking…':h.restoreFailures?h.restoreFailures+' issue(s)':'Complete']])
  rows('backend',[['Phase',b.phase],['Port',b.port],['TCP readiness',b.ready?'Reachable':'Not verified'],['Crash recovery attempts',b.attempts]])
  rows('cloud',[['Wi-Fi sharing',c.sharing?'Active':'Stopped'],['Signed-in sessions',c.sessions],['Active reads',c.activeReads+' / '+c.readLimit],['Active uploads',c.activeWrites+' / '+c.writeLimit],['Active scans / lists',c.activeScans+' / '+c.activeLists],['Completed transfer requests',c.completed],['Failed transfer requests',c.failed],['Rejected by transfer limit',c.rejected]])
  $('message').textContent=''
 }catch(e){$('message').textContent='Unable to refresh diagnostics. Retrying…'}
 finally{polling=false;$('refresh').disabled=false;if(!isHidden())timer=setTimeout(refresh,5000)}
}
onVisibility(hidden=>{if(hidden)clearTimeout(timer);else refresh()})
$('refresh').onclick=refresh
refresh()
