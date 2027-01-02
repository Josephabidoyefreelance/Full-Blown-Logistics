import { createServiceRoleClient } from '@/lib/admin-security';
import { PublicHeader, PublicFooter } from '@/components/homepage/PublicSiteChrome';
import { notFound } from 'next/navigation';
import RatingForm from './rating-form';

export const dynamic = 'force-dynamic';

export default async function EmployeeRecognitionPage({
  params
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params;

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    notFound();
  }

  const db = createServiceRoleClient();

  const { data: publication, error: publicationError } = await db
    .from('employees')
    .select('id,company_id')
    .eq('id', id)
    .eq('recognition_public_enabled', true)
    .ilike('status', 'active')
    .maybeSingle();

  if (publicationError || !publication) notFound();

  const { data: employee } = await db
    .from('employee_recognition_public')
    .select('id,name,department,role_title')
    .eq('id', id)
    .maybeSingle();

  if (!employee || !publication.company_id) notFound();
  const [company, mapped] = await Promise.all([
    db.from('companies').select('company_kind,name').eq('id',publication.company_id).maybeSingle(),
    db.from('jaad_customer_workspaces').select('company_id').eq('company_id',publication.company_id).limit(1),
  ]);
  if (company.error || mapped.error || !company.data) notFound();
  const internal = company.data.company_kind !== 'customer' && !mapped.data?.length;

  return (
    <div className="jaad-home">
      <PublicHeader />
      <main className="bg-neutral-100 px-4 py-12 text-neutral-900">
        <section className="mx-auto max-w-2xl overflow-hidden rounded-2xl bg-white shadow">
          <header className="border-b-[3px] border-red-600 bg-black p-6 text-center text-white">
            {internal ? <img src="/logo.png" alt="JAAD Logistics" className="mx-auto mb-4 h-16 w-28 object-contain" /> : <p className="mb-4 text-lg font-semibold">{company.data.name}</p>}
            <p className="text-sm uppercase tracking-widest">
              Employee of the Year
            </p>

            <p className="mt-2">{employee.role_title}</p>
            <p>{employee.department}</p>
          </header>
          <div className="p-6">
            <h2 className="mb-4 text-xl font-bold">Rate {employee.name}</h2>
            <p className="mb-5 text-sm text-neutral-600">
              Rate each category from 1 to 5 stars.
            </p>
            <RatingForm id={id} />
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}