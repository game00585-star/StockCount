import {db,selectDatabase} from '../db/database';
const host='https://tcnxnbjbjcvdlmluefmv.supabase.co';
const apikey='sb_publishable_5wMC3oU_9HFEH5-BizBXbw_3sBfnuC-';
const tables=['products','allowanceImports','movementImports','movementItems','countSessions','countSessionItems','countTransactions','damagedCounts','movementDrafts'];
let prefix='pilot-audit-count-comparison-v1-';
let pending='stock-pilot-unsaved', base='stock-live-base', flight='stock-live-flight';
const endpoint='/rest/v1/stock_live?limit=1';
const meta=()=>db.table('syncCache');
let recordsKey='stock-records-v3';
let split=false,account='';
type Profile={role:'ADMIN'|'AUDITOR'|'USER';branches:string[];name:string;revision:string};
export function userScope(){return account&&account!==owner?account+':':''}
export function currentId(){return account}
export function newRowId(){
  return account&&account!==owner?Number.parseInt(crypto.randomUUID().replaceAll('-','').slice(0,12),16)+1000000000:undefined;
}
export async function manageUsers(body:object){
  if(!token)throw Error('กรุณาเข้าสู่ระบบ');
  if(Date.now()>=expires)session(await api('/auth/v1/token?grant_type=refresh_token',{refresh_token:refresh}));
  const response=await fetch('/api/stock-users',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(data?.error||'ตรวจสอบการตั้งค่า Vercel API');
  return data;
}
type Row=Record<string,unknown>;
type Index=Record<string,unknown>;
export function diffRows(before:Index,after:Index){
  const patch:Index=Object.create(null);
  for(const key of Object.keys(before))if(!Object.hasOwn(after,key))patch[key]=null;
  for(const key of Object.keys(after))if(JSON.stringify(before[key])!==JSON.stringify(after[key]))patch[key]=after[key];
  return patch;
}
function indexRows(name:string,rows:Row[]){
  const key=name==='products'?'productCode':'id';
  return Object.fromEntries(rows.map(row=>[String(row[key]),row]));
}
function revive(obj:unknown):unknown{
  if(!obj||typeof obj!=='object')return obj;
  for(const [key,value] of Object.entries(obj)){
    if(typeof value==='string'&&/(At|Date|From|To)$/.test(key)&&!isNaN(Date.parse(value)))Object.assign(obj,{[key]:new Date(value)});
    else if(value&&typeof value==='object')revive(value);
  }
  return obj;
}
const storage='/storage/v1/object/';
const owner='dde14e3b-81ea-4b45-9ed7-c80ac3a490a5';
async function photoPath(value:string){
  const blob=await (await fetch(value)).blob();
  const ext=blob.type==='image/webp'?'webp':blob.type==='image/png'?'png':'jpg';
  const path=owner+'/'+(account===owner?'':account+'/')+crypto.randomUUID()+'.'+ext;
  const res=await fetch(host+storage+'stock-photos/'+path,{method:'POST',headers:{apikey,Authorization:'Bearer '+token,'Content-Type':blob.type},body:blob,signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error('ส่งภาพไม่ได้ '+res.status);
  return 'storage:'+path;
}
async function readSection(section:string,imports:number[]|null=null){
  const row=await api('/rest/v1/rpc/stock_read_v3',{section,imports});
  if(!row?.revision||!row.data)throw Error('อ่านข้อมูล Supabase ไม่สำเร็จ');
  if(section!=='main'&&row.revision!==localStorage.getItem(base))throw Error(conflict);
  return row;
}
export async function resolvePhotos<T extends {id?:number;photoDataUrl:string}>(rows:T[]){
  const legacy=rows.filter(r=>r.photoDataUrl.startsWith('legacy:'));
  const old=legacy.length?(await readSection('photos',legacy.map(r=>Number(r.id)))).data.damagedCounts:{};
  const result:T[]=[];
  for(const row of rows){
    let value=row.photoDataUrl;
    if(value.startsWith('legacy:'))value=old?.[String(row.id)]?.photoDataUrl;
    if(value?.startsWith('storage:')){
      const path=value.slice(8);
      if(!path.startsWith(owner+'/'))throw Error('เส้นทางภาพไม่ถูกต้อง');
      const res=await fetch(host+storage+'authenticated/stock-photos/'+path,{headers:{apikey,Authorization:'Bearer '+token}});
      if(!res.ok)throw Error('โหลดภาพไม่ได้ '+res.status);
      const blob=await res.blob();
      value=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
    if(!value?.startsWith('data:image/'))throw Error('ข้อมูลภาพไม่ครบ');
    result.push({...row,photoDataUrl:value});
  }
  return result;
}
export async function loadMovements(branch?:string){
  if(!split)return;
  const epoch=generation;
  const ids=branch?(await db.movementImports.toArray()).filter(m=>m.branchName===branch).map(m=>Number(m.id)):null;
  if(ids&&!ids.length)return;
  const row=await readSection('movement',ids);
  const remote=row.data.movementItems||{};
  if(epoch!==generation||row.revision!==localStorage.getItem(base))throw Error(conflict);
  await db.transaction('rw',db.movementItems,meta(),async()=>{
    const before=await meta().get('movementItems')||{};
    const missing=Object.keys(remote).filter(key=>!Object.hasOwn(before,key));
    if(missing.length){
      await db.table('movementItems').bulkAdd(missing.map(k=>revive(remote[k])));
      await meta().put({...before,...remote},'movementItems');
    }
  });
}
export async function movementStart(){
  if(!split)return 0;
  const last=await db.movementItems.orderBy('id').last();
  return Math.max(Number(await meta().get('maxId')||0),last?.id||0)+1;
}
async function makePatch(changes:Index){
  const patch:Record<string,Index>={};
  for(const [name,rows] of Object.entries(changes)){
    const before=await meta().get(name)||{};
    const after=Array.isArray(rows)?indexRows(name,rows):rows as Index;
    const delta=diffRows(before,after);
    if(name==='damagedCounts'){
      for(const item of Object.values(delta)){
        const row=item as Row;
        if(typeof row?.photoDataUrl==='string'&&row.photoDataUrl.startsWith('data:image/')){
          row.photoDataUrl=await photoPath(row.photoDataUrl);
        }
      }
    }
    patch[name]=delta;
  }
  return patch;
}
async function finishPatch(id:string){
  await db.transaction('rw',meta(),db.damagedCounts,async()=>{
    const saved=await meta().get('outgoing');
    if(saved?.id!==id)throw Error('ไม่พบชุดข้อมูลที่ส่ง');
    for(const [name,delta] of Object.entries(saved.patch as Record<string,Index>)){
      const before=await meta().get(name)||{};
      for(const [key,row] of Object.entries(delta)){
        if(row===null)delete before[key];
        else{
          before[key]=row;
          if(name==='damagedCounts'&&String((row as Row).photoDataUrl).startsWith('storage:')){
            await db.damagedCounts.update(Number(key),{photoDataUrl:String((row as Row).photoDataUrl)});
          }
        }
      }
      await meta().put(before,name);
    }
    await meta().put(id,'revision');
  });
}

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
  return res.status===204?null:res.json();
}
export async function authenticate(email:string,password:string){
  const auth=await api('/auth/v1/token?grant_type=password',{email:email.trim(),password});
  if(!auth.user?.id||!auth.access_token)throw Error('เข้าสู่ระบบไม่สำเร็จ');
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
      const head=account===owner?(await api(endpoint+'&select=revision'))[0]:await api('/rest/v1/rpc/stock_access',{});
      if(epoch!==generation)return;
      const prior=JSON.parse(last);
      if(head.revision===prior.id){if(split)await finishPatch(prior.id);acknowledge(prior.id,prior.sent);return}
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
    const patch=split?await makePatch(changes):undefined;
    if(epoch!==generation)return;
    if(split)await meta().put({id,patch},'outgoing');
    localStorage.setItem(flight,JSON.stringify({id,sent}));
    const result=await api('/rest/v1/rpc/'+(split?'stock_patch_v3':'stock_save'),{base:localStorage.getItem(base),mutation:id,changes:patch??changes});
    if(epoch!==generation)return;
    if(result!==id)throw Error(conflict);
    if(split)await finishPatch(id);
    else await meta().put(id,'revision');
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
async function readMain(head:{split_ready?:boolean}){
  if(head?.split_ready===true){
    const row=await readSection('main');
    split=true;
    const snapshot:Record<string,unknown>=Object.fromEntries(tables.map(t=>[t,Object.values(row.data[t]||{})]));
    snapshot.comparisons=row.data.comparisons||{};
    revive(snapshot);
    return {...row,snapshot};
  }
  split=false;
  const [row]=await api(endpoint);
  revive(row.snapshot);
  return row;
}
export async function openCloud(email:string,password:string){
  await lock();
  try{
    const auth=await authenticate(email,password);
    session(auth);
    account=auth.user.id;
    const root=account===owner&&auth.user.app_metadata?.stock_role==='migration_admin';
    const profile:Profile=root?{role:'ADMIN',branches:['*'],name:'ผู้ดูแล Supabase',revision:''}:await api('/rest/v1/rpc/stock_access',{});
    if(!profile?.role||!Array.isArray(profile.branches))throw Error('บัญชีถูกปิดหรือยังไม่ได้รับสิทธิ์');
    const scope=userScope();
    pending=scope+'stock-pilot-unsaved';base=scope+'stock-live-base';flight=scope+'stock-live-flight';
    recordsKey=scope+'stock-records-v3';prefix=scope+'pilot-audit-count-comparison-v1-';
    selectDatabase(scope);
    const permissions=JSON.stringify([profile.role,profile.branches]);
    const changed=!root&&await meta().get('permissions')!==permissions;
    if(changed&&localStorage.getItem(pending))throw Error('สิทธิ์เปลี่ยนและมีงานค้าง กรุณาติดต่อผู้ดูแล');
    split=localStorage.getItem(recordsKey)==='yes';
    if(localStorage.getItem(pending)){
      queued();
      if(!localStorage.getItem(base))throw Error('ไม่พบเวอร์ชันงานค้าง · โปรดสำรองก่อน');
    }else{
      const head=root?(await api(endpoint+'&select=revision,snapshot->split_ready'))[0]:{revision:profile.revision,split_ready:true};
      if(!head?.revision)throw Error('ไม่พบข้อมูลบัญชี');
      const cached=await meta().get('revision');
      if(changed||cached!==head.revision||localStorage.getItem(base)!==head.revision){
        const row=await readMain(head);
        const snapshot=row.snapshot;
        if(!tables.every(t=>Array.isArray(snapshot?.[t])))throw Error('ข้อมูลไม่ครบ');
        localStorage.removeItem(base);
        await db.transaction('rw',[...tables.map(t=>db.table(t)),meta()],async()=>{
          await meta().clear();
          for(const t of tables){
            const table=db.table(t);
            await table.clear();
            await table.bulkAdd(snapshot[t]);
            if(split&&t!=='movementItems')await meta().put(indexRows(t,snapshot[t]),t);
          }
          await meta().put(snapshot.comparisons||{},'comparisons');
          await meta().put(permissions,'permissions');
          await meta().put(row.maxId||0,'maxId');
          await meta().put(row.revision,'revision');
        });
        for(const k of Object.keys(localStorage))if(k.startsWith(prefix))localStorage.removeItem(k);
        for(const [k,v] of Object.entries(snapshot.comparisons||{}))if(k.startsWith(prefix)&&typeof v==='string')localStorage.setItem(k,v);
        localStorage.setItem(recordsKey,split?'yes':'no');
        localStorage.setItem(base,row.revision);
        localStorage.removeItem(flight);
      }
    }
    const el=document.createElement('div');
    el.id='cloud-status';el.className='btn-primary';el.setAttribute('role','status');
    el.style.cssText='position:fixed;bottom:5px;right:5px;z-index:1000;font-size:11px;pointer-events:none;max-width:90vw;white-space:normal;min-height:0;padding:4px 8px';
    document.body.append(el);
    status(localStorage.getItem(pending)?'กำลังส่งงานค้าง':'Supabase · บันทึกอัตโนมัติ');
    window.addEventListener('online',online);
    window.addEventListener('beforeunload',warn);
    schedule(0);
    return profile;
  }catch(error){closeCloud();throw error}
}
export function closeCloud(){
  generation++;
  account='';split=false;token=refresh='';
  clearTimeout(timer);
  release?.();release=undefined;
  window.removeEventListener('online',online);
  window.removeEventListener('beforeunload',warn);
  document.getElementById('cloud-status')?.remove();
}
