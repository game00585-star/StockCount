begin;
lock table public.stock_live in share row exclusive mode;
alter table public.stock_live add column if not exists split_ready boolean not null default false;
create table if not exists public.stock_records(
 owner_id uuid references auth.users(id) not null,
 kind text not null, code text not null, payload jsonb not null,
 primary key(owner_id,kind,code)
);
alter table public.stock_records enable row level security;
revoke all on public.stock_records from public,anon,authenticated;
insert into public.stock_records
select s.owner_id,k.key,case when k.key='products' then item->>'productCode' else item->>'id' end,item
from public.stock_live s cross join lateral jsonb_each(s.snapshot) k
cross join lateral jsonb_array_elements(case when k.key='comparisons' then '[]'::jsonb else k.value end) item
where not s.split_ready;
insert into public.stock_records
select s.owner_id,'comparisons',c.key,c.value from public.stock_live s
cross join lateral jsonb_each(s.snapshot->'comparisons') c where not s.split_ready;
update public.stock_live set split_ready=true,revision=gen_random_uuid(),
 snapshot=snapshot||'{"split_ready":true}'::jsonb where not split_ready;
revoke execute on function public.stock_save(uuid,uuid,jsonb) from authenticated;
create or replace function public.stock_read_v3(section text, imports jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if (auth.jwt()->'app_metadata'->>'stock_role') is distinct from 'migration_admin' then raise exception 'Forbidden'; end if;
 return (select jsonb_build_object('revision',s.revision,'maxId',(select max(code::bigint) from public.stock_records where owner_id=s.owner_id and kind='movementItems'),'data',coalesce((
   select jsonb_object_agg(kind,items) from (
     select kind,jsonb_object_agg(code,case when section='main' and kind='damagedCounts' and payload->>'photoDataUrl' like 'data:%' then jsonb_set(payload,'{photoDataUrl}',to_jsonb('legacy:'||code)) else payload end) items from public.stock_records r
     where r.owner_id=s.owner_id and
       ((section='main' and kind<>'movementItems') or
        (section='photos' and kind='damagedCounts' and imports @> jsonb_build_array(payload->'id')) or
        (section='movement' and kind='movementItems' and (imports is null or imports @> jsonb_build_array(payload->'movementImportId'))))
     group by kind
   ) grouped
 ),'{}'::jsonb)) from public.stock_live s where s.owner_id=auth.uid() and s.split_ready);
end $$;
create or replace function public.stock_patch_v3(base uuid,mutation uuid,changes jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare rev uuid; t record; r record;
begin
 if (auth.jwt()->'app_metadata'->>'stock_role') is distinct from 'migration_admin' then raise exception 'Forbidden'; end if;
 select revision into strict rev from public.stock_live where owner_id=auth.uid() and split_ready for update;
 if rev=mutation then return rev; end if;
 if rev is distinct from base then return null; end if;
 for t in select * from jsonb_each(changes) loop
   if t.key not in ('products','allowanceImports','movementImports','movementItems','countSessions','countSessionItems','countTransactions','damagedCounts','movementDrafts','comparisons') then raise exception 'Invalid kind'; end if;
   for r in select * from jsonb_each(t.value) loop
     if r.value='null'::jsonb then
       delete from public.stock_records where owner_id=auth.uid() and kind=t.key and code=r.key;
     else
       if t.key<>'comparisons' and (case when t.key='products' then r.value->>'productCode' else r.value->>'id' end) is distinct from r.key then raise exception 'Invalid code'; end if;
       insert into public.stock_records values(auth.uid(),t.key,r.key,r.value)
       on conflict(owner_id,kind,code) do update set payload=excluded.payload;
     end if;
   end loop;
 end loop;
 update public.stock_live set revision=mutation,updated_at=now() where owner_id=auth.uid();
 return mutation;
end $$;
revoke all on function public.stock_read_v3(text,jsonb),public.stock_patch_v3(uuid,uuid,jsonb) from public,anon;
grant execute on function public.stock_read_v3(text,jsonb),public.stock_patch_v3(uuid,uuid,jsonb) to authenticated;
insert into storage.buckets(id,name,public,allowed_mime_types) values('stock-photos','stock-photos',false,array['image/webp','image/jpeg','image/png']) on conflict(id) do nothing;
drop policy if exists stock_photo_read on storage.objects;
drop policy if exists stock_photo_add on storage.objects;
create policy stock_photo_read on storage.objects for select to authenticated using (bucket_id='stock-photos' and (storage.foldername(name))[1]=auth.uid()::text and auth.jwt()->'app_metadata'->>'stock_role'='migration_admin');
create policy stock_photo_add on storage.objects for insert to authenticated with check (bucket_id='stock-photos' and (storage.foldername(name))[1]=auth.uid()::text and auth.jwt()->'app_metadata'->>'stock_role'='migration_admin');
commit;
select kind,count(*) from public.stock_records group by kind order by kind;
