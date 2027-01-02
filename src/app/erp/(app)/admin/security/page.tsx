import { redirect } from 'next/navigation';
import { platformSecurityAccess } from '@/lib/security/platform-security-access';
import JaadPlatformSecurityPanel from '@/components/jaad-platform-security-panel';

export const dynamic='force-dynamic';
export default async function SecurityManagementPage() {
  if(!await platformSecurityAccess())redirect('/erp/dashboard?access=denied');
  return <div className="space-y-3"><a href="/erp/admin" className="text-sm text-red-600 hover:underline">Back to Administration</a><JaadPlatformSecurityPanel/></div>;
}
