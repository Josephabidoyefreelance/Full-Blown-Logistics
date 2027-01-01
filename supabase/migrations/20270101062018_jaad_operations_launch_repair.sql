-- JAAD: narrowly scoped, backwards-compatible operations migration.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.oid IN ('public.leads'::regclass,'public.bookings'::regclass,
      'public.booking_cargo_items'::regclass,'public.manifests'::regclass,
      'public.manifest_bookings'::regclass,'public.drivers'::regclass,'storage.objects'::regclass)
      AND NOT c.relrowsecurity
  ) THEN RAISE EXCEPTION 'Expected row level security is not enabled'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.booking_cargo_items'::regclass AND polname='jaad_company_parent_consistency' AND NOT polpermissive)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.booking_cargo_items'::regclass AND polname='jaad_company_isolation_guard' AND NOT polpermissive)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.manifest_bookings'::regclass AND polname='jaad_company_parent_guard' AND NOT polpermissive)
  THEN RAISE EXCEPTION 'Expected restrictive ownership policies are missing'; END IF;
  IF EXISTS(SELECT 1 FROM public.manifest_bookings l
    JOIN public.manifests m ON m.id=l.manifest_id
    JOIN public.bookings b ON b.id=l.booking_id
    WHERE m.company_id IS NULL OR b.company_id IS DISTINCT FROM m.company_id)
  THEN RAISE EXCEPTION 'Existing manifest links require individual review'; END IF;
  IF EXISTS(SELECT 1 FROM public.manifest_bookings GROUP BY booking_id HAVING count(*)>1)
  THEN RAISE EXCEPTION 'Existing duplicate shipment links require review'; END IF;
  IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='driver-documents')
  THEN RAISE EXCEPTION 'Driver files appeared after preflight; review storage paths before changing policies'; END IF;
END
$guard$;

-- Normalize an optional field, not the existing stored lead records.
CREATE FUNCTION public.jaad_normalize_lead_transport_mode()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 NEW.transport_mode := nullif(pg_catalog.btrim(NEW.transport_mode),'');
 RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.jaad_normalize_lead_transport_mode() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_jaad_normalize_lead_transport_mode BEFORE INSERT OR UPDATE OF transport_mode ON public.leads
FOR EACH ROW EXECUTE FUNCTION public.jaad_normalize_lead_transport_mode();
ALTER TABLE public.leads DROP CONSTRAINT leads_transport_mode_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_transport_mode_check CHECK (
  transport_mode IN ('Trucks / Haulage','RORO','Sea Freight','Air Freight','Cargo','Road','Haulage','Air','Sea')
);
ALTER TABLE public.drivers DROP CONSTRAINT drivers_status_check;
ALTER TABLE public.drivers ADD CONSTRAINT drivers_status_check CHECK(status IN ('Available','On trip','Off duty','Unavailable'));

-- Existing pickup dates and historical amounts are preserved.
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS pickup_time time without time zone;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS delivery_date date;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS delivery_time time without time zone;
ALTER TABLE public.bookings ADD CONSTRAINT jaad_booking_delivery_order CHECK(
  (delivery_time IS NULL OR delivery_date IS NOT NULL)
  AND (delivery_date IS NULL OR delivery_date>pickup_date OR
    (delivery_date=pickup_date AND (delivery_time IS NULL OR pickup_time IS NULL OR delivery_time>=pickup_time)))
);

-- A verified internal staff member needs an affirmative permission, while
-- BOTH pre-existing restrictive company/parent policy checks remain mandatory.
CREATE POLICY jaad_internal_cargo_module_access ON public.booking_cargo_items
 AS PERMISSIVE FOR ALL TO authenticated
 USING (public.jaad_stage10_internal_scope(company_id) IS TRUE AND public.auth_has_module('shipments') IS TRUE)
 WITH CHECK (public.jaad_stage10_internal_scope(company_id) IS TRUE AND public.auth_has_module('shipments') IS TRUE);

-- Match the already deployed application: manifest rows carry an immutable
-- company ID derived from BOTH visible parents, not from client input.
ALTER TABLE public.manifest_bookings ADD COLUMN IF NOT EXISTS company_id uuid;
UPDATE public.manifest_bookings l SET company_id=m.company_id
 FROM public.manifests m WHERE m.id=l.manifest_id AND l.company_id IS NULL;
DO $verify$
BEGIN
 IF EXISTS(SELECT 1 FROM public.manifest_bookings l JOIN public.manifests m ON m.id=l.manifest_id
 JOIN public.bookings b ON b.id=l.booking_id
 WHERE l.company_id IS NULL OR l.company_id IS DISTINCT FROM m.company_id OR l.company_id IS DISTINCT FROM b.company_id)
 THEN RAISE EXCEPTION 'Manifest link ownership mismatch'; END IF;
END $verify$;
ALTER TABLE public.manifest_bookings ALTER COLUMN company_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS jaad_manifest_one_link_per_booking ON public.manifest_bookings(booking_id);
CREATE INDEX IF NOT EXISTS jaad_manifest_links_company_manifest ON public.manifest_bookings(company_id,manifest_id);
CREATE FUNCTION public.jaad_manifest_link_company()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE parent_company uuid;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.manifest_id IS DISTINCT FROM OLD.manifest_id OR NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN
   RAISE EXCEPTION 'Manifest link ownership is immutable' USING ERRCODE='42501';
 END IF;
 SELECT m.company_id INTO parent_company FROM public.manifests m
 JOIN public.bookings b ON b.id=NEW.booking_id AND b.company_id=m.company_id
 WHERE m.id=NEW.manifest_id;
 IF parent_company IS NULL OR (NEW.company_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM parent_company) THEN
  RAISE EXCEPTION 'Shipment and manifest must belong to the same authorized company' USING ERRCODE='42501';
 END IF;
 NEW.company_id := parent_company;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.jaad_manifest_link_company() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_jaad_manifest_link_company BEFORE INSERT OR UPDATE ON public.manifest_bookings
FOR EACH ROW EXECUTE FUNCTION public.jaad_manifest_link_company();
CREATE POLICY jaad_manifest_link_verified_scope ON public.manifest_bookings AS RESTRICTIVE FOR ALL TO authenticated
 USING ((public.jaad_stage10_internal_scope(company_id) IS TRUE AND public.auth_has_module('shipments') IS TRUE)
 OR public.jaad_customer_has_company_module(company_id,'shipments') IS TRUE)
 WITH CHECK ((public.jaad_stage10_internal_scope(company_id) IS TRUE AND public.auth_has_module('shipments') IS TRUE)
 OR public.jaad_customer_has_company_module(company_id,'shipments') IS TRUE);

-- Preserve the familiar manifest prefix and date. A database sequence replaces
-- the racy per-company client counter; old manifest numbers are unchanged.
CREATE SEQUENCE public.jaad_operations_manifest_seq AS bigint;
SELECT pg_catalog.setval('public.jaad_operations_manifest_seq'::regclass,
  greatest(1,coalesce((SELECT max(substring(manifest_no FROM '/([0-9]+)$')::bigint)
  FROM public.manifests WHERE manifest_no ~ '^MNF/JAAD/[0-9]{4}/[0-9]{4}/[0-9]+$'),0)+1),false);
REVOKE ALL ON SEQUENCE public.jaad_operations_manifest_seq FROM PUBLIC,anon;
GRANT USAGE ON SEQUENCE public.jaad_operations_manifest_seq TO authenticated,service_role;
CREATE FUNCTION public.jaad_manifest_number()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE suffix text;
BEGIN
 IF current_user IN ('authenticated','anon') OR nullif(pg_catalog.btrim(NEW.manifest_no),'') IS NULL THEN
   suffix := pg_catalog.nextval('public.jaad_operations_manifest_seq'::regclass)::text;
   NEW.manifest_no := 'MNF/JAAD/' || pg_catalog.to_char(NEW.manifest_date,'DDMM/YYYY') || '/' ||
     pg_catalog.lpad(suffix, greatest(3, pg_catalog.length(suffix)), '0');
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.jaad_manifest_number() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_jaad_manifest_number BEFORE INSERT ON public.manifests
FOR EACH ROW EXECUTE FUNCTION public.jaad_manifest_number();

-- Existing private bucket stays private. The path is a company UUID, then
-- a driver UUID, then an object name. Verified customer module access works
-- as well as verified internal driver access. Other buckets remain untouched.
CREATE FUNCTION public.jaad_driver_document_scope(p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE folder text[]; tenant uuid;
BEGIN
 folder := storage.foldername(p_name);
 IF auth.uid() IS NULL OR pg_catalog.cardinality(folder) IS DISTINCT FROM 2
    OR folder[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR folder[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 THEN RETURN false; END IF;
 tenant := folder[1]::uuid;
 RETURN (public.jaad_stage10_internal_scope(tenant) IS TRUE AND public.auth_has_module('drivers') IS TRUE)
 OR public.jaad_customer_has_company_module(tenant,'drivers') IS TRUE;
END $fn$;
REVOKE ALL ON FUNCTION public.jaad_driver_document_scope(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_driver_document_scope(text) TO authenticated;
CREATE POLICY jaad_driver_verified_company_access ON storage.objects AS PERMISSIVE FOR ALL TO authenticated
 USING (bucket_id='driver-documents' AND public.jaad_driver_document_scope(name) IS TRUE)
 WITH CHECK (bucket_id='driver-documents' AND public.jaad_driver_document_scope(name) IS TRUE);
CREATE POLICY jaad_driver_verified_company_guard ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
 USING (bucket_id<>'driver-documents' OR public.jaad_driver_document_scope(name) IS TRUE)
 WITH CHECK (bucket_id<>'driver-documents' OR public.jaad_driver_document_scope(name) IS TRUE);

-- Atomic booking + cargo API. Invoker RLS remains in effect on every write.
-- Whitelist columns; caller cannot set tracking number, status, ID or owner.
CREATE FUNCTION public.jaad_create_operations_booking(p_company uuid,p_booking jsonb,p_cargo jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE b public.bookings%ROWTYPE; it public.booking_cargo_items%ROWTYPE; booking_id uuid; actual_currency text;
BEGIN
 IF auth.uid() IS NULL OR NOT ((public.jaad_stage10_internal_scope(p_company) IS TRUE AND public.auth_has_module('shipments') IS TRUE)
 OR public.jaad_customer_has_company_module(p_company,'shipments') IS TRUE)
 THEN RAISE EXCEPTION 'Shipment access denied' USING ERRCODE='42501'; END IF;
 IF p_booking IS NULL OR jsonb_typeof(p_booking)<>'object' OR p_cargo IS NULL OR jsonb_typeof(p_cargo)<>'array'
 THEN RAISE EXCEPTION 'Invalid shipment form'; END IF;
 IF jsonb_array_length(p_cargo)>100 THEN RAISE EXCEPTION 'Maximum 100 cargo items per booking'; END IF;
 b := jsonb_populate_record(NULL::public.bookings,p_booking);
 IF nullif(btrim(b.customer_name),'') IS NULL OR nullif(btrim(b.origin),'') IS NULL OR nullif(btrim(b.destination),'') IS NULL OR b.pickup_date IS NULL OR b.type NOT IN ('Road','Haulage','Air','Sea')
 THEN RAISE EXCEPTION 'Customer, origin, destination, transport type and pickup date are required'; END IF;
 SELECT currency INTO actual_currency FROM public.company_workspace_settings WHERE company_id=p_company;
 IF actual_currency IS NULL OR b.currency IS DISTINCT FROM actual_currency THEN RAISE EXCEPTION 'Invalid workspace currency'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY[b.declared_value,b.freight_charge,b.insurance_amount]) amount
 WHERE amount IS NOT NULL AND (amount < 0 OR amount > 999999999999.99 OR amount::text IN ('NaN','Infinity','-Infinity') OR amount<>round(amount,2))) THEN RAISE EXCEPTION 'Invalid monetary amount'; END IF;
 INSERT INTO public.bookings(company_id,customer_name,origin,destination,type,pickup_date,pickup_time,delivery_date,delivery_time,weight,currency,declared_value,freight_charge,sender_name,sender_address,sender_email,sender_phone,receiver_name,receiver_address,receiver_phone,vehicle_number,driver_name,driver_phone,checked_by,dispatched_by,declared_value_customs,insurance_amount,freight_terms)
 VALUES(p_company,b.customer_name,b.origin,b.destination,b.type,b.pickup_date,b.pickup_time,b.delivery_date,b.delivery_time,b.weight,actual_currency,coalesce(b.declared_value,0),b.freight_charge,b.sender_name,b.sender_address,b.sender_email,b.sender_phone,b.receiver_name,b.receiver_address,b.receiver_phone,b.vehicle_number,b.driver_name,b.driver_phone,b.checked_by,b.dispatched_by,b.declared_value_customs,b.insurance_amount,b.freight_terms)
 RETURNING id INTO booking_id;
 FOR it IN SELECT * FROM jsonb_populate_recordset(NULL::public.booking_cargo_items,p_cargo) LOOP
   IF nullif(btrim(it.description),'') IS NULL THEN RAISE EXCEPTION 'Cargo item description required'; END IF;
   INSERT INTO public.booking_cargo_items(company_id,booking_id,description,quantity,gross_weight,unit,rate_class,chargeable_weight)
   VALUES(p_company,booking_id,it.description,it.quantity,it.gross_weight,it.unit,it.rate_class,it.chargeable_weight);
 END LOOP;
 RETURN booking_id;
END $fn$;
REVOKE ALL ON FUNCTION public.jaad_create_operations_booking(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_create_operations_booking(uuid,jsonb,jsonb) TO authenticated;

-- Atomic manifest + links, with sorted booking locks and unique link index.
CREATE FUNCTION public.jaad_create_operations_manifest(p_company uuid,p_driver text,p_vehicle text,p_route text,p_date date,p_booking_ids uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE manifest_id uuid; target uuid; found_count int:=0;
BEGIN
 IF auth.uid() IS NULL OR NOT ((public.jaad_stage10_internal_scope(p_company) IS TRUE AND public.auth_has_module('shipments') IS TRUE)
 OR public.jaad_customer_has_company_module(p_company,'shipments') IS TRUE)
 THEN RAISE EXCEPTION 'Manifest access denied' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_booking_ids),0) NOT BETWEEN 1 AND 100 OR EXISTS (SELECT 1 FROM unnest(p_booking_ids) x WHERE x IS NULL)
 OR cardinality(p_booking_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_booking_ids) x)
 OR p_date IS NULL OR nullif(btrim(p_driver),'') IS NULL OR nullif(btrim(p_vehicle),'') IS NULL OR nullif(btrim(p_route),'') IS NULL
 THEN RAISE EXCEPTION 'Complete the manifest and select unique shipments'; END IF;
 FOR target IN SELECT b.id FROM public.bookings b WHERE b.company_id=p_company AND b.id=ANY(p_booking_ids) ORDER BY b.id FOR UPDATE LOOP
   found_count:=found_count+1;
 END LOOP;
 IF found_count<>cardinality(p_booking_ids) THEN RAISE EXCEPTION 'Shipment not found in this company' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.manifest_bookings l WHERE l.booking_id=ANY(p_booking_ids)) THEN RAISE EXCEPTION 'Shipment already belongs to a manifest'; END IF;
 INSERT INTO public.manifests(company_id,manifest_date,driver_name,vehicle_number,route)
 VALUES(p_company,p_date,p_driver,p_vehicle,p_route) RETURNING id INTO manifest_id;
 INSERT INTO public.manifest_bookings(company_id,manifest_id,booking_id)
 SELECT p_company,manifest_id,x FROM unnest(p_booking_ids) x;
 RETURN manifest_id;
END $fn$;
REVOKE ALL ON FUNCTION public.jaad_create_operations_manifest(uuid,text,text,text,date,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.jaad_create_operations_manifest(uuid,text,text,text,date,uuid[]) TO authenticated;
COMMIT;
