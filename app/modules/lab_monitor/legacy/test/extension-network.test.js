const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fetchWithResilience } = require("../extension/max-helper/network");

function response(status) {
  return { status, ok: status >= 200 && status < 300, body: { cancel: async () => {} } };
}

test("extension network helper retries temporary failures", async () => {
  let calls = 0;
  const result = await fetchWithResilience("https://example.test", {}, {
    attempts: 3,
    baseDelayMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return calls < 3 ? response(503) : response(200);
    },
  });
  assert.equal(result.status, 200);
  assert.equal(calls, 3);
});

test("extension network helper does not retry authorization failures", async () => {
  let calls = 0;
  const result = await fetchWithResilience("https://example.test", {}, {
    attempts: 3,
    baseDelayMs: 0,
    fetchImpl: async () => {
      calls += 1;
      return response(401);
    },
  });
  assert.equal(result.status, 401);
  assert.equal(calls, 1);
});

test("extension network helper aborts a hung request", async () => {
  await assert.rejects(
    fetchWithResilience("https://example.test", {}, {
      attempts: 1,
      timeoutMs: 100,
      fetchImpl: async (url, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason));
      }),
    }),
    /Timeout after 100 ms/,
  );
});

test("ready result notification is excluded from printed documents", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "extension", "max-helper", "ready-notifier.css"), "utf8");
  assert.match(css, /@media\s+print/);
  assert.match(css, /#rnova-ready-notifier-root\s*\{[\s\S]*?display:\s*none\s*!important/);
});
