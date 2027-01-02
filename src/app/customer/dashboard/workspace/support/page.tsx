import EmailPanel from './email-panel';
import JaadSupportPanel from './jaad-support-panel';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { redirectIfNotCustomerModule, getCustomerTenantContext } from '@/lib/customer-tenant';
import { PrioritySwitch, TicketStatusSwitch } from './switches';
import NewTicketForm from './new-ticket-form';
import JaadTeamsChat from '@/components/jaad-teams-chat';

export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; folder?: string }>;
}) {
  const { view: requestedView = 'tickets', folder } = await searchParams;
  const allowedViews = new Set(['jaad-support', 'tickets', 'teamchat', 'email']);
  if (!allowedViews.has(requestedView)) redirect('/customer/dashboard/workspace/support?view=tickets');
  const view = requestedView;
  // Company-wide chat does not confer ticket or other Support privileges.
  const tenant = view === 'teamchat'
    ? await getCustomerTenantContext()
    : await redirectIfNotCustomerModule('support');
  if (!tenant) redirect('/customer/dashboard?subscription=required');
  const supabase = await createClient();

  const emails = view === 'email' ? await supabase.from('support_emails').select('id,to_address,from_address,subject,body,status,direction,read,created_at,scheduled_at,attachments').eq('company_id',tenant.companyId).order('created_at',{ascending:false}).limit(500) : null;
  const tickets = view === 'tickets'
    ? await supabase.from('tickets').select('id, ticket_no, customer_name, subject, message, priority, status, channel, opened_at, closed_at').eq('company_id', tenant.companyId).order('opened_at', { ascending: false })
    : null;

  if (view === 'teamchat') {
    const { data: allowed, error } = await supabase.rpc('jaad_team_chat_can_access_company', { p_company_id: tenant.companyId });
    if (error || allowed !== true) return <p className="p-4 text-sm text-red-600">Teams Chat is unavailable for this account or subscription.</p>;
  }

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
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Contact JAAD Support, manage tickets and communicate with your team.</p>
      </div>

      {(['tickets', 'jaad-support', 'teamchat', 'email'] as string[]).includes(view) && (
        <div className="mb-4 flex shrink-0 gap-5 border-b border-neutral-200 text-sm font-semibold dark:border-neutral-800">
          <a href="/customer/dashboard/workspace/support?view=jaad-support" className={`pb-2 ${view === 'jaad-support' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Contact Chat Support</a>
          <a href="/customer/dashboard/workspace/support?view=tickets" className={`pb-2 ${view === 'tickets' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Tickets</a>
          <a href="/customer/dashboard/workspace/support?view=email" className={`pb-2 ${view === 'email' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Email</a>
          <a href="/customer/dashboard/workspace/support?view=teamchat" className={`pb-2 ${view === 'teamchat' ? 'border-b-2 border-red-600 text-neutral-900 dark:text-neutral-100' : 'text-neutral-500 dark:text-neutral-400'}`}>Teams Chat</a>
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

      {view === 'jaad-support' && <JaadSupportPanel key={tenant.companyId} companyId={tenant.companyId} companyName={tenant.companyName} companyBadge={tenant.isTrial ? 'trial' : ({basic: 'blue', standard: 'pink', business: 'purple', premium: 'gold'} as const)[tenant.planCode]} />}
      {view === 'email' && <div className="min-h-0 flex-1 overflow-y-auto">{emails?.error?<p role="alert">Email records unavailable.</p>:<EmailPanel emails={emails?.data??[]} initialCampaign={folder==='campaign'}/>}</div>}
      {view === 'teamchat' && (
        <JaadTeamsChat key={tenant.companyId} companyId={tenant.companyId} portal="customer" />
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
  rows: { id: string; ticket_no: string; customer_name: string | null; subject: string; message?: string | null; priority: string; status: string; channel: string | null }[];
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
              <td className="px-3 py-2.5 font-mono text-neutral-900 dark:text-neutral-100">{t.ticket_no}</td>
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
  rows: { id: string; ticket_no: string; customer_name: string | null; subject: string; message?: string | null; status: string; channel: string | null; closed_at?: string | null }[];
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
              <td className="px-3 py-2.5 font-mono text-neutral-900 dark:text-neutral-100">{t.ticket_no}</td>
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
