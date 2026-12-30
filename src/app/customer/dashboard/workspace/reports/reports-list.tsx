'use client';

import { useMemo, useState } from 'react';

type ReportCategory = {
  key: string;
  name: string;
  desc: string;
  color: string;
};

const CATEGORIES: ReportCategory[] = [
  { key: 'operational', name: 'Shipment Operations', desc: 'Bookings, shipments, dispatches and delivery performance.', color: '#2563eb' },
  { key: 'crm', name: 'CRM & Leads', desc: 'Lead register, pipeline, follow-ups and conversions.', color: '#7c3aed' },
  { key: 'customers', name: 'Customer Management', desc: 'Customer records and account activity.', color: '#0891b2' },
  { key: 'fleet', name: 'Fleet Management', desc: 'Vehicles, utilisation, maintenance and fuel spend.', color: '#ea580c' },
  { key: 'drivers', name: 'Driver Management', desc: 'Driver profiles, assignments, trips and availability.', color: '#0d9488' },
  { key: 'warehouse', name: 'Warehouse & Inventory', desc: 'Stock register, SKUs, stock movements and reorder levels.', color: '#65a30d' },
  { key: 'financial', name: 'Invoices', desc: 'Invoices, receivables and VAT.', color: '#16a34a' },
  { key: 'hr', name: 'Human Resources', desc: 'Employee records and headcount.', color: '#db2777' },
  { key: 'sales', name: 'Sales', desc: 'Sales pipeline, conversion and campaign performance.', color: '#d97706' },
  { key: 'expenses', name: 'Expenses', desc: 'Export the expenses register.', color: '#64748b' },
  { key: 'payroll', name: 'Payroll', desc: 'Export the payroll register.', color: '#64748b' },
  { key: 'purchase-orders', name: 'Purchase Orders', desc: 'Export the purchase orders register.', color: '#64748b' },
  { key: 'quotations', name: 'Quotations', desc: 'Export the quotations register.', color: '#64748b' },
  { key: 'leave', name: 'Staff Leave', desc: 'Export the staff leave register.', color: '#64748b' },
  { key: 'maintenance', name: 'Fleet Maintenance', desc: 'Export the fleet maintenance register.', color: '#64748b' },
  { key: 'insurance', name: 'Fleet Insurance', desc: 'Export the fleet insurance register.', color: '#64748b' },
  { key: 'manifests', name: 'Shipment Manifests', desc: 'Export the shipment manifests register.', color: '#64748b' },
  { key: 'deliveries', name: 'Proof of Delivery', desc: 'Export the proof of delivery register.', color: '#64748b' },
  { key: 'returns', name: 'Shipment Returns', desc: 'Export the shipment returns register.', color: '#64748b' },
  { key: 'clock', name: 'Clock Tracker', desc: 'Export the clock tracker register.', color: '#64748b' },
  { key: 'packages', name: 'Subscription Package', desc: 'Export the subscription package register.', color: '#64748b' },
];

export default function ReportsList({ canViewStaffAccess }: { canViewStaffAccess: boolean }) {
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const filteredCategories = useMemo(() => {
    const term = search.trim().toLowerCase();
    const categories = canViewStaffAccess ? [...CATEGORIES, { key: 'staff-access', name: 'Staff Access Report', desc: 'Staff accounts, removed staff and recorded status changes.', color: '#475569' }] : CATEGORIES;
    return categories.filter(c => !term || `${c.name} ${c.desc}`.toLowerCase().includes(term));
  }, [search, canViewStaffAccess]);

  async function exportReport(category: string, format: 'csv' | 'xlsx' | 'pdf' | 'print') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/customer/dashboard/workspace/reports/${encodeURIComponent(category)}?format=${format}`, { cache: 'no-store' });
      const expected = { csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', print: 'text/html' }[format];
      if (!response.ok || !response.headers.get('content-type')?.includes(expected)) {
        setError(response.status === 403 ? 'Your current role or package does not permit this report.' : response.status === 422 ? 'This report exceeds the export limit.' : 'Unable to generate this report. Please try again.');
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      if (format !== 'print') {
        const link = document.createElement('a');
        link.href = url; link.download = `${category}-report.${format}`;
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
        return;
      }
      const frame = document.createElement('iframe');
      frame.title = 'Print report';
      Object.assign(frame.style, { position: 'fixed', width: '1px', height: '1px', opacity: '0', border: '0' });
      const cleanup = () => { frame.remove(); URL.revokeObjectURL(url); };
      frame.onload = () => {
        try {
          frame.contentWindow?.focus(); frame.contentWindow?.print();
        } catch { setError('Unable to print this report.'); }
        window.setTimeout(cleanup, 60000);
      };
      frame.onerror = () => { cleanup(); setError('Unable to print this report.'); };
      frame.src = url; document.body.appendChild(frame);
    } catch { setError('Unable to generate this report. Please try again.'); }
    finally { setBusy(false); }
  }

  return (
    <main className="jaad-reports-page">
      <header className="jaad-reports-header">
        <div>
          <h1>Reports</h1>
          <p>Reporting and exports across JAAD ERP modules.</p>
        </div>
        <button type="button" onClick={() => window.print()} className="jaad-button">Print page</button>
      </header>

      {error && <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-600">{error}</p>}
      <section className="jaad-report-listings">
        <div className="jaad-listings-heading">
          <h2>Report listings &amp; exports</h2>
          <div className="jaad-listing-tools">
            <span>{filteredCategories.length} categories</span>
            <input
              aria-label="Find a report"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search reports…"
            />
          </div>
        </div>

        <div className="jaad-report-grid">
          {filteredCategories.map(category => (
            <article className="jaad-report-card" key={category.key}>
              <div className="jaad-report-copy">
                <span className="jaad-category-dot" style={{ backgroundColor: category.color }} />
                <div>
                  <h3>{category.name}</h3>
                  <p>{category.desc}</p>
                </div>
              </div>
              <div className="jaad-report-actions">
                <button type="button" disabled={busy} className="jaad-button" onClick={() => void exportReport(category.key, 'csv')}>CSV</button>
                <button type="button" disabled={busy} className="jaad-button" onClick={() => void exportReport(category.key, 'xlsx')}>Excel</button>
                <button type="button" disabled={busy} className="jaad-button jaad-button-red" onClick={() => void exportReport(category.key, 'pdf')}>PDF</button>
                <button className="jaad-button" type="button" disabled={busy} onClick={() => void exportReport(category.key, 'print')}>Print report</button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <style jsx global>{`
        .jaad-reports-page {
          box-sizing: border-box;
          min-height: calc(100vh - 150px);
          display: flex;
          flex-direction: column;
          gap: 18px;
          padding-bottom: 12px;
        }
        .jaad-reports-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
          flex-wrap: wrap;
        }
        .jaad-reports-header h1 { margin: 0; font-size: 20px; font-weight: 650; color: #171717; }
        .jaad-reports-header p { margin: 4px 0 0; font-size: 12px; color: #737373; }
        .jaad-report-listings { display: flex; flex: 1; flex-direction: column; gap: 10px; }
        .jaad-listings-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
        .jaad-listings-heading h2 { margin: 0; font-size: 14px; font-weight: 650; color: #262626; }
        .jaad-listing-tools { display: flex; align-items: center; gap: 12px; }
        .jaad-listing-tools span { font-size: 11px; color: #737373; white-space: nowrap; }
        .jaad-listing-tools input { width: 160px; border: 1px solid #d4d4d4; border-radius: 6px; padding: 7px 10px; font-size: 12px; background: white; color: #171717; }
        .jaad-report-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          grid-template-rows: repeat(3, minmax(112px, 1fr));
          gap: 10px;
          flex: 1;
        }
        .jaad-report-card {
          min-width: 0;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          gap: 12px;
          padding: 13px;
          border: 1px solid #e5e5e5;
          border-radius: 11px;
          background: #fff;
        }
        .jaad-report-copy { display: flex; gap: 10px; align-items: flex-start; }
        .jaad-category-dot { width: 9px; height: 9px; border-radius: 50%; flex: 0 0 9px; margin-top: 4px; }
        .jaad-report-card h3 { margin: 0; font-size: 12px; line-height: 1.4; font-weight: 650; color: #262626; }
        .jaad-report-card p { margin: 5px 0 0; font-size: 10px; line-height: 1.5; color: #737373; }
        .jaad-report-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .jaad-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 27px;
          border: 1px solid #d4d4d4;
          border-radius: 5px;
          background: #fff;
          color: #404040;
          padding: 5px 10px;
          font-size: 10px;
          font-weight: 600;
          text-decoration: none;
          cursor: pointer;
          white-space: nowrap;
        }
        .jaad-button:hover { background: #f5f5f5; }
        .jaad-button-red { background: #ed0000; color: #fff; border-color: #ed0000; }
        .jaad-button-red:hover { background: #c90000; }
        @media (min-width: 1500px) {
          .jaad-report-card { padding: 14px 16px; }
          .jaad-report-card h3 { font-size: 13px; }
          .jaad-report-card p { font-size: 11px; }
          .jaad-button { font-size: 11px; padding: 6px 11px; }
        }
        @media (max-width: 1050px) {
          .jaad-report-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto; }
          .jaad-report-card { min-height: 112px; }
        }
        @media (max-width: 640px) {
          .jaad-report-grid { grid-template-columns: minmax(0, 1fr); }
          .jaad-listing-tools { width: 100%; }
          .jaad-listing-tools input { flex: 1; width: auto; }
        }
        @media print {
          aside, nav, .jaad-reports-header button, .jaad-listing-tools, .jaad-report-actions { display: none !important; }
          .jaad-reports-page { min-height: 0; padding: 0; }
          .jaad-report-grid { display: block; }
          .jaad-report-card { break-inside: avoid; margin-bottom: 10px; }
        }
        .dark .jaad-reports-header h1, .dark .jaad-listings-heading h2, .dark .jaad-report-card h3 { color: #f5f5f5; }
        .dark .jaad-report-card { background: #171717; border-color: #404040; }
        .dark .jaad-report-card p, .dark .jaad-reports-header p { color: #a3a3a3; }
        .dark .jaad-button, .dark .jaad-listing-tools input { background: #171717; border-color: #525252; color: #f5f5f5; }
        .dark .jaad-button-red { background: #ed0000; border-color: #ed0000; }
      `}</style>
    </main>
  );
}
