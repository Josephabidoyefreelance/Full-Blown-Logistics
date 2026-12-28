-- JAAD Stage 10: scoped service repairs and surveys. No billing/payment/calling changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';
CREATE OR REPLACE FUNCTION public.jaad_stage10_customer_active(p_customer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (SELECT 1 FROM public.customers c
 JOIN public.companies co ON co.id=c.company_id AND co.company_kind='customer' AND co.owner_user_id=c.user_id
 JOIN public.jaad_customer_workspaces w ON w.customer_id=c.id AND w.company_id=c.company_id
 JOIN public.company_subscriptions s ON s.company_id=c.company_id
 WHERE c.id=p_customer AND lower(c.status::text)='active' AND s.admin_suspended IS FALSE
 AND lower(s.status::text) IN ('active','trialing') AND s.current_period_end>now()
 AND s.plan_code IN ('basic','standard','business','premium'))
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_customer_active(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.jaad_stage10_internal_scope(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND public.jaad_admin_session_is_verified() IS TRUE
 AND public.jaad_current_company_id()=p_company AND EXISTS (
 SELECT 1 FROM public.companies c WHERE c.id=p_company AND c.company_kind IS DISTINCT FROM 'customer'
 AND NOT EXISTS (SELECT 1 FROM public.jaad_customer_workspaces w WHERE w.company_id=c.id))
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_internal_scope(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_internal_scope(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.jaad_stage10_scope(p_company uuid,p_customer uuid,p_module text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_customer IS NULL THEN
 public.jaad_stage10_internal_scope(p_company) IS TRUE AND public.auth_has_module(CASE WHEN p_module='clock-tracker' THEN 'clock' ELSE p_module END) IS TRUE
 ELSE public.jaad_customer_session_is_verified() IS TRUE AND public.jaad_stage10_customer_active(p_customer) IS TRUE
 AND public.jaad_customer_has_tenant_module(p_customer,p_module) IS TRUE
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=p_customer AND c.company_id=p_company)
 END
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_scope(uuid,uuid,text) FROM PUBLIC,anon,authenticated;

-- Keep the existing ticket constraint's permitted legacy values, and add the exact UI channels.
DO $ticket$
DECLARE expr text; cols smallint[]; channel_number smallint;
BEGIN
 SELECT attnum INTO channel_number FROM pg_attribute WHERE attrelid='public.tickets'::regclass AND attname='channel' AND NOT attisdropped;
 SELECT pg_get_expr(conbin,conrelid), conkey INTO expr,cols FROM pg_constraint WHERE conrelid='public.tickets'::regclass AND conname='tickets_channel_check' AND contype='c';
 IF expr IS NULL OR channel_number IS NULL OR cols IS DISTINCT FROM ARRAY[channel_number] THEN RAISE EXCEPTION 'Unexpected tickets channel constraint; inspect schema'; END IF;
 IF expr NOT LIKE '%Live Chat%' OR expr NOT LIKE '%SMS%' OR expr NOT LIKE '%Email%' OR expr NOT LIKE '%Call%' OR expr NOT LIKE '%WhatsApp%' THEN
 EXECUTE 'ALTER TABLE public.tickets DROP CONSTRAINT tickets_channel_check';
 EXECUTE format('ALTER TABLE public.tickets ADD CONSTRAINT tickets_channel_check CHECK ((%s) OR channel IN (''Email'',''Call'',''Live Chat'',''SMS'',''WhatsApp'',''Web chat''))',expr);
 END IF;
END $ticket$;

-- Existing company notice records are preserved. Add only missing scheduling fields.
ALTER TABLE public.customer_announcements ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal';
ALTER TABLE public.customer_announcements ADD COLUMN IF NOT EXISTS publish_at timestamptz;
ALTER TABLE public.customer_announcements ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE public.customer_announcements ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.customer_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_announcements FROM PUBLIC,anon,authenticated;
DO $company_notice_grants$ DECLARE r record; BEGIN FOR r IN SELECT attname FROM pg_attribute WHERE attrelid='public.customer_announcements'::regclass AND attnum>0 AND NOT attisdropped LOOP EXECUTE format('REVOKE ALL (%I) ON public.customer_announcements FROM PUBLIC,anon,authenticated',r.attname); END LOOP; END $company_notice_grants$;
CREATE INDEX IF NOT EXISTS jaad_company_announcements_lookup ON public.customer_announcements(customer_id,created_at DESC);

CREATE OR REPLACE FUNCTION public.jaad_stage10_staff_owner(p_customer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL
 AND public.jaad_customer_session_is_verified() IS TRUE
 AND public.jaad_customer_has_tenant_module(p_customer_id,'dashboard') IS TRUE
 AND public.jaad_stage10_customer_active(p_customer_id) IS TRUE
 AND EXISTS (
   SELECT 1 FROM public.customers c
   JOIN public.companies co ON co.id=c.company_id AND co.company_kind='customer' AND co.owner_user_id=c.user_id
   JOIN public.jaad_customer_workspaces w ON w.customer_id=c.id AND w.company_id=co.id
   WHERE c.id=p_customer_id AND lower(c.status::text)='active' AND c.user_id=auth.uid()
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


CREATE OR REPLACE FUNCTION public.jaad_stage10_company_announcements(p_customer uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_customer_session_is_verified() IS NOT TRUE OR public.jaad_stage10_customer_active(p_customer) IS NOT TRUE OR public.jaad_customer_has_tenant_module(p_customer,'dashboard') IS NOT TRUE
 THEN RAISE EXCEPTION 'Company notice access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM
 (SELECT a.id,a.title,a.body,a.created_at,COALESCE(a.priority,'normal') AS priority,COALESCE(a.publish_at,a.created_at) AS publish_at,a.expires_at
 FROM public.customer_announcements a WHERE a.customer_id=p_customer
 AND (public.jaad_stage10_staff_owner(p_customer) IS TRUE OR (COALESCE(a.publish_at,a.created_at)<=now() AND (a.expires_at IS NULL OR a.expires_at>now())))
 ORDER BY a.created_at DESC LIMIT least(100,greatest(1,coalesce(p_limit,5)))) q),'[]'::jsonb);
END $$;
CREATE OR REPLACE FUNCTION public.jaad_stage10_publish_company_announcement(p_customer uuid,p_title text,p_body text,p_publish_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE new_id uuid;
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer) IS NOT TRUE THEN RAISE EXCEPTION 'Company owner required' USING ERRCODE='42501'; END IF;
 IF length(trim(coalesce(p_title,''))) NOT BETWEEN 3 AND 120 OR length(trim(coalesce(p_body,''))) NOT BETWEEN 3 AND 5000 OR p_publish_at IS NULL OR p_publish_at<now()-interval '5 minutes' OR p_publish_at>now()+interval '366 days' THEN RAISE EXCEPTION 'Invalid notice'; END IF;
 INSERT INTO public.customer_announcements(customer_id,created_by,title,body,priority,publish_at,expires_at)
 VALUES(p_customer,auth.uid(),trim(p_title),trim(p_body),'normal',p_publish_at,null) RETURNING id INTO new_id;
 RETURN new_id;
END $$;
CREATE OR REPLACE FUNCTION public.jaad_stage10_delete_company_announcement(p_customer uuid,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer) IS NOT TRUE THEN RAISE EXCEPTION 'Company owner required' USING ERRCODE='42501'; END IF;
 DELETE FROM public.customer_announcements WHERE customer_id=p_customer AND id=p_id;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_company_announcements(uuid,integer),public.jaad_stage10_publish_company_announcement(uuid,text,text,timestamptz),public.jaad_stage10_delete_company_announcement(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_company_announcements(uuid,integer),public.jaad_stage10_publish_company_announcement(uuid,text,text,timestamptz),public.jaad_stage10_delete_company_announcement(uuid,uuid) TO authenticated;

CREATE TABLE IF NOT EXISTS public.jaad_workspace_calendar_tokens(
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 access_token text,refresh_token text,expiry_date bigint,scope text,
 pending_state_hash text,pending_expires_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(company_id,user_id)
);
ALTER TABLE public.jaad_workspace_calendar_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_workspace_calendar_tokens FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.jaad_workspace_calendar_tokens FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.jaad_workspace_calendar_tokens TO service_role;

CREATE INDEX IF NOT EXISTS jaad_clock_company_user_history ON public.clock_entries(company_id,user_id,clock_in DESC);
CREATE INDEX IF NOT EXISTS jaad_clock_company_user_open ON public.clock_entries(company_id,user_id) WHERE clock_out IS NULL;
CREATE OR REPLACE FUNCTION public.jaad_stage10_clock_in(p_company uuid,p_customer uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE caller uuid:=auth.uid(); staff_name text;
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'clock-tracker') IS NOT TRUE THEN RAISE EXCEPTION 'Clock access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company::text||':'||caller::text,0));
 IF EXISTS(SELECT 1 FROM public.clock_entries WHERE company_id=p_company AND user_id=caller AND clock_out IS NULL) THEN RAISE EXCEPTION 'Already clocked in' USING ERRCODE='23505'; END IF;
 SELECT COALESCE(NULLIF(p.full_name,''),u.email,'Staff member') INTO staff_name FROM auth.users u LEFT JOIN public.profiles p ON p.id=u.id WHERE u.id=caller;
 INSERT INTO public.clock_entries(company_id,user_id,user_name,clock_in,paused_at,paused_seconds,idle_seconds)
 VALUES(p_company,caller,COALESCE(staff_name,'Staff member'),now(),null,0,0);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_clock_in(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_clock_in(uuid,uuid) TO authenticated;

-- A bounded shared provider budget; no customer keys or separate provider subscription.
CREATE TABLE IF NOT EXISTS public.jaad_ai_daily_requests(company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE, day date NOT NULL,requests integer NOT NULL CHECK(requests BETWEEN 1 AND 100),PRIMARY KEY(company_id,day));
ALTER TABLE public.jaad_ai_daily_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_ai_daily_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.jaad_ai_daily_requests FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.jaad_stage10_ai_quota(p_company uuid,p_customer uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'ai-chat') IS NOT TRUE THEN RETURN false; END IF;
 INSERT INTO public.jaad_ai_daily_requests(company_id,day,requests) VALUES(p_company,(now() AT TIME ZONE 'UTC')::date,1)
 ON CONFLICT(company_id,day) DO UPDATE SET requests=public.jaad_ai_daily_requests.requests+1 WHERE public.jaad_ai_daily_requests.requests<100;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_ai_quota(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_ai_quota(uuid,uuid) TO authenticated;
DO $guard$
BEGIN
  IF to_regprocedure('public.jaad_customer_session_is_verified()') IS NULL
     OR to_regprocedure('public.jaad_admin_session_is_verified()') IS NULL
     OR to_regclass('public.customer_announcements') IS NULL
     OR to_regclass('jaad_auth_security.internal_staff_enrollment') IS NULL
     OR to_regclass('jaad_auth_security.customer_account_bans') IS NULL THEN
    RAISE EXCEPTION 'Expected production announcement and session dependencies are missing';
  END IF;
  PERFORM id,title,body,created_at,publish_at,expires_at FROM public.announcements LIMIT 0;
  PERFORM user_id,revoked_at FROM jaad_auth_security.internal_staff_enrollment LIMIT 0;
  PERFORM user_id,banned FROM jaad_auth_security.customer_account_bans LIMIT 0;
  PERFORM id,status,role_id FROM public.profiles LIMIT 0;
  PERFORM id,email_confirmed_at,banned_until FROM auth.users LIMIT 0;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.customer_announcements'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'Company announcement RLS must remain enabled';
  END IF;
END $guard$;

ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'internal';
ALTER TABLE public.announcements ALTER COLUMN audience SET DEFAULT 'internal';
ALTER TABLE public.announcements ALTER COLUMN audience SET NOT NULL;
ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS jaad_platform_announcement_audience;
ALTER TABLE public.announcements ADD CONSTRAINT jaad_platform_announcement_audience CHECK (audience IN ('internal','external'));
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS jaad_platform_announcements_audience_publish_idx
  ON public.announcements(audience,publish_at DESC);

-- API roles cannot list, create, delete or obtain columns of platform notices directly.
-- Existing verified Super Admin server actions use service_role.
REVOKE ALL ON public.announcements FROM PUBLIC,anon,authenticated;
DO $grants$
DECLARE r record;
BEGIN
 FOR r IN SELECT attname FROM pg_attribute WHERE attrelid='public.announcements'::regclass AND attnum>0 AND NOT attisdropped LOOP
  EXECUTE format('REVOKE ALL (%I) ON public.announcements FROM PUBLIC,anon,authenticated',r.attname);
 END LOOP;
END $grants$;
DROP POLICY IF EXISTS jaad_platform_announcement_no_direct_api_read ON public.announcements;
CREATE POLICY jaad_platform_announcement_no_direct_api_read ON public.announcements AS RESTRICTIVE FOR SELECT TO authenticated,anon USING (false);

-- Only the authenticated, verified caller can request notices; portal argument
-- is not authorization. Customer callers can never receive internal notices.
CREATE OR REPLACE FUNCTION public.jaad_read_platform_announcements(p_portal text)
RETURNS TABLE(id uuid,title text,body text,created_at timestamptz,publish_at timestamptz,expires_at timestamptz,audience text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE caller uuid:=auth.uid();
BEGIN
 IF caller IS NULL OR p_portal IS NULL OR p_portal NOT IN ('internal','customer')
    OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=caller
      AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())) THEN
   RAISE EXCEPTION 'Announcement access denied' USING ERRCODE='42501';
 END IF;
 IF p_portal='internal' THEN
   IF public.jaad_admin_session_is_verified() IS NOT TRUE
      OR NOT EXISTS (SELECT 1 FROM jaad_auth_security.internal_staff_enrollment e WHERE e.user_id=caller AND e.revoked_at IS NULL)
      OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=caller AND lower(p.status)='active' AND p.role_id IS NOT NULL)
   THEN RAISE EXCEPTION 'Announcement access denied' USING ERRCODE='42501'; END IF;
 ELSE
   IF public.jaad_customer_session_is_verified() IS NOT TRUE
      OR EXISTS (SELECT 1 FROM jaad_auth_security.internal_staff_enrollment e WHERE e.user_id=caller AND e.revoked_at IS NULL)
      OR EXISTS (SELECT 1 FROM jaad_auth_security.customer_account_bans b WHERE b.user_id=caller AND b.banned)
   THEN RAISE EXCEPTION 'Announcement access denied' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN QUERY SELECT a.id,a.title::text,a.body::text,a.created_at,COALESCE(a.publish_at,a.created_at),a.expires_at,a.audience::text
  FROM public.announcements a
  WHERE (p_portal='internal' OR a.audience='external')
    AND COALESCE(a.publish_at,a.created_at)<=now()
    AND (a.expires_at IS NULL OR a.expires_at>now())
  ORDER BY COALESCE(a.publish_at,a.created_at) DESC,a.id DESC
  LIMIT 50;
END $$;
REVOKE ALL ON FUNCTION public.jaad_read_platform_announcements(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_read_platform_announcements(text) TO authenticated;

DO $verify$
BEGIN
 IF has_table_privilege('anon','public.announcements','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','public.announcements','SELECT,INSERT,UPDATE,DELETE')
 OR has_any_column_privilege('anon','public.announcements','SELECT,INSERT,UPDATE')
 OR has_any_column_privilege('authenticated','public.announcements','SELECT,INSERT,UPDATE')
 OR has_function_privilege('anon','public.jaad_read_platform_announcements(text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.jaad_read_platform_announcements(text)','EXECUTE')
 OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.jaad_read_platform_announcements(text)'::regprocedure AND prosecdef AND proconfig @> ARRAY['search_path=""'])
 OR NOT has_table_privilege('service_role','public.announcements','SELECT')
 OR NOT has_table_privilege('service_role','public.announcements','INSERT')
 OR NOT has_table_privilege('service_role','public.announcements','DELETE')
 THEN RAISE EXCEPTION 'Platform announcement privilege check failed'; END IF;
END $verify$;

CREATE TABLE IF NOT EXISTS public.jaad_surveys(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 customer_id uuid REFERENCES public.customers(id) ON DELETE CASCADE, created_by uuid NOT NULL REFERENCES auth.users(id),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 150), description text NOT NULL DEFAULT '' CHECK(length(description)<=3000),
 questions jsonb NOT NULL CHECK(jsonb_typeof(questions)='array'), status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','closed')),
 public_token uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.jaad_survey_responses(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, survey_id uuid NOT NULL REFERENCES public.jaad_surveys(id) ON DELETE CASCADE,
 submission_id uuid NOT NULL, answers jsonb NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now(), UNIQUE(survey_id,submission_id)
);
CREATE INDEX IF NOT EXISTS jaad_survey_scope ON public.jaad_surveys(company_id,customer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS jaad_survey_response_time ON public.jaad_survey_responses(survey_id,submitted_at DESC);
ALTER TABLE public.jaad_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_surveys FORCE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_survey_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_survey_responses FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.jaad_surveys,public.jaad_survey_responses FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.jaad_survey_validate_questions(p_questions jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE q jsonb; opt jsonb; keys text[]:='{}';
BEGIN
 IF p_questions IS NULL OR jsonb_typeof(p_questions)<>'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_questions) NOT BETWEEN 1 AND 30 OR octet_length(p_questions::text)>60000 THEN RETURN false; END IF;
 FOR q IN SELECT * FROM jsonb_array_elements(p_questions) LOOP
  IF jsonb_typeof(q)<>'object' OR coalesce(q->>'id','') !~ '^[0-9a-f-]{36}$' OR q->>'id'=ANY(keys)
    OR length(trim(coalesce(q->>'label',''))) NOT BETWEEN 1 AND 300 OR coalesce(q->>'type','') NOT IN ('short','long','single','multiple','rating','yesno')
    OR jsonb_typeof(q->'required') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
  keys:=array_append(keys,q->>'id');
  IF q->>'type' IN ('single','multiple') THEN
    IF jsonb_typeof(q->'options') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(q->'options') NOT BETWEEN 2 AND 12 THEN RETURN false; END IF;
    IF (SELECT count(DISTINCT v) FROM jsonb_array_elements_text(q->'options') v)<>jsonb_array_length(q->'options') THEN RETURN false; END IF;
    FOR opt IN SELECT * FROM jsonb_array_elements(q->'options') LOOP
      IF jsonb_typeof(opt)<>'string' OR length(trim(opt#>>'{}')) NOT BETWEEN 1 AND 150 THEN RETURN false; END IF;
    END LOOP;
  END IF;
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.jaad_survey_validate_questions(jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.jaad_surveys_list(p_company uuid,p_customer uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (
 SELECT id,title,description,questions,status,public_token,created_at,
 (SELECT count(*) FROM public.jaad_survey_responses r WHERE r.survey_id=s.id) AS responses
 FROM public.jaad_surveys s WHERE s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer
 ORDER BY created_at DESC LIMIT 100) q),'[]'::jsonb);
END $$;
CREATE OR REPLACE FUNCTION public.jaad_survey_save(p_company uuid,p_customer uuid,p_id uuid,p_title text,p_description text,p_questions jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501'; END IF;
 IF length(trim(coalesce(p_title,''))) NOT BETWEEN 1 AND 150 OR length(coalesce(p_description,''))>3000 OR public.jaad_survey_validate_questions(p_questions) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid survey'; END IF;
 IF p_id IS NULL THEN INSERT INTO public.jaad_surveys(company_id,customer_id,created_by,title,description,questions) VALUES(p_company,p_customer,auth.uid(),trim(p_title),coalesce(p_description,''),p_questions) RETURNING id INTO result;
 ELSE UPDATE public.jaad_surveys SET title=trim(p_title),description=coalesce(p_description,''),questions=p_questions WHERE id=p_id AND company_id=p_company AND customer_id IS NOT DISTINCT FROM p_customer AND status='draft' RETURNING id INTO result; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Draft unavailable'; END IF;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.jaad_survey_status(p_company uuid,p_customer uuid,p_id uuid,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.jaad_surveys SET status=p_status WHERE id=p_id AND company_id=p_company AND customer_id IS NOT DISTINCT FROM p_customer
 AND ((status IN ('draft','closed') AND p_status='published') OR (status='published' AND p_status='closed'));
 RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION public.jaad_survey_results(p_company uuid,p_customer uuid,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE survey public.jaad_surveys%ROWTYPE; total bigint; stats jsonb;
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO survey FROM public.jaad_surveys s WHERE s.id=p_id AND s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer;
 IF NOT FOUND THEN RAISE EXCEPTION 'Survey unavailable'; END IF;
 SELECT count(*) INTO total FROM public.jaad_survey_responses WHERE survey_id=p_id;
 SELECT COALESCE(jsonb_object_agg(z.question,z.counts),'{}'::jsonb) INTO stats FROM (
 SELECT e.key AS question,jsonb_object_agg(e.value,e.n) AS counts FROM (
 SELECT q.key,x.value,count(*) AS n FROM public.jaad_survey_responses r CROSS JOIN LATERAL jsonb_each(r.answers) q
 CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(q.value)='array' THEN q.value ELSE jsonb_build_array(q.value) END) x(value)
 WHERE r.survey_id=p_id AND EXISTS(SELECT 1 FROM jsonb_array_elements(survey.questions) j WHERE j->>'id'=q.key AND j->>'type' IN ('single','multiple','yesno','rating'))
 GROUP BY q.key,x.value) e GROUP BY e.key) z;
 RETURN jsonb_build_object('total',total,'counts',stats,'recent',COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC) FROM (SELECT id,answers,submitted_at FROM public.jaad_survey_responses WHERE survey_id=p_id ORDER BY submitted_at DESC LIMIT 100) q),'[]'::jsonb));
END $$;

-- Only service role may obtain a public form by its unguessable token or accept submissions.
CREATE OR REPLACE FUNCTION public.jaad_survey_public(p_token uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('title',s.title,'description',s.description,'questions',s.questions)
 FROM public.jaad_surveys s WHERE s.public_token=p_token AND s.status='published'
 AND (s.customer_id IS NULL OR (public.jaad_stage10_customer_active(s.customer_id) IS TRUE AND EXISTS(
 SELECT 1 FROM public.company_subscriptions b WHERE b.company_id=s.company_id AND (b.status='trialing' OR b.plan_code IN ('business','premium')))))
$$;
CREATE OR REPLACE FUNCTION public.jaad_survey_submit(p_token uuid,p_submission uuid,p_answers jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE survey public.jaad_surveys%ROWTYPE; q jsonb; a jsonb; v text; k text; num integer;
BEGIN
 IF p_submission IS NULL OR p_answers IS NULL OR jsonb_typeof(p_answers)<>'object' OR octet_length(p_answers::text)>100000 THEN RETURN false; END IF;
 SELECT * INTO survey FROM public.jaad_surveys s WHERE s.public_token=p_token FOR UPDATE;
 IF NOT FOUND OR public.jaad_survey_public(p_token) IS NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.jaad_survey_responses WHERE survey_id=survey.id AND submission_id=p_submission) THEN RETURN true; END IF;
 -- A generous hourly cap keeps public form abuse bounded.
 SELECT count(*) INTO num FROM public.jaad_survey_responses WHERE survey_id=survey.id AND submitted_at>now()-interval '1 hour';
 IF num>=2000 THEN RETURN false; END IF;
 FOR k IN SELECT jsonb_object_keys(p_answers) LOOP
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(survey.questions) j WHERE j->>'id'=k) THEN RETURN false; END IF;
 END LOOP;
 FOR q IN SELECT * FROM jsonb_array_elements(survey.questions) LOOP
   a:=p_answers->(q->>'id');
   IF a IS NULL OR a='null'::jsonb OR a='""'::jsonb OR a='[]'::jsonb THEN
     IF (q->>'required')::boolean THEN RETURN false; END IF;
     CONTINUE;
   END IF;
   IF q->>'type'='multiple' THEN
     IF jsonb_typeof(a)<>'array' THEN RETURN false; END IF;
     IF jsonb_array_length(a)>12 OR (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(a) x)<>jsonb_array_length(a) THEN RETURN false; END IF;
     IF EXISTS(SELECT 1 FROM jsonb_array_elements(a) x WHERE jsonb_typeof(x)<>'string' OR NOT (q->'options' @> jsonb_build_array(x))) THEN RETURN false; END IF;
   ELSE
     IF jsonb_typeof(a)<>'string' THEN RETURN false; END IF;
     v:=a#>>'{}';
     IF q->>'type'='short' AND length(v)>300 OR q->>'type'='long' AND length(v)>3000 OR q->>'type'='rating' AND v NOT IN ('1','2','3','4','5') OR q->>'type'='yesno' AND v NOT IN ('Yes','No') OR q->>'type'='single' AND NOT (q->'options' @> jsonb_build_array(a)) THEN RETURN false; END IF;
     IF (q->>'required')::boolean AND length(trim(v))=0 THEN RETURN false; END IF;
   END IF;
 END LOOP;
 INSERT INTO public.jaad_survey_responses(survey_id,submission_id,answers) VALUES(survey.id,p_submission,p_answers);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.jaad_surveys_list(uuid,uuid),public.jaad_survey_save(uuid,uuid,uuid,text,text,jsonb),public.jaad_survey_status(uuid,uuid,uuid,text),public.jaad_survey_results(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_surveys_list(uuid,uuid),public.jaad_survey_save(uuid,uuid,uuid,text,text,jsonb),public.jaad_survey_status(uuid,uuid,uuid,text),public.jaad_survey_results(uuid,uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.jaad_survey_public(uuid),public.jaad_survey_submit(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_public(uuid),public.jaad_survey_submit(uuid,uuid,jsonb) TO service_role;

CREATE TABLE IF NOT EXISTS public.jaad_ai_project_state(
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 projects jsonb NOT NULL CHECK(jsonb_typeof(projects)='array' AND octet_length(projects::text)<=1200000),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(company_id,user_id)
);
ALTER TABLE public.jaad_ai_project_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_ai_project_state FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.jaad_ai_project_state FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.jaad_stage10_ai_projects_read(p_company uuid,p_customer uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'ai-chat') IS NOT TRUE THEN RAISE EXCEPTION 'AI access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT projects FROM public.jaad_ai_project_state WHERE company_id=p_company AND user_id=auth.uid()),'[]'::jsonb);
END $$;
CREATE OR REPLACE FUNCTION public.jaad_stage10_ai_projects_write(p_company uuid,p_customer uuid,p_projects jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'ai-chat') IS NOT TRUE THEN RETURN false; END IF;
 IF p_projects IS NULL OR jsonb_typeof(p_projects)<>'array' OR octet_length(p_projects::text)>1000000 THEN RETURN false; END IF;
 INSERT INTO public.jaad_ai_project_state(company_id,user_id,projects) VALUES(p_company,auth.uid(),p_projects)
 ON CONFLICT(company_id,user_id) DO UPDATE SET projects=excluded.projects,updated_at=now();
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_ai_projects_read(uuid,uuid),public.jaad_stage10_ai_projects_write(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_ai_projects_read(uuid,uuid),public.jaad_stage10_ai_projects_write(uuid,uuid,jsonb) TO authenticated;

COMMIT;
SELECT 'JAAD_STAGE10_WORKSPACE_SERVICES_APPLIED' AS migration_status;
