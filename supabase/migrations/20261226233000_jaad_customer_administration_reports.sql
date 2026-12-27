-- Correct customer staff access without granting API roles access to private workspace mappings.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $guard$
BEGIN
  IF to_regprocedure('public.jaad_customer_session_is_verified()') IS NULL
     OR to_regprocedure('public.jaad_get_customer_staff_roles(uuid)') IS NULL
     OR to_regclass('public.customer_announcements') IS NULL THEN
    RAISE EXCEPTION 'Expected Stage 10 dependencies missing';
  END IF;
  PERFORM id, customer_id, user_id, email, name, role, status, permitted_modules, invited_at,
    accepted_at,status_changed_at,status_changed_by,removed_at FROM public.customer_team_members LIMIT 0;
  PERFORM id,customer_id FROM public.customer_announcements LIMIT 0;
  PERFORM id,company_id,tracking_no,customer_name,origin,destination,type,status,pickup_date,declared_value FROM public.bookings LIMIT 0;
  PERFORM id,company_id,invoice_no,customer_name,amount,status,invoice_date FROM public.invoices LIMIT 0;
  PERFORM id,company_id,name,department,role_title,status FROM public.employees LIMIT 0;
  PERFORM id,company_id,plate,type,status,next_service_date FROM public.fleet_vehicles LIMIT 0;
  PERFORM id,company_id,company,contact_name,priority,status,value FROM public.leads LIMIT 0;
  PERFORM id,company_id,name,contact,status FROM public.customers LIMIT 0;
  PERFORM id,company_id,name,phone,status FROM public.drivers LIMIT 0;
  PERFORM id,company_id,sku,name,qty,reorder_level FROM public.inventory_items LIMIT 0;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid IN (
    'public.customer_team_members'::regclass,'public.customer_announcements'::regclass,
    'public.bookings'::regclass,'public.invoices'::regclass,'public.employees'::regclass,
    'public.fleet_vehicles'::regclass,'public.leads'::regclass,'public.customers'::regclass,
    'public.drivers'::regclass,'public.inventory_items'::regclass) AND NOT relrowsecurity)
    THEN RAISE EXCEPTION 'Expected row-level security is not enabled'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.jaad_stage10_staff_owner(p_customer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL
 AND public.jaad_customer_session_is_verified() IS TRUE
 AND EXISTS (
   SELECT 1 FROM public.customers c
   JOIN public.companies co ON co.id=c.company_id AND co.company_kind='customer' AND co.owner_user_id=c.user_id
   JOIN public.jaad_customer_workspaces w ON w.customer_id=c.id AND w.company_id=co.id
   WHERE c.id=p_customer_id AND lower(c.status)='active' AND c.user_id=auth.uid()
 )
$$;

CREATE OR REPLACE FUNCTION public.jaad_stage10_staff_list(p_customer_id uuid,p_include_removed boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'Staff account access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.invited_at DESC,q.id)
  FROM (SELECT m.id,m.email,m.name,m.role,m.status,m.permitted_modules,m.invited_at,
    m.accepted_at,m.status_changed_at,m.status_changed_by,m.removed_at
    FROM public.customer_team_members m
    WHERE m.customer_id=p_customer_id AND (p_include_removed IS TRUE OR m.status<>'Removed')
    ORDER BY m.invited_at DESC,m.id LIMIT 1001) q),'[]'::jsonb);
END $$;

-- Preserve existing role-resolution logic; only return the requested company's membership rows.
CREATE OR REPLACE FUNCTION public.jaad_stage10_staff_assignments(p_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'Staff account access denied' USING ERRCODE='42501'; END IF;
 SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO v
 FROM public.jaad_get_customer_staff_roles(p_customer_id) r;
 -- Support either a table-returning routine or a single JSON array.
 IF jsonb_array_length(v)=1 AND jsonb_typeof(v->0)='array' THEN v:=v->0; END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(v) j WHERE jsonb_typeof(j)<>'object'
    OR NOT (j ? 'membership_id' AND j ? 'role_id' AND j ? 'role_name')) THEN
    RAISE EXCEPTION 'Unexpected staff role response'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('membership_id',j->>'membership_id',
    'role_id',j->>'role_id','role_name',j->>'role_name'))
    FROM jsonb_array_elements(v) j JOIN public.customer_team_members m
    ON m.id::text=j->>'membership_id' AND m.customer_id=p_customer_id),'[]'::jsonb);
END $$;

-- Status-only transition. No role, invitation, password or tenant identifiers can be modified.
CREATE OR REPLACE FUNCTION public.jaad_stage10_staff_status(p_customer_id uuid,p_membership_id uuid,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_email text; n integer;
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'Staff account access denied' USING ERRCODE='42501'; END IF;
 IF p_status IS NULL OR p_status NOT IN ('Active','Suspended','Removed') THEN
   RAISE EXCEPTION 'Invalid staff status' USING ERRCODE='22023'; END IF;
 SELECT email INTO actor_email FROM auth.users WHERE id=auth.uid();
 IF actor_email IS NULL THEN RAISE EXCEPTION 'Staff account access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.customer_team_members m
 SET status=p_status,status_changed_at=now(),status_changed_by=actor_email,
     removed_at=CASE WHEN p_status='Removed' THEN now() ELSE m.removed_at END
 WHERE m.id=p_membership_id AND m.customer_id=p_customer_id
 AND m.user_id IS DISTINCT FROM auth.uid() AND m.removed_at IS NULL
 AND ((p_status='Removed' AND m.status IN ('Invited','Active','Suspended'))
   OR (p_status='Active' AND m.status='Suspended' AND m.user_id IS NOT NULL AND m.accepted_at IS NOT NULL)
   OR (p_status='Suspended' AND m.status='Active' AND m.user_id IS NOT NULL AND m.accepted_at IS NOT NULL));
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_staff_owner(uuid),public.jaad_stage10_staff_list(uuid,boolean),
 public.jaad_stage10_staff_assignments(uuid),public.jaad_stage10_staff_status(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_staff_owner(uuid),public.jaad_stage10_staff_list(uuid,boolean),
 public.jaad_stage10_staff_assignments(uuid),public.jaad_stage10_staff_status(uuid,uuid,text) TO authenticated;

DO $verify$
DECLARE f regprocedure;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.jaad_stage10_staff_owner(uuid)'::regprocedure,
 'public.jaad_stage10_staff_list(uuid,boolean)'::regprocedure,'public.jaad_stage10_staff_assignments(uuid)'::regprocedure,
 'public.jaad_stage10_staff_status(uuid,uuid,text)'::regprocedure] LOOP
 IF has_function_privilege('anon',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE')
 OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=f AND prosecdef AND proconfig @> ARRAY['search_path=""'])
 THEN RAISE EXCEPTION 'Staff function security check failed'; END IF;
 END LOOP;
END $verify$;
COMMIT;
SELECT 'JAAD_CUSTOMER_ADMIN_REPORTS_APPLIED' AS migration_status;
