export const migration001 = {
  version: 1,
  name: "administrators",
  sql: `
    CREATE TABLE admin_staff_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform_user_id INTEGER NOT NULL UNIQUE REFERENCES platform_users(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT 'Администратор',
      renovatio_user_id TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX idx_admin_staff_active ON admin_staff_profiles(is_active, display_name);

    CREATE TABLE admin_schedule_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      work_date TEXT NOT NULL,
      staff_id INTEGER NOT NULL REFERENCES admin_staff_profiles(id) ON DELETE CASCADE,
      shift_type TEXT NOT NULL CHECK (shift_type IN ('full', 'half')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER REFERENCES platform_users(id),
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id),
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE (work_date, staff_id)
    );
    CREATE INDEX idx_admin_schedule_month ON admin_schedule_shifts(work_date, staff_id);

    CREATE TABLE admin_payroll_month_settings (
      month TEXT PRIMARY KEY,
      clinic_visit_plan REAL NOT NULL DEFAULT 900,
      clinic_lab_revenue_plan REAL NOT NULL DEFAULT 830000,
      full_shift_rate REAL NOT NULL DEFAULT 1000,
      half_shift_rate REAL NOT NULL DEFAULT 500,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id)
    );

    CREATE TABLE admin_payroll_inputs (
      month TEXT NOT NULL,
      staff_id INTEGER NOT NULL REFERENCES admin_staff_profiles(id) ON DELETE CASCADE,
      checked_dialogs INTEGER NOT NULL DEFAULT 10,
      correct_dialogs INTEGER NOT NULL DEFAULT 0,
      critical_violation INTEGER NOT NULL DEFAULT 0,
      paid_visits REAL NOT NULL DEFAULT 0,
      lab_revenue REAL NOT NULL DEFAULT 0,
      has_complaints INTEGER NOT NULL DEFAULT 0,
      upsell_violation INTEGER NOT NULL DEFAULT 0,
      medical_advice_violation INTEGER NOT NULL DEFAULT 0,
      data_error INTEGER NOT NULL DEFAULT 0,
      manipulation_violation INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id),
      PRIMARY KEY (month, staff_id)
    );

    CREATE TABLE admin_mis_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      base_url TEXT NOT NULL DEFAULT 'https://app.rnova.org/api/public',
      api_version TEXT NOT NULL DEFAULT '',
      api_key TEXT NOT NULL DEFAULT '',
      clinics_method TEXT NOT NULL DEFAULT 'getClinics',
      users_method TEXT NOT NULL DEFAULT 'getUsers',
      appointments_method TEXT NOT NULL DEFAULT 'getAppointments',
      payments_method TEXT NOT NULL DEFAULT 'getPayments',
      invoices_method TEXT NOT NULL DEFAULT 'getInvoices',
      services_method TEXT NOT NULL DEFAULT 'getServices',
      service_categories_method TEXT NOT NULL DEFAULT 'getServiceCategories',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id)
    );
  `
};
