-- Application verified-login flow only. Configure the hosted Email provider
-- OTP length=6 and expiry=600 separately before rolling out this code.
begin;
set local lock_timeout='5s';
create table if not exists jaad_platform_guard.email_otp_guard_v1 (
 user_id uuid primary key references auth.users(id) on delete cascade,
 email_hash text not null,
 challenge_hash text not null unique,
 sent_at timestamptz not null,
 attempts integer not null default 0 check (attempts between 0 and 2),
 locked_until timestamptz,
 consumed boolean not null default false
);
alter table jaad_platform_guard.email_otp_guard_v1 enable row level security;
revoke all on jaad_platform_guard.email_otp_guard_v1 from public,anon,authenticated,service_role;
grant select,insert,update on jaad_platform_guard.email_otp_guard_v1 to service_role;

create or replace function public.jaad_email_otp_guard_v1(p_action text,p_user uuid,p_email_hash text,p_challenge_hash text)
returns text language plpgsql security invoker set search_path='' as $fn$
declare r jaad_platform_guard.email_otp_guard_v1%rowtype; t timestamptz:=clock_timestamp();
begin

 if p_email_hash is null or p_email_hash !~ '^[a-f0-9]{64}$' or p_challenge_hash is null or p_challenge_hash !~ '^[a-f0-9]{64}$' then return 'INVALID'; end if;
 if p_action='send' then
   if p_user is null then return 'INVALID'; end if;
   insert into jaad_platform_guard.email_otp_guard_v1(user_id,email_hash,challenge_hash,sent_at)
   values(p_user,p_email_hash,p_challenge_hash,t) on conflict(user_id) do nothing;
   if found then return 'SEND'; end if;
   select * into r from jaad_platform_guard.email_otp_guard_v1 where user_id=p_user for update;
   if not found then return 'INVALID'; end if;
   t:=clock_timestamp();
   if r.locked_until>t or r.sent_at>t-interval '30 minutes' then return 'WAIT'; end if;
   update jaad_platform_guard.email_otp_guard_v1 set email_hash=p_email_hash,challenge_hash=p_challenge_hash,
     sent_at=t,attempts=0,locked_until=null,consumed=false where user_id=p_user;
   return 'SEND';
 elsif p_action in ('attempt','success') then
   select * into r from jaad_platform_guard.email_otp_guard_v1 where challenge_hash=p_challenge_hash and email_hash=p_email_hash for update;
   if not found or r.consumed then return 'INVALID'; end if;
   t:=clock_timestamp();
   if p_action='success' then
     if p_user is distinct from r.user_id or r.attempts<1 then return 'INVALID'; end if;
     update jaad_platform_guard.email_otp_guard_v1 set consumed=true,locked_until=null where user_id=r.user_id;
     return 'COMPLETE';
   end if;
   if r.locked_until>t or r.attempts>=2 then return 'WAIT'; end if;
   if r.sent_at<=t-interval '10 minutes' then return 'EXPIRED'; end if;
   update jaad_platform_guard.email_otp_guard_v1 set attempts=attempts+1,
     locked_until=case when attempts=1 then t+interval '30 minutes' else null end where user_id=r.user_id;
   return case when r.attempts=0 then 'FIRST' else 'LAST' end;
 end if;
 return 'INVALID';
end $fn$;
revoke all on function public.jaad_email_otp_guard_v1(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.jaad_email_otp_guard_v1(text,uuid,text,text) to service_role;
commit;
