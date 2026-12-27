import { redirectIfNotCustomerModule } from '@/lib/customer-tenant';
import ReportsList from './reports-list';
export const dynamic = 'force-dynamic';
export default async function ReportsPage() {
  const tenant = await redirectIfNotCustomerModule('reports');
  return <ReportsList canViewStaffAccess={tenant.isCustomerOwner && tenant.isBillingOwner}/>;
}
