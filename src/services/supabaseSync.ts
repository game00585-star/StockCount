import {stockEvents} from './stockEvents';
import {db,selectDatabase} from '../db/database';
const host='https://tcnxnbjbjcvdlmluefmv.supabase.co';
const apikey='sb_publishable_5wMC3oU_9HFEH5-BizBXbw_3sBfnuC-';
const tables=['products','allowanceImports','movementImports','movementItems','countSessions','countSessionItems','countTransactions','damagedCounts','movementDrafts','reportPrices'];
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
  return account?Number.parseInt(crypto.randomUUID().replaceAll('-','').slice(0,12),16)+1000000000:undefined;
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
export function health(){
  return {message:lastMessage,connected,split,waiting:Object.keys(queued()),blocked:!!blockedRevision,online:navigator.onLine};
}
export function retryCloud(){
  blockedRevision=null;
  schedule(0);checkLive();
}
export function comparisonPrefix(){return prefix}
const sharedPrefix='pilot-audit-count-comparison-v1-';
function comparisonsOnDevice(){
  return Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>[sharedPrefix+k.slice(prefix.length),localStorage.getItem(k)]));
}
function deviceKey(key:string){return prefix+key.slice(sharedPrefix.length)}
export async function cloudFile(folder:string,name:string,body?:Blob){
  if(!token||!/^([0-9]+|backup)$/.test(folder)||!/^[a-zA-Z0-9_.-]+$/.test(name)||name.includes('..'))throw Error('ชื่อไฟล์ไม่ถูกต้อง');
  const epoch=generation;
  await exclusive(async()=>{if(epoch===generation)await fresh(epoch)});
  if(epoch!==generation)throw Error('บัญชีเปลี่ยนแล้ว');
  const res=await fetch(host+storage+(body?'':'authenticated/')+'stock-files/'+owner+'/'+folder+'/'+name,{
    method:body?'POST':'GET',body,signal:AbortSignal.timeout(90000),cache:'no-store',
    headers:{apikey,Authorization:'Bearer '+token}
  });
  if(!res.ok)throw Error('ไฟล์ออนไลน์ไม่สำเร็จ '+res.status+' · ตรวจสิทธิ์และ SQL 06');
  return res.blob();
}
export async function listCloudFiles(folder:string){
  const epoch=generation;
  if(!token||!/^([0-9]+|backup)$/.test(folder))throw Error('กรุณาเข้าสู่ระบบ');
  await exclusive(async()=>{if(epoch===generation)await fresh(epoch)});
  if(epoch!==generation)throw Error('บัญชีเปลี่ยนแล้ว');
  return await api('/storage/v1/object/list/stock-files',{prefix:owner+'/'+folder+'/',limit:100,sortBy:{column:'created_at',order:'desc'}}) as {name:string;created_at:string}[];
}
export async function loadPictures<T extends {id?:number;photoDataUrl:string}>(rows:T[],progress?:(row:T)=>void){
  const output=rows.slice();
  let cursor=0;
  const epoch=generation;
  await Promise.all(Array.from({length:Math.min(4,rows.length)},async()=>{
    while(cursor<rows.length){
      const i=cursor++,row=rows[i];
      if(epoch!==generation)throw Error('บัญชีเปลี่ยนแล้ว');
      try{
        const [resolved]=await resolvePhotos([row]);
        output[i]=resolved;
      }catch{output[i]={...row,photoDataUrl:''}}
      progress?.(output[i]);
    }
  }));
  return output;
}
export async function resolvePhotos<T extends {id?:number;photoDataUrl:string}>(rows:T[]){
  const epoch=generation;
  if(token&&Date.now()>=expires)await exclusive(async()=>{if(epoch===generation)await fresh(epoch)});
  if(epoch!==generation)throw Error('บัญชีเปลี่ยนแล้ว');
  const legacy=rows.filter(r=>r.photoDataUrl.startsWith('legacy:'));
  const old=legacy.length?(await readSection('photos',legacy.map(r=>Number(r.id)))).data.damagedCounts:{};
  const result:T[]=[];
  for(const row of rows){
    let value=row.photoDataUrl;
    if(value.startsWith('legacy:'))value=old?.[String(row.id)]?.photoDataUrl;
    if(value?.startsWith('storage:')){
      const path=value.slice(8);
      if(!path.startsWith(owner+'/'))throw Error('เส้นทางภาพไม่ถูกต้อง');
      const res=await fetch(host+storage+'authenticated/stock-photos/'+path,{signal:AbortSignal.timeout(20000),headers:{apikey,Authorization:'Bearer '+token}});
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
  if(account)return newRowId()!;
  return 0;
}
async function makePatch(changes:Index){
  const patch:Record<string,Index>={};
  for(const [name,rows] of Object.entries(changes)){
    const before=await meta().get(name)||{};
    const after=Array.isArray(rows)?indexRows(name,rows):rows as Index;
    const delta=diffRows(before,after);
    if(name==='comparisons')for(const k of Object.keys(delta))if(!k.startsWith(sharedPrefix)||delta[k]===null)delete delta[k];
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
  lastMessage=value;
  if(el)el.textContent=(connected?'● สด · ':'')+value;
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
  events?.refresh();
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
  blockedRevision=null;
  retry=2000;
  status(localStorage.getItem(pending)?'รอส่งรายการใหม่':'บันทึกบน Supabase แล้ว');
}
const conflict='ข้อมูลอีกเครื่องเปลี่ยนแล้ว · หยุดส่งเพื่อกันทับ กรุณาสำรองงานเครื่องนี้';
async function sendPending(){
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
      if(split&&head.revision===localStorage.getItem(base)){
        const saved=await meta().get('outgoing');
        if(saved?.id===prior.id){
          const confirmed=await api('/rest/v1/rpc/stock_patch_v3',{base:head.revision,mutation:prior.id,changes:saved.patch});
          if(epoch!==generation)return;
          if(confirmed===prior.id){await finishPatch(prior.id);acknowledge(prior.id,prior.sent);return}
          if(confirmed!==null)throw Error(conflict);
          await pull(epoch);
          if(epoch===generation)localStorage.removeItem(flight);
          return;
        }
      }
      if(head.revision===prior.id){if(split)await finishPatch(prior.id);acknowledge(prior.id,prior.sent);return}
      if(head.revision!==localStorage.getItem(base)){
        if(!split)throw Error(conflict);
        await pull(epoch);
        if(epoch!==generation)return;
        localStorage.removeItem(flight);
      }
    }
    const sent=queued(),changes:Record<string,unknown>={};
    const keys=Object.keys(sent).filter(t=>tables.includes(t));
    if(keys.length)await db.transaction('r',keys.map(t=>db.table(t)),async()=>{
      for(const t of keys)changes[t]=await db.table(t).toArray();
    });
    if(sent.comparisons)changes.comparisons=comparisonsOnDevice();
    if(epoch!==generation)return;
    const id=crypto.randomUUID();
    const baseAtStart=localStorage.getItem(base);
    const patch=split?await makePatch(changes):undefined;
    if(epoch!==generation)return;
    if(baseAtStart!==localStorage.getItem(base))throw Error(conflict);
    if(split)await meta().put({id,patch},'outgoing');
    localStorage.setItem(flight,JSON.stringify({id,sent}));
    const result=await api('/rest/v1/rpc/'+(split?'stock_patch_v3':'stock_save'),{base:baseAtStart,mutation:id,changes:patch??changes});
    if(epoch!==generation)return;
    if(result!==id){
      if(!split||result!==null)throw Error(conflict);
      await pull(epoch);
      return;
    }
    if(split)await finishPatch(id);
    else await meta().put(id,'revision');
    acknowledge(id,sent);
  }catch(e){
    const blocked=e instanceof Error&&e.message===conflict;
    if(blocked)blockedRevision=localStorage.getItem(pending);
    next=blocked?-1:retry;
    retry=Math.min(60000,retry*2);
    status(blocked?conflict:'ยังไม่ซิงก์ · เก็บในเครื่องและลองใหม่อัตโนมัติ '+(e instanceof Error?e.message:''));
  }finally{
    busy=false;
    if(next>=0&&token&&localStorage.getItem(pending))schedule(next);
  }
}
let events:ReturnType<typeof stockEvents>|undefined;
let connected=false,again=false;
let lastMessage='';
function checkLive(){
  if(polling){again=true;return}
  void poll();
}
function setConnected(value:boolean){
  connected=value;
  status(lastMessage);
}
let pollTimer:ReturnType<typeof setInterval>;
let permissionsKey='';
let polling=false;
let blockedRevision:string|null=null;
function exclusive<T>(fn:()=>Promise<T>){
  return navigator.locks.request('stock-sync:'+account,{mode:'exclusive'},fn);
}
function flush(){
  const epoch=generation;
  return exclusive(async()=>{if(epoch===generation)await sendPending()});
}
async function fresh(epoch:number){
  if(Date.now()<expires)return;
  const auth=await api('/auth/v1/token?grant_type=refresh_token',{refresh_token:refresh});
  if(epoch===generation)session(auth);
}
export function mergeRemote(before:Index,local:Index,remote:Index,kind:string){
  const changes=diffRows(before,remote);
  const edits=diffRows(before,local);
  for(const key of Object.keys(changes)){
    if(!Object.hasOwn(edits,key)||JSON.stringify(edits[key])===JSON.stringify(changes[key]))continue;
    if(kind==='countSessions'&&edits[key]&&changes[key]){
      const a={...edits[key] as Row},b={...changes[key] as Row};
      delete a.updatedAt;delete b.updatedAt;
      if(JSON.stringify(a)===JSON.stringify(b))continue;
    }
    throw Error(conflict);
  }
  return changes;
}
async function pull(epoch:number){
  const previous=localStorage.getItem(base);
  const row=await readSection('main');
  if(epoch!==generation||previous!==localStorage.getItem(base))return;
  const snapshots=row.data;
  const compare=Object.fromEntries(Object.entries(snapshots.comparisons||{}).filter(([k])=>k.startsWith(sharedPrefix)));
  const readComparisons=comparisonsOnDevice;
  const initial=readComparisons();
  let comparisons:Index={};
  const names=tables.filter(t=>t!=='movementItems');
  await db.transaction('rw',[...names.map(t=>db.table(t)),meta()],async()=>{
    comparisons=mergeRemote(await meta().get('comparisons')||{},initial,compare,'comparisons');
    for(const t of names){
      const next=snapshots[t]||{};
      revive(next);
      const table=db.table(t);
      const before=await meta().get(t)||{};
      if(JSON.stringify(before)===JSON.stringify(next))continue;
      const local=indexRows(t,await table.toArray());
      const delta=mergeRemote(before,local,next,t);
      const remove=[],put=[];
      for(const [key,value] of Object.entries(delta)){
        if(value===null)remove.push(t==='products'||t==='movementDrafts'||t==='reportPrices'?key:Number(key));
        else put.push(value);
      }
      if(remove.length)await table.bulkDelete(remove);
      if(put.length)await table.bulkPut(put);
      await meta().put(next,t);
    }
    if(epoch!==generation||JSON.stringify(initial)!==JSON.stringify(readComparisons()))throw Error(conflict);
    await meta().put(compare,'comparisons');
    await meta().put(row.maxId||0,'maxId');
    await meta().put(row.revision,'revision');
  });
  if(epoch!==generation)return;
  for(const [key,value] of Object.entries(comparisons)){
    if(!key.startsWith(sharedPrefix)||localStorage.getItem(deviceKey(key))!==(initial[key]??null))continue;
    if(typeof value==='string')localStorage.setItem(deviceKey(key),value);
    else if(value===null)localStorage.removeItem(deviceKey(key));
  }
  localStorage.setItem(base,row.revision);
  if(Object.keys(comparisons).length)window.dispatchEvent(new Event('stock-comparisons'));
  if(!localStorage.getItem(pending))status('อัปเดตจาก Supabase แล้ว');
}
async function poll(){
  if(!token||!split||polling||document.hidden)return;
  const epoch=generation;
  polling=true;
  try{
    await exclusive(async()=>{
      if(epoch!==generation)return;
      await fresh(epoch);
      if(epoch!==generation)return;
      const head=await api('/rest/v1/rpc/stock_access',{});
      if(epoch!==generation)return;
      if(!head?.revision||JSON.stringify([head.role,head.branches])!==permissionsKey){
        status('สิทธิ์เปลี่ยน กรุณาเข้าสู่ระบบใหม่');
        location.reload();
        return;
      }
      if(localStorage.getItem(pending)){
        if(blockedRevision!==localStorage.getItem(pending))schedule(0);
        return;
      }
      if(head.revision!==localStorage.getItem(base))await pull(epoch);
    });
  }catch(e){
    if(epoch===generation)status(e instanceof Error&&e.message===conflict?conflict:'ยังไม่อัปเดตจาก Supabase · กำลังลองใหม่');
  }finally{polling=false;if(again){again=false;checkLive()}}
}
function online(){void poll();if(!split)schedule(0)}
function storageChange(e:StorageEvent){
  if(e.key===pending){
    if(e.newValue)schedule();
    else if(!localStorage.getItem(pending))status('อีกแท็บส่งข้อมูลแล้ว');
  }
}
function warn(event:BeforeUnloadEvent){
  if(localStorage.getItem(pending)){event.preventDefault();event.returnValue=true}
}
async function readMain(head:{split_ready?:boolean}){
  if(head?.split_ready===true){
    const row=await readSection('main');
    split=true;
    const snapshot:Record<string,unknown>=Object.fromEntries(tables.map(t=>[t,Object.values(row.data[t]||{})]));
    snapshot.comparisons=Object.fromEntries(Object.entries(row.data.comparisons||{}).filter(([k])=>k.startsWith(sharedPrefix)));
    revive(snapshot);
    return {...row,snapshot};
  }
  split=false;
  const [row]=await api(endpoint);
  row.snapshot.reportPrices??=[];
  revive(row.snapshot);
  return row;
}
export async function openCloud(email:string,password:string){
  if(!navigator.locks)throw Error('กรุณาเปิดผ่าน HTTPS หรือ localhost');
  try{
    const auth=await authenticate(email,password);
    session(auth);
    account=auth.user.id;
    const root=account===owner&&auth.user.app_metadata?.stock_role==='migration_admin';
    const profile:Profile=root?{role:'ADMIN',branches:['*'],name:'ผู้ดูแล Supabase',revision:''}:await api('/rest/v1/rpc/stock_access',{});
    if(!profile?.role||!Array.isArray(profile.branches))throw Error('บัญชีถูกปิดหรือยังไม่ได้รับสิทธิ์');
    return await exclusive(async()=>{
    const scope=userScope();
    pending=scope+'stock-pilot-unsaved';base=scope+'stock-live-base';flight=scope+'stock-live-flight';
    recordsKey=scope+'stock-records-v3';prefix=scope+'pilot-audit-count-comparison-v1-';
    selectDatabase(scope);
    const permissions=JSON.stringify([profile.role,profile.branches]);
    blockedRevision=null;
    permissionsKey=permissions;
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
        if(split&&!changed&&cached&&cached===localStorage.getItem(base)&&head.split_ready){
          await pull(generation);
        }else{
        const row=await readMain(head);
        if(localStorage.getItem(pending))throw Error(conflict);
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
        for(const [k,v] of Object.entries(snapshot.comparisons||{}))if(k.startsWith(sharedPrefix)&&typeof v==='string')localStorage.setItem(deviceKey(k),v);
        localStorage.setItem(recordsKey,split?'yes':'no');
        localStorage.setItem(base,row.revision);
        localStorage.removeItem(flight);
        }
      }
    }
    const el=document.createElement('div');
    el.id='cloud-status';el.className='btn-primary';el.setAttribute('role','status');
    el.style.cssText='position:fixed;bottom:5px;right:5px;z-index:1000;font-size:11px;pointer-events:none;max-width:90vw;white-space:normal;min-height:0;padding:4px 8px';
    document.body.append(el);
    status(localStorage.getItem(pending)?'กำลังส่งงานค้าง':'Supabase · บันทึกอัตโนมัติ');
    window.addEventListener('online',online);
    window.addEventListener('beforeunload',warn);
    if(localStorage.getItem(pending))schedule(0);
    window.addEventListener('focus',online);
    window.addEventListener('storage',storageChange);
    window.addEventListener('visibilitychange',online);
    let ticks=0;
    if(split&&typeof WebSocket!=='undefined')events=stockEvents(host,apikey,()=>token,checkLive,setConnected);
    pollTimer=setInterval(()=>{if(!connected||++ticks>=3){ticks=0;checkLive()}},5000);
    return profile;
    });
  }catch(error){closeCloud();throw error}
}
export function closeCloud(){
  generation++;
  account='';split=false;token=refresh='';
  clearTimeout(timer);
  events?.stop();events=undefined;connected=false;again=false;
  clearInterval(pollTimer);
  window.removeEventListener('focus',online);
  window.removeEventListener('storage',storageChange);
  window.removeEventListener('visibilitychange',online);
  window.removeEventListener('online',online);
  window.removeEventListener('beforeunload',warn);
  document.getElementById('cloud-status')?.remove();
}
