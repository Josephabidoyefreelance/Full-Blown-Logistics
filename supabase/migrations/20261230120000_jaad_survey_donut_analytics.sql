-- Add bounded written-answer aggregates to the existing survey-results RPC.
-- All access stays behind the existing company/customer/session/module checks.
-- No table, policy, subscription, public-token or submission changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='90s';

DO $guard$
BEGIN
 IF to_regprocedure('public.jaad_survey_results(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('public.jaad_stage10_scope(uuid,uuid,text)') IS NULL
 OR to_regprocedure('public.jaad_survey_store_branded(uuid,uuid,uuid,text,text,jsonb,boolean,text,text)') IS NULL
 OR (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relname IN ('jaad_surveys','jaad_survey_responses')
       AND c.relrowsecurity AND c.relforcerowsecurity)<>2
 THEN RAISE EXCEPTION 'Stage 10 survey foundation or forced RLS missing; stop and review'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.jaad_survey_results(p_company uuid,p_customer uuid,p_id uuid)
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

REVOKE ALL ON FUNCTION public.jaad_survey_results(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_survey_results(uuid,uuid,uuid) TO authenticated;

DO $grants$
BEGIN
 IF has_function_privilege('anon','public.jaad_survey_results(uuid,uuid,uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.jaad_survey_results(uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected results RPC privileges'; END IF;
END $grants$;
COMMIT;
SELECT 'JAAD_SURVEY_DONUT_ANALYTICS_APPLIED' AS status;
