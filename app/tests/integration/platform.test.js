import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";
import { createApplication } from "../../server.js";
import { SpravkiRepository } from "../../modules/spravki/repository.js";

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
  assert.equal(app.context.storage.prepare("SELECT COUNT(*) AS count FROM platform_migrations").get().count, 35);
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

test("independent device sessions share clinic midnight and expired HTTP sessions return 401", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const login = async () => {
    const response = await fetch(`${baseUrl}/api/auth/login`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "1", password: "1" }) });
    assert.equal(response.status, 200);
    return { response, payload: await response.json(), setCookie: response.headers.get("set-cookie") };
  };
  const first = await login();
  const second = await login();
  const firstCookie = first.setCookie.split(";")[0];
  const secondCookie = second.setCookie.split(";")[0];
  assert.notEqual(firstCookie, secondCookie);
  assert.equal(first.payload.expiresAt, second.payload.expiresAt);
  assert.match(first.setCookie, /HttpOnly/);
  assert.match(first.setCookie, /SameSite=Strict/);
  const maxAge = Number(/Max-Age=(\d+)/.exec(first.setCookie)?.[1]);
  const secondsUntilMidnight = Math.floor((new Date(first.payload.expiresAt).getTime() - Date.now()) / 1000);
  assert.ok(maxAge > 0 && Math.abs(maxAge - secondsUntilMidnight) <= 2);
  assert.equal((await fetch(`${baseUrl}/api/session`, { headers: { cookie: secondCookie } })).status, 200);
  const firstToken = decodeURIComponent(firstCookie.slice(firstCookie.indexOf("=") + 1));
  const firstTokenHash = createHash("sha256").update(firstToken).digest("hex");
  app.context.storage.prepare("UPDATE platform_sessions SET expires_at=? WHERE token_hash=?")
    .run("2000-01-01T00:00:00.000Z", firstTokenHash);
  const firstSession = await fetch(`${baseUrl}/api/session`, { headers: { cookie: firstCookie } });
  assert.equal(firstSession.status, 401);
  assert.equal((await fetch(`${baseUrl}/api/session`, { headers: { cookie: secondCookie } })).status, 200);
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

test("spravki HTTP routes keep reception, doctor, finance and settings permissions separate", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const loginAs = async (username, password) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }) });
    assert.equal(response.status, 200);
    const session = await response.json();
    return { cookie: response.headers.get("set-cookie").split(";")[0], session };
  };
  const now = new Date().toISOString();
  const clinicId = Number(app.context.storage.prepare(`INSERT INTO spravki_clinics(name,created_at,updated_at)
    VALUES(?,?,?)`).run("Контрагент для проверки доступа", now, now).lastInsertRowid);
  const serviceId = Number(app.context.storage.prepare(`INSERT INTO spravki_services(name,created_at,updated_at)
    VALUES(?,?,?)`).run("Внешняя справка для проверки доступа", now, now).lastInsertRowid);
  const externalRequestId = Number(app.context.storage.prepare(`INSERT INTO spravki_requests
    (number,patient_name,patient_phone,clinic_id,service_id,status,fields_json,comment,created_by_user_id,
     created_at,updated_at,source,external_appointment_id,external_service_id,external_service_code,
     workflow_status,workflow_stage,route_type)
    VALUES(?,?,?,?,?,'created','{}','',1,?,?,'mis','scope-visit','scope-service','МКС_1','doctor','external_sent','external')`)
    .run("СП-SCOPE-HTTP", "Пациент внешней клиники", "", clinicId, serviceId, now, now).lastInsertRowid);
  const externalDocumentId = Number(app.context.storage.prepare(`INSERT INTO spravki_documents
    (request_id,document_type,original_name,mime_type,size_bytes,storage_path,created_by_user_id,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(externalRequestId, "passport", "secret.jpg", "image/jpeg", 4,
      "spravki/http-scope/secret.jpg", 1, now).lastInsertRowid);
  const chief = await loginAs("главный врач", "главный врач");
  const chiefModules = await (await fetch(`${baseUrl}/api/modules`, { headers: { cookie: chief.cookie } })).json();
  assert.equal(chiefModules.modules.find((item) => item.id === "spravki").badgeCount, 0);
  const chiefBootstrapResponse = await fetch(`${baseUrl}/api/modules/spravki/bootstrap`, { headers: { cookie: chief.cookie } });
  assert.equal(chiefBootstrapResponse.status, 200);
  assert.equal((await chiefBootstrapResponse.json()).requests.some((item) => item.id === externalRequestId), false);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/requests/${externalRequestId}`,
    { headers: { cookie: chief.cookie } })).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/documents/${externalDocumentId}/preview`,
    { headers: { cookie: chief.cookie } })).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/finance`, { headers: { cookie: chief.cookie } })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/settings`, { headers: { cookie: chief.cookie } })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/requests/999/reception`, { method: "PUT", headers: {
    cookie: chief.cookie, "content-type": "application/json", "x-csrf-token": chief.session.csrfToken }, body: "{}" })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/requests/999/actions/send_to_doctor`, { method: "POST", headers: {
    cookie: chief.cookie, "content-type": "application/json", "x-csrf-token": chief.session.csrfToken }, body: "{}" })).status, 403);

  const administrator = await loginAs("1", "1");
  const administratorModules = await (await fetch(`${baseUrl}/api/modules`, { headers: { cookie: administrator.cookie } })).json();
  assert.equal(administratorModules.modules.find((item) => item.id === "spravki").badgeCount, 1);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/bootstrap`, { headers: { cookie: administrator.cookie } })).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/finance`, { headers: { cookie: administrator.cookie } })).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/settings`, { headers: { cookie: administrator.cookie } })).status, 403);
  const administratorDetails = await fetch(`${baseUrl}/api/modules/spravki/requests/${externalRequestId}`,
    { headers: { cookie: administrator.cookie } });
  assert.equal(administratorDetails.status, 200);
  const administratorPayload = await administratorDetails.json();
  assert.equal(administratorPayload.documents.length, 1);
  assert.equal("storagePath" in administratorPayload.documents[0], false);
  assert.equal("blobId" in administratorPayload.documents[0], false);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/requests/999/prints`, { method: "POST", headers: {
    cookie: administrator.cookie, "content-type": "application/json", "x-csrf-token": administrator.session.csrfToken }, body: "{}" })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/requests/999/actions/start_doctor`, { method: "POST", headers: {
    cookie: administrator.cookie, "content-type": "application/json", "x-csrf-token": administrator.session.csrfToken }, body: "{}" })).status, 403);

  const superadmin = await loginAs("админ", "админ");
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/settings`, { headers: { cookie: superadmin.cookie } })).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/finance`, { headers: { cookie: superadmin.cookie } })).status, 200);
});

test("spravki completes the internal A5 workflow through authenticated HTTP routes", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const loginAs = async (username, password) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
    assert.equal(response.status, 200);
    const session = await response.json();
    return { cookie: response.headers.get("set-cookie").split(";")[0], session };
  };
  const postAction = async (auth, requestId, action, body) => {
    const response = await fetch(`${baseUrl}/api/modules/spravki/requests/${requestId}/actions/${action}`, {
      method: "POST", headers: { cookie: auth.cookie, "content-type": "application/json",
        "x-csrf-token": auth.session.csrfToken }, body: JSON.stringify(body) });
    if (response.status !== 200) assert.fail(`${action}: ${await response.text()}`);
    return response.json();
  };
  const repository = new SpravkiRepository(app.context.storage);
  const adminStaff = app.context.storage.prepare(`SELECT p.id AS staffId,p.platform_user_id AS platformUserId
    FROM admin_staff_profiles p JOIN platform_users u ON u.id=p.platform_user_id WHERE u.username='1'`).get();
  assert.ok(adminStaff);
  const now = new Date().toISOString();
  repository.upsertCatalogService({ id: "http-driver-service", code: "ВУ_1", name: "Справка ВУ HTTP",
    isDeleted: 0, isHidden: 0 }, 1, now);
  const tracked = repository.ensureServiceInfrastructure("http-driver-service", "Справка ВУ HTTP", [
    { code: "passport", type: "document", label: "Паспорт", order: 10, required: true,
      documentRules: { mimeTypes: ["image/png"], multiple: false, maxFiles: 1, routes: ["internal"] } },
    { code: "driver_categories", type: "multi_choice", label: "Категории", order: 20, required: true,
      options: ["B"] }
  ], 1);
  const catalog = repository.ensureMisCatalog();
  repository.linkClinicService(catalog.clinicId, tracked.localServiceId);
  const imported = repository.importRequest({ appointmentId: "http-driver-visit", patientId: "patient-http",
    patientName: "Очень Длинное Тестовое Фамилия Имя Отчество", patientPhone: "+79990000000",
    patientNumber: "HTTP-42", patientBirthDate: "1990-01-02", visitDate: "2026-08-13", doctorId: "45317",
    doctorName: "01 Лаборатория", authorId: "author-http", originalAuthorId: "author-http",
    authorName: "Администратор 1", normalizedPatient: { patientId: "patient-http", patientNumber: "HTTP-42",
      fullName: "Очень Длинное Тестовое Фамилия Имя Отчество", birthDate: "1990-01-02",
      phone: "+79990000000", snils: "111-222-333 44", passport: { series: "1234", number: "567890",
        issueDate: "2015-03-04", issuedBy: "Отделом МВД по длинному тестовому району", departmentCode: "001-002" },
      registrationAddress: { region: "Тестовая область", district: "Очень длинный район", city: "Тестоград",
        street: "Проспект Проверки Сохранности Данных", house: "123", building: "2", flat: "456" },
      registrationAddressText: "Тестовая область, Тестоград, Проспект Проверки Сохранности Данных, д. 123, стр. 2, кв. 456" } },
  { id: "http-driver-service", code: "ВУ_1" }, tracked, catalog.clinicId, 1,
  adminStaff);
  const administrator = await loginAs("1", "1");
  const chief = await loginAs("главный врач", "главный врач");

  const upload = new FormData();
  upload.set("documentType", "passport");
  upload.set("file", new Blob([Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")],
  { type: "image/png" }), "passport.png");
  const uploaded = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/documents`, {
    method: "POST", headers: { cookie: administrator.cookie, "x-csrf-token": administrator.session.csrfToken }, body: upload });
  assert.equal(uploaded.status, 200, await uploaded.text());

  let details = await (await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}`,
    { headers: { cookie: administrator.cookie } })).json();
  const savedResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/reception`, {
    method: "PUT", headers: { cookie: administrator.cookie, "content-type": "application/json",
      "x-csrf-token": administrator.session.csrfToken }, body: JSON.stringify({ version: details.version,
      categories: ["B"], values: {}, documentsChecked: true, routeType: "internal", routeConfirmed: true,
      comment: "HTTP-приёмка" }) });
  if (savedResponse.status !== 200) assert.fail(await savedResponse.text());
  details = await savedResponse.json();
  assert.equal(details.readiness.ready, true);
  details = await postAction(administrator, imported.id, "send_to_doctor", { version: details.version });
  assert.equal(details.workflowStage, "awaiting_doctor");
  details = await postAction(chief, imported.id, "start_doctor", { version: details.version });
  assert.equal(details.workflowStage, "doctor_in_progress");
  assert.equal(details.availablePrintProfiles.length, 1);

  const printResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/prints`, {
    method: "POST", headers: { cookie: chief.cookie, "content-type": "application/json",
      "x-csrf-token": chief.session.csrfToken }, body: JSON.stringify({ version: details.version,
      printProfileId: details.availablePrintProfiles[0].id }) });
  if (printResponse.status !== 200) assert.fail(await printResponse.text());
  details = await printResponse.json();
  assert.equal(details.printRuns.length, 1);
  const printRun = details.printRuns[0];
  const pdfResponse = await fetch(`${baseUrl}/api/modules/spravki/prints/${printRun.id}`,
    { headers: { cookie: chief.cookie } });
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get("content-type"), /application\/pdf/);
  const pdf = Buffer.from(await pdfResponse.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.match(pdf.toString("latin1"), /\/MediaBox \[0 0 419\.527559 595\.275591\]/);

  const confirmResponse = await fetch(`${baseUrl}/api/modules/spravki/prints/${printRun.id}/confirm`, {
    method: "POST", headers: { cookie: chief.cookie, "content-type": "application/json",
      "x-csrf-token": chief.session.csrfToken }, body: "{}" });
  if (confirmResponse.status !== 200) assert.fail(await confirmResponse.text());
  details = await confirmResponse.json();
  assert.equal(details.workflowStage, "ready");
  assert.equal((await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}`,
    { headers: { cookie: chief.cookie } })).status, 404);

  details = await (await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}`,
    { headers: { cookie: administrator.cookie } })).json();
  details = await postAction(administrator, imported.id, "deliver", { version: details.version,
    reason: "Выдано после HTTP-проверки" });
  assert.equal(details.workflowStage, "delivered");
  assert.ok(details.history.some((item) => item.action === "sent_to_doctor"));
  assert.ok(details.history.some((item) => item.action === "print_generated"));
});

test("spravki completes the external partner and finance workflow through authenticated HTTP routes", async (t) => {
  const { app, baseUrl } = await startTestApp(t);
  const loginAs = async (username, password) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
    assert.equal(response.status, 200);
    const session = await response.json();
    return { cookie: response.headers.get("set-cookie").split(";")[0], session };
  };
  const jsonHeaders = (auth) => ({ cookie: auth.cookie, "content-type": "application/json",
    "x-csrf-token": auth.session.csrfToken });
  const postAction = async (auth, requestId, action, body) => {
    const response = await fetch(`${baseUrl}/api/modules/spravki/requests/${requestId}/actions/${action}`, {
      method: "POST", headers: jsonHeaders(auth), body: JSON.stringify(body) });
    if (response.status !== 200) assert.fail(`${action}: ${await response.text()}`);
    return response.json();
  };
  const repository = new SpravkiRepository(app.context.storage);
  const adminStaff = app.context.storage.prepare(`SELECT p.id AS staffId,p.platform_user_id AS platformUserId
    FROM admin_staff_profiles p JOIN platform_users u ON u.id=p.platform_user_id WHERE u.username='1'`).get();
  assert.ok(adminStaff);
  const now = new Date().toISOString();
  repository.upsertCatalogService({ id: "http-partner-service", code: "МКС_HTTP", name: "Справка контрагенту HTTP",
    isDeleted: 0, isHidden: 0 }, 1, now);
  const tracked = repository.ensureServiceInfrastructure("http-partner-service", "Справка контрагенту HTTP", [
    { code: "passport", type: "document", label: "Паспорт", order: 10, required: true,
      partnerTextVisible: true, documentRules: { mimeTypes: ["image/png"], multiple: false, maxFiles: 1, routes: ["external"] } },
    { code: "internal_record", type: "document", label: "Внутренний документ", order: 15, required: false,
      partnerTextVisible: true, condition: { route: "internal" },
      documentRules: { mimeTypes: ["image/png"], multiple: false, maxFiles: 1, routes: ["internal"] } },
    { code: "private_note", type: "text", label: "Служебная пометка", order: 20, required: false,
      partnerTextVisible: false }
  ], 1);
  const catalog = repository.ensureMisCatalog();
  repository.linkClinicService(catalog.clinicId, tracked.localServiceId);
  const imported = repository.importRequest({ appointmentId: "http-partner-visit", patientId: "partner-patient",
    patientName: "Иванов Иван Иванович", patientPhone: "+79991112233", patientNumber: "PARTNER-42",
    patientBirthDate: "1985-05-06", visitDate: "2026-08-13", doctorId: "45317",
    doctorName: "01 Лаборатория", authorId: "author-partner", originalAuthorId: "author-partner",
    authorName: "Администратор 1", normalizedPatient: { patientId: "partner-patient", patientNumber: "PARTNER-42",
      fullName: "Иванов Иван Иванович", birthDate: "1985-05-06", phone: "+79991112233",
      snils: "123-456-789 01", passport: { series: "4500", number: "123456", issueDate: "2010-01-02",
        issuedBy: "Тестовый отдел МВД", departmentCode: "001-001" },
      registrationAddressText: "г. Тестоград, ул. Партнёрская, д. 7", actualAddressText: "г. Тестоград, ул. Фактическая, д. 8" } },
  { id: "http-partner-service", code: "МКС_HTTP" }, tracked, catalog.clinicId, 1, adminStaff);

  const administrator = await loginAs("1", "1");
  const superadmin = await loginAs("админ", "админ");
  const createdPartnerResponse = await fetch(`${baseUrl}/api/modules/spravki/settings/partners`, {
    method: "POST", headers: jsonHeaders(superadmin), body: JSON.stringify({ name: "HTTP Клиника-партнёр",
      active: true, contactName: "Координатор", phone: "+79990000000", comment: "Сквозной тест" }) });
  if (createdPartnerResponse.status !== 200) assert.fail(await createdPartnerResponse.text());
  const partner = (await createdPartnerResponse.json()).partners.find((item) => item.name === "HTTP Клиника-партнёр");
  assert.ok(partner);
  const tariffResponse = await fetch(`${baseUrl}/api/modules/spravki/settings/partners/${partner.id}/tariff`, {
    method: "PUT", headers: jsonHeaders(superadmin),
    body: JSON.stringify({ externalServiceId: "http-partner-service", amountMinor: 550000 }) });
  assert.equal(tariffResponse.status, 200, await tariffResponse.text());

  let details = await (await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}`,
    { headers: { cookie: administrator.cookie } })).json();
  const routeResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/reception`, {
    method: "PUT", headers: jsonHeaders(administrator), body: JSON.stringify({ version: details.version,
      categories: [], values: { private_note: "Не передавать контрагенту" }, documentsChecked: false,
      routeType: "external", routeConfirmed: true, partnerClinicId: partner.id, comment: "HTTP-приёмка контрагента" }) });
  if (routeResponse.status !== 200) assert.fail(await routeResponse.text());
  details = await routeResponse.json();

  const upload = new FormData();
  upload.set("documentType", "passport");
  upload.set("file", new Blob([Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")],
  { type: "image/png" }), "passport.png");
  const uploaded = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/documents`, {
    method: "POST", headers: { cookie: administrator.cookie, "x-csrf-token": administrator.session.csrfToken }, body: upload });
  assert.equal(uploaded.status, 200, await uploaded.text());
  const forbiddenRouteUpload = new FormData();
  forbiddenRouteUpload.set("documentType", "internal_record");
  forbiddenRouteUpload.set("file", new Blob([Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")],
  { type: "image/png" }), "internal.png");
  const forbiddenRouteResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/documents`, {
    method: "POST", headers: { cookie: administrator.cookie, "x-csrf-token": administrator.session.csrfToken },
    body: forbiddenRouteUpload });
  assert.equal(forbiddenRouteResponse.status, 422);
  assert.match((await forbiddenRouteResponse.json()).error.message, /не предусмотрен для выбранного маршрута/);
  app.context.storage.transaction((tx) => repository.addDocument(imported.id, { type: "internal_record",
    originalName: "Не-должен-попасть-в-ZIP.png", mimeType: "image/png", sizeBytes: 4,
    sha256: "9".repeat(64), pageCount: 1 }, 1, "spravki/nonexistent-internal-only.png", {}, tx));

  details = await (await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}`,
    { headers: { cookie: administrator.cookie } })).json();
  const savedResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/reception`, {
    method: "PUT", headers: jsonHeaders(administrator), body: JSON.stringify({ version: details.version,
      categories: [], values: { private_note: "Не передавать контрагенту" }, documentsChecked: true,
      routeType: "external", routeConfirmed: true, partnerClinicId: partner.id, comment: "HTTP-приёмка контрагента" }) });
  if (savedResponse.status !== 200) assert.fail(await savedResponse.text());
  details = await savedResponse.json();
  assert.equal(details.workflowStage, "reception_in_progress");
  assert.equal(details.readiness.ready, true);

  const partnerTextResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/partner-text`,
    { headers: { cookie: administrator.cookie } });
  assert.equal(partnerTextResponse.status, 200);
  const partnerText = (await partnerTextResponse.json()).text;
  assert.match(partnerText, /Иванов Иван Иванович/);
  assert.match(partnerText, /Фактический адрес: г\. Тестоград/);
  assert.doesNotMatch(partnerText, /Не передавать контрагенту/);

  const exportResponse = await fetch(`${baseUrl}/api/modules/spravki/requests/${imported.id}/partner-exports`, {
    method: "POST", headers: jsonHeaders(administrator), body: JSON.stringify({ version: details.version }) });
  if (exportResponse.status !== 200) assert.fail(await exportResponse.text());
  details = await exportResponse.json();
  assert.equal(details.partnerExports.length, 1);
  assert.equal(details.partnerExports[0].manifest.files.some((item) => /Не-должен-попасть/.test(item.name)), false);
  const zipResponse = await fetch(`${baseUrl}/api/modules/spravki/partner-exports/${details.partnerExports[0].id}/download`,
    { headers: { cookie: administrator.cookie } });
  assert.equal(zipResponse.status, 200);
  assert.match(zipResponse.headers.get("content-type"), /application\/zip/);
  const zip = Buffer.from(await zipResponse.arrayBuffer());
  assert.equal(zip.subarray(0, 2).toString("ascii"), "PK");

  details = await postAction(administrator, imported.id, "send_to_partner", { version: details.version });
  assert.equal(details.workflowStage, "external_sent");
  const firstChargeId = details.partnerChargeId;
  assert.ok(firstChargeId);
  let finance = await (await fetch(`${baseUrl}/api/modules/spravki/finance`,
    { headers: { cookie: administrator.cookie } })).json();
  let partnerFinance = finance.partners.find((item) => Number(item.id) === Number(partner.id));
  assert.equal(partnerFinance.chargedMinor, 550000);
  assert.equal(partnerFinance.balanceMinor, 550000);
  assert.equal(partnerFinance.ledger.filter((item) => item.operationType === "charge").length, 1);

  details = await postAction(administrator, imported.id, "partner_waiting_receipt", { version: details.version });
  assert.equal(details.workflowStage, "external_waiting_receipt");
  details = await postAction(administrator, imported.id, "partner_received", { version: details.version });
  assert.equal(details.workflowStage, "external_received");

  const paymentResponse = await fetch(`${baseUrl}/api/modules/spravki/partners/${partner.id}/payments`, {
    method: "POST", headers: jsonHeaders(administrator), body: JSON.stringify({ amountMinor: 200000,
      occurredAt: "2026-08-13T12:00:00.000Z", comment: "Частичная оплата HTTP" }) });
  if (paymentResponse.status !== 200) assert.fail(await paymentResponse.text());
  finance = await paymentResponse.json();
  partnerFinance = finance.partners.find((item) => Number(item.id) === Number(partner.id));
  assert.equal(partnerFinance.balanceMinor, 350000);
  const payment = partnerFinance.ledger.find((item) => item.operationType === "payment");
  assert.ok(payment);
  const reversalResponse = await fetch(`${baseUrl}/api/modules/spravki/partner-ledger/${payment.id}/reverse`, {
    method: "POST", headers: jsonHeaders(administrator), body: JSON.stringify({ reason: "Ошибочная оплата HTTP" }) });
  if (reversalResponse.status !== 200) assert.fail(await reversalResponse.text());
  finance = await reversalResponse.json();
  partnerFinance = finance.partners.find((item) => Number(item.id) === Number(partner.id));
  assert.equal(partnerFinance.balanceMinor, 550000);
  assert.equal(partnerFinance.ledger.filter((item) => item.operationType === "charge").length, 1);
  assert.equal(partnerFinance.ledger.find((item) => Number(item.id) === Number(payment.id)).isReversed, true);
  assert.equal(repository.request(imported.id).partnerChargeId, firstChargeId);
});
