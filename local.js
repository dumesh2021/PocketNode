import {mount} from './view.js'
async function request(path,method='GET'){
 const response=await fetch('./'+path,{method})
 if(!response.ok)throw Error('Request failed')
 return response.json()
}
mount(document.getElementById('root'),()=>request('sample'),action=>request(action,'POST'))
