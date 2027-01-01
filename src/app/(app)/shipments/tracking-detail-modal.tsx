'use client';

import { useState, useRef } from 'react';
import StatusSwitch from './status-switch';

import RoadWaybill from './road-waybill';
import AirWaybill from './air-waybill';

type CargoItem = {
  id: string;
  description: string;
  quantity: string;
  gross_weight: string;
  unit: string;
  rate_class: string;
  chargeable_weight: string;
};

type Invoice = { id: string; invoice_no: string; status: string };

type Booking = {
  id: string;
  tracking_no: string;
  customer_name: string;
  origin: string;
  destination: string;
  type: string;
  status: string;
  pickup_date: string;
  declared_value: number;
  weight?: string | null;
  sender_name?: string | null;
  sender_address?: string | null;
  sender_email?: string | null;
  sender_phone?: string | null;
  sender_phone_2?: string | null;
  receiver_phone_2?: string | null;
  pickup_time?: string | null;
  delivery_date?: string | null;
  delivery_time?: string | null;
  public_intake_source?: string | null;
  requested_service?: string | null;
  notes?: string | null;
  receiver_name?: string | null;
  receiver_address?: string | null;
  receiver_phone?: string | null;
  vehicle_number?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  checked_by?: string | null;
  dispatched_by?: string | null;
  declared_value_customs?: string | null;
  insurance_amount?: number | null;
  freight_terms?: string | null;
};

const PAYMENT_STYLE: Record<string, string> = {
  Paid: 'bg-green-100 text-green-700',
  Overdue: 'bg-red-100 text-red-700',
  Pending: 'bg-amber-100 text-amber-700',
};

export default function TrackingDetailTrigger({
  booking,
  cargoItems,
  waybillButton = false,
}: {
  booking: Booking;
  cargoItems: CargoItem[];
  invoice: Invoice | null;
  waybillButton?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);

  async function printWaybill() {
    const source = printRef.current;
    if (!source) return;

    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '1px';
    frame.style.height = '1px';
    frame.style.border = '0';
    frame.style.opacity = '0';
    frame.setAttribute('aria-hidden', 'true');

    document.body.appendChild(frame);

    const target = frame.contentDocument;
    const win = frame.contentWindow;

    if (!target || !win) {
      frame.remove();
      return;
    }

    target.open();
    target.write('<!doctype html><html><head><title>Official Waybill</title></head><body></body></html>');
    target.close();

    const base = target.createElement('base');
    base.href = document.baseURI;
    target.head.appendChild(base);

    const styles = Array.from(
      document.querySelectorAll('style, link[rel="stylesheet"]')
    );

    const ready = styles.map((style) => {
      const copy = style.cloneNode(true) as HTMLElement;

      if (copy.tagName === 'LINK') {
        return new Promise<void>((resolve) => {
          copy.addEventListener('load', () => resolve(), { once: true });
          copy.addEventListener('error', () => resolve(), { once: true });
          target.head.appendChild(copy);
          setTimeout(resolve, 5000);
        });
      }

      target.head.appendChild(copy);
      return Promise.resolve();
    });

    const printStyle = target.createElement('style');

    printStyle.textContent = `
      @page { size: A4 portrait; margin: 12mm; }
      html, body {
        background: white !important;
        color: black !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        height: auto !important;
        overflow: visible !important;
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
      button, input, select, textarea,
      [data-no-print] {
        display: none !important;
      }
      table { width: 100%; border-collapse: collapse; }
      tr { break-inside: avoid; }
      img { max-width: 100%; }
    `;

    target.head.appendChild(printStyle);

    const copy = source.cloneNode(true) as HTMLElement;

    copy.style.maxHeight = 'none';
    copy.style.overflow = 'visible';
    copy.style.boxShadow = 'none';
    copy.style.padding = '0';

    target.body.appendChild(copy);

    await Promise.all(ready);

    await Promise.all(
      Array.from(target.images).map((img) => {
        img.loading = 'eager';
        return img.decode().catch(() => undefined);
      })
    );

    await target.fonts.ready;

    win.addEventListener('afterprint', () => frame.remove(), {
      once: true,
    });

    win.focus();
    win.print();
  }
  const isAir = booking.type === 'Air';

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={waybillButton
          ? 'w-full rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700'
          : 'truncate text-left font-mono text-red-600 hover:underline'}
      >
        {waybillButton ? "Generate Waybill" : booking.tracking_no}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-8"
          onClick={() => setOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl">
            <div className="mb-3 flex items-center justify-between rounded-xl bg-neutral-900 px-5 py-3 shadow-lg">
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm font-bold text-red-500">{booking.tracking_no}</span>
                <StatusSwitch id={booking.id} status={booking.status} />
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={printWaybill}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                >
                  Generate Waybill
                </button>
                <button onClick={() => setOpen(false)} className="text-sm text-neutral-400 hover:text-white">
                  Close
                </button>
              </div>
            </div>

            {booking.public_intake_source && <div className="mb-3 space-y-1 break-words rounded-xl bg-white p-4 text-sm text-neutral-900">
              <p className="font-semibold">Public booking request · {booking.public_intake_source}</p>
              <p>Requested service: {booking.requested_service || booking.type}</p>
              <p>Sender phone 1: {booking.sender_phone || '—'} · Phone 2: {booking.sender_phone_2 || '—'}</p>
              <p>Receiver phone 1: {booking.receiver_phone || '—'} · Phone 2: {booking.receiver_phone_2 || '—'}</p>
              <p>Pickup: {booking.pickup_date} {booking.pickup_time || ''} · Delivery: {booking.delivery_date || 'Not specified'} {booking.delivery_time || ''}</p>
              {booking.notes && <p className="whitespace-pre-wrap">Instructions: {booking.notes}</p>}
            </div>}
            <div ref={printRef} className="max-h-[75vh] overflow-y-auto rounded-xl bg-white p-8 shadow-2xl">
              {isAir ? (
                <AirWaybill booking={booking} cargoItems={cargoItems} />
              ) : (
                <RoadWaybill booking={booking} cargoItems={cargoItems} />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
