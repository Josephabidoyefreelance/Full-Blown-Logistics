'use client';

import { useEffect, useState } from 'react';

export default function SecurePdfPreview({
  url,
  title
}: {
  url: string;
  title: string;
}) {
  const [result, setResult] = useState<{
    source: string;
    blobUrl: string;
    error: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    let active = true;

    const timer = window.setTimeout(
      () => controller.abort(),
      30000
    );

    async function load() {
      try {
        const target = new URL(url, window.location.origin);

        if (
          target.origin !== window.location.origin ||
          !target.pathname.startsWith('/api/recruitment/cv/')
        ) {
          throw new Error('Invalid document location.');
        }

        const response = await fetch(target.toString(), {
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal
        });

        if (!response.ok) {
          throw new Error(
            response.status === 401 || response.status === 403
              ? 'Your session is not authorized to view this document.'
              : 'The requested document could not be loaded.'
          );
        }

        const contentType =
          response.headers.get('content-type') || '';

        if (!contentType.toLowerCase().includes('application/pdf')) {
          throw new Error('This document is not a supported PDF.');
        }

        const blob = await response.blob();

        if (!blob.size || blob.size > 10 * 1024 * 1024) {
          throw new Error('Invalid document size.');
        }

        const signature = await blob.slice(0, 5).text();

        if (signature !== '%PDF-') {
          throw new Error('The document is not a valid PDF.');
        }

        if (!active) return;

        objectUrl = URL.createObjectURL(blob);

        setResult({
          source: url,
          blobUrl: objectUrl,
          error: ''
        });

      } catch (error) {
        if (!active) return;

        setResult({
          source: url,
          blobUrl: '',
          error: controller.signal.aborted
            ? 'The document request timed out. Close and reopen the preview.'
            : error instanceof Error
              ? error.message
              : 'Unable to load the document.'
        });
      } finally {
        window.clearTimeout(timer);
      }
    }

    void load();

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [url]);

  const current = result?.source === url ? result : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-slate-100">
      {!current ? (
        <div
          role="status"
          className="flex min-h-[55dvh] flex-col items-center justify-center gap-4 p-6 text-slate-800"
        >
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-blue-100 border-t-blue-600" />
          <p className="font-semibold">Loading document...</p>
          <p className="text-sm text-slate-600">
            Securely retrieving your PDF.
          </p>
        </div>
      ) : current.error ? (
        <div
          role="alert"
          className="m-5 rounded-xl border border-red-200 bg-red-50 p-5 text-red-800"
        >
          <p className="font-bold">Document preview unavailable</p>
          <p className="mt-2 text-sm">{current.error}</p>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
          >
            Open document in new tab
          </a>
        </div>
      ) : (
        <iframe
          src={current.blobUrl}
          title={title}
          className="h-[65dvh] min-h-[320px] w-full flex-1 border-0 bg-white"
        />
      )}
    </div>
  );
}