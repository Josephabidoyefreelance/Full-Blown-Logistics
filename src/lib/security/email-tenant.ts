import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { requireCustomerModule } from '@/lib/customer-tenant';

export type EmailTenantContext = {
  userId: string;
  companyId: string;
};

export async function resolveEmailTenant(
  scope: 'internal' | 'customer', customerModule: 'support' | 'calling' = 'support'
): Promise<EmailTenantContext | null> {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user || user.is_anonymous) return null;

  const { data: verified, error: verifyError } = await supabase.rpc(scope === 'customer' ? 'jaad_customer_session_is_verified' : 'jaad_admin_session_is_verified');
  if (verifyError || verified !== true) return null;

  if (scope === 'customer') {
    const access = await requireCustomerModule(customerModule);

    if (
      !access.ok ||
      access.context.userId !== user.id ||
      !access.context.companyId
    ) {
      return null;
    }

    return {
      userId: user.id,
      companyId: access.context.companyId,
    };
  }

  const { data: companyId, error } =
    await supabase.rpc('jaad_internal_email_company');

  if (error || typeof companyId !== 'string') {
    return null;
  }

  return {
    userId: user.id,
    companyId,
  };
}