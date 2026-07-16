export const migration003 = {
  version: 3,
  name: "staff_colors",
  sql: `
    ALTER TABLE admin_staff_profiles ADD COLUMN schedule_color TEXT NOT NULL DEFAULT '';
    UPDATE admin_staff_profiles SET schedule_color = CASE ((id - 1) % 8)
      WHEN 0 THEN '#2f80ed'
      WHEN 1 THEN '#9b51e0'
      WHEN 2 THEN '#f2994a'
      WHEN 3 THEN '#27ae60'
      WHEN 4 THEN '#eb5757'
      WHEN 5 THEN '#00a3a3'
      WHEN 6 THEN '#d14d91'
      ELSE '#6b7280'
    END;
  `
};
