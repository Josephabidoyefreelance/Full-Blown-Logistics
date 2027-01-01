import PublicIntakeShell from '@/components/jaad-public-intake-shell';
export const metadata={title:'Book a shipment | JAAD Logistics',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';
export default async function Page({searchParams}:{searchParams:Promise<{source?:string|string[]}>}){
 const params=await searchParams;
 return <PublicIntakeShell kind="booking" source={params.source}/>;
}
