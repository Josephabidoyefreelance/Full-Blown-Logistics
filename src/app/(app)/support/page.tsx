import { workspaceScope } from '@/lib/jaad-workspace-scope';
import KbPublicationButton from './kb-publication-button';
import { createClient } from '@/lib/supabase/server';
import { PrioritySwitch, TicketStatusSwitch } from './switches';
import LiveChatPanel from './live-chat-panel';
import { readPublicVisitorChats } from '@/lib/security/visitor-support';
import { readRegisteredSupportInbox, mergeInboxRows } from '@/lib/security/registered-support-chat-badges';
import EmailPanel from './email-panel';
import SmsPanel from './sms-panel';
import CallPanel from './call-panel';
import WhatsappPanel from './whatsapp-panel';
import NewTicketForm from './new-ticket-form';
import TicketDetailsPopup from './ticket-details-popup';
import JaadTeamsChat from '@/components/jaad-teams-chat';
import NewKbForm from './new-kb-form';
import KbPdfImportGate from './kb-pdf-import-gate';
import EditKbForm from './edit-kb-form';

export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; folder?: string; kbPage?: string; ticket?: string }>;
}) {
  const { view = 'tickets', folder, kbPage, ticket } = await searchParams;
  const kbNumber = /^\d{1,5}$/.test(kbPage || '') ? Math.max(1,Number(kbPage)) : 1;
  const kbStart = (kbNumber - 1) * 100;
  const supabase = await createClient();

  // Teams Chat is rendered through a single verified company context.
  if (view === 'teamchat') {
    const { data: verified, error: verificationError } = await supabase.rpc('jaad_admin_session_is_verified');
    const { data: companyId, error: companyError } = await supabase.rpc('jaad_current_company_id');
    if (verificationError || verified !== true || companyError || typeof companyId !== 'string') {
      return <p className="p-4 text-sm text-red-600">Verified internal company account required.</p>;
    }
    const { data: allowed, error: accessError } = await supabase.rpc('jaad_team_chat_can_access_company', { p_company_id: companyId });
    if (accessError || allowed !== true) return <p className="p-4 text-sm text-red-600">Teams Chat access denied.</p>;
    return <div className="flex h-full min-h-0 flex-col"><div className="mb-4 shrink-0"><h1 className="text-xl font-semibold">Teams Chat</h1><p className="text-sm text-neutral-500">Communicate securely with your company.</p><a href="/support?view=tickets" className="text-sm text-red-600">Back to Support</a></div><JaadTeamsChat key={companyId} companyId={companyId}/></div>;
  }

  const ticketScope = view === 'tickets' ? await workspaceScope('internal','support') : null;
  if (view === 'tickets' && !ticketScope) return <p role='alert'>Ticket access denied.</p>;
  if(view==='tickets' && ticketScope && ticket){
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticket))return <p role="alert">Invalid ticket.</p>;
    const result=await supabase.from('tickets').select('id,ticket_no,customer_name,subject,message,priority,status,channel,opened_at,closed_at,chat_id,jaad_assigned_staff_id').eq('company_id',ticketScope.companyId).eq('id',ticket).maybeSingle();
    if(result.error||!result.data)return <p role="alert">Ticket not available.</p>;
    const assigned=result.data.jaad_assigned_staff_id;
    const staff=assigned && assigned!==ticketScope.userId ? await supabase.rpc('jaad_team_chat_directory',{p_company_id:ticketScope.companyId,p_search:assigned,p_offset:0}) : null;
    const label=assigned===ticketScope.userId?'You':staff?.data?.find((m:{user_id:string})=>m.user_id===assigned)?.display_name;
    return <section className="space-y-4"><a href="/support?view=tickets" className="text-sm text-red-600">Back to tickets</a><h1 className="text-xl font-semibold">Ticket {result.data.ticket_no}</h1><div className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"><h2 className="font-semibold">{result.data.subject}</h2><p className="mt-1 text-sm text-neutral-500">Assigned to: {assigned?(label||'Staff member'): 'Unassigned'}</p><p className="mt-3 whitespace-pre-wrap break-words text-sm">{result.data.message}</p></div><OpenTicketTable rows={[result.data]}/></section>;
  }
  const tickets = view === 'tickets' && ticketScope
    ? await supabase.from('tickets').select('id, ticket_no, customer_name, subject, message, priority, status, channel, opened_at, closed_at, chat_id').eq('company_id',ticketScope.companyId).order('opened_at', { ascending: false })
    : null;
  const kb = view === 'kb'
    ? await supabase.from('kb_articles').select('id, question, answer, is_public',{count:'exact'}).order('created_at', { ascending: false }).order('id').range(kbStart,kbStart+99)
    : null;

  const [chats,chatMessages,publicVisitors,registered] = view === 'livechat'
    ? await Promise.all([
      supabase.from('live_chats').select('id, customer_name, customer_email, customer_phone, status').order('created_at', { ascending: false }),
      supabase.from('live_chat_messages').select('id, chat_id, sender, message, created_at').order('created_at', { ascending: true }),
      readPublicVisitorChats(),
      readRegisteredSupportInbox(),
    ]) : [null,null,{ chats: [] as never[], messages: [] as never[] },{ chats: [] as never[], messages: [] as never[] }] as const;

  const emails = view === 'email'
    ? await supabase.from('support_emails').select('id, to_address, from_address, subject, body, status, direction, read, created_at, scheduled_at, attachments').order('created_at', { ascending: false })
    : null;

  const sms = view === 'sms'
    ? await supabase.from('support_sms').select('id, to_number, message, status, created_at').order('created_at', { ascending: false })
    : null;

  const calls = view === 'call'
    ? await supabase.from('support_calls').select('id, number, status, created_at').order('created_at', { ascending: false })
    : null;

  const whatsapp = view === 'whatsapp'
    ? await supabase.from('support_whatsapp').select('id, to_number, message, direction, created_at').order('created_at', { ascending: true })
    : null;


  const open = (tickets?.data ?? []).filter((t) => t.status === 'Open');
  const resolved = (tickets?.data ?? []).filter((t) => t.status === 'Resolved');
  const today = new Date().toDateString();
  const openedToday = (tickets?.data ?? []).filter(
    (t) => t.opened_at && new Date(t.opened_at).toDateString() === today
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="mb-5 shrink-0">
        <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Support</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Tickets, live chat and knowledge base.</p>
      </div>

      {['tickets', 'livechat', 'teamchat', 'kb'].includes(view) && (
        <div className="mb-4 flex shrink-0 gap-5 border-b border-neutral-200 text-sm font-semibold dark:border-neutral-800">
          <a href="/support?view=tickets" className={`pb-2 ${view === 'tickets' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Tickets</a>
          <a href="/support?view=livechat" className={`pb-2 ${view === 'livechat' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Live chat</a>
          <a href="/support?view=teamchat" className={`pb-2 text-neutral-500 dark:text-neutral-400`}>Team chat</a>
          <a href="/support?view=kb" className={`pb-2 ${view === 'kb' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Knowledge base</a>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
      {view === 'tickets' && (
        <>
          <div className="mb-4 flex justify-end">
            <NewTicketForm />
          </div>

          <div className="mb-3 grid grid-cols-3 gap-3">
            <div className="rounded-xl border-t-2 border-t-red-600 border-x border-b border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
              <div className="text-[10px] font-semibold uppercase text-neutral-500 dark:text-neutral-400">Open tickets</div>
              <div className="mt-2 text-xl font-bold text-neutral-900 dark:text-neutral-100">{open.length}</div>
              <div className="mt-1 text-[11px] text-neutral-400">awaiting a reply</div>
            </div>
            <div className="rounded-xl border-t-2 border-t-red-600 border-x border-b border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
              <div className="text-[10px] font-semibold uppercase text-neutral-500 dark:text-neutral-400">Resolved tickets</div>
              <div className="mt-2 text-xl font-bold text-neutral-900 dark:text-neutral-100">{resolved.length}</div>
              <div className="mt-1 text-[11px] text-neutral-400">closed out</div>
            </div>
            <div className="rounded-xl border-t-2 border-t-red-600 border-x border-b border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
              <div className="text-[10px] font-semibold uppercase text-neutral-500 dark:text-neutral-400">Opened today</div>
              <div className="mt-2 text-xl font-bold text-neutral-900 dark:text-neutral-100">{openedToday.length}</div>
              <div className="mt-1 text-[11px] text-neutral-400">{new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
            </div>
          </div>

          <h3 className="mb-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">Open</h3>
          <OpenTicketTable rows={open} />

          <h3 className="mb-2 mt-5 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Resolved <span className="font-normal text-neutral-400">&mdash; moves here automatically once marked Resolved</span>
          </h3>
          <ResolvedTicketTable rows={resolved} />
        </>
      )}

      {view === 'livechat' && (
        <LiveChatPanel chats={mergeInboxRows<Parameters<typeof LiveChatPanel>[0]['chats'][number]>(registered.chats, publicVisitors.chats ?? [], chats?.data ?? [])} messages={mergeInboxRows(registered.messages, publicVisitors.messages ?? [], chatMessages?.data ?? [])} />
      )}

      {view === 'email' && <EmailPanel emails={emails?.data ?? []} initialCampaign={folder==='campaign'} />}

      {view === 'sms' && <SmsPanel history={sms?.data ?? []} />}

      {view === 'call' && <CallPanel history={calls?.data ?? []} />}

      {view === 'whatsapp' && <WhatsappPanel history={whatsapp?.data ?? []} />}


      {view === 'kb' && (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
          <div className="flex justify-end flex-wrap gap-2">
            <KbPdfImportGate />
            <NewKbForm />
          </div>
          {kb?.error && <p role="alert" className="text-sm text-red-600">Knowledge base could not be loaded. Please refresh.</p>}
          <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-500">
            <span>{kb?.count ?? 0} articles</span>
            {kbNumber > 1 && <a className="text-red-600 underline" href={`?view=kb&kbPage=${kbNumber-1}`}>Previous page</a>}
            <span>Page {kbNumber}</span>
            {kbStart + 100 < (kb?.count ?? 0) && <a className="text-red-600 underline" href={`?view=kb&kbPage=${kbNumber+1}`}>Next page</a>}
          </div>
          {(kb?.data ?? []).map((k) => (
            <div key={k.id} className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
              <div className="mb-1 flex items-start justify-between gap-3">
                <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{k.question}</div>
                <div className="flex items-center gap-2">
  <KbPublicationButton id={k.id} published={k.is_public === true} />
  <EditKbForm id={k.id} question={k.question} answer={k.answer} />
</div>
              </div>
              <p className="text-sm text-neutral-600 dark:text-neutral-400">{k.answer}</p>
            </div>
          ))}
          {!kb?.data?.length && (
            <div className="rounded-xl border border-neutral-200 bg-white px-5 py-8 text-center text-neutral-400 dark:border-neutral-800 dark:bg-neutral-900">
              No knowledge base articles yet.
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

const CHANNEL_COLORS: Record<string, string> = {
  Email: '#2563c7',
  Call: '#ca8a04',
  'Live Chat': '#1f9d5c',
  SMS: '#7c3aed',
  WhatsApp: '#16a34a',
};

function ChannelBadge({ channel }: { channel: string | null }) {
  if (!channel) return <span className="text-neutral-400">&mdash;</span>;
  const color = CHANNEL_COLORS[channel] ?? '#888';
  return (
    <span className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {channel}
    </span>
  );
}

function OpenTicketTable({
  rows,
}: {
  rows: { id: string; ticket_no: string; customer_name: string | null; subject: string; message?: string | null; priority: string; status: string; channel: string | null; opened_at?: string | null; closed_at?: string | null; chat_id?: string | null }[];
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
      <table className="w-full min-w-[820px] table-fixed text-sm jaad-register-table jaad-polish-tickets jaad-polish-name-2">
        <thead><tr className="bg-neutral-50 text-left text-[11px] uppercase text-neutral-500 dark:bg-neutral-800/60 dark:text-neutral-400">
          <th className="w-[11%] px-3 py-2.5">Ticket</th><th className="w-[16%] px-3 py-2.5">Customer</th><th className="w-[33%] px-3 py-2.5">Subject</th>
          <th className="w-[13%] px-3 py-2.5">Channel</th><th className="w-[13%] px-3 py-2.5">Priority</th><th className="w-[14%] px-3 py-2.5 text-right">Status</th>
        </tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t border-neutral-100 dark:border-neutral-800">
              <td className="px-3 py-2.5 font-mono">
                <TicketDetailsPopup ticket={t} />
              </td>
              <td className="px-3 py-2.5 text-neutral-700 dark:text-neutral-300">{t.customer_name}</td>
              <td className="px-3 py-2.5 text-neutral-700 dark:text-neutral-300"><div className="truncate font-medium" title={t.subject}>{t.subject}</div>{t.message && <div className="mt-0.5 truncate text-xs font-normal text-neutral-400" title={t.message}>{t.message}</div>}</td>
              <td className="px-3 py-2.5"><ChannelBadge channel={t.channel} /></td>
              <td className="px-3 py-2.5"><PrioritySwitch id={t.id} value={t.priority} /></td>
              <td className="px-3 py-2.5 text-right"><TicketStatusSwitch id={t.id} value={t.status} /></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-neutral-400">None</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function ResolvedTicketTable({
  rows,
}: {
  rows: { id: string; ticket_no: string; customer_name: string | null; subject: string; message?: string | null; status: string; channel: string | null; priority?: string; opened_at?: string | null; closed_at?: string | null; chat_id?: string | null }[];
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
      <table className="w-full min-w-[820px] table-fixed text-sm jaad-register-table jaad-polish-tickets jaad-polish-name-2">
        <thead><tr className="bg-neutral-50 text-left text-[11px] uppercase text-neutral-500 dark:bg-neutral-800/60 dark:text-neutral-400">
          <th className="w-[11%] px-3 py-2.5">Ticket</th><th className="w-[16%] px-3 py-2.5">Customer</th><th className="w-[33%] px-3 py-2.5">Subject</th>
          <th className="w-[13%] px-3 py-2.5">Channel</th><th className="w-[13%] px-3 py-2.5">Closed</th><th className="w-[14%] px-3 py-2.5 text-right">Status</th>
        </tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className="border-t border-neutral-100 dark:border-neutral-800">
              <td className="px-3 py-2.5 font-mono">
                <TicketDetailsPopup ticket={t} />
              </td>
              <td className="px-3 py-2.5 text-neutral-700 dark:text-neutral-300">{t.customer_name}</td>
              <td className="px-3 py-2.5 text-neutral-700 dark:text-neutral-300"><div className="truncate font-medium" title={t.subject}>{t.subject}</div>{t.message && <div className="mt-0.5 truncate text-xs font-normal text-neutral-400" title={t.message}>{t.message}</div>}</td>
              <td className="px-3 py-2.5"><ChannelBadge channel={t.channel} /></td>
              <td className="px-3 py-2.5 text-neutral-700 dark:text-neutral-300">
                {t.closed_at ? new Date(t.closed_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '\u2014'}
              </td>
              <td className="px-3 py-2.5 text-right"><TicketStatusSwitch id={t.id} value={t.status} /></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-neutral-400">None</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
