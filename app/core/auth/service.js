import { createHash, randomBytes, randomUUID } from "node:crypto";
import { unauthorized } from "../http/errors.js";
import { sqlNow } from "../storage/database.js";
import { verifyPassword } from "./password.js";

const COOKIE_NAME = "smart_session";
const tokenHash = (token) => createHash("sha256").update(token).digest("hex");

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || "").split(";").map((item) => item.trim()).filter(Boolean).map((item) => {
    const index = item.indexOf("=");
    return [item.slice(0, index), decodeURIComponent(item.slice(index + 1))];
  }));
}

export class AuthService {
  constructor(storage, config, permissions) {
    this.storage = storage;
    this.config = config;
    this.permissions = permissions;
  }

  login(username, password) {
    const user = this.storage.prepare("SELECT * FROM platform_users WHERE username = ? COLLATE NOCASE AND is_blocked = 0 AND is_archived = 0").get(String(username || "").trim());
    if (!user || !verifyPassword(password, user.password_hash)) throw unauthorized("Неверный логин или пароль.");
    const token = randomBytes(32).toString("base64url");
    const csrfToken = randomBytes(24).toString("base64url");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.config.sessionHours * 3600_000).toISOString();
    this.storage.prepare("INSERT INTO platform_sessions(id, token_hash, csrf_token, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), tokenHash(token), csrfToken, user.id, now.toISOString(), expiresAt, now.toISOString());
    return { token, session: this.sessionPayload(user, csrfToken, expiresAt) };
  }

  resolveSession(req) {
    const token = cookies(req)[COOKIE_NAME];
    if (!token) return null;
    const now = sqlNow();
    const row = this.storage.prepare(`SELECT s.csrf_token, s.expires_at, u.*
      FROM platform_sessions s JOIN platform_users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_blocked = 0 AND u.is_archived = 0`).get(tokenHash(token), now);
    if (!row) return null;
    return { user: row, csrfToken: row.csrf_token, expiresAt: row.expires_at };
  }

  sessionPayload(user, csrfToken, expiresAt) {
    return {
      user: {
        id: user.id,
        username: user.username,
        fullName: user.full_name,
        roleId: user.role_id,
        unitId: user.unit_id,
        organizationId: user.organization_id,
        permissions: this.permissions.forUser(user)
      },
      csrfToken,
      expiresAt
    };
  }

  logout(req) {
    const token = cookies(req)[COOKIE_NAME];
    if (token) this.storage.prepare("DELETE FROM platform_sessions WHERE token_hash = ?").run(tokenHash(token));
  }

  setCookie(res, token) {
    const flags = [`${COOKIE_NAME}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${this.config.sessionHours * 3600}`];
    if (this.config.cookieSecure) flags.push("Secure");
    res.setHeader("set-cookie", flags.join("; "));
  }

  clearCookie(res) {
    res.setHeader("set-cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${this.config.cookieSecure ? "; Secure" : ""}`);
  }

  purgeExpired() {
    this.storage.prepare("DELETE FROM platform_sessions WHERE expires_at <= ?").run(sqlNow());
  }
}
