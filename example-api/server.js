import {createServer} from 'node:http'
const {HOST,PORT,GREETING}=process.env
const file=process.env.POCKET_NODE_DB
const db=file?new (await import('node:sqlite')).DatabaseSync(file,{readOnly:true}):null
createServer((req,res)=>{
 if(db&&req.url==='/database'){
  res.setHeader('Content-Type','application/json')
  try{
   const result=db.prepare("SELECT count(*) AS tables FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").get()
   return res.end(JSON.stringify(result))
  }catch{res.writeHead(503);return res.end('{}')}
 }
 console.log(req.method,req.url.split('?')[0])
 res.setHeader('Content-Type','application/json')
 res.end(JSON.stringify({message:GREETING||'Hello from Pocket Node'}))
}).listen(Number(PORT),HOST,()=>console.log('Listening on',HOST,PORT))
