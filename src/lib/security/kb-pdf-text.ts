// Node-only extraction of text. No rendering, embedded scripts, external URLs or OCR.
import { MAX_FAQ_PAGES, MAX_FAQ_PDF_BYTES, MAX_FAQ_TEXT } from '../kb-faq-import';

type TextItem = { str: string; transform: number[]; width: number };
type PdfTask = {
  promise: Promise<{
    numPages: number;
    getPage: (n: number) => Promise<{
      getTextContent: () => Promise<{ items: TextItem[] }>;
      cleanup: () => unknown;
    }>;
  }>;
  destroy: () => Promise<void>;
};

export async function readFaqPdf(bytes: Uint8Array): Promise<string> {
  if (bytes.length < 5 || bytes.length > MAX_FAQ_PDF_BYTES ||
      Buffer.from(bytes.subarray(0, 5)).toString('ascii') !== '%PDF-') {
    throw new Error('Select a valid PDF of no more than 3 MB.');
  }
  // Use the bundled PDF.js text API directly so eval is explicitly disabled.
  // pdf-parse's default wrapper does not expose this setting.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfjs = require('pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js') as {
    version: string;
    getDocument: (options: Record<string, unknown>) => PdfTask;
  };
  if (pdfjs.version !== '2.0.550') throw new Error('PDF reader unavailable.');
  const task = pdfjs.getDocument({
    data: bytes, isEvalSupported: false, disableFontFace: true,
    stopAtErrors: true, verbosity: 0, disableRange: true, disableAutoFetch: true,
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const extract = async () => {
      const doc = await task.promise;
      if (doc.numPages < 1 || doc.numPages > MAX_FAQ_PAGES) {
        throw new Error('Use a PDF with 1–40 pages. Split larger documents.');
      }
      const pages: string[] = [];
      let total = 0;
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        const lines: string[] = [];
        let line = '';
        let lastY: number | undefined;
        let endX: number | undefined;
        for (const item of content.items) {
          if (typeof item.str !== 'string' || !item.transform) continue;
          const x = item.transform[4], y = item.transform[5];
          if (lastY !== undefined && Math.abs(y - lastY) > 2) {
            lines.push(line);
            line = '';
            endX = undefined;
          }
          if (line && endX !== undefined && x - endX > 1.5 && !/\s$/.test(line) && !/^\s/.test(item.str)) line += ' ';
          line += item.str;
          endX = x + item.width;
          lastY = y;
          total += item.str.length + 1;
          if (total > MAX_FAQ_TEXT) throw new Error('The PDF has too much text. Split it into smaller documents.');
        }
        if (line) lines.push(line);
        pages.push(lines.join('\n'));
        page.cleanup();
      }
      return pages.join('\n\n');
    };
    return await Promise.race([
      extract(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('PDF reading took too long. Try a smaller PDF.')), 15000);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
    await task.destroy();
  }
}
