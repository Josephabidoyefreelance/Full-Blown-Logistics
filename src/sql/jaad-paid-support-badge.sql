BEGIN;
CREATE OR REPLACE FUNCTION public.jaad_registered_support_badge(p_chat_id uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
    v_color text;
BEGIN
    IF public.jaad_visitor_support_authorized() IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Unauthorized support access'
        USING ERRCODE = '42501';
    END IF;

    SELECT CASE
        WHEN s.plan_code = 'premium'
             AND s.amount_kobo IN (1500000, 2000000) THEN 'gold'
        WHEN s.plan_code = 'business'
             AND s.amount_kobo = 1500000 THEN 'purple'
        WHEN s.plan_code = 'standard'
             AND s.amount_kobo = 1000000 THEN 'pink'
        WHEN s.plan_code = 'basic' AND s.amount_kobo = 500000 THEN 'blue' ELSE NULL
    END
    INTO v_color
    FROM jaad_auth_security.registered_support_chats r
    JOIN public.live_chats c
      ON c.id = r.chat_id
     AND c.company_id = r.company_id
     AND c.user_id = r.user_id
    LEFT JOIN public.company_subscriptions s
      ON s.company_id = r.company_id
     AND lower(s.status) = 'active'
     AND s.admin_suspended IS FALSE
     AND s.current_period_start <= now()
     AND s.current_period_end > now()
     AND EXISTS (
        SELECT 1
        FROM public.billing_payment_attempts p
        WHERE p.company_id = s.company_id
          AND p.reference = s.last_payment_reference
          AND p.plan_code = s.plan_code
          AND p.amount_kobo = s.amount_kobo
          AND p.currency = 'NGN'
          AND p.paid_at IS NOT NULL
          AND p.status = 'paid'
     )
    WHERE r.chat_id = p_chat_id;

    RETURN v_color;
END;
$$;
REVOKE ALL ON FUNCTION public.jaad_registered_support_badge(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.jaad_registered_support_badge(uuid)
TO authenticated, service_role;

COMMIT;
