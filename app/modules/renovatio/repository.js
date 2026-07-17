import { sqlNow } from "../../core/storage/database.js";

export class RenovatioRepository {
  constructor(storage) { this.storage = storage; }

  getSettings() {
    return this.storage.prepare(`SELECT base_url AS baseUrl, api_version AS apiVersion, api_key AS apiKey,
      users_method AS usersMethod, updated_at AS updatedAt FROM renovatio_settings WHERE id = 1`).get();
  }

  saveSettings(input, actorId, tx = this.storage) {
    tx.prepare(`UPDATE renovatio_settings SET base_url = ?, api_version = ?, api_key = ?, users_method = ?,
      updated_at = ?, updated_by_user_id = ? WHERE id = 1`)
      .run(input.baseUrl, input.apiVersion, input.apiKey, input.usersMethod, sqlNow(), actorId);
  }

  listUsers() {
    return this.storage.prepare(`SELECT external_user_id AS externalUserId, name, birth_date AS birthDate,
      phone, email, role_titles_json AS roleTitlesJson, profession_titles_json AS professionTitlesJson,
      clinic_titles_json AS clinicTitlesJson, is_deleted AS isDeleted, synced_at AS syncedAt
      FROM renovatio_users ORDER BY is_deleted, name`).all().map(publicUser);
  }

  replaceUsers(users, tx = this.storage) {
    const syncedAt = sqlNow();
    const upsert = tx.prepare(`INSERT INTO renovatio_users
      (external_user_id, name, birth_date, phone, email, role_titles_json, profession_titles_json,
       clinic_titles_json, is_deleted, raw_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(external_user_id) DO UPDATE SET name = excluded.name, birth_date = excluded.birth_date,
      phone = excluded.phone, email = excluded.email, role_titles_json = excluded.role_titles_json,
      profession_titles_json = excluded.profession_titles_json, clinic_titles_json = excluded.clinic_titles_json,
      is_deleted = excluded.is_deleted, raw_json = excluded.raw_json, synced_at = excluded.synced_at`);
    for (const user of users) upsert.run(user.externalUserId, user.name, user.birthDate, user.phone, user.email,
      JSON.stringify(user.roleTitles), JSON.stringify(user.professionTitles), JSON.stringify(user.clinicTitles),
      user.isDeleted, JSON.stringify(user.raw), syncedAt);
  }

  links() {
    return this.storage.prepare(`SELECT l.employee_profile_id AS employeeProfileId, l.external_user_id AS externalUserId,
      u.name AS renovatioName FROM renovatio_employee_links l JOIN renovatio_users u ON u.external_user_id = l.external_user_id
      ORDER BY l.employee_profile_id`).all();
  }

  linksForEmployees(employeeProfileIds) {
    const ids = [...new Set(employeeProfileIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    return this.storage.prepare(`SELECT l.employee_profile_id AS employeeProfileId, l.external_user_id AS externalUserId,
      u.name AS renovatioName FROM renovatio_employee_links l JOIN renovatio_users u ON u.external_user_id = l.external_user_id
      WHERE l.employee_profile_id IN (${placeholders}) ORDER BY l.employee_profile_id`).all(...ids);
  }

  getUser(externalUserId) {
    return this.storage.prepare("SELECT external_user_id FROM renovatio_users WHERE external_user_id = ? AND is_deleted = 0").get(externalUserId);
  }

  saveLink(input, actorId, tx = this.storage) {
    if (!input.externalUserId) {
      tx.prepare("DELETE FROM renovatio_employee_links WHERE employee_profile_id = ?").run(input.employeeProfileId);
      return;
    }
    const now = sqlNow();
    tx.prepare(`INSERT INTO renovatio_employee_links
      (employee_profile_id, external_user_id, created_at, created_by_user_id, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(employee_profile_id) DO UPDATE SET external_user_id = excluded.external_user_id,
      updated_at = excluded.updated_at, updated_by_user_id = excluded.updated_by_user_id`)
      .run(input.employeeProfileId, input.externalUserId, now, actorId, now, actorId);
  }
}

function publicUser(row) {
  return { ...row, roleTitles: parseArray(row.roleTitlesJson), professionTitles: parseArray(row.professionTitlesJson),
    clinicTitles: parseArray(row.clinicTitlesJson), roleTitlesJson: undefined, professionTitlesJson: undefined, clinicTitlesJson: undefined };
}

function parseArray(value) { try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; } }
