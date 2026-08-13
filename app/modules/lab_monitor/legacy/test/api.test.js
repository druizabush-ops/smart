const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(url, options = {}, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, options);
      if (response.ok) return response;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw lastError || new Error(`Timed out waiting for ${url}`);
}

test("dashboard and health endpoints expose compact safe data", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-lab-api-"));
  const port = await freePort();
  const pdf = Buffer.from("%PDF-1.4\napi test\n%%EOF\n");
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
    apiKey: "secret-api-key",
    internalCookie: "secret-cookie",
    smtp: { host: "smtp.test", from: "test@example.test", pass: "secret-password" },
  }));
  fs.writeFileSync(path.join(dataDir, "state.json"), JSON.stringify({
    visits: {
      1: {
        id: "1",
        patientName: "Test Patient",
        hasLabRequest: true,
        ready: true,
        rawAppointment: { secretHeavyField: "not-public" },
        servicesV2: [{ large: "not-public" }],
        pdfFiles: [{ base64: pdf.toString("base64") }],
      },
      2: { id: "2", patientName: "Second Patient", hasLabRequest: true, ready: false },
    },
    logs: [],
  }));

  const child = spawn(process.execPath, [path.join(__dirname, "..", "app", "main.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      SMART_ACCESS_TOKEN: "test-access-token",
      SMART_DATA_DIR: dataDir,
      SMART_DISABLE_MONITOR: "1",
      NODE_NO_WARNINGS: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode === null) child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const auth = { headers: { "X-SMART-Token": "test-access-token" } };
  await waitFor(`${base}/api/health/ready`, auth);
  assert.equal((await fetch(`${base}/api/dashboard?currentView=all`)).status, 401);
  const dashboardResponse = await fetch(`${base}/api/dashboard?currentView=all&limit=1&offset=0`, auth);
  assert.equal(dashboardResponse.status, 200, stderr);
  const dashboardText = await dashboardResponse.text();
  const dashboard = JSON.parse(dashboardText);

  assert.equal(dashboard.config.apiKey, "");
  assert.equal(dashboard.config.internalCookie, "");
  assert.equal(dashboard.config.smtp.pass, "");
  assert.equal(dashboard.config.apiKeyConfigured, true);
  assert.equal(dashboardText.includes("secret-api-key"), false);
  assert.equal(dashboardText.includes("not-public"), false);
  assert.equal(dashboardText.includes('"base64"'), false);
  assert.equal(dashboard.visits.length, 1);
  assert.equal(dashboard.visitsTotal, 2);
  const secondPage = await (await fetch(`${base}/api/visits?view=all&limit=1&offset=1`, auth)).json();
  assert.equal(secondPage.length, 1);

  const pdfResponse = await fetch(`${base}/api/visits/1/result.pdf`, auth);
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get("content-disposition"), /filename\*=UTF-8''/);
  const servedPdf = Buffer.from(await pdfResponse.arrayBuffer());
  assert.equal(servedPdf.subarray(0, 5).toString("utf8"), "%PDF-");

  const notReadyPickupResponse = await fetch(`${base}/api/visits/2/clinic-pickup`, {
    ...auth,
    method: "POST",
    headers: { ...auth.headers, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(notReadyPickupResponse.status, 409);

  const readyPickupResponse = await fetch(`${base}/api/visits/1/clinic-pickup`, {
    ...auth,
    method: "POST",
    headers: { ...auth.headers, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(readyPickupResponse.status, 200);
  const pickupVisits = await (await fetch(`${base}/api/visits?view=clinic-pickup`, auth)).json();
  assert.deepEqual(pickupVisits.map((visit) => visit.id), ["1"]);

  const manualResponse = await fetch(`${base}/api/visits/1/manual-sent`, {
    ...auth,
    method: "POST",
    headers: { ...auth.headers, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(manualResponse.status, 200);
  const completedPickup = await manualResponse.json();
  assert.ok(completedPickup.receivedInClinicAt);
  const pickupVisitsAfterIssue = await (await fetch(`${base}/api/visits?view=clinic-pickup`, auth)).json();
  assert.deepEqual(pickupVisitsAfterIssue, []);
  const deliveryEvents = await (await fetch(`${base}/api/visits/1/delivery-events`, auth)).json();
  assert.equal(deliveryEvents[0].channel, "clinic");
  assert.equal(deliveryEvents[0].status, "received");

  const health = await (await fetch(`${base}/api/diagnostics`, auth)).json();
  assert.equal(health.storage.engine, "sqlite");
  assert.equal(health.storage.visits, 2);
  assert.equal(health.storage.resultFiles, 1);
  assert.equal(health.storage.deliveryEvents, 2);
  assert.ok(["ok", "degraded"].includes(health.status));
});
