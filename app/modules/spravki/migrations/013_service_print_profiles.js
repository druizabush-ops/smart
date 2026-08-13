export const migration013 = {
  version: 13,
  name: "spravki_service_print_profiles",
  sql: `
    CREATE TABLE spravki_service_print_profiles (
      external_service_id TEXT NOT NULL,
      print_profile_id INTEGER NOT NULL REFERENCES spravki_print_profiles(id),
      is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      PRIMARY KEY (external_service_id, print_profile_id)
    );
    CREATE INDEX idx_spravki_service_print_profiles_default
      ON spravki_service_print_profiles(external_service_id, is_default DESC, print_profile_id);
    INSERT OR IGNORE INTO spravki_service_print_profiles(external_service_id,print_profile_id,is_default,created_at,created_by_user_id)
      SELECT external_id,(SELECT id FROM spravki_print_profiles WHERE profile_code='form003_hp_m402dn_a5_v1'),1,CURRENT_TIMESTAMP,1
      FROM spravki_mis_services
      WHERE lower(external_code) LIKE 'by_%' OR external_code LIKE 'ВУ_%';
  `
};
