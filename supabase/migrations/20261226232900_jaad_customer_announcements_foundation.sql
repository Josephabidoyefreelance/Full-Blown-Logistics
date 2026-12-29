BEGIN;
CREATE TABLE IF NOT EXISTS public.customer_announcements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    title text NOT NULL,
    body text NOT NULL,
    priority text NOT NULL DEFAULT 'normal',
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    publish_at timestamptz,
    expires_at timestamptz
);

ALTER TABLE public.customer_announcements
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.customer_announcements
    FROM PUBLIC, anon, authenticated;

COMMIT;
