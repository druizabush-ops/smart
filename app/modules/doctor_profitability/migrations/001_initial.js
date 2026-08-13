export const migration001={version:1,name:"initial",sql:`CREATE TABLE doctor_profitability_doctors (
  doctor_id TEXT PRIMARY KEY, doctor_name TEXT NOT NULL, rate_percent REAL NOT NULL DEFAULT 0 CHECK(rate_percent>=0 AND rate_percent<=100),
  is_visible INTEGER NOT NULL DEFAULT 1 CHECK(is_visible IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by_user_id INTEGER
);`};
