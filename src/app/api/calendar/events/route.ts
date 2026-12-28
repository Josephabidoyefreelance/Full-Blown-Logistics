import { parseMeeting, validOrigin, validEventId, calendarDisplayColour } from '@/lib/security/calendar-meeting';
import { NextRequest, NextResponse } from 'next/server';
import { getCalendarClientForCurrentUser } from '@/lib/google-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const result = await getCalendarClientForCurrentUser(request.headers.get("x-jaad-calendar-scope"));
    if ('response' in result) return result.response;
    const { searchParams } = new URL(request.url);
    const timeMin = searchParams.get('timeMin') || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
    const timeMax = searchParams.get('timeMax') || new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toISOString();
    const startMs = Date.parse(timeMin);
    const endMs = Date.parse(timeMax);

    if (
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs <= startMs ||
      endMs - startMs > 62 * 24 * 60 * 60 * 1000
    ) {
      return NextResponse.json(
        { error: 'Invalid calendar date range.' },
        { status: 400 }
      );
    }

    const items: import('googleapis').calendar_v3.Schema$Event[] = [];
    const seenTokens = new Set<string>();
    let pageToken: string | undefined;
    let pageCount = 0;

    do {
      if (pageCount >= 20) {
        return NextResponse.json(
          { error: 'Too many events. Select a smaller date range.' },
          { status: 422 }
        );
      }

      await result.assertActiveConnection();
      const response = await result.calendar.events.list({
        calendarId: 'primary',
        timeMin: new Date(startMs).toISOString(),
        timeMax: new Date(endMs).toISOString(),
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: 250,
        pageToken,
      });

      items.push(...(response.data.items || []));
      pageCount += 1;
      pageToken = response.data.nextPageToken || undefined;

      if (pageToken) {
        if (seenTokens.has(pageToken)) {
          throw new Error('Repeated calendar page token.');
        }
        seenTokens.add(pageToken);
      }
    } while (pageToken);

    await result.assertActiveConnection();

    const events = items.map((event) => ({
      colorId: event.colorId || undefined,
      color: calendarDisplayColour(event.colorId),
      backgroundColor: calendarDisplayColour(event.colorId),
      id: event.id || '', summary: event.summary || '(No title)', description: event.description || '',
      start: event.start?.dateTime || event.start?.date || '', end: event.end?.dateTime || event.end?.date || '',
      location: event.location || '', htmlLink: event.htmlLink || '', attendees: (event.attendees || []).filter((a) => !!a.email).map((a) => ({ email: a.email, displayName: a.displayName })),
    }));
    return NextResponse.json(
      { connected: true, events },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    console.error('Google Calendar list failed.');
    return NextResponse.json({ error: 'Could not load Google Calendar events.' }, { status: 500 });
  }
}

async function mutate(request: NextRequest, editing: boolean) {
  if (!validOrigin(request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  try {
    const result = await getCalendarClientForCurrentUser(request.headers.get("x-jaad-calendar-scope"));
    if ('response' in result) return result.response;
    let meeting;
    try { meeting = await parseMeeting(request, editing); }
    catch { return NextResponse.json({ error: 'Invalid meeting details, dates, or invitees.' }, { status: 400 }); }
    const { id, event } = meeting;
    if (editing) {
      if (!validEventId(id)) return NextResponse.json({ error: 'Invalid event ID.' }, { status: 400 });
      await result.assertActiveConnection();
      const current = await result.calendar.events.get({ calendarId: 'primary', eventId: id });
      const existing = current.data;
      if (existing.organizer?.self !== true || existing.recurringEventId || existing.recurrence?.length || existing.start?.date || existing.end?.date || existing.eventType && existing.eventType !== 'default' || existing.attendeesOmitted) {
        return NextResponse.json({ error: 'Edit this event directly in Google Calendar.' }, { status: 409 });
      }
      const previous = existing.attendees || [];
      const attendees = event.attendees.map(a => previous.find(p => p.email?.toLowerCase() === a.email.toLowerCase()) || a);
      if (!existing.etag) return NextResponse.json({ error: 'Event version unavailable.' }, { status: 409 });
      await result.assertActiveConnection();
      const updated = await result.calendar.events.patch({ calendarId: 'primary', eventId: id, sendUpdates: 'all', requestBody: { ...event, attendees } }, { headers: { 'If-Match': existing.etag } });
      return NextResponse.json({ event: { id: updated.data.id, htmlLink: updated.data.htmlLink }, connected: true });
    }
    await result.assertActiveConnection();
    const created = await result.calendar.events.insert({ calendarId: 'primary', sendUpdates: event.attendees.length ? 'all' : 'none', requestBody: event });
    return NextResponse.json({ event: { id: created.data.id, htmlLink: created.data.htmlLink }, connected: true }, { status: 201 });
  } catch {
    console.error('Google Calendar mutation failed.');
    return NextResponse.json({ error: 'Could not save meeting. Refresh before retrying.' }, { status: 500 });
  }
}
export async function POST(request: NextRequest) { return mutate(request, false); }
export async function PATCH(request: NextRequest) { return mutate(request, true); }