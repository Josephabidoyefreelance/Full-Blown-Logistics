'use server';

import { revalidatePath } from 'next/cache';
import { createHash } from 'node:crypto';
import { authorizedKbImportClient } from '@/lib/security/kb-import-access';
import { readFaqPdf } from '@/lib/security/kb-pdf-text';
import {
  MAX_FAQ_PDF_BYTES, parseFaqText, questionKey, validateFaqDrafts,
  type FaqDraft,
} from '@/lib/kb-faq-import';

type PreviewResult = { drafts: FaqDraft[]; warnings: string[]; error?: never } | { error: string; drafts?: never; warnings?: never };

export async function previewKbPdf(form: FormData): Promise<PreviewResult> {
  try {
    if (!await authorizedKbImportClient()) return { error: 'Knowledge base import access denied.' };
    const file = form.get('pdf');
    if (!(file instanceof File) || !/\.pdf$/i.test(file.name) ||
        (file.type !== 'application/pdf' && file.type !== '') || file.size < 5 || file.size > MAX_FAQ_PDF_BYTES) {
      return { error: 'Choose a PDF file up to 3 MB.' };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = await readFaqPdf(bytes);
    const result = parseFaqText(text);
    if (!result.drafts.length) return { error: 'No complete question-and-answer pairs found. Use a selectable-text PDF with questions followed by their answers. Scanned PDFs need OCR first.' };
    return result;
  } catch {
    return { error: 'The PDF could not be read. Check that it is an unlocked, selectable-text PDF with no more than 40 pages and 100 questions, then try again.' };
  }
}

// A stable, namespaced article ID prevents identical simultaneous batch imports
// without changing the table or overwriting any previously saved article.
function importArticleId(question: string) {
  const hex = createHash('sha256').update('jaad-kb-pdf-import-v1\0' + questionKey(question)).digest('hex').slice(0, 32);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-8${hex.slice(13,16)}-${((parseInt(hex[16],16)&3)|8).toString(16)}${hex.slice(17,20)}-${hex.slice(20)}`;
}

export async function saveKbPdfArticles(input: unknown): Promise<{ saved: number; error?: never } | { error: string; saved?: never }> {
  try {
    const db = await authorizedKbImportClient();
    if (!db) return { error: 'Knowledge base import access denied.' };
    const { data: companyId, error: companyError } = await db.rpc('jaad_current_company_id');
    if (companyError || typeof companyId !== 'string') return { error: 'Company context unavailable.' };
    const checked = validateFaqDrafts(input);
    if (checked.error !== undefined) return { error: checked.error };
    const drafts = checked.drafts;
    const wanted = new Set(drafts.map(d => questionKey(d.question)));
    // Check existing questions without changing or exposing any existing article.
    // Keyset paging avoids the provider's per-request row limit.
    let last = '';
    for (let page = 0; page < 200; page++) {
      let query = db.from('kb_articles').select('id,question').or(`company_id.eq.${companyId},company_id.is.null`).order('id').limit(500);
      if (last) query = query.gt('id', last);
      const { data, error } = await query;
      if (error || !data) return { error: 'Existing articles could not be checked. Nothing was saved.' };
      for (const row of data) {
        if (wanted.has(questionKey(String(row.question)))) {
          const index = drafts.findIndex(d => questionKey(d.question) === questionKey(String(row.question)));
          return { error: `Question ${index + 1} already exists in the knowledge base. Remove it from this import or edit it before saving.` };
        }
      }
      if (data.length < 500) break;
      last = String(data[data.length - 1].id);
      if (page === 199) return { error: 'The existing knowledge base is too large to check safely. Nothing was saved.' };
    }

    // A single INSERT is atomic; server-controlled publication state and IDs.
    // Never accept ownership, status, publication or extra fields from the client.
    const { error } = await db.from('kb_articles').insert(
      drafts.map(d => ({ id: importArticleId(d.question), question: d.question, answer: d.answer, company_id: companyId, is_public: true })),
    );
    if (error) return { error: 'The articles could not be saved. Refresh the knowledge base before retrying.' };
    revalidatePath('/support');
    revalidatePath('/erp/support');
    return { saved: drafts.length };
  } catch {
    return { error: 'The import could not be confirmed. Refresh the knowledge base before trying again.' };
  }
}
