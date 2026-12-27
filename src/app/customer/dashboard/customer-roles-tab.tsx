'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type Role = {
  id: string;
  name: string;
  description: string;
  permitted_modules: string[];
};

const modules = [
  ['overview', 'Overview (legacy)'],
  ['customers', 'Customer Management'],
  ['fleet', 'Fleet Management'],
  ['drivers', 'Driver Management'],
  ['hr', 'HR and Careers'],
  ['clock-tracker', 'Clock Tracker'],
  ['calendar', 'Calendar'],
  ['ai-chat', 'AI Assistant'],
  ['dashboard', 'Dashboard'],
  ['crm', 'CRM'],
  ['warehouse', 'Warehouse'],
  ['reports', 'Reports'],
  ['chat', 'Team Chat'],
  ['inventory', 'Inventory'],
  ['leads', 'CRM and Leads'],
  ['shipments', 'Shipments'],
  ['track', 'Tracking'],
  ['invoices', 'Invoices'],
  ['notes', 'Notes'],
  ['report', 'Reports (legacy)'],
  ['support', 'Support'],
  ['profile', 'Profile'],
  ['calculator', 'Calculator'],
  ['utilities', 'Utilities'],
  ['finance', 'Finance'],
];

export default function CustomerRolesTab({
  customerId,
}: {
  customerId: string;
}) {
  const [roles, setRoles] = useState<Role[]>([]);
  const [editing, setEditing] = useState<Role | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  async function loadRoles() {
    setLoading(true);
    setError('');

    const { data, error } = await createClient().rpc(
      'jaad_get_customer_roles',
      { p_customer_id: customerId }
    );

    if (error) {
      setRoles([]);
      setError(error.message);
    } else {
      const candidates: Role[] = data ?? [];
      const shared: Role[] = [];
      let failed = false;
      const client = createClient();

      for (let i = 0; i < candidates.length; i += 10) {
        const batch = await Promise.all(
          candidates.slice(i, i + 10).map(async role => {
            const result = await client.rpc(
              'jaad_is_customer_custom_role',
              {
                p_customer_id: customerId,
                p_role_id: role.id,
              }
            );

            return { role, result };
          })
        );

        for (const { role, result } of batch) {
          if (result.error || typeof result.data !== 'boolean') {
            failed = true;
          } else if (result.data === false) {
            shared.push(role);
          }
        }

        if (failed) break;
      }

      if (failed) {
        setRoles([]);
        setError('Unable to verify company role ownership.');
      } else {
        setRoles(shared);
      }
    }

    setLoading(false);
  }

  useEffect(() => {
    void loadRoles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId]);

  async function saveRole() {
    if (!editing || saving) return;

    setSaving(true);
    setError('');

    try {
      const { error } = await createClient().rpc(
        'jaad_save_customer_role',
        {
          p_customer_id: customerId,
          p_role_id: editing.id || null,
          p_name: editing.name.trim(),
          p_description: editing.description,
          p_modules: editing.permitted_modules,
        }
      );

      if (error) throw error;

      setEditing(null);
      await loadRoles();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : (err as { message?: string })?.message
            || 'Unable to save role.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-5 text-neutral-900 dark:text-neutral-100">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">
            Roles and access
          </h2>
          <p className="text-sm text-neutral-500">
            Manage permissions for your company employees.
          </p>
        </div>

        <button
          disabled={loading || saving}
          onClick={() => {
            setError('');
            setEditing({
              id: '',
              name: '',
              description: '',
              permitted_modules: [],
            });
          }}
          className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white"
        >
          Add role
        </button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {loading ? (
        <p>Loading roles...</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-700">
          <table className="w-full text-left text-sm jaad-register-table">
            <thead className="bg-neutral-100 dark:bg-neutral-800">
              <tr>
                <th className="p-3">Role</th>
                <th className="p-3">Description</th>
                <th className="p-3">Permissions</th>
                <th className="p-3">Action</th>
              </tr>
            </thead>

            <tbody>
              {roles.map(role => (
                <tr
                  key={role.id}
                  className="border-t border-neutral-200 dark:border-neutral-700"
                >
                  <td className="p-3 font-medium">
                    {role.name}
                  </td>
                  <td className="p-3">
                    {role.description || '—'}
                  </td>
                  <td className="p-3">
                    {role.permitted_modules.length} modules
                  </td>
                  <td className="p-3">
                    <button
                      className="font-medium text-red-600"
                      onClick={() => {
                        setError('');
                        setEditing({
                          ...role,
                          permitted_modules: [
                            ...role.permitted_modules,
                          ],
                        });
                      }}
                    >
                      Edit access
                    </button>
                  </td>
                </tr>
              ))}

              {!roles.length && (
                <tr>
                  <td colSpan={4} className="p-5 text-center">
                    No roles available. Create a company role.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Edit company role"
            onSubmit={e => {
              e.preventDefault();
              void saveRole();
            }}
            className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-xl bg-white p-6 dark:bg-neutral-900"
          >
            <h3 className="text-lg font-semibold">
              {editing.id ? 'Edit role access' : 'Create role'}
            </h3>

            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}

            <label className="block text-sm">
              Role name
              <input
                required
                maxLength={100}
                disabled={saving}
                value={editing.name}
                onChange={e => setEditing({
                  ...editing,
                  name: e.target.value,
                })}
                className="mt-1 w-full rounded-lg border border-neutral-300 bg-transparent p-2 dark:border-neutral-700"
              />
            </label>

            <label className="block text-sm">
              Description
              <textarea
                maxLength={2000}
                disabled={saving}
                value={editing.description}
                onChange={e => setEditing({
                  ...editing,
                  description: e.target.value,
                })}
                className="mt-1 w-full rounded-lg border border-neutral-300 bg-transparent p-2 dark:border-neutral-700"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              {modules.map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer appearance-auto accent-red-600 [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed"
                    disabled={saving}
                    checked={editing.permitted_modules.includes(key)}
                    onChange={e => {
                      const selected = new Set(
                        editing.permitted_modules
                      );

                      if (e.target.checked) selected.add(key);
                      else selected.delete(key);

                      setEditing({
                        ...editing,
                        permitted_modules: Array.from(selected),
                      });
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>

            <p className="text-xs text-neutral-500">
              Permissions remain subject to your company's
              subscription and workspace access restrictions.
            </p>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(null)}
                className="rounded-lg border px-4 py-2"
              >
                Close
              </button>

              <button
                type="submit"
                disabled={saving || !editing.name.trim()}
                className="rounded-lg bg-red-600 px-4 py-2 text-white"
              >
                {saving ? 'Saving...' : 'Save role'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}