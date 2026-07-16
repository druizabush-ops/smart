import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApplication } from "../../server.js";

async function startTestApp(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-platform-"));
  const app = createApplication({ dataDir, databasePath: path.join(dataDir, "test.sqlite"), backupDir: path.join(dataDir, "backups"), host: "127.0.0.1", port: 0, environment: "test" });
  app.context.platform.bootstrapAdmin({ username: "admin", fullName: "Test Administrator", password: "SmartCenter2026" });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => app.server.close(resolve));
    app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { app, baseUrl };
}

test("empty storage migrates and health endpoint responds", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ok");
  assert.equal(app.context.storage.prepare("SELECT COUNT(*) AS count FROM platform_migrations").get().count, 2);
  const user = app.context.storage.prepare("SELECT password_hash FROM platform_users WHERE username = 'admin'").get();
  assert.equal(user.password_hash.includes("SmartCenter2026"), false);
});

test("login, CSRF, permissions and example CRUD work end to end", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "SmartCenter2026" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();

  const denied = await fetch(`${baseUrl}/api/modules/example/items`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ title: "Test" }) });
  assert.equal(denied.status, 403);

  const created = await fetch(`${baseUrl}/api/modules/example/items`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken }, body: JSON.stringify({ title: "Test item", note: "Contract test" }) });
  assert.equal(created.status, 200);
  const id = (await created.json()).id;
  assert.ok(id > 0);

  const list = await fetch(`${baseUrl}/api/modules/example/items`, { headers: { cookie } });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).items.length, 1);
  assert.equal(app.context.storage.prepare("SELECT COUNT(*) AS count FROM platform_outbox").get().count, 1);
});

test("server permission check returns 403 for a restricted role", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const now = new Date().toISOString();
  app.context.storage.prepare("INSERT INTO platform_roles(id, name, created_at, updated_at) VALUES ('viewer', 'Viewer', ?, ?)").run(now, now);
  app.context.permissions.grant("viewer", ["example.view"]);
  const hash = app.context.storage.prepare("SELECT password_hash FROM platform_users WHERE username = 'admin'").get().password_hash;
  app.context.storage.prepare(`INSERT INTO platform_users(organization_id, role_id, username, full_name, password_hash, created_at, updated_at)
    VALUES (1, 'viewer', 'viewer', 'Viewer User', ?, ?, ?)` ).run(hash, now, now);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "viewer", password: "SmartCenter2026" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const response = await fetch(`${baseUrl}/api/modules/example/items`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken }, body: JSON.stringify({ title: "Forbidden" }) });
  assert.equal(response.status, 403);
});
