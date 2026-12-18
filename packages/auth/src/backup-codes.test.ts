import { expect, test } from "bun:test";
import { BACKUP_CODE_COUNT, generateBackupCodes, hashBackupCode, normaliseBackupCode } from "./backup-codes";

test("generates ten distinct codes in the xxxx-xxxx-xxxx-xxxx format", () => {
  const codes = generateBackupCodes();
  expect(codes).toHaveLength(BACKUP_CODE_COUNT);
  expect(new Set(codes).size).toBe(10);
  for (const code of codes) expect(code).toMatch(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){3}$/);
});

test("normalises case, spaces and dashes", () => {
  expect(normaliseBackupCode(" ABCD-efgh-JKMN-pqrs ")).toBe("abcdefghjkmnpqrs");
});

test("hashes the normalised code to 64 hex characters", () => {
  expect(hashBackupCode("abcd-efgh-jkmn-pqrs")).toBe(hashBackupCode("ABCD EFGH JKMN PQRS"));
  expect(hashBackupCode("abcd-efgh-jkmn-pqrs")).toMatch(/^[0-9a-f]{64}$/);
});
