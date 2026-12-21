BEGIN;

UPDATE public.customers AS r
SET phone = regexp_replace(
    p.phone, '[[:space:]()-]', '', 'g'
)
FROM public.companies AS c
JOIN public.profiles AS p
    ON p.id = c.owner_user_id
    AND p.company_id = c.id
WHERE r.company_id = c.id
AND r.user_id = c.owner_user_id
AND c.company_kind = 'customer'
AND coalesce(btrim(r.phone), '') = ''
AND regexp_replace(
    p.phone, '[[:space:]()-]', '', 'g'
) ~ '^\+[1-9][0-9]{7,14}$';

CREATE OR REPLACE FUNCTION public.jaad_sync_registration_phone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_phone text;
BEGIN
    v_phone := regexp_replace(
        coalesce(NEW.phone, ''),
        '[[:space:]()-]', '', 'g'
    );

    IF v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
        RETURN NEW;
    END IF;

    UPDATE public.customers AS r
    SET phone = v_phone
    FROM public.companies AS c
    WHERE c.id = NEW.company_id
      AND c.owner_user_id = NEW.id
      AND c.company_kind = 'customer'
      AND r.company_id = c.id
      AND r.user_id = NEW.id
      AND coalesce(btrim(r.phone), '') = '';

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_sync_registration_phone()
FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS jaad_sync_registration_phone
ON public.profiles;

CREATE TRIGGER jaad_sync_registration_phone
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.jaad_sync_registration_phone();

COMMIT;
