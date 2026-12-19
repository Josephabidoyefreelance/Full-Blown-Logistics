import { timingSafeEqual } from 'node:crypto';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';

export function createBillingAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase billing credentials missing.');
  return createSupabaseClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export function verifyFlutterwaveWebhookHash(received: string | null): boolean {
  const expected = process.env.FLW_SECRET_HASH;
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

type PaymentResult =
  | { ok: true; alreadyPaid: boolean; companyId: string; planCode: string }
  | { ok: false; pending?: boolean; message: string };

type VerifiedTransaction = {
  id: number | string; tx_ref: string; amount: number; currency: string;
  status: string; payment_type?: string; created_at?: string;
};

export async function verifyAndActivateBankTransfer(
  reference: string, expectedCompanyId?: string, transactionId?: string | number,
): Promise<PaymentResult> {
  if (!/^JAAD-[a-f0-9]{32}$/i.test(reference)) return { ok: false, message: 'Invalid JAAD payment reference.' };
  let admin: ReturnType<typeof createBillingAdminClient>;
  try { admin = createBillingAdminClient(); }
  catch { return { ok: false, pending: true, message: 'Billing database is unavailable.' }; }
  const { data: attempt, error } = await admin.from('billing_payment_attempts')
    .select('id, company_id, plan_code, amount_kobo, currency, reference, status, payment_provider, flutterwave_transaction_id')
    .eq('reference', reference).maybeSingle();
  if (error) return { ok: false, pending: true, message: 'Billing lookup temporarily unavailable.' };
  if (!attempt) return { ok: false, message: 'Payment reference was not found.' };
  if (attempt.payment_provider !== 'flutterwave') return { ok: false, message: 'Payment provider mismatch.' };
  if (expectedCompanyId && expectedCompanyId !== attempt.company_id) return { ok: false, message: 'Company mismatch.' };
  if (transactionId != null && !/^[1-9]\d*$/.test(String(transactionId)))
    return { ok: false, message: 'Invalid transaction identity.' };

  if (attempt.status === 'paid') {
    if (transactionId != null &&
        String(attempt.flutterwave_transaction_id) !== String(transactionId))
      return { ok: false, message: 'Payment transaction mismatch.' };

    return { ok: true, alreadyPaid: true, companyId: attempt.company_id, planCode: attempt.plan_code };
  }
  if (attempt.status !== 'pending') return { ok: false, message: 'Payment is not pending.' };
  const secret = process.env.FLW_SECRET_KEY;
  if (!secret) return { ok: false, pending: true, message: 'Flutterwave is not configured.' };
  try {
    const endpoint = transactionId != null && /^\d+$/.test(String(transactionId))
      ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(transactionId))}/verify`
      : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`;
    const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const payload = await response.json().catch(() => null) as { status?: string; data?: VerifiedTransaction } | null;
    if (!response.ok || payload?.status !== 'success' || !payload.data)
      return { ok: false, pending: true, message: 'Flutterwave verification is not available yet.' };
    const tx = payload.data;

    if (!/^[1-9]\d*$/.test(String(tx.id)) ||
        (transactionId != null && String(tx.id) !== String(transactionId)))
      return { ok: false, message: 'Verified transaction identity mismatch.' };

    const paidAt = Date.parse(tx.created_at ?? '');

    if (!Number.isFinite(paidAt) ||
        paidAt <= 0 ||
        paidAt > Date.now() + 300000)
      return { ok: false, pending: true, message: 'Payment timestamp requires verification.' };
    if (tx.status !== 'successful') return { ok: false, pending: true, message: 'Payment is not confirmed.' };
    if (tx.tx_ref !== attempt.reference || tx.currency !== 'NGN' || attempt.currency !== 'NGN' ||
        (!Number.isSafeInteger(Number(attempt.amount_kobo)) || Number(attempt.amount_kobo) <= 0 || !Number.isFinite(Number(tx.amount)) || Number(tx.amount) !== Number(attempt.amount_kobo) / 100))
      return { ok: false, message: 'Payment reference, currency or amount mismatch.' };
    if (tx.payment_type !== 'bank_transfer') return { ok: false, message: 'Only verified bank transfers are accepted.' };
    const { error: activationError } = await admin.rpc('jaad_activate_subscription_from_payment', {
      p_reference: reference,
      p_paystack_transaction_id: String(tx.id), // Legacy SQL parameter name; value is Flutterwave transaction ID.
      p_paid_at: new Date(paidAt).toISOString(),
    });
    if (activationError) return { ok: false, pending: true, message: 'Payment confirmed, subscription activation pending.' };
    const { data: confirmed, error: confirmationError } = await admin
      .from('billing_payment_attempts')
      .select('company_id, plan_code, status, payment_provider, flutterwave_transaction_id')
      .eq('id', attempt.id)
      .eq('company_id', attempt.company_id)
      .maybeSingle();

    if (
      confirmationError ||
      !confirmed ||
      confirmed.status !== 'paid' ||
      confirmed.payment_provider !== 'flutterwave' ||
      confirmed.plan_code !== attempt.plan_code ||
      String(confirmed.flutterwave_transaction_id) !== String(tx.id)
    ) {
      return {
        ok: false,
        pending: true,
        message: 'Payment verification completed. Database confirmation pending.',
      };
    }

    return {
      ok: true,
      alreadyPaid: false,
      companyId: confirmed.company_id,
      planCode: confirmed.plan_code,
    };
  } catch {
    return { ok: false, pending: true, message: 'Unable to verify payment with Flutterwave.' };
  }
}
