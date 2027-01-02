import SubscriptionControls from './subscription-controls';


import SubscriptionModal from './subscription-modal';
import { requireAdminContext } from '@/lib/admin-security';

import { redirect } from 'next/navigation';

const money = (value: number) =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  }).format(value / 100);

const date = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleString('en-GB', {
        timeZone: 'Africa/Lagos',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Not recorded';

function normalizeSubscriptionFilter(value: unknown) {
  const filter = String(value ?? 'all');
  return ['active', 'trialing', 'suspended', 'expired'].includes(filter)
    ? filter
    : 'all';
}

async function searchSubscriptions(form: FormData) {
  'use server';

  const auth = await requireAdminContext(['Super Admin']);
  if (!auth.ok) throw new Error('Access denied.');

  const q = String(form.get('q') || '').trim().slice(0, 100);
  const page = Math.max(1, Number(form.get('page')) || 1);

  const params = new URLSearchParams({
    view: 'subscriptions',
    subscriptionSearch: q,
    subscriptionFilter: normalizeSubscriptionFilter(form.get('filter')),
    subscriptionPage: String(page),
  });

  redirect('/finance?' + params.toString());
}

export default async function SubscriptionReview({
  query = '',
  page = 1,
  filter = 'all',
}: {
  query?: string;
  page?: number;
  filter?: string;
}) {
  const result = await requireAdminContext(['Super Admin']);

  if (!result.ok) {
    return <p className="p-4 text-red-700">Access denied.</p>;
  }

  const { admin } = result.context;
  const size = 100; // Fixed server-side page size; never use a client-supplied page size.
  const selectedFilter = normalizeSubscriptionFilter(filter);
  const now = Date.now();
  const cutoff = new Date(now).toISOString();
  const current = Math.min(
    100000,
    Math.max(1, Math.floor(Number(page) || 1))
  );

  let request = admin
    .from('company_subscriptions')
    .select(
      'company_id,plan_code,status,admin_suspended,amount_kobo,current_period_start,current_period_end,last_payment_reference,companies!inner(id,name,owner_user_id,company_kind,created_at)',
      { count: 'exact' }
    )
    .eq('companies.company_kind', 'customer');

  if (query.trim()) {
    request = request.ilike(
      'companies.name',
      '%' + query.trim().slice(0, 100) + '%'
    );
  }

  if (selectedFilter === 'suspended') {
    request = request.eq('admin_suspended', true);
  } else if (selectedFilter === 'active' || selectedFilter === 'trialing') {
    request = request
      .eq('admin_suspended', false)
      .eq('status', selectedFilter)
      .gt('current_period_end', cutoff);
  } else if (selectedFilter === 'expired') {
    request = request
      .eq('admin_suspended', false)
      .or(`status.eq.expired,and(status.in.(active,trialing),current_period_end.lte.${cutoff})`);
  }

  const { data, error, count } = await request
    .order('current_period_end', { ascending: false })
    .order('company_id')
    .range((current - 1) * size, current * size - 1);

  if (error) {
    return <p className="p-4 text-red-700">
      Subscription records unavailable.
    </p>;
  }

  const subscriptions = data || [];

    const ownerIds = [...new Set(
      subscriptions.map(s => {
        const company = Array.isArray(s.companies)
          ? s.companies[0] : s.companies;
        return String(company?.owner_user_id || '');
      }).filter(Boolean)
    )];

    const owners = ownerIds.length
      ? await admin.from('profiles')
          .select('id,email')
          .in('id', ownerIds)
      : { data: [], error: null };

    const ownerEmails = new Map(
      (owners.data || []).map(p => [
        String(p.id),
        String(p.email || '')
      ])
    );
  const ids = subscriptions.map(s => s.company_id);

  const payments = ids.length
    ? await admin
        .from('billing_payment_attempts')
        .select('company_id,reference,amount_kobo,paid_at,payment_provider')
        .in('company_id', ids)
        .eq('status', 'paid')
        .order('paid_at', { ascending: false })
        .limit(250)
    : { data: [], error: null };

  const box =
    'rounded-xl border border-neutral-200 bg-white p-4 dark:bg-neutral-900 dark:border-neutral-800';

  const input =
    'rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm';

  const button =
    'rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700';

  return (
    <section className="w-full min-w-0 space-y-4">
      <div className={box}>
        <h2 className="text-lg font-semibold">
          Customer subscriptions
        </h2>

        <p className="mt-1 text-sm text-neutral-500">
          Customer packages, subscription validity and confirmed payments.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ['Matching companies', count ?? 0],
            ['Active on this page', subscriptions.filter(
              s => !s.admin_suspended && s.status === 'active' &&
              new Date(s.current_period_end).getTime() > now
            ).length],
            ['Trials on this page', subscriptions.filter(
              s => !s.admin_suspended && s.status === 'trialing' &&
              new Date(s.current_period_end).getTime() > now
            ).length],
            ['Suspended on this page', subscriptions.filter(
              s => s.admin_suspended === true
            ).length],
            ['Expired on this page', subscriptions.filter(
              s => !s.admin_suspended && (
                s.status === 'expired' ||
                (['active', 'trialing'].includes(s.status) &&
                 new Date(s.current_period_end).getTime() <= now)
              )
            ).length],
          ].map(([label, value], index) => (
            <div key={label} className={'rounded-xl border p-4 ' + [
  'border-blue-200 bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100',
  'border-green-200 bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100',
  'border-yellow-200 bg-yellow-50 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-100',
  'border-orange-200 bg-orange-50 text-orange-900 dark:bg-orange-950 dark:text-orange-100',
  'border-red-200 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100'
][index]}>
              <p className="text-xs font-medium">{label}</p>
              <p className="mt-2 text-2xl font-bold">{value}</p>
            </div>
          ))}
        </div>

        <form action={searchSubscriptions}
          className="mt-4 flex flex-wrap gap-2">
          <input
            name="q"
            defaultValue={query}
            placeholder="Search company name"
            className={input + ' min-w-0 flex-1'}
          />
          <input type="hidden" name="page" value="1" />
          <select
            key={selectedFilter}
            name="filter"
            aria-label="Filter subscriptions by status"
            defaultValue={selectedFilter}
            className={input + ' min-w-[160px] bg-white dark:bg-neutral-900'}
          >
            <option value="all">Filter: All subscriptions</option>
            <option value="active">Active</option>
            <option value="trialing">Trialing</option>
            <option value="suspended">Suspended</option>
            <option value="expired">Expired</option>
          </select>
          <button type="submit" className={button}>Search / Apply</button>
<a
  href="/api/admin/subscriptions/export"
  download
  className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
>
  Download for Excel (CSV)
</a>
        </form>
      </div>

      <div className="h-[min(620px,65dvh)] overflow-auto overscroll-contain rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
        <table className="w-full min-w-[1900px] table-fixed border-separate border-spacing-0 text-left text-xs jaad-register-table jaad-polish-name-1 jaad-polish-name-2">

<colgroup>
  <col style={{ width: '14%' }} />
  <col style={{ width: '16%' }} />
  <col style={{ width: '8%' }} />
  <col style={{ width: '8%' }} />
  <col style={{ width: '8%' }} />
  <col style={{ width: '12%' }} />
  <col style={{ width: '10%' }} />
  <col style={{ width: '10%' }} />
  <col style={{ width: '14%' }} />
</colgroup>
<thead className="sticky top-0 z-10 bg-neutral-50 shadow-sm dark:bg-neutral-800">
            <tr>
              <th className="px-5 py-3">Company</th>
   <th className="px-5 py-3">Email</th>
              <th className="px-5 py-3">Package</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3">Amount</th>
              <th className="px-5 py-3">Payment reference</th>
              <th className="px-5 py-3">Subscription start</th>
              <th className="px-5 py-3">Expires</th><th className="p-3 text-center">Subscription controls</th>
            </tr>
          </thead>

          <tbody>
            {subscriptions.map(s => {
              const company = Array.isArray(s.companies)
                ? s.companies[0]
                : s.companies;

              const expired =
                new Date(s.current_period_end).getTime() <= now;

              const status =
                s.admin_suspended ? 'suspended' :
                expired && ['active', 'trialing'].includes(s.status)
                  ? 'expired'
                  : s.status;

              const history = (payments.data || []).filter(
                p => p.company_id === s.company_id
              );

              return (
                <tr key={s.company_id}
                  className="align-middle hover:bg-neutral-50 dark:hover:bg-neutral-800/40 [&>td]:border-b [&>td]:border-neutral-200 dark:[&>td]:border-neutral-800 [&>td]:break-words">
                  <td className="px-5 py-3">
                    <SubscriptionModal name={company?.name || 'Customer company'}>

                      <div className="space-y-3">
                        <p><strong>Owner email:</strong> {owners.error ? 'Unavailable' : ownerEmails.get(String(company?.owner_user_id)) || 'Not recorded'}</p>
<p><strong>Company ID:</strong> {s.company_id}</p>
                        <p><strong>Registered:</strong> {date(company?.created_at)}</p>
                        <p><strong>Package:</strong> {s.plan_code}</p>
                        <p><strong>Status:</strong> {status}</p>
                        <p><strong>Starts:</strong> {date(s.current_period_start)}</p>
                        <p><strong>Expires:</strong> {date(s.current_period_end)}</p>

                        <p className="border-t pt-2 font-semibold">
                          Confirmed payment history (loaded records)
                        </p>

                        {payments.error ? (
                          <p>Payment history unavailable.</p>
                        ) : history.length ? (
                          history.map(p => (
                            <section key={p.reference} className="jaad-subscription-receipt rounded-xl border border-neutral-200 bg-white p-4 text-neutral-900">
                              <div className="jaad-receipt-heading">
                                <span>Subscription payment receipt</span>
                                <strong>{money(Number(p.amount_kobo))}</strong>
                                <span className="jaad-receipt-confirmed">Confirmed payment</span>
                                <small>{date(p.paid_at)}</small>
                              </div>
                              <dl className="jaad-receipt-details">
                                <dt>Customer</dt><dd>{company?.name || 'Customer company'}</dd>
                                <dt>Payment provider</dt><dd>{p.payment_provider}</dd>
                                <dt>Payment reference</dt><dd>{p.reference}</dd>
                              </dl>
                            </section>
                          ))
                        ) : (
                          <p>No confirmed payment in loaded records.</p>
                        )}
                      </div>
                    </SubscriptionModal>
                  </td>
<td className="px-5 py-3">
  <span
    className="block truncate"
    title={ownerEmails.get(String(company?.owner_user_id)) || ''}
  >
    {owners.error
      ? 'Unavailable'
      : ownerEmails.get(String(company?.owner_user_id)) || 'Not recorded'}
  </span>
</td>


                  <td className="p-3 capitalize">{s.plan_code}</td>

                  <td className="px-5 py-3">
                    <span className={
                      'rounded-full px-2 py-1 font-medium capitalize ' +
                      (status === 'active'
                        ? 'bg-green-100 text-green-800'
                        : ['expired', 'deactivated'].includes(status)
                        ? 'bg-red-100 text-red-800'
                        : 'bg-neutral-100 text-neutral-700')
                    }>
                      {status}
                    </span>
                  </td>

                  <td className="px-5 py-3">
                    {money(Number(s.amount_kobo))}
                  </td>

                  <td className="max-w-[230px] break-all p-3">
                    {s.last_payment_reference || 'No reference'}
                  </td>

                  <td className="px-5 py-3">
                    {date(s.current_period_start)}
                  </td>

                  <td className="px-5 py-3">
                    {date(s.current_period_end)}
                  </td>
<td className="p-3 text-center">
  <SubscriptionControls
    companyId={String(s.company_id)}
    companyName={company?.name || 'Customer company'}
    currentPlan={String(s.plan_code)}
    suspended={s.admin_suspended === true}
    userId={company?.owner_user_id ? String(company.owner_user_id) : undefined}
    accountLabel={ownerEmails.get(String(company?.owner_user_id)) || 'Company owner'}
  />
</td>

                </tr>
              );
            })}

            {!subscriptions.length && (
              <tr>
                <td colSpan={9} className="p-8 text-center">
                  No matching customer subscriptions.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-neutral-500">
          Showing {subscriptions.length ? (current - 1) * size + 1 : 0}-{subscriptions.length ? (current - 1) * size + subscriptions.length : 0} of {count || 0} companies | 100 per page | Page {current} of {Math.max(1, Math.ceil((count || 0) / size))}
        </p>

        <form action={searchSubscriptions} className="flex gap-2">
          <input type="hidden" name="q" value={query} />
          <input type="hidden" name="filter" value={selectedFilter} />

          <button
            name="page"
            value={current - 1}
            disabled={current <= 1}
            className={input + ' disabled:opacity-40'}
          >
            Previous
          </button>

          <button
            name="page"
            value={current + 1}
            disabled={current * size >= (count || 0)}
            className={input + ' disabled:opacity-40'}
          >
            Next
          </button>
        </form>
      </div>
    </section>
  );
}
