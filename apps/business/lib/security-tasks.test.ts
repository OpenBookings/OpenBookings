import { describe, expect, test } from "bun:test";
import { deriveProtection } from "./security-tasks";

const first = { createdAt: "2026-10-01T10:00:00Z" };
const second = { createdAt: "2026-10-05T10:00:00Z" };

/** Codes the host said they saved, with `unused` of 10 left. */
const saved = (unused = 10) => ({ unused, total: 10, saved: true });
/** A set that was shown but never ticked as saved. */
const unsaved = { unused: 10, total: 10, saved: false };
const none = { unused: 0, total: 0, saved: false };

describe("deriveProtection", () => {
  test("no passkey: the passkey is what is asked for, out of two steps (backup codes need a passkey)", () => {
    const p = deriveProtection({ passkeys: [], backupCodes: none, otherSessionCount: 0 });
    expect(p.done).toBe(1);
    expect(p.total).toBe(2);
    expect(p.headline).toBe("Secure your account");
    expect(p.openTask?.id).toBe("passkey");
    expect(p.openTask?.action).toBe("Add passkey");
    expect(p.completed.map((t) => t.id)).toEqual(["sessions"]);
  });

  test("without a passkey there is no backup-codes step at all, whatever the codes say", () => {
    for (const backupCodes of [none, unsaved, saved(3)]) {
      const p = deriveProtection({ passkeys: [], backupCodes, otherSessionCount: 2 });
      expect(p.total).toBe(2);
      expect(p.done).toBe(0);
      expect(p.openTask?.id).toBe("passkey");
      expect(p.completed).toEqual([]);
    }
  });

  test("passkey, saved codes and no other sessions is full protection, three of three", () => {
    const p = deriveProtection({ passkeys: [first], backupCodes: saved(8), otherSessionCount: 0 });
    expect(p.done).toBe(3);
    expect(p.total).toBe(3);
    expect(p.headline).toBe("Your account is fully protected");
    expect(p.subline).toBe("You have a passkey, backup codes and no unknown sessions.");
    expect(p.openTask).toBeNull();
    expect(p.completed.map((t) => t.id)).toEqual(["passkey", "backup-codes", "sessions"]);
    const codes = p.completed.find((t) => t.id === "backup-codes");
    expect(codes?.label).toBe("Backup codes saved");
    expect(codes?.note).toBe("8 of 10 left");
  });

  test("codes count as saved only once the host ticked it: unsaved codes are the Recommended step, with new codes", () => {
    const p = deriveProtection({ passkeys: [first], backupCodes: unsaved, otherSessionCount: 0 });
    expect(p.done).toBe(2);
    expect(p.headline).toBe("One step left to full protection");
    expect(p.subline).toBe("Save backup codes so a lost passkey can't lock you out.");
    expect(p.openTask?.id).toBe("backup-codes");
    expect(p.openTask?.title).toBe("Save backup codes");
    expect(p.openTask?.action).toBe("Get new codes");
    expect(p.completed.map((t) => t.id)).toEqual(["passkey", "sessions"]);
  });

  test("a passkey from before codes existed: no codes at all asks for the first set", () => {
    const p = deriveProtection({ passkeys: [first], backupCodes: none, otherSessionCount: 0 });
    expect(p.openTask?.id).toBe("backup-codes");
    expect(p.openTask?.action).toBe("Get backup codes");
    expect(p.openTask?.description).toBe("If you lose your passkey, a code signs you in once.");
  });

  test("saved once but every code used: not done, new codes are asked for", () => {
    const p = deriveProtection({ passkeys: [first], backupCodes: saved(0), otherSessionCount: 0 });
    expect(p.done).toBe(2);
    expect(p.openTask?.id).toBe("backup-codes");
    expect(p.openTask?.action).toBe("Get new codes");
  });

  test("codes and sessions both open: the codes come first, and two steps are left", () => {
    const p = deriveProtection({ passkeys: [first], backupCodes: none, otherSessionCount: 2 });
    expect(p.done).toBe(1);
    expect(p.headline).toBe("Two steps left to full protection");
    expect(p.openTask?.id).toBe("backup-codes");
  });

  test("a second passkey changes nothing", () => {
    const p = deriveProtection({ passkeys: [first, second], backupCodes: saved(), otherSessionCount: 0 });
    expect(p.done).toBe(3);
    expect(p.total).toBe(3);
    expect(p.openTask).toBeNull();
  });

  test("only the first open task is offered, in order", () => {
    const p = deriveProtection({ passkeys: [], backupCodes: none, otherSessionCount: 2 });
    expect(p.done).toBe(0);
    expect(p.headline).toBe("Secure your account");
    expect(p.openTask?.id).toBe("passkey");
  });

  test("other sessions are asked about once there are a passkey and codes, and counted in words that fit", () => {
    const many = deriveProtection({ passkeys: [first], backupCodes: saved(), otherSessionCount: 3 });
    expect(many.done).toBe(2);
    expect(many.headline).toBe("One step left to full protection");
    expect(many.subline).toBe("You have a passkey and backup codes. Check the other devices that are signed in.");
    expect(many.openTask?.id).toBe("sessions");
    expect(many.openTask?.description).toBe("3 other devices are signed in.");
    expect(many.openTask?.action).toBe("Review sessions");

    const one = deriveProtection({ passkeys: [first], backupCodes: saved(), otherSessionCount: 1 });
    expect(one.openTask?.description).toBe("1 other device is signed in.");
  });

  test("the passkey step is dated by the earliest passkey, whatever order they arrive in", () => {
    const p = deriveProtection({ passkeys: [second, first], backupCodes: saved(), otherSessionCount: 0 });
    expect(p.completed.find((t) => t.id === "passkey")?.at).toBe(first.createdAt);
    expect(p.completed.find((t) => t.id === "sessions")?.note).toBe("Only this device is signed in");
  });

  test("a new device signing in reopens its step", () => {
    const before = deriveProtection({ passkeys: [first], backupCodes: saved(), otherSessionCount: 0 });
    const after = deriveProtection({ passkeys: [first], backupCodes: saved(), otherSessionCount: 1 });
    expect(before.openTask).toBeNull();
    expect(after.openTask?.id).toBe("sessions");
  });
});
