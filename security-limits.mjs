// Bounded fixed-window counters. No trust in forwarded client-IP headers.
export function limiter({max=120,windowMs=60000,maxKeys=256,now=Date.now}={}){
 const buckets=new Map()
 return key=>{
  const time=now()
  let bucket=buckets.get(key)
  if(!bucket||time>=bucket.until){
   if(!bucket&&buckets.size>=maxKeys){
    for(const [k,b] of buckets)if(time>=b.until)buckets.delete(k)
    // Fail closed on saturation rather than evicting an active bucket.
    if(buckets.size>=maxKeys)return Math.ceil(windowMs/1000)
   }
   bucket={until:time+windowMs,count:0};buckets.set(key,bucket)
  }
  if(bucket.count>=max)return Math.max(1,Math.ceil((bucket.until-time)/1000))
  bucket.count++;return 0
 }
}
export function limited(res,retry){
 res.writeHead(429,{'Content-Type':'application/json','Retry-After':String(retry),'Cache-Control':'no-store'})
 res.end(JSON.stringify({error:'Request limit reached. Retry shortly.'}))
}
export function dashboardHeaders(res){
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()')
}
