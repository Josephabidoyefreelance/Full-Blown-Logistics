BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';


CREATE OR REPLACE FUNCTION public.jaad_edit_invoice(p_invoice_id uuid, p_company_id uuid, p_items jsonb, p_expected_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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


    IF EXISTS (
        SELECT 1
        FROM public.invoice_items
        WHERE invoice_id = p_invoice_id
          AND company_id IS DISTINCT FROM p_company_id
    ) THEN
        RAISE EXCEPTION
            'Invoice ownership requires reconciliation'
            USING ERRCODE = '23514';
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
$function$;

CREATE OR REPLACE FUNCTION public.jaad_update_invoice_status(p_invoice_id uuid, p_company_id uuid, p_status text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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


    IF EXISTS (
        SELECT 1
        FROM public.invoice_items
        WHERE invoice_id = p_invoice_id
          AND company_id IS DISTINCT FROM p_company_id
    ) THEN
        RAISE EXCEPTION
            'Invoice ownership requires reconciliation'
            USING ERRCODE = '23514';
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
$function$;

CREATE OR REPLACE FUNCTION public.jaad_create_manual_invoice(p_company_id uuid, p_customer_name text, p_amount numeric, p_invoice_date date, p_status text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        WHEN v_currency IN ('JPY','XOF','XAF','KRW','VND','CLP','RWF','UGX') THEN 0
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
$function$;

CREATE OR REPLACE FUNCTION public.jaad_generate_shipment_invoice(p_booking_id uuid, p_company_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_booking public.bookings%ROWTYPE;
    v_currency text;
    v_rate numeric;
    v_amount numeric;
    v_tax numeric;
    v_scale integer;
    v_invoice uuid;
    v_number text;
    v_count integer;
BEGIN
    IF auth.uid() IS NULL OR p_company_id IS NULL THEN
        RAISE EXCEPTION 'Authorized workspace required';
    END IF;

    IF NOT (
        (
            coalesce(public.jaad_admin_session_is_verified(), false)
            AND p_company_id = public.jaad_current_company_id()
            AND coalesce(public.auth_has_module('finance'), false)
            AND coalesce(public.auth_has_module('shipments'), false)
        )
        OR
        (
            coalesce(public.jaad_customer_has_company_module(
                p_company_id, 'finance'), false)
            AND coalesce(public.jaad_customer_has_company_module(
                p_company_id, 'shipments'), false)
        )
    ) IS TRUE THEN
        RAISE EXCEPTION 'Invoice permission required'
            USING ERRCODE = '42501';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            'jaad-shipment-invoice:' || p_booking_id::text, 0
        )
    );

    SELECT *
    INTO STRICT v_booking
    FROM public.bookings
    WHERE id = p_booking_id
      AND company_id = p_company_id FOR SHARE;

    SELECT count(*)
    INTO v_count
    FROM public.invoices
    WHERE linked_booking_id = p_booking_id
      AND company_id = p_company_id;

    IF v_count > 1 THEN
        RAISE EXCEPTION 'Existing duplicate invoices require review';
    END IF;

    IF v_count = 1 THEN
        SELECT id INTO STRICT v_invoice
        FROM public.invoices
        WHERE linked_booking_id = p_booking_id
          AND company_id = p_company_id;

        IF NOT EXISTS (
            SELECT 1 FROM public.invoice_items
            WHERE invoice_id = v_invoice
              AND company_id = p_company_id
        ) THEN
            RAISE EXCEPTION 'Existing incomplete invoice requires review';
        END IF;


        IF EXISTS (
            SELECT 1
            FROM public.invoice_items
            WHERE invoice_id = v_invoice
              AND company_id IS DISTINCT FROM p_company_id
        ) THEN
            RAISE EXCEPTION
                'Existing invoice ownership requires reconciliation'
                USING ERRCODE = '23514';
        END IF;

        RETURN v_invoice;
    END IF;

    SELECT upper(trim(currency)), tax_rate
    INTO STRICT v_currency, v_rate
    FROM public.company_workspace_settings
    WHERE company_id = p_company_id FOR SHARE;

    IF v_currency IS NULL
       OR v_currency !~ '^[A-Z]{3}$'
       OR v_booking.currency IS DISTINCT FROM v_currency
       OR v_rate IS NULL
       OR v_rate::text IN ('NaN','Infinity','-Infinity')
       OR v_rate < 0 OR v_rate > 100 THEN
        RAISE EXCEPTION 'Invalid or mismatched financial settings';
    END IF;

    v_scale := CASE
        WHEN v_currency IN ('JPY','XOF','XAF','KRW','VND','CLP','RWF','UGX') THEN 0
        ELSE 2
    END;

    -- Use the recorded freight charge, never declared cargo value.
    v_amount := round(v_booking.freight_charge::numeric, v_scale);

    IF v_amount IS NULL
       OR v_amount::text IN ('NaN','Infinity','-Infinity')
       OR v_amount <= 0 THEN
        RAISE EXCEPTION 'Enter a valid freight charge before generating an invoice';
    END IF;

    v_tax := round(v_amount * v_rate / 100, v_scale);

    v_invoice := pg_catalog.gen_random_uuid();
    v_number := 'INV-' || upper(
        replace(v_invoice::text, '-', '') || '-S'
    );

    INSERT INTO public.invoices (
        id, invoice_no, company_id, customer_name,
        amount, status, invoice_date, linked_booking_id,
        currency, tax_rate, tax_amount, total_amount
    )
    VALUES (
        v_invoice, v_number, p_company_id,
        v_booking.customer_name,
        v_amount, 'Pending', CURRENT_DATE, p_booking_id,
        v_currency, v_rate, v_tax, v_amount + v_tax
    );

    INSERT INTO public.invoice_items (
        invoice_id, company_id, description, amount, quantity, unit_price, line_position
    )
    VALUES (
        v_invoice, p_company_id,
        concat(
            v_booking.type, ' logistics service, ',
            v_booking.origin, ' to ', v_booking.destination
        ),
        v_amount, 1, v_amount, 1
    );

    RETURN v_invoice;
END;
$function$;

CREATE OR REPLACE FUNCTION public.jaad_enforce_invoice_money()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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
        WHEN v_currency IN ('JPY','XOF','XAF','KRW','VND','CLP','RWF','UGX') THEN 0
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


NOTIFY pgrst, 'reload schema';

COMMIT;