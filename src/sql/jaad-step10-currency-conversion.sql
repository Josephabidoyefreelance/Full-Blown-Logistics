BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.jaad_shipment_invoice_fx_audit (
    invoice_id uuid PRIMARY KEY
        REFERENCES public.invoices(id) ON DELETE RESTRICT,
    company_id uuid NOT NULL,
    booking_id uuid NOT NULL,
    source_currency text NOT NULL,
    source_amount numeric NOT NULL CHECK (source_amount > 0),
    target_currency text NOT NULL,
    exchange_rate numeric NOT NULL CHECK (exchange_rate > 0),
    converted_amount numeric NOT NULL CHECK (converted_amount > 0),
    recorded_by uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.jaad_shipment_invoice_fx_audit
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.jaad_shipment_invoice_fx_audit
FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.jaad_generate_shipment_invoice_fx(
    p_booking_id uuid,
    p_company_id uuid,
    p_exchange_rate numeric,
    p_target_currency text
)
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
    v_source_amount numeric;
    v_tax numeric;
    v_scale integer;
    v_invoice uuid;
    v_number text;
    v_count integer;
BEGIN
    IF auth.uid() IS NULL
       OR p_company_id IS NULL
       OR p_booking_id IS NULL
    THEN
        RAISE EXCEPTION 'Authorized workspace required'
            USING ERRCODE = '42501';
    END IF;

    IF NOT (
        (
            coalesce(
                public.jaad_admin_session_is_verified(), false
            )
            AND p_company_id = public.jaad_current_company_id()
            AND coalesce(public.auth_has_module('finance'), false)
            AND coalesce(public.auth_has_module('shipments'), false)
        )
        OR
        (
            coalesce(
                public.jaad_customer_has_company_module(
                    p_company_id, 'finance'
                ), false
            )
            AND coalesce(
                public.jaad_customer_has_company_module(
                    p_company_id, 'shipments'
                ), false
            )
        )
    ) IS TRUE
    THEN
        RAISE EXCEPTION 'Invoice permission required'
            USING ERRCODE = '42501';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            'jaad-shipment-invoice:' || p_booking_id::text,
            0
        )
    );

    SELECT *
    INTO STRICT v_booking
    FROM public.bookings
    WHERE id = p_booking_id
      AND company_id = p_company_id
    FOR SHARE;

    SELECT count(*)
    INTO v_count
    FROM public.invoices
    WHERE linked_booking_id = p_booking_id
      AND company_id = p_company_id;

    IF v_count > 1 THEN
        RAISE EXCEPTION 'Existing duplicate invoices require review';
    END IF;

    IF v_count = 1 THEN

        SELECT id
        INTO STRICT v_invoice
        FROM public.invoices
        WHERE linked_booking_id = p_booking_id
          AND company_id = p_company_id;

        IF NOT EXISTS (
            SELECT 1
            FROM public.invoice_items
            WHERE invoice_id = v_invoice
              AND company_id = p_company_id
        ) THEN
            RAISE EXCEPTION
                'Existing incomplete invoice requires review';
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
    WHERE company_id = p_company_id
    FOR SHARE;

    IF v_currency IS NULL
       OR v_currency !~ '^[A-Z]{3}$'
       OR v_rate IS NULL
       OR v_rate::text IN ('NaN','Infinity','-Infinity')
       OR v_rate < 0
       OR v_rate > 100
    THEN
        RAISE EXCEPTION 'Invalid workspace financial settings';
    END IF;

    IF p_target_currency IS DISTINCT FROM v_currency THEN
        RAISE EXCEPTION
            'Workspace currency changed. Refresh and retry';
    END IF;

    IF v_booking.currency IS NULL
       OR v_booking.currency !~ '^[A-Z]{3}$'
    THEN
        RAISE EXCEPTION 'Invalid shipment currency';
    END IF;

    v_source_amount := v_booking.freight_charge;

    IF v_source_amount IS NULL
       OR v_source_amount::text IN ('NaN','Infinity','-Infinity')
       OR v_source_amount <= 0
    THEN
        RAISE EXCEPTION 'Enter a valid freight charge first';
    END IF;

    IF p_exchange_rate IS NULL
       OR p_exchange_rate::text IN ('NaN','Infinity','-Infinity')
       OR p_exchange_rate <= 0
       OR p_exchange_rate > 1000000000
       OR p_exchange_rate <> round(p_exchange_rate, 12)
    THEN
        RAISE EXCEPTION 'Invalid exchange rate';
    END IF;

    IF v_booking.currency = v_currency
       AND p_exchange_rate <> 1
    THEN
        RAISE EXCEPTION
            'Same-currency exchange rate must be 1';
    END IF;

    v_scale := CASE
        WHEN v_currency IN (
            'JPY','XOF','XAF','KRW','VND','CLP','RWF','UGX'
        )
        THEN 0
        ELSE 2
    END;

    v_amount := round(
        v_source_amount * p_exchange_rate,
        v_scale
    );

    v_tax := round(
        v_amount * v_rate / 100,
        v_scale
    );

    IF v_amount <= 0
       OR v_amount >= 1000000000000
       OR v_amount + v_tax >= 1000000000000
    THEN
        RAISE EXCEPTION
            'Converted invoice exceeds permitted financial limits';
    END IF;

    v_invoice := pg_catalog.gen_random_uuid();

    v_number := 'INV-' ||
        upper(replace(v_invoice::text, '-', '') || '-S');

    INSERT INTO public.invoices (
        id,
        invoice_no,
        company_id,
        customer_name,
        amount,
        status,
        invoice_date,
        linked_booking_id,
        currency,
        tax_rate,
        tax_amount,
        total_amount
    )
    VALUES (
        v_invoice,
        v_number,
        p_company_id,
        v_booking.customer_name,
        v_amount,
        'Pending',
        CURRENT_DATE,
        p_booking_id,
        v_currency,
        v_rate,
        v_tax,
        v_amount + v_tax
    );

    INSERT INTO public.invoice_items (
        invoice_id,
        company_id,
        description,
        amount,
        quantity,
        unit_price,
        line_position
    )
    VALUES (
        v_invoice,
        p_company_id,
        concat(
            v_booking.type,
            ' logistics service, ',
            v_booking.origin,
            ' to ',
            v_booking.destination
        ),
        v_amount,
        1,
        v_amount,
        1
    );

    INSERT INTO public.jaad_shipment_invoice_fx_audit (
        invoice_id,
        company_id,
        booking_id,
        source_currency,
        source_amount,
        target_currency,
        exchange_rate,
        converted_amount,
        recorded_by
    )
    VALUES (
        v_invoice,
        p_company_id,
        p_booking_id,
        v_booking.currency,
        v_source_amount,
        v_currency,
        p_exchange_rate,
        v_amount,
        auth.uid()
    );

    RETURN v_invoice;
END;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_generate_shipment_invoice_fx(uuid, uuid, numeric, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_generate_shipment_invoice_fx(uuid, uuid, numeric, text)
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
