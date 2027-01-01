-- Additive functions only: no alterations to existing authentication or RLS policies.
begin;
set local lock_timeout='5s';

create or replace function public.jaad_complete_internal_staff_v1(p_email text,p_name text,p_role uuid)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare v_actor uuid:=auth.uid(); v_company uuid; v_user uuid; v_role_name text; v_actor_name text;
begin
  if auth.role() is distinct from 'authenticated' or not coalesce(public.jaad_admin_session_is_verified(),false) or not coalesce(public.jaad_current_user_is_super_admin(),false) then
    raise exception 'Verified Super Admin required' using errcode='42501';
  end if;
  select cfg.crm_company_id,p.full_name into strict v_company,v_actor_name
  from public.jaad_platform_config cfg join public.profiles p on p.company_id=cfg.crm_company_id
  join jaad_auth_security.internal_staff_enrollment e on e.user_id=p.id and e.role_id=p.role_id and e.revoked_at is null
  join public.roles r on r.id=p.role_id
  where cfg.singleton and p.id=v_actor and p.status='Active' and r.name='Super Admin';
  select name into strict v_role_name from public.roles where id=p_role and name in ('Staff','Manager','Super Admin');
  if p_email is null or length(p_email)>254 or coalesce(length(trim(p_name)),0) not between 2 and 120 then raise exception 'Invalid staff details'; end if;
  -- Only the trusted server's Auth Admin API can set app_metadata; existing customer
  -- accounts and arbitrary email addresses cannot be promoted by this function.
  select u.id into v_user from auth.users u
  where lower(u.email)=lower(trim(p_email)) and u.id<>v_actor
    and u.raw_app_meta_data->>'jaad_staff_creator_v1'=v_actor::text
    and u.raw_app_meta_data->>'jaad_staff_role_v1'=p_role::text
    and coalesce(u.raw_app_meta_data->>'jaad_staff_nonce_v1','') ~ '^[0-9a-f-]{36}$'
    and u.email_confirmed_at is not null and u.last_sign_in_at is null
  for update;
  if v_user is null then raise exception 'No matching pending staff account' using errcode='42501'; end if;
  if exists(select 1 from public.customers c where c.user_id=v_user or lower(c.email)=lower(p_email))
    or exists(select 1 from public.customer_team_members t where t.user_id=v_user or lower(t.email)=lower(p_email))
    or exists(select 1 from auth.sessions s where s.user_id=v_user) then raise exception 'Account is not eligible for internal enrollment' using errcode='42501'; end if;
  if exists(select 1 from jaad_auth_security.internal_staff_enrollment e where e.user_id=v_user) then
    if exists(select 1 from jaad_auth_security.internal_staff_enrollment e join public.profiles p on p.id=e.user_id where e.user_id=v_user and e.revoked_at is null and e.role_id=p_role and p.role_id=p_role and p.company_id=v_company and p.status='Active') then return v_user; end if;
    raise exception 'Existing staff enrollment must not be changed' using errcode='42501';
  end if;
  if exists(select 1 from public.profiles p where p.id=v_user and (p.company_id is not null and p.company_id<>v_company or p.status='Suspended')) then raise exception 'Account belongs to another scope or is suspended' using errcode='42501'; end if;
  insert into public.profiles(id,full_name,email,status,role_id,company_id)
    values(v_user,trim(p_name),lower(trim(p_email)),'Active',p_role,v_company)
    on conflict(id) do update set full_name=excluded.full_name,email=excluded.email,status=excluded.status,role_id=excluded.role_id,company_id=excluded.company_id;
  insert into jaad_auth_security.internal_staff_enrollment(user_id,role_id) values(v_user,p_role);
  insert into jaad_auth_security.internal_user_roles(user_id,role_id) values(v_user,p_role) on conflict(user_id,role_id) do nothing;
  insert into public.audit_log(actor_id,actor_name,action,entity_type,entity_id,details)
    values(v_actor,v_actor_name,'User created','user',v_user::text,jsonb_build_object('summary','Created '||trim(p_name)||' ('||lower(trim(p_email))||') with the '||v_role_name||' role.','email',lower(trim(p_email)),'roleName',v_role_name,'status','Active'));
  return v_user;
end $fn$;
revoke all on function public.jaad_complete_internal_staff_v1(text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.jaad_complete_internal_staff_v1(text,text,uuid) to authenticated;

-- A single conservative matcher, always restricted to JAAD's published internal articles.
create or replace function jaad_auth_security.jaad_kb_match_v1(p_question text)
returns text language plpgsql stable security definer set search_path='' as $fn$
declare v_normal text; v_answer text; v_terms text[]; v_score numeric; v_second numeric;
begin
  v_normal:=trim(regexp_replace(lower(p_question),'[^[:alnum:]]+',' ','g'));
  select k.answer into v_answer from public.kb_articles k
    join public.jaad_platform_config cfg on cfg.singleton and cfg.crm_company_id=k.company_id
    join public.companies c on c.id=k.company_id and c.company_kind='internal'
    where k.is_public and trim(k.answer)<>'' and trim(regexp_replace(lower(k.question),'[^[:alnum:]]+',' ','g'))=v_normal
    order by k.created_at desc,k.id limit 1;
  if v_answer is not null then return v_answer; end if;
  if p_question ~* 'https?://|^/api/|^JAAD_FILE:' or v_normal ~ '\m(not|never|cannot|cant|dont|without|except|and|but|or)\M' then return null; end if;
  v_terms:=pg_catalog.tsvector_to_array(pg_catalog.to_tsvector('pg_catalog.english'::regconfig,v_normal));
  if cardinality(v_terms)<2 then return null; end if;
  with articles as (
    select k.id,k.answer,pg_catalog.tsvector_to_array(pg_catalog.to_tsvector('pg_catalog.english'::regconfig,lower(k.question))) terms
      from public.kb_articles k join public.jaad_platform_config cfg on cfg.singleton and cfg.crm_company_id=k.company_id
      join public.companies c on c.id=k.company_id and c.company_kind='internal'
      where k.is_public and trim(k.answer)<>''
  ), matches as (
    select a.id,a.answer,(select count(*) from unnest(v_terms) t(term) where t.term=any(a.terms)) matched,cardinality(a.terms) total from articles a
  ), scores as (
    select id,answer,2.0*matched/nullif(cardinality(v_terms)+total,0) score from matches where matched>=2
  ), ranked as (
    select *,lead(score) over(order by score desc,id) as runner_up from scores
  )
  select answer,score,runner_up into v_answer,v_score,v_second from ranked order by score desc,id limit 1;
  if coalesce(v_score,0)<0.75 or (v_second is not null and v_score-v_second<0.15) then return null; end if;
  return v_answer;
end $fn$;
revoke all on function jaad_auth_security.jaad_kb_match_v1(text) from public,anon,authenticated,service_role;

-- Caller wrappers perform authorization. The private worker locks one conversation,
-- prevents duplicate replies, and never posts before 90 seconds.
create or replace function jaad_auth_security.jaad_delayed_kb_worker_v1(p_chat uuid,p_company uuid)
returns text language plpgsql security definer set search_path='' as $fn$
declare v_message uuid; v_question text; v_when timestamptz; v_answer text; v_sender text;
begin
  perform 1 from public.live_chats c where c.id=p_chat and c.company_id is not distinct from p_company and c.status in ('Open','Pending') for update;
  if not found then return 'CLOSED'; end if;
  if exists(select 1 from public.live_chat_messages m where m.chat_id=p_chat and m.company_id is not distinct from p_company and m.sender='agent')
    or exists(select 1 from jaad_auth_security.visitor_bot_handover h where h.chat_id=p_chat) then return 'HUMAN_TAKEOVER'; end if;
  select m.id,m.message,m.created_at,m.sender into v_message,v_question,v_when,v_sender
    from public.live_chat_messages m where m.chat_id=p_chat and m.company_id is not distinct from p_company
    order by m.created_at desc,m.id desc limit 1;
  if v_message is null or v_sender<>'customer' or v_when>now()-interval '90 seconds' or v_when<now()-interval '24 hours' then return 'NOT_DUE'; end if;
  if exists(select 1 from jaad_auth_security.kb_bot_responses b where b.message_id=v_message) then return 'ALREADY_PROCESSED'; end if;
  if lower(v_question) ~ '(human|real person|live agent|speak to an agent|talk to an agent|speak to someone|talk to someone)' then
    insert into jaad_auth_security.visitor_bot_handover(chat_id) values(p_chat) on conflict(chat_id) do nothing;
    v_answer:='Your conversation has been referred to our customer support team. A representative will assist you when available.';
  else
    v_answer:=jaad_auth_security.jaad_kb_match_v1(v_question);
  end if;
  insert into jaad_auth_security.kb_bot_responses(message_id,chat_id) values(v_message,p_chat) on conflict(message_id) do nothing;
  if not found then return 'ALREADY_PROCESSED'; end if;
  insert into public.live_chat_messages(chat_id,company_id,sender,message)
    values(p_chat,p_company,'bot',coalesce(v_answer,'Thank you for your message. I could not find a reliable answer in our knowledge base. Our support team can assist you further.'));
  return 'REPLIED';
end $fn$;
revoke all on function jaad_auth_security.jaad_delayed_kb_worker_v1(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.jaad_delayed_visitor_kb_v1(p_token_hash text)
returns text language plpgsql security definer set search_path='' as $fn$
declare v_chat uuid;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Forbidden' using errcode='42501'; end if;
  if p_token_hash is null then return 'INVALID_SESSION'; end if;
  v_chat:=public.jaad_validate_visitor_session(p_token_hash);
  if v_chat is null or not exists(select 1 from public.live_chats c where c.id=v_chat and c.company_id is null and c.user_id is null) then return 'INVALID_SESSION'; end if;
  return jaad_auth_security.jaad_delayed_kb_worker_v1(v_chat,null);
end $fn$;
revoke all on function public.jaad_delayed_visitor_kb_v1(text) from public,anon,authenticated,service_role;
grant execute on function public.jaad_delayed_visitor_kb_v1(text) to service_role;

create or replace function public.jaad_delayed_registered_kb_v1(p_customer_id uuid,p_company_id uuid)
returns text language plpgsql security definer set search_path='' as $fn$
declare v_chat uuid;
begin
  if auth.role() is distinct from 'authenticated' or not coalesce(public.jaad_registered_support_authorized(p_customer_id,p_company_id),false) then raise exception 'Forbidden' using errcode='42501'; end if;
  select c.id into v_chat from jaad_auth_security.registered_support_chats r
  join public.live_chats c on c.id=r.chat_id and c.company_id=r.company_id and c.user_id=r.user_id
  where r.user_id=auth.uid() and r.customer_id=p_customer_id and r.company_id=p_company_id and c.status in ('Open','Pending')
  order by c.created_at desc limit 1;
  if v_chat is null then return 'NO_CHAT'; end if;
  return jaad_auth_security.jaad_delayed_kb_worker_v1(v_chat,p_company_id);
end $fn$;
revoke all on function public.jaad_delayed_registered_kb_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.jaad_delayed_registered_kb_v1(uuid,uuid) to authenticated;
commit;
