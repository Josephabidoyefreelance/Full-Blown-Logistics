export type CustomerOperationsModule = 'shipments' | 'fleet' | 'drivers';
export function customerOperationsPath(module: CustomerOperationsModule, query?: Record<string, string>) {
  const pathname = '/customer/dashboard/workspace/' + module;
  const search = query ? new URLSearchParams(query).toString() : '';
  return search ? pathname + '?' + search : pathname;
}
