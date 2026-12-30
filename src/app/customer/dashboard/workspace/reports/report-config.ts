import type { CustomerModule } from '@/lib/billing/plans';
export type Config = { table: string; columns: string[]; label: string; module: CustomerModule };

export const REPORTS: Record<string, Config> = {
  'operational': { module: 'shipments', table: 'bookings', columns: ['tracking_no', 'customer_name', 'origin', 'destination', 'type', 'status', 'pickup_date', 'declared_value'], label: 'Shipment Operations Report' },
  'financial': { module: 'finance', table: 'invoices', columns: ['invoice_no', 'customer_name', 'amount', 'tax_amount', 'total_amount', 'currency', 'status', 'invoice_date'], label: 'Invoices Report' },
  'expenses': { module: 'finance', table: 'expenses', columns: ['category', 'vendor', 'vendor_address', 'amount', 'currency', 'expense_date', 'status'], label: 'Expenses Report' },
  'payroll': { module: 'finance', table: 'employees', columns: ['name', 'role_title', 'gross_pay', 'deductions', 'currency'], label: 'Payroll Report' },
  'purchase-orders': { module: 'finance', table: 'purchase_orders', columns: ['po_no', 'supplier', 'category', 'description', 'total', 'currency', 'order_date', 'expected_date', 'status'], label: 'Purchase Orders Report' },
  'quotations': { module: 'finance', table: 'quotations', columns: ['ref', 'customer_name', 'route', 'mode', 'amount', 'currency', 'quote_date', 'valid_until', 'status'], label: 'Quotations Report' },
  'hr': { module: 'hr', table: 'employees', columns: ['name', 'department', 'role_title', 'status'], label: 'Human Resources Report' },
  'leave': { module: 'hr', table: 'leave_requests', columns: ['employee_name', 'leave_type', 'from_date', 'to_date', 'status', 'requested_on'], label: 'Staff Leave Report' },
  'fleet': { module: 'fleet', table: 'fleet_vehicles', columns: ['plate', 'type', 'status', 'next_service_date'], label: 'Fleet Management Report' },
  'maintenance': { module: 'fleet', table: 'fleet_maintenance', columns: ['vehicle_id', 'description', 'cost', 'currency', 'service_date', 'status'], label: 'Fleet Maintenance Report' },
  'insurance': { module: 'fleet', table: 'fleet_insurance', columns: ['vehicle_id', 'insurer', 'policy_number', 'coverage_type', 'premium', 'currency', 'start_date', 'insured_date', 'expiry_date'], label: 'Fleet Insurance Report' },
  'sales': { module: 'crm', table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'Sales Report' },
  'crm': { module: 'crm', table: 'leads', columns: ['company', 'contact_name', 'priority', 'status', 'value'], label: 'CRM & Leads Report' },
  'customers': { module: 'customers', table: 'customers', columns: ['name', 'type', 'contact', 'status', 'credit_limit', 'balance', 'currency'], label: 'Customer Management Report' },
  'drivers': { module: 'drivers', table: 'drivers', columns: ['name', 'license_no', 'license_expiry', 'status', 'trips_completed', 'phone'], label: 'Driver Management Report' },
  'warehouse': { module: 'warehouse', table: 'inventory_items', columns: ['sku', 'name', 'qty', 'reorder_level', 'location', 'storage_type'], label: 'Warehouse & Inventory Report' },
  'manifests': { module: 'shipments', table: 'manifests', columns: ['manifest_no', 'driver_name', 'vehicle_number', 'route', 'manifest_date'], label: 'Shipment Manifests Report' },
  'deliveries': { module: 'shipments', table: 'proof_of_delivery', columns: ['booking_id', 'received_by', 'delivered_at', 'status'], label: 'Proof of Delivery Report' },
  'returns': { module: 'shipments', table: 'returns', columns: ['booking_id', 'reason', 'status', 'created_at'], label: 'Shipment Returns Report' },
  'clock': { module: 'clock-tracker', table: 'clock_entries', columns: ['user_name', 'clock_in', 'clock_out', 'paused_at', 'paused_seconds', 'idle_seconds', 'notes'], label: 'Clock Tracker Report' },
  'packages': { module: 'reports', table: 'company_subscriptions', columns: ['plan_code', 'status', 'current_period_end'], label: 'Subscription Package Report' },
};

export const STAFF_REPORT: Config = { module: 'reports', table: 'customer_team_members', label: 'Staff Access Report', columns: ['name','email','role','status','invited_at','accepted_at','status_changed_at','status_changed_by','removed_at','permitted_modules'] };
