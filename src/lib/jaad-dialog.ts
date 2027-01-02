'use client';

// In-page modal, not a browser JavaScript alert/confirm. A second destructive
// request while one is open is denied, rather than queued and executed later.
let active: (() => void) | null = null;
const notices: string[] = [];
type Kind = 'confirm' | 'notice' | 'text';
function openDialog(kind: Kind, message: string, initial = ''): Promise<boolean | string | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  if (active) {
    if (kind === 'notice') notices.push(message);
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'jaad-app-dialog';
    dialog.setAttribute('aria-labelledby', 'jaad-dialog-title');
    dialog.setAttribute('aria-describedby', 'jaad-dialog-message');
    const title = document.createElement('h2');
    title.id = 'jaad-dialog-title';
    title.textContent = kind === 'confirm' ? 'Confirm action' : kind === 'text' ? 'Enter details' : 'JAAD CRM';
    const description = document.createElement('p');
    description.id = 'jaad-dialog-message';
    description.textContent = message;
    dialog.append(title, description);
    const input = document.createElement('input');
    if (kind === 'text') {
      input.type = 'text'; input.value = initial;
      input.setAttribute('aria-label', message);
      dialog.append(input);
    }
    const buttons = document.createElement('div');
    buttons.className = 'jaad-app-dialog-buttons';
    const prior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const startUrl = window.location.href;
    let finished = false;
    let navigationCheck: number | undefined;
    function finish(value: boolean | string | null) {
      if (finished) return;
      finished = true;
      if (navigationCheck !== undefined) window.clearInterval(navigationCheck);
      window.removeEventListener('pagehide', cancel);
      if (dialog.open) dialog.close();
      dialog.remove();
      active = null;
      if (prior?.isConnected) prior.focus({preventScroll:true});
      resolve(value);
      if (notices.length) queueMicrotask(() => { if (!active && notices.length) void openDialog('notice', notices.shift()!); });
    }
    function cancel() { finish(null); }
    function accept() {
      if (window.location.href !== startUrl) return cancel();
      finish(kind === 'text' ? input.value : true);
    }
    function button(label: string, action: () => void, primary = false) {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = label;
      if (primary) element.className = 'jaad-dialog-primary';
      element.addEventListener('click', action);
      buttons.append(element);
      return element;
    }
    const back = kind !== 'notice' ? button(kind === 'confirm' ? 'No, cancel' : 'Cancel', cancel) : null;
    const yes = button(kind === 'confirm' ? 'Yes, proceed' : 'OK', accept, true);
    dialog.append(buttons);
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    dialog.addEventListener('close', cancel);
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); accept(); } });
    active = cancel;
    document.body.append(dialog);
    try {
      dialog.showModal();
      if (kind === 'text') { input.focus(); input.select(); }
      else (back ?? yes).focus();
      window.addEventListener('pagehide', cancel, {once:true});
      navigationCheck = window.setInterval(() => { if (window.location.href !== startUrl || !dialog.isConnected) cancel(); }, 250);
    } catch { cancel(); }
  });
}
export async function requestConfirmation(message: string): Promise<boolean> {
  return (await openDialog('confirm', String(message))) === true;
}
export async function requestText(message: string, initial = ''): Promise<string | null> {
  const result = await openDialog('text', String(message), String(initial));
  return typeof result === 'string' ? result : null;
}
export function showNotice(message: unknown): void { void openDialog('notice', String(message)); }
