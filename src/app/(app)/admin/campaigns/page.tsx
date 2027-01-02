import {redirect} from 'next/navigation';
import {platformSecurityAccess} from '@/lib/security/platform-security-access';
export default async function MarketingPage(){
 if(!await platformSecurityAccess())redirect('/dashboard?access=denied');
 redirect('/support?view=email&folder=campaign');
}
