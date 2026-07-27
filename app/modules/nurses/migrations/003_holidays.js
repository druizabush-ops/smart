export const migration003 = {
  version: 3,
  name: "holidays",
  sql: `
    CREATE TABLE nurses_schedule_holidays (
      work_date TEXT PRIMARY KEY,
      behavior TEXT NOT NULL DEFAULT 'pause' CHECK (behavior IN ('pause', 'consume')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER
    );
  `
};
