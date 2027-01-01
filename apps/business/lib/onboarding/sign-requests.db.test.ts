import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { UNDELIVERABLE_EMAIL } from "@openbookings/mailing/email-domain";
import { Client } from "pg";
import { HOST_AGREEMENT_DOC_ID } from "@openbookings/authz/host-agreement";
import { SIGN_REQUEST_TTL_DAYS } from "@openbookings/authz/host-onboarding";
import { applyPendingMigrations } from "@openbookings/db/testing";
import {
  acceptSignRequest,
  cancelSignRequest,
  createSignRequest,
  deleteExpiredSignRequests,
  hashSignToken,
  isWellFormedToken,
  loadSignRequestByToken,
  newSignToken,
  openSignRequest,
  resendSignRequest,
  RESEND_INTERVAL_MS,
  SEND_FAILED_MESSAGE,
  type SignRequestDeps,
} from "./sign-requests";

describe("tokens", () => {
  test("32 random bytes in base64url; only the sha256 is stored", () => {
    const { token, hash } = newSignToken();
    expect(isWellFormedToken(token)).toBe(true);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSignToken(token)).toBe(hash);
    expect(newSignToken().token).not.toBe(token);
  });

  test("anything that isn't a token is never looked up", () => {
    for (const t of ["", "short", "x".repeat(44), "a/b".padEnd(43, "a"), null, 1]) {
      expect(isWellFormedToken(t)).toBe(false);
    }
  });
});

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

const company = {
  legalName: "Sign Test Hotels BV",
  vatNumber: "NL859371246B01",
  registrationNumber: "71920384",
  tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
  fullName: "Gina Manager",
  roleTitle: "General manager",
};
const signer = { name: "Dirk Director", role: "Director", email: "dirk@example.test" };

describeWithDb("sign requests against Postgres", () => {
  let db: Client;
  let now: Date;
  let sent: { kind: string; to: string | string[]; token?: string }[];
  let mailFails: boolean;

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
    now = new Date("2026-12-11T10:00:00.000Z");
    sent = [];
    mailFails = false;
  });
  afterEach(() => db.query("ROLLBACK"));

  const deps = (): SignRequestDeps => ({
    db,
    // The test already runs in a transaction; a savepoint keeps a failed
    // accept from aborting it.
    transaction: async (fn) => {
      await db.query("SAVEPOINT accept");
      try {
        const result = await fn(db);
        await db.query("RELEASE SAVEPOINT accept");
        return result;
      } catch (error) {
        await db.query("ROLLBACK TO SAVEPOINT accept");
        throw error;
      }
    },
    now: () => now,
    acceptsMail: async (email) => !email.endsWith(".con"),
    mail: {
      request: async (m) => {
        if (mailFails) throw new Error("smtp down");
        sent.push({ kind: "request", to: m.to, token: m.token });
      },
      copy: async (m) => void sent.push({ kind: "copy", to: m.to }),
      accepted: async (m) => void sent.push({ kind: "accepted", to: m.to }),
    },
  });

  const host = async (stepData: object = { company }, completed: string[] = ["company"]) => {
    const id = `sign-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Gina Manager', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ($1, $2, $3)`, [
      id,
      completed,
      JSON.stringify(stepData),
    ]);
    return { id, host: { name: "Gina Manager", email: `${id}@example.test` } };
  };

  const ask = async (h: { id: string; host: { name: string; email: string } }) => {
    const result = await createSignRequest(deps(), { userId: h.id, host: h.host, signer });
    expect(result.ok).toBe(true);
    return sent.filter((m) => m.kind === "request").at(-1)!.token!;
  };

  const legalOf = async (userId: string) =>
    (await db.query(`SELECT step_data->'legal-n-boring' AS legal FROM host_onboarding WHERE user_id = $1`, [userId]))
      .rows[0]?.legal;
  const requestCount = async (userId: string) =>
    Number(
      (await db.query(`SELECT count(*) FROM host_agreement_sign_requests WHERE requested_by_user_id = $1`, [userId]))
        .rows[0].count,
    );

  test("a request needs the company step done", async () => {
    const h = await host({ company: { legalName: "Half" } }, []);
    const result = await createSignRequest(deps(), { userId: h.id, host: h.host, signer });
    expect(result).toEqual({ ok: false, error: "Finish your company details first." });
  });

  test("the signer's name, role and email are checked", async () => {
    const h = await host();
    const result = await createSignRequest(deps(), { userId: h.id, host: h.host, signer: { name: "", role: "x", email: "no" } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fieldErrors ?? {}).sort()).toEqual(["email", "name"]);
  });

  test("a signer whose domain can't receive email is refused, and nothing is stored or sent", async () => {
    const h = await host();
    const result = await createSignRequest(deps(), { userId: h.id, host: h.host, signer: { ...signer, email: "jan@gmail.con" } });
    expect(result).toMatchObject({ ok: false, fieldErrors: { email: UNDELIVERABLE_EMAIL } });
    expect(await requestCount(h.id)).toBe(0);
    expect(sent).toEqual([]);
  });

  test("a request stores the hash, expires after the TTL and emails the link to the signer", async () => {
    const h = await host();
    const token = await ask(h);
    const row = (await db.query(`SELECT * FROM host_agreement_sign_requests WHERE requested_by_user_id = $1`, [h.id])).rows[0];
    expect(row.token_hash).toBe(hashSignToken(token));
    expect(row.doc_id).toBe(HOST_AGREEMENT_DOC_ID);
    expect(row.legal_company_name).toBe(company.legalName);
    expect(row.expires_at.getTime() - now.getTime()).toBe(SIGN_REQUEST_TTL_DAYS * 86_400_000);
    expect(sent).toEqual([{ kind: "request", to: signer.email, token }]);
    expect(await openSignRequest(deps(), h.id)).toMatchObject({ signerName: signer.name, signerEmail: signer.email });
    expect(await loadSignRequestByToken(deps(), token)).toMatchObject({
      signerName: signer.name,
      signerRole: signer.role,
      legalCompanyName: company.legalName,
      hostName: "Gina Manager",
    });
  });

  test("accepting writes the signer's record into the host's row and deletes the request", async () => {
    const h = await host();
    const token = await ask(h);
    const result = await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "198.51.100.9" });
    expect(result).toEqual({ ok: true, signedAt: now.toISOString(), legalCompanyName: company.legalName, done: true });

    const legal = await legalOf(h.id);
    expect(legal.hostAgreement).toMatchObject({
      docId: HOST_AGREEMENT_DOC_ID,
      signerName: signer.name,
      signerRole: signer.role,
      signerEmail: signer.email,
      signedVia: "link",
      signerIp: "198.51.100.9",
      legalCompanyName: company.legalName,
    });
    expect(await requestCount(h.id)).toBe(0);
    expect(sent.slice(1)).toEqual([
      { kind: "copy", to: [signer.email, h.host.email] },
      { kind: "accepted", to: h.host.email },
    ]);
  });

  test("a link works once", async () => {
    const h = await host();
    const token = await ask(h);
    expect((await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).ok).toBe(true);
    expect(await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "y" })).toEqual({ ok: false, reason: "expired" });
    expect((await legalOf(h.id)).hostAgreement.signerIp).toBe("x");
  });

  test("the signer must confirm they're authorised", async () => {
    const h = await host();
    const token = await ask(h);
    expect(await acceptSignRequest(deps(), { token, authorised: "yes", docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).toEqual({
      ok: false,
      reason: "not-authorised",
    });
    expect(await requestCount(h.id)).toBe(1);
  });

  test("a new request replaces the old one, and the old link stops working", async () => {
    const h = await host();
    const first = await ask(h);
    const second = await ask(h);
    expect(await requestCount(h.id)).toBe(1);
    expect(await loadSignRequestByToken(deps(), first)).toBeNull();
    expect(await acceptSignRequest(deps(), { token: first, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).toEqual({ ok: false, reason: "expired" });
    expect((await acceptSignRequest(deps(), { token: second, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).ok).toBe(true);
  });

  test("an expired link can't be opened or accepted, and the sweep deletes it", async () => {
    const h = await host();
    const token = await ask(h);
    now = new Date(now.getTime() + SIGN_REQUEST_TTL_DAYS * 86_400_000);
    expect(await loadSignRequestByToken(deps(), token)).toBeNull();
    expect(await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).toEqual({ ok: false, reason: "expired" });
    expect(await deleteExpiredSignRequests(db, now)).toBeGreaterThanOrEqual(1);
    expect(await requestCount(h.id)).toBe(0);
    expect(await legalOf(h.id)).toBeNull();
  });

  test("the sweep leaves open requests alone", async () => {
    const h = await host();
    await ask(h);
    await deleteExpiredSignRequests(db, now);
    expect(await requestCount(h.id)).toBe(1);
  });

  test("a renamed company refuses the acceptance until the host asks again", async () => {
    const h = await host();
    const token = await ask(h);
    await db.query(
      `UPDATE host_onboarding SET step_data = jsonb_set(step_data, '{company,legalName}', '"Renamed BV"') WHERE user_id = $1`,
      [h.id],
    );
    expect(await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).toEqual({
      ok: false,
      reason: "company-changed",
    });
    expect(await legalOf(h.id)).toBeNull();
  });

  test("a page that shows an older version is refused; the link keeps working for the one in force", async () => {
    const h = await host();
    const token = await ask(h);
    await db.query(`UPDATE host_agreement_sign_requests SET doc_id = 'host-agreement@0.9' WHERE requested_by_user_id = $1`, [h.id]);
    expect(await acceptSignRequest(deps(), { token, authorised: true, docId: "host-agreement@0.9", ip: "x" })).toEqual({ ok: false, reason: "outdated" });
    expect(await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).toMatchObject({ ok: true });
  });

  test("when the host accepted meanwhile, the host's record stands and the request goes", async () => {
    const h = await host();
    const token = await ask(h);
    const own = { signedAt: "2026-12-10T09:00:00.000Z", signerIp: "203.0.113.1", docId: HOST_AGREEMENT_DOC_ID, signedVia: "self" };
    await db.query(
      `UPDATE host_onboarding SET step_data = step_data || jsonb_build_object('legal-n-boring', jsonb_build_object('hostAgreement', $2::jsonb)) WHERE user_id = $1`,
      [h.id, JSON.stringify(own)],
    );
    expect(await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" })).toEqual({
      ok: false,
      reason: "already-accepted",
      done: true,
    });
    expect((await legalOf(h.id)).hostAgreement).toEqual(own);
    expect(await requestCount(h.id)).toBe(0);
  });

  test("an accepted agreement can't be asked for again", async () => {
    const h = await host();
    const token = await ask(h);
    await acceptSignRequest(deps(), { token, authorised: true, docId: HOST_AGREEMENT_DOC_ID, ip: "x" });
    expect(await createSignRequest(deps(), { userId: h.id, host: h.host, signer })).toEqual({
      ok: false,
      error: "The Host Agreement is already accepted.",
    });
  });

  test("resending waits ten minutes, then issues a new link", async () => {
    const h = await host();
    const first = await ask(h);
    expect((await resendSignRequest(deps(), { userId: h.id, host: h.host })).ok).toBe(false);
    now = new Date(now.getTime() + RESEND_INTERVAL_MS);
    expect((await resendSignRequest(deps(), { userId: h.id, host: h.host })).ok).toBe(true);
    const second = sent.at(-1)!.token!;
    expect(second).not.toBe(first);
    expect(await loadSignRequestByToken(deps(), first)).toBeNull();
    expect(await loadSignRequestByToken(deps(), second)).not.toBeNull();
  });

  test("a resend whose email fails keeps the old link, and can be tried again straight away", async () => {
    const h = await host();
    const first = await ask(h);
    now = new Date(now.getTime() + RESEND_INTERVAL_MS);
    mailFails = true;
    expect(await resendSignRequest(deps(), { userId: h.id, host: h.host })).toEqual({
      ok: false,
      error: SEND_FAILED_MESSAGE,
    });
    expect(await loadSignRequestByToken(deps(), first)).not.toBeNull();
    mailFails = false;
    expect((await resendSignRequest(deps(), { userId: h.id, host: h.host })).ok).toBe(true);
    expect(await loadSignRequestByToken(deps(), first)).toBeNull();
    expect(await loadSignRequestByToken(deps(), sent.at(-1)!.token!)).not.toBeNull();
  });

  test("a new request whose email fails leaves the earlier request and its link as they were", async () => {
    const h = await host();
    const first = await ask(h);
    mailFails = true;
    const other = { name: "Petra Partner", role: "Partner", email: "petra@example.test" };
    expect(await createSignRequest(deps(), { userId: h.id, host: h.host, signer: other })).toEqual({
      ok: false,
      error: SEND_FAILED_MESSAGE,
    });
    expect(await loadSignRequestByToken(deps(), first)).not.toBeNull();
    expect((await openSignRequest(deps(), h.id))?.signerName).toBe(signer.name);
  });

  test("a first request whose email fails is not kept", async () => {
    const h = await host();
    mailFails = true;
    expect((await createSignRequest(deps(), { userId: h.id, host: h.host, signer })).ok).toBe(false);
    expect(await requestCount(h.id)).toBe(0);
  });

  test("cancelling withdraws the request", async () => {
    const h = await host();
    const token = await ask(h);
    await cancelSignRequest(deps(), h.id);
    expect(await loadSignRequestByToken(deps(), token)).toBeNull();
    expect(await openSignRequest(deps(), h.id)).toBeNull();
  });
});
