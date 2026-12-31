import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCustomerBillingWorkspace } from '@/lib/customer-billing-workspace';
import { requireCustomerModule } from '@/lib/customer-tenant';
import SubscriptionDashboard from './subscription-dashboard';
import TenantOperationsDashboard from './tenant-operations-dashboard';

export const dynamic = 'force-dynamic';

export default async function CustomerDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; upgrade?: string; access?: string; subscription?: string; setup?: string }>;
}) {
  const params = await searchParams;
  const notice = params.upgrade === 'required' ? 'This module is not included in your current package. Review Packages.'
    : params.access === 'denied' ? 'This module is unavailable for your current role or access could not be verified. Contact your workspace owner or JAAD Support.'
    : params.subscription === 'required' ? 'An active subscription or trial is required for this module.'
    : params.setup === 'tenant-security' ? 'Workspace access is temporarily restricted.' : null;
  const information = notice && <p role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/customer/login');

  const billing = await getCustomerBillingWorkspace();

  if (!billing) redirect('/customer/dashboard/select-workspace');

  if (process.env.CUSTOMER_ERP_TENANT_MODE !== 'enabled') {
    return <>{information}<SubscriptionDashboard /></>;
  }

  const access = await requireCustomerModule('dashboard');

  if (
    !access.ok ||
    access.context.companyId !== billing.company.id ||
    access.context.userId !== user.id
  ) {
    return <>{information}<SubscriptionDashboard /></>;
  }

  return <>{information}<TenantOperationsDashboard searchParams={searchParams} /></>;
}