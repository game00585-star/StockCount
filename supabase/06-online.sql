-- Apply after 05-realtime.sql. Private, append-only files, no public URLs.
begin;
insert into storage.buckets(id,name,public) values('stock-files','stock-files',false)
on conflict(id) do update set public=false;
create or replace function public.stock_file_access(path text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare p jsonb:=stock_private.profile(); parts text[]:=storage.foldername(path);
begin
 if p is null or array_length(parts,1) is distinct from 2 or parts[1]<>stock_private.owner_id()::text then return false; end if;
 if parts[2]='backup' then return p->>'role'='ADMIN'; end if;
 return exists(select 1 from public.stock_records s where s.owner_id=stock_private.owner_id()
   and s.kind='countSessions' and s.code=parts[2] and stock_private.allowed(p,s.kind,s.payload));
end $$;
revoke all on function public.stock_file_access(text) from public,anon;
grant execute on function public.stock_file_access(text) to authenticated;
drop policy if exists stock_files_select on storage.objects;
drop policy if exists stock_files_insert on storage.objects;
create policy stock_files_select on storage.objects for select to authenticated
 using(bucket_id='stock-files' and public.stock_file_access(name));
create policy stock_files_insert on storage.objects for insert to authenticated
 with check(bucket_id='stock-files' and public.stock_file_access(name));
create table if not exists stock_private.audit_log(
 id bigint generated always as identity primary key,
 changed_at timestamptz not null default now(), actor uuid, kind text, code text, action text,
 owner_id uuid, previous jsonb
);
revoke all on stock_private.audit_log from public,anon,authenticated;
create or replace function stock_private.log_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into stock_private.audit_log(actor,kind,code,action,owner_id,previous)
 values(auth.uid(),coalesce(new.kind,old.kind),coalesce(new.code,old.code),tg_op,coalesce(new.owner_id,old.owner_id),
 case when tg_op='DELETE' or old.kind in ('countSessions','reportPrices','damagedCounts') then old.payload end);
 return null;
end $$;
revoke all on function stock_private.log_change() from public,anon,authenticated;
drop trigger if exists stock_change_history on public.stock_records;
create trigger stock_change_history after insert or update or delete on public.stock_records
 for each row execute function stock_private.log_change();
commit;
