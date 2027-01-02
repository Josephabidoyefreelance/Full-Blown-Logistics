// Internal JAAD-issued documents only. Never use this in customer workspaces.
export function internalDocumentPageCss(orientation: 'portrait' | 'landscape' = 'portrait') {
  return `
    @page { size: A4 ${orientation}; margin: 12mm 0; }
    @page :first { margin-top: 0; }
    html, body.jaad-official-print { margin: 0 !important; padding: 0 !important; width: 100% !important; height: auto !important; min-height: 0 !important; overflow: visible !important; background: #fff !important; color: #171717 !important; }
    body.jaad-official-print { display: block !important; font-family: Arial, Helvetica, sans-serif; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    body.jaad-official-print *, body.jaad-official-print *::before, body.jaad-official-print *::after { box-sizing: border-box; }
    body.jaad-official-print > .jaad-document-header, body.jaad-official-print > .jaad-internal-letterhead {
      width: 100% !important; max-width: none !important; margin: 0 !important; border-radius: 0 !important;
      padding: 16px 12mm !important; min-height: 78px; background: #000 !important; color: #fff !important;
      border: 0 !important; border-bottom: 3px solid #e30613 !important; display: flex !important;
      align-items: center !important; justify-content: space-between !important; gap: 16px;
      break-inside: avoid; break-after: avoid; print-color-adjust: exact; -webkit-print-color-adjust: exact;
    }
    body.jaad-official-print > header img { width: 92px !important; height: 58px !important; max-width: 35%; object-fit: contain; }
    .jaad-print-heading { text-align: right; color: #fff; min-width: 0; }
    .jaad-print-heading strong { font-size: 17px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; overflow-wrap: anywhere; }
    .jaad-print-heading small { display: block; font-size: 10px; color: #ddd; margin-top: 5px; }
    body.jaad-official-print > .jaad-print-content { box-sizing: border-box; width: 100%; padding: 5mm 12mm 0; margin: 0; overflow: visible; }
    body.jaad-official-print .jaad-print-root { display: block !important; position: static !important; width: 100% !important; max-width: none !important; height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: #fff !important; color: #171717 !important; }
    body.jaad-official-print .jaad-waybill-body { padding: 0 !important; }
    body.jaad-official-print .jaad-print-root > .p-6,
    body.jaad-official-print .jaad-print-root > .px-6,
    body.jaad-official-print .jaad-print-root > .px-8 { padding-left: 0 !important; padding-right: 0 !important; padding-top: 0 !important; }
    body.jaad-official-print .jaad-document-footer { break-inside: avoid; }
    body.jaad-official-print table { width: 100%; border-collapse: collapse; }
    body.jaad-official-print thead { display: table-header-group; }
    body.jaad-official-print tr { break-inside: avoid; }
    body.jaad-official-print img { max-width: 100%; }
    @media print {
      body.jaad-official-print button, body.jaad-official-print [data-no-print], body.jaad-official-print .jaad-no-print { display: none !important; }
    }
  `;
}

export function escapeDocumentText(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!));
}

// Used only with trusted internal title strings and the fixed JAAD asset.
export function internalDocumentHeaderHtml(title: string, logoUrl = '/logo.png') {
  return `<header class="jaad-document-header"><img src="${escapeDocumentText(logoUrl)}" alt="JAAD Logistics"><div class="jaad-print-heading"><strong>${escapeDocumentText(title)}</strong><small>www.jaadlogistics.com</small></div></header>`;
}
