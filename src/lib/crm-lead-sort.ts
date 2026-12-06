export const leadSortOptions = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['company-asc', 'Company name (A-Z)'],
  ['company-desc', 'Company name (Z-A)'],
  ['contact-asc', 'Contact name (A-Z)'],
  ['contact-desc', 'Contact name (Z-A)'],
  ['value-desc', 'Deal value (highest first)'],
  ['value-asc', 'Deal value (lowest first)'],
  ['priority', 'Priority (Hot to Cold)'],
  ['status', 'Lead status'],
  ['source', 'Lead source'],
  ['transport', 'Transport mode'],
] as const;

export function sortCrmLeads<T>(
  rows: T[],
  sort: string
): T[] {
  const text = (v: unknown) =>
    String(v ?? '').trim();

  const compare = (a: unknown, b: unknown) =>
    text(a).localeCompare(text(b), 'en', {
      sensitivity: 'base',
      numeric: true
    });

  const priority: Record<string, number> = {
    Hot: 0, Warm: 1, Cold: 2
  };

  const status: Record<string, number> = {
    New: 0, Contacted: 1, Qualified: 2,
    'Proposal Sent': 3, Won: 4, Lost: 5
  };

  return [...rows].sort((left, right) => {
    const a = left as Record<string, unknown>;
    const b = right as Record<string, unknown>;

    switch (sort) {
      case 'company-asc':
        return compare(a.company, b.company);
      case 'company-desc':
        return compare(b.company, a.company);
      case 'contact-asc':
        return compare(a.contact_name, b.contact_name);
      case 'contact-desc':
        return compare(b.contact_name, a.contact_name);
      case 'value-desc':
        return (Number(b.value) || 0) -
               (Number(a.value) || 0);
      case 'value-asc':
        return (Number(a.value) || 0) -
               (Number(b.value) || 0);
      case 'priority':
        return (priority[text(a.priority)] ?? 99) -
               (priority[text(b.priority)] ?? 99);
      case 'status':
        return (status[text(a.status)] ?? 99) -
               (status[text(b.status)] ?? 99);
      case 'source':
        return compare(a.source, b.source);
      case 'transport':
        return compare(a.transport_mode, b.transport_mode);
      case 'oldest':
        return compare(a.created_at, b.created_at);
      default:
        return 0;
    }
  });
}