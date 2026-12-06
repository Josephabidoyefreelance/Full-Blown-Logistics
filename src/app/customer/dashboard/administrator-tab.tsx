'use client';
import CustomerRolesTab from './customer-roles-tab';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
type CompanyRole = {
    id: string;
    name: string;
    permitted_modules: string[];
  };

  type RoleAssignment = {
    membership_id: string;
    role_id: string;
    role_name: string;
  };

const CUSTOMIZATION_ENABLED = true;
const INVITE_COOLDOWN_SECONDS = 60;

const CUSTOM_MODULES = [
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
] as const;

const STATUS_OPTIONS = ['Active', 'Suspended'] as const;

type TeamMember = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  status: string;
  permitted_modules: string[];
  invited_at: string;
  accepted_at: string | null;
  status_changed_at: string | null;
  status_changed_by: string | null;
  removed_at: string | null;
};

function formatDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function csvEscape(value: string) {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function StaffAdministration({ customerId }: { customerId: string }) {
  const supabase = createClient();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ownerEmail, setOwnerEmail] = useState<string>('Account owner');

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [roles, setRoles] = useState<CompanyRole[]>([]);
  const [assignments, setAssignments] = useState<RoleAssignment[]>([]);
  const [rolesReady, setRolesReady] = useState(false);
  const [inviteRoleIds, setInviteRoleIds] = useState<string[]>([]);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [roleSaving, setRoleSaving] = useState(false);
  const [customRoles, setCustomRoles] = useState<CompanyRole[]>([]);
  const [customOpen, setCustomOpen] = useState(false);
  const [customModules, setCustomModules] = useState<string[]>([]);
  const [keepExisting, setKeepExisting] = useState(true);

  const [inviting, setInviting] = useState(false);

  const [savingId, setSavingId] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const resendLock = useRef(false);
  const cooldowns = useRef<Record<string, number>>({});
  const [cooldownClock, setCooldownClock] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();

      for (const key of Object.keys(cooldowns.current)) {
        if (cooldowns.current[key] <= now) {
          delete cooldowns.current[key];
        }
      }

      setCooldownClock(now);
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  function cooldownKey(email: string) {
    return `${customerId}:${email.trim().toLowerCase()}`;
  }

  function remainingCooldown(email: string) {
    return Math.max(
      0,
      Math.ceil(
        ((cooldowns.current[cooldownKey(email)] ?? 0) -
          cooldownClock) / 1000
      )
    );
  }

  function startInviteCooldown(email: string, seconds: number) {
    const now = Date.now();
    const key = cooldownKey(email);

    cooldowns.current[key] = Math.max(
      cooldowns.current[key] ?? 0,
      now + seconds * 1000
    );

    setCooldownClock(now);
  }

  useEffect(() => {
    fetchMembers();
    supabase.auth.getUser().then(({ data }) => {
      if (data.user?.email) setOwnerEmail(data.user.email);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function fetchMembers() {
    setLoading(true);
    const { data, error } = await supabase
      .from('customer_team_members')
      .select(
        'id, email, name, role, status, permitted_modules, invited_at, accepted_at, status_changed_at, status_changed_by, removed_at'
      )
      .eq('customer_id', customerId)
      .neq('status', 'Removed')
      .order('invited_at', { ascending: false });
    if (error) setError(error.message);
    setMembers(data ?? []);

    setRolesReady(false);

    const [roleResult, assignmentResult] = await Promise.all([
      supabase.rpc('jaad_get_customer_roles', {
        p_customer_id: customerId
      }),
      supabase.rpc('jaad_get_customer_staff_roles', {
        p_customer_id: customerId
      })
    ]);

    if (roleResult.error || assignmentResult.error) {
      setRoles([]);
      setAssignments([]);
      setError(
        roleResult.error?.message ||
        assignmentResult.error?.message ||
        'Unable to retrieve roles.'
      );
    } else {
      const candidates: CompanyRole[] = roleResult.data ?? [];
      const classified: { role: CompanyRole; custom: boolean }[] = [];
      let classificationFailed = false;

      for (let i = 0; i < candidates.length; i += 10) {
        const batch = await Promise.all(
          candidates.slice(i, i + 10).map(async role => {
            const result = await supabase.rpc(
              'jaad_is_customer_custom_role',
              {
                p_customer_id: customerId,
                p_role_id: role.id,
              }
            );

            if (result.error || typeof result.data !== 'boolean') {
              classificationFailed = true;
            }

            return { role, custom: result.data === true };
          })
        );
        classified.push(...batch);
        if (classificationFailed) break;
      }

      if (classificationFailed) {
        setRoles([]);
        setCustomRoles([]);
        setAssignments([]);
        setError('Unable to verify employee role ownership.');
      } else {
        setRoles(classified.filter(item => !item.custom).map(item => item.role));
        setCustomRoles(classified.filter(item => item.custom).map(item => item.role));
        setAssignments(assignmentResult.data ?? []);
        setRolesReady(true);
      }
    }

    setLoading(false);
  }

  function openRoleEditor(member: TeamMember) {
    if (!rolesReady) return;

    setError(null);
    setEditingMember(member);
    setCustomOpen(false);
    setKeepExisting(true);
    const assignedIds = assignments
      .filter(item => item.membership_id === member.id)
      .map(item => item.role_id);

    setCustomModules(Array.from(new Set(
      customRoles
        .filter(role => assignedIds.includes(role.id))
        .flatMap(role => role.permitted_modules ?? [])
    )));
    setSelectedRoles(
      assignments
        .filter(a => a.membership_id === member.id)
        .map(a => a.role_id)
    );
  }

  async function saveEmployeeRoles() {
    if (!editingMember || roleSaving || !rolesReady) return;

    setRoleSaving(true);
    setError(null);

    try {
      const { error } = await supabase.rpc(
        'jaad_set_customer_staff_roles',
        {
          p_customer_id: customerId,
          p_membership_id: editingMember.id,
          p_role_ids: Array.from(new Set([
            ...selectedRoles.filter(id => roles.some(role => role.id === id)),
            ...assignments
              .filter(item =>
                item.membership_id === editingMember.id &&
                customRoles.some(role => role.id === item.role_id)
              )
              .map(item => item.role_id),
          ]))
        }
      );

      if (error) {
        setError(error.message);
        return;
      }

      setEditingMember(null);
      setNotice('Employee roles updated successfully.');
      await fetchMembers();
    } finally {
      setRoleSaving(false);
    }
  }

  async function saveCustomAccess() {
    if (!CUSTOMIZATION_ENABLED || !editingMember || roleSaving || !rolesReady) return;

    setRoleSaving(true);
    setError(null);
    setNotice(null);

    try {
      const { error } = await supabase.rpc(
        'jaad_customize_customer_staff_access',
        {
          p_customer_id: customerId,
          p_membership_id: editingMember.id,
          p_modules: customModules,
          p_keep_existing: keepExisting,
        }
      );

      if (error) {
        setError(error.message);
        return;
      }

      setEditingMember(null);
      setNotice('Individual employee access updated successfully.');
      await fetchMembers();
    } finally {
      setRoleSaving(false);
    }
  }

  async function sendMagicLink(email: string) {
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${window.location.origin}/customer/login`,
        },
      });

      if (!error) {
        startInviteCooldown(email, INVITE_COOLDOWN_SECONDS);
      } else {
        const wait = error.message.match(/(\d+)\s*seconds?/i);

        if (wait) {
          startInviteCooldown(email, Number(wait[1]));
        } else if (
          error.status === 429 ||
          /rate.limit|too many requests/i.test(error.message)
        ) {
          startInviteCooldown(email, INVITE_COOLDOWN_SECONDS);
        }
      }

      return error;
    } catch {
      return {
        message: 'Unable to request the login email. Please try again later.',
      };
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (!email) {
      setError('Enter an email address.');
      return;
    }
    setError(null);
    setNotice(null);
    setInviting(true);

    if (!rolesReady || !inviteRoleIds.length ||
        inviteRoleIds.some(id => !roles.some(role => role.id === id)) ||
        inviteName.trim().length < 2) {
      setInviting(false);
      setError('Enter the full name and select at least one role.');
      return;
    }

    const { error: insertError } = await supabase.rpc(
      'jaad_invite_customer_staff_with_roles',
      {
        p_customer_id: customerId,
        p_name: inviteName.trim(),
        p_email: email,
        p_role_ids: inviteRoleIds
      }
    );

    if (insertError) {
      setInviting(false);
      setError(insertError.message);
      return;
    }

    const linkError = await sendMagicLink(email);
    setInviting(false);

    if (linkError) {
      setError(
        `Staff record was created, but the login email failed to send: ${linkError.message}. Use "Resend invite email" below once it appears in the list.`
      );
    } else {
      setNotice(`Invite email sent to ${email}. Staff must complete verified login and accept the invitation before accessing their assigned modules.`);
    }

    setInviteOpen(false);
    setInviteEmail('');
    setInviteName('');
    setInviteRoleIds([]);
    fetchMembers();
  }

  async function resendInvite(member: TeamMember) {
    if (
      resendLock.current ||
      inviting ||
      inviteOpen ||
      member.status !== 'Invited' ||
      member.accepted_at ||
      member.removed_at ||
      (cooldowns.current[cooldownKey(member.email)] ?? 0) > Date.now()
    ) return;

    resendLock.current = true;
    setResendingId(member.id);
    setError(null);
    setNotice(null);

    try {
      const { data: renewed, error: renewalError } =
        await supabase.rpc('jaad_renew_customer_staff_invite', {
          p_membership_id: member.id,
        });

      if (renewalError || renewed !== true) {
        setError('This invitation cannot be renewed.');
        return;
      }

      const err = await sendMagicLink(member.email);

      if (err) {
        setError(`Couldn't resend to ${member.email}: ${err.message}`);
      } else {
        setNotice(`Login email resend requested for ${member.email}.`);
      }
    } catch {
      setError('Unable to resend the invitation. Please try again.');
    } finally {
      resendLock.current = false;
      setResendingId(null);
    }
  }

  async function changeStatus(member: TeamMember, status: string) {
    setSavingId(member.id);
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('customer_team_members')
      .update({ status, status_changed_at: now, status_changed_by: ownerEmail })
      .eq('id', member.id);
    setSavingId(null);
    if (error) {
      setError(error.message);
      return;
    }
    setMembers((prev) =>
      prev.map((m) => (m.id === member.id ? { ...m, status, status_changed_at: now, status_changed_by: ownerEmail } : m))
    );
  }

  async function removeMember(member: TeamMember) {
    if (!confirm(`Remove ${member.email}? They will lose access immediately. This keeps their record for your files, it does not delete it.`)) return;
    setSavingId(member.id);
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('customer_team_members')
      .update({ status: 'Removed', removed_at: now, status_changed_at: now, status_changed_by: ownerEmail })
      .eq('id', member.id);
    setSavingId(null);
    if (error) {
      setError(error.message);
      return;
    }
    setMembers((prev) => prev.filter((m) => m.id !== member.id));
  }

  async function fetchFullHistoryForExport(): Promise<TeamMember[]> {
    const { data, error } = await supabase
      .from('customer_team_members')
      .select(
        'id, email, name, role, status, permitted_modules, invited_at, accepted_at, status_changed_at, status_changed_by, removed_at'
      )
      .eq('customer_id', customerId)
      .order('invited_at', { ascending: false });
    if (error) {
      setError(error.message);
      return [];
    }
    return data ?? [];
  }

  function reportHeader() {
    return `Staff access report\nGenerated by: ${ownerEmail}\nGenerated at: ${formatDate(new Date().toISOString())}\n`;
  }

  async function downloadCsv() {
    const all = await fetchFullHistoryForExport();
    const headers = [
      'Name',
      'Email',
      'Role',
      'Status',
      'Invited At',
      'Accepted At',
      'Status Changed At',
      'Status Changed By',
      'Removed At',
      'Permitted Modules',
    ];
    const rows = all.map((m) => [
      m.name ?? '',
      m.email,
      m.role,
      m.status,
      formatDate(m.invited_at) ?? '',
      formatDate(m.accepted_at) ?? '',
      formatDate(m.status_changed_at) ?? '',
      m.status_changed_by ?? '',
      formatDate(m.removed_at) ?? '',
      m.permitted_modules.join('; '),
    ]);

    const csv =
      `# ${reportHeader().replace(/\n/g, ' | ')}\n` +
      [headers, ...rows].map((r) => r.map((c) => csvEscape(String(c))).join(',')).join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `staff-access-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function printReport() {
    const all = await fetchFullHistoryForExport();
    const win = window.open('', '_blank');
    if (!win) return;

    const rowsHtml = all
      .map(
        (m) => `
      <tr>
        <td>${m.name ?? ''}</td>
        <td>${m.email}</td>
        <td>${m.role}</td>
        <td>${m.status}</td>
        <td>${formatDate(m.invited_at) ?? ''}</td>
        <td>${formatDate(m.accepted_at) ?? 'Not accepted'}</td>
        <td>${formatDate(m.status_changed_at) ?? ''}</td>
        <td>${m.status_changed_by ?? ''}</td>
        <td>${formatDate(m.removed_at) ?? ''}</td>
        <td>${m.permitted_modules.join(', ')}</td>
      </tr>`
      )
      .join('');

    win.document.write(`
      <html>
        <head>
          <title>Staff access report</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #111; }
            h1 { font-size: 18px; margin-bottom: 4px; }
            p { font-size: 12px; color: #555; margin: 2px 0; }
            table { border-collapse: collapse; width: 100%; margin-top: 16px; }
            th, td { border: 1px solid #ccc; padding: 6px 8px; font-size: 11px; text-align: left; }
            th { background: #f2f2f2; }
          </style>
        </head>
        <body>
          <h1>Staff access report</h1>
          <p>Generated by: ${ownerEmail}</p>
          <p>Generated at: ${formatDate(new Date().toISOString())}</p>
          <table>
            <thead>
              <tr>
                <th>Name</th><th>Email</th><th>Role</th><th>Status</th>
                <th>Invited At</th><th>Accepted At</th><th>Status Changed At</th>
                <th>Status Changed By</th><th>Removed At</th><th>Permitted Modules</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <script>window.onload = () => window.print();</script>
        </body>
      </html>
    `);
    win.document.close();
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="text-base font-bold text-[var(--text)]">User accounts</h3>
          <p className="text-[13px] text-[var(--subtext)]">
            Review assigned roles and control account access.
          </p>
        </div>
        <button
          disabled={!rolesReady || loading || inviting || resendingId !== null}
          onClick={() => {
            if (resendLock.current) return;
            setError(null);
            setNotice(null);
            setInviteOpen(true);
          }}
          className="rounded-sm bg-[#e5231b] px-5 py-2.5 text-[13px] font-bold text-white"
        >
          + Add user
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-[var(--error-border)] bg-[var(--error-bg)] p-3 text-[13px] text-[var(--error-text)]">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-md border border-[var(--success-border)] bg-[var(--success-bg)] p-3 text-[13px] text-[var(--success-text)]">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[var(--subtext)]">Loading team...</p>
      ) : members.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-8 text-center text-sm text-[var(--subtext)]">
          No team members yet. Invite your first one to get started.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-900">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-neutral-100 text-[11px] uppercase text-neutral-500 dark:bg-neutral-800">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Account status</th>
              </tr>
            </thead>

            <tbody>
              {members.map(member => (
                <tr key={member.id}
                    className="border-t border-neutral-200 dark:border-neutral-700">
                  <td className="px-4 py-3">
                    <button
                      disabled={!rolesReady || roleSaving}
                      onClick={() => openRoleEditor(member)}
                      className="font-semibold text-red-600 disabled:opacity-50">
                      {member.name || member.email}
                    </button>
                  </td>

                  <td className="px-4 py-3">
                    {member.email}
                  </td>

                  <td className="px-4 py-3">
                    {rolesReady
                      ? assignments
                          .filter(a => a.membership_id === member.id)
                          .map(a => customRoles.some(r => r.id === a.role_id) ? 'Customized Access' : a.role_name)
                          .join(', ') || 'Unassigned'
                      : 'Unavailable'}
                  </td>

                  <td className="px-4 py-3">
                    {formatDate(member.invited_at)}
                  </td>

                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className={
                        'rounded-full px-3 py-1 text-xs font-semibold ' +
                        (member.status === 'Active'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-neutral-100 text-neutral-700')
                      }>
                        {member.status}
                      </span>

                      {member.accepted_at ? (
                        <button
                          disabled={savingId === member.id}
                          onClick={() => changeStatus(
                            member,
                            member.status === 'Active'
                              ? 'Suspended' : 'Active'
                          )}
                          className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white">
                          {member.status === 'Active'
                            ? 'Suspend' : 'Activate'}
                        </button>
                      ) : (
                        <button
                          disabled={
                            resendingId !== null ||
                            inviting ||
                            inviteOpen ||
                            member.status !== 'Invited' ||
                            remainingCooldown(member.email) > 0
                          }
                          onClick={() => resendInvite(member)}
                          className="rounded-lg border px-3 py-2 text-xs disabled:opacity-50 disabled:cursor-not-allowed">
                          {resendingId === member.id
                            ? 'Sending...'
                            : remainingCooldown(member.email) > 0
                              ? `Resend in ${remainingCooldown(member.email)}s`
                              : 'Resend invite'}
                        </button>
                      )}

                      <button
                        disabled={savingId === member.id}
                        onClick={() => removeMember(member)}
                        className="rounded-lg border px-3 py-2 text-xs text-red-600">
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editingMember && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <section role="dialog" aria-modal="true"
            aria-label="Manage employee roles"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 text-neutral-900 shadow-xl dark:bg-neutral-900 dark:text-neutral-100">

            <h3 className="text-lg font-semibold">
              Manage employee roles
            </h3>

            <p className="mb-5 text-sm text-neutral-500">
              {editingMember.name || editingMember.email}
            </p>

            <div className="grid grid-cols-2 gap-3">
              {roles.map(role => (
                <label key={role.id}
                  className="flex items-center gap-2 rounded-lg border p-3 text-sm">
                  <input type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer appearance-auto accent-red-600 [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed"
                    disabled={roleSaving}
                    checked={selectedRoles.includes(role.id)}
                    onChange={e => {
                      const checked = e.target.checked;
                      setSelectedRoles(previous =>
                        checked
                          ? [...new Set([...previous, role.id])]
                          : previous.filter(id => id !== role.id)
                      );
                    }}
                  />
                  {role.name}
                </label>
              ))}
            </div>

            <p className="mt-4 text-xs text-neutral-500">
              Assigned roles combine their permissions.
              Edit shared permissions under Roles and access.
            </p>

            <div className="mt-5 rounded-lg border p-4">
              <button
                type="button"
                disabled={roleSaving}
                onClick={() => setCustomOpen(previous => !previous)}
                className="flex w-full items-center justify-between text-sm font-semibold"
              >
                Customize Access
                <span>{customOpen ? '-' : '+'}</span>
              </button>

              {customOpen && (
                <div className="mt-4 space-y-4">
                  <p className="text-xs text-neutral-500">
                    Set individual permissions for this employee.
                    Company subscription restrictions still apply.
                  </p>

                  <div className="grid grid-cols-2 gap-3">
                    {CUSTOM_MODULES.map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer appearance-auto accent-red-600 [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed"
                          disabled={roleSaving}
                          checked={customModules.includes(key)}
                          onChange={e => {
                            const checked = e.target.checked;
                            setCustomModules(previous =>
                              checked
                                ? Array.from(new Set([...previous, key]))
                                : previous.filter(item => item !== key)
                            );
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>

                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer appearance-auto accent-red-600 [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed"
                      disabled={roleSaving}
                      checked={keepExisting}
                      onChange={e => setKeepExisting(e.target.checked)}
                    />
                    Keep existing shared roles
                  </label>

                  <p className="text-xs text-neutral-500">
                    If unchecked, existing shared roles will be replaced.
                    Unsaved shared role selections are not included.
                  </p>

                  <button
                    type="button"
                    disabled={!CUSTOMIZATION_ENABLED || roleSaving || !rolesReady}
                    onClick={() => void saveCustomAccess()}
                    className="w-full rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {roleSaving ? 'Saving...' : 'Save individual access'}
                  </button>

                  {!CUSTOMIZATION_ENABLED && (
                    <p className="text-xs text-neutral-500">
                      Preview only. Activation follows validation.
                    </p>
                  )}
                </div>
              )}
            </div>

            {error && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                {error}
              </p>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <button
                disabled={roleSaving}
                onClick={() => setEditingMember(null)}
                className="rounded-lg border px-4 py-2 text-sm">
                Cancel
              </button>

              <button
                disabled={roleSaving}
                onClick={() => void saveEmployeeRoles()}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">
                {roleSaving ? 'Saving...' : 'Save roles'}
              </button>
            </div>
          </section>
        </div>
      )}

      <div className="mt-6 rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
        <h4 className="mb-1 text-sm font-bold text-[var(--text)]">Staff access report</h4>
        <p className="mb-3 text-[12px] text-[var(--subtext)]">
          Full record for your files, includes removed staff and every status change. Keep this for compliance or law enforcement requests.
        </p>
        <div className="flex gap-2">
          <button
            onClick={downloadCsv}
            className="rounded-sm border border-[var(--input-border)] px-4 py-2 text-[12px] font-semibold text-[var(--text)]"
          >
            Download CSV
          </button>
          <button
            onClick={printReport}
            className="rounded-sm border border-[var(--input-border)] px-4 py-2 text-[12px] font-semibold text-[var(--text)]"
          >
            Print / Save as PDF
          </button>
        </div>
      </div>

      {inviteOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-[3px]">
          <form
            onSubmit={handleInvite}
            className="my-auto w-full max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl border border-neutral-200 bg-white p-5 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 shadow-2xl sm:p-7"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--text)]">Invite staff</h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="text-[13px] font-semibold text-[var(--subtext)]">
                Close
              </button>
            </div>

            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-[var(--subtext)]">Email</label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full rounded-sm border border-[var(--input-border)] bg-[var(--input-bg)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[#e5231b]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-[var(--subtext)]">Name</label>
                <input
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="w-full rounded-sm border border-[var(--input-border)] bg-[var(--input-bg)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[#e5231b]"
                />
              </div>
            </div>

            <div className="mb-6">
              <h4 className="mb-3 text-sm font-semibold">
                Assign roles
              </h4>

              {!roles.length && (
                <p className="text-sm text-neutral-500">
                  Create a role under Roles and access first.
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                {roles.map(role => (
                  <label key={role.id}
                    className="flex items-center gap-2 rounded-lg border p-3 text-sm">
                    <input type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer appearance-auto accent-red-600 [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed"
                      disabled={inviting}
                      checked={inviteRoleIds.includes(role.id)}
                      onChange={e => {
                        const checked = e.target.checked;
                        setInviteRoleIds(previous =>
                          checked
                            ? [...new Set([...previous, role.id])]
                            : previous.filter(id => id !== role.id)
                        );
                      }}
                    />
                    {role.name}
                  </label>
                ))}
              </div>
            </div>

            {error && <p className="mb-3 text-sm text-[var(--error-text)]">{error}</p>}

            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-neutral-200 bg-white pt-4 dark:border-neutral-700 dark:bg-neutral-900">
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="rounded-sm border border-[var(--input-border)] px-4 py-2.5 text-[13px] font-semibold text-[var(--subtext)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={inviting || !rolesReady || !inviteRoleIds.length || inviteName.trim().length < 2}
                className="rounded-sm bg-[#e5231b] px-5 py-2.5 text-[13px] font-bold text-white disabled:opacity-60"
              >
                {inviting ? 'Sending...' : 'Send invite'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function AdministratorTab({ customerId }: { customerId: string }) {
  return <div className="space-y-6"><StaffAdministration customerId={customerId} /><CustomerRolesTab customerId={customerId} /></div>;
}