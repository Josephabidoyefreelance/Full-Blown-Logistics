-- Platform notices are separate from company announcements. Existing notices stay internal.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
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
COMMIT;
SELECT 'JAAD_PLATFORM_ANNOUNCEMENTS_APPLIED' AS migration_status;
