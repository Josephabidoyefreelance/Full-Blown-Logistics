import { PublicFooter } from '@/components/homepage/PublicSiteChrome';
import PublicIntakeForm from '@/components/jaad-public-intake-form';
import { intakeChannel,type IntakeKind } from '@/lib/jaad-public-intake-types';
export default function PublicIntakeShell({kind,source}:{kind:IntakeKind;source:unknown}){
 return <div className="flex min-h-screen flex-col bg-neutral-100 dark:bg-neutral-950"><div className="flex-1"><PublicIntakeForm kind={kind} source={intakeChannel(source)}/></div><div className="jaad-home jaad-survey-footer"><style>{'@media(max-width:900px){.jaad-survey-footer .jaad-footer-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}}@media(max-width:650px){.jaad-survey-footer .jaad-footer-grid{grid-template-columns:minmax(0,1fr)}}'}</style><PublicFooter/></div></div>
}
