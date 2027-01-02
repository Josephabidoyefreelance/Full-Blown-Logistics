import { workspaceScope } from '@/lib/jaad-workspace-scope';
import { requireAdminContext } from '@/lib/admin-security';
import { JAAD_PLANS, JAAD_PUBLIC_PLAN_CODES, type CustomerModule } from '@/lib/billing/plans';
import { NextResponse } from 'next/server';
import PDFDocument from 'pdfkit';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { internalDocumentHeaderHtml, internalDocumentPageCss } from '@/lib/jaad-internal-print-style';
import * as XLSX from 'xlsx';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Config = { table: string; columns: string[]; label: string; module: CustomerModule | 'admin' };

const REPORTS: Record<string, Config> = {
  'operational': { module: 'shipments', table: 'bookings', columns: ['tracking_no', 'customer_name', 'origin', 'destination', 'type', 'status', 'pickup_date', 'declared_value'], label: 'Shipment Operations Report' },
  'financial': { module: 'finance', table: 'invoices', columns: ['invoice_no', 'customer_name', 'amount', 'tax_amount', 'total_amount', 'currency', 'status', 'invoice_date'], label: 'Invoices Report' },
  'expenses': { module: 'finance', table: 'expenses', columns: ['category', 'vendor', 'vendor_address', 'amount', 'currency', 'expense_date', 'status'], label: 'Expenses Report' },
  'payroll': { module: 'finance', table: 'employees', columns: ['name', 'role_title', 'gross_pay', 'deductions', 'currency'], label: 'Payroll Report' },
  'purchase-orders': { module: 'finance', table: 'purchase_orders', columns: ['po_no', 'supplier', 'category', 'description', 'total', 'currency', 'order_date', 'expected_date', 'status'], label: 'Purchase Orders Report' },
  'quotations': { module: 'finance', table: 'quotations', columns: ['ref', 'customer_name', 'route', 'mode', 'amount', 'currency', 'quote_date', 'valid_until', 'status'], label: 'Quotations Report' },
  'hr': { module: 'hr', table: 'employees', columns: ['name', 'department', 'role_title', 'status'], label: 'Human Resources Report' },
  'leave': { module: 'hr', table: 'leave_requests', columns: ['employee_name', 'leave_type', 'from_date', 'to_date', 'status', 'requested_on'], label: 'Staff Leave Report' },
  'fleet': { module: 'fleet', table: 'fleet_vehicles', columns: ['plate', 'type', 'status', 'next_service_date'], label: 'Fleet Management Report' },
  'maintenance': { module: 'fleet', table: 'fleet_maintenance', columns: ['vehicle_id', 'description', 'cost', 'currency', 'service_date', 'status'], label: 'Fleet Maintenance Report' },
  'insurance': { module: 'fleet', table: 'fleet_insurance', columns: ['vehicle_id', 'insurer', 'policy_number', 'coverage_type', 'premium', 'currency', 'start_date', 'insured_date', 'expiry_date'], label: 'Fleet Insurance Report' },
  'sales': { module: 'crm', table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'Sales Report' },
  'crm': { module: 'crm', table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'CRM & Leads Report' },
  'customers': { module: 'customers', table: 'customers', columns: ['name', 'type', 'contact', 'status', 'credit_limit', 'balance', 'currency'], label: 'Customer Management Report' },
  'drivers': { module: 'drivers', table: 'drivers', columns: ['name', 'license_no', 'license_expiry', 'status', 'trips_completed', 'phone'], label: 'Driver Management Report' },
  'warehouse': { module: 'warehouse', table: 'inventory_items', columns: ['sku', 'name', 'qty', 'reorder_level', 'location', 'storage_type'], label: 'Warehouse & Inventory Report' },
  'manifests': { module: 'shipments', table: 'manifests', columns: ['manifest_no', 'driver_name', 'vehicle_number', 'route', 'manifest_date'], label: 'Shipment Manifests Report' },
  'deliveries': { module: 'shipments', table: 'proof_of_delivery', columns: ['booking_id', 'received_by', 'delivered_at', 'status'], label: 'Proof of Delivery Report' },
  'returns': { module: 'shipments', table: 'returns', columns: ['booking_id', 'reason', 'status', 'created_at'], label: 'Shipment Returns Report' },
  'clock': { module: 'clock-tracker', table: 'clock_entries', columns: ['user_name', 'clock_in', 'clock_out', 'paused_at', 'paused_seconds', 'idle_seconds', 'notes'], label: 'Clock Tracker Report' },
  'packages': { module: 'reports', table: 'company_subscriptions', columns: ['plan_code', 'status', 'current_period_end'], label: 'Subscription Package Report' },
  'careers': { module: 'hr', table: 'career_postings', columns: ['title', 'location', 'employment_type', 'description'], label: 'Careers Report' },
  'recruitment': { module: 'hr', table: 'applicants', columns: ['name', 'role_applied_for', 'stage', 'created_at'], label: 'Recruitment Report' },
  'subscriptions': { module: 'admin', table: 'company_subscriptions', columns: ['company_id', 'plan_code', 'status', 'amount_kobo', 'current_period_start', 'current_period_end', 'last_payment_reference'], label: 'Customer Subscriptions Report' },
  'subscription-payments': { module: 'admin', table: 'billing_payment_attempts', columns: ['company_id', 'plan_code', 'amount_kobo', 'currency', 'reference', 'status', 'payment_provider', 'flutterwave_transaction_id', 'paid_at'], label: 'Confirmed Subscription Payments Report' },
};

function titleCase(key: string) {
  return key.split('_').map(x => x.charAt(0).toUpperCase() + x.slice(1)).join(' ');
}
function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
function csvCell(value: unknown) {
  const raw = String(value ?? '');
    const s = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows: Record<string, unknown>[], columns: string[]) {
  return [columns.map(titleCase).map(csvCell).join(','), ...rows.map(r => columns.map(c => csvCell(r[c])).join(','))].join('\r\n');
}
function toXlsx(rows: Record<string, unknown>[], columns: string[], title: string): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([columns.map(titleCase), ...rows.map(r => columns.map(c => r[c] ?? ''))]);
  sheet['!cols'] = columns.map(c => ({ wch: Math.min(32, Math.max(14, titleCase(c).length + 4)) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, title.slice(0, 31));
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
async function toPdf(rows: Record<string, unknown>[], columns: string[], title: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const layout = columns.length > 5 ? 'landscape' : 'portrait';
    const doc = new PDFDocument({ size: 'A4', layout, margin: 32 });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const widths = () => columns.map(() => width() / Math.max(columns.length, 1));
    const drawHeader = (y: number) => {
      let x = doc.page.margins.left;
      const ws = widths();
      doc.rect(x, y, width(), 22).fill('#dc2626');
      columns.forEach((c, i) => {
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#fff').text(titleCase(c), x + 4, y + 6, { width: ws[i] - 8, height: 12, ellipsis: true, lineBreak: false });
        x += ws[i];
      });
      return y + 22;
    };
    const officialLogo = readFileSync(path.join(process.cwd(), 'public', 'logo.png'));
    const drawBrand = () => {
      doc.rect(0, 0, doc.page.width, 70).fill('#000000');
      doc.rect(0, 70, doc.page.width, 3).fill('#e30613');
      doc.image(officialLogo, 32, 12, {fit:[96,46],valign:'center'});
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#ffffff').text(title.toUpperCase(), 145, 21, {width:doc.page.width-177,align:'right',lineBreak:false,ellipsis:true});
      doc.font('Helvetica').fontSize(8).fillColor('#dddddd').text('www.jaadlogistics.com',145,43,{width:doc.page.width-177,align:'right',lineBreak:false});
      doc.x = doc.page.margins.left;
      doc.y = 88;
    };
    drawBrand();
    doc.font('Helvetica').fontSize(8).fillColor('#666').text(`Generated ${new Date().toLocaleString()} | ${rows.length} record(s)`);
    doc.moveDown(0.8);
    let y = drawHeader(doc.y);
    rows.forEach((row, index) => {
      if (y + 20 > doc.page.height - doc.page.margins.bottom) {
        doc.addPage({ size: 'A4', layout, margin: 32 });
        drawBrand();
        y = drawHeader(doc.y);
      }
      if (index % 2 === 0) doc.rect(doc.page.margins.left, y, width(), 20).fill('#f5f5f5');
      let x = doc.page.margins.left;
      const ws = widths();
      columns.forEach((c, i) => {
        doc.font('Helvetica').fontSize(8).fillColor('#222').text(String(row[c] ?? ''), x + 4, y + 6, { width: ws[i] - 8, height: 12, ellipsis: true, lineBreak: false });
        x += ws[i];
      });
      y += 20;
    });
    if (!rows.length) doc.font('Helvetica').fontSize(10).fillColor('#555').text('No records found.', doc.page.margins.left, y + 8);
    doc.end();
  });
}
function toPrintHtml(rows: Record<string, unknown>[], config: Config) {
  const headers = config.columns.map(c => `<th>${escapeHtml(titleCase(c))}</th>`).join('');
  const body = rows.map(row => `<tr>${config.columns.map(c => `<td>${escapeHtml(row[c])}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(config.label)}</title><style>
  body{font:12px Arial,sans-serif;color:#171717;padding:24px}h1{font-size:20px;color:#dc2626;margin-bottom:5px}
  .meta{font-size:11px;color:#666;margin:0 0 16px}table{width:100%;border-collapse:collapse;table-layout:fixed}
  th{background:#dc2626;color:#fff;text-align:left}th,td{border:1px solid #ddd;padding:7px;overflow-wrap:anywhere;text-align:left}
  tr:nth-child(even){background:#f5f5f5}@media print{body{padding:0}h1{color:#111}}
  ${internalDocumentPageCss(config.columns.length > 5 ? "landscape" : "portrait")}</style></head><body class="jaad-official-print">${internalDocumentHeaderHtml(config.label)}<main class="jaad-print-content"><p class="meta">Generated ${escapeHtml(new Date().toLocaleString())} · ${rows.length} record(s)</p>
  <table><thead><tr>${headers}</tr></thead><tbody>${body || `<tr><td colspan="${config.columns.length}">No records found.</td></tr>`}</tbody></table>
  </main></body></html>`;
}

async function reportSummary(scope:NonNullable<Awaited<ReturnType<typeof workspaceScope>>>) {
  const counts:Record<string,number>={},errors:string[]=[];
  // Run bounded batches so a report summary does not exhaust the DB connection pool.
  const entries=Object.entries(REPORTS);
  for(let i=0;i<entries.length;i+=4)await Promise.all(entries.slice(i,i+4).map(async ([key,config])=>{
    try {
      if(key==='packages'){
        const a=await scope.db.rpc('auth_has_module',{module_key:'packages'});
        if(!a.error&&a.data===true)counts[key]=JAAD_PUBLIC_PLAN_CODES.length;
        return;
      }
      if(config.module==='admin'){
        const a=await requireAdminContext(['Super Admin']);
        if(!a.ok)return;
        let q=a.context.admin.from(config.table).select(key==='subscriptions'?'company_id,companies!inner(company_kind)':'id',{count:'exact',head:true});
        if(key==='subscriptions')q=q.eq('companies.company_kind','customer');
        else q=q.eq('status','paid');
        const r=await q;if(r.error||r.count===null)errors.push(key);else counts[key]=r.count;return;
      }
      const a=await workspaceScope('internal',config.module as CustomerModule);
      if(!a||a.companyId!==scope.companyId)return;
      let q=a.db.from(config.table).select('id',{count:'exact',head:true}).eq('company_id',scope.companyId);
      if(key==='payroll')q=q.not('gross_pay','is',null);
      if(key==='clock'){
        const m=await a.db.rpc('jaad_stage10_clock_company_report',{p_company:scope.companyId});
        if(m.error){errors.push(key);return;}
        if(m.data!==true)q=q.eq('user_id',scope.userId);
      }
      const r=await q;if(r.error||r.count===null)errors.push(key);else counts[key]=r.count;
    }catch{errors.push(key);}
  }));
  return NextResponse.json({counts,errors},{headers:{'Cache-Control':'private, no-store'}});
}
export async function GET(request: Request, { params }: { params: Promise<{ category: string }> }) {
  const scope=await workspaceScope('internal','reports');
  if(!scope)return NextResponse.json({error:'Report access denied.'},{status:403});
  const companyId=scope.companyId;
  const { category: raw } = await params;
  const category = decodeURIComponent(String(raw ?? '')).trim().toLowerCase();
  if(category==='summary')return reportSummary(scope);
  const config = Object.hasOwn(REPORTS, category) ? {...REPORTS[category]} : undefined;
  if (!config) return NextResponse.json({ error: `Unknown report category "${category}".`, supportedCategories: Object.keys(REPORTS) }, { status: 404 });

  const format = new URL(request.url).searchParams.get('format')?.toLowerCase() || 'csv';
  try {
    let rows: Record<string,unknown>[]=[];
    if(category==='packages'){
      const permitted=await scope.db.rpc('auth_has_module',{module_key:'packages'});
      if(permitted.error || permitted.data!==true)return NextResponse.json({error:'Package access denied.'},{status:403});
      config.columns=['plan_code','name','price_naira','summary'];
      rows=JAAD_PUBLIC_PLAN_CODES.map(code=>({plan_code:code,name:JAAD_PLANS[code].name,price_naira:JAAD_PLANS[code].priceNaira,summary:JAAD_PLANS[code].summary}));
    } else {
      let db = scope.db;
      const billing=config.module==='admin';
      if(billing){
        const owner=await requireAdminContext(['Super Admin']);
        if(!owner.ok)return NextResponse.json({error:'Super Admin required.'},{status:403});
        db=owner.context.admin;
      } else {
        const access=await workspaceScope('internal',config.module as CustomerModule);
        if(!access || access.companyId!==companyId)return NextResponse.json({error:'Module access denied.'},{status:403});
        db=access.db;
      }
      let personalClock=false;
      if(category==='clock'){
        const manager=await db.rpc('jaad_stage10_clock_company_report',{p_company:companyId});
        if(manager.error)return NextResponse.json({error:'Clock report authorization failed.'},{status:403});
        personalClock=manager.data!==true;
      }
      let expected:number|null=null;
      for(let offset=0;offset<10000;offset+=500){
        let q=db.from(config.table).select(config.columns.join(',')+(category==='subscriptions'?',companies!inner(company_kind)':''),{count:offset===0?'exact':undefined});
        if(category==='subscriptions')q=q.eq('companies.company_kind','customer');
        if(category==='subscription-payments')q=q.eq('status','paid');
        else if(!billing)q=q.eq('company_id',companyId);
        if(personalClock)q=q.eq('user_id',scope.userId);
        if(category==='payroll')q=q.not('gross_pay','is',null);
        const {data,error,count}=await q.order(category==='subscriptions'?'company_id':'id').range(offset,offset+499);
        if(error)return NextResponse.json({error:'Report query failed.'},{status:500});
        if(offset===0){expected=count;if(expected===null||expected>10000)return NextResponse.json({error:'Report exceeds the 10,000-record export limit.'},{status:422});}
        rows.push(...(data??[]) as unknown as Record<string,unknown>[]);
        if(rows.length>=expected! || (data??[]).length<500)break;
      }
      if(rows.length!==expected)return NextResponse.json({error:'Records changed during export; retry.'},{status:409});
    }

    if (format === 'print') {
      return new NextResponse(toPrintHtml(rows, config), {
        headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (format === 'pdf') {
      const buffer = await toPdf(rows, config.columns, config.label);
      return new NextResponse(new Uint8Array(buffer), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${category}-report.pdf"` } });
    }
    if (format === 'xlsx') {
      const buffer = toXlsx(rows, config.columns, config.label);
      return new NextResponse(new Uint8Array(buffer), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${category}-report.xlsx"` } });
    }
    if (format !== 'csv') return NextResponse.json({ error: 'Unsupported report format.' }, { status: 400 });
    return new NextResponse(toCsv(rows, config.columns), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${category}-report.csv"` } });
  } catch (error) {
    return NextResponse.json({ error: 'Report generation failed or exceeds export limit.' }, { status: 500 });
  }
}
