import 'server-only';
import { readBoundedJson } from '@/lib/security/bounded-json';
const palette: Readonly<Record<string, string>> = Object.freeze({
  '1': '#7986cb', '2': '#33b679', '3': '#8e44ad', '4': '#e67c73',
  '5': '#f4b400', '6': '#ff6d01', '7': '#00acc1', '8': '#5f6368',
  '9': '#4285f4', '10': '#0f9d58', '11': '#d90429',
});
export function calendarDisplayColour(id: unknown): string | undefined {
  return typeof id === 'string' && /^(?:[1-9]|10|11)$/.test(id) ? palette[id] : undefined;
}
export function calendarGoogleColour(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error('Invalid colour');
  const id = Object.keys(palette).find(key => palette[key] === value.toLowerCase());
  if (!id) throw new Error('Unsupported colour');
  return id;
}
export function validOrigin(request: Request) {
  return request.headers.get('origin') === new URL(request.url).origin;
}
export function validEventId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_@.-]{1,1024}$/.test(id) && id !== '.' && id !== '..';
}
export async function parseMeeting(request: Request, editing: boolean) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new Error('JSON required');
  const body = await readBoundedJson<Record<string, unknown>>(new Response(request.body, { headers: request.headers }), 65536);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid body');
  function field(name: string, limit: number, required = false) {
    const value = body[name] ?? '';
    if (typeof value !== 'string' || value.length > limit || required && !value.trim()) throw new Error('Invalid field');
    return value.trim();
  }
  const summary = field('summary', 250, true);
  const description = field('description', 10000);
  const location = field('location', 1000);
  const start = field('start', 40, true), end = field('end', 40, true);
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  if (!iso.test(start) || !iso.test(end) || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || new Date(start).toISOString() !== start || new Date(end).toISOString() !== end || Date.parse(end) <= Date.parse(start)) throw new Error('Invalid dates');
  const raw = body.attendees ?? [];
  if (!Array.isArray(raw) || raw.length > 50) throw new Error('Invalid attendees');
  const unique = new Map<string, { email: string }>();
  for (const item of raw) {
    const value = typeof item === 'string' ? item : item && typeof item === 'object' ? item.email : null;
    if (typeof value !== 'string') throw new Error('Invalid email');
    const email = value.trim();
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new Error('Invalid email');
    unique.set(email.toLowerCase(), { email });
  }
  const colorId = calendarGoogleColour(body.color);
  if (body.backgroundColor !== undefined && calendarGoogleColour(body.backgroundColor) !== colorId) throw new Error('Conflicting colours');
  const id = body.eventId ?? body.id;
  if (editing && (!validEventId(id) || body.id !== undefined && body.id !== id)) throw new Error('Invalid event ID');
  return { id, event: { summary, description, location, start: { dateTime: start }, end: { dateTime: end }, attendees: [...unique.values()], ...(colorId ? { colorId } : {}) } };
}