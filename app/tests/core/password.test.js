import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "../../core/auth/password.js";

test("passwords are salted and never stored in plaintext", () => {
  const password = "SmartCenter2026";
  const first = hashPassword(password);
  const second = hashPassword(password);
  assert.notEqual(first, second);
  assert.equal(first.includes(password), false);
  assert.equal(verifyPassword(password, first), true);
  assert.equal(verifyPassword("wrong-password", first), false);
});
