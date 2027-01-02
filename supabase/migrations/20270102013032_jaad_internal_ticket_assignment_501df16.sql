-- The optional assignment is an internal-only field. Existing customer tickets
-- and unassigned tickets do not enter the membership validation path.
begin;
set local lock_timeout='5s';
alter table public.tickets add column if not exists jaad_assigned_staff_id uuid;
create or replace function jaad_platform_guard.check_internal_ticket_assignee_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.jaad_assigned_staff_id is null then return new; end if;
 if not exists(select 1 from public.jaad_platform_config cfg
   join public.companies c on c.id=cfg.crm_company_id and c.company_kind='internal'
   where cfg.singleton and c.id=new.company_id)
 or public.jaad_team_chat_user_belongs_to_company(new.company_id,new.jaad_assigned_staff_id) is not true then
  raise exception 'Eligible internal staff member required' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function jaad_platform_guard.check_internal_ticket_assignee_v1() from public,anon,authenticated,service_role;
create trigger jaad_check_internal_ticket_assignee_v1 before insert or update of jaad_assigned_staff_id,company_id on public.tickets
for each row execute function jaad_platform_guard.check_internal_ticket_assignee_v1();
commit;
