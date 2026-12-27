import { redirect } from 'next/navigation';
import { getCustomerAdministration } from '@/lib/customer-administration';
import CustomerRolesTab from '../customer-roles-tab';

export const dynamic = 'force-dynamic';

export default async function CustomerRoleAccessPage() {
  const workspace = await getCustomerAdministration();
  if (!workspace) redirect('/customer/dashboard?access=denied');
  return <section className="space-y-4">
    <h1 className="text-xl font-semibold">Roles &amp; Access</h1>
    <CustomerRolesTab key={workspace.customerId} customerId={workspace.customerId}/>
  </section>;
}
