import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client, PoolClient } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { CONNECT_OWNER_METADATA_KEY } from "@openbookings/stripe";
import { writeAgreementRecord } from "./agreement-record";
import { agreementsToAccept } from "./agreements";
import { completeOnboardingFor } from "./complete";
import { recordSelfAcceptance } from "./self-accept";
import { acceptSignRequest, createSignRequest, loadSignRequestByToken, type SignRequestDeps } from "./sign-requests";
import { lockedChanges } from "./wizard-writes";

const company = {
  legalName: "Two Versions Hotels B.V.", vatNumber: "NL859371246B01", registrationNumber: "71920384", tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
  fullName: "Jane de Vries", roleTitle: "General manager",
};
const hotel = {
  name: "Hotel Two Versions", rooms: 42, phone: "+31 20 123 4567",
  address: { streetAddress: "Herengracht 214", city: "Amsterdam", postalCode: "1016 BS", country: "NL" }, coordinates: [4.89, 52.37],
};
const CURRENT = "host-agreement@1.12";
const NEXT = "host-agreement@1.13";

describeWithDb("a Host Agreement announced while a host signs up", () => {
  let db: Client;
  const source = process.env.LEGAL_SOURCE;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(() => db.end());
  beforeEach(async () => {
    process.env.LEGAL_SOURCE = "host-agreement";
    await beginLegalTest(db);
    await emptyLegalTables(db);
    await publish(db, await midnight(db, -10), [{ document: "host-agreement", version: "1.12" }]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
    if (source === undefined) delete process.env.LEGAL_SOURCE;
    else process.env.LEGAL_SOURCE = source;
  });

  const transaction = async <T>(fn: (tx: PoolClient) => Promise<T>): Promise<T> => fn(db as unknown as PoolClient);
  const announceNext = async (changeType: "material" | "editorial" = "material") =>
    publish(db, await midnight(db, 31), [{ document: "host-agreement", version: "1.13", summary: "Commission changes." }], { changeType });
  /** As release day does: 1.13 is in force. */
  const releaseDay = async () => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("UPDATE legal_releases SET announced_at = now() - interval '31 days', effective_at = $1 WHERE change_type IS NOT NULL", [await midnight(db, 0)]);
    await db.query("SET LOCAL session_replication_role = origin");
  };
  const host = async () => {
    const id = `two-${crypto.randomUUID()}`;
    const email = `${id}@example.test`;
    const stripe = `acct_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Jane', $2, true, 'business')`, [id, email]);
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ($1, '{company,hotel}', $2)`, [id, JSON.stringify({ company, hotel, stripe_account_id: stripe })]);
    return { id, email };
  };
  const accept = (h: { id: string; email: string }, docId: string) =>
    recordSelfAcceptance(transaction, { userId: h.id, email: h.email, ip: "203.0.113.7", now: new Date(), docId });
  const complete = (h: { id: string; email: string }) =>
    completeOnboardingFor(
      { db, transaction, retrieveAccount: async (id) => ({ id, details_submitted: true, requirements: { currently_due: [], eventually_due: [] }, metadata: { [CONNECT_OWNER_METADATA_KEY]: h.id } }) as never },
      h,
    );
  const consents = async (h: { id: string }) =>
    (await db.query(`SELECT doc_id, acceptance_kind, content_hash, document_url FROM org_consent WHERE signed_by_user_id = $1 ORDER BY doc_id`, [h.id])).rows;

  test("both are asked for, the upcoming one with its changes and its date; an editorial one is not", async () => {
    expect((await agreementsToAccept(db)).upcoming).toBeNull();
    await announceNext();
    const { current, upcoming } = await agreementsToAccept(db);
    expect(current).toMatchObject({ docId: CURRENT, version: "1.12", documentUrl: "/legal/host-agreement/v/1.12" });
    expect(upcoming).toMatchObject({ docId: NEXT, version: "1.13", documentUrl: "/legal/host-agreement/v/1.13", summary: "Commission changes." });
    expect(upcoming!.effectiveAt!.toISOString()).toBe(await midnight(db, 31));
  });

  test("not for an editorial change", async () => {
    await announceNext("editorial");
    expect((await agreementsToAccept(db)).upcoming).toBeNull();
  });

  test("while the texts come from the repo, only the version in the code", async () => {
    await announceNext();
    process.env.LEGAL_SOURCE = "repo";
    expect((await agreementsToAccept(db)).upcoming).toBeNull();
  });

  test("two acceptances are stored, each with its version, hash and kind", async () => {
    await announceNext();
    const h = await host();
    expect((await accept(h, CURRENT)).kind).toBe("signed");
    expect(await complete(h)).toEqual({ ok: false, reason: "agreement" });
    expect((await accept(h, NEXT)).kind).toBe("signed");
    expect((await complete(h)).ok).toBe(true);
    const hashes = Object.fromEntries((await db.query(`SELECT version, content_hash FROM legal_versions`)).rows.map((r) => [r.version, r.content_hash]));
    expect(await consents(h)).toEqual([
      { doc_id: CURRENT, acceptance_kind: "signup", content_hash: hashes["1.12"], document_url: "/legal/host-agreement/v/1.12" },
      { doc_id: NEXT, acceptance_kind: "upcoming", content_hash: hashes["1.13"], document_url: "/legal/host-agreement/v/1.13" },
    ]);
  });

  test("the upcoming one can't be accepted first, and nothing else can be accepted at all", async () => {
    await announceNext();
    const h = await host();
    for (const docId of [NEXT, "host-agreement@1.11", ""]) expect(await accept(h, docId)).toEqual({ kind: "outdated" });
  });

  test("announced after the host accepted: they still have to accept it before they finish", async () => {
    const h = await host();
    await accept(h, CURRENT);
    await announceNext();
    expect(await complete(h)).toEqual({ ok: false, reason: "agreement" });
  });

  test("release day passes: an acceptance of the upcoming one counts, and both are kept", async () => {
    await announceNext();
    const h = await host();
    await accept(h, CURRENT);
    await accept(h, NEXT);
    await releaseDay();
    expect((await agreementsToAccept(db)).current.docId).toBe(NEXT);
    expect(lockedChanges({ company, "legal-n-boring": (await legal(h)) } as never, { legalName: "Other" }, await agreementsToAccept(db))).toHaveProperty("legalName");
    expect((await complete(h)).ok).toBe(true);
    expect((await consents(h)).map((c) => c.doc_id)).toEqual([CURRENT, NEXT]);
  });

  test("release day passes with a page still open: the old version isn't accepted any more", async () => {
    await announceNext();
    const h = await host();
    await releaseDay();
    expect(await accept(h, CURRENT)).toEqual({ kind: "outdated" });
    expect((await accept(h, NEXT)).kind).toBe("signed");
    expect((await complete(h)).ok).toBe(true);
    expect((await consents(h)).map((c) => [c.doc_id, c.acceptance_kind])).toEqual([[NEXT, "signup"]]);
  });

  const legal = async (h: { id: string }) => (await db.query(`SELECT step_data->'legal-n-boring' AS l FROM host_onboarding WHERE user_id = $1`, [h.id])).rows[0].l;

  test("accepting and completing keep an announcement, a new date or a withdrawal waiting until they are done", async () => {
    const locks = async () => (await db.query(`SELECT count(*)::int AS n FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'advisory' AND mode = 'ShareLock'`)).rows[0].n;
    const h = await host();
    for (const act of [() => accept(h, CURRENT), () => complete(h)]) {
      await db.query("SAVEPOINT act");
      expect(await locks()).toBe(0);
      const result = await act();
      expect(result).toMatchObject("kind" in result ? { kind: "signed" } : { ok: true });
      expect(await locks()).toBe(1);
      await db.query("ROLLBACK TO SAVEPOINT act");
      await db.query(
        `UPDATE host_onboarding SET completed_steps = completed_steps || '{agreement}', step_data = step_data || jsonb_build_object('legal-n-boring', jsonb_build_object('hostAgreement', $2::jsonb)) WHERE user_id = $1`,
        [h.id, JSON.stringify({ docId: CURRENT, version: "1.12", signedAt: new Date().toISOString(), signerIp: "x", documentUrl: "/legal/host-agreement/v/1.12", signerName: "Jane", signerRole: "Owner", signerEmail: h.email, signedVia: "self", kind: "signup" })],
      );
    }
  });

  test("a second write of the same version is refused, whatever its caller decided on", async () => {
    const h = await host();
    await accept(h, CURRENT);
    const record = (await legal(h)).hostAgreement;
    const run = async <T,>(text: string, values?: unknown[]) => (await db.query(text, values)).rows as T[];
    expect(await writeAgreementRecord(run, h.id, { ...record, signerIp: "second" })).toBe(false);
    expect((await legal(h)).hostAgreement).toEqual(record);
  });

  test("release day passes before the signer opens the link: it works for the new version", async () => {
    let token = "";
    const deps: SignRequestDeps = { db, transaction, acceptsMail: async () => true, mail: { request: async (m) => void (token = m.token), copy: async () => {}, accepted: async () => {} } };
    await announceNext();
    const h = await host();
    await createSignRequest(deps, { userId: h.id, host: { name: "Jane", email: h.email }, signer: { name: "Dirk", role: "Director", email: "dirk@example.test" } });
    await releaseDay();
    expect(await acceptSignRequest(deps, { token, authorised: true, docId: NEXT, ip: "x" })).toMatchObject({ ok: true, done: true });
  });

  describe("when someone else signs", () => {
    let sent: string[];
    let token: string;
    const deps = (): SignRequestDeps => ({
      db,
      transaction,
      acceptsMail: async () => true,
      mail: {
        request: async (m) => void (token = m.token),
        copy: async (m) => void sent.push(`copy ${m.record.version}`),
        accepted: async () => void sent.push("accepted"),
      },
    });
    const sign = (docId: string) => acceptSignRequest(deps(), { token, authorised: true, docId, ip: "x" });

    test("the link works until both are accepted, and the host hears it once", async () => {
      sent = [];
      await announceNext();
      const h = await host();
      await createSignRequest(deps(), { userId: h.id, host: { name: "Jane", email: h.email }, signer: { name: "Dirk", role: "Director", email: "dirk@example.test" } });
      expect(await sign(CURRENT)).toMatchObject({ ok: true, done: false });
      // A second click, or an answer that got lost.
      expect(await sign(CURRENT)).toEqual({ ok: false, reason: "already-accepted", done: false });
      expect((await loadSignRequestByToken(deps(), token))!.legal).toMatchObject({ hostAgreement: { docId: CURRENT } });
      expect(await sign(NEXT)).toMatchObject({ ok: true, done: true });
      expect(await loadSignRequestByToken(deps(), token)).toBeNull();
      expect(sent).toEqual(["copy 1.12", "copy 1.13", "accepted"]);
      expect((await complete(h)).ok).toBe(true);
      expect(await consents(h)).toHaveLength(2);
    });
  });
});
