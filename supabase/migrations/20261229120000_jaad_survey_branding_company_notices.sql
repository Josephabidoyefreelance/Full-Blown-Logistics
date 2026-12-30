-- Add survey-specific public branding and expiry controls for customer notices.
-- Never expose tenant identifiers, private workspace storage or survey responses to a public token.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';
DO $guard$
BEGIN
 IF to_regprocedure('public.jaad_survey_save(uuid,uuid,uuid,text,text,jsonb)') IS NULL
 OR to_regprocedure('public.jaad_stage10_scope(uuid,uuid,text)') IS NULL
 OR to_regprocedure('public.jaad_stage10_publish_company_announcement(uuid,text,text,timestamptz)') IS NULL
 OR to_regprocedure('public.jaad_stage10_delete_company_announcement(uuid,uuid)') IS NULL THEN
   RAISE EXCEPTION 'Stage 10 services prerequisite missing';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.jaad_surveys'::regclass AND relrowsecurity AND relforcerowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.jaad_survey_responses'::regclass AND relrowsecurity AND relforcerowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.customer_announcements'::regclass AND relrowsecurity) THEN
   RAISE EXCEPTION 'Expected tenant row-level security protections are missing';
 END IF;
END $guard$;

ALTER TABLE public.jaad_surveys ADD COLUMN IF NOT EXISTS logo_webp text;
-- Existing forms remain valid; only new/replaced customer logos are stored.
CREATE OR REPLACE FUNCTION public.jaad_survey_store_branded(p_company uuid,p_customer uuid,p_id uuid,p_title text,p_description text,p_questions jsonb,p_publish boolean,p_logo_mode text,p_logo_webp text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_s public.jaad_surveys%ROWTYPE; v_bytes bytea;
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN
   RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501';
 END IF;
 IF p_publish IS NULL OR p_logo_mode IS NULL OR p_logo_mode NOT IN ('keep','remove','replace')
   OR (p_customer IS NULL AND p_logo_mode<>'keep')
   OR (p_logo_mode<>'replace' AND p_logo_webp IS NOT NULL) THEN
   RAISE EXCEPTION 'Invalid branding' USING ERRCODE='22023';
 END IF;
 IF p_logo_mode='replace' THEN
   IF p_logo_webp IS NULL OR length(p_logo_webp) NOT BETWEEN 24 AND 131072
      OR p_logo_webp !~ '^[A-Za-z0-9+/]+={0,2}$' THEN
     RAISE EXCEPTION 'Invalid logo' USING ERRCODE='22023';
   END IF;
   v_bytes:=decode(p_logo_webp,'base64');
   IF octet_length(v_bytes)<16 OR substring(v_bytes from 1 for 4)<>convert_to('RIFF','UTF8')
      OR substring(v_bytes from 9 for 4)<>convert_to('WEBP','UTF8') THEN
     RAISE EXCEPTION 'Invalid logo' USING ERRCODE='22023';
   END IF;
 END IF;
 -- Reuse the existing scoped save and validate routines; publish in the same transaction.
 v_id:=public.jaad_survey_save(p_company,p_customer,p_id,p_title,p_description,p_questions);
 UPDATE public.jaad_surveys s SET
   logo_webp=CASE WHEN p_customer IS NULL OR p_logo_mode='remove' THEN NULL
                  WHEN p_logo_mode='replace' THEN p_logo_webp ELSE s.logo_webp END,
   status=CASE WHEN p_publish THEN 'published' ELSE 'draft' END
 WHERE s.id=v_id AND s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer AND s.status='draft'
 RETURNING * INTO v_s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable'; END IF;
 RETURN jsonb_build_object('id',v_s.id,'title',v_s.title,'description',v_s.description,'questions',v_s.questions,'status',v_s.status,'public_token',v_s.public_token,'created_at',v_s.created_at,'responses',0,'has_logo',v_s.logo_webp IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION public.jaad_surveys_list(p_company uuid,p_customer uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (
 SELECT id,title,description,questions,status,public_token,created_at,logo_webp IS NOT NULL AS has_logo,
 (SELECT count(*) FROM public.jaad_survey_responses r WHERE r.survey_id=s.id) AS responses
 FROM public.jaad_surveys s WHERE s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer
 ORDER BY created_at DESC LIMIT 100) q),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.jaad_survey_public(p_token uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('title',s.title,'description',s.description,'questions',s.questions,
 'company_name',CASE WHEN s.customer_id IS NULL THEN 'JAAD Logistics' ELSE coalesce(nullif(c.name,''),'Company survey') END,
 'internal_brand',s.customer_id IS NULL,
 'logo_webp',CASE WHEN s.customer_id IS NOT NULL THEN s.logo_webp ELSE NULL END)
 FROM public.jaad_surveys s JOIN public.companies c ON c.id=s.company_id
 WHERE s.public_token=p_token AND s.status='published'
 AND ((s.customer_id IS NULL AND c.company_kind IS DISTINCT FROM 'customer'
       AND NOT EXISTS (SELECT 1 FROM public.jaad_customer_workspaces w WHERE w.company_id=s.company_id))
 OR (s.customer_id IS NOT NULL AND c.company_kind='customer'
     AND public.jaad_stage10_customer_active(s.customer_id) IS TRUE
     AND EXISTS (SELECT 1 FROM public.customers cust JOIN public.jaad_customer_workspaces w ON w.customer_id=cust.id AND w.company_id=cust.company_id WHERE cust.id=s.customer_id AND cust.company_id=s.company_id)
     AND EXISTS (SELECT 1 FROM public.company_subscriptions b WHERE b.company_id=s.company_id AND (b.status='trialing' OR b.plan_code IN ('business','premium')))))
$$;

CREATE OR REPLACE FUNCTION public.jaad_stage10_publish_company_announcement_v2(p_customer uuid,p_title text,p_body text,p_publish_at timestamptz,p_expires_hours integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
 IF public.jaad_stage10_staff_owner(p_customer) IS NOT TRUE THEN RAISE EXCEPTION 'Company owner required' USING ERRCODE='42501'; END IF;
 IF p_expires_hours IS NOT NULL AND p_expires_hours NOT BETWEEN 1 AND 8760 THEN RAISE EXCEPTION 'Invalid expiry'; END IF;
 v_id:=public.jaad_stage10_publish_company_announcement(p_customer,p_title,p_body,p_publish_at);
 UPDATE public.customer_announcements SET expires_at=CASE WHEN p_expires_hours IS NULL THEN NULL ELSE p_publish_at+make_interval(hours=>p_expires_hours) END
 WHERE id=v_id AND customer_id=p_customer;
 RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.jaad_survey_store_branded(uuid,uuid,uuid,text,text,jsonb,boolean,text,text),public.jaad_surveys_list(uuid,uuid),public.jaad_stage10_publish_company_announcement_v2(uuid,text,text,timestamptz,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_store_branded(uuid,uuid,uuid,text,text,jsonb,boolean,text,text),public.jaad_surveys_list(uuid,uuid),public.jaad_stage10_publish_company_announcement_v2(uuid,text,text,timestamptz,integer) TO authenticated;
REVOKE ALL ON FUNCTION public.jaad_survey_public(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_public(uuid) TO service_role;
COMMIT;
SELECT 'JAAD_SURVEY_BRANDING_NOTICES_APPLIED' AS status;
