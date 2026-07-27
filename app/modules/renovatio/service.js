import { conflict, notFound } from "../../core/http/errors.js";
import { parseLink, parseSettings } from "./schema.js";

export class RenovatioService {
  constructor({ storage, repository, audit, events, platform }) {
    this.storage = storage;
    this.repository = repository;
    this.audit = audit;
    this.events = events;
    this.platform = platform;
  }

  overview() {
    const settings = this.repository.getSettings();
    const users = this.repository.listUsers();
    return {
      settings: { ...settings, apiKey: settings.apiKey ? "••••••••" : "", hasApiKey: Boolean(settings.apiKey) },
      users,
      links: this.repository.links(),
      summary: { users: users.length, activeUsers: users.filter((user) => !user.isDeleted).length, lastSyncAt: users[0]?.syncedAt || null }
    };
  }

  saveSettings(input, context) {
    const payload = parseSettings(input, this.repository.getSettings());
    this.repository.saveSettings(payload, context.user.id);
    this.audit.record({ actorUserId: context.user.id, action: "settings.updated", moduleId: "renovatio",
      entityType: "integration_settings", entityId: "renovatio", requestId: context.requestId });
  }

  async request(method, params = {}, options = {}) {
    const settings = this.repository.getSettings();
    if (!settings.apiKey) throw conflict("Сначала сохраните API-ключ Renovatio.");
    const cleanMethod = String(method || "").trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(cleanMethod)) throw conflict("Некорректный метод Renovatio.");
    const apiVersion = String(options.apiVersion ?? settings.apiVersion ?? "").trim().replace(/^\/+|\/+$/g, "");
    const url = [settings.baseUrl, apiVersion, cleanMethod].filter(Boolean).join("/");
    const body = new URLSearchParams({ api_key: settings.apiKey });
    for (const [key, value] of Object.entries(params || {})) {
      if (value === undefined || value === null || value === "") continue;
      body.set(key, String(value));
    }
    let response;
    try {
      response = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body,
        signal: AbortSignal.timeout(45000) });
    } catch (error) {
      throw conflict(`Не удалось подключиться к Renovatio: ${error.name === "TimeoutError" ? "превышено время ожидания" : "ошибка сети"}.`);
    }
    if (!response.ok) throw conflict(`Renovatio вернула HTTP ${response.status}.`);
    let payload;
    try { payload = await response.json(); } catch { throw conflict("Renovatio вернула ответ не в формате JSON."); }
    if (Number(payload?.error) !== 0) {
      const description = payload?.data?.desc || payload?.desc || "неизвестная ошибка API";
      if (/rate limit/i.test(String(description)) && !options.rateLimitRetried) {
        await wait(1100);
        return this.request(method, params, { ...options, rateLimitRetried: true });
      }
      throw conflict(`Renovatio: ${String(description).slice(0, 300)}.`);
    }
    return payload?.data;
  }

  async syncUsers(context) {
    const settings = this.repository.getSettings();
    const data = await this.request(settings.usersMethod, { show_all: "1" });
    if (!Array.isArray(data)) throw conflict("Renovatio вернула список пользователей не в ожидаемом формате.");
    const users = data.map(normalizeUser).filter((user) => user.externalUserId && user.name);
    this.storage.transaction((tx) => {
      this.repository.replaceUsers(users, tx);
      this.events.enqueue({ eventType: "renovatio.users.synced.v1", producer: "renovatio", actorUserId: context.user.id,
        organizationId: context.user.organization_id, entityId: "users", payload: { count: users.length } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "users.synced", moduleId: "renovatio",
      entityType: "remote_users", entityId: "all", details: { count: users.length }, requestId: context.requestId });
    return { count: users.length };
  }

  saveEmployeeLink(input, context) {
    const payload = parseLink(input);
    if (!this.platform.employeeProfileExists(payload.employeeProfileId)) throw notFound("Сотрудник не найден.");
    if (payload.externalUserId && !this.repository.getUser(payload.externalUserId)) throw notFound("Пользователь Renovatio не найден или удалён.");
    try {
      this.storage.transaction((tx) => {
        this.repository.saveLink(payload, context.user.id, tx);
        this.events.enqueue({ eventType: "renovatio.employee.linked.v1", producer: "renovatio", actorUserId: context.user.id,
          organizationId: context.user.organization_id, entityId: payload.employeeProfileId, payload: { externalUserId: payload.externalUserId } }, tx);
      });
    } catch (error) {
      if (String(error.message).includes("UNIQUE constraint failed: renovatio_employee_links.external_user_id")) {
        throw conflict("Этот пользователь Renovatio уже связан с другим сотрудником.");
      }
      throw error;
    }
    this.audit.record({ actorUserId: context.user.id, action: payload.externalUserId ? "employee.linked" : "employee.unlinked",
      moduleId: "renovatio", entityType: "employee_link", entityId: payload.employeeProfileId, requestId: context.requestId });
  }
}

function normalizeUser(item) {
  return {
    externalUserId: String(item?.id ?? "").trim(),
    name: String(item?.name ?? "").trim(),
    birthDate: nullable(item?.birth_date),
    phone: String(item?.phone ?? "").trim(),
    email: String(item?.email ?? "").trim(),
    roleTitles: array(item?.role_titles),
    professionTitles: array(item?.profession_titles),
    clinicTitles: array(item?.clinic_titles),
    isDeleted: flag(item?.is_deleted),
    raw: item
  };
}

function array(value) { return Array.isArray(value) ? value.map(String) : value ? [String(value)] : []; }
function nullable(value) { const clean = String(value ?? "").trim(); return clean || null; }
function flag(value) { return value === true || value === 1 || value === "1" ? 1 : 0; }
function wait(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }
