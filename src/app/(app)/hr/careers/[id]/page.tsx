import {redirect} from 'next/navigation';

export default async function CareerPage({
    params
}:{
    params:Promise<{id:string}>
}){
    const {id}=await params;
    redirect(`/careers/${encodeURIComponent(id)}`);
}