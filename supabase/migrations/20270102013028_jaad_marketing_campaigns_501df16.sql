-- Internal-only marketing records. The marketing audience is a dedicated,
-- preconfigured Resend segment, not the customer/lead tables.
begin;
set local lock_timeout='5s';
create schema if not exists jaad_marketing_private;
revoke all on schema jaad_marketing_private from public,anon,authenticated;
grant usage on schema jaad_marketing_private to service_role;
create table if not exists jaad_marketing_private.campaigns(
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(name) between 1 and 120),
 subject text not null check(length(subject) between 1 and 180),
 body text not null check(length(body) between 1 and 12000),
 status text not null default 'draft' check(status in ('draft','submitting','accepted','scheduled','queued','sent','cancelled','uncertain')),
 provider_id uuid unique, scheduled_at timestamptz,
 created_by uuid not null, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists jaad_marketing_private.audit(
 id uuid primary key default gen_random_uuid(), campaign_id uuid,
 actor_id uuid not null, action text not null check(length(action) between 1 and 60),
 created_at timestamptz not null default now()
);
create table if not exists jaad_marketing_private.contact_consent(
 email text primary key check(length(email)<=254),
 evidence text not null check(length(evidence) between 5 and 240),
 actor_id uuid not null,
 provider_id uuid, status text not null default 'pending' check(status in ('pending','added','uncertain')),
 created_at timestamptz not null default now()
);
create index if not exists jaad_marketing_campaign_recent on jaad_marketing_private.campaigns(created_at desc,id);
alter table jaad_marketing_private.campaigns enable row level security;
alter table jaad_marketing_private.audit enable row level security;
alter table jaad_marketing_private.contact_consent enable row level security;
revoke all on all tables in schema jaad_marketing_private from public,anon,authenticated;
grant select,insert,update on jaad_marketing_private.campaigns,jaad_marketing_private.contact_consent to service_role;
grant select,insert on jaad_marketing_private.audit to service_role;
create or replace function public.jaad_marketing_list_v1(p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id),'[]'::jsonb)
 from (select * from jaad_marketing_private.campaigns order by created_at desc,id limit 31 offset greatest(0,least(10000,p_offset))) r
$$;
create or replace function public.jaad_marketing_command_v1(p_action text,p_actor uuid,p_id uuid,p_name text default null,p_subject text default null,p_body text default null,p_schedule timestamptz default null,p_provider uuid default null,p_status text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r jaad_marketing_private.campaigns%rowtype;
begin
 if p_actor is null then raise exception 'Actor required'; end if;
 if p_action='create' then
  insert into jaad_marketing_private.campaigns(name,subject,body,created_by) values(trim(p_name),trim(p_subject),trim(p_body),p_actor) returning * into r;
 elsif p_action='update' then
  update jaad_marketing_private.campaigns set name=trim(p_name),subject=trim(p_subject),body=trim(p_body),updated_at=now() where id=p_id and status='draft' returning * into r;
 elsif p_action='submit' then
  update jaad_marketing_private.campaigns set status='submitting',scheduled_at=p_schedule,updated_at=now() where id=p_id and status='draft' returning * into r;
 elsif p_action='accept' then
  update jaad_marketing_private.campaigns set status=case when scheduled_at is null then 'accepted' else 'scheduled' end,provider_id=p_provider,updated_at=now() where id=p_id and status='submitting' and p_provider is not null returning * into r;
 elsif p_action='uncertain' then
  update jaad_marketing_private.campaigns set status='uncertain',updated_at=now() where id=p_id and status='submitting' returning * into r;
 elsif p_action='read' then
  select * into r from jaad_marketing_private.campaigns where id=p_id;
 elsif p_action='provider_status' and p_status in ('queued','sent','scheduled','cancelled','accepted') then
  update jaad_marketing_private.campaigns set status=p_status,updated_at=now() where id=p_id and provider_id=p_provider and status in ('accepted','scheduled','queued','sent','cancelled') returning * into r;
 else raise exception 'Invalid campaign command';
 end if;
 if r.id is null then return null; end if;
 if p_action<>'read' then insert into jaad_marketing_private.audit(campaign_id,actor_id,action) values(r.id,p_actor,p_action); end if;
 return to_jsonb(r);
end $$;
create or replace function public.jaad_marketing_contact_v1(p_action text,p_actor uuid,p_email text,p_evidence text default null,p_id uuid default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_actor is null then raise exception 'Actor required'; end if;
 if p_action='reserve' then
  insert into jaad_marketing_private.contact_consent(email,evidence,actor_id) values(lower(trim(p_email)),trim(p_evidence),p_actor) on conflict(email) do nothing;
  return found;
 elsif p_action='confirm' then
  update jaad_marketing_private.contact_consent set status='added',provider_id=p_id where email=lower(trim(p_email)) and status='pending' and p_id is not null;
  return found;
 elsif p_action='uncertain' then
  update jaad_marketing_private.contact_consent set status='uncertain' where email=lower(trim(p_email)) and status='pending';
  return found;
 end if;
 return false;
end $$;
revoke all on function public.jaad_marketing_list_v1(integer),public.jaad_marketing_command_v1(text,uuid,uuid,text,text,text,timestamptz,uuid,text),public.jaad_marketing_contact_v1(text,uuid,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.jaad_marketing_list_v1(integer),public.jaad_marketing_command_v1(text,uuid,uuid,text,text,text,timestamptz,uuid,text),public.jaad_marketing_contact_v1(text,uuid,text,text,uuid) to service_role;
commit;
