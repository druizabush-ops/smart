import { scryptSync } from "node:crypto";
import { conflict, notFound, validationError } from "./http/errors.js";
import { hashPassword, validatePassword } from "./auth/password.js";
import { sqlNow } from "./storage/database.js";

const CORE_PERMISSIONS = [
  { id: "platform.settings.view", label: "Просмотр настроек" },
  { id: "platform.settings.manage", label: "Изменение настроек" },
  { id: "platform.users.manage", label: "Управление пользователями" },
  { id: "platform.audit.view", label: "Просмотр аудита" },
  { id: "platform.backup.manage", label: "Резервное копирование" }
];

export class PlatformService {
  constructor({ storage, permissions, registry, audit }) {
    this.storage = storage;
    this.permissions = permissions;
    this.registry = registry;
    this.audit = audit;
  }

  allPermissions() {
    return [...CORE_PERMISSIONS, ...this.registry.permissions()];
  }

  seedAdminPermissions() {
    this.permissions.grant("admin", this.allPermissions().map((item) => item.id));
  }

  ensureDefaultSuperAdmin() {
    const now = sqlNow();
    const unit = this.storage.prepare("SELECT id FROM platform_units WHERE organization_id = 1 ORDER BY id LIMIT 1").get();
    const existing = this.storage.prepare("SELECT id FROM platform_users WHERE username = ? COLLATE NOCASE").get("админ");
    if (existing) {
      this.storage.prepare(`UPDATE platform_users SET role_id = 'admin', full_name = ?, is_blocked = 0,
        is_archived = 0, password_hash = ?, updated_at = ? WHERE id = ?`)
        .run("Основной супер админ", weakPasswordHash("админ"), now, existing.id);
      return Number(existing.id);
    }
    const result = this.storage.prepare(`INSERT INTO platform_users
      (organization_id, unit_id, role_id, username, full_name, password_hash, created_at, updated_at)
      VALUES (1, ?, 'admin', ?, ?, ?, ?, ?)`)
      .run(unit?.id || null, "админ", "Основной супер админ", weakPasswordHash("админ"), now, now);
    return Number(result.lastInsertRowid);
  }

  hasUsers() {
    return this.storage.prepare("SELECT COUNT(*) AS count FROM platform_users").get().count > 0;
  }

  ensureRole({ id, name, permissions = [] }) {
    const now = sqlNow();
    this.storage.prepare("INSERT OR IGNORE INTO platform_roles(id, name, is_system, created_at, updated_at) VALUES (?, ?, 0, ?, ?)")
      .run(id, name, now, now);
    if (permissions.length) this.permissions.grant(id, permissions);
  }

  ensureUserAccount({ username, fullName, roleId, password, allowWeakPassword = false }) {
    const existing = this.storage.prepare("SELECT id, username, full_name AS fullName FROM platform_users WHERE username = ? COLLATE NOCASE").get(username);
    if (existing) return existing;
    const role = this.storage.prepare("SELECT id FROM platform_roles WHERE id = ? AND is_archived = 0").get(roleId);
    if (!role) throw notFound("Р РѕР»СЊ РЅРµ РЅР°Р№РґРµРЅР°.");
    const now = sqlNow();
    const unit = this.storage.prepare("SELECT id FROM platform_units WHERE organization_id = 1 ORDER BY id LIMIT 1").get();
    const passwordHash = allowWeakPassword ? weakPasswordHash(password) : hashPassword(password);
    const result = this.storage.prepare(`INSERT INTO platform_users
      (organization_id, unit_id, role_id, username, full_name, password_hash, created_at, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)`)
      .run(unit?.id || null, role.id, username, fullName, passwordHash, now, now);
    return { id: Number(result.lastInsertRowid), username, fullName };
  }

  usersByIds(ids) {
    const clean = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!clean.length) return [];
    const placeholders = clean.map(() => "?").join(",");
    return this.storage.prepare(`SELECT id, username, full_name AS fullName FROM platform_users WHERE id IN (${placeholders})`).all(...clean);
  }

  employeeProfilesByUserIds(ids) {
    const clean = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
    if (!clean.length) return [];
    const placeholders = clean.map(() => "?").join(",");
    return this.storage.prepare(`SELECT id, user_id AS userId, full_name AS fullName
      FROM platform_employee_profiles WHERE user_id IN (${placeholders})`).all(...clean);
  }

  employeeProfileExists(id) {
    return Boolean(this.storage.prepare("SELECT id FROM platform_employee_profiles WHERE id = ?").get(Number(id)));
  }

  bootstrapAdmin({ username, fullName, password }) {
    if (this.storage.prepare("SELECT COUNT(*) AS count FROM platform_users").get().count > 0) throw conflict("Первый администратор уже создан.");
    const cleanUsername = String(username || "").trim();
    const cleanName = String(fullName || "").trim();
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(cleanUsername)) throw validationError("Логин должен содержать 3-64 латинских символа, цифры или ._-.");
    if (cleanName.length < 3) throw validationError("Укажите полное имя администратора.");
    validatePassword(password);
    const now = sqlNow();
    const unit = this.storage.prepare("SELECT id FROM platform_units WHERE organization_id = 1 ORDER BY id LIMIT 1").get();
    const result = this.storage.prepare(`INSERT INTO platform_users
      (organization_id, unit_id, role_id, username, full_name, password_hash, created_at, updated_at)
      VALUES (1, ?, 'admin', ?, ?, ?, ?, ?)`)
      .run(unit?.id || null, cleanUsername, cleanName, hashPassword(password), now, now);
    this.seedAdminPermissions();
    return Number(result.lastInsertRowid);
  }

  sessionView(session) {
    const organizationId = session.user.organizationId ?? session.user.organization_id;
    const organization = this.storage.prepare("SELECT * FROM platform_organizations WHERE id = ?").get(organizationId);
    return { ...session, organization: { id: organization.id, name: organization.name, legalName: organization.legal_name } };
  }

  adminOverview() {
    return {
      organization: this.storage.prepare("SELECT id, name, legal_name AS legalName, phone, email FROM platform_organizations WHERE id = 1").get(),
      units: this.storage.prepare("SELECT id, name, is_archived AS isArchived FROM platform_units ORDER BY name").all(),
      roles: this.storage.prepare("SELECT id, name, is_archived AS isArchived FROM platform_roles ORDER BY name").all().map((role) => ({
        ...role,
        permissions: this.storage.prepare("SELECT permission FROM platform_role_permissions WHERE role_id = ? ORDER BY permission").all(role.id).map((row) => row.permission)
      })),
      users: this.storage.prepare(`SELECT u.id, u.username, u.full_name AS fullName, u.role_id AS roleId, u.unit_id AS unitId,
        u.is_blocked AS isBlocked, u.is_archived AS isArchived FROM platform_users u ORDER BY u.full_name`).all(),
      employees: this.storage.prepare(`SELECT e.id, e.user_id AS userId, e.full_name AS fullName,
        e.birth_date AS birthDate, e.employment_start_date AS employmentStartDate, e.phone, e.email,
        e.updated_at AS updatedAt, e.version, u.username
        FROM platform_employee_profiles e JOIN platform_users u ON u.id = e.user_id
        WHERE e.organization_id = 1 ORDER BY e.full_name`).all(),
      permissions: this.allPermissions(),
      sidebarOrder: this.sidebarOrder(),
      migrations: this.storage.prepare("SELECT module_id AS moduleId, version, name, applied_at AS appliedAt FROM platform_migrations ORDER BY module_id, version").all(),
      audit: this.storage.prepare(`SELECT occurred_at AS occurredAt,action,module_id AS moduleId,
        entity_type AS entityType,entity_id AS entityId,details_json AS detailsJson
        FROM platform_audit_log ORDER BY id DESC LIMIT 30`).all().map((entry) => ({ ...entry,
        details: safeJson(entry.detailsJson, {}), detailsJson: undefined }))
    };
  }

  sidebarOrder() {
    const row = this.storage.prepare("SELECT value_json FROM platform_settings WHERE key = 'sidebar_order'").get();
    if (!row) return [];
    try { return JSON.parse(row.value_json); } catch { return []; }
  }

  moduleNavigation(user) {
    const index = new Map(this.sidebarOrder().map((id, position) => [id, position]));
    return this.registry.manifests()
      .filter((manifest) => this.permissions.has(user, manifest.requiredPermission))
      .map((manifest) => ({ ...manifest, badgeCount: this.registry.navigationBadge(manifest.id, user, {
        storage: this.storage, permissions: this.permissions, registry: this.registry, audit: this.audit, platform: this }) }))
      .sort((a, b) => (index.get(a.id) ?? a.nav.order ?? 1000) - (index.get(b.id) ?? b.nav.order ?? 1000));
  }

  saveSidebarOrder(input, actor, requestId) {
    const known = new Set(this.registry.manifests().map((manifest) => manifest.id));
    const order = [...new Set((input.order || []).map(String))];
    if (order.some((id) => !known.has(id))) throw validationError("Порядок содержит неизвестный модуль.");
    const now = sqlNow();
    this.storage.prepare(`INSERT INTO platform_settings(key, value_json, updated_at, updated_by_user_id)
      VALUES ('sidebar_order', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json,
      updated_at = excluded.updated_at, updated_by_user_id = excluded.updated_by_user_id`)
      .run(JSON.stringify(order), now, actor.id);
    this.audit.record({ actorUserId: actor.id, action: "sidebar_order.updated", moduleId: "platform", entityType: "setting", entityId: "sidebar_order", requestId });
  }

  updateOrganization(input, actor, requestId) {
    const name = String(input.name || "").trim();
    if (name.length < 2) throw validationError("Название организации обязательно.");
    this.storage.prepare("UPDATE platform_organizations SET name = ?, legal_name = ?, phone = ?, email = ?, updated_at = ? WHERE id = 1")
      .run(name, String(input.legalName || "").trim(), String(input.phone || "").trim(), String(input.email || "").trim(), sqlNow());
    this.audit.record({ actorUserId: actor.id, action: "organization.updated", moduleId: "platform", entityType: "organization", entityId: 1, requestId });
  }

  createUser(input, actor, requestId) {
    const username = String(input.username || "").trim();
    const fullName = String(input.fullName || "").trim();
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username) || fullName.length < 3) throw validationError("Проверьте логин и полное имя.");
    const role = this.storage.prepare("SELECT id FROM platform_roles WHERE id = ? AND is_archived = 0").get(input.roleId);
    if (!role) throw notFound("Роль не найдена.");
    try {
      const now = sqlNow();
      const result = this.storage.prepare(`INSERT INTO platform_users
        (organization_id, unit_id, role_id, username, full_name, password_hash, created_at, updated_at)
        VALUES (1, ?, ?, ?, ?, ?, ?, ?)`)
        .run(input.unitId || null, role.id, username, fullName, hashPassword(input.password), now, now);
      this.audit.record({ actorUserId: actor.id, action: "user.created", moduleId: "platform", entityType: "user", entityId: result.lastInsertRowid, requestId });
      return Number(result.lastInsertRowid);
    } catch (error) {
      if (String(error.message).includes("UNIQUE")) throw conflict("Пользователь с таким логином уже существует.");
      throw error;
    }
  }

  saveEmployee(input, actor, requestId, employeeId = null) {
    const payload = parseEmployee(input);
    const user = this.storage.prepare(`SELECT id, organization_id AS organizationId FROM platform_users
      WHERE id = ? AND is_archived = 0`).get(payload.userId);
    if (!user) throw notFound("Пользователь не найден.");
    if (Number(user.organizationId) !== Number(actor.organizationId ?? actor.organization_id)) throw notFound("Пользователь не найден.");
    const now = sqlNow();
    try {
      if (employeeId === null) {
        const result = this.storage.prepare(`INSERT INTO platform_employee_profiles
          (organization_id, user_id, full_name, birth_date, employment_start_date, phone, email,
           created_at, created_by_user_id, updated_at, updated_by_user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(user.organizationId, payload.userId, payload.fullName, payload.birthDate, payload.employmentStartDate,
            payload.phone, payload.email, now, actor.id, now, actor.id);
        employeeId = Number(result.lastInsertRowid);
        this.audit.record({ actorUserId: actor.id, action: "employee.created", moduleId: "platform", entityType: "employee", entityId: employeeId, requestId });
        return employeeId;
      }
      const id = positiveId(employeeId, "Некорректный ID сотрудника.");
      const result = this.storage.prepare(`UPDATE platform_employee_profiles SET user_id = ?, full_name = ?,
        birth_date = ?, employment_start_date = ?, phone = ?, email = ?, updated_at = ?,
        updated_by_user_id = ?, version = version + 1 WHERE id = ? AND organization_id = ?`)
        .run(payload.userId, payload.fullName, payload.birthDate, payload.employmentStartDate, payload.phone,
          payload.email, now, actor.id, id, user.organizationId);
      if (!Number(result.changes)) throw notFound("Сотрудник не найден.");
      this.audit.record({ actorUserId: actor.id, action: "employee.updated", moduleId: "platform", entityType: "employee", entityId: id, requestId });
      return id;
    } catch (error) {
      if (String(error.message).includes("UNIQUE constraint failed: platform_employee_profiles.user_id")) {
        throw conflict("К этому пользователю уже привязан сотрудник.");
      }
      throw error;
    }
  }
}

function parseEmployee(input) {
  const userId = positiveId(input.userId, "Выберите пользователя.");
  const fullName = String(input.fullName || "").trim().replace(/\s+/g, " ");
  const birthDate = cleanDate(input.birthDate, "Дата рождения", false);
  const employmentStartDate = cleanDate(input.employmentStartDate, "Дата начала работы", true);
  const phone = String(input.phone || "").trim();
  const email = String(input.email || "").trim().toLowerCase();
  if (fullName.length < 3 || fullName.length > 200) throw validationError("ФИО должно содержать от 3 до 200 символов.");
  if (birthDate && birthDate > new Date().toISOString().slice(0, 10)) throw validationError("Дата рождения не может быть в будущем.");
  if (phone.length > 40) throw validationError("Телефон слишком длинный.");
  if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw validationError("Укажите корректный email.");
  return { userId, fullName, birthDate, employmentStartDate, phone, email };
}

function positiveId(value, message) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw validationError(message);
  return id;
}

function cleanDate(value, label, required) {
  const clean = String(value || "").trim();
  if (!clean && !required) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) throw validationError(`${label}: укажите корректную дату.`);
  const date = new Date(`${clean}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== clean) throw validationError(`${label}: укажите корректную дату.`);
  return clean;
}

function weakPasswordHash(password) {
  const salt = Buffer.from("smart-admin-seed-1");
  const hash = scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}

function safeJson(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
}
