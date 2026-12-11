BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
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

    IF v_booking.currency IS DISTINCT FROM v_currency THEN
        RAISE EXCEPTION
            'Shipment currency (%) differs from invoice currency (%). A verified exchange rate is required.',
            v_booking.currency, v_currency
            USING ERRCODE = '23514';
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
NOTIFY pgrst, 'reload schema';
COMMIT;
