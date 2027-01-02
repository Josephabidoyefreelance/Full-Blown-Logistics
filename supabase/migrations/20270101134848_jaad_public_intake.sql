-- Additive migration. Existing rows, RLS policies, grants and booking generators stay unchanged.
begin;
set local lock_timeout = '5s';
alter table public.leads add column if not exists public_intake_id uuid unique, add column if not exists public_intake_source text;
alter table public.bookings add column if not exists public_intake_id uuid unique, add column if not exists public_intake_source text,
  add column if not exists requested_service text, add column if not exists sender_phone_2 text, add column if not exists receiver_phone_2 text;
create index if not exists jaad_leads_intake_rate_idx on public.leads(company_id,phone,created_at) where public_intake_id is not null;
create index if not exists jaad_bookings_intake_rate_idx on public.bookings(company_id,sender_phone,created_at) where public_intake_id is not null;

create or replace function public.jaad_public_intake_v1(p_kind text,p_request uuid,p_data jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  v_company uuid; v_currency text; v_phone text; v_channel text; v_service text; v_mode text;
  v_booking uuid; v_cargo jsonb; v_count bigint; v_pickup date; v_delivery date;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Forbidden' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('lead','booking') or p_request is null or
     jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>30000 then
    raise exception 'Invalid intake'; end if;
  select id into strict v_company from public.companies where company_kind='internal';
  select currency into strict v_currency from public.company_workspace_settings where company_id=v_company;
  v_channel:=p_data->>'channel'; v_service:=p_data->>'service';
  if v_channel is null or v_channel not in ('website','whatsapp','instagram','facebook','tiktok','linkedin','other') or
     v_service is null or v_service not in ('Bike delivery','Car / van delivery','Truck / haulage','Road freight','Air freight','Sea freight','Other') or
     coalesce(length(trim(p_data->>'origin')),0) not between 1 and 200 or
     coalesce(length(trim(p_data->>'destination')),0) not between 1 and 200 or
     coalesce(length(p_data->>'email'),0)>254 then raise exception 'Invalid route or service'; end if;
  v_mode:=case v_service when 'Truck / haulage' then 'Haulage' when 'Air freight' then 'Air' when 'Sea freight' then 'Sea' else 'Road' end;
  v_phone:=case p_kind when 'lead' then p_data->>'phone' else p_data->>'sender_phone' end;
  if v_phone is null or v_phone !~ '^\+?[0-9]{7,15}$' then raise exception 'Invalid phone'; end if;
  -- Serialize retries and throttle same-contact submissions. No public data returned.
  perform pg_advisory_xact_lock(hashtextextended(v_company::text||':'||p_kind||':'||p_request::text,0));
  if p_kind='lead' then
    if exists(select 1 from public.leads where public_intake_id=p_request and company_id=v_company) then return true; end if;
  else
    if exists(select 1 from public.bookings where public_intake_id=p_request and company_id=v_company) then return true; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_company::text||':'||p_kind||':'||v_phone,1));
  if p_kind='lead' then
    select count(*) into v_count from public.leads where company_id=v_company and phone=v_phone and public_intake_id is not null and created_at>now()-interval '10 minutes';
    if v_count>=5 then raise exception 'Too many requests'; end if;
    if coalesce(length(trim(p_data->>'contact_name')),0) not between 1 and 120 or
       coalesce(length(p_data->>'company'),0)>150 or coalesce(length(trim(p_data->>'requirements')),0) not between 1 and 2000 then raise exception 'Invalid lead'; end if;
    insert into public.leads(company_id,company,contact_name,email,phone,source,transport_mode,origin,destination,requirements,currency,public_intake_id,public_intake_source)
    values(v_company,coalesce(nullif(trim(p_data->>'company'),''),'Individual'),p_data->>'contact_name',nullif(p_data->>'email',''),v_phone,
           case v_channel when 'website' then 'Website' when 'other' then 'Other' else 'Social Media' end,
           v_mode,p_data->>'origin',p_data->>'destination','Requested service: '||v_service||E'\n'||(p_data->>'requirements'),v_currency,p_request,v_channel);
  else
    select count(*) into v_count from public.bookings where company_id=v_company and sender_phone=v_phone and public_intake_id is not null and created_at>now()-interval '10 minutes';
    if v_count>=5 then raise exception 'Too many requests'; end if;
    if coalesce(length(trim(p_data->>'sender_name')),0) not between 1 and 120 or
       coalesce(length(trim(p_data->>'receiver_name')),0) not between 1 and 120 or
       coalesce(length(trim(p_data->>'sender_address')),0) not between 1 and 500 or
       coalesce(length(trim(p_data->>'receiver_address')),0) not between 1 and 500 or
       coalesce(p_data->>'receiver_phone','') !~ '^\+?[0-9]{7,15}$' or
       (p_data->>'sender_phone_2' is not null and (p_data->>'sender_phone_2' !~ '^\+?[0-9]{7,15}$' or p_data->>'sender_phone_2'=v_phone)) or
       (p_data->>'receiver_phone_2' is not null and (p_data->>'receiver_phone_2' !~ '^\+?[0-9]{7,15}$' or p_data->>'receiver_phone_2'=p_data->>'receiver_phone')) or
       coalesce(length(p_data->>'weight'),0)>60 or coalesce(length(p_data->>'notes'),0)>1500 or
       coalesce(p_data->>'pickup_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or
       (p_data->>'delivery_time' is not null and (p_data->>'delivery_date' is null or p_data->>'delivery_time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')) or
       coalesce(p_data->>'declared_value','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' or
       jsonb_typeof(p_data->'cargo') is distinct from 'array' then raise exception 'Invalid booking'; end if;
    v_pickup:=(p_data->>'pickup_date')::date; v_delivery:=(p_data->>'delivery_date')::date;
    if v_pickup is null or v_pickup<(now() at time zone 'Africa/Lagos')::date or
       v_delivery<v_pickup or (v_delivery=v_pickup and (p_data->>'delivery_time')::time<(p_data->>'pickup_time')::time) or
       jsonb_array_length(p_data->'cargo') not between 1 and 20 then raise exception 'Invalid dates or cargo'; end if;
    -- Declared value is explicitly in NGN on this Nigerian public form; never infer a different currency.
    insert into public.bookings(company_id,customer_name,origin,destination,type,status,pickup_date,pickup_time,delivery_date,delivery_time,
      weight,declared_value,currency,notes,sender_name,sender_email,sender_phone,sender_phone_2,sender_address,receiver_name,receiver_phone,receiver_phone_2,receiver_address,
      public_intake_id,public_intake_source,requested_service)
    values(v_company,p_data->>'sender_name',p_data->>'origin',p_data->>'destination',v_mode,'Pending',v_pickup,(p_data->>'pickup_time')::time,v_delivery,(p_data->>'delivery_time')::time,
      nullif(p_data->>'weight',''),(p_data->>'declared_value')::numeric,'NGN',nullif(p_data->>'notes',''),p_data->>'sender_name',nullif(p_data->>'email',''),v_phone,p_data->>'sender_phone_2',
      p_data->>'sender_address',p_data->>'receiver_name',p_data->>'receiver_phone',p_data->>'receiver_phone_2',p_data->>'receiver_address',p_request,v_channel,v_service)
    returning id into v_booking;
    for v_cargo in select value from jsonb_array_elements(p_data->'cargo') loop
      if jsonb_typeof(v_cargo) is distinct from 'object' or coalesce(length(trim(v_cargo->>'description')),0) not between 1 and 300 or
        coalesce(v_cargo->>'quantity','') !~ '^[0-9]{1,6}$' or (v_cargo->>'quantity')::int<1 or
        (coalesce(v_cargo->>'gross_weight','')<>'' and v_cargo->>'gross_weight' !~ '^[0-9]{1,8}(\.[0-9]{1,3})?$') then raise exception 'Invalid cargo'; end if;
      insert into public.booking_cargo_items(company_id,booking_id,description,quantity,gross_weight,unit)
      values(v_company,v_booking,v_cargo->>'description',v_cargo->>'quantity',nullif(v_cargo->>'gross_weight',''),'kg');
    end loop;
  end if;
  return true;
end;
$fn$;
revoke all on function public.jaad_public_intake_v1(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.jaad_public_intake_v1(text,uuid,jsonb) to service_role;
commit;
