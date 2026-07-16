export const migration004 = {
  version: 4,
  name: "autofill_settings",
  sql: `
    CREATE TABLE admin_schedule_autofill_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      full_shift_run_days INTEGER NOT NULL DEFAULT 2 CHECK (full_shift_run_days BETWEEN 1 AND 7),
      half_shift_weekdays_json TEXT NOT NULL DEFAULT '[1,3,6]',
      staff_order_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id)
    );
    INSERT INTO admin_schedule_autofill_settings(id, full_shift_run_days, half_shift_weekdays_json, staff_order_json, updated_at)
      VALUES (1, 2, '[1,3,6]', '[]', CURRENT_TIMESTAMP);
  `
};
