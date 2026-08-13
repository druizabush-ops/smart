const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("unread ready results update the browser tab title and favicon", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "app", "static", "app.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "app", "static", "index.html"), "utf8");

  assert.match(html, /id="appFavicon"/);
  assert.match(app, /function updateTabNotificationIndicator\(\)/);
  assert.match(app, /Новые результаты — SMART/);
  assert.match(app, /unreadFaviconDataUrl\(count\)/);
});
