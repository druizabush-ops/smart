import assert from "node:assert/strict";
import test from "node:test";
import { nextLocalMidnight } from "../../core/auth/service.js";

test("session expires at the next midnight in the clinic timezone", () => {
  assert.equal(nextLocalMidnight(new Date("2026-08-10T18:00:00.000Z"), "Asia/Tashkent").toISOString(),
    "2026-08-10T19:00:00.000Z");
  assert.equal(nextLocalMidnight(new Date("2026-08-10T20:00:00.000Z"), "Asia/Tashkent").toISOString(),
    "2026-08-11T19:00:00.000Z");
});
