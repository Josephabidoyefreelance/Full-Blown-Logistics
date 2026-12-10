BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Prevent concurrent invoice writes during registry initialization.
LOCK TABLE public.invoices
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS
public.jaad_shipment_invoice_registry (
    booking_id uuid PRIMARY KEY,
    reserved_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.jaad_shipment_invoice_registry
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
public.jaad_shipment_invoice_registry
FROM PUBLIC, anon, authenticated;

-- Preserve existing invoices, including historical duplicates.
-- Reserve every shipment already associated with an invoice.
INSERT INTO public.jaad_shipment_invoice_registry (
    booking_id
)
SELECT DISTINCT linked_booking_id
FROM public.invoices
WHERE linked_booking_id IS NOT NULL
ON CONFLICT (booking_id) DO NOTHING;

CREATE OR REPLACE FUNCTION
public.jaad_guard_shipment_invoice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF TG_OP = 'UPDATE' THEN

        -- Prevent reassignment of an existing shipment invoice.
        IF OLD.linked_booking_id IS NOT NULL THEN
            IF NEW.linked_booking_id IS DISTINCT FROM
               OLD.linked_booking_id THEN
                RAISE EXCEPTION
                    'Existing shipment invoice links cannot be changed'
                    USING ERRCODE = '23514';
            END IF;

            RETURN NEW;
        END IF;

    END IF;

    -- Standalone invoices remain supported.
    IF NEW.linked_booking_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.company_id IS NULL THEN
        RAISE EXCEPTION
            'Company ownership is required for shipment invoices'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.bookings b
        WHERE b.id = NEW.linked_booking_id
          AND b.company_id = NEW.company_id
    ) THEN
        RAISE EXCEPTION
            'Invalid shipment invoice ownership'
            USING ERRCODE = '23514';
    END IF;

    -- The primary key enforces concurrency-safe reservations.
    INSERT INTO public.jaad_shipment_invoice_registry (
        booking_id
    )
    VALUES (
        NEW.linked_booking_id
    )
    ON CONFLICT (booking_id) DO NOTHING;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'An invoice already exists for this shipment'
            USING ERRCODE = '23505';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_guard_shipment_invoice()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS
jaad_z_shipment_invoice_guard
ON public.invoices;

CREATE TRIGGER jaad_z_shipment_invoice_guard
BEFORE INSERT OR UPDATE OF linked_booking_id
ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION
public.jaad_guard_shipment_invoice();

-- Confirm every historical shipment is reserved.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.invoices i
        WHERE i.linked_booking_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1
              FROM public.jaad_shipment_invoice_registry r
              WHERE r.booking_id = i.linked_booking_id
          )
    ) THEN
        RAISE EXCEPTION
            'Historical shipment reservation missing';
    END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;