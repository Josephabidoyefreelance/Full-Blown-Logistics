begin;
set local lock_timeout='5s';
-- All access is through server-side scope-checked routes. No client privileges.
create table public.jaad_workspace_campaigns_v2 (
 scope_key text not null, id uuid not null default gen_random_uuid(),
 name text not null check(length(name) between 1 and 120),
 subject text not null check(length(subject) between 1 and 180),
 body text not null check(length(body) between 1 and 12000),
 status text not null default 'draft' check(status in ('draft','submitting','accepted','scheduled','sent','cancelled','uncertain')),
 provider_id uuid, config_fingerprint text, recipient_count integer, scheduled_at timestamptz,
 created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(scope_key,id)
);
create index jaad_workspace_campaign_recent on public.jaad_workspace_campaigns_v2(scope_key,created_at desc,id);
create table public.jaad_workspace_marketing_contacts_v2 (
 scope_key text not null, email text not null check(length(email) between 5 and 254),
 first_name text not null default '' check(length(first_name)<=80), last_name text not null default '' check(length(last_name)<=80),
 evidence text not null check(length(evidence) between 5 and 240),
 source text not null check(source in ('manual','crm','customers','pdf')),
 consent_by uuid not null, created_at timestamptz not null default now(),
 suppressed boolean not null default false,
 primary key(scope_key,email)
);
create table public.jaad_workspace_marketing_settings_v2 (
 scope_key text primary key, encrypted_key text not null,
 fingerprint text not null unique, sender text not null check(length(sender)<=254),
 configured_by uuid not null, updated_at timestamptz not null default now()
);
create table public.jaad_workspace_workflows_v2 (
 scope_key text not null, id uuid not null default gen_random_uuid(),
 name text not null check(length(name) between 1 and 120),
 event text not null check(event in ('lead_created','customer_created','invoice_overdue','pickup_upcoming')),
 action text not null check(action in ('review','email_draft')),
 created_by uuid not null, created_at timestamptz not null default now(),
 primary key(scope_key,id)
);
create table public.jaad_recent_access_v2 (
 digest text not null check(digest ~ '^[0-9a-f]{64}$'), ip inet not null, user_id uuid not null,
 device text not null check(device in ('Mobile','Desktop','Unknown')),
 last_seen timestamptz not null default now(), primary key(digest,user_id,device)
);
create index jaad_recent_access_seen on public.jaad_recent_access_v2(last_seen desc);
do $$ declare t text; begin foreach t in array array[
 'jaad_workspace_campaigns_v2','jaad_workspace_marketing_contacts_v2','jaad_workspace_marketing_settings_v2','jaad_workspace_workflows_v2','jaad_recent_access_v2'
] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('alter table public.%I force row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on public.%I to service_role',t);
end loop; end $$;
-- Single read for each protected request. Only authenticated page requests produce observations.
create function public.jaad_ip_access_v2(p_digest text,p_ip inet,p_user uuid default null,p_device text default 'Unknown')
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_digest is null or p_digest !~ '^[a-f0-9]{64}$' or p_ip is null then raise exception 'Invalid IP'; end if;
 if exists(select 1 from jaad_platform_guard.blocks where kind='ip' and digest=p_digest
   and revoked_at is null and (expires_at is null or expires_at>now())) then return false; end if;
 if p_user is not null then
   insert into public.jaad_recent_access_v2(digest,ip,user_id,device) values(p_digest,p_ip,p_user,p_device)
   on conflict(digest,user_id,device) do update set last_seen=now(),ip=excluded.ip
   where public.jaad_recent_access_v2.last_seen<now()-interval '5 minutes';
 end if;
 return true;
end $$;
create function public.jaad_recent_access_list_v2()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb; begin
 delete from public.jaad_recent_access_v2 where last_seen<now()-interval '7 days';
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) into result from (
 select host(a.ip) as ip,a.user_id,a.device,a.last_seen,
 exists(select 1 from jaad_platform_guard.blocks b where b.kind='ip' and b.digest=a.digest and b.revoked_at is null and (b.expires_at is null or b.expires_at>now())) as blocked
 from public.jaad_recent_access_v2 a where last_seen>=now()-interval '7 days' order by last_seen desc limit 100
 ) r;
 return result;
end $$;
revoke all on function public.jaad_ip_access_v2(text,inet,uuid,text),public.jaad_recent_access_list_v2() from public,anon,authenticated;
grant execute on function public.jaad_ip_access_v2(text,inet,uuid,text),public.jaad_recent_access_list_v2() to service_role;
-- Serialize mutations which alter recipient eligibility or the provider configuration.
create function public.jaad_workspace_campaign_claim_v2(p_scope text,p_id uuid,p_fingerprint text,p_emails text[],p_scheduled timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.jaad_workspace_campaigns_v2%rowtype; selected jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_scope,0));
 if cardinality(p_emails) not between 1 and 20 then return null;end if;
 if not exists(select 1 from public.jaad_workspace_marketing_settings_v2 where scope_key=p_scope and fingerprint=p_fingerprint) then return null;end if;
 select coalesce(jsonb_agg(jsonb_build_object('email',email,'first_name',first_name,'last_name',last_name)),'[]'::jsonb) into selected
 from public.jaad_workspace_marketing_contacts_v2 where scope_key=p_scope and email=any(p_emails) and suppressed=false;
 if jsonb_array_length(selected)<>cardinality(p_emails) then return null;end if;
 update public.jaad_workspace_campaigns_v2 set status='submitting',scheduled_at=p_scheduled,config_fingerprint=p_fingerprint,updated_at=now()
 where scope_key=p_scope and id=p_id and status='draft' returning * into c;
 if c.id is null then return null;end if;
 return jsonb_build_object('id',c.id,'name',c.name,'subject',c.subject,'body',c.body,'contacts',selected);
end $$;
create function public.jaad_workspace_campaign_suppress_v2(p_scope text,p_email text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(p_scope,0));
 if exists(select 1 from public.jaad_workspace_campaigns_v2 where scope_key=p_scope and status in ('submitting','scheduled','accepted','uncertain')) then return false;end if;
 update public.jaad_workspace_marketing_contacts_v2 set suppressed=true where scope_key=p_scope and email=p_email;
 return found;
end $$;
create function public.jaad_workspace_campaign_config_v2(p_scope text,p_encrypted text,p_fingerprint text,p_sender text,p_actor uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(p_scope,0));
 if exists(select 1 from public.jaad_workspace_marketing_settings_v2 where scope_key=p_scope and fingerprint<>p_fingerprint)
 and exists(select 1 from public.jaad_workspace_campaigns_v2 where scope_key=p_scope and status in ('submitting','scheduled','accepted','uncertain')) then return false;end if;
 insert into public.jaad_workspace_marketing_settings_v2(scope_key,encrypted_key,fingerprint,sender,configured_by)
 values(p_scope,p_encrypted,p_fingerprint,p_sender,p_actor)
 on conflict(scope_key) do update set encrypted_key=excluded.encrypted_key,fingerprint=excluded.fingerprint,sender=excluded.sender,configured_by=excluded.configured_by,updated_at=now();
 return true;
end $$;
revoke all on function public.jaad_workspace_campaign_claim_v2(text,uuid,text,text[],timestamptz),public.jaad_workspace_campaign_suppress_v2(text,text),public.jaad_workspace_campaign_config_v2(text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.jaad_workspace_campaign_claim_v2(text,uuid,text,text[],timestamptz),public.jaad_workspace_campaign_suppress_v2(text,text),public.jaad_workspace_campaign_config_v2(text,text,text,text,uuid) to service_role;
commit;
