const $=id=>document.getElementById(id)
try{
 const res=await fetch('./release/state');if(!res.ok)throw Error()
 const s=await res.json()
 for(const [id,v] of Object.entries({version:s.version,mode:s.mode,platform:s.platform,folder:s.dataFolder,versions:s.versions.join(', ')||'Not detected'}))$(id).textContent=v
 for(const c of s.checks){
  const row=document.createElement('div');row.className='check-row'
  const label=document.createElement('span');label.textContent=c.name
  const detail=document.createElement('small');detail.textContent=c.detail;label.append(detail)
  const value=document.createElement('b');value.textContent=c.ok?'✓ Ready':'Needs attention';row.append(label,value);$('checks').append(row)
 }
 $('status').textContent=''
}catch{$('status').textContent='Release information unavailable. Reload this page to retry.'}
if(window.chrome?.webview){$('apps').hidden=false;$('apps').onclick=()=>window.chrome.webview.postMessage('open-installed-apps')}
