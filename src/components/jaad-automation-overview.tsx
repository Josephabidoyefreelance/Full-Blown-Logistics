import 'server-only';
import {workflowAccess,type Portal} from '@/lib/security/workspace-campaign-access';
import AutomationManager from './jaad-automation-manager';
export default async function AutomationOverview({portal}:{portal:Portal;base:string}){
 if(!await workflowAccess(portal))return <p role="alert">Automation access requires a verified workspace and module permission.</p>;
 return <AutomationManager portal={portal}/>;
}
