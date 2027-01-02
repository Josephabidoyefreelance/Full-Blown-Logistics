import 'server-only';

import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { createServiceRoleClient } from '@/lib/admin-security';
import { emailOtpGuard } from './email-otp-guard';
import { reserveLoginIp, reserveLoginAccount, clearLoginAccount } from './login-lockout';
import { createClient } from '@supabase/supabase-js';
import {
  beginVerifiedChallenge,
  completeVerifiedChallenge,
  type AuthPortal,
} from '@/lib/security/verified-auth';

function authClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error('Authentication unavailable');
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function sessionId(token: string): string {
  const parts = token.split('.');

  if (parts.length !== 3) {
    throw new Error('Invalid session');
  }

  const claims = JSON.parse(
    Buffer.from(parts[1], 'base64url').toString('utf8')
  );

  const id = claims.session_id;

  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    throw new Error('Invalid session');
  }

  return id;
}

function response(body: object, status = 200, retryAfter?: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
  });
}

async function verifyCaptcha(
  token: string,
  hostname: string,
  portal: AuthPortal,
  phase: 'login' | 'verify' = 'login'
): Promise<boolean> {
  const secret = (process.env.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET || "").trim();

  if (!secret || !token || token.length > 2048) {
    return false;
  }

  const result = await fetch(
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    {
      method: 'POST',
      body: new URLSearchParams({
        secret,
        response: token,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    }
  );

  if (!result.ok) return false;

  const data = await result.json();

  return data.success === true &&
    data.hostname === hostname &&
    data.action === `${portal}_${phase}`;
}

export async function verifiedLogin(
  request: NextRequest,
  portal: AuthPortal
) {
  let phase = 'request-validation';
  const diagnosticId = crypto.randomUUID();
  const cookieName = `jaad_${portal}_login_challenge`;
  const cookiePath = `/api/${portal}/verified-login`;

  const cookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: 'strict' as const,
    path: cookiePath,
    maxAge: 600,
  };

  try {
    const configuredOrigin = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;

    if (!configuredOrigin) {
      return response({ error: 'Authentication unavailable' }, 503);
    }

    const configured = new URL(configuredOrigin);
    const allowedOrigins = new Set([configured.origin]);

    if (
      configured.protocol === 'https:' &&
      ['jaadlogistics.com', 'www.jaadlogistics.com'].includes(configured.hostname)
    ) {
      allowedOrigins.add('https://jaadlogistics.com');
      allowedOrigins.add('https://www.jaadlogistics.com');
    }

    const expectedOrigin = request.headers.get('origin') || '';

    if (!allowedOrigins.has(expectedOrigin)) {
      return response({ error: 'Request rejected' }, 403);
    }

    if (
      !request.headers.get('content-type')
        ?.startsWith('application/json')
    ) {
      return response({ error: 'Invalid request' }, 415);
    }

    const reader = request.body?.getReader();

    if (!reader) {
      return response({ error: 'Invalid request' }, 400);
    }

    const chunks: Uint8Array[] = [];
    let length = 0;

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      length += value.byteLength;

      if (length > 16384) {
        await reader.cancel();
        return response({ error: 'Request too large' }, 413);
      }

      chunks.push(value);
    }

    const body = JSON.parse(
      Buffer.concat(chunks).toString('utf8')
    );

    const email =
      typeof body.email === 'string'
        ? body.email.trim().toLowerCase()
        : '';

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return response({ error: 'Invalid credentials' }, 400);
    }

    if (body.action !== 'begin' && body.action !== 'complete') {
      return response({ error: 'Invalid action' }, 400);
    }
    // Count all well-formed login/OTP requests before the CAPTCHA/provider.
    // No raw IP, email or password is included in the guard RPC.
    phase = 'login-ip-rate';
    const ipWait = await reserveLoginIp(request.headers);
    if (ipWait > 0) {
      return response({ error: 'Too many sign-in attempts. Please wait and try again.' }, 429, ipWait);
    }

    phase = 'supabase-client';
    const client = authClient();

    if (body.action === 'begin') {
      const password = body.password;
      const captchaToken = body.captchaToken;

      if (
        typeof password !== 'string' ||
        !password ||
        password.length > 1024 ||
        typeof captchaToken !== 'string'
      ) {
        return response({ error: 'Invalid credentials' }, 400);
      }

      phase = 'cloudflare-verification';
      const captchaPassed = await verifyCaptcha(
        captchaToken,
        new URL(expectedOrigin).hostname,
        portal
      );

      if (!captchaPassed) {
        return response({ error: 'Security verification failed' }, 403);
      }

      // Only CAPTCHA-approved requests may consume the account budget.
      // Admin and customer portals share the same normalized account key.
      phase = 'login-account-rate';
      const reservation = await reserveLoginAccount(email);
      if (reservation.retryAfter > 0) {
        return response({ error: 'Too many sign-in attempts. Please wait and try again.' }, 429, reservation.retryAfter);
      }

      phase = 'password-authentication';
      const { data, error } =
        await client.auth.signInWithPassword({
          email,
          password,
        });

      if (error || !data.user || !data.session) {
        console.error('[JAAD_AUTH_PASSWORD]', {
          portal,
          code: error?.code ?? 'missing_session',
          status: error?.status ?? null
        });
        return response({ error: 'Authentication failed' }, 401);
      }

      const challenge = randomBytes(32).toString('hex');

      try {
        phase = 'login-account-success';
        await clearLoginAccount(reservation);
        phase = 'challenge-authorization';
        const quota = await emailOtpGuard('send', portal, email, challenge, data.user.id);
        if (quota === 'WAIT') return response({ error: 'Please wait 30 minutes between email code requests.' }, 429);
        if (quota !== 'SEND') return response({ error: 'Authentication unavailable' }, 503);
        await beginVerifiedChallenge(
          portal,
          data.user.id,
          sessionId(data.session.access_token),
          challenge
        );
      } finally {
        const { error: cleanupError } =
          await client.auth.signOut({ scope: 'local' });

        if (cleanupError) {
          phase = 'temporary-session-cleanup';
          throw new Error('Temporary session cleanup failed');
        }
      }

      phase = 'verification-code-delivery';
      const otpClient = authClient();
      const { error: otpError } =
        await otpClient.auth.signInWithOtp({
          email,
          options: {
            shouldCreateUser: false,
          },
        });

      if (otpError) {
        console.error('[JAAD_AUTH_DELIVERY]', {
          diagnosticId,
          portal,
          code: otpError.code ?? 'unknown',
          status: otpError.status ?? null,
        });
        return response({ error: 'Unable to send verification code' }, 400);
      }

      const result = response({
        success: true,
        requiresOtp: true,
        requiresPasswordChange: portal === 'admin' && data.user.app_metadata?.jaad_must_change_password_v1 === true,
      });

      result.cookies.set(
        cookieName,
        challenge,
        cookieOptions
      );

      return result;
    }

    if (body.action === 'complete') {
      if (
        body.confirmed !== 'true' ||
        typeof body.captchaToken !== 'string'
      ) {
        return response({
          error: 'Complete the security confirmation.'
        }, 403);
      }

      phase = 'cloudflare-verification';
      const captchaPassed = await verifyCaptcha(
        body.captchaToken,
        new URL(expectedOrigin).hostname,
        portal,
        'verify'
      );

      if (!captchaPassed) {
        return response({
          error: 'Security verification failed. Please try again.'
        }, 403);
      }
      const token = body.token;
      const challenge = request.cookies.get(cookieName)?.value;

      if (
        !challenge ||
        !/^[a-f0-9]{64}$/.test(challenge) ||
        typeof token !== 'string' ||
        !/^[0-9]{6}$/.test(token)
      ) {
        return response({ error: 'Invalid verification request' }, 400);
      }

      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (newPassword && (newPassword.length < 12 || newPassword.length > 128)) {
        return response({error:'Choose a new password with 12–128 characters.'},400);
      }
      const attempt = await emailOtpGuard('attempt', portal, email, challenge);
      if (attempt === 'WAIT') return response({ error: 'Too many attempts. Wait 30 minutes before requesting another code.' }, 429);
      if (attempt === 'EXPIRED') return response({ error: 'This code expired after 10 minutes. Request another code after the cooldown.' }, 401);
      if (attempt !== 'FIRST' && attempt !== 'LAST') return response({ error: 'Invalid verification request' }, 403);

      const { data, error } =
        await client.auth.verifyOtp({
          email,
          token,
          type: 'email',
        });

      if (error || !data.user || !data.session) {
        console.error('[JAAD_AUTH_OTP]', {
          portal,
          code: error?.code ?? 'missing_session',
          status: error?.status ?? null
        });
        return attempt === 'LAST'
          ? response({ error: 'Verification failed. Wait 30 minutes before requesting another code.' }, 429)
          : response({ error: 'Verification failed. You have one attempt remaining.' }, 401);
      }

      // Do not issue a verified administrative session to new internal staff
      // until their temporary password has been replaced. The trusted Auth
      // app_metadata flag is not user-editable.
      if (portal === 'admin' && data.user.app_metadata?.jaad_must_change_password_v1 === true) {
        phase = 'first-password-change';
        if (!newPassword) {
          await client.auth.signOut({scope:'local'});
          return response({error:'A new password is required for your first login. Restart sign-in after the cooldown.'},403);
        }
        const updated = await client.auth.updateUser({ password:newPassword });
        if (updated.error || !updated.data.user) {
          await client.auth.signOut({scope:'local'});
          return response({error:'Password change failed. Choose a different strong password and restart sign-in after the cooldown.'},400);
        }
        const clear = await createServiceRoleClient().auth.admin.updateUserById(data.user.id,{
          app_metadata:{jaad_must_change_password_v1:false}
        });
        if (clear.error) {
          await client.auth.signOut({scope:'local'});
          return response({error:'Your password was changed, but account setup could not finish. Contact support.'},503);
        }
      }

      phase = 'challenge-completion';
      let accepted = false;
      try {
        const consumed = await emailOtpGuard('success', portal, email, challenge, data.user.id);
        if (consumed === 'COMPLETE') {
          accepted = await completeVerifiedChallenge(
            portal, data.user.id, sessionId(data.session.access_token), challenge
          );
        }
      } catch {
        await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
        throw new Error('Authentication completion failed');
      }

      if (!accepted) {
        await client.auth.signOut({ scope: 'local' });

        return response({ error: 'Authentication rejected' }, 403);
      }

      const result = response({
        success: true,
        session: {
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        },
      });

      result.cookies.set(cookieName, '', {
        ...cookieOptions,
        maxAge: 0,
      });

      return result;
    }

    return response({ error: 'Invalid action' }, 400);

  } catch (error) {
    console.error('[JAAD_AUTH_FAILURE]', {
      diagnosticId,
      portal,
      phase,
      errorType: error instanceof Error ? error.name : 'UnknownError',
    });

    if (phase.startsWith('login-')) {
      return response({ error: 'Sign-in security is temporarily unavailable. Please try again shortly.' }, 503, 5);
    }
    return response({
      error: `Authentication could not be completed. Reference: ${diagnosticId}`,
    }, 400);
  }
}