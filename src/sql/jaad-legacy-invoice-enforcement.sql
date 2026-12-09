BEGIN;

CREATE OR REPLACE FUNCTION public.jaad_create_legacy_invoice(
    p_invoice_no text,
    p_client_name text,
    p_logo_url text,
    p_currency text,
    p_tax_rate numeric,
    p_items jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_owner uuid;
    v_company uuid;
    v_customer uuid;
    v_currency text;
    v_rate numeric;

    v_scale integer;
    v_subtotal numeric := 0;
    v_tax numeric;
    v_invoice uuid;
    v_item jsonb;
    v_quantity numeric;
    v_price numeric;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required'
            USING ERRCODE = '42501';
    END IF;

    IF NOT coalesce(
        public.customer_has_module('invoices'), false
    ) THEN
        RAISE EXCEPTION 'Invoice permission required'
            USING ERRCODE = '42501';
    END IF;

    v_owner := public.effective_customer_user_id();

    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'Authorized workspace required'
            USING ERRCODE = '42501';
    END IF;

    v_customer := public.jaad_unique_customer_id();

    IF v_customer IS NULL
       OR v_customer IS DISTINCT FROM
          public.jaad_customer_unique_id_for_owner(v_owner)
       OR NOT coalesce(
          public.jaad_customer_has_owner_module(
              v_owner, 'invoices'
          ), false
       ) THEN
        RAISE EXCEPTION 'Unauthorized or ambiguous invoice workspace'
            USING ERRCODE = '42501';
    END IF;

    v_company := public.jaad_customer_company_for_owner(v_owner);

    IF v_company IS NULL THEN
        RAISE EXCEPTION 'Authorized company required'
            USING ERRCODE = '42501';
    END IF;

    SELECT upper(trim(s.currency)), s.tax_rate
      INTO STRICT v_currency, v_rate
      FROM public.jaad_customer_read_workspace_preferences(
          v_customer
      ) s
     WHERE s.company_id = v_company;

    IF v_currency IS NULL
       OR v_currency !~ '^[A-Z]{3}$'
       OR v_rate IS NULL
       OR v_rate::text IN ('NaN','Infinity','-Infinity')
       OR v_rate < 0 OR v_rate > 100 THEN
        RAISE EXCEPTION 'Invalid company financial settings';
    END IF;

    IF p_currency IS DISTINCT FROM v_currency
       OR p_tax_rate IS DISTINCT FROM v_rate THEN
        RAISE EXCEPTION 'Company settings changed. Reload the workspace.';
    END IF;

    IF nullif(trim(p_invoice_no),'') IS NULL
       OR nullif(trim(p_client_name),'') IS NULL THEN
        RAISE EXCEPTION 'Invoice number and client name required';
    END IF;

    IF p_items IS NULL
       OR jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'Invalid invoice items';
    END IF;

    IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'Invalid invoice item count';
    END IF;

    v_scale := CASE
        WHEN v_currency IN ('JPY','XOF','XAF') THEN 0
        ELSE 2
    END;

    FOR v_item IN
        SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        IF nullif(trim(v_item->>'description'),'') IS NULL THEN
            RAISE EXCEPTION 'Item description required';
        END IF;

        v_quantity := (v_item->>'quantity')::numeric;
        v_price := (v_item->>'unit_price')::numeric;

        IF v_quantity IS NULL OR v_price IS NULL
           OR v_quantity::text IN ('NaN','Infinity','-Infinity')
           OR v_price::text IN ('NaN','Infinity','-Infinity')
           OR v_quantity <= 0 OR v_price < 0 THEN
            RAISE EXCEPTION 'Invalid quantity or unit price';
        END IF;

        v_subtotal := v_subtotal +
            round(v_quantity * v_price, v_scale);
    END LOOP;

    IF v_subtotal <= 0 THEN
        RAISE EXCEPTION 'Invoice subtotal must be positive';
    END IF;

    v_tax := round(v_subtotal * v_rate / 100, v_scale);

    INSERT INTO public.customer_own_invoices (
        user_id,
        invoice_no,
        client_name,
        logo_url,
        currency,
        subtotal,
        tax,
        total,
        status
    )
    VALUES (
        v_owner,
        trim(p_invoice_no),
        trim(p_client_name),
        p_logo_url,
        v_currency,
        v_subtotal,
        v_tax,
        v_subtotal + v_tax,
        'Unpaid'
    )
    RETURNING id INTO v_invoice;

    FOR v_item IN
        SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        v_quantity := (v_item->>'quantity')::numeric;
        v_price := (v_item->>'unit_price')::numeric;

        INSERT INTO public.customer_own_invoice_items (
            invoice_id,
            description,
            quantity,
            unit_price,
            amount
        )
        VALUES (
            v_invoice,
            trim(v_item->>'description'),
            v_quantity,
            v_price,
            round(v_quantity * v_price, v_scale)
        );
    END LOOP;

    RETURN v_invoice;
END;
$function$;

REVOKE ALL ON FUNCTION public.jaad_create_legacy_invoice(
    text,text,text,text,numeric,jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.jaad_create_legacy_invoice(
    text,text,text,text,numeric,jsonb
) TO authenticated;


-- Remove broad direct access from browser roles.
-- Existing tenant RLS policies remain unchanged.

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