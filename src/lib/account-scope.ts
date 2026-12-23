/** A tab keeps its original scope. Stale tabs may never write into a new account. */
export type Viewer={id:number;role:'teacher'|'student';name:string;scope:string;expires:number}
export type Session={user:Viewer|null;local:boolean}
export const changeKey='modelplanet:account-change'
let current:Session|undefined
export const setSession=(session:Session)=>{current=session}
export const accountHeaders=():Record<string,string>=>current?{'X-Learner-Scope':current.user?.scope||'guest'}:{}
export function scopedKey(key:string){return current?.user?'mp:'+current.user.scope+':'+key:key}
export function signedIn(){return !!current?.user}
export function canConfigure(){return !!current?.local&&current.user?.role!=='student'}
export function announceAccountChange(){
  try{localStorage.setItem(changeKey,randomId())}catch{/* session checked again on tab focus */}
}
export function randomId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}

// Reuse the existing archive format. Keys exported from a scoped store are relative,
// so a restored backup can never write to the guest or another learner's namespace.
export function accountStorage(storage:Storage=localStorage):Storage{
  const prefix=scopedKey('')
  if(!prefix)return storage
  const keys=()=>Object.keys(storage).filter(key=>key.startsWith(prefix))
  return {
    get length(){return keys().length},
    key(n:number){return keys()[n]?.slice(prefix.length)??null},
    getItem(k:string){return storage.getItem(prefix+k)},
    setItem(k:string,v:string){storage.setItem(prefix+k,v)},
    removeItem(k:string){storage.removeItem(prefix+k)},
    clear(){for(const k of keys())storage.removeItem(k)}
  }
}
