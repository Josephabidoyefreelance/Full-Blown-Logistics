-- JAAD CRM 22D.27: permanent registered company identity.
-- Existing company names, records, policies, privileges and history are preserved.
-- No account-specific IDs. Registration (INSERT) remains permitted as before.
BEGIN;

-- Fail atomically if the expected schema is absent.
DO $$
BEGIN
  PERFORM id, name, company_kind FROM public.companies LIMIT 0;
  PERFORM id, company_name FROM public.customers LIMIT 0;
  PERFORM customer_id, company_id FROM public.jaad_customer_workspaces LIMIT 0;
  PERFORM company_id, legal_name FROM public.invoice_branding LIMIT 0;
  PERFORM company_id FROM public.company_workspace_settings LIMIT 0;
END
$$;

CREATE OR REPLACE FUNCTION public.jaad_lock_registered_company_name()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF OLD.name IS DISTINCT FROM NEW.name THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The registered company name cannot be changed.';
  END IF;
  RETURN NEW;
END
$$;

-- Check the final row even if another BEFORE UPDATE trigger modifies its name.
DROP TRIGGER IF EXISTS jaad_lock_registered_company_name ON public.companies;
CREATE TRIGGER jaad_lock_registered_company_name
AFTER UPDATE ON public.companies
FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
EXECUTE FUNCTION public.jaad_lock_registered_company_name();

-- Only the CRM customer row explicitly linked to a registered workspace is an
-- identity mirror. Ordinary CRM customer/contact names remain editable.
-- Correcting a pre-existing mirror to the actual company name is allowed.
CREATE OR REPLACE FUNCTION public.jaad_lock_registered_customer_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.jaad_customer_workspaces w
    JOIN public.companies c ON c.id = w.company_id
    WHERE w.customer_id IN (OLD.id, NEW.id)
      AND NEW.company_name IS DISTINCT FROM c.name
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'The registered company name cannot be changed.';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS jaad_lock_registered_customer_name ON public.customers;
CREATE TRIGGER jaad_lock_registered_customer_name
AFTER UPDATE ON public.customers
FOR EACH ROW WHEN (OLD.company_name IS DISTINCT FROM NEW.company_name)
EXECUTE FUNCTION public.jaad_lock_registered_customer_name();

-- Keep customer invoice branding and any optional preference name mirror from
-- introducing a new alternate identity. Unchanged legacy aliases do not block
-- unrelated saves; they may be corrected only to the canonical company name.
CREATE OR REPLACE FUNCTION public.jaad_lock_registered_name_mirror()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  new_name text := pg_catalog.to_jsonb(NEW)->>TG_ARGV[0];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.company_id = NEW.company_id AND
       (pg_catalog.to_jsonb(OLD)->>TG_ARGV[0]) IS NOT DISTINCT FROM new_name THEN
      RETURN NEW;
    END IF;
  ELSIF TG_ARGV[0] = 'company_name' AND new_name IS NULL THEN
    -- Optional preference mirror may be unpopulated during provisioning.
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.companies c
    WHERE c.id = NEW.company_id
      AND (c.company_kind = 'customer' OR EXISTS (
        SELECT 1 FROM public.jaad_customer_workspaces w WHERE w.company_id = c.id
      ))
      AND new_name IS DISTINCT FROM c.name
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Use the permanent registered company name.';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS jaad_lock_registered_invoice_name ON public.invoice_branding;
CREATE TRIGGER jaad_lock_registered_invoice_name
AFTER INSERT OR UPDATE ON public.invoice_branding
FOR EACH ROW EXECUTE FUNCTION public.jaad_lock_registered_name_mirror('legal_name');

-- Some schema versions have a separate preference name column; guard it if present.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.company_workspace_settings'::regclass
      AND attname = 'company_name' AND NOT attisdropped
  ) THEN
    EXECUTE 'DROP TRIGGER IF EXISTS jaad_lock_registered_preferences_name ON public.company_workspace_settings';
    EXECUTE $ddl$CREATE TRIGGER jaad_lock_registered_preferences_name
      AFTER INSERT OR UPDATE ON public.company_workspace_settings
      FOR EACH ROW EXECUTE FUNCTION public.jaad_lock_registered_name_mirror('company_name')$ddl$;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.jaad_lock_registered_company_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.jaad_lock_registered_customer_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.jaad_lock_registered_name_mirror() FROM PUBLIC, anon, authenticated;

-- Verify required triggers inside the transaction.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.companies'::regclass AND tgname='jaad_lock_registered_company_name' AND tgenabled IN ('O','A'))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.customers'::regclass AND tgname='jaad_lock_registered_customer_name' AND tgenabled IN ('O','A'))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.invoice_branding'::regclass AND tgname='jaad_lock_registered_invoice_name' AND tgenabled IN ('O','A'))
  THEN
    RAISE EXCEPTION 'Registered name protection could not be verified.';
  END IF;
END
$$;

COMMIT;

SELECT '22D.27 COMPANY NAME LOCK INSTALLED' AS result,
  (SELECT count(*) FROM public.companies) AS company_rows_preserved,
  EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.companies'::regclass AND tgname='jaad_lock_registered_company_name' AND tgenabled IN ('O','A')) AS registered_name_locked,
  EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.customers'::regclass AND tgname='jaad_lock_registered_customer_name' AND tgenabled IN ('O','A')) AS customer_mirror_locked,
  EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.invoice_branding'::regclass AND tgname='jaad_lock_registered_invoice_name' AND tgenabled IN ('O','A')) AS invoice_name_locked;
