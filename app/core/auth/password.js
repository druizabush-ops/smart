import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;

export function validatePassword(password) {
  const value = String(password || "");
  if (value.length < 12) throw new Error("Пароль должен содержать не менее 12 символов.");
  if (!/[a-zа-я]/i.test(value) || !/\d/.test(value)) throw new Error("Пароль должен содержать буквы и цифры.");
  return value;
}

export function hashPassword(password) {
  const value = validatePassword(password);
  const salt = randomBytes(16);
  const hash = scryptSync(value, salt, KEY_LENGTH, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password, encoded) {
  try {
    const [algorithm, n, r, p, saltValue, hashValue] = String(encoded).split("$");
    if (algorithm !== "scrypt") return false;
    const expected = Buffer.from(hashValue, "base64");
    const actual = scryptSync(String(password || ""), Buffer.from(saltValue, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
