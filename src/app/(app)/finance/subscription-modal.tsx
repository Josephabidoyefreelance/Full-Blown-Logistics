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

          <div className="min-h-0 flex-1 overflow-y-auto p-5 text-sm">
            {children}
          </div>

          <footer className="flex shrink-0 justify-end border-t border-neutral-200 p-4 dark:border-neutral-700">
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