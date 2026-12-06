'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

const CUSTOMIZATION_ENABLED = true;

const CUSTOM_MODULES = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'crm', label: 'CRM & Leads' },
  { key: 'customers', label: 'Customer Management' },
  { key: 'shipments', label: 'Shipment Operations' },
  { key: 'fleet', label: 'Fleet' },
  { key: 'drivers', label: 'Driver Management' },
  { key: 'warehouse', label: 'Warehouse' },
  { key: 'finance', label: 'Finance' },
  { key: 'hr', label: 'HR & Careers' },
  { key: 'support', label: 'Support' },
  { key: 'reports', label: 'Reports' },
  { key: 'ai-chat', label: 'AI Assistant' },
];

type Role = {
  id: string;
  name: string;
};

export default function EmployeeRoleEditor({
  userId,
  name,
  roles,
  assigned,
  disabled,
  customRoleIds,
  customModules,
  customizationDisabled,
}: {
  userId: string;
  name: string;
  roles: Role[];
  assigned: string[];
  disabled: boolean;
  customRoleIds: string[];
  customModules: string[];
  customizationDisabled: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>(assigned);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [modules, setModules] = useState<string[]>([]);
  const [keepExisting, setKeepExisting] = useState(true);

  const customBlocked = disabled || customizationDisabled;

  async function saveCustomAccess() {
    if (!CUSTOMIZATION_ENABLED || customBlocked || saving) return;

    setSaving(true);
    setError('');

    try {
      const db = createClient();
      const { error } = await db.rpc(
        'jaad_customize_internal_staff_access',
        {
          p_user_id: userId,
          p_modules: modules,
          p_keep_existing: keepExisting,
        }
      );

      if (error) {
        setError(error.message);
        return;
      }

      setCustomOpen(false);
      setOpen(false);
      router.refresh();
    } catch {
      setError('Unable to save individual access.');
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    if (disabled || saving || selected.length === 0) return;

    setSaving(true);
    setError('');

    try {
      const db = createClient();
      const { error } = await db.rpc(
        'jaad_set_internal_staff_roles',
        {
          p_user_id: userId,
          p_role_ids: Array.from(new Set([...selected, ...customRoleIds])),
        }
      );

      if (error) {
        setError(error.message);
        return;
      }

      setOpen(false);
      router.refresh();
    } catch {
      setError('Unable to save employee roles.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="font-semibold text-red-600 hover:underline dark:text-red-400"
        onClick={() => {
          setSelected([...assigned]);
          setCustomOpen(false);
          setModules([...customModules]);
          setKeepExisting(true);
          setError('');
          setOpen(true);
        }}
      >
        {name}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Employee role management"
            className="w-full max-h-[90vh] max-w-lg overflow-y-auto rounded-xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-xl dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
          >
            <h2 className="text-lg font-semibold">
              Manage employee roles
            </h2>

            <p className="mt-1 text-sm text-neutral-500">
              {name}
            </p>

            <div className="my-5 max-h-80 space-y-2 overflow-y-auto">
              {roles.map(role => (
                <label
                  key={role.id}
                  className="flex items-center gap-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(role.id)}
                    disabled={disabled || saving || customRoleIds.includes(role.id)}
                    onChange={event => {
                      const checked = event.target.checked;
                      setSelected(previous =>
                        checked
                          ? [...previous, role.id]
                          : previous.filter(id => id !== role.id)
                      );
                    }}
                  />
                  <span>
  {role.name}
  {customRoleIds.includes(role.id) && ' (Individual access)'}
</span>
                </label>
              ))}
            </div>

            {!customBlocked && (
              <div className="mb-4 space-y-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setCustomOpen(!customOpen);
                    setError('');
                  }}
                  className="font-semibold text-red-600"
                >
                  Customize Access
                </button>

                {customOpen && (
                  <div className="space-y-3">
                    {!CUSTOMIZATION_ENABLED && (
                      <p className="text-xs text-neutral-500">
                        Preview only. Individual access saving is not yet enabled.
                      </p>
                    )}

                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={keepExisting}
                        disabled={saving}
                        onChange={event => setKeepExisting(event.target.checked)}
                      />
                      Keep existing shared roles
                    </label>

                    <p className="text-xs text-neutral-500">
                      Unchecking this option replaces existing role assignments with individual access.
                    </p>

                    <div className="grid max-h-48 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                      {CUSTOM_MODULES.map(module => (
                        <label key={module.key} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={modules.includes(module.key)}
                            disabled={saving}
                            onChange={event => {
                              const checked = event.target.checked;
                              setModules(previous => checked
                                ? Array.from(new Set([...previous, module.key]))
                                : previous.filter(key => key !== module.key));
                            }}
                          />
                          {module.label}
                        </label>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={!CUSTOMIZATION_ENABLED || customBlocked || saving}
                      onClick={saveCustomAccess}
                      className="rounded-lg bg-red-600 px-4 py-2 text-sm text-white disabled:opacity-50"
                    >
                      Save individual access
                    </button>
                  </div>
                )}
              </div>
            )}

            {disabled && (
              <p className="mb-3 text-sm text-neutral-500">
                Role modification is unavailable for this account.
              </p>
            )}

            {selected.length === 0 && (
              <p className="mb-3 text-sm text-red-600">
                At least one internal role is required.
              </p>
            )}

            {error && (
              <p role="alert" className="mb-3 text-sm text-red-600">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setOpen(false)}
                className="rounded-lg border border-neutral-300 px-4 py-2 dark:border-neutral-700"
              >
                Close
              </button>

              <button
                type="button"
                disabled={disabled || saving || selected.length === 0}
                onClick={save}
                className="rounded-lg bg-red-600 px-4 py-2 text-white disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save roles'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}