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
  assert.equal(app.context.storage.prepare("SELECT COUNT(*) AS count FROM platform_migrations").get().count, 21);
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
  assert.equal(payroll.dialogAward, 5000);
  assert.equal(payroll.visitAward, 3000);
  assert.equal(payroll.labAward, 5000);
  assert.equal(payroll.bonusAward, 5000);
  assert.equal(payroll.total, 30000);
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
  assert.ok(session.user.permissions.includes("renovatio.manage"));
  assert.ok(session.user.permissions.includes("renovatio.link"));
  assert.ok(session.user.permissions.includes("visits.sync"));
  assert.ok(session.user.permissions.includes("finances.sync"));
});

test("employee profile is linked to exactly one platform user", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const user = app.context.storage.prepare("SELECT id FROM platform_users WHERE username = '1'").get();
  const headers = { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken };
  const longEmployeeName = "Очень длинное ФИО сотрудника ".padEnd(180, "А");
  const payload = { userId: user.id, fullName: longEmployeeName, birthDate: "1990-05-12", employmentStartDate: "2026-07-01", phone: "+7 900 000-00-00", email: "ivanov@example.com" };

  const created = await fetch(`${baseUrl}/api/admin/employees`, { method: "POST", headers, body: JSON.stringify(payload) });
  assert.equal(created.status, 200);
  const id = (await created.json()).id;
  const overview = await fetch(`${baseUrl}/api/admin`, { headers: { cookie } });
  const employee = (await overview.json()).employees.find((item) => item.id === id);
  assert.equal(employee.username, "1");
  assert.equal(employee.fullName, payload.fullName);
  assert.equal(employee.email, payload.email);

  const administrators = await fetch(`${baseUrl}/api/modules/administrators/overview?month=2026-07`, { headers: { cookie } });
  const linkedAdministrator = (await administrators.json()).staff.find((item) => item.platformUserId === user.id);
  assert.equal(linkedAdministrator.displayName, payload.fullName);
  assert.equal(linkedAdministrator.employeeLinked, true);
  const staffUpdate = await fetch(`${baseUrl}/api/modules/administrators/staff/${linkedAdministrator.id}`, { method: "PUT", headers,
    body: JSON.stringify({ displayName: linkedAdministrator.displayName, renovatioUserId: "renovatio-1", scheduleColor: linkedAdministrator.scheduleColor, isActive: true }) });
  assert.equal(staffUpdate.status, 200);

  const duplicate = await fetch(`${baseUrl}/api/admin/employees`, { method: "POST", headers, body: JSON.stringify(payload) });
  assert.equal(duplicate.status, 409);

  const updated = await fetch(`${baseUrl}/api/admin/employees/${id}`, { method: "PUT", headers, body: JSON.stringify({ ...payload, phone: "+7 901 111-11-11" }) });
  assert.equal(updated.status, 200);
  assert.equal(app.context.storage.prepare("SELECT phone FROM platform_employee_profiles WHERE id = ?").get(id).phone, "+7 901 111-11-11");
});

test("administrator schedule autofill continues 2/2 rotation and respects holidays", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const headers = { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken };
  const staff = app.context.storage.prepare("SELECT id FROM admin_staff_profiles ORDER BY id").all();
  const colors = app.context.storage.prepare("SELECT schedule_color AS color FROM admin_staff_profiles ORDER BY id").all().map((item) => item.color);
  assert.equal(new Set(colors).size, staff.length);

  for (const date of ["2026-12-30", "2026-12-31"]) {
    const response = await fetch(`${baseUrl}/api/modules/administrators/schedule/day`, { method: "PUT", headers,
      body: JSON.stringify({ date, shifts: [{ staffId: staff[0].id, shiftType: "full", note: "" }] }) });
    assert.equal(response.status, 200);
  }
  const holiday = await fetch(`${baseUrl}/api/modules/administrators/schedule/holiday`, { method: "PUT", headers,
    body: JSON.stringify({ date: "2027-01-03", isHoliday: true, behavior: "pause", note: "Праздник" }) });
  assert.equal(holiday.status, 200);
  const filled = await fetch(`${baseUrl}/api/modules/administrators/schedule/autofill`, { method: "POST", headers,
    body: JSON.stringify({ month: "2027-01", holidays: [{ date: "2027-01-03", behavior: "pause" }] }) });
  assert.equal(filled.status, 200);

  const rows = app.context.storage.prepare(`SELECT work_date AS workDate, staff_id AS staffId FROM admin_schedule_shifts
    WHERE work_date BETWEEN '2027-01-01' AND '2027-01-05' AND shift_type = 'full' ORDER BY work_date`).all();
  assert.deepEqual(rows.map((row) => [row.workDate, row.staffId]), [
    ["2027-01-01", staff[1].id], ["2027-01-02", staff[1].id],
    ["2027-01-04", staff[2].id], ["2027-01-05", staff[2].id]
  ]);

  const removed = await fetch(`${baseUrl}/api/modules/administrators/schedule/holiday`, { method: "PUT", headers,
    body: JSON.stringify({ date: "2027-01-03", isHoliday: false, behavior: "pause" }) });
  assert.equal(removed.status, 200);
  const restored = app.context.storage.prepare(`SELECT work_date AS workDate, staff_id AS staffId FROM admin_schedule_shifts
    WHERE work_date BETWEEN '2027-01-01' AND '2027-01-05' AND shift_type = 'full' ORDER BY work_date`).all();
  assert.deepEqual(restored.map((row) => [row.workDate, row.staffId]), [
    ["2027-01-01", staff[1].id], ["2027-01-02", staff[1].id],
    ["2027-01-03", staff[2].id], ["2027-01-04", staff[2].id], ["2027-01-05", staff[0].id]
  ]);

  const february = await fetch(`${baseUrl}/api/modules/administrators/schedule/autofill`, { method: "POST", headers,
    body: JSON.stringify({ month: "2027-02", holidays: [] }) });
  assert.equal(february.status, 200);
  const halfShifts = app.context.storage.prepare(`SELECT staff_id AS staffId, COUNT(*) AS count FROM admin_schedule_shifts
    WHERE work_date BETWEEN '2027-02-01' AND '2027-02-28' AND shift_type = 'half' GROUP BY staff_id ORDER BY staff_id`).all();
  assert.deepEqual(halfShifts.map((item) => item.count), [4, 4, 4]);
  const halfShiftDates = app.context.storage.prepare(`SELECT work_date AS workDate FROM admin_schedule_shifts
    WHERE work_date BETWEEN '2027-02-01' AND '2027-02-28' AND shift_type = 'half' ORDER BY work_date`).all();
  assert.ok(halfShiftDates.every((item) => [1, 3, 6].includes(new Date(`${item.workDate}T00:00:00Z`).getUTCDay())));

  const customSettings = await fetch(`${baseUrl}/api/modules/administrators/schedule/autofill-settings`, { method: "PUT", headers,
    body: JSON.stringify({ fullShiftRunDays: 3, halfShiftWeekdays: [2, 4], staffOrder: staff.map((item) => item.id).reverse() }) });
  assert.equal(customSettings.status, 200);
  const settingsOverview = await fetch(`${baseUrl}/api/modules/administrators/overview?month=2027-02`, { headers: { cookie } });
  const savedSettings = (await settingsOverview.json()).autofillSettings;
  assert.equal(savedSettings.fullShiftRunDays, 3);
  assert.deepEqual(savedSettings.halfShiftWeekdays, [2, 4]);
  assert.deepEqual(savedSettings.staffOrder, staff.map((item) => item.id).reverse());

  const fullShiftsOnlySettings = await fetch(`${baseUrl}/api/modules/administrators/schedule/autofill-settings`, { method: "PUT", headers,
    body: JSON.stringify({ fullShiftRunDays: 2, halfShiftWeekdays: [], staffOrder: staff.map((item) => item.id) }) });
  assert.equal(fullShiftsOnlySettings.status, 200);
  const fullShiftsOnly = await fetch(`${baseUrl}/api/modules/administrators/schedule/autofill`, { method: "POST", headers,
    body: JSON.stringify({ month: "2027-03", holidays: [] }) });
  assert.equal(fullShiftsOnly.status, 200);
  const shortShiftCount = app.context.storage.prepare(`SELECT COUNT(*) AS count FROM admin_schedule_shifts
    WHERE work_date BETWEEN '2027-03-01' AND '2027-03-31' AND shift_type = 'half'`).get().count;
  assert.equal(shortShiftCount, 0);
});

test("fixed dental day survives disabling the transition setting", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const headers = { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken };
  const created = await fetch(`${baseUrl}/api/modules/nurses/staff`, { method: "POST", headers, body: JSON.stringify({
    displayName: "Медсестра переходного месяца", employmentType: "staff", scheduleColor: "#336699", rotationOrder: "", isActive: true
  }) });
  assert.equal(created.status, 200);
  const staffId = Number((await created.json()).id);
  const settingsPayload = { procedureShiftRate: 4000, assistantStaffRate: 400, assistantVisitingRate: 300, assistantProcedureRate: 200, assistantProcedureOverlapEnabled: true,
    instrumentHours: 0.2, assistantFixedDayRate: 1500, manipulationRates: { im: 50, iv: 50, drip: 50, sc: 50 }, dentistNames: ["Тестов"] };
  const enabled = await fetch(`${baseUrl}/api/modules/nurses/settings`, { method: "PUT", headers, body: JSON.stringify({ ...settingsPayload, assistantFixedDayEnabled: true }) });
  assert.equal(enabled.status, 200);
  const assignment = await fetch(`${baseUrl}/api/modules/nurses/assistant`, { method: "PUT", headers, body: JSON.stringify({
    date: "2027-04-01", doctorId: "doctor-1", doctorName: "Тестов", staffId, payMode: "fixed"
  }) });
  assert.equal(assignment.status, 200);
  const disabled = await fetch(`${baseUrl}/api/modules/nurses/settings`, { method: "PUT", headers, body: JSON.stringify({ ...settingsPayload, assistantFixedDayEnabled: false, assistantFixedDayRate: 2000 }) });
  assert.equal(disabled.status, 200);
  const overview = await fetch(`${baseUrl}/api/modules/nurses/overview?month=2027-04`, { headers: { cookie } });
  const data = await overview.json();
  assert.equal(data.assignments[0].fixedPayAmount, 1500);
  assert.equal(data.payroll.rows.find((row) => Number(row.staffId) === staffId).assistantPay, 1500);
  const rejected = await fetch(`${baseUrl}/api/modules/nurses/assistant`, { method: "PUT", headers, body: JSON.stringify({
    date: "2027-04-02", doctorId: "doctor-2", doctorName: "Тестов", staffId, payMode: "fixed"
  }) });
  assert.equal(rejected.status, 409);
});

test("visiting nurse can participate in the automatic procedure rotation", async (t) => {
  const { baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const headers = { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken };
  const createStaff = async (displayName, employmentType, rotationOrder, scheduleColor) => {
    const response = await fetch(`${baseUrl}/api/modules/nurses/staff`, { method: "POST", headers, body: JSON.stringify({
      displayName, employmentType, scheduleColor, rotationOrder, isActive: true
    }) });
    assert.equal(response.status, 200);
    return Number((await response.json()).id);
  };
  const visitingId = await createStaff("Приходящая в цикле", "visiting", 1, "#336699");
  const staffId = await createStaff("Штатная в цикле", "staff", 2, "#663399");
  const autofill = await fetch(`${baseUrl}/api/modules/nurses/schedule/autofill`, { method: "POST", headers, body: JSON.stringify({ month: "2028-01" }) });
  assert.equal(autofill.status, 200);
  const overview = await fetch(`${baseUrl}/api/modules/nurses/overview?month=2028-01`, { headers: { cookie } });
  const data = await overview.json();
  assert.deepEqual(data.schedule.slice(0, 4).map((shift) => Number(shift.staffId)), [visitingId, visitingId, staffId, staffId]);
});

test("Renovatio users can be linked manually to employee profiles", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "админ", password: "админ" }) });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = await login.json();
  const headers = { cookie, "content-type": "application/json", "x-csrf-token": session.csrfToken };
  const user = app.context.storage.prepare("SELECT id FROM platform_users WHERE username = '1'").get();
  const employeeResponse = await fetch(`${baseUrl}/api/admin/employees`, { method: "POST", headers, body: JSON.stringify({
    userId: user.id, fullName: "Сотрудник для Renovatio", birthDate: "1991-01-02", employmentStartDate: "2026-07-01", phone: "", email: ""
  }) });
  const employeeId = (await employeeResponse.json()).id;
  const settings = await fetch(`${baseUrl}/api/modules/renovatio/settings`, { method: "PUT", headers,
    body: JSON.stringify({ baseUrl: "https://app.rnova.org/api/public", apiVersion: "", usersMethod: "getUsers", apiKey: "test-key" }) });
  assert.equal(settings.status, 200);
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    if (String(input) === "https://app.rnova.org/api/public/getUsers") {
      assert.equal(options.method, "POST");
      assert.equal(options.headers["content-type"], "application/x-www-form-urlencoded");
      assert.equal(String(options.body), "api_key=test-key&show_all=1");
      return new Response(JSON.stringify({ error: 0, data: [{ id: "rn-42", name: "Пользователь МИС", phone: "+7", email: "mis@example.com", role_titles: ["Администратор"] }] }),
        { status: 200, headers: { "content-type": "application/json" } });
    }
    return originalFetch(input, options);
  });
  const sync = await fetch(`${baseUrl}/api/modules/renovatio/sync-users`, { method: "POST", headers, body: "{}" });
  assert.equal(sync.status, 200);
  assert.equal((await sync.json()).count, 1);

  const linked = await fetch(`${baseUrl}/api/modules/renovatio/employee-link`, { method: "PUT", headers,
    body: JSON.stringify({ employeeProfileId: employeeId, externalUserId: "rn-42" }) });
  assert.equal(linked.status, 200);
  const overview = await fetch(`${baseUrl}/api/modules/renovatio/overview`, { headers: { cookie } });
  const data = await overview.json();
  assert.equal(data.users[0].name, "Пользователь МИС");
  assert.equal(data.links[0].employeeProfileId, employeeId);
  assert.equal(data.links[0].externalUserId, "rn-42");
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
