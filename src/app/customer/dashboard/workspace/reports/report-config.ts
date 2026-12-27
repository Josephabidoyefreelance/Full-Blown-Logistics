import type { CustomerModule } from '@/lib/billing/plans';
export type Config = { table: string; columns: string[]; label: string; module: CustomerModule };

export const REPORTS: Record<string, Config> = {
  operational: { module: 'shipments', table: 'bookings', columns: ['tracking_no', 'customer_name', 'origin', 'destination', 'type', 'status', 'pickup_date', 'declared_value'], label: 'Shipment Operations Report' },
  financial: { module: 'finance', table: 'invoices', columns: ['invoice_no', 'customer_name', 'amount', 'status', 'invoice_date'], label: 'Financial Report' },
  hr: { module: 'hr', table: 'employees', columns: ['name', 'department', 'role_title', 'status'], label: 'HR & Careers Report' },
  fleet: { module: 'fleet', table: 'fleet_vehicles', columns: ['plate', 'type', 'status', 'next_service_date'], label: 'Fleet Management Report' },
  sales: { module: 'crm', table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'Sales Report' },
  crm: { module: 'crm', table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'CRM & Leads Report' },
  customers: { module: 'customers', table: 'customers', columns: ['id', 'name', 'contact', 'status'], label: 'Customer Management Report' },
  drivers: { module: 'drivers', table: 'drivers', columns: ['id', 'name', 'phone', 'status'], label: 'Driver Management Report' },
  warehouse: { module: 'warehouse', table: 'inventory_items', columns: ['id', 'sku', 'name', 'qty', 'reorder_level'], label: 'Warehouse & Inventory Report' },
};

export const STAFF_REPORT: Config = { module: 'reports', table: 'customer_team_members', label: 'Staff Access Report', columns: ['name','email','role','status','invited_at','accepted_at','status_changed_at','status_changed_by','removed_at','permitted_modules'] };
