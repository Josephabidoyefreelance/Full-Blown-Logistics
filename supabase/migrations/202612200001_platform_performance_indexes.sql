BEGIN;

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '120s';

DO $optimization$
DECLARE
    r record;
    v_columns text;
    v_index_name text;
    v_created integer := 0;
BEGIN
    FOR r IN
        SELECT
            c.conrelid,
            c.conkey,
            n.nspname AS schema_name,
            t.relname AS table_name
        FROM pg_constraint c
        JOIN pg_class t
            ON t.oid = c.conrelid
        JOIN pg_namespace n
            ON n.oid = t.relnamespace
        WHERE c.contype = 'f'
          AND n.nspname = 'public'
          AND t.relkind = 'r'
        ORDER BY t.relname, c.conname
    LOOP
        IF EXISTS (
            SELECT 1
            FROM pg_index i
            JOIN pg_class ic
                ON ic.oid = i.indexrelid
            JOIN pg_am am
                ON am.oid = ic.relam
            WHERE i.indrelid = r.conrelid
              AND i.indisvalid
              AND i.indisready
              AND i.indpred IS NULL
              AND am.amname = 'btree'
              AND i.indnkeyatts >= cardinality(r.conkey)
              AND (
                  SELECT array_agg(k ORDER BY k)
                  FROM unnest(
                      i.indkey::smallint[]
                  ) WITH ORDINALITY AS a(k, position)
                  WHERE position <= cardinality(r.conkey)
              ) = (
                  SELECT array_agg(k ORDER BY k)
                  FROM unnest(r.conkey) AS a(k)
              )
        ) THEN
            CONTINUE;
        END IF;

        SELECT string_agg(
            quote_ident(a.attname),
            ', ' ORDER BY k.position
        )
        INTO v_columns
        FROM unnest(r.conkey)
            WITH ORDINALITY AS k(attnum, position)
        JOIN pg_attribute a
            ON a.attrelid = r.conrelid
           AND a.attnum = k.attnum
           AND NOT a.attisdropped;

        IF v_columns IS NULL THEN
            RAISE EXCEPTION 'Unable to resolve index columns';
        END IF;

        v_index_name :=
            'jaad_perf_fk_' ||
            substr(
                md5(
                    r.schema_name || '.' ||
                    r.table_name || ':' ||
                    v_columns
                ),
                1, 24
            );

        EXECUTE format(
            'CREATE INDEX %I ON %I.%I (%s)',
            v_index_name,
            r.schema_name,
            r.table_name,
            v_columns
        );

        v_created := v_created + 1;
    END LOOP;

    RAISE NOTICE
        'Supporting indexes created: %',
        v_created;
END;
$optimization$;

COMMIT;