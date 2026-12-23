-- JAAD CRM 22D.22: idempotent foundation plus scoped integration.
-- Existing legacy rows are never reassigned or deleted.
begin;

-- 1. Give HR employee records a durable link to the authenticated account.
--    Existing rows remain unlinked until an administrator links the correct
--    auth.users.id. A name or email match is deliberately NOT auto-trusted.
alter table public.employees
  add column if not exists auth_user_id uuid null references auth.users(id) on delete set null;

create index if not exists employees_company_auth_user_idx
  on public.employees(company_id, auth_user_id)
  where auth_user_id is not null;

-- 2. Company conversations.
create table if not exists public.team_conversations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  conversation_type text not null
    check (conversation_type in ('general', 'group', 'direct')),
  name text,
  created_by uuid not null references auth.users(id) on delete restrict,
  direct_user_low uuid references auth.users(id) on delete cascade,
  direct_user_high uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_conversations_id_company_unique unique (id, company_id),
  constraint team_conversations_direct_pair_check check (
    (conversation_type = 'direct'
      and direct_user_low is not null
      and direct_user_high is not null
      and direct_user_low < direct_user_high
      and name is null)
    or
    (conversation_type <> 'direct'
      and direct_user_low is null
      and direct_user_high is null)
  ),
  constraint team_conversations_general_name_check check (
    conversation_type <> 'general' or name = 'General'
  ),
  constraint team_conversations_group_name_check check (
    conversation_type <> 'group' or (name is not null and length(btrim(name)) between 1 and 80)
  )
);

create unique index if not exists team_conversations_one_general_per_company
  on public.team_conversations(company_id)
  where conversation_type = 'general';

create unique index if not exists team_conversations_unique_direct_pair
  on public.team_conversations(company_id, direct_user_low, direct_user_high)
  where conversation_type = 'direct';

create index if not exists team_conversations_company_updated_idx
  on public.team_conversations(company_id, updated_at desc);

-- 3. Conversation membership. A composite FK prevents a member row from
--    claiming a company different from its parent conversation.
create table if not exists public.team_conversation_members (
  conversation_id uuid not null,
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_role text not null default 'member'
    check (member_role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  added_by uuid references auth.users(id) on delete set null,
  last_read_at timestamptz,
  primary key (conversation_id, user_id),
  constraint team_conversation_members_conversation_company_fk
    foreign key (conversation_id, company_id)
    references public.team_conversations(id, company_id) on delete cascade
);

create index if not exists team_conversation_members_user_company_idx
  on public.team_conversation_members(user_id, company_id);

create index if not exists team_conversation_members_company_idx
  on public.team_conversation_members(company_id, conversation_id);

-- 4. Messages reference both the conversation and its company. This makes it
--    impossible to attach a message to a conversation under another company.
create table if not exists public.team_chat_messages_v2 (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  company_id uuid not null references public.companies(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete restrict,
  body text not null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  constraint team_chat_messages_v2_conversation_company_fk
    foreign key (conversation_id, company_id)
    references public.team_conversations(id, company_id) on delete cascade,
  constraint team_chat_messages_v2_body_length_check
    check (length(btrim(body)) between 1 and 10000)
);

create index if not exists team_chat_messages_v2_conversation_created_idx
  on public.team_chat_messages_v2(conversation_id, created_at asc);

create index if not exists team_chat_messages_v2_company_created_idx
  on public.team_chat_messages_v2(company_id, created_at desc);


-- Use authoritative membership, not editable HR names or auth_user_id fields.
create or replace function public.jaad_team_chat_user_belongs_to_company(
 p_company_id uuid, p_user_id uuid
) returns boolean language sql stable security definer set search_path = '' as $$
 select p_company_id is not null and p_user_id is not null
 and exists (
   select 1 from auth.users u where u.id=p_user_id
    and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= now())
 )
 and exists (
   select 1 from public.companies co where co.id=p_company_id and (
     (co.company_kind='customer'
      and not exists (select 1 from jaad_auth_security.internal_staff_enrollment e
                      where e.user_id=p_user_id and e.revoked_at is null)
      and not exists (select 1 from jaad_auth_security.customer_account_bans b
                      where b.user_id=p_user_id and b.banned)
      and exists (
        select 1 from public.jaad_customer_workspaces w
        join public.customers c on c.id=w.customer_id and c.company_id=w.company_id
        where w.company_id=co.id and lower(c.status)='active'
          and (co.owner_user_id=p_user_id or exists (
             select 1 from public.customer_team_members m
              where m.customer_id=w.customer_id and m.user_id=p_user_id
                and m.status='Active' and m.accepted_at is not null and m.removed_at is null
          ))
      ))
     or (co.company_kind is distinct from 'customer'
      and not exists (select 1 from public.jaad_customer_workspaces w where w.company_id=co.id)
      and exists (select 1 from public.profiles p
                  where p.id=p_user_id and p.company_id=co.id and lower(p.status)='active')
      and exists (select 1 from jaad_auth_security.internal_staff_enrollment e
                  where e.user_id=p_user_id and e.revoked_at is null))
   )
 );
$$;

-- Company-wide Teams Chat only; no new permission to tickets, email, HR or other modules.
-- Subscription entitlement is the existing Support plan entitlement.
create or replace function public.jaad_team_chat_can_access_company(p_company_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce(
   auth.uid() is not null
   and public.jaad_team_chat_user_belongs_to_company(p_company_id,auth.uid())
   and (
      (public.jaad_customer_session_is_verified()
       and public.jaad_current_user_is_active()
       and public.jaad_customer_plan_allows(p_company_id,'support')
       and exists (select 1 from public.companies co where co.id=p_company_id and co.company_kind='customer'))
      or (public.jaad_admin_session_is_verified()
          and public.jaad_current_company_id()=p_company_id)
   ), false);
$$;

create or replace function public.jaad_team_chat_is_company_admin(p_company_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce(public.jaad_team_chat_can_access_company(p_company_id) and (
  (public.jaad_customer_session_is_verified() and exists (
    select 1 from public.companies co where co.id=p_company_id and co.owner_user_id=auth.uid()
  ))
  or (public.jaad_admin_session_is_verified() and public.auth_has_module('admin'))
 ),false);
$$;

-- General membership is live company membership. Other conversations need an
-- explicit membership row as well. Never authorize using another user's ID.
create or replace function public.jaad_team_chat_is_conversation_member(
 p_conversation_id uuid, p_company_id uuid, p_user_id uuid default auth.uid()
) returns boolean language sql stable security definer set search_path = '' as $$
 select coalesce(auth.uid() is not null and p_user_id=auth.uid()
   and public.jaad_team_chat_can_access_company(p_company_id)
   and exists (
      select 1 from public.team_conversations c
      where c.id=p_conversation_id and c.company_id=p_company_id and (
       c.conversation_type='general' or exists (
         select 1 from public.team_conversation_members m
          where m.conversation_id=c.id and m.company_id=c.company_id and m.user_id=p_user_id
       )
      )
   ),false);
$$;

-- Company provisioning must not break registrations whose owner is not assigned yet.
create or replace function public.jaad_team_chat_provision_company(p_company_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_id uuid;
begin
 select co.owner_user_id into v_owner from public.companies co where co.id=p_company_id;
 if not found then raise exception 'Company not found'; end if;
 select c.id into v_id from public.team_conversations c
  where c.company_id=p_company_id and c.conversation_type='general';
 if v_id is null and v_owner is not null then
   insert into public.team_conversations(company_id,conversation_type,name,created_by)
   values(p_company_id,'general','General',v_owner)
   on conflict(company_id) where conversation_type='general' do nothing;
   select c.id into v_id from public.team_conversations c
    where c.company_id=p_company_id and c.conversation_type='general';
 end if;
 if v_id is not null and v_owner is not null then
   insert into public.team_conversation_members(conversation_id,company_id,user_id,member_role,added_by)
   values(v_id,p_company_id,v_owner,'admin',v_owner)
   on conflict(conversation_id,user_id) do update set member_role='admin'
   where team_conversation_members.member_role <> 'admin';
 end if;
 return v_id;
end;
$$;

create or replace function public.jaad_team_chat_company_insert_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public.jaad_team_chat_provision_company(new.id); return new; end;
$$;
drop trigger if exists jaad_team_chat_company_after_insert on public.companies;
create trigger jaad_team_chat_company_after_insert after insert or update of owner_user_id
on public.companies for each row execute function public.jaad_team_chat_company_insert_trigger();

-- HR records are not authorization records. Existing HR data is preserved.
drop trigger if exists jaad_team_chat_employee_sync on public.employees;

-- Reconcile stale memberships when an authoritative membership changes. Do
-- not remove a current owner or another still-valid membership in the company.
create or replace function public.jaad_team_chat_sync_customer_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_general uuid;
begin
 if tg_op in ('UPDATE','DELETE') and old.user_id is not null then
   select w.company_id into v_company from public.jaad_customer_workspaces w
      where w.customer_id=old.customer_id;
   if v_company is not null and not public.jaad_team_chat_user_belongs_to_company(v_company,old.user_id) then
     delete from public.team_conversation_members m
      where m.company_id=v_company and m.user_id=old.user_id;
   end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 select w.company_id into v_company from public.jaad_customer_workspaces w where w.customer_id=new.customer_id;
 if v_company is not null and new.user_id is not null
    and public.jaad_team_chat_user_belongs_to_company(v_company,new.user_id) then
   v_general:=public.jaad_team_chat_provision_company(v_company);
   if v_general is not null then
     insert into public.team_conversation_members(conversation_id,company_id,user_id,member_role)
     values(v_general,v_company,new.user_id,'member')
     on conflict(conversation_id,user_id) do nothing;
   end if;
 end if;
 return new;
end;
$$;
drop trigger if exists jaad_team_chat_customer_member_sync on public.customer_team_members;
create trigger jaad_team_chat_customer_member_sync after insert or update or delete
on public.customer_team_members for each row execute function public.jaad_team_chat_sync_customer_member();

-- Bound queries to company and conversation. Indexes also support keyset history.
create index if not exists jaad_team_chat_messages_page_idx
 on public.team_chat_messages_v2(conversation_id,created_at desc,id desc) where deleted_at is null;
create index if not exists jaad_team_chat_active_profiles_idx
 on public.profiles(company_id,id) where lower(status)='active';
create index if not exists jaad_team_chat_member_lookup_idx
 on public.customer_team_members(customer_id,user_id)
 where status='Active' and accepted_at is not null and removed_at is null;

-- Backfill only missing General conversations for companies with a recorded owner.
insert into public.team_conversations(company_id,conversation_type,name,created_by)
select co.id,'general','General',co.owner_user_id from public.companies co
where co.owner_user_id is not null
on conflict(company_id) where conversation_type='general' do nothing;
insert into public.team_conversation_members(conversation_id,company_id,user_id,member_role,added_by)
select c.id,c.company_id,co.owner_user_id,'admin',co.owner_user_id
from public.team_conversations c join public.companies co on co.id=c.company_id
where c.conversation_type='general' and co.owner_user_id is not null
on conflict(conversation_id,user_id) do update set member_role='admin'
where team_conversation_members.member_role <> 'admin';

-- A missing General on an ownerless internal company is created only by a verified member.
create or replace function public.jaad_team_chat_open(p_company_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 if public.jaad_team_chat_can_access_company(p_company_id) is not true then
    raise exception 'Teams Chat access denied' using errcode='42501'; end if;
 v_id:=public.jaad_team_chat_provision_company(p_company_id);
 if v_id is null then
   insert into public.team_conversations(company_id,conversation_type,name,created_by)
   values(p_company_id,'general','General',auth.uid())
   on conflict(company_id) where conversation_type='general' do nothing;
   select c.id into v_id from public.team_conversations c where c.company_id=p_company_id and c.conversation_type='general';
 end if;
 return jsonb_build_object('general_id',v_id,'user_id',auth.uid(),
    'is_admin',public.jaad_team_chat_is_company_admin(p_company_id));
end;
$$;

-- The private helper exposes a display name only to already-authorized RPCs.
-- No email lookups, employee matching or browser-supplied sender names.
create or replace function public.jaad_team_chat_display_name(p_company_id uuid,p_user_id uuid)
returns text language sql stable security definer set search_path = '' as $$
 select coalesce(
    (select nullif(btrim(p.full_name),'') from public.profiles p where p.id=p_user_id),
    (select nullif(btrim(m.name),'') from public.customer_team_members m
     join public.jaad_customer_workspaces w on w.customer_id=m.customer_id
     where w.company_id=p_company_id and m.user_id=p_user_id
       and m.status='Active' and m.accepted_at is not null and m.removed_at is null
     order by m.accepted_at desc limit 1),
    'Member '||left(p_user_id::text,8)
 );
$$;

create or replace function public.jaad_team_chat_directory(
 p_company_id uuid,p_search text default '',p_offset integer default 0
) returns table(user_id uuid,display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_can_access_company(p_company_id) is not true then
    raise exception 'Teams Chat access denied' using errcode='42501'; end if;
 return query
 with candidates as (
   select co.owner_user_id as uid from public.companies co where co.id=p_company_id
   union
   select m.user_id from public.customer_team_members m join public.jaad_customer_workspaces w on w.customer_id=m.customer_id
    where w.company_id=p_company_id and m.status='Active' and m.accepted_at is not null and m.removed_at is null
   union
   select p.id from public.profiles p where p.company_id=p_company_id and lower(p.status)='active'
 ), names as (
   select q.uid, public.jaad_team_chat_display_name(p_company_id,q.uid) as label
   from candidates q where q.uid<>auth.uid() and public.jaad_team_chat_user_belongs_to_company(p_company_id,q.uid)
 )
 select n.uid,n.label from names n
 where strpos(lower(n.label),lower(left(coalesce(p_search,''),100)))>0
    or strpos(lower(n.uid::text),lower(left(coalesce(p_search,''),100)))>0
 order by lower(n.label),n.uid limit 100 offset greatest(0,coalesce(p_offset,0));
end;
$$;

create or replace function public.jaad_team_chat_threads(p_company_id uuid,p_offset integer default 0)
returns table(id uuid,conversation_type text,name text,peer_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_can_access_company(p_company_id) is not true then
    raise exception 'Teams Chat access denied' using errcode='42501'; end if;
 return query
 select c.id,c.conversation_type,
  case when c.conversation_type='direct' then
   public.jaad_team_chat_display_name(p_company_id,case when c.direct_user_low=auth.uid() then c.direct_user_high else c.direct_user_low end)
   else c.name end,
  case when c.conversation_type='direct' then case when c.direct_user_low=auth.uid() then c.direct_user_high else c.direct_user_low end else null end
 from public.team_conversations c where c.company_id=p_company_id
 and public.jaad_team_chat_is_conversation_member(c.id,c.company_id,auth.uid())
 order by (c.conversation_type='general') desc,c.updated_at desc,c.id
 limit 100 offset greatest(0,coalesce(p_offset,0));
end;
$$;

create or replace function public.jaad_team_chat_history(
 p_company_id uuid,p_conversation_id uuid,p_before_time timestamptz default null,p_before_id uuid default null
) returns table(id uuid,sender_id uuid,sender_name text,body text,created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_is_conversation_member(p_conversation_id,p_company_id,auth.uid()) is not true then
    raise exception 'Conversation access denied' using errcode='42501'; end if;
 if (p_before_time is null) <> (p_before_id is null) then raise exception 'Invalid cursor'; end if;
 return query
 select m.id,m.sender_id,public.jaad_team_chat_display_name(p_company_id,m.sender_id),m.body,m.created_at
 from public.team_chat_messages_v2 m where m.company_id=p_company_id and m.conversation_id=p_conversation_id
 and m.deleted_at is null and (p_before_time is null or (m.created_at,m.id)<(p_before_time,p_before_id))
 order by m.created_at desc,m.id desc limit 50;
end;
$$;

-- Only proven same-company General history may be displayed; unknown company
-- and name-addressed direct legacy messages stay preserved, not re-attributed.
create or replace function public.jaad_team_chat_legacy_general(
 p_company_id uuid,p_offset integer default 0
) returns table(id uuid,sender_name text,body text,created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_can_access_company(p_company_id) is not true then
   raise exception 'Conversation access denied' using errcode='42501'; end if;
 return query select m.id,m.sender_name,m.message,m.created_at from public.team_chat_messages m
 where m.company_id=p_company_id and m.recipient_name is null
 order by m.created_at desc,m.id desc limit 50 offset greatest(0,coalesce(p_offset,0));
end;
$$;

-- Idempotent client message ID prevents duplicate inserts after network retry.
create or replace function public.jaad_team_chat_send(
 p_company_id uuid,p_conversation_id uuid,p_message_id uuid,p_body text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_body text:=btrim(coalesce(p_body,''));
begin
 if public.jaad_team_chat_is_conversation_member(p_conversation_id,p_company_id,auth.uid()) is not true then
    raise exception 'Conversation access denied' using errcode='42501'; end if;
 if p_message_id is null or length(v_body) not between 1 and 10000 then raise exception 'Invalid message'; end if;
 -- A direct conversation must still have an eligible peer.
 if exists(select 1 from public.team_conversations c
   where c.id=p_conversation_id and c.company_id=p_company_id and c.conversation_type='direct'
   and not public.jaad_team_chat_user_belongs_to_company(p_company_id,
    case when c.direct_user_low=auth.uid() then c.direct_user_high else c.direct_user_low end))
 then raise exception 'Participant is no longer active' using errcode='42501'; end if;
 insert into public.team_chat_messages_v2(id,conversation_id,company_id,sender_id,body)
 values(p_message_id,p_conversation_id,p_company_id,auth.uid(),v_body)
 on conflict(id) do nothing;
 if not exists(select 1 from public.team_chat_messages_v2 m where m.id=p_message_id
    and m.company_id=p_company_id and m.conversation_id=p_conversation_id and m.sender_id=auth.uid() and m.body=v_body)
 then raise exception 'Invalid message identifier'; end if;
 update public.team_conversations c set updated_at=now()
 where c.id=p_conversation_id and c.company_id=p_company_id;
 return p_message_id;
end;
$$;

create or replace function public.jaad_team_chat_mark_read(p_company_id uuid,p_conversation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_is_conversation_member(p_conversation_id,p_company_id,auth.uid()) is not true then
    raise exception 'Conversation access denied' using errcode='42501'; end if;
 insert into public.team_conversation_members(conversation_id,company_id,user_id,member_role,last_read_at)
 values(p_conversation_id,p_company_id,auth.uid(),
  case when public.jaad_team_chat_is_company_admin(p_company_id) then 'admin' else 'member' end,now())
 on conflict(conversation_id,user_id) do update set last_read_at=excluded.last_read_at
 where team_conversation_members.last_read_at is null or team_conversation_members.last_read_at<now()-interval '15 seconds';
end;
$$;

-- 11. RPC: only the company owner / verified internal administrator can
--     create groups. Every invited user must already belong to that company.
create or replace function public.jaad_team_chat_create_group(
  p_company_id uuid,
  p_name text,
  p_member_ids uuid[] default array[]::uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation_id uuid;
  v_name text;
  v_user_id uuid;
begin
  v_name := btrim(coalesce(p_name, ''));
  if length(v_name) < 1 or length(v_name) > 80 then
    raise exception 'Group name must contain 1 to 80 characters';
  end if;

  if public.jaad_team_chat_can_access_company(p_company_id) is not true
     or public.jaad_team_chat_is_company_admin(p_company_id) is not true then
    raise exception 'Only the company administrator can create groups';
  end if;

  if coalesce(cardinality(p_member_ids),0)>500 then raise exception 'Select at most 500 members at a time'; end if;

  insert into public.team_conversations (
    company_id, conversation_type, name, created_by
  ) values (
    p_company_id, 'group', v_name, (select auth.uid())
  ) returning id into v_conversation_id;

  insert into public.team_conversation_members (
    conversation_id, company_id, user_id, member_role, added_by
  ) values (
    v_conversation_id, p_company_id, (select auth.uid()), 'admin', (select auth.uid())
  );

  for v_user_id in
    select distinct x.user_id
    from unnest(coalesce(p_member_ids, array[]::uuid[])) as x(user_id)
  loop
    if public.jaad_team_chat_user_belongs_to_company(p_company_id, v_user_id) is not true then
      raise exception 'A selected participant is not an active member of this company';
    end if;

    insert into public.team_conversation_members (
      conversation_id, company_id, user_id, member_role, added_by
    ) values (
      v_conversation_id, p_company_id, v_user_id, 'member', (select auth.uid())
    ) on conflict (conversation_id, user_id) do nothing;
  end loop;

  return v_conversation_id;
end;
$$;

-- 12. RPC: any eligible company member can start a direct conversation with
--     another eligible member of the same company. The pair is canonicalized.
create or replace function public.jaad_team_chat_get_or_create_direct(
  p_company_id uuid,
  p_other_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_low uuid;
  v_high uuid;
  v_conversation_id uuid;
begin
  if v_me is null or p_other_user_id is null or v_me = p_other_user_id then
    raise exception 'Invalid direct conversation participants';
  end if;

  if public.jaad_team_chat_can_access_company(p_company_id) is not true
     or public.jaad_team_chat_user_belongs_to_company(p_company_id, v_me) is not true
     or public.jaad_team_chat_user_belongs_to_company(p_company_id, p_other_user_id) is not true then
    raise exception 'Both participants must be authorized members of the same company';
  end if;

  v_low := least(v_me, p_other_user_id);
  v_high := greatest(v_me, p_other_user_id);

  insert into public.team_conversations (
    company_id, conversation_type, created_by, direct_user_low, direct_user_high
  ) values (
    p_company_id, 'direct', v_me, v_low, v_high
  )
  on conflict (company_id, direct_user_low, direct_user_high)
    where conversation_type = 'direct'
  do nothing;

  select tc.id into v_conversation_id
  from public.team_conversations tc
  where tc.company_id = p_company_id
    and tc.conversation_type = 'direct'
    and tc.direct_user_low = v_low
    and tc.direct_user_high = v_high;

  insert into public.team_conversation_members (
    conversation_id, company_id, user_id, member_role, added_by
  ) values
    (v_conversation_id, p_company_id, v_me, 'member', v_me),
    (v_conversation_id, p_company_id, p_other_user_id, 'member', v_me)
  on conflict (conversation_id, user_id) do nothing;

  return v_conversation_id;
end;
$$;


create or replace function public.jaad_team_chat_group_members(p_company_id uuid,p_conversation_id uuid)
returns table(user_id uuid,display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_is_company_admin(p_company_id) is not true
 or public.jaad_team_chat_is_conversation_member(p_conversation_id,p_company_id,auth.uid()) is not true
 or not exists(select 1 from public.team_conversations c where c.id=p_conversation_id and c.company_id=p_company_id and c.conversation_type='group')
 then raise exception 'Group administration denied' using errcode='42501'; end if;
 return query select m.user_id,public.jaad_team_chat_display_name(p_company_id,m.user_id)
 from public.team_conversation_members m where m.company_id=p_company_id and m.conversation_id=p_conversation_id
 order by m.user_id;
end;
$$;

create or replace function public.jaad_team_chat_change_group_member(
 p_company_id uuid,p_conversation_id uuid,p_user_id uuid,p_add boolean
) returns void language plpgsql security definer set search_path = '' as $$
begin
 if public.jaad_team_chat_is_company_admin(p_company_id) is not true
 or public.jaad_team_chat_is_conversation_member(p_conversation_id,p_company_id,auth.uid()) is not true
 or not exists(select 1 from public.team_conversations c where c.id=p_conversation_id and c.company_id=p_company_id and c.conversation_type='group')
 or p_user_id is null or p_user_id=auth.uid() or p_add is null
 then raise exception 'Group administration denied' using errcode='42501'; end if;
 if p_add then
   perform 1 from public.team_conversations c where c.id=p_conversation_id and c.company_id=p_company_id for update;
   if not exists(select 1 from public.team_conversation_members m where m.conversation_id=p_conversation_id and m.user_id=p_user_id)
     and (select count(*) from public.team_conversation_members m where m.conversation_id=p_conversation_id)>=501
   then raise exception 'Group member limit reached'; end if;
   if public.jaad_team_chat_user_belongs_to_company(p_company_id,p_user_id) is not true
   then raise exception 'Participant is not an active company member' using errcode='42501'; end if;
   insert into public.team_conversation_members(conversation_id,company_id,user_id,member_role,added_by)
   values(p_conversation_id,p_company_id,p_user_id,'member',auth.uid())
   on conflict(conversation_id,user_id) do nothing;
 else
   delete from public.team_conversation_members m where m.company_id=p_company_id and m.conversation_id=p_conversation_id and m.user_id=p_user_id;
 end if;
end;
$$;

-- Both API grants and restrictive RLS independently enforce membership.
alter table public.team_conversations enable row level security;
alter table public.team_conversation_members enable row level security;
alter table public.team_chat_messages_v2 enable row level security;

drop policy if exists jaad_team_chat_conversations_select on public.team_conversations;
create policy jaad_team_chat_conversations_select on public.team_conversations for select to authenticated
 using(public.jaad_team_chat_is_conversation_member(id,company_id,auth.uid()));
drop policy if exists jaad_team_chat_members_select on public.team_conversation_members;
create policy jaad_team_chat_members_select on public.team_conversation_members for select to authenticated
 using(public.jaad_team_chat_is_conversation_member(conversation_id,company_id,auth.uid()));
drop policy if exists jaad_team_chat_messages_select on public.team_chat_messages_v2;
create policy jaad_team_chat_messages_select on public.team_chat_messages_v2 for select to authenticated
 using(deleted_at is null and public.jaad_team_chat_is_conversation_member(conversation_id,company_id,auth.uid()));
drop policy if exists jaad_team_chat_messages_insert on public.team_chat_messages_v2;
drop policy if exists jaad_team_chat_messages_update_own on public.team_chat_messages_v2;

drop policy if exists jaad_teams_chat_threads_guard on public.team_conversations;
create policy jaad_teams_chat_threads_guard on public.team_conversations as restrictive for select to authenticated
 using(public.jaad_team_chat_is_conversation_member(id,company_id,auth.uid()));
drop policy if exists jaad_teams_chat_members_guard on public.team_conversation_members;
create policy jaad_teams_chat_members_guard on public.team_conversation_members as restrictive for select to authenticated
 using(public.jaad_team_chat_is_conversation_member(conversation_id,company_id,auth.uid()));
drop policy if exists jaad_teams_chat_messages_guard on public.team_chat_messages_v2;
create policy jaad_teams_chat_messages_guard on public.team_chat_messages_v2 as restrictive for select to authenticated
 using(deleted_at is null and public.jaad_team_chat_is_conversation_member(conversation_id,company_id,auth.uid()));

-- Revoke table AND column grants (old releases granted some column-level writes).
do $$
declare t text; cols text;
begin
 foreach t in array array['team_conversations','team_conversation_members','team_chat_messages_v2','team_chat_messages'] loop
   select string_agg(quote_ident(column_name),',') into cols
   from information_schema.columns where table_schema='public' and table_name=t;
   execute format('revoke all privileges on table public.%I from public,anon,authenticated',t);
   execute format('revoke all privileges (%s) on table public.%I from public,anon,authenticated',cols,t);
 end loop;
end;
$$;
grant select on public.team_conversations,public.team_conversation_members,public.team_chat_messages_v2 to authenticated;
-- All writes pass through checked RPCs; legacy records remain stored and read-only to clients.

-- Customer accounts must not access agent Live Chat or administrative KB tables
-- directly. Existing anonymous/public visitor policies and service-role gateways
-- remain unchanged; registered support uses its existing dedicated RPCs.
do $$
declare t text;
begin
 foreach t in array array['live_chats','live_chat_messages','kb_articles'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('drop policy if exists jaad_customer_admin_support_guard on public.%I',t);
  execute format('create policy jaad_customer_admin_support_guard on public.%I as restrictive for all to authenticated using (public.jaad_admin_session_is_verified()) with check (public.jaad_admin_session_is_verified())',t);
 end loop;
end;
$$;

-- Default EXECUTE must not become an authorization bypass.
do $$
declare r record;
begin
 for r in select p.oid::regprocedure as signature from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and left(p.proname,15)='jaad_team_chat_'
 loop execute format('revoke all on function %s from public,anon,authenticated',r.signature); end loop;
end;
$$;
grant execute on function public.jaad_team_chat_can_access_company(uuid) to authenticated;
grant execute on function public.jaad_team_chat_is_conversation_member(uuid,uuid,uuid) to authenticated;
grant execute on function public.jaad_team_chat_open(uuid) to authenticated;
grant execute on function public.jaad_team_chat_directory(uuid,text,integer) to authenticated;
grant execute on function public.jaad_team_chat_threads(uuid,integer) to authenticated;
grant execute on function public.jaad_team_chat_history(uuid,uuid,timestamptz,uuid) to authenticated;
grant execute on function public.jaad_team_chat_legacy_general(uuid,integer) to authenticated;
grant execute on function public.jaad_team_chat_send(uuid,uuid,uuid,text) to authenticated;
grant execute on function public.jaad_team_chat_mark_read(uuid,uuid) to authenticated;
grant execute on function public.jaad_team_chat_create_group(uuid,text,uuid[]) to authenticated;
grant execute on function public.jaad_team_chat_get_or_create_direct(uuid,uuid) to authenticated;
grant execute on function public.jaad_team_chat_group_members(uuid,uuid) to authenticated;
grant execute on function public.jaad_team_chat_change_group_member(uuid,uuid,uuid,boolean) to authenticated;

-- Realtime only on this RLS-protected table. A visible-chat polling fallback
-- continues to work if a project does not enable the realtime publication.
do $$
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='team_chat_messages_v2') then
   alter publication supabase_realtime add table public.team_chat_messages_v2;
 end if;
end;
$$;

-- PostgREST schema cache refresh when the transaction commits.
notify pgrst, 'reload schema';
commit;

select '22D.22 SQL APPLIED' as result,
       (select count(*) from public.team_conversations where conversation_type='general') as general_conversations,
       (select count(*) from public.team_chat_messages) as legacy_messages,
       not has_table_privilege('anon','public.team_chat_messages_v2','SELECT') as anonymous_read_blocked,
       not has_table_privilege('authenticated','public.team_chat_messages_v2','INSERT') as direct_insert_blocked,
       not has_function_privilege('anon','public.jaad_team_chat_open(uuid)','EXECUTE') as anonymous_rpc_blocked;
