-- JAAD final corrections: additive schema, isolated server functions, no data reset.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS vendor_address text;
ALTER TABLE public.announcements ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal';
CREATE OR REPLACE FUNCTION public.jaad_stage10_clock_access(p_company uuid,p_customer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND CASE WHEN p_customer IS NULL THEN
   public.jaad_stage10_internal_scope(p_company) IS TRUE
   AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND lower(p.status::text)='active' AND p.role_id IS NOT NULL)
   AND EXISTS (SELECT 1 FROM jaad_auth_security.internal_staff_enrollment e WHERE e.user_id=auth.uid() AND e.revoked_at IS NULL)
 ELSE
   public.jaad_customer_session_is_verified() IS TRUE
   AND public.jaad_stage10_customer_active(p_customer) IS TRUE
   AND NOT EXISTS (SELECT 1 FROM jaad_auth_security.customer_account_bans b WHERE b.user_id=auth.uid() AND b.banned)
   AND EXISTS (SELECT 1 FROM public.customers c JOIN public.company_subscriptions s ON s.company_id=c.company_id
      WHERE c.id=p_customer AND c.company_id=p_company
        AND (s.status::text='trialing' OR s.plan_code IN ('standard','business','premium'))
        AND (c.user_id=auth.uid() OR EXISTS (
          SELECT 1 FROM public.customer_team_members m WHERE m.customer_id=c.id AND m.user_id=auth.uid()
             AND lower(m.status::text)='active' AND m.accepted_at IS NOT NULL AND m.removed_at IS NULL
             AND nullif(btrim(m.role::text),'') IS NOT NULL)))
 END
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_clock_access(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_clock_access(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.jaad_stage10_clock_own_row(p_company uuid,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p_user=auth.uid() AND (public.jaad_stage10_clock_access(p_company,NULL) IS TRUE
    OR EXISTS (SELECT 1 FROM public.customers c WHERE c.company_id=p_company
     AND public.jaad_stage10_clock_access(p_company,c.id) IS TRUE))
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_clock_own_row(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_clock_own_row(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.jaad_stage10_scope(p_company uuid,p_customer uuid,p_module text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN p_module='clock-tracker' OR p_module='clock' THEN public.jaad_stage10_clock_access(p_company,p_customer)
 WHEN p_customer IS NULL THEN
 public.jaad_stage10_internal_scope(p_company) IS TRUE AND (public.auth_has_module(CASE WHEN p_module='ai-chat' THEN 'ai' ELSE p_module END) IS TRUE OR (p_module='ai-chat' AND public.auth_has_module('ai-chat') IS TRUE))
 ELSE public.jaad_customer_session_is_verified() IS TRUE AND public.jaad_stage10_customer_active(p_customer) IS TRUE
 AND public.jaad_customer_has_tenant_module(p_customer,p_module) IS TRUE
 AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=p_customer AND c.company_id=p_company)
 END
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_scope(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.jaad_survey_results_v2(p_company uuid,p_customer uuid,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE survey public.jaad_surveys%ROWTYPE; total bigint; stats jsonb; text_stats jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN
  RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501';
 END IF;
 SELECT * INTO survey FROM public.jaad_surveys s
 WHERE s.id=p_id AND s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer;
 IF NOT FOUND THEN RAISE EXCEPTION 'Survey unavailable' USING ERRCODE='42501'; END IF;

 SELECT count(*) INTO total FROM public.jaad_survey_responses r WHERE r.survey_id=survey.id;

 -- Preserve the existing categorical result contract (including multiple selections).
 SELECT COALESCE(jsonb_object_agg(z.question,z.counts),'{}'::jsonb) INTO stats FROM (
  SELECT e.key AS question,jsonb_object_agg(e.value,e.n) AS counts FROM (
   SELECT q.key,x.value,count(*) AS n
   FROM public.jaad_survey_responses r
   CROSS JOIN LATERAL jsonb_each(r.answers) q
   CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(q.value)='array' THEN q.value ELSE jsonb_build_array(q.value) END) x(value)
   WHERE r.survey_id=survey.id AND EXISTS(SELECT 1 FROM jsonb_array_elements(survey.questions) j WHERE j->>'id'=q.key AND j->>'type' IN ('single','multiple','yesno','rating'))
   GROUP BY q.key,x.value
  ) e GROUP BY e.key
 ) z;

 -- All submitted, nonblank text values; never infer sentiment from their wording.
 -- Group identical answers, retain at most 8 categories per question, and sum the rest.
 WITH grouped AS (
  SELECT a.key AS question,btrim(a.value#>>'{}') AS label,count(*) AS n
  FROM public.jaad_survey_responses r
  CROSS JOIN LATERAL jsonb_each(r.answers) a
  WHERE r.survey_id=survey.id AND jsonb_typeof(a.value)='string'
    AND btrim(a.value#>>'{}')<>''
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(survey.questions) j WHERE j->>'id'=a.key AND j->>'type' IN ('short','long'))
  GROUP BY a.key,btrim(a.value#>>'{}')
 ), ranked AS (
  SELECT question,label,n,row_number() OVER (PARTITION BY question ORDER BY n DESC,label) AS position FROM grouped
 ), per_question AS (
  SELECT question,sum(n) AS answered,
   coalesce(jsonb_agg(jsonb_build_object('label',label,'n',n) ORDER BY position) FILTER (WHERE position<=8),'[]'::jsonb) AS top,
   coalesce(sum(n) FILTER (WHERE position>8),0) AS other
  FROM ranked GROUP BY question
 )
 SELECT coalesce(jsonb_object_agg(question,jsonb_build_object('answered',answered,'top',top,'other',other)),'{}'::jsonb)
 INTO text_stats FROM per_question;

 RETURN jsonb_build_object('total',total,'counts',stats,'text_counts',text_stats,'recent',
  coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC,q.id DESC) FROM (
   SELECT r.id,r.answers,r.submitted_at FROM public.jaad_survey_responses r
   WHERE r.survey_id=survey.id ORDER BY r.submitted_at DESC,r.id DESC LIMIT 100
  ) q),'[]'::jsonb));
END $$;

REVOKE ALL ON FUNCTION public.jaad_survey_results_v2(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_results_v2(uuid,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.jaad_read_platform_announcements_v2(p_portal text)
RETURNS TABLE(id uuid,title text,body text,created_at timestamptz,publish_at timestamptz,expires_at timestamptz,audience text,priority text)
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
 RETURN QUERY SELECT a.id,a.title::text,a.body::text,a.created_at,COALESCE(a.publish_at,a.created_at),a.expires_at,a.audience::text,a.priority::text
  FROM public.announcements a
  WHERE (p_portal='internal' OR a.audience='external')
    AND COALESCE(a.publish_at,a.created_at)<=now()
    AND (a.expires_at IS NULL OR a.expires_at>now())
  ORDER BY COALESCE(a.publish_at,a.created_at) DESC,a.id DESC
  LIMIT 50;
END $$;
REVOKE ALL ON FUNCTION public.jaad_read_platform_announcements_v2(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_read_platform_announcements_v2(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.jaad_stage10_publish_company_announcement_v3(p_customer uuid,p_title text,p_body text,p_publish_at timestamptz,p_expires_hours integer,p_priority text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer) IS NOT TRUE THEN RAISE EXCEPTION 'Company owner required' USING ERRCODE='42501'; END IF;
 IF p_priority IS NULL OR p_priority NOT IN ('normal','urgent') THEN RAISE EXCEPTION 'Invalid priority'; END IF;
 v_id:=public.jaad_stage10_publish_company_announcement_v2(p_customer,p_title,p_body,p_publish_at,p_expires_hours);
 UPDATE public.customer_announcements SET priority=p_priority WHERE id=v_id AND customer_id=p_customer;
 IF NOT FOUND THEN RAISE EXCEPTION 'Notice unavailable'; END IF;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_publish_company_announcement_v3(uuid,text,text,timestamptz,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_publish_company_announcement_v3(uuid,text,text,timestamptz,integer,text) TO authenticated;

DO $clock_rls$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='clock_entries' AND c.relrowsecurity) THEN
   RAISE EXCEPTION 'Clock RLS is unavailable; stop for review';
 END IF;
END $clock_rls$;
-- A report administrator may read company clock records; ordinary staff stay self-only.
CREATE OR REPLACE FUNCTION public.jaad_stage10_clock_company_report(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND (
  (public.jaad_stage10_clock_access(p_company,NULL) IS TRUE AND public.auth_has_module('reports') IS TRUE AND public.auth_has_module('hr') IS TRUE)
  OR EXISTS(SELECT 1 FROM public.customers c WHERE c.company_id=p_company
     AND public.jaad_stage10_clock_access(p_company,c.id) IS TRUE
     AND public.jaad_stage10_staff_owner(c.id) IS TRUE
     AND public.jaad_customer_has_tenant_module(c.id,'reports') IS TRUE))
$$;
REVOKE ALL ON FUNCTION public.jaad_stage10_clock_company_report(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_clock_company_report(uuid) TO authenticated;
DROP POLICY IF EXISTS jaad_stage10_clock_manager_select ON public.clock_entries;
CREATE POLICY jaad_stage10_clock_manager_select ON public.clock_entries FOR SELECT TO authenticated USING (public.jaad_stage10_clock_company_report(company_id));
DROP POLICY IF EXISTS jaad_stage10_clock_self_select ON public.clock_entries;
CREATE POLICY jaad_stage10_clock_self_select ON public.clock_entries FOR SELECT TO authenticated USING (public.jaad_stage10_clock_own_row(company_id,user_id));
CREATE OR REPLACE FUNCTION public.jaad_stage10_clock_transition(p_company uuid,p_customer uuid,p_entry uuid,p_operation text,p_notes text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.clock_entries%ROWTYPE; t timestamptz; seconds_paused bigint;
BEGIN
 IF auth.uid() IS NULL OR public.jaad_stage10_scope(p_company,p_customer,'clock-tracker') IS NOT TRUE THEN RAISE EXCEPTION 'Clock access denied' USING ERRCODE='42501'; END IF;
 IF p_operation IS NULL OR p_operation NOT IN ('pause','idle','resume','out') OR length(coalesce(p_notes,''))>2000 THEN RAISE EXCEPTION 'Invalid operation'; END IF;
 SELECT * INTO e FROM public.clock_entries WHERE id=p_entry AND company_id=p_company AND user_id=auth.uid() AND clock_out IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 t:=clock_timestamp();
 IF p_operation IN ('pause','idle') THEN
   IF e.paused_at IS NULL THEN UPDATE public.clock_entries SET paused_at=t,pause_reason=CASE WHEN p_operation='idle' THEN 'idle' ELSE 'manual' END WHERE id=e.id AND company_id=p_company AND user_id=auth.uid(); END IF;
 ELSE
   seconds_paused:=CASE WHEN e.paused_at IS NULL THEN 0 ELSE greatest(0,floor(extract(epoch FROM (t-e.paused_at))))::bigint END;
   UPDATE public.clock_entries SET paused_at=NULL,pause_reason=NULL,
      paused_seconds=greatest(0,coalesce(e.paused_seconds,0))+seconds_paused,
      idle_seconds=greatest(0,coalesce(e.idle_seconds,0))+seconds_paused,
      clock_out=CASE WHEN p_operation='out' THEN t ELSE NULL END,
      notes=CASE WHEN p_operation='out' THEN nullif(btrim(coalesce(p_notes,'')),'') ELSE e.notes END
   WHERE id=e.id AND company_id=p_company AND user_id=auth.uid();
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.jaad_stage10_clock_transition(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_stage10_clock_transition(uuid,uuid,uuid,text,text) TO authenticated;

DO $verify$
BEGIN
 IF has_function_privilege('anon','public.jaad_survey_results_v2(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_stage10_clock_transition(uuid,uuid,uuid,text,text)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_stage10_clock_access(uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_stage10_clock_own_row(uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_stage10_clock_company_report(uuid)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_stage10_publish_company_announcement_v3(uuid,text,text,timestamptz,integer,text)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_read_platform_announcements_v2(text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.jaad_survey_results_v2(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected RPC grants'; END IF;
 IF (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('jaad_surveys','jaad_survey_responses') AND c.relrowsecurity AND c.relforcerowsecurity)<>2 THEN RAISE EXCEPTION 'Survey RLS unavailable'; END IF;
END $verify$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'JAAD_FINAL_CORRECTIONS_APPLIED' AS status;
