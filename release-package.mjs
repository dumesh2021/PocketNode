import {readFileSync,lstatSync,realpathSync,writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {VERSION} from './release-info.mjs'
const root=dirname(fileURLToPath(import.meta.url))
export const binaries=new Set(['PocketNode.exe','PocketNode-Uninstall.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'])
export function packageFiles(source=root){
 const files=readFileSync(join(source,'windows/package-files.txt'),'utf8').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'))
 const seen=new Set()
 for(const name of files){
  if(!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/.test(name)||name.split('/').some(p=>p.endsWith('.'))||seen.has(name.toLowerCase()))throw Error('Unsafe or duplicate package path: '+name)
  seen.add(name.toLowerCase())
 }
 return files
}
export function buildManifest(source=root,{sourceOnly=false}={}){
 const lines=['PocketNode package v1\t'+VERSION];let total=0
 for(const name of packageFiles(source)){
  if(sourceOnly&&binaries.has(name))continue
  const path=join(source,name),stat=lstatSync(path)
  const actual=realpathSync(path),expected=join(realpathSync(source),name)
  if(!stat.isFile()||stat.isSymbolicLink()||(process.platform==='win32'?actual.toLowerCase()!==expected.toLowerCase():actual!==expected)||stat.size>128*1024*1024)throw Error('Unsafe package file: '+name)
  total+=stat.size;if(total>256*1024*1024)throw Error('Package too large')
  const bytes=readFileSync(path)
  lines.push(createHash('sha256').update(bytes).digest('hex')+'\t'+bytes.length+'\t'+name)
 }
 return lines.join('\n')+'\n'
}
if(import.meta.main){
 const version=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version
 if(version!==VERSION||!readFileSync(join(root,'windows/ReleaseInfo.cs'),'utf8').includes('Version="'+VERSION+'"'))throw Error('Version mismatch')
 if(process.argv[2]==='--check-source'){buildManifest(root,{sourceOnly:true});console.log('Source package checked')}
 else if(process.argv[2]==='--manifest'&&process.argv[3])writeFileSync(process.argv[3],buildManifest())
 else throw Error('Use --check-source or --manifest <path>')
}
