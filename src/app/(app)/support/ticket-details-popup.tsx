'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createClient } from '@/lib/supabase/client';

type Ticket = {
  id: string;
  ticket_no: string;
  customer_name: string | null;
  subject: string;
  message?: string | null;
  priority?: string;
  status: string;
  channel: string | null;
  opened_at?: string | null;
  closed_at?: string | null;
  chat_id?: string | null;
};

type Conversation = {
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  messages?: {
    id: string;
    sender: string;
    message: string;
    created_at: string;
  }[];
};

function formatDate(value?: string | null) {
  return value
    ? new Date(value).toLocaleString('en-GB')
    : 'Not recorded';
}

export default function TicketDetailsPopup({
  ticket,
}: {
  ticket: Ticket;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [conversation, setConversation] =
    useState<Conversation | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const requestRef = useRef(0);

  function closePopup() {
    requestRef.current += 1;
    setOpen(false);
    setConversation(null);
    setLoading(false);
    setError(false);
    buttonRef.current?.focus();
  }

  function openPopup() {
    const request = ++requestRef.current;

    setConversation(null);
    setError(false);
    setLoading(Boolean(ticket.chat_id));
    setOpen(true);

    if (!ticket.chat_id) return;

    void (async () => {
      try {
        const supabase = createClient();

        const result = await supabase.rpc(
          'jaad_read_ticket_conversation',
          { p_ticket_id: ticket.id }
        );

        if (request !== requestRef.current) return;

        if (result.error) {
          setError(true);
        } else {
          setConversation(
            result.data as Conversation | null
          );
        }
      } catch {
        if (request === requestRef.current) {
          setError(true);
        }
      } finally {
        if (request === requestRef.current) {
          setLoading(false);
        }
      }
    })();
  }

  useEffect(() => {
    if (!open) return;

    const dialog = dialogRef.current;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [open]);

  const fields = [
    ['Customer', conversation?.customer_name || ticket.customer_name],
    ['Email', conversation?.customer_email],
    ['Phone', conversation?.customer_phone],
    ['Status', ticket.status],
    ['Priority', ticket.priority],
    ['Channel', ticket.channel],
    ['Opened', formatDate(ticket.opened_at)],
    ['Closed', formatDate(ticket.closed_at)],
  ];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={openPopup}
        className="font-semibold text-red-600 underline-offset-4 hover:underline dark:text-red-400"
        title="View ticket details"
      >
        {ticket.ticket_no}
      </button>

      {open && createPortal(
        <dialog
          ref={dialogRef}
          aria-label="Ticket details"
          onCancel={(event) => {
            event.preventDefault();
            closePopup();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closePopup();
            }
          }}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-xl border-0 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/50 dark:bg-neutral-900 dark:text-neutral-100"
        >
          <section onClick={(event) => event.stopPropagation()}>
            <header className="sticky top-0 z-10 flex items-center justify-between border-b border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
              <h2 className="text-lg font-semibold">
                {ticket.ticket_no}
              </h2>

              <button
                type="button"
                autoFocus
                onClick={closePopup}
                aria-label="Close ticket details"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-2xl text-neutral-500 hover:bg-neutral-100 hover:text-red-600 dark:hover:bg-neutral-800"
              >
                &times;
              </button>
            </header>

            <div className="space-y-5 p-5">
              <div className="grid grid-cols-1 gap-4 rounded-xl bg-neutral-50 p-4 text-sm sm:grid-cols-2 dark:bg-neutral-800">
                {fields.map(([label, value]) => (
                  <div key={label}>
                    <div className="mb-1 text-xs font-medium text-neutral-500">
                      {label}
                    </div>
                    <div className="break-words font-medium">
                      {value || (
                        loading &&
                        (label === 'Email' || label === 'Phone')
                          ? 'Loading...'
                          : 'Not recorded'
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  Subject
                </h3>
                <p className="break-words text-sm">
                  {ticket.subject}
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  Full message
                </h3>
                <div className="whitespace-pre-wrap break-words rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-700">
                  {ticket.message || 'No message recorded.'}
                </div>
              </div>

              <div>
                <h3 className="mb-3 text-sm font-semibold">
                  Conversation history
                </h3>

                {loading ? (
                  <p className="text-sm text-neutral-500">
                    Loading conversation...
                  </p>
                ) : error ? (
                  <p className="text-sm text-red-600">
                    Conversation history could not be loaded.
                  </p>
                ) : !conversation ? (
                  <p className="text-sm text-neutral-500">
                    No accessible linked conversation is recorded.
                  </p>
                ) : !conversation.messages?.length ? (
                  <p className="text-sm text-neutral-500">
                    No conversation messages recorded.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {conversation.messages.map((message) => (
                      <div
                        key={message.id}
                        className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"
                      >
                        <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs text-neutral-500">
                          <span className="font-semibold">
                            {message.sender === 'agent'
                              ? 'JAAD Support'
                              : conversation.customer_name || 'Customer'}
                          </span>
                          <span>
                            {formatDate(message.created_at)}
                          </span>
                        </div>
                        <div className="whitespace-pre-wrap break-words text-sm">
                          {message.message}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </dialog>,
        document.body
      )}
    </>
  );
}