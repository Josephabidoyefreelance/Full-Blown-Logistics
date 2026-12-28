import { validOrigin, validEventId } from '@/lib/security/calendar-meeting';
import { NextRequest, NextResponse } from 'next/server';
import { getCalendarClientForCurrentUser } from '@/lib/google-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validOrigin(_request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  try {
    const result = await getCalendarClientForCurrentUser(_request.headers.get("x-jaad-calendar-scope"));
    if ('response' in result) return result.response;
    const { id } = await context.params;
    if (!validEventId(id)) return NextResponse.json({ error: 'Missing calendar event ID.' }, { status: 400 });
    await result.assertActiveConnection();
    const current = await result.calendar.events.get({
      calendarId: 'primary',
      eventId: id
    });

    const existing = current.data;

    if (
      existing.organizer?.self !== true ||
      existing.recurringEventId ||
      existing.recurrence?.length ||
      existing.start?.date ||
      existing.end?.date ||
      (existing.eventType && existing.eventType !== 'default') ||
      existing.attendeesOmitted
    ) {
      return NextResponse.json(
        { error: 'Manage this event directly in Google Calendar.' },
        { status: 409 }
      );
    }

    if (!existing.etag) {
      return NextResponse.json(
        { error: 'Event version unavailable. Refresh before retrying.' },
        { status: 409 }
      );
    }

    await result.assertActiveConnection();
    await result.calendar.events.delete(
      {
        calendarId: 'primary',
        eventId: id,
        sendUpdates: 'all'
      },
      {
        headers: { 'If-Match': existing.etag }
      }
    );
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Google Calendar delete failed.');
    return NextResponse.json({ error: 'Could not delete the meeting.' }, { status: 500 });
  }
}
