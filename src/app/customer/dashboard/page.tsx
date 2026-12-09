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
  searchParams: Promise<{ view?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/customer/login');

  const billing = await getCustomerBillingWorkspace();

  if (!billing) redirect('/customer/dashboard/select-workspace');

  if (process.env.CUSTOMER_ERP_TENANT_MODE !== 'enabled') {
    return <SubscriptionDashboard />;
  }

  const access = await requireCustomerModule('dashboard');

  if (
    !access.ok ||
    access.context.companyId !== billing.company.id ||
    access.context.userId !== user.id
  ) {
    return <SubscriptionDashboard />;
  }

  return <TenantOperationsDashboard searchParams={searchParams} />;
}