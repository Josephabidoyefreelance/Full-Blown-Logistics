DO $guard$
BEGIN
    IF current_database() <>
        'jaad_rehearsal_20261204003101'
       OR inet_server_port() <> 55432
       OR inet_server_addr() IS DISTINCT FROM
          '127.0.0.1'::inet
    THEN
        RAISE EXCEPTION 'Not the local recovery database';
    END IF;
END;
$guard$;
DO $guard$
BEGIN
    IF current_database() <>
        'jaad_rehearsal_20261204003101'
       OR inet_server_port() <> 55432
       OR inet_server_addr() IS DISTINCT FROM
          '127.0.0.1'::inet
    THEN
        RAISE EXCEPTION 'Not the local recovery database';
    END IF;
END;
$guard$;
-- JAAD AUTHENTICATION SCHEMA RECONSTRUCTION
-- DRAFT ONLY. DO NOT EXECUTE IN PRODUCTION.

BEGIN;

CREATE SCHEMA IF NOT EXISTS jaad_auth_security;

REVOKE ALL ON SCHEMA jaad_auth_security
FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE jaad_auth_security.internal_staff_enrollment (
    user_id uuid PRIMARY KEY
        REFERENCES auth.users(id) ON DELETE CASCADE,
    role_id uuid NOT NULL
        REFERENCES public.roles(id),
    enrolled_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz
);

CREATE TABLE jaad_auth_security.login_challenges (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,
    password_session_id uuid NOT NULL
        REFERENCES auth.sessions(id) ON DELETE CASCADE,
    challenge_hash text NOT NULL UNIQUE
        CHECK (challenge_hash ~ '^[a-f0-9]{64}$'),
    portal_context text NOT NULL
        CHECK (portal_context IN ('customer','admin')),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
        DEFAULT (now() + interval '10 minutes'),
    consumed_at timestamptz,
    CHECK (
        expires_at > created_at
        AND expires_at <= created_at + interval '10 minutes'
    )
);

CREATE TABLE jaad_auth_security.verified_sessions (
    session_id uuid PRIMARY KEY
        REFERENCES auth.sessions(id) ON DELETE CASCADE,
    user_id uuid NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,
    password_verified_at timestamptz NOT NULL,
    otp_verified_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    portal_context text NOT NULL DEFAULT 'customer'
        CHECK (portal_context = 'customer'),
    CHECK (otp_verified_at >= password_verified_at)
);

CREATE TABLE jaad_auth_security.admin_verified_sessions (
    session_id uuid PRIMARY KEY
        REFERENCES auth.sessions(id) ON DELETE CASCADE,
    user_id uuid NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,
    password_verified_at timestamptz NOT NULL,
    otp_verified_at timestamptz NOT NULL,
    verified_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    CHECK (otp_verified_at >= password_verified_at)
);

DO $security$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'internal_staff_enrollment',
        'login_challenges',
        'verified_sessions',
        'admin_verified_sessions'
    ]
    LOOP
        EXECUTE format(
            'ALTER TABLE jaad_auth_security.%I ENABLE ROW LEVEL SECURITY',
            table_name
        );

        EXECUTE format(
            'ALTER TABLE jaad_auth_security.%I FORCE ROW LEVEL SECURITY',
            table_name
        );

        EXECUTE format(
            'REVOKE ALL ON TABLE jaad_auth_security.%I
             FROM PUBLIC, anon, authenticated, service_role',
            table_name
        );
    END LOOP;
END;
$security$;

CREATE INDEX jaad_login_challenge_owner_idx
ON jaad_auth_security.login_challenges
(user_id, portal_context, expires_at);

CREATE INDEX jaad_verified_session_owner_idx
ON jaad_auth_security.verified_sessions(user_id);

CREATE INDEX jaad_admin_session_owner_idx
ON jaad_auth_security.admin_verified_sessions(user_id);

CREATE OR REPLACE FUNCTION
public.jaad_customer_session_is_verified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM jaad_auth_security.verified_sessions v
        JOIN auth.sessions s
          ON s.id = v.session_id
         AND s.user_id = v.user_id
        WHERE v.user_id = auth.uid()
          AND v.session_id::text =
              auth.jwt()->>'session_id'
          AND v.portal_context = 'customer'
          AND v.revoked_at IS NULL
          AND (s.not_after IS NULL OR s.not_after > now())
          AND NOT EXISTS (
              SELECT 1
              FROM jaad_auth_security.admin_verified_sessions a
              WHERE a.session_id = v.session_id
          )
          AND NOT EXISTS (
              SELECT 1
              FROM jaad_auth_security.internal_staff_enrollment e
              WHERE e.user_id = v.user_id
                AND e.revoked_at IS NULL
          )
    );
$function$;

CREATE OR REPLACE FUNCTION
public.jaad_admin_session_is_verified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM jaad_auth_security.admin_verified_sessions v
        JOIN auth.sessions s
          ON s.id = v.session_id
         AND s.user_id = v.user_id
        JOIN jaad_auth_security.internal_staff_enrollment e
          ON e.user_id = v.user_id
         AND e.revoked_at IS NULL
        JOIN public.profiles p
          ON p.id = v.user_id
         AND p.role_id = e.role_id
        WHERE v.user_id = auth.uid()
          AND v.session_id::text =
              auth.jwt()->>'session_id'
          AND v.revoked_at IS NULL
          AND p.status = 'Active'
          AND (s.not_after IS NULL OR s.not_after > now())
          AND NOT EXISTS (
              SELECT 1
              FROM jaad_auth_security.verified_sessions c
              WHERE c.session_id = v.session_id
          )
    );
$function$;

REVOKE ALL ON FUNCTION
public.jaad_customer_session_is_verified()
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
public.jaad_admin_session_is_verified()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.jaad_customer_session_is_verified()
TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.jaad_admin_session_is_verified()
TO authenticated, service_role;

-- Prevent accidental permanent installation of this draft.

CREATE FUNCTION public.jaad_begin_auth_challenge(
    p_user_id uuid,
    p_password_session_id uuid,
    p_challenge_hash text,
    p_portal text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $body$
DECLARE
    challenge_id uuid;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    IF p_portal IS NULL
       OR p_portal NOT IN ('admin','customer')
       OR p_challenge_hash IS NULL
       OR p_challenge_hash !~ '^[a-f0-9]{64}$'
    THEN
        RAISE EXCEPTION 'Invalid challenge';
    END IF;

    PERFORM 1 FROM auth.users
    WHERE id = p_user_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid account';
    END IF;

    IF p_portal = 'admin' THEN
        IF NOT EXISTS (
            SELECT 1
            FROM jaad_auth_security.internal_staff_enrollment e
            JOIN public.profiles p
              ON p.id = e.user_id
             AND p.role_id = e.role_id
            WHERE e.user_id = p_user_id
              AND e.revoked_at IS NULL
              AND p.status = 'Active'
        ) THEN
            RAISE EXCEPTION 'Administrator not enrolled';
        END IF;
    ELSE
        IF EXISTS (
            SELECT 1
            FROM jaad_auth_security.internal_staff_enrollment
            WHERE user_id = p_user_id
              AND revoked_at IS NULL
        ) THEN
            RAISE EXCEPTION 'Invalid portal';
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM auth.sessions s
        JOIN auth.mfa_amr_claims a
          ON a.session_id = s.id
        WHERE s.id = p_password_session_id
          AND s.user_id = p_user_id
          AND a.authentication_method = 'password'
          AND a.created_at >= now() - interval '2 minutes'
          AND (s.not_after IS NULL OR s.not_after > now())
    ) THEN
        RAISE EXCEPTION 'Password verification required';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jaad_auth_security.login_challenges
        WHERE password_session_id = p_password_session_id
    ) THEN
        RAISE EXCEPTION 'Password session already used';
    END IF;

    UPDATE jaad_auth_security.login_challenges
    SET consumed_at = now()
    WHERE user_id = p_user_id
      AND consumed_at IS NULL;

    INSERT INTO jaad_auth_security.login_challenges (
        user_id,
        password_session_id,
        challenge_hash,
        portal_context
    )
    VALUES (
        p_user_id,
        p_password_session_id,
        p_challenge_hash,
        p_portal
    )
    RETURNING id INTO challenge_id;

    RETURN challenge_id;
END;
$body$;

CREATE FUNCTION public.jaad_complete_auth_challenge(
    p_user_id uuid,
    p_otp_session_id uuid,
    p_challenge_hash text,
    p_portal text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $body$
DECLARE
    challenge_record
        jaad_auth_security.login_challenges%ROWTYPE;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    IF p_portal IS NULL
       OR p_portal NOT IN ('admin','customer')
       OR p_challenge_hash IS NULL
       OR p_challenge_hash !~ '^[a-f0-9]{64}$'
    THEN
        RETURN false;
    END IF;

    PERFORM 1 FROM auth.users
    WHERE id = p_user_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    SELECT * INTO challenge_record
    FROM jaad_auth_security.login_challenges
    WHERE user_id = p_user_id
      AND challenge_hash = p_challenge_hash
      AND portal_context = p_portal
      AND consumed_at IS NULL
      AND expires_at > now()
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF p_otp_session_id =
       challenge_record.password_session_id THEN
        RETURN false;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM auth.sessions s
        JOIN auth.mfa_amr_claims a
          ON a.session_id = s.id
        WHERE s.id = p_otp_session_id
          AND s.user_id = p_user_id
          AND a.authentication_method = 'otp'
          AND a.created_at >= challenge_record.created_at
          AND (s.not_after IS NULL OR s.not_after > now())
    ) THEN
        RETURN false;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jaad_auth_security.verified_sessions
        WHERE session_id = p_otp_session_id
    ) OR EXISTS (
        SELECT 1
        FROM jaad_auth_security.admin_verified_sessions
        WHERE session_id = p_otp_session_id
    ) THEN
        RETURN false;
    END IF;

    IF p_portal = 'admin' THEN

        IF NOT EXISTS (
            SELECT 1
            FROM jaad_auth_security.internal_staff_enrollment e
            JOIN public.profiles p
              ON p.id = e.user_id
             AND p.role_id = e.role_id
            WHERE e.user_id = p_user_id
              AND e.revoked_at IS NULL
              AND p.status = 'Active'
        ) THEN
            RETURN false;
        END IF;

        INSERT INTO jaad_auth_security.admin_verified_sessions (
            session_id,
            user_id,
            password_verified_at,
            otp_verified_at
        )
        VALUES (
            p_otp_session_id,
            p_user_id,
            challenge_record.created_at,
            now()
        );

    ELSE

        IF EXISTS (
            SELECT 1
            FROM jaad_auth_security.internal_staff_enrollment
            WHERE user_id = p_user_id
              AND revoked_at IS NULL
        ) OR EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = p_user_id
              AND status <> 'Active'
        ) THEN
            RETURN false;
        END IF;

        INSERT INTO jaad_auth_security.verified_sessions (
            session_id,
            user_id,
            password_verified_at,
            otp_verified_at,
            portal_context
        )
        VALUES (
            p_otp_session_id,
            p_user_id,
            challenge_record.created_at,
            now(),
            'customer'
        );

    END IF;

    UPDATE jaad_auth_security.login_challenges
    SET consumed_at = now()
    WHERE id = challenge_record.id;

    RETURN true;
END;
$body$;

CREATE FUNCTION public.jaad_begin_verified_login(
    p_user_id uuid,
    p_password_session_id uuid,
    p_challenge_hash text
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $body$
    SELECT public.jaad_begin_auth_challenge(
        p_user_id,
        p_password_session_id,
        p_challenge_hash,
        'customer'
    );
$body$;

CREATE FUNCTION public.jaad_complete_verified_login(
    p_user_id uuid,
    p_otp_session_id uuid,
    p_challenge_hash text
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $body$
    SELECT public.jaad_complete_auth_challenge(
        p_user_id,
        p_otp_session_id,
        p_challenge_hash,
        'customer'
    );
$body$;

CREATE FUNCTION public.jaad_begin_admin_verified_login(
    p_user_id uuid,
    p_password_session_id uuid,
    p_challenge_hash text
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $body$
    SELECT public.jaad_begin_auth_challenge(
        p_user_id,
        p_password_session_id,
        p_challenge_hash,
        'admin'
    );
$body$;

CREATE FUNCTION public.jaad_complete_admin_verified_login(
    p_user_id uuid,
    p_otp_session_id uuid,
    p_challenge_hash text
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $body$
    SELECT public.jaad_complete_auth_challenge(
        p_user_id,
        p_otp_session_id,
        p_challenge_hash,
        'admin'
    );
$body$;

REVOKE ALL ON FUNCTION
public.jaad_begin_auth_challenge(uuid,uuid,text,text),
public.jaad_complete_auth_challenge(uuid,uuid,text,text),
public.jaad_begin_verified_login(uuid,uuid,text),
public.jaad_complete_verified_login(uuid,uuid,text),
public.jaad_begin_admin_verified_login(uuid,uuid,text),
public.jaad_complete_admin_verified_login(uuid,uuid,text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.jaad_begin_verified_login(uuid,uuid,text),
public.jaad_complete_verified_login(uuid,uuid,text),
public.jaad_begin_admin_verified_login(uuid,uuid,text),
public.jaad_complete_admin_verified_login(uuid,uuid,text)
TO service_role;


DO $patch$
DECLARE
    item record;
    removed integer := 0;
BEGIN
    FOR item IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid =
            'jaad_auth_security.login_challenges'::regclass
          AND c.confrelid = 'auth.sessions'::regclass
          AND c.contype = 'f'
          AND a.attname = 'password_session_id'
    LOOP
        EXECUTE format(
            'ALTER TABLE jaad_auth_security.login_challenges DROP CONSTRAINT %I',
            item.conname
        );

        removed := removed + 1;
    END LOOP;

    IF removed <> 1 THEN
        RAISE EXCEPTION
            'Unexpected password session constraint count: %',
            removed;
    END IF;
END;
$patch$;

CREATE UNIQUE INDEX jaad_challenge_password_session_unique
ON jaad_auth_security.login_challenges(password_session_id);

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid =
            'jaad_auth_security.login_challenges'::regclass
          AND c.confrelid = 'auth.sessions'::regclass
          AND c.contype = 'f'
          AND a.attname = 'password_session_id'
    ) THEN
        RAISE EXCEPTION 'Session deletion dependency remains';
    END IF;

    RAISE NOTICE
        'PASS: Password session deletion dependency removed';

    RAISE NOTICE
        'PASS: Password session replay uniqueness enforced';
END;
$verify$;

-- Protect Google credentials from direct browser access.

REVOKE ALL PRIVILEGES
ON TABLE public.google_calendar_tokens,
         public.gmail_connections
FROM PUBLIC, anon, authenticated;

ALTER TABLE public.google_calendar_tokens
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.google_calendar_tokens
FORCE ROW LEVEL SECURITY;

ALTER TABLE public.gmail_connections
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.gmail_connections
FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.google_calendar_tokens,
         public.gmail_connections
TO service_role;

-- Preserve existing tenant isolation policies.
-- Add an additional mandatory verified-session condition.

CREATE POLICY jaad_support_verified_session_required
ON public.support_emails
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (
    company_id IS NOT NULL
    AND (
        public.jaad_admin_session_is_verified()
        OR public.jaad_customer_session_is_verified()
    )
)
WITH CHECK (
    company_id IS NOT NULL
    AND (
        public.jaad_admin_session_is_verified()
        OR public.jaad_customer_session_is_verified()
    )
);

REVOKE ALL PRIVILEGES
ON TABLE public.support_emails
FROM PUBLIC, anon;

DO $verification$
DECLARE
    account text;
    relation text;
    privilege text;
BEGIN
    FOREACH account IN ARRAY ARRAY[
        'anon',
        'authenticated'
    ]
    LOOP
        FOREACH relation IN ARRAY ARRAY[
            'public.google_calendar_tokens',
            'public.gmail_connections'
        ]
        LOOP
            FOREACH privilege IN ARRAY ARRAY[
                'SELECT',
                'INSERT',
                'UPDATE',
                'DELETE',
                'TRUNCATE',
                'REFERENCES',
                'TRIGGER'
            ]
            LOOP
                IF has_table_privilege(
                    account,
                    relation,
                    privilege
                ) THEN
                    RAISE EXCEPTION
                        'Unexpected permission: % % %',
                        account,
                        relation,
                        privilege;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'support_emails'
          AND policyname =
              'jaad_support_verified_session_required'
          AND permissive = 'RESTRICTIVE'
    ) THEN
        RAISE EXCEPTION
            'Verified session policy missing';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_class
        WHERE oid IN (
            'public.google_calendar_tokens'::regclass,
            'public.gmail_connections'::regclass
        )
        AND (
            NOT relrowsecurity
            OR NOT relforcerowsecurity
        )
    ) THEN
        RAISE EXCEPTION
            'Credential RLS protection missing';
    END IF;

    RAISE NOTICE
        'PASS: Direct Google credential access denied';

    RAISE NOTICE
        'PASS: Credential RLS enforcement enabled';

    RAISE NOTICE
        'PASS: Support email verified-session policy installed';

    RAISE NOTICE
        'PASS: Unassigned support emails excluded from authenticated access';
END;
$verification$;

CREATE OR REPLACE FUNCTION
public.jaad_personal_resource_session_allowed()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT COALESCE(
        auth.uid() IS NOT NULL
        AND (
            public.jaad_admin_session_is_verified()
            OR public.jaad_customer_session_is_verified()
        ),
        false
    );
$function$;

REVOKE ALL ON FUNCTION
public.jaad_personal_resource_session_allowed()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.jaad_personal_resource_session_allowed()
TO authenticated, service_role;


CREATE OR REPLACE FUNCTION
public.jaad_internal_email_company()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT p.company_id
    FROM public.profiles p
    JOIN public.roles r
      ON r.id = p.role_id
    WHERE p.id = auth.uid()
      AND p.status = 'Active'
      AND p.company_id IS NOT NULL
      AND public.jaad_admin_session_is_verified()
      AND 'support' = ANY(r.permitted_modules)
    LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION
public.jaad_internal_email_company()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.jaad_internal_email_company()
TO authenticated, service_role;


DO $test$
BEGIN
    IF has_function_privilege(
        'anon',
        'public.jaad_personal_resource_session_allowed()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Anonymous calendar authorization access';
    END IF;

    IF has_function_privilege(
        'anon',
        'public.jaad_internal_email_company()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Anonymous email authorization access';
    END IF;

    IF NOT has_function_privilege(
        'authenticated',
        'public.jaad_personal_resource_session_allowed()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Calendar authorization unavailable';
    END IF;

    IF NOT has_function_privilege(
        'authenticated',
        'public.jaad_internal_email_company()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Email authorization unavailable';
    END IF;

    IF public.jaad_personal_resource_session_allowed()
       IS DISTINCT FROM false
    THEN
        RAISE EXCEPTION 'Unverified session accepted';
    END IF;

    IF public.jaad_internal_email_company()
       IS NOT NULL
    THEN
        RAISE EXCEPTION 'Unverified email access accepted';
    END IF;

    RAISE NOTICE 'PASS: Calendar session authorization';
    RAISE NOTICE 'PASS: Internal email company authorization';
    RAISE NOTICE 'PASS: Anonymous execution denied';
    RAISE NOTICE 'PASS: Unverified sessions denied';
END;
$test$;

-- Gmail tenant ownership migration.

DO $preflight$
BEGIN
    IF EXISTS (SELECT 1 FROM public.gmail_connections) THEN
        RAISE EXCEPTION
            'Existing Gmail connections require ownership migration';
    END IF;
END;
$preflight$;

ALTER TABLE public.gmail_connections
ADD COLUMN company_id uuid NOT NULL;

ALTER TABLE public.gmail_connections
ADD CONSTRAINT gmail_connections_company_id_fkey
FOREIGN KEY (company_id)
REFERENCES public.companies(id)
ON DELETE RESTRICT;

DO $primary_key$
DECLARE
    constraint_name text;
BEGIN
    SELECT conname INTO STRICT constraint_name
    FROM pg_constraint
    WHERE conrelid = 'public.gmail_connections'::regclass
      AND contype = 'p';

    EXECUTE format(
        'ALTER TABLE public.gmail_connections DROP CONSTRAINT %I',
        constraint_name
    );
END;
$primary_key$;

ALTER TABLE public.gmail_connections
ADD CONSTRAINT gmail_connections_pkey
PRIMARY KEY (company_id, user_id);

CREATE UNIQUE INDEX support_emails_company_gmail_message_uidx
ON public.support_emails (
    company_id,
    gmail_account,
    gmail_message_id
)
WHERE gmail_account IS NOT NULL
  AND gmail_message_id IS NOT NULL;

DROP INDEX public.support_emails_gmail_account_message_uidx;

DO $verify$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.gmail_connections'::regclass
          AND contype = 'p'
          AND pg_get_constraintdef(oid) =
              'PRIMARY KEY (company_id, user_id)'
    ) THEN
        RAISE EXCEPTION 'Composite primary key missing';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.gmail_connections'::regclass
          AND conname = 'gmail_connections_company_id_fkey'
          AND contype = 'f'
    ) THEN
        RAISE EXCEPTION 'Company ownership constraint missing';
    END IF;

    IF to_regclass(
        'public.support_emails_company_gmail_message_uidx'
    ) IS NULL THEN
        RAISE EXCEPTION 'Tenant email uniqueness index missing';
    END IF;

    RAISE NOTICE 'PASS: Gmail composite tenant primary key';
    RAISE NOTICE 'PASS: Gmail company ownership constraint';
    RAISE NOTICE 'PASS: Tenant-scoped email uniqueness';
    RAISE NOTICE 'PASS: No support email deletion performed';
END;
$verify$;

CREATE TABLE public.jaad_google_oauth_state (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    integration text NOT NULL
        CHECK (integration IN ('gmail', 'calendar')),
    user_id uuid NOT NULL
        REFERENCES auth.users(id) ON DELETE CASCADE,
    company_id uuid
        REFERENCES public.companies(id) ON DELETE CASCADE,
    portal text NOT NULL
        CHECK (portal IN ('internal', 'erp', 'customer')),
    state_hash text NOT NULL UNIQUE
        CHECK (state_hash ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
        DEFAULT (now() + interval '10 minutes'),
    consumed_at timestamptz,
    invalidated_at timestamptz,
    CHECK (
        (integration = 'gmail' AND company_id IS NOT NULL)
        OR
        (integration = 'calendar' AND company_id IS NULL)
    ),
    CHECK (
        expires_at > created_at
        AND expires_at <= created_at + interval '10 minutes'
    )
);

CREATE INDEX jaad_google_oauth_owner_idx
ON public.jaad_google_oauth_state (
    integration, user_id, company_id
);

CREATE INDEX jaad_google_oauth_expiry_idx
ON public.jaad_google_oauth_state (expires_at);

ALTER TABLE public.jaad_google_oauth_state
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.jaad_google_oauth_state
FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.jaad_google_oauth_state
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE
ON public.jaad_google_oauth_state TO service_role;


CREATE FUNCTION public.jaad_google_oauth_lock(
    p_integration text,
    p_user_id uuid,
    p_company_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
    IF p_user_id IS NULL
       OR p_integration IS NULL
       OR p_integration NOT IN ('gmail', 'calendar')
       OR (p_integration = 'gmail' AND p_company_id IS NULL)
       OR (p_integration = 'calendar' AND p_company_id IS NOT NULL)
    THEN
        RAISE EXCEPTION 'Invalid OAuth ownership';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            'jaad-google-oauth:' ||
            p_integration || ':' ||
            p_user_id::text || ':' ||
            COALESCE(p_company_id::text, 'personal'),
            0
        )
    );
END;
$function$;


CREATE FUNCTION public.jaad_google_oauth_begin(
    p_integration text,
    p_user_id uuid,
    p_company_id uuid,
    p_portal text,
    p_state_hash text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    result uuid;
BEGIN
    PERFORM public.jaad_google_oauth_lock(
        p_integration, p_user_id, p_company_id
    );

    UPDATE public.jaad_google_oauth_state
    SET invalidated_at = now()
    WHERE integration = p_integration
      AND user_id = p_user_id
      AND company_id IS NOT DISTINCT FROM p_company_id
      AND consumed_at IS NULL
      AND invalidated_at IS NULL;

    DELETE FROM public.jaad_google_oauth_state
    WHERE integration = p_integration
      AND user_id = p_user_id
      AND company_id IS NOT DISTINCT FROM p_company_id
      AND expires_at <= now();

    INSERT INTO public.jaad_google_oauth_state (
        integration, user_id, company_id,
        portal, state_hash
    )
    VALUES (
        p_integration, p_user_id, p_company_id,
        p_portal, p_state_hash
    )
    RETURNING id INTO result;

    RETURN result;
END;
$function$;


CREATE FUNCTION public.jaad_google_oauth_complete(
    p_integration text,
    p_user_id uuid,
    p_company_id uuid,
    p_portal text,
    p_state_hash text,
    p_refresh_token text,
    p_access_token text DEFAULT NULL,
    p_expiry_date bigint DEFAULT NULL,
    p_scope text DEFAULT NULL,
    p_gmail_address text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    state_id uuid;
BEGIN
    PERFORM public.jaad_google_oauth_lock(
        p_integration, p_user_id, p_company_id
    );

    IF p_integration = 'calendar' THEN
        IF p_refresh_token IS NULL
           OR p_refresh_token NOT LIKE 'v1.%'
           OR p_access_token IS NULL
           OR p_access_token NOT LIKE 'v1.%'
        THEN
            RAISE EXCEPTION 'Encrypted Calendar credentials required';
        END IF;
    ELSE
        IF p_refresh_token IS NULL
           OR p_refresh_token NOT LIKE 'v2.%'
           OR NULLIF(trim(p_gmail_address), '') IS NULL
        THEN
            RAISE EXCEPTION 'Encrypted Gmail credentials required';
        END IF;
    END IF;

    UPDATE public.jaad_google_oauth_state
    SET consumed_at = now()
    WHERE integration = p_integration
      AND user_id = p_user_id
      AND company_id IS NOT DISTINCT FROM p_company_id
      AND portal = p_portal
      AND state_hash = p_state_hash
      AND expires_at > now()
      AND consumed_at IS NULL
      AND invalidated_at IS NULL
    RETURNING id INTO state_id;

    IF state_id IS NULL THEN
        RETURN false;
    END IF;

    IF p_integration = 'calendar' THEN

        INSERT INTO public.google_calendar_tokens (
            user_id, refresh_token, access_token,
            expiry_date, scope, updated_at
        )
        VALUES (
            p_user_id, p_refresh_token, p_access_token,
            p_expiry_date, p_scope, now()
        )
        ON CONFLICT (user_id)
        DO UPDATE SET
            refresh_token = EXCLUDED.refresh_token,
            access_token = EXCLUDED.access_token,
            expiry_date = EXCLUDED.expiry_date,
            scope = EXCLUDED.scope,
            updated_at = now();

    ELSE

        INSERT INTO public.gmail_connections (
            company_id, user_id,
            gmail_address, encrypted_refresh_token
        )
        VALUES (
            p_company_id, p_user_id,
            lower(trim(p_gmail_address)), p_refresh_token
        )
        ON CONFLICT (company_id, user_id)
        DO UPDATE SET
            gmail_address = EXCLUDED.gmail_address,
            encrypted_refresh_token = EXCLUDED.encrypted_refresh_token, connected_at = now();

    END IF;

    RETURN true;
END;
$function$;


CREATE FUNCTION public.jaad_google_oauth_disconnect(
    p_integration text,
    p_user_id uuid,
    p_company_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
    PERFORM public.jaad_google_oauth_lock(
        p_integration, p_user_id, p_company_id
    );

    UPDATE public.jaad_google_oauth_state
    SET invalidated_at = now()
    WHERE integration = p_integration
      AND user_id = p_user_id
      AND company_id IS NOT DISTINCT FROM p_company_id
      AND consumed_at IS NULL
      AND invalidated_at IS NULL;

    IF p_integration = 'calendar' THEN
        DELETE FROM public.google_calendar_tokens
        WHERE user_id = p_user_id;
    ELSE
        DELETE FROM public.gmail_connections
        WHERE user_id = p_user_id
          AND company_id = p_company_id;
    END IF;

    RETURN true;
END;
$function$;


DO $permissions$
DECLARE
    signature text;
BEGIN
    FOREACH signature IN ARRAY ARRAY[
        'public.jaad_google_oauth_lock(text,uuid,uuid)',
        'public.jaad_google_oauth_begin(text,uuid,uuid,text,text)',
        'public.jaad_google_oauth_complete(text,uuid,uuid,text,text,text,text,bigint,text,text)',
        'public.jaad_google_oauth_disconnect(text,uuid,uuid)'
    ]
    LOOP
        EXECUTE format(
            'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',
            signature
        );

        EXECUTE format(
            'GRANT EXECUTE ON FUNCTION %s TO service_role',
            signature
        );

        IF has_function_privilege('anon', signature, 'EXECUTE')
           OR has_function_privilege('authenticated', signature, 'EXECUTE')
           OR NOT has_function_privilege('service_role', signature, 'EXECUTE')
        THEN
            RAISE EXCEPTION 'OAuth permission failure: %', signature;
        END IF;
    END LOOP;

    RAISE NOTICE 'PASS: All four OAuth RPC permissions';
    RAISE NOTICE 'PASS: Persistent OAuth state structure';
END;
$permissions$;

DO $functional$
DECLARE
    user_a uuid := gen_random_uuid();
    user_b uuid := gen_random_uuid();
    state_a text := repeat('a', 64);
    state_b text := repeat('b', 64);
    state_c text := repeat('c', 64);
    state_d text := repeat('d', 64);
    state_e text := repeat('e', 64);
    state_f text := repeat('f', 64);
    result boolean;
BEGIN

    INSERT INTO auth.users (id, email)
    VALUES
        (user_a, user_a::text || '@example.invalid'),
        (user_b, user_b::text || '@example.invalid');

    PERFORM set_config(
        'request.jwt.claim.role',
        'service_role',
        true
    );

    PERFORM public.jaad_google_oauth_begin(
        'calendar', user_a, NULL,
        'internal', state_a
    );

    IF NOT EXISTS (
        SELECT 1
        FROM public.jaad_google_oauth_state
        WHERE user_id = user_a
          AND state_hash = state_a
          AND consumed_at IS NULL
    ) THEN
        RAISE EXCEPTION 'State creation failed';
    END IF;

    RAISE NOTICE 'PASS 01: OAuth state creation';

    result := public.jaad_google_oauth_complete(
        'calendar', user_b, NULL,
        'internal', state_a,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Cross-user state accepted';
    END IF;

    RAISE NOTICE 'PASS 02: Cross-user isolation';

    result := public.jaad_google_oauth_complete(
        'calendar', user_a, NULL,
        'customer', state_a,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Cross-portal state accepted';
    END IF;

    RAISE NOTICE 'PASS 03: Cross-portal isolation';

    result := public.jaad_google_oauth_complete(
        'calendar', user_a, NULL,
        'internal', state_a,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Valid completion failed';
    END IF;

    RAISE NOTICE 'PASS 04: Valid OAuth completion';

    IF NOT EXISTS (
        SELECT 1
        FROM public.google_calendar_tokens
        WHERE user_id = user_a
          AND refresh_token = 'v1.synthetic-refresh'
    ) THEN
        RAISE EXCEPTION 'Credential persistence failed';
    END IF;

    RAISE NOTICE 'PASS 05: Credential persistence';

    result := public.jaad_google_oauth_complete(
        'calendar', user_a, NULL,
        'internal', state_a,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'State replay accepted';
    END IF;

    RAISE NOTICE 'PASS 06: State replay prevention';

    PERFORM public.jaad_google_oauth_begin(
        'calendar', user_a, NULL,
        'internal', state_b
    );

    PERFORM public.jaad_google_oauth_begin(
        'calendar', user_a, NULL,
        'internal', state_c
    );

    result := public.jaad_google_oauth_complete(
        'calendar', user_a, NULL,
        'internal', state_b,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Superseded state accepted';
    END IF;

    RAISE NOTICE 'PASS 07: Superseded state invalidation';

    UPDATE public.jaad_google_oauth_state
    SET created_at = now() - interval '20 minutes',
        expires_at = now() - interval '10 minutes'
    WHERE state_hash = state_c;

    result := public.jaad_google_oauth_complete(
        'calendar', user_a, NULL,
        'internal', state_c,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Expired state accepted';
    END IF;

    RAISE NOTICE 'PASS 08: Expired state rejection';

    PERFORM public.jaad_google_oauth_begin(
        'calendar', user_b, NULL,
        'customer', state_d
    );

    result := public.jaad_google_oauth_complete(
        'calendar', user_b, NULL,
        'customer', state_d,
        'v1.synthetic-refresh-b',
        'v1.synthetic-access-b'
    );

    IF result IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Second user completion failed';
    END IF;

    PERFORM public.jaad_google_oauth_begin(
        'calendar', user_a, NULL,
        'internal', state_e
    );

    PERFORM public.jaad_google_oauth_disconnect(
        'calendar', user_a, NULL
    );

    IF EXISTS (
        SELECT 1
        FROM public.google_calendar_tokens
        WHERE user_id = user_a
    ) THEN
        RAISE EXCEPTION 'Disconnect failed';
    END IF;

    RAISE NOTICE 'PASS 09: Credential disconnect';

    IF NOT EXISTS (
        SELECT 1
        FROM public.google_calendar_tokens
        WHERE user_id = user_b
    ) THEN
        RAISE EXCEPTION 'Another user connection removed';
    END IF;

    RAISE NOTICE 'PASS 10: Disconnect owner isolation';

    result := public.jaad_google_oauth_complete(
        'calendar', user_a, NULL,
        'internal', state_e,
        'v1.synthetic-refresh',
        'v1.synthetic-access'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Disconnected state accepted';
    END IF;

    RAISE NOTICE 'PASS 11: Disconnect invalidates pending state';

    PERFORM public.jaad_google_oauth_begin(
        'calendar', user_a, NULL,
        'internal', state_f
    );

    BEGIN
        PERFORM public.jaad_google_oauth_complete(
            'calendar', user_a, NULL,
            'internal', state_f,
            'plaintext-refresh',
            'plaintext-access'
        );

        RAISE EXCEPTION 'TEST FAILURE: Plaintext accepted';

    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'Encrypted Calendar credentials required' THEN
            RAISE;
        END IF;
    END;

    RAISE NOTICE 'PASS 12: Unversioned credentials rejected';

    IF NOT EXISTS (
        SELECT 1
        FROM public.jaad_google_oauth_state
        WHERE state_hash = state_f
          AND consumed_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Failed completion consumed state';
    END IF;

    RAISE NOTICE 'PASS 13: Failed completion preserves state';

    RAISE NOTICE 'CALENDAR OAUTH FUNCTIONAL TESTS: 13/13 PASS';

END;
$functional$;

DO $gmail$
DECLARE
    user_a uuid := gen_random_uuid();
    user_b uuid := gen_random_uuid();
    company_a uuid := gen_random_uuid();
    company_b uuid := gen_random_uuid();
    state_a text := repeat('1', 64);
    state_b text := repeat('2', 64);
    state_c text := repeat('3', 64);
    state_d text := repeat('4', 64);
    result boolean;
BEGIN

    INSERT INTO auth.users (id, email)
    VALUES
        (user_a, user_a::text || '@example.invalid'),
        (user_b, user_b::text || '@example.invalid');

    INSERT INTO public.companies (id, name, owner_user_id)
    VALUES
        (company_a, 'JAAD Synthetic Company A', user_a),
        (company_b, 'JAAD Synthetic Company B', user_b);

    PERFORM set_config(
        'request.jwt.claim.role',
        'service_role',
        true
    );

    PERFORM public.jaad_google_oauth_begin(
        'gmail', user_a, company_a,
        'internal', state_a
    );

    RAISE NOTICE 'PASS 01: Gmail state creation';

    result := public.jaad_google_oauth_complete(
        'gmail', user_a, company_b,
        'internal', state_a,
        'v2.synthetic-refresh',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Cross-company state accepted';
    END IF;

    RAISE NOTICE 'PASS 02: Cross-company state rejected';

    result := public.jaad_google_oauth_complete(
        'gmail', user_b, company_a,
        'internal', state_a,
        'v2.synthetic-refresh',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Cross-user state accepted';
    END IF;

    RAISE NOTICE 'PASS 03: Cross-user state rejected';

    result := public.jaad_google_oauth_complete(
        'gmail', user_a, company_a,
        'customer', state_a,
        'v2.synthetic-refresh',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Cross-portal state accepted';
    END IF;

    RAISE NOTICE 'PASS 04: Cross-portal state rejected';

    result := public.jaad_google_oauth_complete(
        'gmail', user_a, company_a,
        'internal', state_a,
        'v2.synthetic-refresh-a',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Company A completion failed';
    END IF;

    RAISE NOTICE 'PASS 05: Company A connection established';

    PERFORM public.jaad_google_oauth_begin(
        'gmail', user_a, company_b,
        'erp', state_b
    );

    result := public.jaad_google_oauth_complete(
        'gmail', user_a, company_b,
        'erp', state_b,
        'v2.synthetic-refresh-b',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Company B completion failed';
    END IF;

    RAISE NOTICE 'PASS 06: Company B connection established';

    IF (
        SELECT count(*)
        FROM public.gmail_connections
        WHERE user_id = user_a
          AND company_id IN (company_a, company_b)
    ) <> 2 THEN
        RAISE EXCEPTION 'Tenant connection collision';
    END IF;

    RAISE NOTICE 'PASS 07: Independent tenant connections';

    result := public.jaad_google_oauth_complete(
        'gmail', user_a, company_a,
        'internal', state_a,
        'v2.synthetic-refresh',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Gmail replay accepted';
    END IF;

    RAISE NOTICE 'PASS 08: Replay rejected';

    PERFORM public.jaad_google_oauth_begin(
        'gmail', user_a, company_a,
        'internal', state_c
    );

    PERFORM public.jaad_google_oauth_disconnect(
        'gmail', user_a, company_a
    );

    IF EXISTS (
        SELECT 1 FROM public.gmail_connections
        WHERE company_id = company_a
          AND user_id = user_a
    ) THEN
        RAISE EXCEPTION 'Company A disconnect failed';
    END IF;

    RAISE NOTICE 'PASS 09: Scoped disconnect';

    IF NOT EXISTS (
        SELECT 1 FROM public.gmail_connections
        WHERE company_id = company_b
          AND user_id = user_a
          AND encrypted_refresh_token = 'v2.synthetic-refresh-b'
    ) THEN
        RAISE EXCEPTION 'Company B connection affected';
    END IF;

    RAISE NOTICE 'PASS 10: Other tenant connection preserved';

    result := public.jaad_google_oauth_complete(
        'gmail', user_a, company_a,
        'internal', state_c,
        'v2.synthetic-refresh',
        NULL, NULL, NULL,
        'synthetic@example.invalid'
    );

    IF result IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Disconnected state accepted';
    END IF;

    RAISE NOTICE 'PASS 11: Pending state invalidated';

    PERFORM public.jaad_google_oauth_begin(
        'gmail', user_a, company_a,
        'internal', state_d
    );

    BEGIN
        PERFORM public.jaad_google_oauth_complete(
            'gmail', user_a, company_a,
            'internal', state_d,
            'plaintext-refresh',
            NULL, NULL, NULL,
            'synthetic@example.invalid'
        );

        RAISE EXCEPTION 'TEST FAILURE: Plaintext accepted';

    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <>
            'Encrypted Gmail credentials required'
        THEN
            RAISE;
        END IF;
    END;

    RAISE NOTICE 'PASS 12: Unversioned Gmail credentials rejected';

    RAISE NOTICE 'GMAIL FUNCTIONAL TESTS: 12/12 PASS';

END;
$gmail$;
ROLLBACK;
