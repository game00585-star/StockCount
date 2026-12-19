import {useState,useEffect} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '../db/database';
import {manageUsers} from '../services/supabaseSync';
import {getCurrentUser} from '../services/authService';

const roles={USER:'พนักงานสาขา',AUDITOR:'ผู้ตรวจสอบ',ADMIN:'ผู้ดูแลระบบ'};
type Member={id:string;displayName:string;email:string;role:keyof typeof roles;branches:string[];enabled:boolean;locked:boolean;last?:string};
const empty:Member={id:'',displayName:'',email:'',role:'USER',branches:[],enabled:true,locked:false};
export default function UserManagementPage(){
  const [users,setUsers]=useState<Member[]>([]);
  const [form,setForm]=useState(empty);
  const [password,setPassword]=useState('');
  const [reset,setReset]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [query,setQuery]=useState('');
  const sessions=useLiveQuery(()=>db.countSessions.toArray(),[])||[];
  const branches=Array.from(new Set([...sessions.map(s=>s.branchName),...form.branches])).sort();
  const admin=getCurrentUser()?.role==='ADMIN';
  function edit(user=empty,resetMode=false){
    setForm(user);setReset(resetMode);setPassword('');
    window.scrollTo({top:0,behavior:'smooth'});
  }
  async function run(action:string,user=form){
    if(!admin||busy)return;
    setBusy(true);setMessage('');
    try{
      if(action!=='list'){
        await manageUsers({action,id:user.id,email:user.email.trim(),displayName:user.displayName,role:user.role,branches:user.branches,
          password:['create','reset'].includes(action)?password:undefined,enabled:!user.enabled});
        edit();setMessage('บันทึกแล้ว · ให้ผู้ใช้เข้าสู่ระบบใหม่เพื่อรับสิทธิ์ล่าสุด');
      }
      setUsers((await manageUsers({action:'list'})).users);
    }catch(e){setMessage(e instanceof Error?e.message:'ทำรายการไม่สำเร็จ')}
    finally{setBusy(false)}
  }
  useEffect(()=>{void run('list')},[]);
  if(!admin)return null;
  return <div className="space-y-5">
    <header><p className="eyebrow">AUDIT WORKSPACE</p><h1 className="text-3xl font-black">จัดการผู้ใช้งาน</h1></header>
    {message&&<p className="notice" role="status">{message}</p>}
    <form className="panel grid gap-4" onSubmit={e=>{e.preventDefault();void run(reset?'reset':form.id?'edit':'create')}}>
      <h2 className="section-title">{reset?'ตั้งรหัสผ่านใหม่':form.id?'แก้ไขผู้ใช้งาน':'เพิ่มผู้ใช้งาน'}</h2>
      <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
        <label>อีเมล<input name="email" className="input mt-1" type="email" disabled={!!form.id} required value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label>
        {!reset&&<><label>ชื่อที่แสดง<input name="displayName" className="input mt-1" maxLength={100} required value={form.displayName} onChange={e=>setForm({...form,displayName:e.target.value})}/></label>
        <label>สิทธิ์<select name="role" className="input mt-1" value={form.role} onChange={e=>setForm({...form,role:e.target.value as Member['role']})}>
          {Object.entries(roles).map(([code,name])=><option key={code} value={code}>{name}</option>)}</select></label></>}
        {(!form.id||reset)&&<label>รหัสผ่านใหม่ (12–128 ตัวอักษร)<input className="input mt-1" name="new-password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label>}
        {!reset&&<div className="md:col-span-2">{form.role==='USER'?<>
          <b>เลือกสาขาที่เข้าถึงได้</b><div className="mt-2 flex flex-wrap gap-3">
          {!branches.length&&'กรุณาสร้างสาขาก่อน'}
          {branches.map(b=><label key={b} className="rounded-xl border border-rose-100 p-3"><input type="checkbox" checked={form.branches.includes(b)} onChange={e=>setForm({...form,branches:e.target.checked?[...form.branches,b]:form.branches.filter(v=>v!==b)})}/> {b}</label>)}</div></>:form.role==='ADMIN'?'ทุกสาขา · จัดการบัญชีและกู้คืนข้อมูลได้':'ทุกสาขา · ไม่มีสิทธิ์จัดการบัญชีหรือสำรองและกู้คืน'}</div>}
      </fieldset>
      <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy||(!reset&&form.role==='USER'&&!form.branches.length)}>{busy?'กำลังดำเนินการ…':form.id?'บันทึกการเปลี่ยนแปลง':'เพิ่มผู้ใช้'}</button>
      {form.id&&<button className="btn-secondary" type="button" onClick={()=>edit()}>ยกเลิก</button>}</div>
    </form>
    <section className="panel space-y-4">
      <h2 className="section-title">บัญชีผู้ใช้ ({users.length})</h2>
      <input className="input" type="search" name="search" placeholder="ค้นหาชื่อหรืออีเมล" value={query} onChange={e=>setQuery(e.target.value)}/>
      {users.filter(u=>(u.displayName+' '+u.email).toLowerCase().includes(query.trim().toLowerCase())).map(u=>
        <article key={u.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-rose-100 pt-4">
          <div className="min-w-0 break-words"><b>{u.displayName} · {u.enabled?'เปิดใช้งาน':'ปิดใช้งาน'}</b>
          <p>{u.email}</p><p>{roles[u.role]} · {u.role==='USER'?u.branches.join(', '):'ทุกสาขา'}</p>
          <small>เข้าสู่ระบบล่าสุด: {u.last?new Date(u.last).toLocaleString('th-TH'):'ยังไม่เคยเข้าสู่ระบบ'}</small></div>
          {!u.locked&&<div className="flex flex-wrap gap-2">
            <button className="btn-secondary" disabled={busy} onClick={()=>edit(u)}>แก้ไข</button>
            <button className="btn-secondary" disabled={busy} onClick={()=>edit(u,true)}>ตั้งรหัสใหม่</button>
            <button className="btn-danger-outline" disabled={busy} onClick={()=>{if(confirm((u.enabled?'ปิด':'เปิด')+'บัญชี '+u.email+'?'))void run('toggle',u)}}>{u.enabled?'ปิดบัญชี':'เปิดบัญชี'}</button>
          </div>}
        </article>)}
    </section>
  </div>;
}
