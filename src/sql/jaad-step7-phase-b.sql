BEGIN;

CREATE OR REPLACE FUNCTION public.jaad_customer_read_workspace_preferences(p_customer_id uuid)
RETURNS TABLE (
  company_id uuid,
  company_name text,
  owner_user_id uuid,
  is_owner boolean,
  currency text,
  tax_rate numeric,
  business_address text,
  logo_url text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT co.id, co.name::text, co.owner_user_id,
   (co.owner_user_id = (SELECT auth.uid())) AS is_owner,
   s.currency::text AS currency,
   s.tax_rate::numeric AS tax_rate,
   coalesce(s.business_address,'')::text AS business_address,
   s.logo_url::text
 FROM public.jaad_customer_workspaces w
 JOIN public.companies co ON co.id=w.company_id
 JOIN public.customers c ON c.id=w.customer_id AND c.company_id=co.id
 LEFT JOIN public.company_workspace_settings s ON s.company_id=co.id
 WHERE w.customer_id=p_customer_id
   AND lower(c.status)='active'
   AND (SELECT auth.uid()) IS NOT NULL
   AND (
      co.owner_user_id=(SELECT auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.customer_team_members m
        WHERE m.customer_id=w.customer_id
          AND m.user_id=(SELECT auth.uid())
          AND lower(m.status)='active'
          AND m.accepted_at IS NOT NULL
      )
   )
 LIMIT 1;
$$;

REVOKE ALL ON FUNCTION
    public.jaad_customer_read_workspace_preferences(uuid)
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.jaad_customer_read_workspace_preferences(uuid)
    TO authenticated, service_role;

DROP TRIGGER IF EXISTS jaad_invoice_money_insert
    ON public.invoices;

DROP TRIGGER IF EXISTS jaad_z_invoice_money_insert ON public.invoices;

CREATE TRIGGER jaad_z_invoice_money_insert
    BEFORE INSERT ON public.invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.jaad_enforce_invoice_money();

REVOKE ALL PRIVILEGES
ON TABLE public.customer_own_invoices
FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES
ON TABLE public.customer_own_invoice_items
FROM PUBLIC, anon, authenticated;

-- Preserve authorized invoice viewing and printing.

GRANT SELECT
ON TABLE public.customer_own_invoices
TO authenticated;

GRANT SELECT
ON TABLE public.customer_own_invoice_items
TO authenticated;

-- Preserve existing invoice status management.
-- Financial columns cannot be updated directly.

GRANT UPDATE (status)
ON TABLE public.customer_own_invoices
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;