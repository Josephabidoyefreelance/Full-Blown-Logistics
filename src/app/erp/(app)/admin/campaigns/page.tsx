import {redirect} from 'next/navigation';
import {platformSecurityAccess} from '@/lib/security/platform-security-access';
import JaadMarketingPanel from '@/components/jaad-marketing-panel';
export const dynamic='force-dynamic';
export default async function MarketingPage(){
 if(!await platformSecurityAccess())redirect('/erp/dashboard?access=denied');
 return <div className="space-y-3"><a href="/erp/admin" className="text-sm text-red-600 hover:underline">Back to Administration</a><JaadMarketingPanel/></div>;
}
