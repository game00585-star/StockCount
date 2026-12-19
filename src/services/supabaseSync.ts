import {db} from '../db/database';
const host='https://tcnxnbjbjcvdlmluefmv.supabase.co';
const apikey='sb_publishable_5wMC3oU_9HFEH5-BizBXbw_3sBfnuC-';
const tables=['products','allowanceImports','movementImports','movementItems','countSessions','countSessionItems','countTransactions','damagedCounts','movementDrafts'];
const prefix='pilot-audit-count-comparison-v1-';
const pending='stock-pilot-unsaved', base='stock-live-base', flight='stock-live-flight';
const endpoint='/rest/v1/stock_live?limit=1';
let token='', refresh='', expires=0, busy=false, generation=0, retry=2000;
let timer:ReturnType<typeof setTimeout>;
function status(value:string){
  const el=document.getElementById('cloud-status');
  if(el)el.textContent=value;
}
async function api(path:string,body?:unknown){
  const res=await fetch(host+path,{method:body?'POST':'GET',cache:'no-store',redirect:'error',
    signal:AbortSignal.timeout(90000),
    headers:{apikey,'Content-Type':'application/json',...(!path.startsWith('/auth/')?{Authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined});
  if(!res.ok)throw Error('Supabase '+res.status+' · ตรวจบัญชี สิทธิ์ และการตั้งค่าฐานข้อมูล');
  return res.json();
}
export async function authenticate(email:string,password:string){
  const auth=await api('/auth/v1/token?grant_type=password',{email:email.trim(),password});
  if(auth.user?.id!=='dde14e3b-81ea-4b45-9ed7-c80ac3a490a5'||auth.user?.app_metadata?.stock_role!=='migration_admin'||!auth.access_token)throw Error('เฉพาะผู้ดูแลที่ได้รับสิทธิ์');
  return auth;
}
function session(auth:{access_token:string;refresh_token:string;expires_in:number}){
  token=auth.access_token;refresh=auth.refresh_token;expires=Date.now()+auth.expires_in*1000-60000;
}
function schedule(delay=700){
  clearTimeout(timer);
  if(token)timer=setTimeout(()=>void flush(),delay);
}
function queued():Record<string,string>{
  const raw=localStorage.getItem(pending);
  if(!raw)return {};
  if(!raw.startsWith('{'))throw Error('มีงานค้างจากรุ่นทดลอง กรุณาสำรองก่อนย้าย');
  return JSON.parse(raw);
}
export function queueSync(names?:readonly string[]|number,delay=700){
  if(!token)return;
  const changes=queued();
  for(const name of Array.isArray(names)?names:tables){
    if(tables.includes(name)||name==='comparisons')changes[name]=crypto.randomUUID();
  }
  if(!Object.keys(changes).length)return;
  localStorage.setItem(pending,JSON.stringify(changes));
  status('บันทึกในเครื่องแล้ว · รอส่งขึ้น Supabase');
  schedule(delay);
}
export async function queueDeletes(rows:Array<{table:string;key:unknown}>){
  queueSync(rows.map(row=>row.table));
}
export function queueComparison(delay=700){queueSync(['comparisons'],Math.min(delay,700))}
function acknowledge(id:string,sent:Record<string,string>){
  const changes=queued();
  localStorage.setItem(base,id);
  for(const key of Object.keys(sent))if(changes[key]===sent[key])delete changes[key];
  if(Object.keys(changes).length)localStorage.setItem(pending,JSON.stringify(changes));
  else localStorage.removeItem(pending);
  localStorage.removeItem(flight);
  retry=2000;
  status(localStorage.getItem(pending)?'รอส่งรายการใหม่':'บันทึกบน Supabase แล้ว');
}
const conflict='ข้อมูลอีกเครื่องเปลี่ยนแล้ว · หยุดส่งเพื่อกันทับ กรุณาสำรองงานเครื่องนี้';
async function flush(){
  if(!token||busy||!localStorage.getItem(pending))return;
  const epoch=generation;
  busy=true;
  let next=500;
  try{
    status('กำลังบันทึกขึ้น Supabase…');
    if(Date.now()>=expires){
      const auth=await api('/auth/v1/token?grant_type=refresh_token',{refresh_token:refresh});
      if(epoch!==generation)return;
      session(auth);
    }
    const last=localStorage.getItem(flight);
    if(last){
      const [head]=await api(endpoint+'&select=revision');
      if(epoch!==generation)return;
      const prior=JSON.parse(last);
      if(head.revision===prior.id){acknowledge(prior.id,prior.sent);return}
      if(head.revision!==localStorage.getItem(base))throw Error(conflict);
    }
    const sent=queued(),changes:Record<string,unknown>={};
    const keys=Object.keys(sent).filter(t=>tables.includes(t));
    if(keys.length)await db.transaction('r',keys.map(t=>db.table(t)),async()=>{
      for(const t of keys)changes[t]=await db.table(t).toArray();
    });
    if(sent.comparisons)changes.comparisons=Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>[k,localStorage.getItem(k)]));
    if(epoch!==generation)return;
    const id=crypto.randomUUID();
    localStorage.setItem(flight,JSON.stringify({id,sent}));
    const result=await api('/rest/v1/rpc/stock_save',{base:localStorage.getItem(base),mutation:id,changes});
    if(epoch!==generation)return;
    if(result!==id)throw Error(conflict);
    acknowledge(id,sent);
  }catch(e){
    const blocked=e instanceof Error&&e.message===conflict;
    next=blocked?-1:retry;
    retry=Math.min(60000,retry*2);
    status(blocked?conflict:'ยังไม่ซิงก์ · เก็บในเครื่องและลองใหม่อัตโนมัติ '+(e instanceof Error?e.message:''));
  }finally{
    busy=false;
    if(next>=0&&token&&localStorage.getItem(pending))schedule(next);
  }
}
let release:(()=>void)|undefined;
async function lock(){
  if(!navigator.locks)throw Error('กรุณาเปิดผ่าน HTTPS หรือ localhost');
  await new Promise<void>((resolve,reject)=>{
    void navigator.locks.request('stock-live',{ifAvailable:true},held=>{
      if(!held){reject(Error('กรุณาปิดแท็บ StockCount อื่นก่อน'));return}
      return new Promise<void>(done=>{release=done;resolve()});
    }).catch(reject);
  });
}
function online(){schedule(0)}
function warn(event:BeforeUnloadEvent){
  if(localStorage.getItem(pending)){event.preventDefault();event.returnValue=true}
}
export async function openCloud(email:string,password:string){
  await lock();
  try{
    session(await authenticate(email,password));
    if(localStorage.getItem(pending)){
      queued();
      if(!localStorage.getItem(base))throw Error('ไม่พบเวอร์ชันงานค้าง · โปรดสำรองก่อน');
    }else{
      const [row]=await api(endpoint);
      if(!row?.revision||!tables.every(t=>Array.isArray(row.snapshot?.[t])))throw Error('ไม่พบข้อมูลครบถ้วน ตรวจสอบ 02-live.sql');
      const data=JSON.parse(JSON.stringify(row.snapshot),(k,v)=>typeof v==='string'&&/(At|Date|From|To)$/.test(k)&&!isNaN(Date.parse(v))?new Date(v):v);
      await db.transaction('rw',tables.map(t=>db.table(t)),async()=>{
        for(const t of tables){await db.table(t).clear();await db.table(t).bulkAdd(data[t])}
      });
      for(const k of Object.keys(localStorage))if(k.startsWith(prefix))localStorage.removeItem(k);
      for(const [k,v] of Object.entries(row.snapshot.comparisons||{}))if(k.startsWith(prefix)&&typeof v==='string')localStorage.setItem(k,v);
      localStorage.setItem(base,row.revision);
      localStorage.removeItem(flight);
    }
    const el=document.createElement('div');
    el.id='cloud-status';el.className='btn-primary';el.setAttribute('role','status');
    el.style.cssText='position:fixed;bottom:5px;right:5px;z-index:1000;font-size:11px;pointer-events:none;max-width:90vw;white-space:normal;min-height:0;padding:4px 8px';
    document.body.append(el);
    status(localStorage.getItem(pending)?'กำลังส่งงานค้าง':'Supabase · บันทึกอัตโนมัติ');
    window.addEventListener('online',online);
    window.addEventListener('beforeunload',warn);
    schedule(0);
  }catch(error){closeCloud();throw error}
}
export function closeCloud(){
  generation++;
  token=refresh='';
  clearTimeout(timer);
  release?.();release=undefined;
  window.removeEventListener('online',online);
  window.removeEventListener('beforeunload',warn);
  document.getElementById('cloud-status')?.remove();
}
