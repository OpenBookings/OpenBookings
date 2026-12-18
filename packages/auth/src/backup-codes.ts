import { createHash } from "node:crypto";

/** Codes in one set. */
export const BACKUP_CODE_COUNT = 10;

// 31 characters, without 0 o 1 l i, so a code read off paper can't be misread.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const GROUPS = 4;
const GROUP_LENGTH = 4;

// Largest multiple of the alphabet size that fits a byte: bytes above it are
// dropped so every character is equally likely.
const LIMIT = 256 - (256 % ALPHABET.length);

function randomCharacters(count: number): string {
  let out = "";
  while (out.length < count) {
    for (const byte of crypto.getRandomValues(new Uint8Array(count * 2))) {
      if (byte >= LIMIT) continue;
      out += ALPHABET[byte % ALPHABET.length];
      if (out.length === count) break;
    }
  }
  return out;
}

/** One code: `xxxx-xxxx-xxxx-xxxx`, about 79 bits. */
function generateBackupCode(): string {
  const chars = randomCharacters(GROUPS * GROUP_LENGTH);
  const groups: string[] = [];
  for (let i = 0; i < GROUPS; i++) groups.push(chars.slice(i * GROUP_LENGTH, (i + 1) * GROUP_LENGTH));
  return groups.join("-");
}

/** A fresh set of distinct codes. */
export function generateBackupCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < BACKUP_CODE_COUNT) codes.add(generateBackupCode());
  return [...codes];
}

/** Lowercase, without spaces and dashes: what a host may type or paste. */
export function normaliseBackupCode(input: string): string {
  return input.toLowerCase().replace(/[\s-]/g, "");
}

/**
 * Hex SHA-256 of the normalised code. Deliberately no secret key: rotating
 * BETTER_AUTH_SECRET must never invalidate codes, and at ~79 bits a leaked
 * hash can't be brute-forced.
 */
export function hashBackupCode(code: string): string {
  return createHash("sha256").update(normaliseBackupCode(code)).digest("hex");
}
