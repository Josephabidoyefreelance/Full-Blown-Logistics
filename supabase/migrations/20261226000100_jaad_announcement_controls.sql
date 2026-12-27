-- Scoped Stage 10 announcement controls and legacy identity helper hardening.
-- No data is inserted/deleted, no payment or subscription changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $guard$
BEGIN
 IF to_regclass('public.announcements') IS NULL OR to_regclass('public.customers') IS NULL
 OR to_regprocedure('public.jaad_customer_has_tenant_module(uuid,text)') IS NULL
 OR to_regprocedure('public.jaad_customer_session_is_verified()') IS NULL THEN
   RAISE EXCEPTION 'Expected JAAD production dependencies missing; stop';
 END IF;
 IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace
 WHERE ns.nspname='public' AND t.tgenabled IN ('O','A') AND (c.relname,t.tgname) IN
 (('companies','jaad_lock_registered_company_name'),('customers','jaad_lock_registered_customer_name'),('invoice_branding','jaad_lock_registered_invoice_name'))) <> 3
 THEN RAISE EXCEPTION 'Production company-name lock inventory mismatch; stop'; END IF;
END $guard$;
CREATE TABLE IF NOT EXISTS public.customer_announcements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
 title text NOT NULL, body text NOT NULL, priority text NOT NULL DEFAULT 'normal',
 publish_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.customer_announcements ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
DO $guard$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM information_schema.columns c JOIN
 (VALUES ('id','uuid'),('customer_id','uuid'),('title','text'),('body','text'),('priority','text'),
 ('publish_at','timestamp with time zone'),('expires_at','timestamp with time zone'),('created_at','timestamp with time zone'),('created_by','uuid')) v(n,t)
 ON c.column_name=v.n AND c.data_type=v.t WHERE c.table_schema='public' AND c.table_name='customer_announcements';
 IF n<>9 THEN RAISE EXCEPTION 'Existing customer announcement column types differ; stop'; END IF;
 SELECT count(*) INTO n FROM information_schema.columns WHERE table_schema='public' AND table_name='announcements' AND column_name IN ('publish_at','expires_at') AND data_type='timestamp with time zone';
 IF n<>2 THEN RAISE EXCEPTION 'Existing admin announcement schedule columns differ; stop'; END IF;
END $guard$;
CREATE INDEX IF NOT EXISTS jaad_customer_announcements_created_idx ON public.customer_announcements(customer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS jaad_customer_announcements_publish_idx ON public.customer_announcements(customer_id,publish_at);
ALTER TABLE public.customer_announcements ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.jaad_customer_announcement_access(p_customer_id uuid,p_manage boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $access$
 SELECT auth.uid() IS NOT NULL
 AND public.jaad_customer_session_is_verified() IS TRUE
 AND public.jaad_customer_has_tenant_module(p_customer_id,'dashboard') IS TRUE
 AND EXISTS (
   SELECT 1 FROM public.customers c
   JOIN public.companies co ON co.id=c.company_id AND co.company_kind='customer' AND co.owner_user_id=c.user_id
   JOIN public.jaad_customer_workspaces w ON w.customer_id=c.id AND w.company_id=co.id
   WHERE c.id=p_customer_id AND lower(c.status)='active'
   AND (c.user_id=auth.uid() OR (p_manage IS FALSE AND EXISTS(
     SELECT 1 FROM public.customer_team_members tm WHERE tm.customer_id=c.id AND tm.user_id=auth.uid()
       AND tm.status='Active' AND tm.accepted_at IS NOT NULL AND tm.removed_at IS NULL)))
 )
$access$;
REVOKE ALL ON FUNCTION public.jaad_customer_announcement_access(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_customer_announcement_access(uuid,boolean) TO authenticated,service_role;
-- Remove residual direct column grants as well as relation grants.
DO $grants$
DECLARE r record;
BEGIN
 FOR r IN SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('customer_announcements','announcements') LOOP
  EXECUTE format('REVOKE ALL (%I) ON public.%I FROM PUBLIC,anon,authenticated',r.column_name,r.table_name);
 END LOOP;
END $grants$;
REVOKE ALL ON public.customer_announcements FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.customer_announcements TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.customer_announcements TO service_role;
DROP POLICY IF EXISTS jaad_customer_announcement_read ON public.customer_announcements;
DROP POLICY IF EXISTS jaad_customer_announcement_read_guard ON public.customer_announcements;
DROP POLICY IF EXISTS jaad_customer_announcement_insert ON public.customer_announcements;
DROP POLICY IF EXISTS jaad_customer_announcement_insert_guard ON public.customer_announcements;
DROP POLICY IF EXISTS jaad_customer_announcement_delete ON public.customer_announcements;
DROP POLICY IF EXISTS jaad_customer_announcement_delete_guard ON public.customer_announcements;
CREATE POLICY jaad_customer_announcement_read ON public.customer_announcements FOR SELECT TO authenticated USING (
 public.jaad_customer_announcement_access(customer_id,true) OR
 (public.jaad_customer_announcement_access(customer_id,false) AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now()))
);
CREATE POLICY jaad_customer_announcement_read_guard ON public.customer_announcements AS RESTRICTIVE FOR SELECT TO authenticated USING (
 public.jaad_customer_announcement_access(customer_id,true) OR
 (public.jaad_customer_announcement_access(customer_id,false) AND publish_at<=now() AND (expires_at IS NULL OR expires_at>now()))
);
CREATE POLICY jaad_customer_announcement_insert ON public.customer_announcements FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY jaad_customer_announcement_insert_guard ON public.customer_announcements AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (
 public.jaad_customer_announcement_access(customer_id,true) AND created_by=auth.uid()
 AND length(btrim(title)) BETWEEN 3 AND 120 AND length(btrim(body)) BETWEEN 3 AND 5000
 AND priority IN ('normal','urgent') AND publish_at<=now()+interval '366 days'
 AND (expires_at IS NULL OR expires_at>publish_at)
);
CREATE POLICY jaad_customer_announcement_delete ON public.customer_announcements FOR DELETE TO authenticated USING (true);
CREATE POLICY jaad_customer_announcement_delete_guard ON public.customer_announcements AS RESTRICTIVE FOR DELETE TO authenticated USING (public.jaad_customer_announcement_access(customer_id,true));
-- Admin notices are global, not company notices. Only existing verified server admin actions mutate.
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.announcements FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.announcements TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.announcements TO service_role;
DROP POLICY IF EXISTS jaad_admin_announcement_published_guard ON public.announcements;
CREATE POLICY jaad_admin_announcement_published_guard ON public.announcements AS RESTRICTIVE FOR SELECT TO authenticated USING (
 COALESCE(publish_at,created_at)<=now() AND (expires_at IS NULL OR expires_at>now())
);
-- Existing helper: narrow arbitrary-UID lookups and set a fixed search path.
-- Preserve callable anonymous/null behavior for legacy policies. The anon role cannot resolve another user.
DO $guard$
DECLARE src text;
BEGIN
 SELECT regexp_replace(p.prosrc,'[[:space:]]','','g') INTO src FROM pg_proc p
 WHERE p.oid=to_regprocedure('public.effective_customer_owner_id(uuid)') AND p.prosecdef AND p.prorettype='uuid'::regtype;
 IF src IS NULL OR (src <> regexp_replace($old$
 select coalesce((select user_id from customers where user_id = uid limit 1),
 (select c.user_id from customer_team_members tm join customers c on c.id = tm.customer_id where tm.user_id = uid and tm.status = 'Active' limit 1));
 $old$,'[[:space:]]','','g') AND src <> regexp_replace($patched$
 SELECT CASE WHEN uid IS NULL THEN NULL
 WHEN auth.uid()=uid OR current_setting('role',true)='service_role'
    OR (session_user='postgres' AND current_setting('role',true)='none')
 THEN coalesce(
    (SELECT c.user_id FROM public.customers c WHERE c.user_id=uid LIMIT 1),
    (SELECT c.user_id FROM public.customer_team_members tm JOIN public.customers c ON c.id=tm.customer_id
     WHERE tm.user_id=uid AND tm.status='Active' LIMIT 1))
 ELSE NULL END
$patched$,'[[:space:]]','','g')) THEN
  RAISE EXCEPTION 'Legacy identity helper changed since reviewed; stop';
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.effective_customer_owner_id(uid uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $identity$
 SELECT CASE WHEN uid IS NULL THEN NULL
 WHEN auth.uid()=uid OR current_setting('role',true)='service_role'
    OR (session_user='postgres' AND current_setting('role',true)='none')
 THEN coalesce(
    (SELECT c.user_id FROM public.customers c WHERE c.user_id=uid LIMIT 1),
    (SELECT c.user_id FROM public.customer_team_members tm JOIN public.customers c ON c.id=tm.customer_id
     WHERE tm.user_id=uid AND tm.status='Active' LIMIT 1))
 ELSE NULL END
$identity$;
COMMIT;
SELECT 'JAAD_ANNOUNCEMENT_MIGRATION_APPLIED' AS migration_status;
