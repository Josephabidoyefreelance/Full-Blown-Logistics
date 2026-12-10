
export function safeLetterHtml(value: string): string {
    if (typeof document === 'undefined') return '';

    const template = document.createElement('template');
    template.innerHTML = value;

    const allowed = new Set([
        'P','DIV','BR','B','STRONG','I','EM','U',
        'UL','OL','LI','SPAN','FONT','H1','H2','H3'
    ]);

    const blocked = new Set([
        'SCRIPT','STYLE','IFRAME','OBJECT','EMBED',
        'SVG','MATH','LINK','META','FORM','INPUT',
        'BUTTON','TEXTAREA','SELECT','IMG','VIDEO','AUDIO'
    ]);

    function clean(parent: ParentNode) {
        for (const element of Array.from(parent.children)) {
            const tag = element.tagName.toUpperCase();

            if (blocked.has(tag)) {
                element.remove();
                continue;
            }

            clean(element);

            if (!allowed.has(tag)) {
                element.replaceWith(
                    ...Array.from(element.childNodes)
                );
                continue;
            }

            const alignment =
                element.getAttribute('align') ||
                (element as HTMLElement).style.textAlign;

            const size = element.getAttribute('size');

            for (const attribute of Array.from(element.attributes)) {
                element.removeAttribute(attribute.name);
            }

            if (
                alignment &&
                ['left','right','center','justify'].includes(alignment)
            ) {
                (element as HTMLElement).style.textAlign = alignment;
            }

            if (tag === 'FONT' && size && /^[1-7]$/.test(size)) {
                element.setAttribute('size', size);
            }
        }
    }

    clean(template.content);
    return template.innerHTML;
}
