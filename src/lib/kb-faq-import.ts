export type FaqDraft = { question: string; answer: string };
export const MAX_FAQ_PDF_BYTES = 3 * 1024 * 1024;
export const MAX_FAQ_PAGES = 40;
export const MAX_FAQ_ARTICLES = 100;
export const MAX_FAQ_QUESTION = 500;
export const MAX_FAQ_ANSWER = 10000;
export const MAX_FAQ_TEXT = 250000;

export function questionKey(question: string) {
  return question.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Accept explicitly labelled Q/A, numbered questions and standalone question lines.
// Never invent answers, silently publish articles or evaluate document content.
export function parseFaqText(raw: string): { drafts: FaqDraft[]; warnings: string[] } {
  if (raw.length > MAX_FAQ_TEXT) throw new Error('The document contains too much text. Split it into smaller PDFs.');
  const drafts: FaqDraft[] = [];
  const warnings: string[] = [];
  let question = '';
  let answer: string[] = [];
  let readingQuestion = false;
  let missing = 0;
  let before = 0;
  const seen = new Set<string>();
  const finish = () => {
    if (!question) return;
    const q = question.trim();
    const a = answer.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!q || !a) missing++;
    // Preserve oversized drafts for review rather than silently truncating them.
    else {
      const key = questionKey(q);
      if (seen.has(key)) warnings.push('A repeated question was found. Review or remove duplicates before saving.');
      seen.add(key);
      drafts.push({ question: q, answer: a });
      if (drafts.length > MAX_FAQ_ARTICLES) throw new Error('More than 100 questions found. Split the PDF into smaller documents.');
    }
    question = '';
    answer = [];
    readingQuestion = false;
  };
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const heading = /^(?:frequently asked questions(?:\s*\(faqs?\))?|faqs?|(?:jaad(?: logistics)?(?: and jaad crm| & crm| crm| erp| logistics and crm)?)\s+(?:faqs?|frequently asked questions)|(?:section\s+\d+\s*[:.\-]\s*)?(?:trucking(?: and logistics)?(?:\s+(?:services|faqs?))?|crm(?:\s+(?:faqs?|questions))?|contact(?:\s+(?:and support|information|faqs?))?|general(?: questions| faqs?)|payment(?: and subscription)?(?: faqs?)?))$/i;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) {
      if (question && answer.length && answer[answer.length - 1] !== '') answer.push('');
      continue;
    }
    if (/^(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*\/\s*\d+)$/i.test(line)) continue;
    let numbered = line.replace(/^\s*(?:(?:\d{1,3}\s*[.)]|[•●▪])\s+)/, '');
    const label = /^(?:question|q)\s*(?:\d{1,3}\s*)?(?:[:.)-]\s*(.*)|$)/i.exec(numbered);
    const answerLabel = /^(?:answer|a)\s*(?:[:.)-]\s*(.*)|$)/i.exec(numbered);
    if (answerLabel && question) {
      readingQuestion = false;
      if (answerLabel[1]) answer.push(answerLabel[1]);
      continue;
    }
    if (heading.test(numbered)) {
      if (question && answer.some(Boolean)) finish();
      continue;
    }
    // Inline Q: ... A: ... (answer label must follow a question mark).
    const inline = /^(.*?)\?\s+(?:answer|a)\s*:\s*(.*)$/i.exec(label ? (label[1] ?? '') : numbered);
    if (inline && !readingQuestion) {
      finish();
      question = inline[1] + '?';
      if (inline[2]) answer.push(inline[2]);
      continue;
    }
    if (label) {
      finish();
      question = label[1] ?? '';
      readingQuestion = true;
      continue;
    }
    // Join wrapped numbered/question-like lines when a following line ends in a question mark.
    if (!readingQuestion && !numbered.endsWith('?') && /^(?:what|why|when|where|who|which|how|can|could|do|does|did|is|are|will|would|may|should|have|has)\b/i.test(numbered) && !/[.!?]$/.test(numbered)) {
      let candidate = numbered;
      for (let look = index + 1; look <= Math.min(index + 3, lines.length - 1); look++) {
        const part = lines[look].trim();
        if (!part || /^(?:\d+[.)]\s|(?:q(?:uestion)?|a(?:nswer)?)\s*:)/i.test(part)) break;
        candidate += ' ' + part;
        if (candidate.length > MAX_FAQ_QUESTION) break;
        if (candidate.endsWith('?')) { numbered = candidate; index = look; break; }
        if (/[.!]$/.test(part)) break;
      }
    }
    if (readingQuestion && !answer.length) {
      if (!question || !question.endsWith('?')) {
        question = [question, numbered].filter(Boolean).join(' ');
        continue;
      }
      readingQuestion = false;
    }
    if (numbered.endsWith('?') && numbered.length > 2) {
      finish();
      question = numbered;
      continue;
    }
    if (question) answer.push(line);
    else before++;
  }
  finish();
  if (missing) warnings.push(`${missing} question(s) without readable answers were not imported. Add them manually if needed.`);
  if (before) warnings.push('Some text outside question-and-answer pairs was not imported. Review the preview against your PDF.');
  if (drafts.some(d => d.question.length > MAX_FAQ_QUESTION || d.answer.length > MAX_FAQ_ANSWER)) {
    warnings.push('One or more fields exceed the supported length. Shorten them before saving.');
  }
  return { drafts, warnings: [...new Set(warnings)] };
}

export function validateFaqDrafts(input: unknown): { drafts: FaqDraft[]; error?: never } | { error: string; drafts?: never } {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_FAQ_ARTICLES) return { error: 'Choose between 1 and 100 articles.' };
  const drafts: FaqDraft[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const [index, value] of input.entries()) {
    if (!value || typeof value !== 'object' || typeof value.question !== 'string' || typeof value.answer !== 'string') return { error: 'Invalid article data.' };
    const question = value.question.trim(), answer = value.answer.trim();
    if (!question || !answer || question.length > MAX_FAQ_QUESTION || answer.length > MAX_FAQ_ANSWER || /\x00/.test(question + answer)) {
      return { error: `Question ${index + 1}: enter a question (up to 500 characters) and answer (up to 10,000 characters).` };
    }
    if (seen.has(questionKey(question))) return { error: `Question ${index + 1} is duplicated. Remove or edit it.` };
    seen.add(questionKey(question));
    total += question.length + answer.length;
    if (total > MAX_FAQ_TEXT) return { error: 'Too much text in one import. Save fewer articles at a time.' };
    drafts.push({ question, answer });
  }
  return { drafts };
}
