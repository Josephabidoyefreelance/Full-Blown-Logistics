BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Separate freight charges from declared cargo value.
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS freight_charge numeric(14,2);

ALTER TABLE public.bookings
    ADD CONSTRAINT jaad_booking_freight_charge_valid
    CHECK (
        freight_charge IS NULL
        OR (
            freight_charge >= 0
            AND freight_charge::text NOT IN (
                'NaN', 'Infinity', '-Infinity'
            )
        )
    ) NOT VALID;

-- Extend invoice items without rewriting historical values.
ALTER TABLE public.invoice_items
    ADD COLUMN IF NOT EXISTS quantity numeric(14,4),
    ADD COLUMN IF NOT EXISTS unit_price numeric(14,4),
    ADD COLUMN IF NOT EXISTS line_position integer;

ALTER TABLE public.invoice_items
    ADD CONSTRAINT jaad_invoice_item_quantity_valid
    CHECK (
        quantity IS NULL
        OR (
            quantity > 0
            AND quantity::text NOT IN (
                'NaN', 'Infinity', '-Infinity'
            )
        )
    ) NOT VALID;

ALTER TABLE public.invoice_items
    ADD CONSTRAINT jaad_invoice_item_unit_price_valid
    CHECK (
        unit_price IS NULL
        OR (
            unit_price >= 0
            AND unit_price::text NOT IN (
                'NaN', 'Infinity', '-Infinity'
            )
        )
    ) NOT VALID;

ALTER TABLE public.invoice_items
    ADD CONSTRAINT jaad_invoice_item_position_valid
    CHECK (
        line_position IS NULL OR line_position > 0
    ) NOT VALID;

-- Improve tenant-scoped shipment invoice lookups.
CREATE INDEX IF NOT EXISTS
    jaad_invoices_company_booking_idx
ON public.invoices (
    company_id,
    linked_booking_id
)
WHERE linked_booking_id IS NOT NULL;

-- Improve invoice detail and line-item queries.
CREATE INDEX IF NOT EXISTS
    jaad_invoice_items_company_invoice_idx
ON public.invoice_items (
    company_id,
    invoice_id
);

CREATE INDEX IF NOT EXISTS
    jaad_invoice_items_invoice_position_idx
ON public.invoice_items (
    invoice_id,
    line_position
);

-- Improve company finance dashboard queries.
CREATE INDEX IF NOT EXISTS
    jaad_invoices_company_date_idx
ON public.invoices (
    company_id,
    invoice_date DESC
);

CREATE INDEX IF NOT EXISTS
    jaad_invoices_company_status_idx
ON public.invoices (
    company_id,
    status
);

ALTER TABLE public.bookings
    VALIDATE CONSTRAINT jaad_booking_freight_charge_valid;

ALTER TABLE public.invoice_items
    VALIDATE CONSTRAINT jaad_invoice_item_quantity_valid;

ALTER TABLE public.invoice_items
    VALIDATE CONSTRAINT jaad_invoice_item_unit_price_valid;

ALTER TABLE public.invoice_items
    VALIDATE CONSTRAINT jaad_invoice_item_position_valid;

NOTIFY pgrst, 'reload schema';

COMMIT;