const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../app/services/store");
const { createMonitor, appointmentLoadRange } = require("../app/services/monitor");

function setup(t, clientOverrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-lab-monitor-"));
  const store = createStore(dir);
  const client = {
    getAppointments: async () => [],
    getAppointmentServices: async () => ({}),
    ...clientOverrides,
  };
  const monitor = createMonitor({ store, getClient: () => client });
  t.after(() => {
    monitor.stop();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { store, monitor, client };
}

test("monitor exposes completed task progress for a refresh cycle", async (t) => {
  const { monitor } = setup(t);

  const result = await monitor.refreshInformationNow("test");
  const status = monitor.status();

  assert.equal(result.mode, "refresh-information");
  assert.equal(status.cycleRunning, false);
  assert.equal(status.tasks.loadVisits.status, "completed");
  assert.equal(status.tasks.syncResults.status, "completed");
  assert.equal(status.tasks.refreshCycle.status, "completed");
  assert.equal(status.tasks.refreshCycle.completed, 3);
  assert.equal(status.tasks.refreshCycle.total, 3);
});

test("monitor suppresses a duplicate refresh while a cycle is running", async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { monitor } = setup(t, { getAppointments: async () => gate });

  const first = monitor.refreshInformationNow("first");
  await new Promise((resolve) => setImmediate(resolve));
  const duplicate = await monitor.refreshInformationNow("duplicate");
  assert.equal(duplicate.skipped, true);
  assert.equal(duplicate.skipReason, "refresh already running");

  release([]);
  await first;
});

test("appointment loading uses full configured history only for an empty database", () => {
  const range = appointmentLoadRange(
    { visitsDateFrom: "01.07.2026 00:00", lookbackDays: 14 },
    { visits: {} },
    new Date(2026, 7, 4, 12, 0),
  );

  assert.equal(range.loadMode, "initial");
  assert.equal(range.dateFrom, "01.07.2026 00:00");
  assert.equal(range.dateTo, "04.08.2026 23:59");
});

test("appointment loading uses a bounded overlap for daily updates", () => {
  const range = appointmentLoadRange(
    { visitsDateFrom: "01.07.2026 00:00", lookbackDays: 14 },
    { visits: { existing: { id: "existing" } }, visitLoad: { at: "2026-08-04T06:00:00.000Z" } },
    new Date(2026, 7, 4, 12, 0),
  );

  assert.equal(range.loadMode, "incremental");
  assert.equal(range.dateFrom, "02.08.2026 00:00");
  assert.equal(range.dateTo, "04.08.2026 23:59");
});
