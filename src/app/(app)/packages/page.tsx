import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { JAAD_PLANS, JAAD_PUBLIC_PLAN_CODES, naira } from '@/lib/billing/plans';

export const dynamic = 'force-dynamic';

export default async function InternalPackagesPage() {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/admin/login');

  const { data: verified, error } =
    await supabase.rpc('jaad_admin_session_is_verified');

  if (error || verified !== true) {
    redirect('/admin/login');
  }

  return (
    <section className="min-w-0 space-y-5">
      <header>
        <h1 className="text-xl font-semibold">
          Customer subscription packages
        </h1>
        <p className="mt-2 text-sm text-neutral-500">
          Internal JAAD administration does not require
          a customer subscription.
        </p>
      </header>

      <div className="grid gap-4 md:grid-cols-3">
        {JAAD_PUBLIC_PLAN_CODES.map(code => {
          const plan = JAAD_PLANS[code];

          return (
            <article
              key={code}
              className={'rounded-xl border bg-white p-6 dark:bg-neutral-900 ' + plan.accent}
            >
              <h2 className="text-lg font-semibold">
                {plan.name}
              </h2>

              <p className="my-3 text-3xl font-bold">
                {naira(plan.priceNaira)}
                <span className="text-xs font-normal">
                  {' / month'}
                </span>
              </p>

              <p className="mb-5 text-sm text-neutral-500">
                {plan.summary}
              </p>

              <ul className="space-y-3 text-sm">
                {plan.features.map(feature => (
                  <li key={feature}>
                    <span className="mr-2 text-green-600">
                      &#10003;
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
    </section>
  );
}