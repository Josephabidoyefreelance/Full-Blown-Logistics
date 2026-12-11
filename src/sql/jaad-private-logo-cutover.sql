BEGIN;
-- Execute only after compatible application deployment and browser validation.
CREATE OR REPLACE FUNCTION public.jaad_private_logo_read(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND
 p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$' AND (
 (public.jaad_admin_session_is_verified() AND split_part(p_path,'/',1) = public.jaad_internal_workspace_company()::text)
 OR (public.jaad_customer_session_is_verified() AND EXISTS (
 SELECT 1 FROM public.customers c
 LEFT JOIN public.jaad_customer_workspaces w ON w.customer_id=c.id AND w.company_id=c.company_id
 LEFT JOIN public.companies co ON co.id=w.company_id
 WHERE lower(c.status)='active'
 AND split_part(p_path,'/',1) IN (c.id::text,co.id::text)
 AND (c.user_id=auth.uid() OR co.owner_user_id=auth.uid() OR EXISTS (
 SELECT 1 FROM public.customer_team_members m WHERE m.customer_id=c.id AND m.user_id=auth.uid()
 AND lower(m.status)='active' AND m.accepted_at IS NOT NULL AND m.removed_at IS NULL
 ))
 ))),false);
$$;
REVOKE ALL ON FUNCTION public.jaad_private_logo_read(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_private_logo_read(text) TO authenticated;
DROP POLICY IF EXISTS jaad_private_logo_allow ON storage.objects;
CREATE POLICY jaad_private_logo_allow ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='logos' AND public.jaad_private_logo_read(name));
DROP POLICY IF EXISTS jaad_private_logo_guard ON storage.objects;
CREATE POLICY jaad_private_logo_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id NOT IN ('logos','company-logos') OR (bucket_id='logos' AND public.jaad_private_logo_read(name)));
DROP POLICY IF EXISTS jaad_private_logo_anon_guard ON storage.objects;
CREATE POLICY jaad_private_logo_anon_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO anon
 USING (bucket_id NOT IN ('logos','company-logos'));
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='company-logos') THEN
 RAISE EXCEPTION 'company-logos is no longer empty; cutover stopped'; END IF;
 IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='logos' AND name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$') THEN
 RAISE EXCEPTION 'Unexpected legacy logo path; cutover stopped'; END IF;
END $$;
UPDATE storage.buckets SET public=false WHERE id IN ('logos','company-logos');
COMMIT;
