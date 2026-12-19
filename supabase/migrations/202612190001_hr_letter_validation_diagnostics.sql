-- Records the previously applied HR validation diagnostics.
-- Does not change validation rules or employee permissions.
-- Safe to run again when the diagnostic codes already exist.

BEGIN;

DO $migration$
DECLARE
    v_definition text;
    v_original text;
    v_replacement text;
    v_item record;
BEGIN
    v_definition := pg_get_functiondef(
        'public.jaad_save_employee_letter(uuid,text,text,text,text,text,text)'::regprocedure
    );

    FOR v_item IN
        SELECT *
        FROM (
            VALUES
                ('Invalid letter type', 'JH001'),
                ('Invalid letter content', 'JH002'),
                ('Invalid letter heading', 'JH003'),
                ('Invalid signature image', 'JH004'),
                ('Invalid header colour', 'JH005')
        ) AS diagnostics(message, error_code)
    LOOP
        v_original := format(
            'RAISE EXCEPTION %L;',
            v_item.message
        );

        v_replacement := format(
            'RAISE EXCEPTION %L USING ERRCODE = %L;',
            v_item.message,
            v_item.error_code
        );

        IF strpos(v_definition, v_replacement) > 0 THEN
            CONTINUE;
        ELSIF strpos(v_definition, v_original) > 0 THEN
            v_definition := replace(
                v_definition,
                v_original,
                v_replacement
            );
        ELSE
            RAISE EXCEPTION
                'Unexpected HR validation definition: %',
                v_item.message;
        END IF;
    END LOOP;

    EXECUTE v_definition;
END;
$migration$;

COMMIT;