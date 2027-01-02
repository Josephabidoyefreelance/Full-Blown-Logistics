'use client';

import { internalDocumentPageCss, internalDocumentHeaderHtml } from './jaad-internal-print-style';

// Print only the selected internal document, not the application/sidebar or other records.
export async function printInternalDocument(source: HTMLElement | null, title: string, extraCss = '') {
  if (!source) return;
  if (document.querySelector('iframe[data-jaad-official-print]')) return;
  const frame = document.createElement('iframe');
  frame.dataset.jaadOfficialPrint = 'true';
  frame.title = title;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;pointer-events:none';
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) throw new Error('Print frame unavailable');
    doc.open();
    doc.write('<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body class="jaad-official-print"></body></html>');
    doc.close();
    doc.title = title;
    const base = doc.createElement('base');
    base.href = document.baseURI;
    doc.head.appendChild(base);
    const ready: Promise<void>[] = [];
    for (const style of document.querySelectorAll('style, link[rel="stylesheet"]')) {
      // Do not copy modal-specific page rules/visibility masks from the app.
      if (style.tagName === 'STYLE' && /@page|visibility\s*:\s*hidden/i.test(style.textContent || '')) continue;
      const clone = style.cloneNode(true) as HTMLElement;
      if (clone.tagName === 'LINK') ready.push(new Promise<void>(resolve => {
        clone.addEventListener('load', () => resolve(), { once: true });
        clone.addEventListener('error', () => resolve(), { once: true });
        setTimeout(resolve, 5000);
      }));
      doc.head.appendChild(clone);
    }
    const css = doc.createElement('style');
    css.textContent = extraCss + internalDocumentPageCss();
    doc.head.appendChild(css);
    const copy = doc.importNode(source, true);
    copy.classList.add('jaad-print-root');
    copy.querySelectorAll('button,input,select,textarea,script,iframe,object,embed,style,link,[data-no-print],.print\\:hidden').forEach(el => el.remove());
    for (const element of [copy, ...copy.querySelectorAll('*')]) {
      for (const attr of Array.from(element.attributes)) if (/^on/i.test(attr.name)) element.removeAttribute(attr.name);
    }
    // Move branding outside the padded content, so the actual PDF band starts at x=0,y=0.
    const header = copy.querySelector<HTMLElement>('.jaad-document-header,.jaad-internal-letterhead');
    if (header) {
      const wrapper = header.parentElement;
      doc.body.appendChild(header);
      if (wrapper && wrapper !== copy && !wrapper.children.length && !wrapper.textContent?.trim()) wrapper.remove();
    } else {
      doc.body.insertAdjacentHTML('beforeend', internalDocumentHeaderHtml(title));
    }
    const content = doc.createElement('main');
    content.className = 'jaad-print-content';
    content.appendChild(copy);
    doc.body.appendChild(content);
    await Promise.all(ready);
    const images = Array.from(doc.images);
    for (const img of images) img.loading = 'eager';
    await Promise.all(images.map(img => Promise.race([img.decode().catch(() => undefined), new Promise<void>(resolve => setTimeout(resolve, 5000))])));
    const logo = doc.body.querySelector<HTMLImageElement>('body > header img');
    if (!logo?.complete || !logo.naturalWidth) throw new Error('Official logo could not be loaded');
    await Promise.race([doc.fonts.ready, new Promise<void>(resolve => setTimeout(resolve, 3000))]);
    win.addEventListener('afterprint', () => frame.remove(), { once: true });
    win.focus();
    win.print();
    // Some browsers omit afterprint when their preview is dismissed.
    setTimeout(() => frame.remove(), 120000);
  } catch {
    frame.remove();
    window.alert('Unable to prepare the official document. Please retry after the logo and document have loaded.');
  }
}
