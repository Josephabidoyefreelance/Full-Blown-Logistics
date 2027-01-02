'use client';

import { useRef, useState, useTransition } from 'react';
import { createTicket, listTicketAssignees } from './actions';

export default function NewTicketForm({ triggerLabel = "+ New ticket", customerName = "", initialChannel = "Email", chatId }: { triggerLabel?: string; customerName?: string; initialChannel?: string; chatId?: string } = {}) {
  const [open, setOpen] = useState(false);
  const [members,setMembers]=useState<{id:string;name:string}[]>([]);
  const [staffLoading,setStaffLoading]=useState(false);
  const [staffError,setStaffError]=useState('');
  const [notice,setNotice]=useState('');
  function openForm(){
    setOpen(true);setNotice('');setStaffLoading(true);setStaffError('');setMembers([]);
    void listTicketAssignees().then(r=>{setMembers(r.members);setStaffError(r.error||'');}).catch(()=>setStaffError('Staff list unavailable.')).finally(()=>setStaffLoading(false));
  }
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <>
      <button
        onClick={openForm}
        className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
      >
        {triggerLabel}
      </button>

      {notice && <p role="status" className="text-xs text-amber-600">{notice}</p>}
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 px-4 py-6">
          <div className="my-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">New ticket</h2>
              <button
                onClick={() => setOpen(false)}
                className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              >
                ✕
              </button>
            </div>

            <p className="mb-3 text-xs text-neutral-400">The ticket number is generated automatically.</p>

            {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

            <form
              ref={formRef}
              action={(fd) => {
                setError(null);
                startTransition(async () => {
                  if (chatId) fd.set('chat_id', chatId);
                  const res = await createTicket(fd);
                  if (res?.error) {
                    setError(res.error);
                    return;
                  }
                  if(res?.warning)setNotice(res.warning);
                  formRef.current?.reset();
                  setOpen(false);
                });
              }}
              className="space-y-3"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-neutral-500">Customer</label>
                <input
                  name="customer_name"
                  defaultValue={customerName}
                  required
                  placeholder="Zenith Manufacturing"
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-red-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-neutral-500">Subject</label>
                <input
                  name="subject"
                  required
                  placeholder="Delivery address needs correction"
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-red-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-neutral-500">Message</label>
                <textarea
                  name="message"
                  required
                  rows={4}
                  placeholder="Describe the customer's issue or request..."
                  className="w-full resize-y rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-red-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-500">Channel</label>
                  <select
                    name="channel"
                    defaultValue={initialChannel}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-red-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  >
                    <option value="Email">Email</option>
                    <option value="Call">Call</option>
                    <option value="Live Chat">Live Chat</option>
                    <option value="SMS">SMS</option>
                    <option value="WhatsApp">WhatsApp</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-500">Priority</label>
                  <select
                    name="priority"
                    defaultValue="Normal"
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-red-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  >
                    <option value="Low">Low</option>
                    <option value="Normal">Normal</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-neutral-500">Assign to staff (optional)</label>
                <select name="assignee_id" disabled={staffLoading || Boolean(staffError)} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100">
                  <option value="">Unassigned</option>
                  {members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                {staffLoading && <p className="text-xs text-neutral-500">Loading staff…</p>}
                {staffError && <p className="text-xs text-amber-600">{staffError} You can still create an unassigned ticket.</p>}
              </div>
              <button
                type="submit"
                disabled={isPending}
                className="w-full rounded-lg bg-red-600 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isPending ? 'Creating...' : 'Create ticket'}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
