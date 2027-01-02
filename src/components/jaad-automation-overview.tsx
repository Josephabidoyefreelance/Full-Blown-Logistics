import 'server-only';
import Link from 'next/link';
import { workspaceScope } from '@/lib/jaad-workspace-scope';

type Portal = 'internal' | 'customer';
type Reminder = { id:string; reference:string; subject:string; date:string; status:string };

function Rule({title, description, rows, unavailable, href}:{title:string;description:string;rows:Reminder[];unavailable:boolean;href:string}) {
  return <section className="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-semibold">{title}</h2><p className="mt-1 text-xs text-neutral-500">{description}</p></div>
      <Link href={href} className="rounded-md border px-3 py-2 text-xs font-semibold text-red-600">Open register</Link>
    </div>
    {unavailable ? <p role="alert" className="text-sm text-red-600">This rule could not be evaluated. Refresh to retry.</p> : rows.length === 0 ? <p className="rounded-md bg-neutral-100 p-4 text-sm dark:bg-neutral-800">No matching records.</p> :
      <div className="overflow-x-auto"><table className="jaad-register-table w-full text-left text-sm">
        <thead><tr><th className="p-3">Reference</th><th className="p-3">Customer</th><th className="p-3">Date</th><th className="p-3">Status</th></tr></thead>
        <tbody>{rows.map(r=><tr key={r.id} className="border-t border-neutral-200 dark:border-neutral-800"><td className="p-3 break-words">{r.reference}</td><td className="p-3 break-words">{r.subject}</td><td className="p-3">{r.date}</td><td className="p-3">{r.status}</td></tr>)}</tbody>
      </table><p className="mt-2 text-xs text-neutral-500">Showing up to 20 matching records.</p></div>}
  </section>;
}

// Read-only rules evaluated only on opening this page. No background polling,
// recipients, email quota consumption, mutations, or service-role access.
export default async function AutomationOverview({portal,base}:{portal:Portal;base:string}) {
  const [finance, shipments] = await Promise.all([workspaceScope(portal,'finance'),workspaceScope(portal,'shipments')]);
  if (!finance && !shipments) return <p role="alert">Automation is unavailable. Finance or shipment module access is required.</p>;
  const today = new Date().toISOString().slice(0,10);
  const end = new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  const [invoiceResult, shipmentResult] = await Promise.all([
    finance ? finance.db.from('invoices').select('id,invoice_no,customer_name,invoice_date,status').eq('company_id',finance.companyId).eq('status','Overdue').order('invoice_date',{ascending:true}).limit(20) : null,
    shipments ? shipments.db.from('bookings').select('id,tracking_no,customer_name,pickup_date,status').eq('company_id',shipments.companyId).in('status',['Pending','Assigned']).gte('pickup_date',today).lte('pickup_date',end).order('pickup_date',{ascending:true}).limit(20) : null,
  ]);
  return <div className="space-y-4">
    <header><h1 className="text-xl font-semibold">Automation</h1><p className="mt-1 text-sm text-neutral-500">Operational reminders for your workspace, automatically evaluated when this page opens.</p></header>
    {finance && <Rule title="Overdue invoice reminders" description="Invoices already marked overdue in your finance register." unavailable={Boolean(invoiceResult?.error)} href={base+'/finance?view=invoices'} rows={(invoiceResult?.data??[]).map(r=>({id:r.id,reference:r.invoice_no,subject:r.customer_name,date:r.invoice_date,status:r.status}))}/>}
    {shipments && <Rule title="Upcoming pickup reminders" description="Pending or assigned bookings with pickups in the next seven days (UTC dates)." unavailable={Boolean(shipmentResult?.error)} href={base+'/shipments'} rows={(shipmentResult?.data??[]).map(r=>({id:r.id,reference:r.tracking_no,subject:r.customer_name,date:r.pickup_date,status:r.status}))}/>}
    <p className="text-xs text-neutral-500">These rules do not send emails, perform background jobs, or modify your records.</p>
  </div>;
}
