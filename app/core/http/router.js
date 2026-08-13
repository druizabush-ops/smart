import { randomUUID } from "node:crypto";
import { forbidden, notFound, unauthorized } from "./errors.js";
import { json, sendError } from "./response.js";
import { log } from "../logger.js";

function compilePath(path) {
  const names = [];
  const source = path
    .split("/")
    .map((part) => {
      if (!part.startsWith(":")) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      names.push(part.slice(1));
      return "([^/]+)";
    })
    .join("/");
  return { regex: new RegExp(`^${source}/?$`), names };
}

export class Router {
  constructor({ auth, permissions, config }) {
    this.routes = [];
    this.auth = auth;
    this.permissions = permissions;
    this.config = config;
  }

  add(method, path, handler, options = {}) {
    this.routes.push({ method: method.toUpperCase(), path, handler, options, ...compilePath(path) });
  }

  get(path, handler, options) { this.add("GET", path, handler, options); }
  post(path, handler, options) { this.add("POST", path, handler, options); }
  put(path, handler, options) { this.add("PUT", path, handler, options); }
  delete(path, handler, options) { this.add("DELETE", path, handler, options); }

  async handle(req, res) {
    const requestId = req.headers["x-request-id"] || randomUUID();
    res.setHeader("x-request-id", requestId);
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const route = this.routes.find((item) => item.method === req.method && item.regex.test(url.pathname));
    if (!route) return false;

    try {
      const match = route.regex.exec(url.pathname);
      const params = Object.fromEntries(route.names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
      const session = this.auth.resolveSession(req);
      if (route.options.auth !== false && !session) throw unauthorized();
      if (route.options.permission && !this.permissions.has(session?.user, route.options.permission)) throw forbidden();
      if (route.options.anyPermission?.length
        && !route.options.anyPermission.some((permission) => this.permissions.has(session?.user, permission))) throw forbidden();
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) this.verifyMutation(req, session, route.options.auth !== false);

      const result = await route.handler({ req, res, url, params, session, requestId });
      if (!res.writableEnded && result !== undefined) json(res, 200, result);
    } catch (error) {
      if ((error?.status || 500) >= 500) log("error", "request_failed", { requestId, method: req.method, path: url.pathname, error: error?.stack || String(error) });
      if (!res.writableEnded) sendError(res, error, requestId);
    }
    return true;
  }

  verifyMutation(req, session, requiresAuth) {
    const origin = req.headers.origin;
    if (origin) {
      const expected = `${this.config.cookieSecure ? "https" : "http"}://${req.headers.host}`;
      if (origin !== expected) throw forbidden("Источник запроса не разрешен.");
    }
    if (requiresAuth && req.headers["x-csrf-token"] !== session?.csrfToken) {
      throw forbidden("Проверка CSRF не пройдена.");
    }
  }
}
