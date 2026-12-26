import {randomBytes,scrypt,createCipheriv,createDecipheriv} from 'node:crypto'
import {promisify} from 'node:util'
import {privateDb} from './security-store.mjs'
import {check} from './files.mjs'
const derive=promisify(scrypt)
const aad=Buffer.from('Pocket Node credential vault v1')
const validId=s=>typeof s==='string'&&/^[a-f0-9]{64}:[a-z]+$/.test(s)
const validRef=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s)
const max=512*1024
export function credentialVault(root){
 const run=fn=>privateDb(root,'.pocket-vault.sqlite',db=>{
  db.exec('CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, iv BLOB NOT NULL, tag BLOB NOT NULL, ciphertext BLOB NOT NULL) STRICT')
  return fn(db)
 })
 const row=()=>run(db=>db.prepare('SELECT salt,iv,tag,ciphertext FROM vault WHERE id=1').get())
 let key,salt,entries,busy=false,failures=0,nextTry=0,generation=0
 async function unlock(pass,create=false){
  check(!busy&&!key,'Vault is busy or already unlocked',409)
  check(Date.now()>=nextTry,'Too many attempts; wait before trying again',429)
  check(typeof pass==='string'&&pass.length>=12&&pass.length<=256,'Use a passphrase of 12–256 characters')
  busy=true
  let candidate
  const epoch=generation
  try{
   const existing=row()
   check(create?!existing:existing,create?'Vault already exists':'Create a vault first',409)
   const nextSalt=existing?Buffer.from(existing.salt):randomBytes(16)
   check(nextSalt.length===16,'Invalid vault')
   candidate=await derive(pass,nextSalt,32,{N:32768,r:8,p:1,maxmem:64*1024*1024})
   check(epoch===generation,'Vault operation cancelled',409)
   let loaded={}
   if(existing){
    check(existing.iv.length===12&&existing.tag.length===16&&existing.ciphertext.length<=max,'Invalid vault')
    try{
     const decipher=createDecipheriv('aes-256-gcm',candidate,existing.iv)
     decipher.setAAD(aad);decipher.setAuthTag(existing.tag)
     const plain=Buffer.concat([decipher.update(existing.ciphertext),decipher.final()])
     try{loaded=JSON.parse(plain.toString('utf8'))}finally{plain.fill(0)}
     check(loaded&&typeof loaded==='object'&&!Array.isArray(loaded)&&Object.entries(loaded).every(([id,x])=>validId(id)&&validRef(x?.ref)&&typeof x.secret==='string'&&x.secret.length<=2000),'Invalid vault')
    }catch{
     failures++;nextTry=Date.now()+Math.min(60000,1000*2**Math.min(failures,6))
     check(false,'Incorrect passphrase or damaged vault',401)
    }
   }
   if(create)write(candidate,nextSalt,loaded,true)
   key=candidate;candidate=null;salt=nextSalt;entries=loaded;failures=0;nextTry=0
  }finally{candidate?.fill(0);busy=false}
 }
 function write(k,s,data,create=false){
  const plain=Buffer.from(JSON.stringify(data))
  try{
   check(plain.length<=max,'Vault capacity reached')
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k,iv)
   cipher.setAAD(aad)
   const ciphertext=Buffer.concat([cipher.update(plain),cipher.final()])
   run(db=>db.prepare(create?'INSERT INTO vault VALUES(1,?,?,?,?)':'UPDATE vault SET salt=?,iv=?,tag=?,ciphertext=? WHERE id=1').run(s,iv,cipher.getAuthTag(),ciphertext))
  }finally{plain.fill(0)}
 }
 function put(id,ref,secret){
  check(key&&!busy,'Unlock the credential vault in Security first',409)
  check(validId(id)&&validRef(ref)&&typeof secret==='string'&&secret.length<=2000,'Invalid credential')
  const data={...entries,[id]:{ref,secret}};write(key,salt,data);entries=data
 }
 function get(id,ref){return key&&validId(id)&&validRef(ref)&&entries[id]?.ref===ref?entries[id].secret:undefined}
 function remove(id){
  if(!key||!Object.hasOwn(entries,id))return
  const data={...entries};delete data[id];write(key,salt,data);entries=data
 }
 function lock(){generation++;key?.fill(0);key=undefined;salt=undefined;entries=undefined}
 return {unlock,lock,put,get,remove,status:()=>({exists:Boolean(row()),unlocked:Boolean(key),busy})}
}
