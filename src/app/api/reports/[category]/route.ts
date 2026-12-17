import { mayUseSharedApiModule } from '@/lib/security/shared-api-access';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import * as XLSX from 'xlsx';

export const dynamic = 'force-dynamic';

const TABLES: Record<string, { table: string; columns: string[]; label: string }> = {
  operational: { table: 'bookings', columns: ['tracking_no', 'customer_name', 'origin', 'destination', 'type', 'status', 'pickup_date', 'declared_value'], label: 'Operational Report' },
  financial: { table: 'invoices', columns: ['invoice_no', 'customer_name', 'amount', 'status', 'invoice_date'], label: 'Financial Report' },
  hr: { table: 'employees', columns: ['name', 'department', 'role_title', 'status'], label: 'HR Report' },
  fleet: { table: 'fleet_vehicles', columns: ['plate', 'type', 'status', 'next_service_date'], label: 'Fleet Report' },
  sales: { table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'Sales Report' },
};

function columnLabel(key: string) {
  return key.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function toCsv(rows: Record<string, unknown>[], columns: string[]) {
  const esc = (v: unknown) => {
    const raw = String(v ?? '');
    const s = typeof v === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.join(',')];
  rows.forEach((r) => lines.push(columns.map((c) => esc(r[c])).join(',')));
  return lines.join('\n');
}

function toXlsxBuffer(rows: Record<string, unknown>[], columns: string[], sheetTitle: string): Buffer {
  const headerRow = columns.map(columnLabel);
  const dataRows = rows.map((r) => columns.map((c) => r[c] ?? ''));
  const worksheet = XLSX.utils.aoa_to_sheet([headerRow, ...dataRows]);
  worksheet['!cols'] = columns.map(() => ({ wch: 20 }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetTitle.slice(0, 31));
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
}

function toPrintableHtml(rows: Record<string, unknown>[], columns: string[], title: string): string {
  const headers = columns.map((c) => `<th>${columnLabel(c)}</th>`).join('');
  const bodyRows = rows.map((r) =>
    `<tr>${columns.map((c) => `<td>${escapeHtml(r[c])}</td>`).join('')}</tr>`
  ).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${title}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11px; margin: 20px; }
  h1 { font-size: 16px; margin-bottom: 4px; color: #111; }
  p { color: #666; font-size: 10px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #dc2626; color: white; padding: 6px 8px; text-align: left; font-size: 10px; }
  td { padding: 5px 8px; border-bottom: 1px solid #eee; font-size: 10px; }
  tr:nth-child(even) td { background: #f9f9f9; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
<h1>${title}</h1>
<p>Generated ${new Date().toLocaleString()} &mdash; ${rows.length} record(s)</p>
<table>
  <thead><tr>${headers}</tr></thead>
  <tbody>${bodyRows}</tbody>
</table>
<script>window.onload = function(){ window.print(); }</script>
</body>
</html>`;
}

export async function GET(request: Request, { params }: { params: Promise<{ category: string }> }) {
  if (!(await mayUseSharedApiModule('reports'))) return NextResponse.json({ error: 'Report access denied.' }, { status: 403 });
  const { category } = await params;
  const config = Object.hasOwn(TABLES, category) ? TABLES[category] : undefined;
  if (!config) {
    return NextResponse.json({ error: 'Unknown report category' }, { status: 404 });
  }

  const format = new URL(request.url).searchParams.get('format') ?? 'csv';
  if (!['csv', 'xlsx', 'pdf'].includes(format)) {
    return NextResponse.json({ error: 'Unsupported report format.' }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }

  // Resolve company membership on the server. Never accept a company ID from the URL.
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('company_id, status')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError || !profile?.company_id ||
      String(profile.status ?? 'Active').toLowerCase() !== 'active') {
    return NextResponse.json({ error: 'Active company membership required.' }, { status: 403 });
  }

  // Double-check the company exists and is accessible to this authenticated user.
  const { data: company, error: companyError } = await supabase
    .from('companies')
    .select('id')
    .eq('id', profile.company_id)
    .maybeSingle();
  if (companyError || !company) {
    return NextResponse.json({ error: 'Company access denied.' }, { status: 403 });
  }

  // Fail closed if a report table has not yet been migrated to company_id.
  // The user-scoped Supabase client also enforces the table's RLS policies.
  const { data, error } = await supabase
    .from(config.table)
    .select(config.columns.join(','))
    .eq('company_id', company.id);

  if (error) {
    return NextResponse.json({ error: 'Report query failed.' }, { status: 403 });
  }

  const rows = (data ?? []) as unknown as Record<string, unknown>[];

  if (format === 'pdf') {
    const html = toPrintableHtml(rows, config.columns, config.label);
    return new NextResponse(html, {
      headers: { 'Cache-Control': 'private, no-store',
        'Content-Type': 'text/html',
      },
    });
  }

  if (format === 'xlsx') {
    const xlsxBuffer = toXlsxBuffer(rows, config.columns, config.label);
    return new NextResponse(new Uint8Array(xlsxBuffer), {
      headers: { 'Cache-Control': 'private, no-store',
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${category}-report.xlsx"`,
      },
    });
  }

  const csv = toCsv(rows, config.columns);
  return new NextResponse(csv, {
    headers: { 'Cache-Control': 'private, no-store',
      'Content-Type': 'text/csv',
      'Content-Disposition': `attachment; filename="${category}-report.csv"`,
    },
  });
}
