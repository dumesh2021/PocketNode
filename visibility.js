// WebView2 may remain document-visible when the WinForms window is hidden.
let nativeHidden=false
const callbacks=new Set()
export const isHidden=()=>nativeHidden||Boolean(globalThis.document?.hidden)
function changed(){for(const fn of callbacks)fn(isHidden())}
if(typeof document!=='undefined'){
 document.addEventListener('visibilitychange',changed)
 globalThis.chrome?.webview?.addEventListener('message',e=>{
  if(e.data==='dashboard-visibility:hidden'||e.data==='dashboard-visibility:visible'){
   nativeHidden=e.data.endsWith(':hidden');changed()
  }
 })
}
export function onVisibility(fn){callbacks.add(fn);return ()=>callbacks.delete(fn)}
