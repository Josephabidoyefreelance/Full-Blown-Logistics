import { redirectIfNotCustomerModule } from '@/lib/customer-tenant';
import DashboardAnnouncements from '../tenant-dashboard-announcements';
export const dynamic = 'force-dynamic';
export default async function CustomerAnnouncementsPage() {
  const tenant = await redirectIfNotCustomerModule('dashboard');
  return <DashboardAnnouncements customerId={tenant.customerId} canManage={tenant.isCustomerOwner && tenant.isBillingOwner} standalone/>;
}
