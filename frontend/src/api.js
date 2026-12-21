// All calls go to the Express backend on the same origin (Vite proxy in development).
// The session lives in an httpOnly cookie that JavaScript cannot read; the browser sends it
// automatically. X-Requested-With is the CSRF header the backend requires on changes.
export const SESSION_EXPIRED_EVENT='careconnect:session-expired';
export async function api(path, options={}){
  let res;
  try{
    res=await fetch(path,{...options,credentials:'same-origin',headers:{'Content-Type':'application/json','X-Requested-With':'CareConnect',...(options.headers||{})}});
  }catch{ throw new Error('Cannot reach the server. Check your connection and try again.'); }
  const text=await res.text(); let data; try{data=JSON.parse(text)}catch{data={error:text}}
  // The API always answers errors with JSON {error}. An empty 5xx comes from the dev/reverse proxy
  // when the API server is not running or is restarting.
  if(res.status>=500&&!text.trim()) throw new Error('The API server is not reachable (it may be stopped or restarting). Make sure the backend is running, then try again.');
  if(res.status===401&&!path.startsWith('/api/auth/login')) window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT,{detail:data}));
  if(!res.ok) throw new Error(data.error||`Request failed (${res.status})`);
  return data;
}
export const post=(p,b)=>api(p,{method:'POST',body:JSON.stringify(b||{})});
export const put=(p,b)=>api(p,{method:'PUT',body:JSON.stringify(b||{})});
export const patch=(p,b)=>api(p,{method:'PATCH',body:JSON.stringify(b||{})});
export const del=p=>api(p,{method:'DELETE'});
