-- Add an independently recorded date; no historical data is invented.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $check$ BEGIN
 IF to_regprocedure('public.jaad_stage10_scope(uuid,uuid,text)') IS NULL THEN
   RAISE EXCEPTION 'Install the reviewed Stage 10 workspace services migration first';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.fleet_insurance'::regclass AND relrowsecurity) THEN
   RAISE EXCEPTION 'Expected fleet insurance RLS to be enabled';
 END IF;
END $check$;
ALTER TABLE public.fleet_insurance ADD COLUMN IF NOT EXISTS insured_date date;
DO $check$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.fleet_insurance'::regclass AND attname='insured_date' AND atttypid='date'::regtype AND NOT attisdropped) THEN
   RAISE EXCEPTION 'Unexpected insured_date type';
 END IF;
END $check$;
-- Intersect existing RLS permissions with the same verified internal/customer
-- scope used by Stage 10. No permissive policy, table grant, or owner bypass.
CREATE OR REPLACE FUNCTION public.jaad_insurance_vehicle_access(p_vehicle uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
 SELECT 1 FROM public.fleet_vehicles v WHERE v.id=p_vehicle AND
 (public.jaad_stage10_scope(v.company_id,NULL,'fleet') IS TRUE OR EXISTS(
 SELECT 1 FROM public.customers c JOIN public.jaad_customer_workspaces w
 ON w.customer_id=c.id AND w.company_id=c.company_id
 WHERE c.company_id=v.company_id AND public.jaad_stage10_scope(v.company_id,c.id,'fleet') IS TRUE))
 )
$$;
REVOKE ALL ON FUNCTION public.jaad_insurance_vehicle_access(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_insurance_vehicle_access(uuid) TO authenticated;
DROP POLICY IF EXISTS jaad_insurance_verified_vehicle_scope ON public.fleet_insurance;
CREATE POLICY jaad_insurance_verified_vehicle_scope ON public.fleet_insurance AS RESTRICTIVE FOR ALL TO authenticated
 USING (public.jaad_insurance_vehicle_access(vehicle_id)) WITH CHECK (public.jaad_insurance_vehicle_access(vehicle_id));
DROP POLICY IF EXISTS jaad_insurance_no_anonymous ON public.fleet_insurance;
CREATE POLICY jaad_insurance_no_anonymous ON public.fleet_insurance AS RESTRICTIVE FOR ALL TO anon USING (false) WITH CHECK (false);
COMMIT;
SELECT 'JAAD_OPERATIONAL_REGISTERS_APPLIED' AS status;
