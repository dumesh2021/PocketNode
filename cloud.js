import {isHidden} from './visibility.js'
const $=id=>document.getElementById(id)
const admin=document.body.dataset.mode==='admin'
let path='',timer,items=[],mode='all',layout='grid',gallery=[],currentImage=0,requestId=0
let photoItems=[],photoIndex=null,photoLimit=120,photoRequest=0,photoBusy=false,canWrite=false,driveLoaded=false
let collection={favorites:[],albums:[]},selected=new Set()
let driveOffset=0,drivePartial=false,listController,devicePolling=false,uploadRequest,uploadCancelled=false
const pageSize=120
const note=t=>$('message').textContent=t
function run(fn){return async()=>{note('');try{await fn()}catch(e){note(e.message)}}}
async function api(route,data,signal){
 const options=data===undefined?{signal}:{method:'POST',body:data instanceof File?data:JSON.stringify(data),signal}
 const r=await fetch(route,options)
 const result=await r.json()
 if(Array.isArray(result)&&r.headers.get('X-Pocket-Node-Partial')==='true')result.partial=true
 if(!r.ok){
  if(r.status===401&&!admin)login()
  throw Error(result.error||'Request failed')
 }
 return result
}
function login(){
 $('browser').hidden=true
 if($('preview').open)$('preview').close()
 listController?.abort();requestId++;photoRequest++;photoBusy=false;photoIndex=null;photoItems=[];items=[];path='';driveLoaded=false;collection={favorites:[],albums:[]};selected.clear()
 $('rows').replaceChildren();$('photo-rows').replaceChildren()
 $('connection').textContent='Sign in required'
 $('setup').innerHTML='<article><h2>Sign in</h2><p>Enter the password shown on your computer.</p><form><input type="password" required autocomplete="off" aria-label="Sharing password" id="password"><button class="primary">Sign in</button></form></article>'
 document.querySelector('form').onsubmit=e=>{e.preventDefault();run(async()=>{await api('login',{password:$('password').value});await init()})()}
}
function showDevices(state){
 if(!state.share)return init()
 $('devices').textContent=state.devices.map(x=>x.ip+' · last active '+new Date(x.last).toLocaleTimeString()).join(' / ')||'No signed-in devices'
}
async function init(){
 clearInterval(timer)
 $('back').hidden=!admin
 const state=await api('state')
 const setup=$('setup')
 $('browser').hidden=true
 if(admin){
  setup.innerHTML='<details id="settings"><summary>Folder & Wi-Fi sharing settings</summary><article><h2>Shared folder</h2><p>Choose a dedicated folder. All its subfolders will be included. Drive roots are excluded.</p><input id="folder" placeholder="E:\\Shared" aria-label="Folder path"><button id="browse" hidden>Browse</button><button id="select">Use folder</button></article></details>'
  $('settings').open=!state.root
  $('root-label').textContent=state.root||'Choose a folder'
  $('connection').textContent=state.share?'Wi-Fi sharing active':'Local storage'
  if(window.chrome?.webview){
   $('browse').hidden=false
   $('browse').onclick=()=>window.chrome.webview.postMessage('choose-cloud-folder')
  }
  $('folder').value=state.root
  if(state.notice)note(state.notice)
  $('select').onclick=run(async()=>{await api('select',{path:$('folder').value.trim()});path='';items=[];driveLoaded=false;photoRequest++;photoIndex=null;photoItems=[];photoBusy=false;collection={favorites:[],albums:[]};selected.clear();await init()})
  if(!state.root)return
  const box=document.createElement('article')
  $('settings').append(box)
  const s=state.share
  if(!s){
   box.innerHTML='<h2>Wi-Fi sharing</h2><p>Use a trusted private network. Album names and favourites are visible to signed-in devices. Sharing stops after eight hours or when the terminal closes.</p><select id="network" aria-label="Network"></select><label><input type="checkbox" id="write"> Allow uploads and new folders</label><button id="start" class="primary">Start sharing</button>'
   for(const i of state.interfaces)$('network').add(new Option(i.name+' · '+i.ip,i.ip))
   if(!state.interfaces.length){$('start').disabled=true;box.append('No private IPv4 network detected')}
   $('start').onclick=run(async()=>{await api('start',{ip:$('network').value,write:$('write').checked});await init();$('settings').open=true})
  }else{
   $('folder').disabled=$('select').disabled=$('browse').disabled=true
   box.innerHTML='<div class="bar"><h2>Sharing over Wi-Fi</h2><button id="stop">Stop sharing</button></div><p>Scan on the same Wi-Fi. Verify the certificate fingerprint before entering the password. If you cannot verify it, do not continue.</p><div class="share-detail"><canvas id="qr"></canvas><div><p id="url"></p>Password &nbsp; <code id="secret"></code><p id="rights"></p></div></div><details><summary>SHA-256 certificate fingerprint</summary><p id="hash"></p></details><h2>Signed-in sessions</h2><p id="devices"></p>'
   $('stop').onclick=run(async()=>{await api('stop',{});await init()})
   $('url').textContent=s.url;$('secret').textContent=s.password;$('hash').textContent=s.fingerprint
   $('rights').textContent=s.write?'Downloads, uploads and new folders':'Read only'
   const canvas=$('qr'),c=canvas.getContext('2d')
   canvas.width=canvas.height=(s.qr.length+8)*8
   c.fillStyle='white';c.fillRect(0,0,canvas.width,canvas.height);c.fillStyle='black'
   s.qr.forEach((row,y)=>row.forEach((on,x)=>{if(on)c.fillRect((x+4)*8,(y+4)*8,8,8)}))
   showDevices(state);timer=setInterval(async()=>{
    if(devicePolling||isHidden())return
    devicePolling=true
    try{await showDevices(await api('state'))}catch{note('Connection interrupted. Retrying sharing status…')}finally{devicePolling=false}
   },5000)
  }
 }else{
  $('connection').textContent='Connected via Wi-Fi'
  $('root-label').textContent='Shared folder'
  setup.innerHTML='<button id="logout">Sign out</button>'
  $('logout').onclick=run(async()=>{await api('logout',{});path='';login()})
 }
 canWrite=admin||state.write
 $('tools').hidden=!canWrite
 $('browser').hidden=false
 await setMode(mode,true)
}
const enc=encodeURIComponent
const fullName=item=>item.path??(path?path+'/'+item.name:item.name)
const route=(kind,item)=>kind+'?path='+enc(fullName(item))
const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(2)+' GB'
const date=n=>new Date(n).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})
function element(tag,cls,value){const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=value;return e}
function linkDownload(a,item){a.href=route('download',item);a.download=item.name;a.title='Download '+item.name;a.setAttribute('aria-label',a.title)}
function empty(container,title,description){const box=element('div','empty');box.append(element('strong','',title),element('span','',description));container.append(box)}
function breadcrumbs(){
 const nav=$('location');nav.replaceChildren()
 const parts=path?path.split('/'):[]
 const names=['My Drive',...parts]
 names.forEach((name,i)=>{
  if(i)nav.append(element('span','','/'))
  const b=element('button','',name);b.onclick=run(()=>list(parts.slice(0,i).join('/')));nav.append(b)
  if(i===names.length-1)b.setAttribute('aria-current','page')
 })
}
async function list(next){
 const id=++requestId
 listController?.abort();listController=new AbortController()
 try{
  const rows=await api('list?path='+enc(next),undefined,listController.signal)
  if(id!==requestId)return
  path=next;drivePartial=Boolean(rows.partial);driveOffset=0;items=rows.map(x=>({...x,path:next?next+'/'+x.name:x.name}));driveLoaded=true;breadcrumbs();renderDrive()
 }catch(e){if(e.name!=='AbortError')throw e}
}
function openPreview(item){
 gallery=(mode==='photos'?visiblePhotos():visibleDrive()).filter(x=>x.preview)
 currentImage=gallery.findIndex(x=>x.path===item.path)
 if(currentImage<0)return
 showPreview()
 if(!$('preview').open)$('preview').showModal()
}
function showPreview(){
 const item=gallery[currentImage];if(!item)return
 $('preview-name').textContent=item.name
 $('preview-meta').textContent=size(item.size)+' · '+date(item.modified)+' · '+(item.path.split('/').slice(0,-1).join('/')||'My Drive')
 linkDownload($('preview-download'),item)
 $('preview-error').hidden=true
 const video=$('full-video'),img=$('full-image')
 video.pause();video.removeAttribute('src');video.load()
 img.removeAttribute('src');img.hidden=Boolean(item.video);video.hidden=!item.video
 if(item.video){video.src=route('video',item);video.load()}else{img.alt=item.name;img.src=route('preview',item)}
 $('preview-favorite').hidden=!admin
 $('preview-favorite').textContent=collection.favorites.includes(item.path)?'★ Favourited':'☆ Favourite'
 $('previous').disabled=currentImage===0;$('next').disabled=currentImage===gallery.length-1
 $('preview-counter').textContent=(currentImage+1)+' / '+gallery.length
}
function visibleDrive(){
 const q=$('search').value.trim().toLowerCase(),sort=$('sort').value
 return items.filter(x=>x.name.toLowerCase().includes(q)).sort((a,b)=>Number(b.dir)-Number(a.dir)||(sort==='new'?b.modified-a.modified:sort==='size'?b.size-a.size:a.name.localeCompare(b.name)))
}
function makeCover(item){
 const cover=element(item.dir||item.preview?'button':'a','cover'+(item.dir?' folder':''))
 if(item.dir){cover.onclick=run(()=>list(fullName(item)));cover.setAttribute('aria-label','Open folder '+item.name)}
 else if(item.preview){cover.onclick=()=>openPreview(item);cover.setAttribute('aria-label','Preview '+item.name)}
 else linkDownload(cover,item)
 const icon=element('span','file-icon',item.dir?'Folder':(item.name.includes('.')?item.name.split('.').pop().toUpperCase().slice(0,5):'FILE'))
 if(item.dir)icon.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>'
 if(item.video){icon.textContent='▶ VIDEO';cover.append(icon)}else if(item.preview){
  const img=element('img');img.loading='lazy';img.decoding='async';img.alt=item.name;img.src=route('preview',item)
  img.onerror=()=>{img.remove();cover.append(icon)};cover.append(img)
 }else cover.append(icon)
 return cover
}
function driveCard(item){
 const row=element('article','file-card'+(item.dir?' folder-card':''))
 const cover=makeCover(item)
 const info=element('div','file-info'),label=element('div'),name=element(item.dir||item.preview?'button':'a','filename',item.name)
 name.title=item.name
 if(item.dir)name.onclick=run(()=>list(fullName(item)));else if(item.preview)name.onclick=()=>openPreview(item);else linkDownload(name,item)
 label.append(name,element('small','meta',item.dir?'Folder':size(item.size)+' · '+date(item.modified)))
 info.append(label)
 if(!item.dir){const download=element('a','download','↓');linkDownload(download,item);info.append(download)}
 row.append(cover,info);return row
}
function renderDrive(){
 const rows=visibleDrive(),container=$('rows')
 driveOffset=Math.min(driveOffset,Math.max(0,Math.floor((rows.length-1)/pageSize)*pageSize))
 const page=rows.slice(driveOffset,driveOffset+pageSize),folders=rows.filter(x=>x.dir).length
 $('summary').textContent=folders+' folders · '+(rows.length-folders)+' files'+(drivePartial?' · Partial listing (20,000 entries examined)':'')
 $('drive-pagination').hidden=rows.length<=pageSize
 $('drive-page').textContent=rows.length?(driveOffset+1)+'–'+(driveOffset+page.length)+' of '+rows.length:''
 $('drive-prev').disabled=!driveOffset;$('drive-next').disabled=driveOffset+pageSize>=rows.length
 container.replaceChildren()
 if(!rows.length){empty(container,'No items found',$('search').value?'Try another search.':'This folder is empty.');return}
 for(const [title,group] of [['Folders',page.filter(x=>x.dir)],['Files',page.filter(x=>!x.dir)]]){
  if(!group.length)continue
  const section=element('section','drive-group'),grid=element('div',layout==='grid'?(title==='Folders'?'folder-grid':'grid'):'list')
  section.append(element('h2','section-heading',title),grid)
  for(const item of group)grid.append(driveCard(item))
  container.append(section)
 }
}
function monthKey(n){const d=new Date(n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')}
function monthLabel(key){const [y,m]=key.split('-').map(Number);return new Date(y,m-1,1).toLocaleDateString(undefined,{month:'long',year:'numeric'})}
function dayKey(n){const d=new Date(n);return monthKey(n)+'-'+String(d.getDate()).padStart(2,'0')}
function dayLabel(n){return new Date(n).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'})}
function visiblePhotos(){
 const q=$('photo-search').value.trim().toLowerCase(),month=$('photo-month').value,sort=$('photo-sort').value
 const filter=$('collection-filter').value
 const allowed=filter==='favorites'?new Set(collection.favorites):filter?new Set(collection.albums.find(a=>a.id===filter)?.paths||[]):null
 return photoItems.filter(x=>(!allowed||allowed.has(x.path))&&(!month||monthKey(x.modified)===month)&&x.path.toLowerCase().includes(q)).sort((a,b)=>(sort==='old'?a.modified-b.modified:b.modified-a.modified)||a.path.localeCompare(b.path))
}
function updateMonths(){
 const select=$('photo-month'),old=select.value
 select.replaceChildren(new Option('All months',''))
 for(const month of [...new Set(photoItems.map(x=>monthKey(x.modified)))].sort().reverse())select.add(new Option(monthLabel(month),month))
 if([...select.options].some(x=>x.value===old))select.value=old
}
function updateCollections(){
 const filter=$('collection-filter'),old=filter.value
 filter.replaceChildren(new Option('All media',''),new Option('Favourites','favorites'))
 const target=$('album-target');target.replaceChildren(new Option('Choose album',''))
 for(const a of collection.albums){filter.add(new Option(a.name,a.id));target.add(new Option(a.name,a.id))}
 if([...filter.options].some(x=>x.value===old))filter.value=old
 $('new-album').hidden=!admin
 $('delete-album').hidden=!admin||!collection.albums.some(a=>a.id===filter.value)
 $('album-target').hidden=$('add-album').hidden=$('favorite-selected').hidden=!admin
}
function updateSelection(){
 const count=selected.size
 $('selection-bar').hidden=!count
 $('selection-count').textContent=count+' selected'
 const url='bundle?'+[...selected].map(p=>'path='+enc(p)).join('&')
 $('bundle').href=url
 $('bundle').onclick=e=>{const total=photoItems.filter(x=>selected.has(x.path)).reduce((n,x)=>n+x.size,0);if(total>512*1024*1024||url.length>11500){e.preventDefault();note('Choose fewer files: ZIP limit is 512 MiB and 25 items.')}}
 $('remove-album').hidden=!admin||!collection.albums.some(a=>a.id===$('collection-filter').value)
}
async function editCollection(data){
 if(!admin)return
 collection=await api('collections',data);selected.clear();updateCollections();renderPhotos()
}
$('collection-filter').onchange=()=>{selected.clear();photoLimit=120;updateCollections();renderPhotos()}
$('new-album').onclick=run(async()=>{const name=prompt('Album name');if(name)await editCollection({action:'create',name})})
$('delete-album').onclick=run(async()=>{const id=$('collection-filter').value;if(confirm('Delete this album? Your original files will remain.'))await editCollection({action:'delete',id})})
$('clear-selection').onclick=()=>{selected.clear();renderPhotos()}
$('favorite-selected').onclick=run(()=>editCollection({action:'favorite',value:true,paths:[...selected]}))
$('add-album').onclick=run(()=>{const id=$('album-target').value;if(!id)throw Error('Choose an album first');return editCollection({action:'add',id,paths:[...selected]})})
$('remove-album').onclick=run(()=>editCollection({action:'remove',id:$('collection-filter').value,paths:[...selected]}))
$('preview-favorite').onclick=run(async()=>{const item=gallery[currentImage];if(!item)return;if(!photoIndex)collection=await api('collections');await editCollection({action:'favorite',value:!collection.favorites.includes(item.path),paths:[item.path]});$('preview-favorite').textContent=collection.favorites.includes(item.path)?'★ Favourited':'☆ Favourite'})
function photoTile(item){
 const tile=element('div','photo-tile'),cover=makeCover(item),download=element('a','photo-download','↓')
 linkDownload(download,item);tile.append(cover,download)
 const pick=element('input','photo-select');pick.type='checkbox';pick.checked=selected.has(item.path);pick.setAttribute('aria-label','Select '+item.name)
 pick.onchange=()=>{if(pick.checked){if(selected.size>=25){pick.checked=false;return note('Select at most 25 items')}selected.add(item.path)}else selected.delete(item.path);tile.classList.toggle('chosen',pick.checked);updateSelection()}
 tile.classList.toggle('chosen',pick.checked);tile.append(pick)
 if(collection.favorites.includes(item.path))tile.append(element('span','favorite-mark','★'))
 const caption=element('span','photo-caption',item.name);caption.title=item.path;tile.append(caption)
 return tile
}
function renderPhotos(){
 const container=$('photo-rows');container.replaceChildren();$('photo-more').hidden=true;updateSelection()
 if(!photoIndex){empty(container,photoBusy?'Scanning your library…':'Photo library','Photos are read directly from your folders.');return}
 const rows=visiblePhotos(),shown=rows.slice(0,photoLimit)
 $('photo-summary').textContent=rows.length+' items · Photos and videos'
 $('photo-limit').hidden=!photoIndex.partial&&!photoIndex.skipped
 $('photo-limit').textContent=photoIndex.partial?'Partial library: scan limit reached. Some photos may not be shown. Use Drive to browse all files.':photoIndex.skipped?'Some unavailable or restricted entries were skipped.':''
 if(!shown.length){empty(container,'No photos found','Try a different month or search, or add images to your shared folder.');return}
 let previous='',group
 for(const item of shown){
  const key=dayKey(item.modified)
  if(key!==previous){
   previous=key
   const section=element('section','photo-day');group=element('div','photo-grid')
   section.append(element('h2','date-heading',dayLabel(item.modified)),group);container.append(section)
  }
  group.append(photoTile(item))
 }
 $('photo-more').hidden=shown.length===rows.length
 $('photo-more').textContent='Show more · '+(rows.length-shown.length)+' remaining'
}
async function loadPhotos(){
 const id=++photoRequest;photoBusy=true;$('photo-refresh').disabled=true
 $('photo-limit').hidden=true
 if(!photoIndex)renderPhotos()
 $('photo-summary').textContent='Scanning photos in your shared folder…'
 try{
  const [data,meta]=await Promise.all([api('photos'),api('collections')])
  if(id!==photoRequest)return
  photoIndex=data;photoItems=data.photos;photoLimit=120;collection=meta;selected.clear();updateCollections();updateMonths()
 }finally{
  if(id===photoRequest){photoBusy=false;$('photo-refresh').disabled=false;renderPhotos()}
 }
}
async function setMode(next,refresh=false){
 mode=next
 $('drive-workspace').hidden=mode!=='all';$('photos-workspace').hidden=mode!=='photos'
 $('all').classList.toggle('active',mode==='all');$('photos').classList.toggle('active',mode==='photos')
 $('all').setAttribute('aria-pressed',String(mode==='all'));$('photos').setAttribute('aria-pressed',String(mode==='photos'))
 if($('browser').hidden)return
 if(mode==='all'){if(!driveLoaded||refresh)await list(path);else renderDrive()}
 else{if((!photoIndex||refresh)&&!photoBusy)await loadPhotos();else renderPhotos()}
}
$('all').onclick=run(()=>setMode('all'));$('photos').onclick=run(()=>setMode('photos'))
function setLayout(next){layout=next;for(const id of ['grid','table']){const b=$(id),active=(id==='grid'?'grid':'list')===next;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active))}renderDrive()}
$('grid').onclick=()=>setLayout('grid');$('table').onclick=()=>setLayout('list')
let searchTimer
 $('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{driveOffset=0;renderDrive()},160)}
 $('sort').onchange=()=>{driveOffset=0;renderDrive()}
 $('drive-prev').onclick=()=>{driveOffset=Math.max(0,driveOffset-pageSize);renderDrive()}
 $('drive-next').onclick=()=>{driveOffset+=pageSize;renderDrive()}
$('refresh').onclick=run(()=>list(path))
$('photo-refresh').onclick=run(loadPhotos)
for(const id of ['photo-search','photo-month','photo-sort'])$(id).addEventListener(id==='photo-search'?'input':'change',()=>{selected.clear();photoLimit=120;renderPhotos()})
$('photo-more').onclick=()=>{photoLimit+=120;renderPhotos()}
$('open-parent').onclick=run(async()=>{const item=gallery[currentImage];if(!item)return;$('preview').close();path=item.path.split('/').slice(0,-1).join('/');driveLoaded=false;$('search').value='';await setMode('all')})
$('close-preview').onclick=()=>$('preview').close()
$('previous').onclick=()=>{if(currentImage>0){currentImage--;showPreview()}}
$('next').onclick=()=>{if(currentImage<gallery.length-1){currentImage++;showPreview()}}
$('full-image').onerror=()=>{if($('full-image').getAttribute('src')){$('full-image').hidden=true;$('preview-error').hidden=false}}
$('full-video').onerror=()=>{if($('full-video').getAttribute('src')){$('full-video').hidden=true;$('preview-error').hidden=false}}
$('preview').addEventListener('close',()=>{$('full-image').removeAttribute('src');$('full-video').pause();$('full-video').removeAttribute('src');$('full-video').load()})
$('preview').addEventListener('keydown',e=>{if(e.key==='ArrowLeft')$('previous').click();if(e.key==='ArrowRight')$('next').click()})
if(admin&&window.chrome?.webview)window.chrome.webview.addEventListener('message',e=>{if(typeof e.data==='string'&&e.data.startsWith('cloud-folder:')&&$('folder'))$('folder').value=e.data.slice(13)})
$('create').onclick=run(async()=>{
 const name=prompt('Folder name')
 if(name){await api('mkdir?path='+enc(path)+'&name='+enc(name),{});await list(path)}
})
$('send').onclick=()=>$('pick').click()
function uploadFile(current,file){
 return new Promise((resolve,reject)=>{
  const xhr=uploadRequest=new XMLHttpRequest();xhr.open('POST','upload?path='+enc(current)+'&name='+enc(file.name))
  xhr.upload.onprogress=e=>{if(e.lengthComputable){const percent=Math.round(100*e.loaded/e.total);$('upload-progress').value=percent;$('upload-percent').textContent=percent+'%'+(percent===100?' · Finishing…':'')}}
  xhr.onload=()=>{
   if(xhr.status>=200&&xhr.status<300)return resolve()
   if(xhr.status===401&&!admin)login()
   let error='Upload failed ('+xhr.status+')';try{error=JSON.parse(xhr.responseText).error||error}catch{}
   reject(Error(error))
  }
  xhr.onerror=()=>reject(Error('Connection interrupted. Retry the file after reconnecting.'))
  xhr.onabort=()=>reject(Error('Upload cancelled. Check the folder before retrying.'))
  xhr.send(file)
 })
}
$('upload-cancel').onclick=()=>{uploadCancelled=true;uploadRequest?.abort()}
$('pick').onchange=run(async()=>{
 const current=path,files=Array.from($('pick').files)
 $('pick').value='';$('send').disabled=true;uploadCancelled=false;$('upload-status').hidden=!files.length
 try{for(const f of files){
  if(uploadCancelled)break
  if(f.size>536870912)throw Error('Maximum file size is 512 MiB')
  $('upload-progress').value=0;$('upload-percent').textContent='0%'
  note('Uploading '+f.name)
  await uploadFile(current,f)
 }note(uploadCancelled?'Upload cancelled':'Upload complete')}finally{
  uploadRequest=null;$('upload-status').hidden=true;$('send').disabled=false;photoIndex=null;photoItems=[];photoRequest++;photoBusy=false
  if(!$('browser').hidden)try{await list(path);if(mode==='photos')await loadPhotos()}catch{}
 }
})
init().catch(e=>{if(admin||e.message!=='Sign in')note(e.message)})
