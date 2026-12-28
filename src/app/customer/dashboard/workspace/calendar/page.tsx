import { redirectIfNotCustomerModule } from '@/lib/customer-tenant';
import Calendar from '@/components/jaad-customer-calendar';
export default async function CustomerCalendarPage() {
  const tenant = await redirectIfNotCustomerModule('calendar');
  return <Calendar key={tenant.companyId + ':' + tenant.userId} scopeKey={'customer:'+tenant.companyId+':'+tenant.userId} />;
}
