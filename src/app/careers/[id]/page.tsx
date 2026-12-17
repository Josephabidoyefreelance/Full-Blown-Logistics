import { createClient } from '@/lib/supabase/server';
import ApplyForm from './apply-form';

export default async function CareerApplyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: posting } = await supabase
    .from('career_postings')
    .select('id, title, location, employment_type, description')
    .eq('id', id)
    .single();

  if (!posting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-100 px-4">
        <div className="text-center text-neutral-500">This role is no longer available.</div>
      </div>
    );
  }

  return (
    <div className="bg-neutral-50 px-4 py-12">
      <div className="mx-auto max-w-3xl overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">


        <div className="p-6 sm:p-10"><a href="/careers" className="mb-6 inline-block text-sm font-semibold text-red-700">Back to vacancies</a>
          <h1 className="mb-1 text-xl font-bold uppercase text-neutral-900">{posting.title}</h1>
          <div className="mb-5 text-sm text-neutral-500">
            {posting.location} &middot; {posting.employment_type}
          </div>

          <div className="mb-8 whitespace-pre-line text-sm leading-relaxed text-neutral-700">
            {posting.description}
          </div>

          <h2 className="mb-3 text-sm font-semibold text-neutral-900">Apply for this role</h2>
          <ApplyForm jobTitle={posting.title} postingId={posting.id} />
        </div>
      </div>
    </div>
  );
}
