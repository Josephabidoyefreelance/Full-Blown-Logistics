import { getCustomerAdministration } from '@/lib/customer-administration';
import CustomerRolesTab from '../customer-roles-tab';

export const dynamic = 'force-dynamic';

export default async function CustomerRoleAccessPage() {
  const workspace = await getCustomerAdministration();
  if (!workspace) return <section className="rounded-xl border p-5"><h1 className="text-xl font-semibold">Roles & Access</h1><p role="alert" className="mt-3 text-sm">This page requires a verified company owner with an active subscription. Select your own workspace and sign in again if needed. If access still fails, contact JAAD Support.</p></section>;
  return <section className="space-y-4">
    <h1 className="text-xl font-semibold">Roles &amp; Access</h1>
    <CustomerRolesTab key={workspace.customerId} customerId={workspace.customerId}/>
  </section>;
}
