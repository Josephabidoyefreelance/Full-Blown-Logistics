BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
BEGIN
  PERFORM id, company_id, sku FROM public.inventory_items LIMIT 0;
  PERFORM id, name FROM public.companies LIMIT 0;
  PERFORM id, company_id FROM public.fleet_vehicles LIMIT 0;
  PERFORM company_id, manifest_id, booking_id FROM public.manifest_bookings LIMIT 0;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid IN (
    'public.inventory_items'::regclass, 'public.companies'::regclass,
    'public.bookings'::regclass, 'public.manifests'::regclass,
    'public.manifest_bookings'::regclass, 'public.proof_of_delivery'::regclass,
    'public.returns'::regclass, 'public.fleet_vehicles'::regclass,
    'public.fleet_maintenance'::regclass, 'public.fleet_insurance'::regclass,
    'public.drivers'::regclass, 'public.customers'::regclass
  ) AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'Required tenant RLS is not enabled. Stop.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.inventory_items'::regclass
    AND attname = 'sku' AND atttypid = 'pg_catalog.text'::regtype AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Expected text SKU column not found.';
  END IF;
END
$preflight$;

-- Generated SKU collision is rejected by a unique index even under concurrent inserts.
CREATE UNIQUE INDEX IF NOT EXISTS jaad_inventory_company_sku_unique
  ON public.inventory_items (company_id, sku);

CREATE OR REPLACE FUNCTION public.jaad_assign_inventory_sku()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  registered_name text;
  initials text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.sku IS DISTINCT FROM OLD.sku THEN
      RAISE EXCEPTION 'Inventory company and SKU cannot be changed.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.company_id IS NULL THEN
    RAISE EXCEPTION 'Authorized company is required.' USING ERRCODE = '42501';
  END IF;
  -- Invoker's existing company RLS remains in force; no definer privileges or grants.
  SELECT c.name INTO registered_name FROM public.companies c WHERE c.id = NEW.company_id;
  IF registered_name IS NULL OR pg_catalog.btrim(registered_name) = '' THEN
    RAISE EXCEPTION 'Authorized company is required.' USING ERRCODE = '42501';
  END IF;
  SELECT pg_catalog.string_agg(pg_catalog.upper(pg_catalog.left(part, 1)), '/' ORDER BY ord)
    INTO initials
  FROM (
    SELECT token AS part, ord FROM pg_catalog.regexp_split_to_table(registered_name, '[^[:alnum:]]+')
      WITH ORDINALITY AS words(token, ord)
    WHERE token <> '' ORDER BY ord LIMIT 4
  ) AS chunks;
  NEW.sku := COALESCE(initials, 'CO') || '/' ||
    pg_catalog.to_char(pg_catalog.statement_timestamp() AT TIME ZONE 'Africa/Lagos', 'DDMMYYYY') || '/' ||
    pg_catalog.lpad(((('x' || pg_catalog.left(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 15))::bit(60)::bigint) % 10000000000000000)::text, 16, '0');
  RETURN NEW;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.jaad_assign_inventory_sku() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_jaad_assign_inventory_sku ON public.inventory_items;
CREATE TRIGGER zz_jaad_assign_inventory_sku
BEFORE INSERT OR UPDATE OF company_id, sku ON public.inventory_items
FOR EACH ROW EXECUTE FUNCTION public.jaad_assign_inventory_sku();
COMMIT;
SELECT 'JAAD_OPERATIONS_AND_SKU_APPLIED' AS result;
