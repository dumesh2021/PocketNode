import {isIP} from 'node:net'
import {checkServerIdentity} from 'node:tls'
import {check,json} from './files.mjs'
const hostName=/^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/
const bounded=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x)
export function connectionConfig(d){
 check(['postgres','mysql'].includes(d.engine),'Choose PostgreSQL or MySQL')
 check(typeof d.host==='string'&&(isIP(d.host)||hostName.test(d.host)),'Enter a database hostname or IP, not a URL')
 const port=d.port??(d.engine==='postgres'?5432:3306)
 check(Number.isInteger(port)&&port>=1&&port<=65535,'Invalid port')
 check(bounded(d.user,128)&&bounded(d.database,128)&&typeof d.password==='string'&&d.password.length<=1024,'Enter database, user and password')
 const plain=d.tls===false
 check(!plain||['127.0.0.1','::1'].includes(d.host),'TLS is required for non-loopback connections')
 check(d.trusted===true,'Confirm that this is your trusted database and a read-only account')
 return {engine:d.engine,host:d.host,port,user:d.user,database:d.database,password:d.password,tls:!plain}
}
const q=(name,engine)=>{check(bounded(name,128),'Invalid identifier');return engine==='postgres'?'"'+name.replaceAll('"','""')+'"':'`'+name.replaceAll('`','``')+'`'}
const available=(id)=>{try{import.meta.resolve(id);return true}catch{return false}}
export async function openExternal(c){
 const ssl=c.tls?{rejectUnauthorized:true,minVersion:'TLSv1.2',checkServerIdentity:(_name,cert)=>checkServerIdentity(c.host,cert)}:false
 const base={host:c.host,port:c.port,user:c.user,database:c.database,password:c.password}
 if(c.engine==='postgres'){
  let driver
  try{driver=await import('pg')}catch{check(false,'PostgreSQL driver not installed. Install Pocket Node optional drivers.',503)}
  const Client=driver.Client??driver.default.Client
  const client=new Client({...base,ssl,connectionTimeoutMillis:5000,statement_timeout:5000,query_timeout:6000,lock_timeout:3000,application_name:'Pocket Node'})
  client.on('error',()=>{})
  try{await client.connect()}catch(e){await client.end().catch(()=>{});throw e}
  return {query:async(sql,values=[])=> (await client.query(sql,values)).rows,close:()=>client.end()}
 }
 let driver
 try{driver=await import('mysql2/promise')}catch{check(false,'MySQL driver not installed. Install Pocket Node optional drivers.',503)}
 const create=driver.createConnection??driver.default.createConnection
 const connection=await create({...base,ssl:c.tls?{...ssl,verifyIdentity:true}:undefined,connectTimeout:5000,multipleStatements:false,decimalNumbers:false,supportBigNumbers:true,bigNumberStrings:true})
 return {query:async(sql,values=[])=> (await connection.execute({sql,timeout:6000},values))[0],close:()=>connection.end().catch(()=>{connection.destroy()})}
}
async function tables(client,engine){
 if(engine==='postgres')return client.query("SELECT schemaname AS schema, tablename AS name FROM pg_catalog.pg_tables WHERE schemaname NOT LIKE 'pg_%' AND schemaname <> 'information_schema' AND has_table_privilege(quote_ident(schemaname)||'.'||quote_ident(tablename),'SELECT') ORDER BY schemaname,tablename LIMIT 201")
 return client.query("SELECT TABLE_SCHEMA AS `schema`, TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME LIMIT 201")
}
export function externalDatabases(open=openExternal){
 let busy=false
 async function run(res,action,data){
  if(action==='drivers')return json(res,{postgres:available('pg'),mysql:available('mysql2/promise')})
  check(['external-tables','external-preview'].includes(action),'Invalid external database action')
  const config=connectionConfig(data)
  check(!busy,'Another external database operation is running',409);busy=true
  let client
  try{
   client=await open(config)
   // Server-enforced read-only transactions plus a dedicated restricted account.
   await client.query(config.engine==='postgres'?'BEGIN READ ONLY':'START TRANSACTION READ ONLY')
   const listed=await tables(client,config.engine),visible=listed.slice(0,200)
   if(action==='external-tables')return json(res,{tables:visible,more:listed.length>200})
   check(visible.some(x=>x.schema===data.schema&&x.name===data.table),'Choose a table from the connection list')
   const names=await client.query(config.engine==='postgres'
    ?'SELECT column_name AS name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position LIMIT 41'
    :'SELECT COLUMN_NAME AS name FROM information_schema.columns WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION LIMIT 41',[data.schema,data.table])
   check(names.length>0,'No readable columns')
   const columns=names.slice(0,40).map(x=>x.name)
   const projection=columns.map(name=>config.engine==='postgres'?'left(CAST('+q(name,config.engine)+' AS text), 1000) AS '+q(name,config.engine):'LEFT(CAST('+q(name,config.engine)+' AS CHAR), 1000) AS '+q(name,config.engine)).join(',')
   const rows=await client.query('SELECT '+projection+' FROM '+q(data.schema,config.engine)+'.'+q(data.table,config.engine)+' LIMIT 26')
   return json(res,{columns,rows:rows.slice(0,25).map(row=>columns.map(name=>row[name]==null?null:String(row[name]).slice(0,1000))),more:rows.length>25,columnsLimited:names.length>40})
  }catch(e){if(e.status)throw e;check(false,'Database connection or read-only operation failed. Check engine, credentials, TLS trust and SELECT permissions.',409)}
  finally{if(client){try{await client.query('ROLLBACK')}catch{}try{await client.close()}catch{}}busy=false}
 }
 return {run}
}
