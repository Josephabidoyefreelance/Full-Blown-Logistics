'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { previewKbPdf, saveKbPdfArticles } from './kb-pdf-actions';
import { MAX_FAQ_ARTICLES, MAX_FAQ_PDF_BYTES, validateFaqDrafts, type FaqDraft } from '@/lib/kb-faq-import';

type Row = FaqDraft & { key: number };
const field = 'w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-red-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100';
const secondary = 'rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 hover:border-red-500 hover:text-red-600 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200';

export default function KbPdfImport() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const nextKey = useRef(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [filename, setFilename] = useState('');
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  function newRow(draft: FaqDraft): Row { return { ...draft, key: nextKey.current++ }; }
  function close() {
    if (busyRef.current) return;
    dialog.current?.close();
  }
  async function upload(file: File) {
    if (busyRef.current) return;
    if (!/\.pdf$/i.test(file.name) || file.size > MAX_FAQ_PDF_BYTES || file.size < 5) {
      setError('Choose a PDF file up to 3 MB.');
      return;
    }
    if (rows.length) {
      setError('Remove the current preview or cancel and reopen before choosing another PDF.');
      return;
    }
    busyRef.current = true;
    setBusy('reading');
    setError('');
    setWarnings([]);
    try {
      const body = new FormData();
      body.set('pdf', file);
      const result = await previewKbPdf(body);
      if (result.error !== undefined) { setError(result.error); return; }
      setFilename(file.name);
      setRows(result.drafts.map(newRow));
      setWarnings(result.warnings);
    } catch {
      setError('PDF upload could not be completed. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function save() {
    if (busyRef.current) return;
    const checked = validateFaqDrafts(rows.map(({ question, answer }) => ({ question, answer })));
    if (checked.error !== undefined) { setError(checked.error); return; }
    busyRef.current = true;
    setBusy('saving');
    setError('');
    try {
      const result = await saveKbPdfArticles(checked.drafts);
      if (result.error !== undefined) { setError(result.error); return; }
      setSuccess(`${result.saved} FAQ article${result.saved === 1 ? '' : 's'} published successfully.`);
      dialog.current?.close();
      router.refresh();
    } catch {
      setError('Save could not be confirmed. Refresh the knowledge base before retrying.');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  return (
    <>
      <button type="button" className={secondary} onClick={() => {
        setRows([]); setWarnings([]); setFilename(''); setError(''); setSuccess('');
        dialog.current?.showModal();
      }}>Upload PDF</button>
      {success && <span role="status" className="self-center text-sm text-green-700 dark:text-green-400">{success}</span>}
      <dialog ref={dialog} aria-labelledby="kb-pdf-title" onCancel={event => {
        if (busyRef.current) event.preventDefault();
      }} className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-hidden rounded-xl bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-black/50 dark:bg-neutral-900 dark:text-neutral-100">
        <div className="flex h-[90dvh] min-h-0 flex-col">
          <header className="flex shrink-0 items-center justify-between border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
            <h2 id="kb-pdf-title" className="text-lg font-semibold">Import FAQ from PDF</h2>
            <button type="button" onClick={close} disabled={!!busy} aria-label="Close import" className="text-xl text-neutral-500 hover:text-red-600 disabled:opacity-50">×</button>
          </header>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            <p className="text-sm text-neutral-500 dark:text-neutral-400">Upload a text-based PDF containing questions followed by answers (up to 3 MB, 40 pages, 100 articles). Review and edit every extracted question and answer. Confirm once to publish all reviewed articles immediately.</p>
            <div className="rounded-lg border border-dashed border-neutral-300 p-4 dark:border-neutral-700">
              <label htmlFor="kb-faq-pdf" className="mb-2 block text-sm font-medium">FAQ document</label>
              <input ref={inputRef} id="kb-faq-pdf" type="file" accept=".pdf,application/pdf" disabled={!!busy || rows.length > 0}
                className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-red-600 file:px-4 file:py-2 file:text-white disabled:opacity-60"
                onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void upload(file); }} />
              {filename && <p className="mt-2 break-all text-sm text-neutral-500">{filename}</p>}
              {busy === 'reading' && <p role="status" className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">Reading your PDF and filling questions and answers…</p>}
            </div>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
            {warnings.length > 0 && <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">{warnings.map(w => <p key={w}>{w}</p>)}</div>}
            {rows.length > 0 && <p className="text-sm font-medium">{rows.length} article{rows.length === 1 ? '' : 's'} ready for review</p>}
            {rows.map((row, index) => (
              <section key={row.key} className="space-y-3 rounded-xl border border-neutral-200 p-4 dark:border-neutral-700">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Article {index + 1}</h3>
                  <button type="button" disabled={!!busy} onClick={() => setRows(current => current.filter(r => r.key !== row.key))} className="rounded-md bg-red-50 px-3 py-1.5 text-xs font-medium text-red-600 dark:bg-red-950 dark:text-red-300">Remove</button>
                </div>
                <label className="block text-xs font-medium text-neutral-500">Question
                  <input className={field + ' mt-1'} value={row.question} disabled={!!busy} onChange={e => {
                    const value = e.target.value; setRows(current => current.map(r => r.key === row.key ? { ...r, question: value } : r));
                  }} />
                </label>
                <label className="block text-xs font-medium text-neutral-500">Answer
                  <textarea rows={4} className={field + ' mt-1'} value={row.answer} disabled={!!busy} onChange={e => {
                    const value = e.target.value; setRows(current => current.map(r => r.key === row.key ? { ...r, answer: value } : r));
                  }} />
                </label>
              </section>
            ))}
            <button type="button" disabled={!!busy || rows.length >= MAX_FAQ_ARTICLES} className={secondary} onClick={() => setRows(current => [...current, newRow({ question: '', answer: '' })])}>+ Add question and answer</button>
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-neutral-200 px-5 py-4 dark:border-neutral-800">
            <button type="button" disabled={!!busy} onClick={close} className={secondary}>Cancel</button>
            <button type="button" disabled={!!busy || !rows.length} onClick={() => void save()} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">{busy === 'saving' ? 'Saving…' : `Publish ${rows.length} article${rows.length === 1 ? '' : 's'}`}</button>
          </footer>
        </div>
      </dialog>
    </>
  );
}
