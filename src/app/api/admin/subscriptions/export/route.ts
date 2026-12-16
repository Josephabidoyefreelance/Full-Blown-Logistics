import { requireAdminContext } from '@/lib/admin-security';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function cell(value: unknown) {
  let text = String(value ?? '');

  // Prevent spreadsheet formula injection.
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) {
    text = "'" + text;
  }

  return '"' + text.replace(/"/g, '""') + '"';
}

export async function GET() {
  const auth = await requireAdminContext(['Super Admin']);

  if (!auth.ok) {
    return new Response('Access denied', { status: 403 });
  }

  const { admin } = auth.context;
  const encoder = new TextEncoder();
  const size = 500;
  const now = Date.now();
  let cursor: string | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(
        '\uFEFF' +
        [
          'Company ID',
          'Company',
          'Package',
          'Status',
          'Subscription amount NGN',
          'Payment reference',
          'Subscription start',
          'Subscription expiry',
          'Registration date'
        ].map(cell).join(',') + '\r\n'
      ));
    },

    async pull(controller) {
      try {
        let request = admin
          .from('company_subscriptions')
          .select('company_id,plan_code,status,admin_suspended,amount_kobo,last_payment_reference,current_period_start,current_period_end,companies!inner(name,company_kind,created_at)')
          .eq('companies.company_kind', 'customer')
          .order('company_id')
          .limit(size);

        if (cursor) {
          request = request.gt('company_id', cursor);
        }

        const { data, error } = await request;

        if (error) {
          throw new Error('Subscription export failed.');
        }

        const rows = data || [];

        for (const row of rows) {
          const company = Array.isArray(row.companies)
            ? row.companies[0]
            : row.companies;

          const expired =
            new Date(row.current_period_end).getTime() <= now;

          const status =
            row.admin_suspended === true ? 'deactivated' :
            expired && ['active', 'trialing'].includes(row.status)
              ? 'expired'
              : row.status;

          controller.enqueue(encoder.encode([
            row.company_id,
            company?.name,
            row.plan_code,
            status,
            Number(row.amount_kobo) / 100,
            row.last_payment_reference,
            row.current_period_start,
            row.current_period_end,
            company?.created_at,
          ].map(cell).join(',') + '\r\n'));
        }

        if (rows.length < size) {
          controller.close();
        } else {
          cursor = rows[rows.length - 1].company_id;
        }
      } catch {
        controller.error(new Error('Unable to complete export.'));
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition':
        'attachment; filename="JAAD-Customer-Subscriptions.csv"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}