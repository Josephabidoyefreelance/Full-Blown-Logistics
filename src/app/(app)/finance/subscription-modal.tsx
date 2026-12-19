'use client';

import { useRef, type ReactNode } from 'react';

export default function SubscriptionModal({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  function printDetails() {
    const source = dialog.current;
    if (!source) return;

    const body = source.querySelector('[data-subscription-print]');
    if (!body) return;

    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.appendChild(frame);

    const doc = frame.contentDocument;
    const win = frame.contentWindow;

    if (!doc || !win) {
      frame.remove();
      return;
    }

    doc.open();
    doc.write('<!doctype html><html><head><title>Subscription record</title><style>body{font:14px Arial,sans-serif;padding:28px;color:#111}header{background:#000;color:#fff;padding:20px}p{margin:8px 0;overflow-wrap:anywhere}h1{font-size:22px}div{break-inside:auto}@page{margin:15mm}</style></head><body></body></html>');
    doc.close();

    const header = doc.createElement('header');
    const heading = doc.createElement('h1');
    heading.textContent = 'Subscription record';
    const logo = doc.createElement('img');
    logo.src = new URL('/logo.png', window.location.origin).href;
    logo.alt = 'JAAD Logistics';
    logo.style.cssText = 'height:64px;max-width:220px;object-fit:contain';
    header.appendChild(logo);

    const contact = doc.createElement('p');
    contact.textContent = 'support@jaadlogistics.com';
    header.appendChild(contact);

    header.appendChild(heading);

    const company = doc.createElement('p');
    company.textContent = name;
    header.appendChild(company);

    doc.body.appendChild(header);

    const printed = doc.createElement('p');
    printed.textContent = 'Printed: ' + new Date().toLocaleString('en-GB', {timeZone:'Africa/Lagos'});
    doc.body.appendChild(printed);

    doc.body.appendChild(doc.importNode(body, true));

    win.addEventListener('afterprint', () => frame.remove(), {once:true});
    const print = () => {
      win.focus();
      win.print();
    };

    if (logo.complete) {
      print();
    } else {
      logo.addEventListener('load', print, { once: true });
      logo.addEventListener('error', print, { once: true });
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="text-left font-semibold text-red-600 hover:underline"
      >
        {name}
      </button>

      <dialog
        ref={dialog}
        aria-label={name}
        onClick={event => {
          if (event.target === event.currentTarget) {
            dialog.current?.close();
          }
        }}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl border-0 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:bg-neutral-900 dark:text-white"
      >
        <div className="flex max-h-[85dvh] flex-col">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-200 px-5 py-4 dark:border-neutral-700">
            <div>
              <h2 className="text-lg font-semibold">{name}</h2>
              <p className="text-xs text-neutral-500">
                Customer subscription information
              </p>
            </div>

            <button
              type="button"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
              className="rounded-lg px-3 py-2 text-xl hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              &times;
            </button>
          </header>

          <div data-subscription-print className="min-h-0 flex-1 overflow-y-auto p-5 text-sm">
            {children}
          </div>

          <footer className="flex shrink-0 justify-end gap-3 border-t border-neutral-200 p-4 dark:border-neutral-700">
<button
    type="button"
    onClick={printDetails}
    className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white"
>
    Print data
</button>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-lg bg-neutral-900 px-5 py-2 text-sm font-semibold text-white dark:bg-neutral-700"
            >
              Close
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}