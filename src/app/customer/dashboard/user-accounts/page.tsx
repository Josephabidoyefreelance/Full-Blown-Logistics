import { redirect } from 'next/navigation';
import { getCustomerAdministration } from '@/lib/customer-administration';
import { StaffAdministration } from '../administrator-tab';

export const dynamic = 'force-dynamic';

export default async function CustomerUserAccountsPage() {
  const workspace = await getCustomerAdministration();
  if (!workspace) redirect('/customer/dashboard?access=denied');
  return <StaffAdministration key={workspace.customerId} customerId={workspace.customerId}/>;
}
