import {mount} from './view.js'
async function request(path,method='GET',data){
 const response=await fetch('./'+path,{method,...(data?{headers:{'Content-Type':'application/json','X-Pocket-Node':'release'},body:JSON.stringify(data)}:{})})
 if(!response.ok)throw Error('Request failed')
 return response.json()
}
const root=document.getElementById('root')
try{
 const {preferences}=await request('release/state')
 if(!preferences)location.replace('./setup.html')
 else mount(root,()=>request('sample'),action=>request(action,'POST'),{initial:preferences,save:data=>request('release/preferences','POST',data)})
}catch{
 root.textContent='Could not read local setup. Reload Pocket Node to retry.'
}
