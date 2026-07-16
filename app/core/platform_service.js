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
      permissions: this.allPermissions(),
      sidebarOrder: this.sidebarOrder(),
      migrations: this.storage.prepare("SELECT module_id AS moduleId, version, name, applied_at AS appliedAt FROM platform_migrations ORDER BY module_id, version").all(),
      audit: this.storage.prepare("SELECT occurred_at AS occurredAt, action, module_id AS moduleId, entity_type AS entityType, entity_id AS entityId FROM platform_audit_log ORDER BY id DESC LIMIT 30").all()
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
}
