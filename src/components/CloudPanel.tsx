import {useEffect,useState} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '../db/database';
import {cloudFile,health,listCloudFiles,retryCloud,loadPictures} from '../services/supabaseSync';
import {auditRepository} from '../services/auditRepository';
import {backupText,createBackupDocument} from '../services/backupService';

export function CloudFiles({folder}:{folder:string}){
 const [files,setFiles]=useState<{name:string;created_at:string}[]>([]);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 async function run(action:()=>Promise<void>){
   setBusy(true);setMessage('');
   try{await action()}catch(e){setMessage(e instanceof Error?e.message:'โหลดไม่สำเร็จ')}finally{setBusy(false)}
 }
 const refresh=async()=>{setFiles(await listCloudFiles(folder))};
 const backup=async()=>{
   if(health().waiting.length)throw Error('รอให้ซิงก์เสร็จก่อนสำรอง');
   const doc=await createBackupDocument();
   if(doc.missingPhotos)throw Error('รูปยังขาด '+doc.missingPhotos+' รูป · ใช้สำรองในเครื่องเพื่อเก็บส่วนที่อ่านได้');
   const blob=new Blob([backupText(doc)],{type:'application/json'});
   if(blob.size>100*1024*1024)throw Error('เกินขนาดที่ระบบกู้คืนได้');
   await cloudFile(folder,Date.now()+'-'+crypto.randomUUID()+'.json',blob);
   await refresh();setMessage('สำรองออนไลน์แล้ว');
 };
 return <section className="panel mt-4">
   <h3 className="section-title">{folder==='backup'?'สำรองออนไลน์ · ผู้ดูแล':'รายงานออนไลน์ของรอบนี้'}</h3>
   <button className="btn-secondary" disabled={busy} onClick={()=>void run(refresh)}>ดู 100 ไฟล์ล่าสุด</button>
   {folder==='backup'&&<button className="btn-primary" disabled={busy} onClick={()=>void run(backup)}>สำรองขึ้น Supabase</button>}
   <p role="status">{busy?'กำลังเชื่อมต่อ…':message}</p>
   {files.map(f=><div key={f.name}><button className="btn-secondary" disabled={busy} onClick={()=>void run(async()=>{
      const blob=await cloudFile(folder,f.name);
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=f.name;a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),10000);
   })}>ดาวน์โหลด · {new Date(f.created_at).toLocaleString('th-TH')} · {f.name.split('-')[0]}</button></div>)}
 </section>;
}
export function CloudPanel(){
 const [info,update]=useState(health);
 const trash=useLiveQuery(()=>db.countSessions.where('status').equals('TRASH').toArray(),[])||[];
 useEffect(()=>{const t=setInterval(()=>update(health()),1500);return ()=>clearInterval(t)},[]);
 return <>
  <section className="panel"><h2 className="section-title">สถานะการซิงก์</h2>
  <p>{!info.online?'ออฟไลน์':info.connected?'Realtime เชื่อมต่อแล้ว':'รอตรวจการเชื่อมต่อ'} · {info.message}</p>
  <p>กลุ่มที่รอส่ง: {info.waiting.join(', ')||'ไม่มี'} {info.blocked?'พบข้อมูลชนกัน':''}</p>
  <button className="btn-secondary" onClick={retryCloud}>ตรวจและลองส่งอีกครั้ง</button></section>
  <CloudFiles folder="backup"/>
  <section className="panel mt-4"><h2 className="section-title">ถังขยะรอบนับ · เก็บอย่างน้อย 30 วัน</h2>
  {!trash.length&&<p>ไม่มีรอบในถังขยะ</p>}
  {trash.map(s=><div key={s.id}>{s.branchName} · {s.sessionNumber} · {s.archivedAt?.toLocaleString('th-TH')}
    <button className="btn-secondary" onClick={()=>void auditRepository.restoreSession(s.id!).catch(e=>alert(e.message))}>กู้คืนรอบ</button></div>)}</section>
 </>;
}
export function HistoricPhotos({id}:{id:number}){
 const raw=useLiveQuery(()=>db.damagedCounts.where('sessionId').equals(id).toArray(),[id]);
 const [shown,setShown]=useState(false);
 const [page,setPage]=useState(0);
 const [photos,setPhotos]=useState<typeof raw>();
 useEffect(()=>{
   let active=true;
   if(shown&&raw)void loadPictures(raw.slice(page*8,page*8+8)).then(rows=>{if(active)setPhotos(rows)}).catch(()=>{if(active)setPhotos([])});
   return ()=>{active=false};
 },[raw,shown,page]);
 return <section className="mt-4">
 <button className="btn-secondary" onClick={()=>{setPhotos(undefined);setShown(!shown)}}>{shown?'ซ่อน':'ดู'}รูปสินค้าเสื่อม ({raw?.length||0})</button>
 {shown&&<><button disabled={!page} onClick={()=>{setPhotos(undefined);setPage(page-1)}}>ก่อนหน้า</button> · <button disabled={(page+1)*8>=(raw?.length||0)} onClick={()=>{setPhotos(undefined);setPage(page+1)}}>ถัดไป</button>
 <div className="grid grid-cols-2 gap-3">{photos?.map(r=><figure key={r.id}>{r.photoDataUrl?<img loading="lazy" alt={r.productNameSnapshot} src={r.photoDataUrl}/>:<p>โหลดภาพไม่ได้</p>}<figcaption>{r.productNameSnapshot} · {r.signedQuantity} {r.unitSnapshot} · {r.countedBy}</figcaption></figure>)}</div></>}
 </section>;
}
