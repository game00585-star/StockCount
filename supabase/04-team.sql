begin;
create schema if not exists stock_private;
revoke all on schema stock_private from public;
create or replace function stock_private.owner_id() returns uuid language sql immutable as
$$select 'dde14e3b-81ea-4b45-9ed7-c80ac3a490a5'::uuid$$;
create or replace function stock_private.profile() returns jsonb language sql stable security definer set search_path='' as $$
 select case when id=stock_private.owner_id() and raw_app_meta_data->>'stock_role'='migration_admin'
 then jsonb_build_object('role','ADMIN','name','ผู้ดูแล Supabase','branches',jsonb_build_array('*'))
 when raw_app_meta_data->>'stock_owner'=stock_private.owner_id()::text
 and raw_app_meta_data->>'stock_role' in ('ADMIN','AUDITOR','USER') and raw_app_meta_data->'stock_active'='true'::jsonb
 then jsonb_build_object('role',raw_app_meta_data->>'stock_role','name',raw_app_meta_data->>'stock_name',
 'branches',case when raw_app_meta_data->>'stock_role'='USER' then raw_app_meta_data->'stock_branches' else jsonb_build_array('*') end) end
 from auth.users where id=auth.uid() and (banned_until is null or banned_until<=now()) and deleted_at is null
$$;
create or replace function public.stock_access() returns jsonb language sql stable security definer set search_path='' as $$
 select stock_private.profile()||jsonb_build_object('revision',revision) from public.stock_live
 where owner_id=stock_private.owner_id() and split_ready
$$;
create or replace function stock_private.allowed(p jsonb,k text,v jsonb) returns boolean language sql stable security definer set search_path='' as $$
 select case when p->>'role' in ('ADMIN','AUDITOR') then true
 when p->>'role'='USER' then case
 when k='products' then true
 when k='countSessions' then (p->'branches') ? (v->>'branchName')
 when k in ('countTransactions','countSessionItems','damagedCounts') then exists(
 select 1 from public.stock_records s where s.owner_id=stock_private.owner_id() and s.kind='countSessions'
 and s.code=v->>'sessionId' and (p->'branches') ? (s.payload->>'branchName'))
 else false end else false end
$$;
create or replace function public.stock_photo_allowed(path text,writing boolean) returns boolean language plpgsql stable security definer set search_path='' as $$
declare p jsonb:=stock_private.profile();
begin
 if p is null or split_part(path,'/',1)<>stock_private.owner_id()::text then return false; end if;
 if writing then return split_part(path,'/',2)=auth.uid()::text or auth.uid()=stock_private.owner_id(); end if;
 return exists(select 1 from public.stock_records r where r.owner_id=stock_private.owner_id() and kind='damagedCounts'
 and payload->>'photoDataUrl'='storage:'||path and stock_private.allowed(p,kind,payload));
end $$;
drop policy if exists stock_photo_read on storage.objects;
drop policy if exists stock_photo_add on storage.objects;
create policy stock_photo_read on storage.objects for select to authenticated using(bucket_id='stock-photos' and public.stock_photo_allowed(name,false));
create policy stock_photo_add on storage.objects for insert to authenticated with check(bucket_id='stock-photos' and public.stock_photo_allowed(name,true));
create or replace function public.stock_read_v3(section text, imports jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p jsonb:=stock_private.profile();
begin
 if p is null then raise exception 'Forbidden'; end if;
 return (select jsonb_build_object('revision',s.revision,'maxId',(select max(code::bigint) from public.stock_records where owner_id=s.owner_id and kind='movementItems'),'data',coalesce((
   select jsonb_object_agg(kind,items) from (
     select kind,jsonb_object_agg(code,case when section='main' and kind='damagedCounts' and payload->>'photoDataUrl' like 'data:%' then jsonb_set(payload,'{photoDataUrl}',to_jsonb('legacy:'||code)) else payload end) items from public.stock_records r
     where r.owner_id=s.owner_id and stock_private.allowed(p,kind,payload) and
       ((section='main' and kind<>'movementItems') or
        (section='photos' and kind='damagedCounts' and imports @> jsonb_build_array(payload->'id')) or
        (section='movement' and kind='movementItems' and (imports is null or imports @> jsonb_build_array(payload->'movementImportId'))))
     group by kind
   ) grouped
 ),'{}'::jsonb)) from public.stock_live s where s.owner_id=stock_private.owner_id() and s.split_ready);
end $$;
create or replace function public.stock_patch_v3(base uuid,mutation uuid,changes jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare p jsonb:=stock_private.profile(); prev jsonb; rev uuid; t record; r record;
begin
 if p is null then raise exception 'Forbidden'; end if;
 select revision into strict rev from public.stock_live where owner_id=stock_private.owner_id() and split_ready for update;
 if mutation is null or mutation=base or jsonb_typeof(changes) is distinct from 'object' then raise exception 'Invalid request'; end if;
 if rev=mutation then return rev; end if;
 if rev is distinct from base then return null; end if;
 for t in select * from jsonb_each(changes) loop
   if t.key not in ('products','allowanceImports','movementImports','movementItems','countSessions','countSessionItems','countTransactions','damagedCounts','movementDrafts','comparisons') then raise exception 'Invalid kind'; end if;
   for r in select * from jsonb_each(t.value) loop
     select payload into prev from public.stock_records where owner_id=stock_private.owner_id() and kind=t.key and code=r.key;
     if p->>'role'='USER' then
       if t.key='countSessions' then
         if prev is null or not coalesce(stock_private.allowed(p,t.key,prev),false) or prev->>'status'<>'ACTIVE'
          or jsonb_typeof(r.value)<>'object' or (prev-'updatedAt')<>(r.value-'updatedAt') then raise exception 'Session denied'; end if;
       elsif t.key in ('countSessionItems','countTransactions','damagedCounts') then
         if prev is not null and not stock_private.allowed(p,t.key,prev) then raise exception 'Branch denied'; end if;
         if prev is not null and not (t.key='damagedCounts' and r.value='null'::jsonb and prev->>'stockAuthor'=auth.uid()::text) then raise exception 'Edit denied'; end if;
         if not exists(select 1 from public.stock_records s where s.owner_id=stock_private.owner_id() and s.kind='countSessions'
            and s.code=coalesce(r.value->>'sessionId',prev->>'sessionId') and s.payload->>'status'='ACTIVE'
            and stock_private.allowed(p,s.kind,s.payload)) then raise exception 'Branch denied'; end if;
       else raise exception 'Action denied'; end if;
     end if;
     if t.key='damagedCounts' and r.value<>'null'::jsonb and p->>'role'='USER' and
       (r.value->>'stockAuthor' is distinct from auth.uid()::text or
        not coalesce(r.value->>'photoDataUrl' like 'storage:'||stock_private.owner_id()::text||'/'||auth.uid()::text||'/%',false))
        then raise exception 'Photo denied'; end if;
     if r.value='null'::jsonb then
       delete from public.stock_records where owner_id=stock_private.owner_id() and kind=t.key and code=r.key;
     else
       if t.key<>'comparisons' and (case when t.key='products' then r.value->>'productCode' else r.value->>'id' end) is distinct from r.key then raise exception 'Invalid code'; end if;
       insert into public.stock_records values(stock_private.owner_id(),t.key,r.key,r.value)
       on conflict(owner_id,kind,code) do update set payload=excluded.payload;
     end if;
   end loop;
 end loop;
 update public.stock_live set revision=mutation,updated_at=now() where owner_id=stock_private.owner_id();
 return mutation;
end $$;
revoke all on all functions in schema stock_private from public,anon,authenticated;
revoke all on function public.stock_access(),public.stock_photo_allowed(text,boolean) from public,anon;
grant execute on function public.stock_access(),public.stock_photo_allowed(text,boolean) to authenticated;
commit;
