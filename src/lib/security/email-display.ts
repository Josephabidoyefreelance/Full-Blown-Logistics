import sanitizeHtml from 'sanitize-html';

export function escapeEmailText(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}
export function safeEmailLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\s\u0000-\u001f\u007f\\]/.test(value) || !/^(https?:\/\/|mailto:)/i.test(value)) return undefined;
  try { const url = new URL(value); return ['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
export function safeAttachmentLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (/^\/(?:erp\/)?support\/api\/support\/email-attachment\?path=/.test(value) || /^\/customer\/dashboard\/workspace\/support\/api\/support\/email-attachment\?path=/.test(value)) return value;
  const safe = safeEmailLink(value);
  return safe?.startsWith('https://') ? safe : undefined;
}
export function safeEmailHtml(body: string): string {
  return sanitizeHtml(body, {
    allowedTags: ['p','div','br','b','strong','i','em','u','s','strike','ul','ol','li','blockquote','span','a','font','h1','h2','h3','h4','pre','code','table','thead','tbody','tr','td','th','hr'],
    allowedAttributes: { a: ['href','target','rel'], font: ['face','size','color'] },
    allowedSchemes: ['http','https','mailto'],
    allowProtocolRelative: false,
    transformTags: { a: (_tag, attrs) => { const href = safeEmailLink(attrs.href); return { tagName: 'a', attribs: (href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {}) as Record<string, string> }; } }
  });
}