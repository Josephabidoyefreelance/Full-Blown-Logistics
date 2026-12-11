BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.jaad_update_shipment_freight(
    p_booking_id uuid,
    p_company_id uuid,
    p_freight_charge numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_booking public.bookings%ROWTYPE;
BEGIN
    IF auth.uid() IS NULL
       OR p_company_id IS NULL
       OR (
           (
               public.jaad_admin_session_is_verified()
               AND p_company_id = public.jaad_current_company_id()
               AND public.auth_has_module('finance')
               AND public.auth_has_module('shipments')
           )
           OR (
               public.jaad_customer_has_company_module(
                   p_company_id, 'finance'
               )
               AND public.jaad_customer_has_company_module(
                   p_company_id, 'shipments'
               )
           )
       ) IS NOT TRUE
    THEN
        RAISE EXCEPTION 'Shipment finance permission required'
            USING ERRCODE = '42501';
    END IF;

    IF p_freight_charge IS NULL
       OR p_freight_charge::text IN (
           'NaN', 'Infinity', '-Infinity'
       )
       OR p_freight_charge <= 0
       OR p_freight_charge <> round(p_freight_charge, 2)
       OR p_freight_charge >= 1000000000000
    THEN
        RAISE EXCEPTION 'Invalid freight charge';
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
      AND company_id = p_company_id
    FOR UPDATE;

    IF v_booking.currency IS NULL
       OR v_booking.currency !~ '^[A-Z]{3}$'
    THEN
        RAISE EXCEPTION 'Invalid shipment currency';
    END IF;

    IF v_booking.currency IN (
        'JPY','XOF','XAF','KRW','VND','CLP','RWF','UGX'
    ) AND p_freight_charge <> round(p_freight_charge, 0)
    THEN
        RAISE EXCEPTION 'Currency requires a whole-number charge';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.invoices
        WHERE linked_booking_id = p_booking_id
          AND company_id = p_company_id
    ) THEN
        RAISE EXCEPTION
            'Shipment already invoiced. Freight cannot be changed';
    END IF;

    UPDATE public.bookings
    SET freight_charge = p_freight_charge
    WHERE id = p_booking_id
      AND company_id = p_company_id;

    RETURN p_booking_id;
END;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_update_shipment_freight(uuid, uuid, numeric)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.jaad_update_shipment_freight(uuid, uuid, numeric)
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;