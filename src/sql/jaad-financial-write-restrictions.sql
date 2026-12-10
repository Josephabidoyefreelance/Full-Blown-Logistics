BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
ON public.invoices, public.invoice_items
FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'anon','authenticated'
        ]) AS r(role_name)
        CROSS JOIN unnest(ARRAY[
            'public.invoices','public.invoice_items'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'INSERT','UPDATE','DELETE','TRUNCATE'
        ]) AS p(privilege)
        WHERE has_table_privilege(
            r.role_name,t.table_name,p.privilege
        )
    ) THEN
        RAISE EXCEPTION 'Direct financial writes remain enabled';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'anon','authenticated'
        ]) AS r(role_name)
        CROSS JOIN unnest(ARRAY[
            'public.invoices','public.invoice_items'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'INSERT','UPDATE'
        ]) AS p(privilege)
        WHERE has_any_column_privilege(
            r.role_name,t.table_name,p.privilege
        )
    ) THEN
        RAISE EXCEPTION 'Direct column writes remain enabled';
    END IF;

    IF NOT has_table_privilege(
        'authenticated','public.invoices','SELECT'
    )
    OR NOT has_table_privilege(
        'authenticated','public.invoice_items','SELECT'
    ) THEN
        RAISE EXCEPTION 'Invoice viewing permission missing';
    END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;