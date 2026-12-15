import { describe, expect, test } from "bun:test";
import {
  CONSENT_STORAGE_KEY,
  adoptExpiry,
  concernsConsent,
  loadConsent,
  newConsentUuid,
  saveConsent,
} from "./consent-device";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

const NOW = Date.UTC(2026, 9, 2);
const DAY = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("device consent record", () => {
  test("a new visitor has no decision", async () => {
    expect(await loadConsent(memoryStorage(), 1, NOW)).toEqual({ consent: null, cid: null, backfill: false });
  });

  test("a saved decision is read back with its consent id", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "accepted", version: 1, cid: "cid-1", expiresAt: NOW + 90 * DAY });
    expect(await loadConsent(storage, 1, NOW)).toEqual({ consent: "accepted", cid: "cid-1", backfill: false });
  });

  test("a visitor from before the consent log keeps their choice and is backfilled once", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "declined", version: 1, cid: null, expiresAt: NOW + 10 * DAY });

    const first = await loadConsent(storage, 1, NOW);
    expect(first.consent).toBe("declined");
    expect(first.backfill).toBe(true);
    expect(first.cid).toMatch(UUID);

    const second = await loadConsent(storage, 1, NOW);
    expect(second).toEqual({ consent: "declined", cid: first.cid, backfill: false });
  });

  test("a new banner version asks again", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "accepted", version: 1, cid: "cid-1", expiresAt: NOW + 90 * DAY });
    expect((await loadConsent(storage, 2, NOW)).consent).toBeNull();
  });

  test("a record written as \"2.0\" is still version 2", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "accepted", version: 2, cid: "cid-1", expiresAt: NOW + 90 * DAY });
    const record = JSON.parse(storage.data[CONSENT_STORAGE_KEY]!);
    storage.data[CONSENT_STORAGE_KEY] = JSON.stringify({ ...record, ver: "2.0" });
    expect((await loadConsent(storage, 2, NOW)).consent).toBe("accepted");
  });

  test("a record of another version is not accepted", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "accepted", version: 2, cid: "cid-1", expiresAt: NOW + 90 * DAY });
    const record = JSON.parse(storage.data[CONSENT_STORAGE_KEY]!);
    storage.data[CONSENT_STORAGE_KEY] = JSON.stringify({ ...record, ver: "1" });
    expect((await loadConsent(storage, 2, NOW)).consent).toBeNull();
  });

  test("an expired decision asks again", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "accepted", version: 1, cid: "cid-1", expiresAt: NOW - 1 });
    expect((await loadConsent(storage, 1, NOW)).consent).toBeNull();
  });

  test("a hand-edited record is not trusted", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "declined", version: 1, cid: "cid-1", expiresAt: NOW + 90 * DAY });
    const record = JSON.parse(storage.data[CONSENT_STORAGE_KEY]!);
    storage.data[CONSENT_STORAGE_KEY] = JSON.stringify({ ...record, v: "accepted" });
    expect((await loadConsent(storage, 1, NOW)).consent).toBeNull();
  });

  test("storage that throws means no decision, not a crash", async () => {
    const storage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(await loadConsent(storage, 1, NOW)).toEqual({ consent: null, cid: null, backfill: false });
    await saveConsent(storage, { consent: "accepted", version: 1, cid: "cid-1", expiresAt: NOW + DAY });
  });

  test("the server's expiry is adopted for the decision it belongs to", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "accepted", version: 1, cid: "cid-1", expiresAt: NOW + 90 * DAY });
    await adoptExpiry(storage, { consent: "accepted", cid: "cid-1", expiresAt: NOW + 80 * DAY });
    expect(JSON.parse(storage.data[CONSENT_STORAGE_KEY]!).exp).toBe(NOW + 80 * DAY);
    expect((await loadConsent(storage, 1, NOW)).consent).toBe("accepted");
  });

  test("an expiry for a decision another tab has since replaced is ignored", async () => {
    const storage = memoryStorage();
    await saveConsent(storage, { consent: "declined", version: 1, cid: "cid-1", expiresAt: NOW + 5 * DAY });
    await adoptExpiry(storage, { consent: "accepted", cid: "cid-1", expiresAt: NOW + 90 * DAY });
    await adoptExpiry(storage, { consent: "declined", cid: "other", expiresAt: NOW + 90 * DAY });
    expect(await loadConsent(storage, 1, NOW)).toEqual({ consent: "declined", cid: "cid-1", backfill: false });
    expect(JSON.parse(storage.data[CONSENT_STORAGE_KEY]!).exp).toBe(NOW + 5 * DAY);
  });

  test("a record whose version does not parse is left unchanged", async () => {
    const storage = memoryStorage();
    const raw = JSON.stringify({ v: "accepted", cid: "cid-1", ver: "1.1", exp: NOW + 90 * DAY });
    storage.data[CONSENT_STORAGE_KEY] = raw;
    await adoptExpiry(storage, { consent: "accepted", cid: "cid-1", expiresAt: NOW + 80 * DAY });
    expect(storage.data[CONSENT_STORAGE_KEY]).toBe(raw);
  });

  test("ids can be minted where crypto.randomUUID is missing", () => {
    const original = crypto.randomUUID;
    // Older Safari, or a page served from a non-secure origin.
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      expect(newConsentUuid()).toMatch(UUID);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});

describe("concernsConsent (storage events from other tabs)", () => {
  const local = memoryStorage();
  const session = memoryStorage();

  test("the consent record written or removed in another tab", () => {
    expect(concernsConsent({ key: CONSENT_STORAGE_KEY, storageArea: local }, local)).toBe(true);
  });

  test("localStorage cleared in another tab", () => {
    expect(concernsConsent({ key: null, storageArea: local }, local)).toBe(true);
  });

  test("other keys do not", () => {
    expect(concernsConsent({ key: "ob_recent_searches", storageArea: local }, local)).toBe(false);
    expect(concernsConsent({ key: "ph_abc_posthog", storageArea: local }, local)).toBe(false);
  });

  test("sessionStorage does not", () => {
    expect(concernsConsent({ key: CONSENT_STORAGE_KEY, storageArea: session }, local)).toBe(false);
    expect(concernsConsent({ key: null, storageArea: session }, local)).toBe(false);
  });
});
