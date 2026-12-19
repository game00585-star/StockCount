const host='https://tcnxnbjbjcvdlmluefmv.supabase.co/auth/v1';
const owner='dde14e3b-81ea-4b45-9ed7-c80ac3a490a5';
export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  const fail=(status,error)=>res.status(status).json({error});
  const key=process.env.SUPABASE_SECRET_KEY;
  if(!key)return fail(503,'ยังไม่ได้ตั้ง SUPABASE_SECRET_KEY ใน Vercel');
  if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return fail(405,'Invalid request');
  if(!/^Bearer [^ ]+$/.test(req.headers.authorization||''))return fail(401,'กรุณาเข้าสู่ระบบ');
  async function call(path,method='GET',data){
    const headers={apikey:key,'Content-Type':'application/json'};
    if(path==='/user')headers.Authorization=req.headers.authorization;
    else if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
    const response=await fetch(host+path,{method,headers,body:data?JSON.stringify(data):undefined,redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error(String(response.status));
    return response.json();
  }
  const isOwner=u=>u.id===owner&&u.app_metadata?.stock_role==='migration_admin';
  const member=u=>u.app_metadata?.stock_owner===owner;
  const active=u=>!u.banned_until||Date.parse(u.banned_until)<=Date.now();
  try{
    const actor=await call('/user');
    if(!isOwner(actor)&&!(member(actor)&&actor.app_metadata.stock_role==='ADMIN'&&actor.app_metadata.stock_active===true))return fail(403,'เฉพาะผู้ดูแล');
    const {action,id,email,password,displayName,role,branches,enabled}=req.body||{};
    if(action==='list'){
      const users=[];
      for(let page=1;page<=50;page++){
        const result=await call('/admin/users?page='+page+'&per_page=100');
        for(const u of result.users){
          if(!isOwner(u)&&!member(u))continue;
          const m=u.app_metadata;
          users.push({id:u.id,email:u.email,displayName:m.stock_name||u.email,role:isOwner(u)?'ADMIN':m.stock_role,
            branches:m.stock_branches||[],enabled:isOwner(u)||(active(u)&&m.stock_active===true),
            last:u.last_sign_in_at,locked:u.id===actor.id||u.id===owner});
        }
        if(result.users.length<100)break;
      }
      return res.json({users});
    }
    if(!['create','edit','reset','toggle'].includes(action))return fail(400,'Unknown action');
    let old;
    if(action!=='create'){
      if(typeof id!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(id)||id===owner||id===actor.id)return fail(403,'บัญชีนี้ถูกป้องกัน');
      old=await call('/admin/users/'+id);
      if(!member(old))return fail(403,'บัญชีนอกระบบ');
    }
    const payload={};
    if(action==='reset'||action==='create'){
      if(typeof password!=='string'||password.length<12||password.length>128)return fail(400,'ใช้รหัสผ่าน 12–128 ตัวอักษร');
      payload.password=password;
    }
    if(action==='toggle'){
      if(typeof enabled!=='boolean')return fail(400,'Invalid status');
      payload.ban_duration=enabled?'none':'876000h';
      payload.app_metadata={stock_active:enabled};
    }
    if(action==='edit'||action==='create'){
      if(!['ADMIN','AUDITOR','USER'].includes(role)||typeof displayName!=='string'||!displayName.trim()||displayName.length>100)return fail(400,'ตรวจชื่อและสิทธิ์');
      if(role==='USER'&&(!Array.isArray(branches)||!branches.length||branches.length>200||branches.some(b=>typeof b!=='string'||!b.trim()||b.includes('*')||b.length>150)))return fail(400,'กรุณาเลือกสาขา');
      payload.app_metadata={stock_owner:owner,stock_name:displayName.trim(),stock_role:role,stock_branches:role==='USER'?[...new Set(branches.map(b=>b.trim()))]:[],stock_active:old?old.app_metadata.stock_active===true:true};
      if(!old){
        if(typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email))return fail(400,'อีเมลไม่ถูกต้อง');
        payload.email=email.trim();payload.email_confirm=true;
      }
    }
    await call(old?'/admin/users/'+id:'/admin/users',old?'PUT':'POST',payload);
    return res.json({ok:true});
  }catch(e){
    return fail(e.message==='401'?401:400,e.message==='422'?'ตรวจอีเมลซ้ำหรือข้อกำหนดรหัสผ่าน':'ติดต่อ Supabase Auth ไม่สำเร็จ กรุณาตรวจสิทธิ์และเข้าสู่ระบบใหม่');
  }
}
