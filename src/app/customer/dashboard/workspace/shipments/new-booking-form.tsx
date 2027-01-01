'use client';
import { MoneyInput, LocationInput, TransportSelect, WeightInput, Picker } from '@/components/jaad-operations-fields';

import { useCustomerWorkspaceMoney } from '@/components/customer-workspace-preferences';

import { useRef, useState, useTransition } from 'react';
import { createBooking } from './actions';

type CargoItem = {
  description: string;
  quantity: string;
  gross_weight: string;
  unit: string;
  rate_class: string;
  chargeable_weight: string;
};

const emptyItem = (): CargoItem => ({
  description: '',
  quantity: '',
  gross_weight: '',
  unit: '',
  rate_class: '',
  chargeable_weight: '',
});

export default function NewBookingForm() {
  const { format: nairaFmt, currency, taxRate } = useCustomerWorkspaceMoney();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<CargoItem[]>([emptyItem()]);
  const formRef = useRef<HTMLFormElement>(null);

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
      >
        + New booking
      </button>
    );
  }

  const inputClass =
    'w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100';
  const labelClass = 'mb-1 block text-xs font-semibold text-neutral-600 dark:text-neutral-400';
  const sectionLabel =
    'mb-2 text-xs font-bold uppercase tracking-wide text-neutral-500 dark:text-neutral-400';

  function updateItem(index: number, field: keyof CargoItem, value: string) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, [field]: value } : it)));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/50 p-4">
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault(); if(isPending)return;
          const fd = new FormData(event.currentTarget);
          setError(null);
          fd.set('cargo_items', JSON.stringify(items));
          startTransition(async () => {
            const res = await createBooking(fd);
            if (res?.error) {
              setError(res.error);
            } else {
              setOpen(false);
              formRef.current?.reset();
              setItems([emptyItem()]);
            }
          });
        }}
        className="flex w-full max-w-2xl max-h-[78dvh] flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-neutral-900"
      >
        <h3 className="shrink-0 border-b border-neutral-200 px-6 py-4 text-base font-semibold text-neutral-900 dark:border-neutral-700 dark:text-neutral-100">New booking</h3>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">

        <div className={sectionLabel}>Shipment</div>
        <label className={labelClass}>Customer name</label>
        <input name="customer_name" required className={`mb-3 ${inputClass}`} />

        <div className="mb-3 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Origin</label>
            <LocationInput name="origin" required className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Destination</label>
            <LocationInput name="destination" required className={inputClass} />
          </div>
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Type</label>
            <select name="type" className={inputClass}>
              <option>Road</option>
              <option>Haulage</option>
              <option>Air</option>
              <option>Sea</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Pickup date</label>
            <Picker type="date" name="pickup_date" required className={inputClass} />
          </div>
          <div><label className={labelClass}>Pickup time</label><Picker type="time" name="pickup_time" className={inputClass} /></div>
          <div><label className={labelClass}>Delivery date</label><Picker type="date" name="delivery_date" className={inputClass} /></div>
          <div><label className={labelClass}>Delivery time</label><Picker type="time" name="delivery_time" className={inputClass} />
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Weight</label>
            <WeightInput name="weight" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Declared value, {currency}</label>
            <MoneyInput name="declared_value" className={inputClass} />
          </div>

      <div className="space-y-2">
        <label
          htmlFor="freight_charge"
          className="text-sm font-medium"
        >
          Freight charge
        </label>
        <MoneyInput name="freight_charge" className={inputClass} placeholder="Enter shipment service charge" />
        <p className="text-xs text-muted-foreground">
          Amount charged for transportation in the shipment currency.
          Excludes the declared cargo value.
        </p>
      </div>

        </div>

        <div className={sectionLabel}>Sender (Consignor)</div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Name</label>
            <input name="sender_name" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Phone</label>
            <input name="sender_phone" className={inputClass} />
          </div>
        </div>
        <div className="mb-5 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Address</label>
            <input name="sender_address" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Email</label>
            <input name="sender_email" type="email" className={inputClass} />
          </div>
        </div>

        <div className={sectionLabel}>Receiver (Consignee)</div>
        <div className="mb-5 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Name</label>
            <input name="receiver_name" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Phone</label>
            <input name="receiver_phone" className={inputClass} />
          </div>
          <div className="col-span-2">
            <label className={labelClass}>Address</label>
            <input name="receiver_address" className={inputClass} />
          </div>
        </div>

        <div className={sectionLabel}>Cargo items</div>
        <div className="mb-2 space-y-2">
          {items.map((item, i) => (
            <div key={i} className="grid grid-cols-6 gap-1.5 rounded-lg border border-neutral-200 p-2 dark:border-neutral-700">
              <input
                placeholder="Description"
                value={item.description}
                onChange={(e) => updateItem(i, 'description', e.target.value)}
                className={`col-span-2 ${inputClass} px-2 py-1.5 text-xs`}
              />
              <input
                placeholder="Qty / pieces"
                value={item.quantity}
                onChange={(e) => updateItem(i, 'quantity', e.target.value)}
                className={`${inputClass} px-2 py-1.5 text-xs`}
              />
              <input
                placeholder="Gross weight"
                value={item.gross_weight}
                onChange={(e) => updateItem(i, 'gross_weight', e.target.value)}
                className={`${inputClass} px-2 py-1.5 text-xs`}
              />
              <input
                placeholder="Unit"
                value={item.unit}
                onChange={(e) => updateItem(i, 'unit', e.target.value)}
                className={`${inputClass} px-2 py-1.5 text-xs`}
              />
              <div className="flex gap-1">
                <input
                  placeholder="Rate class"
                  value={item.rate_class}
                  onChange={(e) => updateItem(i, 'rate_class', e.target.value)}
                  className={`${inputClass} px-2 py-1.5 text-xs`}
                />
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}
                    className="px-1 text-neutral-400 hover:text-red-600"
                  >
                    &times;
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setItems((prev) => [...prev, emptyItem()])}
          className="mb-5 text-xs font-semibold text-red-600 hover:underline"
        >
          + Add item
        </button>

        <div className={sectionLabel}>Transport</div>
        <div className="mb-5 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Vehicle number</label>
            <input name="vehicle_number" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Driver name</label>
            <input name="driver_name" className={inputClass} />
          </div>
          <div className="col-span-2">
            <label className={labelClass}>Driver phone</label>
            <input name="driver_phone" className={inputClass} />
          </div>
        </div>

        <div className={sectionLabel}>Customs and freight</div>
        <div className="mb-5 grid grid-cols-3 gap-2">
          <div>
            <label className={labelClass}>Declared value for customs</label>
            <input name="declared_value_customs" placeholder="e.g. NCV" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Insurance amount, {currency}</label>
            <MoneyInput name="insurance_amount" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Freight terms</label>
            <select name="freight_terms" className={inputClass}>
              <option>Prepaid</option>
              <option>Collect</option>
            </select>
          </div>
        </div>

        <div className={sectionLabel}>Office use</div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>Checked by</label>
            <input name="checked_by" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Dispatched by</label>
            <input name="dispatched_by" className={inputClass} />
          </div>
        </div>



        {error && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

        </div>
        <div className="shrink-0 flex justify-end gap-2 border-t border-neutral-200 bg-white px-6 py-4 dark:border-neutral-700 dark:bg-neutral-900">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isPending}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {isPending ? 'Creating...' : 'Create booking'}
          </button>
        </div>
      </form>
    </div>
  );
}
