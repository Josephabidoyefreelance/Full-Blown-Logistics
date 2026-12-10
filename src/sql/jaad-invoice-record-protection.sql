BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Protect existing invoice ownership and finalized records.
CREATE OR REPLACE FUNCTION
public.jaad_protect_invoice_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN

        IF OLD.posted IS TRUE
           OR lower(coalesce(OLD.status, '')) = 'paid'
        THEN
            RAISE EXCEPTION
                'Paid or posted invoices cannot be deleted'
                USING ERRCODE = '23514';
        END IF;

        IF OLD.linked_booking_id IS NOT NULL THEN
            RAISE EXCEPTION
                'Shipment invoices require controlled cancellation'
                USING ERRCODE = '23514';
        END IF;

        RETURN OLD;
    END IF;

    IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
        RAISE EXCEPTION
            'Invoice company ownership cannot be changed'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION
            'Invoice identity cannot be changed'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.invoice_no IS DISTINCT FROM OLD.invoice_no THEN
        RAISE EXCEPTION
            'Existing invoice numbers cannot be changed'
            USING ERRCODE = '23514';
    END IF;

    IF OLD.posted IS TRUE
       OR lower(coalesce(OLD.status, '')) = 'paid'
    THEN
        IF NEW IS DISTINCT FROM OLD THEN
            RAISE EXCEPTION
                'Finalized invoices require a controlled correction'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_protect_invoice_record()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS
jaad_zz_invoice_record_protection
ON public.invoices;

CREATE TRIGGER jaad_zz_invoice_record_protection
BEFORE UPDATE OR DELETE
ON public.invoices
FOR EACH ROW
EXECUTE FUNCTION
public.jaad_protect_invoice_record();

-- Protect line items belonging to finalized invoices.
CREATE OR REPLACE FUNCTION
public.jaad_protect_invoice_item_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_invoice_id uuid;
    v_company_id uuid;
    v_posted boolean;
    v_status text;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_invoice_id := OLD.invoice_id;
        v_company_id := OLD.company_id;
    ELSE
        v_invoice_id := NEW.invoice_id;
        v_company_id := NEW.company_id;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
           OR NEW.company_id IS DISTINCT FROM OLD.company_id
           OR NEW.id IS DISTINCT FROM OLD.id
        THEN
            RAISE EXCEPTION
                'Invoice item ownership cannot be changed'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    SELECT i.posted, i.status
    INTO v_posted, v_status
    FROM public.invoices i
    WHERE i.id = v_invoice_id
      AND i.company_id IS NOT DISTINCT FROM v_company_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Authorized parent invoice required'
            USING ERRCODE = '23514';
    END IF;

    IF v_posted IS TRUE
       OR lower(coalesce(v_status, '')) = 'paid'
    THEN
        RAISE EXCEPTION
            'Finalized invoice items cannot be modified'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_protect_invoice_item_record()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS
jaad_zz_invoice_item_record_protection
ON public.invoice_items;

CREATE TRIGGER jaad_zz_invoice_item_record_protection
BEFORE INSERT OR UPDATE OR DELETE
ON public.invoice_items
FOR EACH ROW
EXECUTE FUNCTION
public.jaad_protect_invoice_item_record();

NOTIFY pgrst, 'reload schema';

COMMIT;