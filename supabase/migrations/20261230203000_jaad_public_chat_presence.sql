-- JAAD public website live chat: short-lived typing presence only.
-- No changes to existing chat rows, messages, policies, credentials or billing.
BEGIN;
DO $check$
BEGIN
  IF to_regclass('public.live_chats') IS NULL
     OR to_regclass('jaad_auth_security.visitor_sessions') IS NULL
     OR to_regprocedure('public.jaad_validate_visitor_session(text)') IS NULL
     OR to_regprocedure('public.jaad_visitor_support_authorized()') IS NULL
     OR to_regprocedure('public.jaad_admin_session_is_verified()') IS NULL THEN
    RAISE EXCEPTION 'Required existing visitor authorization unavailable; no changes applied';
  END IF;
END
$check$;

CREATE TABLE IF NOT EXISTS jaad_auth_security.visitor_chat_typing_v1 (
  chat_id uuid NOT NULL REFERENCES public.live_chats(id) ON DELETE CASCADE,
  actor_kind text NOT NULL CHECK (actor_kind IN ('visitor','agent')),
  actor_key text NOT NULL CHECK (length(actor_key) BETWEEN 1 AND 80),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (chat_id, actor_kind, actor_key)
);
ALTER TABLE jaad_auth_security.visitor_chat_typing_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE jaad_auth_security.visitor_chat_typing_v1
  FROM PUBLIC, anon, authenticated, service_role;

-- Private helper: called only after the public wrappers authorize the caller.
-- No message text, email address, IP or visitor token is stored or returned.
CREATE OR REPLACE FUNCTION jaad_auth_security.visitor_typing_exchange_v1(
  p_chat_id uuid, p_actor_kind text, p_actor_key text, p_typing boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_actor_kind NOT IN ('visitor','agent') OR p_actor_key IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.live_chats c
       WHERE c.id=p_chat_id AND c.company_id IS NULL AND c.user_id IS NULL
         AND c.status IN ('Open','Pending')
     ) OR NOT EXISTS (
       SELECT 1 FROM jaad_auth_security.visitor_sessions s
       WHERE s.chat_id=p_chat_id AND s.revoked_at IS NULL AND s.expires_at > v_now
     ) THEN
    RETURN NULL;
  END IF;

  IF p_typing IS TRUE THEN
    -- Keep at most one row per participant/session. Throttle repeated writes.
    DELETE FROM jaad_auth_security.visitor_chat_typing_v1 t
      WHERE t.chat_id=p_chat_id AND t.expires_at <= v_now;
    INSERT INTO jaad_auth_security.visitor_chat_typing_v1 AS t
      (chat_id, actor_kind, actor_key, expires_at)
    VALUES (p_chat_id, p_actor_kind, p_actor_key, v_now+interval '6 seconds')
    ON CONFLICT (chat_id, actor_kind, actor_key) DO UPDATE
       SET expires_at=EXCLUDED.expires_at
       WHERE t.expires_at <= v_now+interval '4 seconds';
  ELSIF p_typing IS FALSE THEN
    DELETE FROM jaad_auth_security.visitor_chat_typing_v1 t
    WHERE t.chat_id=p_chat_id AND t.actor_kind=p_actor_kind AND t.actor_key=p_actor_key;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM jaad_auth_security.visitor_chat_typing_v1 t
    WHERE t.chat_id=p_chat_id AND t.actor_kind<>p_actor_kind AND t.expires_at>clock_timestamp()
  );
END
$function$;
REVOKE ALL ON FUNCTION jaad_auth_security.visitor_typing_exchange_v1(uuid,text,text,boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- The public HTTP route uses the service role and its HttpOnly visitor cookie.
-- A client-provided conversation ID is only a binding check, never authority.
CREATE OR REPLACE FUNCTION public.jaad_visitor_typing_v1(
  p_token_hash text, p_chat_id uuid, p_typing boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_chat uuid;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_chat_id IS NULL THEN
    RETURN NULL;
  END IF;
  v_chat := public.jaad_validate_visitor_session(p_token_hash)::uuid;
  IF v_chat IS DISTINCT FROM p_chat_id OR NOT EXISTS (
    SELECT 1 FROM jaad_auth_security.visitor_sessions s
    WHERE s.token_hash=p_token_hash AND s.chat_id=v_chat
      AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
  ) THEN
    RETURN NULL;
  END IF;
  RETURN jaad_auth_security.visitor_typing_exchange_v1(v_chat,'visitor','visitor',p_typing);
END
$function$;
REVOKE ALL ON FUNCTION public.jaad_visitor_typing_v1(text,uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.jaad_visitor_typing_v1(text,uuid,boolean) TO service_role;

-- Only verified internal staff authorized for the existing public support inbox.
-- Registered customer and team conversations are explicitly excluded by the helper.
CREATE OR REPLACE FUNCTION public.jaad_staff_visitor_typing_v1(
  p_chat_id uuid, p_typing boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_session text := auth.jwt()->>'session_id';
BEGIN
  IF auth.uid() IS NULL OR v_session IS NULL
     OR v_session !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR public.jaad_admin_session_is_verified() IS DISTINCT FROM TRUE
     OR public.jaad_visitor_support_authorized() IS DISTINCT FROM TRUE THEN
    RETURN NULL;
  END IF;
  RETURN jaad_auth_security.visitor_typing_exchange_v1(
    p_chat_id,'agent',md5(v_session),p_typing
  );
END
$function$;
REVOKE ALL ON FUNCTION public.jaad_staff_visitor_typing_v1(uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.jaad_staff_visitor_typing_v1(uuid,boolean) TO authenticated;

COMMIT;
SELECT 'JAAD_PUBLIC_CHAT_PRESENCE_APPLIED' AS status;
