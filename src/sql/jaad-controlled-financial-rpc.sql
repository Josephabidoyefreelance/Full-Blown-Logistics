BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.jaad_create_manual_invoice(
    p_company_id uuid,
    p_customer_name text,
    p_amount numeric,
    p_invoice_date date,
    p_status text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
    v_id uuid := pg_catalog.gen_random_uuid();
    v_currency text;
    v_rate numeric;
    v_amount numeric;
    v_scale integer;
    v_tax numeric;
BEGIN
    IF auth.uid() IS NULL
       OR p_company_id IS NULL
       OR (
           (
               public.jaad_admin_session_is_verified()
               AND p_company_id = public.jaad_current_company_id()
               AND public.auth_has_module('finance')
           )
           OR public.jaad_customer_has_company_module(
               p_company_id, 'finance'
           )
       ) IS NOT TRUE
    THEN
        RAISE EXCEPTION 'Finance permission required'
            USING ERRCODE = '42501';
    END IF;

    IF p_customer_name IS NULL
       OR btrim(p_customer_name) = ''
       OR length(p_customer_name) > 2000
       OR p_invoice_date IS NULL
       OR p_amount IS NULL
       OR p_amount::text IN ('NaN','Infinity','-Infinity')
       OR p_amount <= 0
       OR p_status IS NULL
       OR p_status NOT IN ('Pending','Overdue','Paid')
    THEN
        RAISE EXCEPTION 'Invalid invoice details';
    END IF;

    SELECT upper(trim(currency)), tax_rate
    INTO STRICT v_currency, v_rate
    FROM public.company_workspace_settings
    WHERE company_id = p_company_id
    FOR SHARE;

    IF v_currency IS NULL
       OR v_currency !~ '^[A-Z]{3}$'
       OR v_rate IS NULL
       OR v_rate::text IN ('NaN','Infinity','-Infinity')
       OR v_rate NOT BETWEEN 0 AND 100
    THEN
        RAISE EXCEPTION 'Invalid workspace financial settings';
    END IF;

    v_scale := CASE
        WHEN v_currency IN ('JPY','XOF','XAF') THEN 0
        ELSE 2
    END;

    v_amount := round(p_amount, v_scale);

    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'Invoice subtotal must be positive';
    END IF;

    v_tax := round(v_amount * v_rate / 100, v_scale);

    INSERT INTO public.invoices (
        id, invoice_no, company_id,
        customer_name, amount, invoice_date,
        status, currency, tax_rate,
        tax_amount, total_amount, posted
    )
    VALUES (
        v_id,
        'INV-' || upper(replace(v_id::text,'-','')) || '-M',
        p_company_id,
        btrim(p_customer_name),
        v_amount,
        p_invoice_date,
        'Pending',
        v_currency,
        v_rate,
        v_tax,
        v_amount + v_tax,
        false
    );

    INSERT INTO public.invoice_items (
        invoice_id, company_id,
        description, quantity,
        unit_price, amount, line_position
    )
    VALUES (
        v_id, p_company_id,
        'Services rendered', 1,
        v_amount, v_amount, 1
    );

    IF p_status <> 'Pending' THEN
        UPDATE public.invoices
        SET status = p_status
        WHERE id = v_id
          AND company_id = p_company_id;
    END IF;

    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.jaad_update_invoice_status(
    p_invoice_id uuid,
    p_company_id uuid,
    p_status text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
    v_invoice public.invoices%ROWTYPE;
BEGIN
    IF auth.uid() IS NULL
       OR p_company_id IS NULL
       OR (
           (
               public.jaad_admin_session_is_verified()
               AND p_company_id = public.jaad_current_company_id()
               AND public.auth_has_module('finance')
           )
           OR public.jaad_customer_has_company_module(
               p_company_id, 'finance'
           )
       ) IS NOT TRUE
    THEN
        RAISE EXCEPTION 'Finance permission required'
            USING ERRCODE = '42501';
    END IF;

    IF p_status IS NULL
       OR p_status NOT IN ('Pending','Overdue','Paid')
    THEN
        RAISE EXCEPTION 'Invalid invoice status';
    END IF;

    SELECT *
    INTO STRICT v_invoice
    FROM public.invoices
    WHERE id = p_invoice_id
      AND company_id = p_company_id
    FOR UPDATE;

    IF v_invoice.status = p_status THEN
        RETURN p_invoice_id;
    END IF;

    IF v_invoice.posted IS TRUE
       OR lower(v_invoice.status) = 'paid'
    THEN
        RAISE EXCEPTION 'Finalized invoice cannot be modified';
    END IF;

    IF p_status = 'Paid' THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.invoice_items
            WHERE invoice_id = p_invoice_id
              AND company_id = p_company_id
        )
        OR (
            SELECT sum(amount)
            FROM public.invoice_items
            WHERE invoice_id = p_invoice_id
              AND company_id = p_company_id
        ) IS DISTINCT FROM v_invoice.amount
        OR v_invoice.total_amount IS DISTINCT FROM
           v_invoice.amount + v_invoice.tax_amount
        THEN
            RAISE EXCEPTION 'Invoice requires financial reconciliation';
        END IF;
    END IF;

    UPDATE public.invoices
    SET status = p_status
    WHERE id = p_invoice_id
      AND company_id = p_company_id;

    RETURN p_invoice_id;
END;
$$;

ALTER FUNCTION public.jaad_generate_shipment_invoice(uuid,uuid)
SECURITY DEFINER;

ALTER FUNCTION public.jaad_edit_invoice(uuid,uuid,jsonb,text)
SECURITY DEFINER;

REVOKE ALL ON FUNCTION
public.jaad_create_manual_invoice(uuid,text,numeric,date,text)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
public.jaad_update_invoice_status(uuid,uuid,text)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
public.jaad_generate_shipment_invoice(uuid,uuid)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
public.jaad_edit_invoice(uuid,uuid,jsonb,text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_create_manual_invoice(uuid,text,numeric,date,text)
TO authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_update_invoice_status(uuid,uuid,text)
TO authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_generate_shipment_invoice(uuid,uuid)
TO authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_edit_invoice(uuid,uuid,jsonb,text)
TO authenticated;


NOTIFY pgrst, 'reload schema';
COMMIT;
