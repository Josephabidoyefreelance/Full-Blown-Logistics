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

CREATE OR REPLACE FUNCTION public.jaad_enforce_invoice_money()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_currency text;
    v_tax_rate numeric;
    v_scale integer;
BEGIN
    IF NEW.company_id IS NULL THEN
        RAISE EXCEPTION 'Invoice workspace is required';
    END IF;

    IF auth.uid() IS NULL
       OR NOT (
           NEW.company_id IS NOT DISTINCT FROM
               public.jaad_current_company_id()
           OR coalesce(
               public.jaad_customer_has_company_module(
                   NEW.company_id, 'finance'
               ), false
           )
       ) THEN
        RAISE EXCEPTION 'Unauthorized invoice workspace'
            USING ERRCODE = '42501';
    END IF;

    SELECT upper(trim(s.currency)), s.tax_rate
      INTO STRICT v_currency, v_tax_rate
      FROM public.company_workspace_settings s
     WHERE s.company_id = NEW.company_id
       FOR SHARE;

    IF v_currency IS NULL
       OR v_currency !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'Invalid workspace currency';
    END IF;

    IF v_tax_rate IS NULL
       OR v_tax_rate::text IN ('NaN','Infinity','-Infinity')
       OR v_tax_rate < 0
       OR v_tax_rate > 100 THEN
        RAISE EXCEPTION 'Invalid workspace tax rate';
    END IF;

    IF NEW.amount IS NULL
       OR NEW.amount::text IN ('NaN','Infinity','-Infinity')
       OR NEW.amount <= 0 THEN
        RAISE EXCEPTION 'Invalid invoice subtotal';
    END IF;

    v_scale := CASE
        WHEN v_currency IN ('JPY','XOF','XAF') THEN 0
        ELSE 2
    END;

    IF NEW.currency IS DISTINCT FROM v_currency
       OR NEW.tax_rate IS DISTINCT FROM v_tax_rate THEN
        RAISE EXCEPTION
            'Invoice financial settings changed or do not match workspace';
    END IF;

    NEW.amount := round(NEW.amount, v_scale);

    IF NEW.amount <= 0 THEN
        RAISE EXCEPTION 'Invoice subtotal rounds to zero';
    END IF;

    NEW.currency := v_currency;
    NEW.tax_rate := v_tax_rate;

    NEW.tax_amount := round(
        NEW.amount * v_tax_rate / 100,
        v_scale
    );

    NEW.total_amount := NEW.amount + NEW.tax_amount;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.jaad_enforce_invoice_money()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS jaad_invoice_money_insert
    ON public.invoices;

DROP TRIGGER IF EXISTS jaad_z_invoice_money_insert ON public.invoices;

CREATE TRIGGER jaad_z_invoice_money_insert
    BEFORE INSERT ON public.invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.jaad_enforce_invoice_money();

NOTIFY pgrst, 'reload schema';

COMMIT;