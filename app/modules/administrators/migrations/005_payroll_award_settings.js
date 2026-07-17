export const migration005 = {
  version: 5,
  name: "payroll_award_settings",
  sql: `
    ALTER TABLE admin_payroll_month_settings ADD COLUMN dialog_awards_json TEXT NOT NULL DEFAULT '[{"threshold":0,"award":0},{"threshold":70,"award":2000},{"threshold":90,"award":5000}]';
    ALTER TABLE admin_payroll_month_settings ADD COLUMN visit_awards_json TEXT NOT NULL DEFAULT '[{"threshold":0,"award":0},{"threshold":70,"award":2000},{"threshold":90,"award":3000},{"threshold":105,"award":5000}]';
    ALTER TABLE admin_payroll_month_settings ADD COLUMN finance_awards_json TEXT NOT NULL DEFAULT '[{"threshold":0,"award":0},{"threshold":70,"award":2000},{"threshold":90,"award":3000},{"threshold":105,"award":5000}]';
    ALTER TABLE admin_payroll_month_settings ADD COLUMN bonus_award REAL NOT NULL DEFAULT 5000;
    ALTER TABLE admin_payroll_month_settings ADD COLUMN finance_scope TEXT NOT NULL DEFAULT 'all';
    ALTER TABLE admin_payroll_month_settings ADD COLUMN finance_doctor_ids_json TEXT NOT NULL DEFAULT '[]';
  `
};
