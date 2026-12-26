export const defaults={brand:'My website',subject:'Your {{brand}} sign-in code',heading:'Confirm your sign-in',message:'Enter this code to sign in to {{brand}}. It expires in {{minutes}} minutes.',footer:'If you did not request this code, you can ignore this email.',accent:'#18202b',background:'#f1f3f5',sms:'Your {{brand}} code is {{code}}. Valid for {{minutes}} minutes. Do not share it.'}
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll('\n','<br>')
export function renderMail(template,code){
 const t={...defaults,...template}
 const fill=s=>s.replace(/{{(brand|minutes|code)}}/g,(_,key)=>({brand:t.brand,minutes:'5',code})[key])
 const colour=x=>/^#[a-fA-F0-9]{6}$/.test(x)?x:'#222222'
 const accent=colour(t.accent)
 const html='<!doctype html><html><body style="margin:0;background:'+colour(t.background)+';padding:28px 12px;font:16px/1.6 Arial,sans-serif;color:#19212a"><div style="max-width:500px;margin:auto;background:#fff;border-radius:12px;border-top:5px solid '+accent+';padding:28px"><strong style="color:'+accent+'">'+escape(t.brand)+'</strong><h1 style="font-size:24px;line-height:1.25">'+escape(fill(t.heading))+'</h1><p>'+escape(fill(t.message))+'</p><div style="font:bold 28px monospace;letter-spacing:4px;background:#f3f5f8;text-align:center;padding:18px;border-radius:8px">'+escape(code)+'</div><p style="font-size:13px;color:#606978">'+escape(fill(t.footer))+'</p></div></body></html>'
 return {subject:fill(t.subject),html,text:[t.brand,fill(t.heading),fill(t.message),code,fill(t.footer)].join('\n\n'),sms:fill(t.sms)}
}
