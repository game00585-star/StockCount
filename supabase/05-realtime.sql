begin;
create or replace function public.stock_events_enabled() returns boolean
language sql stable security definer set search_path='' as $$
 select stock_private.profile() is not null
$$;
revoke all on function public.stock_events_enabled() from public,anon;
grant execute on function public.stock_events_enabled() to authenticated;
drop policy if exists stock_event_reader on realtime.messages;
create policy stock_event_reader on realtime.messages for select to authenticated
 using (extension='broadcast' and realtime.topic()='stock-updates-v1'
 and (select public.stock_events_enabled()));
create or replace function stock_private.notify_stock() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform realtime.send('{}'::jsonb,'changed','stock-updates-v1',true);
 return new;
exception when others then
 raise warning 'Stock notification failed: %',SQLSTATE;
 return new;
end $$;
revoke all on function stock_private.notify_stock() from public,anon,authenticated;
drop trigger if exists stock_revision_event on public.stock_live;
create trigger stock_revision_event after update of revision on public.stock_live
 for each row when (old.revision is distinct from new.revision)
 execute function stock_private.notify_stock();
create or replace function stock_private.allowed(p jsonb,k text,v jsonb) returns boolean language sql stable security definer set search_path='' as $$
 select case when p->>'role' in ('ADMIN','AUDITOR') then true
 when p->>'role'='USER' then case
 when k='products' then true
 when k='countSessions' then (p->'branches') ? (v->>'branchName')
 when k in ('countTransactions','countSessionItems','damagedCounts','reportPrices') then exists(
 select 1 from public.stock_records s where s.owner_id=stock_private.owner_id() and s.kind='countSessions'
 and s.code=v->>'sessionId' and (p->'branches') ? (s.payload->>'branchName'))
 else false end else false end
$$;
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
   if t.key not in ('products','allowanceImports','movementImports','movementItems','countSessions','countSessionItems','countTransactions','damagedCounts','movementDrafts','comparisons','reportPrices') then raise exception 'Invalid kind'; end if;
   for r in select * from jsonb_each(t.value) loop
     select payload into prev from public.stock_records where owner_id=stock_private.owner_id() and kind=t.key and code=r.key;
     if t.key='reportPrices' and (
       jsonb_typeof(r.value->'price') is distinct from 'string'
       or (r.value->>'price') !~ '^([0-9]{1,12}([.][0-9]{1,2})?)?$'
       or r.key is distinct from ((r.value->>'sessionId')||':'||(r.value->>'productCode'))
       or not exists(select 1 from public.stock_records s where s.owner_id=stock_private.owner_id()
         and s.kind='countSessions' and s.code=r.value->>'sessionId')
     ) then raise exception 'Invalid price'; end if;
     if p->>'role'='USER' then
       if t.key='countSessions' then
         if prev is null or not coalesce(stock_private.allowed(p,t.key,prev),false) or prev->>'status'<>'ACTIVE'
          or jsonb_typeof(r.value)<>'object' or (prev-'updatedAt')<>(r.value-'updatedAt') then raise exception 'Session denied'; end if;
       elsif t.key in ('countSessionItems','countTransactions','damagedCounts','reportPrices') then
         if prev is not null and not stock_private.allowed(p,t.key,prev) then raise exception 'Branch denied'; end if;
         if prev is not null and t.key<>'reportPrices' and not (t.key='damagedCounts' and r.value='null'::jsonb and prev->>'stockAuthor'=auth.uid()::text) then raise exception 'Edit denied'; end if;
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
commit;
