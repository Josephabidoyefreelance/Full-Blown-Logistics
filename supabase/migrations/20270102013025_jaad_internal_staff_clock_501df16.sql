-- Review-only additive service role RPC. Does not change customer workspaces.
begin;
set local lock_timeout='5s';
create or replace function public.jaad_close_suspended_internal_clocks_v1(p_user uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare c uuid; t timestamptz; n integer;
begin
 select cfg.crm_company_id into c from public.jaad_platform_config cfg
 join public.companies co on co.id=cfg.crm_company_id and co.company_kind='internal'
 join public.profiles p on p.company_id=co.id and p.id=p_user and p.status='Suspended'
 where cfg.singleton;
 if c is null then raise exception 'Internal suspended staff required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(c::text||':'||p_user::text,0));
 t:=clock_timestamp();
 update public.clock_entries set
  clock_out=greatest(clock_in,t), paused_seconds=coalesce(paused_seconds,0)+case when paused_at is null then 0 else greatest(0,floor(extract(epoch from (t-paused_at))))::bigint end,
  idle_seconds=coalesce(idle_seconds,0)+case when paused_at is null then 0 else greatest(0,floor(extract(epoch from (t-paused_at))))::bigint end,
  paused_at=null,pause_reason=null,
  notes=left(concat_ws(E'\n',nullif(notes,''),'Automatically clocked out: account suspended.'),2000)
 where company_id=c and user_id=p_user and clock_out is null;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function public.jaad_close_suspended_internal_clocks_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.jaad_close_suspended_internal_clocks_v1(uuid) to service_role;
commit;
