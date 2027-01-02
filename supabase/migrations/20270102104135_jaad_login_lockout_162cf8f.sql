-- Additive only. Install before deploying the application handler.
-- Account and IP counters are shared by the two verified password-login portals,
-- but contain no workspace IDs, raw email, raw IP, password or session data.
begin;
set local lock_timeout = '5s';
create schema jaad_login_guard;
revoke all on schema jaad_login_guard from public,anon,authenticated;
grant usage on schema jaad_login_guard to service_role;

create table jaad_login_guard.ip_budget (
  digest text primary key check(digest ~ '^[a-f0-9]{64}$'),
  attempts timestamptz[] not null default '{}' check(cardinality(attempts)<=60),
  touched_at timestamptz not null default clock_timestamp()
);
create table jaad_login_guard.account_budget (
  digest text primary key check(digest ~ '^[a-f0-9]{64}$'),
  generation uuid not null default gen_random_uuid(),
  attempts integer not null default 0 check(attempts between 0 and 5),
  window_until timestamptz not null,
  locked_until timestamptz,
  touched_at timestamptz not null default clock_timestamp()
);
create index jaad_login_ip_expiry on jaad_login_guard.ip_budget(touched_at);
create index jaad_login_account_expiry on jaad_login_guard.account_budget(touched_at);
alter table jaad_login_guard.ip_budget enable row level security;
alter table jaad_login_guard.ip_budget force row level security;
alter table jaad_login_guard.account_budget enable row level security;
alter table jaad_login_guard.account_budget force row level security;
revoke all on all tables in schema jaad_login_guard from public,anon,authenticated;
grant select,insert,update,delete on all tables in schema jaad_login_guard to service_role;

-- Strict rolling 10-minute IP budget. Consume before CAPTCHA verification.
-- Includes both begin and complete requests, regardless of credential outcome.
create function public.jaad_login_ip_reserve_v1(p_digest text)
returns integer language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz; v_attempts timestamptz[];
begin
  if p_digest is null or p_digest !~ '^[a-f0-9]{64}$' then raise exception 'Invalid login key'; end if;
  insert into jaad_login_guard.ip_budget(digest) values(p_digest) on conflict do nothing;
  select attempts into strict v_attempts from jaad_login_guard.ip_budget where digest=p_digest for update;
  v_now:=clock_timestamp();
  select coalesce(array_agg(x order by x),'{}') into v_attempts
    from unnest(v_attempts) as x where x>v_now-interval '10 minutes';
  if cardinality(v_attempts)>=60 then
    return greatest(1,ceil(extract(epoch from (v_attempts[1]+interval '10 minutes'-v_now)))::integer);
  end if;
  update jaad_login_guard.ip_budget set attempts=array_append(v_attempts,v_now),touched_at=v_now where digest=p_digest;

  -- Bounded, opportunistic cleanup of inactive pseudonymous records. No cron,
  -- extensions or background jobs required. Skip busy rows; never delete live counters.
  if random()<0.1 then
    delete from jaad_login_guard.ip_budget b where b.digest in
      (select d.digest from jaad_login_guard.ip_budget d
       where d.touched_at<v_now-interval '24 hours' order by d.touched_at limit 100 for update skip locked);
    delete from jaad_login_guard.account_budget b where b.digest in
      (select d.digest from jaad_login_guard.account_budget d
       where d.touched_at<v_now-interval '24 hours' order by d.touched_at limit 100 for update skip locked);
  end if;
  return 0;
end $$;

-- Reserve BEFORE checking the password, so simultaneous requests cannot exceed
-- the threshold. The fifth admission starts a bounded 15-minute lock; successful
-- password authentication (including the fifth try) clears that generation.
-- Denied requests cannot extend it. Unknown accounts use exactly the same counter.
create function public.jaad_login_account_reserve_v1(p_digest text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz; v_row jaad_login_guard.account_budget%rowtype;
begin
  if p_digest is null or p_digest !~ '^[a-f0-9]{64}$' then raise exception 'Invalid login key'; end if;
  insert into jaad_login_guard.account_budget(digest,window_until)
    values(p_digest,clock_timestamp()+interval '15 minutes') on conflict do nothing;
  select * into strict v_row from jaad_login_guard.account_budget where digest=p_digest for update;
  v_now:=clock_timestamp();
  if v_row.locked_until>v_now then
    return jsonb_build_object('retry_after',greatest(1,ceil(extract(epoch from v_row.locked_until-v_now))::integer));
  end if;
  if v_row.locked_until is not null or v_row.window_until<=v_now then
    v_row.attempts:=0;
    v_row.generation:=gen_random_uuid();
    v_row.window_until:=v_now+interval '15 minutes';
  end if;
  v_row.attempts:=v_row.attempts+1;
  update jaad_login_guard.account_budget
     set generation=v_row.generation,attempts=v_row.attempts,window_until=v_row.window_until,
         locked_until=case when v_row.attempts=5 then v_now+interval '15 minutes' else null end,
         touched_at=v_now
   where digest=p_digest;
  return jsonb_build_object('retry_after',0,'generation',v_row.generation);
end $$;

-- A stale success cannot clear a newer generation. Keep the IP budget intact.
create function public.jaad_login_account_success_v1(p_digest text,p_generation uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or p_generation is null then raise exception 'Invalid login key'; end if;
  delete from jaad_login_guard.account_budget where digest=p_digest and generation=p_generation;
  return true;
end $$;

revoke all on function public.jaad_login_ip_reserve_v1(text),
  public.jaad_login_account_reserve_v1(text),public.jaad_login_account_success_v1(text,uuid)
  from public,anon,authenticated;
grant execute on function public.jaad_login_ip_reserve_v1(text),
  public.jaad_login_account_reserve_v1(text),public.jaad_login_account_success_v1(text,uuid)
  to service_role;
commit;
