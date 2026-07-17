export const migration001 = {
  version: 1,
  name: "finances_cache",
  sql: `
    CREATE TABLE finances_payments (
      payment_key TEXT PRIMARY KEY,
      operation_date TEXT NOT NULL DEFAULT '',
      operation_date_raw TEXT NOT NULL DEFAULT '',
      value_minor INTEGER NOT NULL DEFAULT 0,
      operation_type INTEGER,
      operation_type_name TEXT NOT NULL DEFAULT '',
      income_type INTEGER,
      income_type_name TEXT NOT NULL DEFAULT '',
      invoice_number TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL DEFAULT '',
      patient_id TEXT NOT NULL DEFAULT '',
      patient_name TEXT NOT NULL DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT '',
      clinic_name TEXT NOT NULL DEFAULT '',
      clinic_inn TEXT NOT NULL DEFAULT '',
      is_company INTEGER NOT NULL DEFAULT 0 CHECK (is_company IN (0, 1)),
      is_online INTEGER NOT NULL DEFAULT 0 CHECK (is_online IN (0, 1)),
      no_check INTEGER NOT NULL DEFAULT 0 CHECK (no_check IN (0, 1)),
      author_id TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      device TEXT NOT NULL DEFAULT '',
      is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
      raw_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX idx_finances_payments_date ON finances_payments(operation_date);
    CREATE INDEX idx_finances_payments_invoice ON finances_payments(invoice_number);
    CREATE INDEX idx_finances_payments_patient ON finances_payments(patient_id, patient_name);
    CREATE INDEX idx_finances_payments_clinic ON finances_payments(clinic_id);
    CREATE INDEX idx_finances_payments_author ON finances_payments(author_id);

    CREATE TABLE finances_invoices (
      invoice_number TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL DEFAULT '',
      appointment_id TEXT NOT NULL DEFAULT '',
      invoice_date TEXT NOT NULL DEFAULT '',
      invoice_time TEXT NOT NULL DEFAULT '',
      value_minor INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT '',
      status_code INTEGER,
      patient_id TEXT NOT NULL DEFAULT '',
      patient_name TEXT NOT NULL DEFAULT '',
      patient_birth_date TEXT,
      patient_mobile TEXT NOT NULL DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT '',
      clinic_name TEXT NOT NULL DEFAULT '',
      company_id TEXT NOT NULL DEFAULT '',
      company_name TEXT NOT NULL DEFAULT '',
      author_id TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      payment_date_raw TEXT NOT NULL DEFAULT '',
      payment_type TEXT NOT NULL DEFAULT '',
      payment_type_name TEXT NOT NULL DEFAULT '',
      payment_is_online INTEGER NOT NULL DEFAULT 0 CHECK (payment_is_online IN (0, 1)),
      payment_no_check INTEGER NOT NULL DEFAULT 0 CHECK (payment_no_check IN (0, 1)),
      payment_patient_id TEXT NOT NULL DEFAULT '',
      services_count INTEGER NOT NULL DEFAULT 0,
      bonuses_written_off_minor INTEGER NOT NULL DEFAULT 0,
      bonuses_accrued_minor INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
      raw_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX idx_finances_invoices_date ON finances_invoices(invoice_date);
    CREATE INDEX idx_finances_invoices_appointment ON finances_invoices(appointment_id);
    CREATE INDEX idx_finances_invoices_patient ON finances_invoices(patient_id, patient_name);
    CREATE INDEX idx_finances_invoices_status ON finances_invoices(status_code);

    CREATE TABLE finances_invoice_services (
      service_key TEXT PRIMARY KEY,
      invoice_number TEXT NOT NULL,
      service_id TEXT NOT NULL DEFAULT '',
      appointment_id TEXT NOT NULL DEFAULT '',
      doctor_id TEXT NOT NULL DEFAULT '',
      clinic_id TEXT NOT NULL DEFAULT '',
      price_minor INTEGER NOT NULL DEFAULT 0,
      original_price_minor INTEGER NOT NULL DEFAULT 0,
      count_value TEXT NOT NULL DEFAULT '',
      discount_value TEXT NOT NULL DEFAULT '',
      discount_type TEXT NOT NULL DEFAULT '',
      value_minor INTEGER NOT NULL DEFAULT 0,
      tax TEXT NOT NULL DEFAULT '',
      comission_minor INTEGER NOT NULL DEFAULT 0,
      comission_type TEXT NOT NULL DEFAULT '',
      comission_value_minor INTEGER NOT NULL DEFAULT 0,
      agent TEXT NOT NULL DEFAULT '',
      program_id TEXT NOT NULL DEFAULT '',
      program_group_id TEXT NOT NULL DEFAULT '',
      recommendation_id TEXT NOT NULL DEFAULT '',
      provided_users_json TEXT NOT NULL DEFAULT '[]',
      is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
      raw_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX idx_finances_invoice_services_invoice ON finances_invoice_services(invoice_number);
    CREATE INDEX idx_finances_invoice_services_appointment ON finances_invoice_services(appointment_id);

    CREATE TABLE finances_payment_summaries (
      summary_key TEXT PRIMARY KEY,
      summary_date TEXT NOT NULL,
      clinic_id TEXT NOT NULL,
      clinic_name TEXT NOT NULL DEFAULT '',
      clinic_inn TEXT NOT NULL DEFAULT '',
      operation_type INTEGER NOT NULL,
      income_type INTEGER,
      value_minor INTEGER NOT NULL DEFAULT 0,
      raw_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX idx_finances_payment_summaries_date ON finances_payment_summaries(summary_date, clinic_id);

    CREATE TABLE finances_sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_type TEXT NOT NULL,
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      payments_count INTEGER NOT NULL DEFAULT 0,
      invoices_count INTEGER NOT NULL DEFAULT 0,
      services_count INTEGER NOT NULL DEFAULT 0,
      summaries_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL
    );
  `
};
