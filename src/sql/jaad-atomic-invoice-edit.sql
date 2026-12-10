BEGIN;

CREATE OR REPLACE FUNCTION public.jaad_invoice_edit_version(
    p_invoice_id uuid,
    p_company_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v text;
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
        RAISE EXCEPTION 'Finance permission required';
    END IF;

    SELECT md5(
        jsonb_build_object(
            'invoice', to_jsonb(i),
            'items', coalesce(
                (
                    SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id)
                    FROM public.invoice_items t
                    WHERE t.invoice_id = i.id
                      AND t.company_id = i.company_id
                ),
                '[]'::jsonb
            )
        )::text
    )
    INTO STRICT v
    FROM public.invoices i
    WHERE i.id = p_invoice_id
      AND i.company_id = p_company_id;

    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.jaad_edit_invoice(
    p_invoice_id uuid,
    p_company_id uuid,
    p_items jsonb,
    p_expected_version text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    i public.invoices%ROWTYPE;
    t jsonb;
    d text;
    q numeric;
    p numeric;
    a numeric;
    subtotal numeric := 0;
    tax numeric;
    n integer := 0;
    scale integer;
    v text;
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
        RAISE EXCEPTION 'Finance permission required';
    END IF;

    SELECT *
    INTO STRICT i
    FROM public.invoices
    WHERE id = p_invoice_id
      AND company_id = p_company_id
    FOR UPDATE;

    IF i.posted IS TRUE
       OR lower(coalesce(i.status, '')) = 'paid'
    THEN
        RAISE EXCEPTION 'Finalized invoices cannot be edited';
    END IF;

    v := public.jaad_invoice_edit_version(
        p_invoice_id, p_company_id
    );

    IF p_expected_version IS DISTINCT FROM v THEN
        RAISE EXCEPTION 'Invoice changed. Reload before editing';
    END IF;

    IF i.currency IS NULL
       OR i.currency !~ '^[A-Z]{3}$'
       OR i.tax_rate IS NULL
       OR i.tax_rate NOT BETWEEN 0 AND 100
       OR i.tax_rate::text IN (
           'NaN', 'Infinity', '-Infinity'
       )
    THEN
        RAISE EXCEPTION 'Invalid recorded currency or tax';
    END IF;

    scale := CASE
        WHEN i.currency IN (
            'JPY', 'XOF', 'XAF', 'KRW',
            'VND', 'CLP', 'RWF', 'UGX'
        ) THEN 0
        ELSE 2
    END;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invoice items must be an array';
    END IF;

    IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'Provide between 1 and 1000 items';
    END IF;

    DELETE FROM public.invoice_items
    WHERE invoice_id = p_invoice_id
      AND company_id = p_company_id;

    FOR t IN
        SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        n := n + 1;
        d := btrim(coalesce(t->>'description', ''));
        q := (t->>'quantity')::numeric;
        p := (t->>'unit_price')::numeric;

        IF d = ''
           OR length(d) > 2000
           OR q IS NULL
           OR p IS NULL
           OR q <= 0
           OR p < 0
           OR q::text IN (
               'NaN', 'Infinity', '-Infinity'
           )
           OR p::text IN (
               'NaN', 'Infinity', '-Infinity'
           )
           OR q <> round(q, 4)
           OR p <> round(p, 4)
        THEN
            RAISE EXCEPTION
                'Invalid invoice item at position %', n;
        END IF;

        a := round(q * p, scale);

        INSERT INTO public.invoice_items (
            invoice_id,
            company_id,
            description,
            quantity,
            unit_price,
            amount,
            line_position
        )
        VALUES (
            p_invoice_id,
            p_company_id,
            d, q, p, a, n
        );

        subtotal := subtotal + a;
    END LOOP;

    IF subtotal <= 0 THEN
        RAISE EXCEPTION 'Invoice subtotal must be positive';
    END IF;

    tax := round(subtotal * i.tax_rate / 100, scale);

    UPDATE public.invoices
    SET amount = subtotal,
        tax_amount = tax,
        total_amount = subtotal + tax
    WHERE id = p_invoice_id
      AND company_id = p_company_id
    RETURNING * INTO STRICT i;

    RETURN jsonb_build_object(
        'invoice_id', p_invoice_id,
        'currency', i.currency,
        'subtotal', subtotal,
        'tax_rate', i.tax_rate,
        'tax_amount', tax,
        'total_amount', subtotal + tax,
        'item_count', n,
        'version', public.jaad_invoice_edit_version(
            p_invoice_id, p_company_id
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION
public.jaad_invoice_edit_version(uuid, uuid),
public.jaad_edit_invoice(uuid, uuid, jsonb, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_invoice_edit_version(uuid, uuid),
public.jaad_edit_invoice(uuid, uuid, jsonb, text)
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;