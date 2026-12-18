import { describe, expect, test } from "bun:test";
import type { PasskeyGateDecision } from "@openbookings/auth/passkey-gate";
import { serverSessionKept, sessionForGateKept } from "./session-gate";

const ALL: PasskeyGateDecision[] = ["allow", "confirm", "setup-required", "setup-optional", "signed-out"];

describe("what lib/auth.ts keeps of a verified session", () => {
  test("getSessionForGate: everything but a session whose row is gone", () => {
    expect(ALL.filter(sessionForGateKept)).toEqual(["allow", "confirm", "setup-required", "setup-optional"]);
  });

  test("getServerSession: allow and setup-optional only; a deleted session is signed out", () => {
    expect(ALL.filter(serverSessionKept)).toEqual(["allow", "setup-optional"]);
    expect(serverSessionKept("signed-out")).toBe(false);
  });
});
