import { validationError } from "../../core/http/errors.js";

export function parseSettings(input, current = {}) {
  const baseUrl = String(input.baseUrl || current.baseUrl || "").trim().replace(/\/+$/, "");
  const apiVersion = String(input.apiVersion ?? current.apiVersion ?? "").trim().replace(/^\/+|\/+$/g, "");
  const usersMethod = String(input.usersMethod || current.usersMethod || "getUsers").trim();
  const providedKey = String(input.apiKey || "").trim();
  const apiKey = providedKey && providedKey !== "••••••••" ? providedKey : String(current.apiKey || "");
  if (!/^https:\/\//i.test(baseUrl)) throw validationError("Renovatio Base URL должен начинаться с https://.");
  if (!/^[a-zA-Z][a-zA-Z0-9_]{1,80}$/.test(usersMethod)) throw validationError("Название метода пользователей указано некорректно.");
  if (apiVersion.length > 40) throw validationError("Версия API слишком длинная.");
  if (apiKey.length > 500) throw validationError("API-ключ слишком длинный.");
  return { baseUrl, apiVersion, apiKey, usersMethod };
}

export function parseLink(input) {
  const employeeProfileId = Number(input.employeeProfileId);
  const externalUserId = String(input.externalUserId || "").trim();
  if (!Number.isInteger(employeeProfileId) || employeeProfileId <= 0) throw validationError("Некорректный ID сотрудника.");
  if (externalUserId.length > 120) throw validationError("Некорректный ID пользователя Renovatio.");
  return { employeeProfileId, externalUserId: externalUserId || null };
}
