import {lstatSync,realpathSync} from 'node:fs'
import {mkdir,readdir,lstat,open,realpath} from 'node:fs/promises'
import {basename,dirname,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {body,check,json,fail,samePath} from './files.mjs'
import {databaseBackups} from './database-backup.mjs'
import {externalDatabases} from './database-external.mjs'

const valid=s=>typeof s==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(s)&&!/^sqlite_/i.test(s)
const types=['TEXT','INTEGER','REAL']
const MAX_INT=9223372036854775807n,MIN_INT=-9223372036854775808n
const wireInteger=v=>typeof v==='bigint'?(v>=BigInt(Number.MIN_SAFE_INTEGER)&&v<=BigInt(Number.MAX_SAFE_INTEGER)?Number(v):String(v)):v
function integer(value,message){
 const s=typeof value==='number'&&Number.isSafeInteger(value)?String(value):typeof value==='string'?value.trim():''
 check(/^[+-]?\d{1,19}$/.test(s),message)
 const n=BigInt(s);check(n>=MIN_INT&&n<=MAX_INT,message)
 return n
}
function quote(s){
 check(valid(s),'Names must begin with a letter and use letters, digits or underscores (40 characters max)')
 return '"'+s+'"'
}
function tables(db){
 return db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(r=>r.name).filter(valid)
}
function select(db,sql){
 check(typeof sql==='string'&&sql.length<=1500,'Enter a short SELECT query')
 sql=sql.trim().replace(/;$/,'').trim()
 check(/^select\s/i.test(sql)&&!/[;\0]|--|\/\*|\b(join|union|intersect|except|recursive|cross|with)\b/i.test(sql)&&
  (sql.match(/\bselect\b/gi)||[]).length===1&&!/\bfrom\b[^]*?,/i.test(sql.split(/\b(?:where|order|group|limit)\b/i)[0]),'Use a single SELECT on one table')
 db.exec('PRAGMA query_only=ON')
 check(typeof db.setAuthorizer==='function','Update Node.js to 24.18 or later to use SQL')
 const {SQLITE_OK,SQLITE_DENY,SQLITE_READ,SQLITE_SELECT,SQLITE_FUNCTION}=process.getBuiltinModule('node:sqlite').constants
 const allowed=new Set(['count','min','max','avg','sum','length','lower','upper','like','round','coalesce'])
 db.setAuthorizer((op,a,b)=>op===SQLITE_SELECT||op===SQLITE_READ&&valid(a)||op===SQLITE_FUNCTION&&allowed.has(b)?SQLITE_OK:SQLITE_DENY)
 const stmt=db.prepare(sql)
 stmt.setReadBigInts(true)
 stmt.setReturnArrays(true)
 const rows=[]
 for(const row of stmt.iterate()){
  rows.push(row.map(x=>typeof x==='bigint'?String(x):x instanceof Uint8Array?'[Binary]':x))
  if(rows.length===101)break
 }
 return {columns:stmt.columns().map(c=>c.name),rows:rows.slice(0,100),more:rows.length>100}
}

function execute(db,action,d){
 db.exec('PRAGMA trusted_schema=OFF')
 if(action==='tables')return {tables:tables(db)}
 if(action==='query')return select(db,d.sql)
 const table=quote(d.table)
 if(action==='createTable'){
  check(!['pn_google_users','pn_identities'].includes(d.table.toLowerCase()),'Reserved for authentication')
  check(Array.isArray(d.columns)&&d.columns.length>0&&d.columns.length<=20,'Add 1 to 20 columns')
  const fields=d.columns.map(({name,type})=>{
   check(types.includes(type)&&!/^id$/i.test(name),'id is automatic. Choose TEXT, INTEGER or REAL.')
   return quote(name)+' '+type+' NOT NULL'
  })
  db.exec('CREATE TABLE '+table+' (id INTEGER PRIMARY KEY AUTOINCREMENT,'+fields.join(',')+') STRICT')
  return {tables:tables(db)}
 }
 check(tables(db).includes(d.table),'Table not found',404)
 const [id,...fields]=db.prepare('PRAGMA table_xinfo('+table+')').all()
 const editable=!['pn_google_users','pn_identities'].includes(d.table.toLowerCase())&&id?.name==='id'&&id.pk===1&&id.type==='INTEGER'&&fields.length&&fields.every(c=>valid(c.name)&&types.includes(c.type)&&c.pk===0&&c.hidden===0&&c.notnull===1)
 if(action==='describe')return {editable:Boolean(editable),columns:[id,...fields].filter(Boolean).map(x=>({name:x.name,type:x.type}))}
 check(!['pn_google_users','pn_identities'].includes(d.table.toLowerCase()),'Authentication records are read-only')
 check(editable,'Use SELECT for custom schemas')
 if(action==='rows'){
  const offset=d.offset??0
  check(Number.isSafeInteger(offset)&&offset>=0)
  const stmt=db.prepare('SELECT * FROM '+table+' ORDER BY id DESC LIMIT 26 OFFSET ?');stmt.setReadBigInts(true)
  const rows=stmt.all(offset).map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,wireInteger(v)])))
  return {fields,rows:rows.slice(0,25),more:rows.length>25}
 }
 check(['insert','update','delete'].includes(action),'Unknown action')
 const recordId=action==='insert'?null:integer(d.id,'Choose a valid record ID')
 if(action==='delete'){
  check(d.confirm===true,'Confirm deletion')
  const stmt=db.prepare('DELETE FROM '+table+' WHERE id=?');stmt.setReadBigInts(true)
  check(stmt.run(recordId).changes===1n,'Record not found',404)
  return {ok:true}
 }
 const values=fields.map(({name,type})=>{
  const v=d.values?.[name]
  check(typeof v==='string','Missing '+name)
  if(type==='TEXT')return v
  if(type==='INTEGER')return integer(v,'Invalid 64-bit integer for '+name)
  check(v.trim()!==''&&Number.isFinite(Number(v)),'Invalid number for '+name)
  return Number(v)
 })
 const names=fields.map(f=>quote(f.name))
 if(action==='insert'){
  const stmt=db.prepare('INSERT INTO '+table+' ('+names.join(',')+') VALUES ('+names.map(()=>'?').join(',')+')')
  stmt.setReadBigInts(true)
  return {id:wireInteger(stmt.run(...values).lastInsertRowid)}
 }
 const stmt=db.prepare('UPDATE '+table+' SET '+names.map(n=>n+'=?').join(',')+' WHERE id=?');stmt.setReadBigInts(true)
 check(stmt.run(...values,recordId).changes===1n,'Record not found',404)
 return {ok:true}
}

function canonicalRoot(raw){
 const trimmed=raw.length>3?raw.replace(/[\\/]$/,''):raw
 if(process.platform!=='win32'||!isAbsolute(trimmed))return trimmed
 const tail=[]
 let cur=trimmed
 while(cur){
  try{
   lstatSync(cur)
   for(let p=cur;;){
    if(lstatSync(p).isSymbolicLink())return trimmed
    const parent=dirname(p)
    if(parent===p)break
    p=parent
   }
   const resolved=join(realpathSync.native(cur),...tail)
   return resolved.length>3?resolved.replace(/[\\/]$/,''):resolved
  }catch(e){
   if(e?.code!=='ENOENT')return trimmed
   const parent=dirname(cur)
   if(parent===cur)return trimmed
   tail.unshift(basename(cur))
   cur=parent
  }
 }
 return trimmed
}
function defaultDataRoot(){
 const env=process.env.POCKET_NODE_DATA
 if(env&&isAbsolute(env))return env.replace(/[\\/]$/,'')
 return fileURLToPath(new URL('../PocketNode-data',import.meta.url)).replace(/[\\/]$/,'')
}
export function databases(root=defaultDataRoot(),openExternal){
 root=canonicalRoot(root)
 let writeLocked=()=>false
 async function directory(){
  await mkdir(root,{recursive:true,mode:0o700})
  check(!(await lstat(root)).isSymbolicLink()&&samePath(await realpath(root),root),'Invalid data folder')
 }
 async function destination(name){
  quote(name)
  check(!/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name),'Reserved database name')
  await directory()
  return join(root,name+'.sqlite')
 }
 async function path(name,create=false){
  const file=await destination(name)
  if(create){const handle=await open(file,'wx',0o600);await handle.close()}
  const info=await lstat(file)
  check(info.isFile()&&info.nlink===1&&!info.isSymbolicLink()&&samePath(await realpath(file),file),'Invalid database')
  return file
 }
 const backups=databaseBackups({root,directory,path,destination})
 const external=externalDatabases(openExternal)
 function tableExport(db,res,data){
  const table=quote(data.table)
  check(tables(db).includes(data.table),'Table not found',404)
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
  const stmt=db.prepare('SELECT * FROM '+table+' LIMIT 10001')
  stmt.setReadBigInts(true);stmt.setReturnArrays(true)
  const columns=stmt.columns().map(x=>x.name)
  const csv=data.format==='csv'
  check(csv||data.format==='json','Choose CSV or JSON')
  const cell=v=>{if(v==null)return '';const raw=typeof v==='string'?v:typeof v==='bigint'?String(v):v instanceof Uint8Array?'[Binary]':String(v);return '"'+((typeof v==='string'&&/^[\s]*[=+@-]/.test(raw)?"'"+raw:raw).replaceAll('"','""'))+'"'}
  const lines=csv?[columns.map(cell).join(',')+'\r\n']:['{"columns":'+JSON.stringify(columns)+',"rows":[']
  let size=Buffer.byteLength(lines[0]),count=0
  for(const row of stmt.iterate()){
   check(count<10000,'Table exceeds 10,000 rows; export the full database instead',413)
   const line=csv?row.map(cell).join(',')+'\r\n':(count?',':'')+JSON.stringify(row.map(v=>typeof v==='bigint'?String(v):v instanceof Uint8Array?{base64:Buffer.from(v).toString('base64')}:v))
   size+=Buffer.byteLength(line);check(size<=8*1024*1024,'Table export exceeds 8 MiB; use a full database snapshot',413)
   lines.push(line);count++
  }
  if(!csv)lines.push(']}')
  const content=Buffer.from(lines.join(''))
  res.writeHead(200,{'Content-Type':csv?'text/csv; charset=utf-8':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="'+data.name+'-'+data.table+'.'+data.format+'"','Content-Length':content.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(content)
 }
 async function route(req,res,action){
  try{
   const params=new URL(req.url,'http://localhost').searchParams
   action=action.split('?')[0]
   if(req.method==='GET'&&['backups','export','download-backup','export-table','drivers'].includes(action)){
    check(req.headers['sec-fetch-site']!=='cross-site','Invalid request',403)
    const data=Object.fromEntries(params)
    if(action==='drivers')return await external.run(res,action,data)
    if(action==='export-table'){const file=await path(data.name),{DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(file,{readOnly:true,timeout:300});try{return tableExport(db,res,data)}finally{db.close()}}
    return await backups.run(req,res,action,data)
   }
   if(action==='list'&&req.method==='GET'){
    await directory()
    const names=(await readdir(root,{withFileTypes:true})).filter(f=>f.isFile()&&f.name.endsWith('.sqlite')).map(f=>f.name.slice(0,-7)).filter(valid).sort()
    return json(res,{names})
   }
   check(req.method==='POST'&&req.headers.origin==='http://'+req.headers.host&&req.headers['x-pocket-node']==='database','Invalid request',403)
   if(action==='import')return await backups.run(req,res,action,{name:params.get('name'),trusted:params.get('trusted')==='true'})
   const d=await body(req)
   if(['backup','restore','remove-backup'].includes(action))return await backups.run(req,res,action,d)
   if(['external-tables','external-preview'].includes(action))return await external.run(res,action,d)
   const {DatabaseSync}=await import('node:sqlite')
   const file=await path(d.name,action==='create')
   if(['createTable','insert','update','delete'].includes(action))check(!writeLocked(d.name),'Database dashboard is read-only. Unlock it in Security first.',403)
   const db=new DatabaseSync(file,{readOnly:action==='query',timeout:300})
   try{
    if(action==='create'){db.exec('PRAGMA user_version=1');return json(res,{ok:true})}
    const result=execute(db,action,d)
   if(['tables','describe'].includes(action)){result.dashboardLocked=writeLocked(d.name);if(action==='describe'&&result.dashboardLocked)result.editable=false}
   json(res,result)
   }finally{db.close()}
  }catch(e){
   if(e.code==='ERR_SQLITE_ERROR')return json(res,{error:e.message},400)
   fail(res,e)
  }
 }
 return {route,path,root,directory,destination,setWriteGuard(fn){writeLocked=fn}}
}
