import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApplication } from "../../server.js";

async function startTestApp(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-platform-"));
  const app = createApplication({ dataDir, databasePath: path.join(dataDir, "test.sqlite"), backupDir: path.join(dataDir, "backups"), host: "127.0.0.1", port: 0, environment: "test" });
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
  assert.equal(app.context.storage.prepare("SELECT COUNT(*) AS count FROM platform_migrations").get().count, 3);
  const user = app.context.storage.prepare("SELECT password_hash FROM platform_users WHERE username = 'админ'").get();
  assert.equal(user.password_hash.includes("админ"), false);
});

test("administrators seed users can login and payroll follows the salary rules", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const adminLogin = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];
  const session = await adminLogin.json();
  const seedResponse = await fetch(`${baseUrl}/api/modules/administrators/overview?month=2026-07`, { headers: { cookie: adminCookie } });
  assert.equal(seedResponse.status, 200);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "1", password: "1" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const seeded = app.context.storage.prepare("SELECT COUNT(*) AS count FROM admin_staff_profiles").get();
  assert.equal(seeded.count, 3);

  const staff = app.context.storage.prepare("SELECT id FROM admin_staff_profiles ORDER BY id LIMIT 1").get();
  const headers = { cookie: adminCookie, "content-type": "application/json", "x-csrf-token": session.csrfToken };

  await fetch(`${baseUrl}/api/modules/administrators/payroll/settings`, { method: "PUT", headers, body: JSON.stringify({ month: "2026-07", clinicVisitPlan: 300, clinicLabRevenuePlan: 276000, fullShiftRate: 1000, halfShiftRate: 500 }) });
  for (let day = 1; day <= 10; day += 1) {
    const response = await fetch(`${baseUrl}/api/modules/administrators/schedule/day`, { method: "PUT", headers, body: JSON.stringify({ date: `2026-07-${String(day).padStart(2, "0")}`, shifts: [{ staffId: staff.id, shiftType: "full", note: "" }] }) });
    assert.equal(response.status, 200);
  }
  for (let day = 11; day <= 14; day += 1) {
    const response = await fetch(`${baseUrl}/api/modules/administrators/schedule/day`, { method: "PUT", headers, body: JSON.stringify({ date: `2026-07-${String(day).padStart(2, "0")}`, shifts: [{ staffId: staff.id, shiftType: "half", note: "" }] }) });
    assert.equal(response.status, 200);
  }
  const input = await fetch(`${baseUrl}/api/modules/administrators/payroll/input`, { method: "PUT", headers, body: JSON.stringify({ month: "2026-07", staffId: staff.id, checkedDialogs: 10, correctDialogs: 9, paidVisits: 307, labRevenue: 294000 }) });
  assert.equal(input.status, 200);

  const overview = await fetch(`${baseUrl}/api/modules/administrators/overview?month=2026-07`, { headers: { cookie } });
  assert.equal(overview.status, 200);
  const payroll = (await overview.json()).payroll.rows.find((row) => row.staffId === staff.id);
  assert.equal(payroll.shiftPay, 12000);
  assert.equal(payroll.dialogAward, 4000);
  assert.equal(payroll.visitAward, 4000);
  assert.equal(payroll.labAward, 3000);
  assert.equal(payroll.bonusAward, 5000);
  assert.equal(payroll.total, 28000);
});

test("login, CSRF, permissions and example CRUD work end to end", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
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

test("default super admin exists with full permissions", async (t) => {
  const { baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  assert.equal(login.status, 200);
  const session = await login.json();
  assert.equal(session.user.roleId, "admin");
  assert.ok(session.user.permissions.includes("platform.settings.manage"));
  assert.ok(session.user.permissions.includes("administrators.manage"));
  assert.ok(session.user.permissions.includes("administrators.integration"));
});

test("server permission check returns 403 for a restricted role", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const now = new Date().toISOString();
  app.context.storage.prepare("INSERT INTO platform_roles(id, name, created_at, updated_at) VALUES ('viewer', 'Viewer', ?, ?)").run(now, now);
  app.context.permissions.grant("viewer", ["example.view"]);
  const hash = app.context.storage.prepare("SELECT password_hash FROM platform_users WHERE username = 'админ'").get().password_hash;
  app.context.storage.prepare(`INSERT INTO platform_users(organization_id, role_id, username, full_name, password_hash, created_at, updated_at)
    VALUES (1, 'viewer', 'viewer', 'Viewer User', ?, ?, ?)` ).run(hash, now, now);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "viewer", password: "админ" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const response = await fetch(`${baseUrl}/api/modules/example/items`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken }, body: JSON.stringify({ title: "Forbidden" }) });
  assert.equal(response.status, 403);
});
