-- REVIEW ONLY. Additive, no existing auth hook, policy, role or function is replaced.
-- Test against an isolated copy first. This file does not activate registration enforcement.
begin;
set local lock_timeout = '5s';
create schema if not exists jaad_platform_guard;
revoke all on schema jaad_platform_guard from public,anon,authenticated;
grant usage on schema jaad_platform_guard to service_role;

create table if not exists jaad_platform_guard.blocks (
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('ip','email','phone')),
 digest text not null check(digest ~ '^[a-f0-9]{64}$'),
 masked text not null check(char_length(masked) between 1 and 100),
 reason text not null check(char_length(reason) between 3 and 240),
 created_at timestamptz not null default clock_timestamp(),
 actor_id uuid,
 expires_at timestamptz,
 revoked_at timestamptz,
 unique(kind,digest)
);
create table if not exists jaad_platform_guard.events (
 id uuid primary key default gen_random_uuid(),
 action text not null check(action in ('block','unblock','registration_rejected','quota_alert')),
 kind text not null check(kind in ('ip','email','phone','registration','resend')),
 masked text not null check(char_length(masked) <= 100),
 detail text not null check(char_length(detail) <= 240),
 actor_id uuid,
 created_at timestamptz not null default clock_timestamp()
);
create index if not exists jaad_guard_events_time on jaad_platform_guard.events(created_at desc);
create index if not exists jaad_guard_events_action_time on jaad_platform_guard.events(action,created_at desc);

create table if not exists jaad_platform_guard.registration_rates (
 ip_digest text primary key check(ip_digest ~ '^[a-f0-9]{64}$'),
 attempts timestamptz[] not null default '{}',
 updated_at timestamptz not null default clock_timestamp()
);
-- Claims are for authenticated account identities, not the contact phone on every
-- shipment or CRM lead. Existing account identities must be reconciled before enablement.
create table if not exists jaad_platform_guard.account_claims (
 user_id uuid primary key references auth.users(id) on delete cascade,
 email_digest text not null unique check(email_digest ~ '^[a-f0-9]{64}$'),
 phone_digest text not null unique check(phone_digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp()
);
create table if not exists jaad_platform_guard.resend_usage (
 period text primary key check(period in ('daily','monthly')),
 used bigint not null check(used >= 0),
 allowance bigint check(allowance > 0),
 resets_at timestamptz not null,
 checked_at timestamptz not null default clock_timestamp()
);
create table if not exists jaad_platform_guard.resend_monitor_lease (
 single boolean primary key default true check(single),
 until_at timestamptz not null
);
create table if not exists jaad_platform_guard.resend_alerts (
 period text not null check(period in ('daily','monthly')),
 resets_at timestamptz not null,
 threshold integer not null check(threshold in (70,90)),
 used bigint not null check(used >= 0),
 allowance bigint not null check(allowance > 0),
 created_at timestamptz not null default clock_timestamp(),
 primary key(period,resets_at,threshold)
);

alter table jaad_platform_guard.blocks enable row level security;
alter table jaad_platform_guard.events enable row level security;
alter table jaad_platform_guard.registration_rates enable row level security;
alter table jaad_platform_guard.account_claims enable row level security;
alter table jaad_platform_guard.resend_usage enable row level security;
alter table jaad_platform_guard.resend_alerts enable row level security;
alter table jaad_platform_guard.resend_monitor_lease enable row level security;
revoke all on all tables in schema jaad_platform_guard from public,anon,authenticated;
grant select,insert,update on jaad_platform_guard.blocks,jaad_platform_guard.registration_rates,jaad_platform_guard.resend_usage,jaad_platform_guard.resend_monitor_lease to service_role;
grant select,insert on jaad_platform_guard.events,jaad_platform_guard.account_claims,jaad_platform_guard.resend_alerts to service_role;

-- All RPCs use invoker security; the only role allowed to invoke is service_role.
-- Actor identity is resolved by the server after verified internal Super Admin checks.
create or replace function public.jaad_platform_guard_change_block_v1(
 p_action text,p_kind text,p_digest text,p_masked text,p_reason text,
 p_actor uuid,p_duration_minutes integer,p_id uuid
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare r jaad_platform_guard.blocks%rowtype;
begin
 if p_actor is null or p_reason is null or length(btrim(p_reason)) not between 3 and 240 then
   raise exception 'Invalid request' using errcode='22023';
 end if;
 if p_action='block' then
   if p_kind not in ('ip','email','phone') or p_digest is null or p_digest !~ '^[a-f0-9]{64}$'
      or p_masked is null or length(p_masked) not between 1 and 100
      or p_duration_minutes not in (30,1440,10080) then
       -- NULL duration means manually confirmed permanent block.
       raise exception 'Invalid request' using errcode='22023';
   end if;
   perform pg_advisory_xact_lock(hashtextextended(p_kind||':'||p_digest,0));
   insert into jaad_platform_guard.blocks(kind,digest,masked,reason,actor_id,expires_at)
   values(p_kind,p_digest,p_masked,btrim(p_reason),p_actor,
       case when p_duration_minutes is null then null else clock_timestamp()+make_interval(mins=>p_duration_minutes) end)
   on conflict(kind,digest) do update set masked=excluded.masked,reason=excluded.reason,
     actor_id=excluded.actor_id,created_at=clock_timestamp(),expires_at=excluded.expires_at,revoked_at=null
   returning * into r;
 elsif p_action='unblock' then
   update jaad_platform_guard.blocks set revoked_at=clock_timestamp()
     where id=p_id and revoked_at is null and (expires_at is null or expires_at>clock_timestamp()) returning * into r;
   if not found then raise exception 'Block unavailable' using errcode='22023'; end if;
 else raise exception 'Invalid request' using errcode='22023'; end if;
 insert into jaad_platform_guard.events(action,kind,masked,detail,actor_id)
 values(p_action,r.kind,r.masked,btrim(p_reason),p_actor);
 return r.id;
end $$;

create or replace function public.jaad_platform_guard_status_v1()
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object(
  'blockedIps',(select count(*) from jaad_platform_guard.blocks where kind='ip' and revoked_at is null and (expires_at is null or expires_at>now())),
  'blockedIdentityKeys',(select count(*) from jaad_platform_guard.blocks where kind in ('email','phone') and revoked_at is null and (expires_at is null or expires_at>now())),
  'rejectedRegistrations24h',(select count(*) from jaad_platform_guard.events where action='registration_rejected' and created_at>now()-interval '24 hours'),
  'blocks',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc) from (
    select id,kind,masked,reason,created_at,expires_at,revoked_at
    from jaad_platform_guard.blocks order by created_at desc limit 200) s),'[]'::jsonb),
  'events',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc) from (
    select id,action,kind,masked,detail,actor_id,created_at from jaad_platform_guard.events order by created_at desc limit 100) s),'[]'::jsonb),
  'usage',coalesce((select jsonb_agg(to_jsonb(s)) from jaad_platform_guard.resend_usage s),'[]'::jsonb),
  'alerts',coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc) from (
    select a.* from jaad_platform_guard.resend_alerts a join jaad_platform_guard.resend_usage u using(period,resets_at) order by a.created_at desc) s),'[]'::jsonb)
 );
$$;

-- A short bounded lease prevents multiple admin tabs/cron jobs from refreshing
-- the provider simultaneously. Failures automatically release by expiry.
create or replace function public.jaad_platform_guard_usage_lease_v1()
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 insert into jaad_platform_guard.resend_monitor_lease(single,until_at)
 values(true,clock_timestamp()+interval '30 seconds')
 on conflict(single) do update set until_at=excluded.until_at
 where jaad_platform_guard.resend_monitor_lease.until_at<=clock_timestamp();
 return found;
end $$;

-- Record provider-sourced facts, never accept quotas supplied by browser. Atomic
-- unique keys deduplicate 70/90% alerts across parallel dashboard requests.
create or replace function public.jaad_platform_guard_record_usage_v1(
 p_period text,p_used bigint,p_allowance bigint,p_resets_at timestamptz
) returns void language plpgsql security invoker set search_path='' as $$
declare t integer; inserted boolean;
begin
 if p_period not in ('daily','monthly') or p_used is null or p_used<0
    or p_allowance<=0 or p_resets_at is null or p_resets_at<=now()-interval '1 hour' then
   raise exception 'Invalid usage' using errcode='22023';
 end if;
 insert into jaad_platform_guard.resend_usage(period,used,allowance,resets_at)
 values(p_period,p_used,p_allowance,p_resets_at)
 on conflict(period) do update set used=excluded.used,allowance=excluded.allowance,
 resets_at=excluded.resets_at,checked_at=clock_timestamp()
 where jaad_platform_guard.resend_usage.resets_at<=excluded.resets_at;
 if not found or p_allowance is null then return; end if;
 foreach t in array array[70,90] loop
   if p_used::numeric*100>=p_allowance::numeric*t then
     insert into jaad_platform_guard.resend_alerts(period,resets_at,threshold,used,allowance)
     values(p_period,p_resets_at,t,p_used,p_allowance) on conflict do nothing;
     inserted:=found;
     if inserted then
       insert into jaad_platform_guard.events(action,kind,masked,detail)
       values('quota_alert','resend',p_period,t::text||'% usage threshold reached');
     end if;
   end if;
 end loop;
end $$;

-- Hashes originate from server HMAC, not user input. Call after Turnstile and
-- trusted edge IP resolution, before provider lookup or sending signup email.
-- Not active until every public registration entry point is wired.
create or replace function public.jaad_platform_guard_registration_check_v1(
 p_ip text,p_email text,p_phone text,p_ip_masked text
) returns text language plpgsql security invoker set search_path='' as $$
declare a timestamptz[]; t timestamptz:=clock_timestamp(); verdict text;
begin
 if p_ip is null or p_email is null or p_phone is null or p_ip !~ '^[a-f0-9]{64}$'
    or p_email !~ '^[a-f0-9]{64}$' or p_phone !~ '^[a-f0-9]{64}$'
    or p_ip_masked is null or length(p_ip_masked) not between 1 and 100
 then return 'INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ip:'||p_ip,0));
 if exists(select 1 from jaad_platform_guard.blocks where
   (kind='ip' and digest=p_ip or kind='email' and digest=p_email or kind='phone' and digest=p_phone)
   and revoked_at is null and (expires_at is null or expires_at>t)) then
   return 'BLOCKED'; -- no unbounded write amplification for already-blocked traffic
 end if;
 select array(select v from unnest(attempts) v where v>t-interval '1 hour')
   into a from jaad_platform_guard.registration_rates where ip_digest=p_ip;
 a:=coalesce(a,'{}'::timestamptz[]);
 if cardinality(a)>=3 then
   insert into jaad_platform_guard.blocks(kind,digest,masked,reason,expires_at)
   values('ip',p_ip,p_ip_masked,'Repeated registration attempts',t+interval '30 minutes')
   on conflict(kind,digest) do update set reason=excluded.reason,masked=excluded.masked,
     created_at=t,expires_at=excluded.expires_at,revoked_at=null,actor_id=null
   where jaad_platform_guard.blocks.revoked_at is not null
     or jaad_platform_guard.blocks.expires_at<=t;
   verdict:='RATE_LIMIT';
 else
   insert into jaad_platform_guard.registration_rates(ip_digest,attempts)
   values(p_ip,array_append(a,t))
   on conflict(ip_digest) do update set attempts=excluded.attempts,updated_at=t;
   if exists(select 1 from jaad_platform_guard.account_claims where email_digest=p_email or phone_digest=p_phone)
     then verdict:='DUPLICATE'; else return 'ALLOW'; end if;
 end if;
 insert into jaad_platform_guard.events(action,kind,masked,detail)
 values('registration_rejected','registration',p_ip_masked,verdict);
 return verdict;
end $$;

-- A claim must be made only for the verified identity after the secure registration
-- flow; use same transaction as provisioning after reconciling legacy identities.
create or replace function public.jaad_platform_guard_claim_v1(p_user uuid,p_email text,p_phone text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare e bigint; p bigint;
begin
 if p_user is null or p_email is null or p_phone is null or p_email !~ '^[a-f0-9]{64}$' or p_phone !~ '^[a-f0-9]{64}$' then return false; end if;
 e:=hashtextextended('email:'||p_email,0); p:=hashtextextended('phone:'||p_phone,0);
 perform pg_advisory_xact_lock(least(e,p));
 perform pg_advisory_xact_lock(greatest(e,p));
 if exists(select 1 from jaad_platform_guard.blocks where
    (kind='email' and digest=p_email or kind='phone' and digest=p_phone)
    and revoked_at is null and (expires_at is null or expires_at>now())) then return false; end if;
 insert into jaad_platform_guard.account_claims(user_id,email_digest,phone_digest)
 values(p_user,p_email,p_phone) on conflict do nothing;
 return exists(select 1 from jaad_platform_guard.account_claims where user_id=p_user and email_digest=p_email and phone_digest=p_phone);
end $$;

revoke all on function public.jaad_platform_guard_change_block_v1(text,text,text,text,text,uuid,integer,uuid) from public,anon,authenticated,service_role;
revoke all on function public.jaad_platform_guard_usage_lease_v1() from public,anon,authenticated,service_role;
grant execute on function public.jaad_platform_guard_usage_lease_v1() to service_role;
revoke all on function public.jaad_platform_guard_status_v1() from public,anon,authenticated,service_role;
revoke all on function public.jaad_platform_guard_record_usage_v1(text,bigint,bigint,timestamptz) from public,anon,authenticated,service_role;
revoke all on function public.jaad_platform_guard_registration_check_v1(text,text,text,text) from public,anon,authenticated,service_role;
revoke all on function public.jaad_platform_guard_claim_v1(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.jaad_platform_guard_change_block_v1(text,text,text,text,text,uuid,integer,uuid) to service_role;
grant execute on function public.jaad_platform_guard_status_v1() to service_role;
grant execute on function public.jaad_platform_guard_record_usage_v1(text,bigint,bigint,timestamptz) to service_role;
grant execute on function public.jaad_platform_guard_registration_check_v1(text,text,text,text) to service_role;
grant execute on function public.jaad_platform_guard_claim_v1(uuid,text,text) to service_role;
commit;
