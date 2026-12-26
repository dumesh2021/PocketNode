const $=id=>document.getElementById(id)
let fields=[],editing=null,offset=0,busy=false
function act(fn){
 return async e=>{
  e?.preventDefault()
  if(busy)return
  busy=true
  $('message').textContent=''
  document.querySelector('main').inert=true
  try{await fn()}catch(err){$('message').textContent=err.message;$('message').scrollIntoView({block:'nearest'})}
  finally{document.querySelector('main').inert=false;busy=false}
 }
}
async function api(action,extra={}){
 const res=await fetch('./database/'+action,['list','backups','drivers'].includes(action)?{}:{method:'POST',headers:{'X-Pocket-Node':'database'},body:JSON.stringify({name:$('db').value,table:$('table').value,...extra})})
 const result=await res.json()
 if(!res.ok)throw Error(result.error)
 return result
}
function options(id,names,current){
 $(id).replaceChildren(...names.map(name=>new Option(name,name)))
 if(!names.length)$(id).add(new Option('None yet',''))
 if(names.includes(current))$(id).value=current
}
function column(){
 const row=document.createElement('div')
 row.innerHTML='<input aria-label="Column name" required placeholder="Column name" maxlength="40"><select aria-label="Type"><option>TEXT</option><option>INTEGER</option><option>REAL</option></select><button type="button">Remove</button>'
 row.querySelector('button').onclick=()=>row.remove()
 $('columns').append(row)
}
function render(target,columns,rows,records=false){
 const table=document.createElement('table')
 const head=table.createTHead().insertRow()
 for(const name of [...columns,...(records?['Actions']:[])]){
  const th=document.createElement('th');th.textContent=name;head.append(th)
 }
 const body=table.createTBody()
 for(const row of rows){
  const tr=body.insertRow()
  for(const key of columns.keys())tr.insertCell().textContent=String((records?row[columns[key]]:row[key])??'NULL')
  if(records){
   const cell=tr.insertCell()
   cell.innerHTML='<button>Edit</button><button>Delete</button>'
   cell.firstChild.onclick=()=>editor(row)
   cell.lastChild.onclick=act(async()=>{
    if(!confirm('Delete record '+row.id+' from '+$('db').value+' / '+$('table').value+'?'))return
    await api('delete',{id:row.id,confirm:true});await recordsPage()
   })
  }
 }
 $(target).replaceChildren(table)
 if(!rows.length)$(target).append('No records')
}
async function recordsPage(){
 $('editor').hidden=true
 const result=await api('rows',{offset})
 if(offset&&!result.rows.length){offset=0;return recordsPage()}
 fields=result.fields
 render('grid',['id',...fields.map(f=>f.name)],result.rows,true)
 $('prev').disabled=!offset;$('next').disabled=!result.more
 $('page').textContent='Page '+(offset/25+1)
}
async function changeTable(){
 offset=0
 $('grid').replaceChildren();$('results').replaceChildren()
 const table=$('table').value
 $('table-export').hidden=!table
 for(const format of ['csv','json'])$('export-'+format).href='./database/export-table?'+new URLSearchParams({name:$('db').value,table,format})
 $('schema-note').textContent=''
 if(['pn_google_users','pn_identities'].includes(table)){
  $('records').hidden=true
  $('sql').value='SELECT '+(table==='pn_identities'?'provider, ':'')+'name, email, last_login, sub, site FROM '+table+' ORDER BY last_login DESC LIMIT 100'
  const result=await api('query',{sql:$('sql').value})
  render('results',result.columns,result.rows)
  return
 }
 $('records').hidden=true
 $('sql').value=table?'SELECT * FROM "'+table+'" LIMIT 25':'SELECT 1'
 if(table){
  const desc=await api('describe')
  if(desc.editable){$('records').hidden=false;await recordsPage()}
  else{$('schema-note').textContent=desc.dashboardLocked?'Dashboard write protection: read-only preview and export.':'Custom schema: read-only preview and export.';const r=await api('query',{sql:$('sql').value});render('results',r.columns,r.rows)}
 }
}
async function tables(current){
 $('records').hidden=true;$('results').replaceChildren()
 $('workspace').hidden=!$('db').value
 $('backup-new').disabled=$('workspace').hidden
 $('export-db').hidden=$('workspace').hidden
 $('export-db').href='./database/export?'+new URLSearchParams({name:$('db').value})
 if($('workspace').hidden)return
 const result=await api('tables')
 $('write-lock-note').hidden=!result.dashboardLocked;$('builder').hidden=result.dashboardLocked
 options('table',result.tables,current)
 $('builder').open=!result.tables.length
 $('tableName').value='';$('columns').replaceChildren();column()
 await changeTable()
}
async function databases(current){
 options('db',(await api('list')).names,current)
 await tables();await backupList()
}
function editor(row){
 editing=row?.id
 $('title').textContent=row?'Edit record '+row.id:'New record'
 $('inputs').replaceChildren()
 for(const f of fields){
  const label=document.createElement('label'),input=document.createElement('input')
  label.textContent=f.name+' · '+f.type
  if(f.type==='INTEGER'){input.type='text';input.inputMode='numeric';input.pattern='(?:[+]|-)?[0-9]+';input.required=true}
 else if(f.type==='REAL'){input.type='number';input.step='any';input.required=true}
  input.value=row?.[f.name]??''
  label.append(input);$('inputs').append(label)
 }
 $('editor').hidden=false;$('inputs').querySelector('input').focus()
}
$('newDb').onsubmit=act(async()=>{
 const name=$('name').value.trim()
 await api('create',{name});$('name').value='';await databases(name)
})
$('db').onchange=act(()=>tables())
$('table').onchange=act(changeTable)
$('add').onclick=column
$('schema').onsubmit=act(async()=>{
 const table=$('tableName').value.trim()
 const columns=Array.from($('columns').children,r=>({name:r.firstChild.value.trim(),type:r.children[1].value}))
 await api('createTable',{table,columns});await tables(table)
})
$('new').onclick=()=>editor()
$('cancel').onclick=()=>$('editor').hidden=true
$('editor').onsubmit=act(async()=>{
 const inputs=$('inputs').querySelectorAll('input')
 const values=Object.fromEntries(fields.map((f,i)=>[f.name,inputs[i].value]))
 await api(editing!=null?'update':'insert',{id:editing,values})
 if(editing==null)offset=0
 await recordsPage()
})
$('refresh').onclick=act(recordsPage)
$('prev').onclick=act(async()=>{offset-=25;await recordsPage()})
$('next').onclick=act(async()=>{offset+=25;await recordsPage()})
$('run').onclick=act(async()=>{
 $('results').replaceChildren()
 const r=await api('query',{sql:$('sql').value})
 render('results',r.columns,r.rows)
 if(r.more)$('results').append('First 100 rows shown')
})
async function backupList(){
 const {backups}=await api('backups')
 $('backup-list').replaceChildren()
 if(!backups.length){$('backup-list').textContent='No backups yet';return}
 for(const b of backups){
  const line=document.createElement('div');line.className='backup-row'
  const label=document.createElement('span');label.textContent=b.name+' · '+new Date(b.at).toLocaleString()+' · '+(b.size/1024).toFixed(1)+' KiB'
  const link=document.createElement('a');link.textContent='Download';link.download='';link.href='./database/download-backup?'+new URLSearchParams({id:b.id})
  const restore=document.createElement('button');restore.textContent='Restore'
  restore.onclick=act(async()=>{const name=prompt('Restore as a NEW database name:',b.name+'_restored');if(!name||!confirm('Create new database '+name+' from backup?'))return;await api('restore',{name,id:b.id,confirm:true});await databases(name)})
  const del=document.createElement('button');del.textContent='Delete backup'
  del.onclick=act(async()=>{if(!confirm('Permanently remove this backup?'))return;await api('remove-backup',{id:b.id,confirm:true});await backupList()})
  line.append(label,link,restore,del);$('backup-list').append(line)
 }
}
$('backup-new').onclick=act(async()=>{await api('backup');await backupList();$('message').textContent='Backup created.'})
$('backup-refresh').onclick=act(backupList)
$('import-form').onsubmit=act(async()=>{
 const file=$('import-file').files[0],name=$('import-name').value.trim()
 if(!file||file.size>64*1024*1024)throw Error('Select a SQLite file up to 64 MiB.')
 const res=await fetch('./database/import?'+new URLSearchParams({name,trusted:$('import-trust').checked}),{method:'POST',headers:{'X-Pocket-Node':'database'},body:file})
 const r=await res.json();if(!res.ok)throw Error(r.error)
 $('import-form').reset();await databases(name);$('message').textContent='Database imported.'
})
let externalTables=[]
function mode(external){
 $('sqlite-panel').hidden=external;$('external-panel').hidden=!external
 $('sqlite-mode').setAttribute('aria-pressed',String(!external));$('external-mode').setAttribute('aria-pressed',String(external))
 if(!external)clearExternal()
}
function clearExternal(){
 $('external-password').value='';$('external-trust').checked=false;externalTables=[];$('external-data').hidden=true;$('external-results').replaceChildren();$('external-table').replaceChildren()
}
$('sqlite-mode').onclick=()=>mode(false)
$('external-mode').onclick=act(async()=>{mode(true);const d=await api('drivers');$('driver-status').textContent='PostgreSQL: '+(d.postgres?'installed':'not installed')+' · MySQL: '+(d.mysql?'installed':'not installed')+(!d.postgres||!d.mysql?' — Install optional drivers in the application folder: npm install --omit=dev --include=optional':'')})
$('external-engine').onchange=()=>{$('external-port').value=$('external-engine').value==='postgres'?5432:3306;clearExternal()}
$('external-clear').onclick=clearExternal
function config(){return {engine:$('external-engine').value,host:$('external-host').value.trim(),port:Number($('external-port').value),database:$('external-db').value,user:$('external-user').value,password:$('external-password').value,tls:$('external-tls').checked,trusted:$('external-trust').checked}}
$('external-form').onsubmit=act(async()=>{
 $('external-data').hidden=true;$('external-results').replaceChildren();externalTables=[]
 const r=await api('external-tables',config());externalTables=r.tables
 $('external-table').replaceChildren(...r.tables.map((t,i)=>new Option(t.schema+'.'+t.name,String(i))))
 $('external-data').hidden=false;$('external-preview').disabled=!r.tables.length
 $('external-note').textContent=r.tables.length+' tables'+(r.more?' (first 200)':'')+'. Each preview opens a fresh read-only connection.'
})
$('external-preview').onclick=act(async()=>{
 const table=externalTables[Number($('external-table').value)];if(!table)return
 const r=await api('external-preview',{...config(),schema:table.schema,table:table.name})
 render('external-results',r.columns,r.rows)
 $('external-note').textContent='Read-only preview · '+r.rows.length+' rows'+(r.more?' (more available)':'')+(r.columnsLimited?' · first 40 columns':'')+' · Values limited to 1,000 characters.'
})
act(databases)()
