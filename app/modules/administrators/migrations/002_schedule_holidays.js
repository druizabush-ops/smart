export const migration002 = {
  version: 2,
  name: "schedule_holidays",
  sql: `
    CREATE TABLE admin_schedule_holidays (
      work_date TEXT PRIMARY KEY,
      behavior TEXT NOT NULL DEFAULT 'pause' CHECK (behavior IN ('pause', 'consume')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER REFERENCES platform_users(id),
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id)
    );
    CREATE INDEX idx_admin_holidays_month ON admin_schedule_holidays(work_date);
  `
};
