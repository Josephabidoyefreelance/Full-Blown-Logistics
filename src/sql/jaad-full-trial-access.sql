BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.jaad_customer_plan_allows(
    p_company uuid,
    p_module text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
 SELECT EXISTS (
  SELECT 1
  FROM public.company_subscriptions s
  WHERE s.company_id = p_company
    AND s.status IN ('active','trialing')
    AND s.current_period_end > now()
    AND s.plan_code IN ('basic','standard','business','premium')
    AND CASE
      WHEN p_module IN (
        'inventory','warehouse','invoices','finance',
        'report','reports','hr'
      )
        THEN s.status = 'trialing'
          OR s.plan_code IN ('business','premium')

      WHEN p_module IN (
        'clock-tracker','calendar','ai-chat','chat'
      )
        THEN s.status = 'trialing'
          OR s.plan_code IN ('standard','business','premium')

      WHEN p_module IN (
        'dashboard','overview','crm','leads','customers',
        'shipments','track','fleet','drivers','support',
        'notes','profile','calculator','utilities'
      )
        THEN true

      ELSE false
    END
 );
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;