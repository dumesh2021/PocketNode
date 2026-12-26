import {useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-600.css'
import './style.css'
import {mount} from './view.js'

declare global { interface Window { __TAURI__: {core:{invoke:(cmd:string)=>Promise<unknown>}} } }
function App(){
 const root=useRef<HTMLDivElement>(null)
 useEffect(()=>mount(root.current!,()=>window.__TAURI__.core.invoke('sample')),[])
 return <div ref={root}/>
}
createRoot(document.getElementById('root')!).render(<App/>)
