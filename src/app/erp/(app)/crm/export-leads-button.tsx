'use client';

import { useState } from 'react';
import * as XLSX from 'xlsx';

const headers = [
  'company', 'contact_name', 'job_title', 'email',
  'phone', 'source', 'priority', 'transport_mode',
  'origin', 'destination', 'value', 'currency', 'status',
  'callback_date', 'follow_up_date', 'industry',
  'cargo_type', 'frequency', 'current_provider',
  'requirements', 'volume_weight', 'notes'
];

const buttonClass =
  'rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold dark:border-neutral-700 disabled:opacity-50';

export default function ExportLeadsButton({
  leads
}: {
  leads: Record<string, unknown>[]
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function downloadExcel() {
    setError('');

    try {
      const rows = leads.map(lead =>
        headers.map(key =>
          key === 'value'
            ? lead[key] == null ? "" : Number(lead[key])
            : String(lead[key] ?? '')
        )
      );

      const sheet = XLSX.utils.aoa_to_sheet([
        headers, ...rows
      ]);

      const book = XLSX.utils.book_new();

      XLSX.utils.book_append_sheet(
        book, sheet, 'Leads'
      );

      XLSX.writeFile(book, 'jaad-leads.xlsx');
    } catch {
      setError('Excel download failed. Please try again.');
    }
  }

  async function downloadPdf() {
    if (busy) return;

    setBusy(true);
    setError('');

    try {
      const { jsPDF } = await import('jspdf');
      const { autoTable } = await import('jspdf-autotable');

      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
        compress: true
      });

      doc.setProperties({
        title: 'CRM Leads Report',
        subject: 'CRM lead records'
      });

      const logoResponse = await fetch('/logo.png', {cache:'force-cache'});
      if (!logoResponse.ok) throw new Error('Official logo could not load');
      const logo = new Uint8Array(await logoResponse.arrayBuffer());
      const logoSize = doc.getImageProperties(logo);
      const logoWidth = Math.min(34, 18 * logoSize.width / logoSize.height);
      const logoHeight = logoWidth * logoSize.height / logoSize.width;

      const fields = [
        'company', 'contact_name', 'email',
        'phone', 'source', 'priority',
        'status', 'transport_mode', 'value'
      ];

      const labels = [
        'Company', 'Contact', 'Email',
        'Phone', 'Source', 'Priority',
        'Status', 'Transport', 'Value'
      ];

      const rows = leads.map(lead =>
        fields.map(field =>
          String(lead[field] ?? '')
        )
      );

      autoTable(doc, {
        head: [labels],
        body: rows.length
          ? rows
          : [['No leads available', '', '', '', '', '', '', '', '']],
        startY: 32,
        margin: {
          top: 32,
          bottom: 18,
          left: 10,
          right: 10
        },
        theme: 'grid',
        showHead: 'everyPage',
        styles: {
          fontSize: 8,
          cellPadding: 2.5,
          overflow: 'linebreak',
          valign: 'top'
        },
        headStyles: {
          fillColor: [185, 28, 28],
          textColor: [255, 255, 255],
          fontStyle: 'bold'
        },
        alternateRowStyles: {
          fillColor: [248, 248, 248]
        },
        didDrawPage: () => {
          const pageWidth = doc.internal.pageSize.getWidth();
          doc.setFillColor(0, 0, 0);
          doc.rect(0, 0, pageWidth, 27, 'F');
          doc.setFillColor(227, 6, 19);
          doc.rect(0, 27, pageWidth, 1, 'F');
          doc.addImage(logo, 'PNG', 10, (27-logoHeight)/2, logoWidth, logoHeight);
          doc.setFontSize(15);
          doc.setTextColor(255, 255, 255);
          doc.text('CRM LEADS REPORT', pageWidth-10, 10, {align:'right'});
          doc.setFontSize(9);
          doc.text(`Total exported leads: ${leads.length}`, pageWidth-10, 16, {align:'right'});
          doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth-10, 22, {align:'right'});
        }
      });

      const pages = doc.getNumberOfPages();

      for (let page = 1; page <= pages; page++) {
        doc.setPage(page);
        doc.setFontSize(8);
        doc.setTextColor(100, 100, 100);

        doc.text(
          `Page ${page} of ${pages}`,
          doc.internal.pageSize.getWidth() - 10,
          doc.internal.pageSize.getHeight() - 8,
          { align: 'right' }
        );
      }

      doc.save(
        `jaad-leads-${new Date().toISOString().slice(0, 10)}.pdf`
      );
    } catch {
      setError('PDF download failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={downloadExcel}
          className={buttonClass}
        >
          Export Excel
        </button>

        <button
          type="button"
          onClick={downloadPdf}
          disabled={busy}
          className={buttonClass}
        >
          {busy ? 'Generating PDF...' : 'Export PDF'}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}