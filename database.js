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
 const res=await fetch('./database/'+action,action==='list'?{}:{method:'POST',headers:{'X-Pocket-Node':'database'},body:JSON.stringify({name:$('db').value,table:$('table').value,...extra})})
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
 if(['pn_google_users','pn_identities'].includes(table)){
  $('records').hidden=true
  $('sql').value='SELECT '+(table==='pn_identities'?'provider, ':'')+'name, email, last_login, sub, site FROM '+table+' ORDER BY last_login DESC LIMIT 100'
  const result=await api('query',{sql:$('sql').value})
  render('results',result.columns,result.rows)
  return
 }
 $('records').hidden=!table
 $('sql').value=table?'SELECT * FROM "'+table+'" ORDER BY id DESC LIMIT 25':'SELECT 1'
 if(table)await recordsPage()
}
async function tables(current){
 $('records').hidden=true;$('results').replaceChildren()
 $('workspace').hidden=!$('db').value
 if($('workspace').hidden)return
 const result=await api('tables')
 options('table',result.tables,current)
 $('builder').open=!result.tables.length
 $('tableName').value='';$('columns').replaceChildren();column()
 await changeTable()
}
async function databases(current){
 options('db',(await api('list')).names,current)
 await tables()
}
function editor(row){
 editing=row?.id
 $('title').textContent=row?'Edit record '+row.id:'New record'
 $('inputs').replaceChildren()
 for(const f of fields){
  const label=document.createElement('label'),input=document.createElement('input')
  label.textContent=f.name+' · '+f.type
  if(f.type!=='TEXT'){input.type='number';input.step=f.type==='REAL'?'any':'1';input.required=true}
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
 await api(editing?'update':'insert',{id:editing,values})
 if(!editing)offset=0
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
act(databases)()
