-- JAAD: versioned survey editing with the original public token. No data deletion.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';
DO $guard$ BEGIN
 IF to_regprocedure('public.jaad_survey_results_v2(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('public.jaad_survey_store_branded(uuid,uuid,uuid,text,text,jsonb,boolean,text,text)') IS NULL
 OR to_regprocedure('public.jaad_stage10_scope(uuid,uuid,text)') IS NULL
 OR (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('jaad_surveys','jaad_survey_responses') AND c.relrowsecurity AND c.relforcerowsecurity)<>2
 THEN RAISE EXCEPTION 'Survey prerequisite or row protection missing'; END IF;
END $guard$;
ALTER TABLE public.jaad_surveys ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK(revision>0);
ALTER TABLE public.jaad_survey_responses ADD COLUMN IF NOT EXISTS survey_revision integer NOT NULL DEFAULT 1 CHECK(survey_revision>0);
CREATE TABLE IF NOT EXISTS public.jaad_survey_versions(
 survey_id uuid NOT NULL REFERENCES public.jaad_surveys(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision>0), title text NOT NULL, description text NOT NULL,
 questions jsonb NOT NULL CHECK(jsonb_typeof(questions)='array'),
 archived_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(survey_id,revision)
);
ALTER TABLE public.jaad_survey_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jaad_survey_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.jaad_survey_versions FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS jaad_survey_response_revision ON public.jaad_survey_responses(survey_id,survey_revision,submitted_at DESC);
CREATE OR REPLACE FUNCTION public.jaad_survey_validate_questions(p_questions jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE q jsonb; opt jsonb; keys text[]:='{}';
BEGIN
 IF p_questions IS NULL OR jsonb_typeof(p_questions)<>'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_questions) NOT BETWEEN 1 AND 50 OR octet_length(p_questions::text)>120000 THEN RETURN false; END IF;
 FOR q IN SELECT * FROM jsonb_array_elements(p_questions) LOOP
  IF jsonb_typeof(q)<>'object' OR coalesce(q->>'id','') !~ '^[0-9a-f-]{36}$' OR q->>'id'=ANY(keys)
    OR length(trim(coalesce(q->>'label',''))) NOT BETWEEN 1 AND 500 OR coalesce(q->>'type','') NOT IN ('short','long','single','multiple','rating','yesno')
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

CREATE OR REPLACE FUNCTION public.jaad_survey_store_branded_v2(p_company uuid,p_customer uuid,p_id uuid,p_title text,p_description text,p_questions jsonb,p_publish boolean,p_logo_mode text,p_logo_webp text,p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_s public.jaad_surveys%ROWTYPE; v_old public.jaad_surveys%ROWTYPE; v_logo text; v_revision integer; v_status text; v_bytes bytea;
BEGIN
 IF auth.uid() IS NULL OR public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN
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
 IF length(trim(coalesce(p_title,''))) NOT BETWEEN 1 AND 150 OR length(coalesce(p_description,''))>3000
 OR public.jaad_survey_validate_questions(p_questions) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid survey'; END IF;
 IF p_id IS NULL THEN
   IF p_expected_revision IS NOT NULL THEN RAISE EXCEPTION 'Invalid new survey revision'; END IF;
   INSERT INTO public.jaad_surveys(company_id,customer_id,created_by,title,description,questions,status,logo_webp)
   VALUES(p_company,p_customer,auth.uid(),trim(p_title),coalesce(p_description,''),p_questions,
      CASE WHEN p_publish THEN 'published' ELSE 'draft' END,
      CASE WHEN p_logo_mode='replace' THEN p_logo_webp ELSE NULL END)
   RETURNING * INTO v_s;
 ELSE
   SELECT * INTO v_old FROM public.jaad_surveys s WHERE s.id=p_id AND s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Survey unavailable' USING ERRCODE='42501'; END IF;
   IF p_expected_revision IS DISTINCT FROM v_old.revision THEN RAISE EXCEPTION 'Survey changed; reopen editor'; END IF;
   v_logo:=CASE WHEN p_customer IS NULL OR p_logo_mode='remove' THEN NULL WHEN p_logo_mode='replace' THEN p_logo_webp ELSE v_old.logo_webp END;
   v_revision:=v_old.revision;
   v_status:=CASE WHEN v_old.status='draft' AND p_publish THEN 'published' ELSE v_old.status END;
   IF v_old.status<>'draft' AND (v_old.title IS DISTINCT FROM trim(p_title) OR v_old.description IS DISTINCT FROM coalesce(p_description,'')
      OR v_old.questions IS DISTINCT FROM p_questions OR v_old.logo_webp IS DISTINCT FROM v_logo) THEN
     INSERT INTO public.jaad_survey_versions(survey_id,revision,title,description,questions)
     VALUES(v_old.id,v_old.revision,v_old.title,v_old.description,v_old.questions);
     v_revision:=v_old.revision+1;
   END IF;
   UPDATE public.jaad_surveys s SET title=trim(p_title),description=coalesce(p_description,''),questions=p_questions,
      logo_webp=v_logo,status=v_status,revision=v_revision
   WHERE s.id=v_old.id AND s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer
   RETURNING * INTO v_s;
 END IF;
 RETURN jsonb_build_object('id',v_s.id,'title',v_s.title,'description',v_s.description,'questions',v_s.questions,'status',v_s.status,'public_token',v_s.public_token,'created_at',v_s.created_at,'revision',v_s.revision,'responses',(SELECT count(*) FROM public.jaad_survey_responses r WHERE r.survey_id=v_s.id),'has_logo',v_s.logo_webp IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION public.jaad_surveys_list(p_company uuid,p_customer uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501'; END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM (
 SELECT id,title,description,questions,status,public_token,created_at,revision,logo_webp IS NOT NULL AS has_logo,
 (SELECT count(*) FROM public.jaad_survey_responses r WHERE r.survey_id=s.id) AS responses
 FROM public.jaad_surveys s WHERE s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer
 ORDER BY created_at DESC LIMIT 100) q),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.jaad_survey_public(p_token uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('title',s.title,'description',s.description,'questions',s.questions,'revision',s.revision,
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

CREATE OR REPLACE FUNCTION public.jaad_survey_submit_v2(p_token uuid,p_submission uuid,p_answers jsonb,p_revision integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE survey public.jaad_surveys%ROWTYPE; q jsonb; a jsonb; v text; k text; num integer;
BEGIN
 IF p_submission IS NULL OR p_answers IS NULL OR jsonb_typeof(p_answers)<>'object' OR octet_length(p_answers::text)>660000 THEN RETURN false; END IF;
 SELECT * INTO survey FROM public.jaad_surveys s WHERE s.public_token=p_token FOR UPDATE;
 IF NOT FOUND OR public.jaad_survey_public(p_token) IS NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.jaad_survey_responses WHERE survey_id=survey.id AND submission_id=p_submission) THEN RETURN true; END IF;
 IF p_revision IS DISTINCT FROM survey.revision THEN RETURN false; END IF;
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
 INSERT INTO public.jaad_survey_responses(survey_id,submission_id,answers,survey_revision) VALUES(survey.id,p_submission,p_answers,survey.revision);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.jaad_survey_results_v3(p_company uuid,p_customer uuid,p_id uuid,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE survey public.jaad_surveys%ROWTYPE; total bigint; stats jsonb; text_stats jsonb; v_revision integer; v_title text; v_questions jsonb; v_versions jsonb; v_all bigint;
BEGIN
 IF auth.uid() IS NULL OR public.jaad_stage10_scope(p_company,p_customer,'support') IS NOT TRUE THEN
  RAISE EXCEPTION 'Survey access denied' USING ERRCODE='42501';
 END IF;
 SELECT * INTO survey FROM public.jaad_surveys s
 WHERE s.id=p_id AND s.company_id=p_company AND s.customer_id IS NOT DISTINCT FROM p_customer;
 IF NOT FOUND THEN RAISE EXCEPTION 'Survey unavailable' USING ERRCODE='42501'; END IF;

 v_revision:=coalesce(p_revision,survey.revision);
 IF v_revision=survey.revision THEN
   v_title:=survey.title; v_questions:=survey.questions;
 ELSE
   SELECT v.title,v.questions INTO v_title,v_questions FROM public.jaad_survey_versions v WHERE v.survey_id=survey.id AND v.revision=v_revision;
   IF NOT FOUND THEN RAISE EXCEPTION 'Survey version unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT count(*) INTO v_all FROM public.jaad_survey_responses r WHERE r.survey_id=survey.id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('revision',z.revision,'title',z.title) ORDER BY z.revision DESC),'[]'::jsonb) INTO v_versions
 FROM (SELECT survey.revision AS revision,survey.title AS title UNION ALL SELECT v.revision,v.title FROM public.jaad_survey_versions v WHERE v.survey_id=survey.id) z;
 SELECT count(*) INTO total FROM public.jaad_survey_responses r WHERE r.survey_id=survey.id AND r.survey_revision=v_revision;

 -- Preserve the existing categorical result contract (including multiple selections).
 SELECT COALESCE(jsonb_object_agg(z.question,z.counts),'{}'::jsonb) INTO stats FROM (
  SELECT e.key AS question,jsonb_object_agg(e.value,e.n) AS counts FROM (
   SELECT q.key,x.value,count(*) AS n
   FROM public.jaad_survey_responses r
   CROSS JOIN LATERAL jsonb_each(r.answers) q
   CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(q.value)='array' THEN q.value ELSE jsonb_build_array(q.value) END) x(value)
   WHERE r.survey_id=survey.id AND r.survey_revision=v_revision AND EXISTS(SELECT 1 FROM jsonb_array_elements(v_questions) j WHERE j->>'id'=q.key AND j->>'type' IN ('single','multiple','yesno','rating'))
   GROUP BY q.key,x.value
  ) e GROUP BY e.key
 ) z;

 -- All submitted, nonblank text values; never infer sentiment from their wording.
 -- Group identical answers, retain at most 8 categories per question, and sum the rest.
 WITH grouped AS (
  SELECT a.key AS question,btrim(a.value#>>'{}') AS label,count(*) AS n
  FROM public.jaad_survey_responses r
  CROSS JOIN LATERAL jsonb_each(r.answers) a
  WHERE r.survey_id=survey.id AND r.survey_revision=v_revision AND jsonb_typeof(a.value)='string'
    AND btrim(a.value#>>'{}')<>''
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(v_questions) j WHERE j->>'id'=a.key AND j->>'type' IN ('short','long'))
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

 RETURN jsonb_build_object('total',total,'all_total',v_all,'revision',v_revision,'current_revision',survey.revision,'title',v_title,'questions',v_questions,'versions',v_versions,'counts',stats,'text_counts',text_stats,'recent',
  coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at DESC,q.id DESC) FROM (
   SELECT r.id,r.answers,r.submitted_at FROM public.jaad_survey_responses r
   WHERE r.survey_id=survey.id AND r.survey_revision=v_revision ORDER BY r.submitted_at DESC,r.id DESC LIMIT 100
  ) q),'[]'::jsonb));
END $$;
-- Old already-open forms may submit only against original revision 1.
CREATE OR REPLACE FUNCTION public.jaad_survey_submit(p_token uuid,p_submission uuid,p_answers jsonb)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT public.jaad_survey_submit_v2(p_token,p_submission,p_answers,1)
$$;
-- Legacy result callers also receive current-version answers, never mixed statistics.
CREATE OR REPLACE FUNCTION public.jaad_survey_results_v2(p_company uuid,p_customer uuid,p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.jaad_survey_results_v3(p_company,p_customer,p_id,NULL)
$$;
CREATE OR REPLACE FUNCTION public.jaad_survey_results(p_company uuid,p_customer uuid,p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.jaad_survey_results_v3(p_company,p_customer,p_id,NULL)
$$;
REVOKE ALL ON FUNCTION public.jaad_survey_validate_questions(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.jaad_survey_store_branded_v2(uuid,uuid,uuid,text,text,jsonb,boolean,text,text,integer), public.jaad_survey_results_v3(uuid,uuid,uuid,integer), public.jaad_survey_results_v2(uuid,uuid,uuid), public.jaad_survey_results(uuid,uuid,uuid), public.jaad_surveys_list(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_store_branded_v2(uuid,uuid,uuid,text,text,jsonb,boolean,text,text,integer), public.jaad_survey_results_v3(uuid,uuid,uuid,integer), public.jaad_survey_results_v2(uuid,uuid,uuid), public.jaad_survey_results(uuid,uuid,uuid), public.jaad_surveys_list(uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.jaad_survey_public(uuid),public.jaad_survey_submit(uuid,uuid,jsonb),public.jaad_survey_submit_v2(uuid,uuid,jsonb,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_public(uuid),public.jaad_survey_submit(uuid,uuid,jsonb),public.jaad_survey_submit_v2(uuid,uuid,jsonb,integer) TO service_role;
DO $verify$ BEGIN
 IF has_table_privilege('anon','public.jaad_survey_versions','SELECT') OR has_table_privilege('authenticated','public.jaad_survey_versions','SELECT')
 OR has_function_privilege('anon','public.jaad_survey_store_branded_v2(uuid,uuid,uuid,text,text,jsonb,boolean,text,text,integer)','EXECUTE')
 OR has_function_privilege('anon','public.jaad_survey_results_v3(uuid,uuid,uuid,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.jaad_survey_submit_v2(uuid,uuid,jsonb,integer)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected survey privileges'; END IF;
END $verify$;
COMMIT;
SELECT 'JAAD_SURVEY_PAGINATION_EDIT_MIGRATION_APPLIED' AS status;
