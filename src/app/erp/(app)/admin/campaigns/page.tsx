import {redirect} from 'next/navigation';
import {platformSecurityAccess} from '@/lib/security/platform-security-access';
export default async function MarketingPage(){
 if(!await platformSecurityAccess())redirect('/erp/dashboard?access=denied');
 redirect('/erp/support?view=email&folder=campaign');
}
