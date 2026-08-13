import assert from "node:assert/strict";
import test from "node:test";
import { dateChunks } from "../../modules/visits/service.js";

test("visits splits a 60-day spravki window into Renovatio-compatible ranges", () => {
  assert.deepEqual(dateChunks("2026-07-12", "2026-09-09", 31), [
    { dateFrom: "2026-07-12", dateTo: "2026-08-11" },
    { dateFrom: "2026-08-12", dateTo: "2026-09-09" }
  ]);
});
