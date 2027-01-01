import PublicIntakeShell from '@/components/jaad-public-intake-shell';
export const metadata={title:'Request a logistics quote | JAAD Logistics',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{source?:string|string[]}>}){
 const params=await searchParams;
 return <PublicIntakeShell kind="lead" source={params.source}/>;
}
