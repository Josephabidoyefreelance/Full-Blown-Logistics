import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function CareersPage({
    searchParams
}:{
    searchParams:Promise<{page?:string}>
}){
    const params=await searchParams;
    const requested=Number(params.page||1);
    const page=Number.isSafeInteger(requested)
        ? Math.max(1,Math.min(requested,100000))
        : 1;

    const size=20;
    const offset=(page-1)*size;
    const db=await createClient();

    const {data,error,count}=await db
        .from('career_postings')
        .select(
            'id,title,location,employment_type,description',
            {count:'exact'}
        )
        .order('created_at',{ascending:false})
        .order('id',{ascending:false})
        .range(offset,offset+size-1);

    const jobs=data||[];
    const pages=Math.max(1,Math.ceil((count||0)/size));

    return (
        <main className="min-h-screen bg-neutral-100 text-neutral-900">
            <header className="border-b-4 border-red-600 bg-black text-white">
                <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
                    <Link href="/">
                        <img src="/logo.png"
                            alt="JAAD Logistics"
                            className="h-14 w-auto object-contain"/>
                    </Link>
                    <Link href="/" className="text-sm font-semibold">
                        Back to homepage
                    </Link>
                </div>
            </header>

            <section className="bg-black px-5 py-14 text-white">
                <div className="mx-auto max-w-6xl">
                    <p className="font-semibold uppercase tracking-widest text-red-400">
                        JAAD Logistics Careers
                    </p>
                    <h1 className="mt-3 text-4xl font-bold">
                        Build your career with JAAD
                    </h1>
                    <p className="mt-4 max-w-2xl text-neutral-300">
                        Explore our current opportunities.
                        A CV and cover letter in PDF format are required
                        for every application.
                    </p>
                </div>
            </section>

            <section className="mx-auto max-w-6xl px-5 py-10">
                <h2 className="text-2xl font-bold">
                    Current vacancies
                </h2>

                {!error&&(
                    <p className="mt-2 text-sm text-neutral-600">
                        {count||0} available positions
                    </p>
                )}

                {error?(
                    <div role="alert" className="mt-6 rounded-xl border bg-white p-6">
                        Vacancies are temporarily unavailable.
                        Please try again shortly.
                    </div>
                ):jobs.length===0?(
                    <div className="mt-6 rounded-xl border bg-white p-10 text-center">
                        No vacancies on this page.
                        Please check back for new opportunities.
                        {page>1&&(
                            <Link href="/careers" className="mt-4 block text-red-700">
                                Return to vacancies
                            </Link>
                        )}
                    </div>
                ):(
                    <div className="mt-6 grid gap-5 md:grid-cols-2">
                        {jobs.map(job=>(
                            <article key={job.id}
                                className="rounded-xl border bg-white p-6 shadow-sm">
                                <h3 className="text-xl font-bold">
                                    {job.title}
                                </h3>
                                <p className="mt-2 text-sm text-neutral-600">
                                    {job.location} | {job.employment_type}
                                </p>
                                <p className="mt-4 line-clamp-4 whitespace-pre-line text-sm leading-6">
                                    {job.description}
                                </p>
                                <p className="mt-4 text-xs text-neutral-600">
                                    CV and cover letter required. PDF only.
                                </p>
                                <Link href={`/careers/${job.id}`}
                                    className="mt-5 inline-block rounded-lg bg-red-700 px-5 py-3 font-semibold text-white">
                                    View role and apply
                                </Link>
                            </article>
                        ))}
                    </div>
                )}

                {!error&&pages>1&&(
                    <nav className="mt-8 flex justify-center gap-5">
                        {page>1&&(
                            <Link href={`/careers?page=${page-1}`}>
                                Previous
                            </Link>
                        )}
                        <span>Page {page} of {pages}</span>
                        {page<pages&&(
                            <Link href={`/careers?page=${page+1}`}>
                                Next
                            </Link>
                        )}
                    </nav>
                )}
            </section>

            <footer className="bg-black px-5 py-8 text-center text-white">
                JAAD Logistics | Careers
            </footer>
        </main>
    );
}