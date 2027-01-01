import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { contentHash } from "../hash";
import { byVersion, inForce, legalTexts, listVersions, upcoming } from "../read";
import { beginLegalTest, draftVersion, emptyLegalTables, legalTestDb, midnight, publish } from "../testing";
import type { LegalDocument, LegalFacts } from "../types";
import { deleteDraft, loadDraft, saveDraft, startDraft, type Draft } from "./drafts";
import { announce, checkRelease, postpone, withdraw, type ReleaseInput, type RunningApp } from "./release";

const REV3 = "annex-b-2026-10-30-rev3";
const REV4 = "annex-b-2026-12-18-rev4";
const APPS: RunningApp[] = ["web", "business", "support-bot"].map((app) => ({ app, policyVersions: [REV3, REV4], fromDatabase: ["host-agreement", "host-privacy", "terms", "privacy"] }));
const BY = { actor: "staff@example.test", reason: "Because" };

const HOST: LegalFacts = {
  cancellationPolicy: REV4, commissionPercent: 4.5, commissionNoticeDays: 30, terminationNoticeDays: 30, freeCancellationFlexHours: 24,
  freeCancellationStandardDays: 7, hostRefundReviewDays: 14, guestProblemReportHours: 72, hostFixWindowMinutes: 30, exceptionAnswerHours: 72,
  nonRefundableAdvicePercent: 10, reviewOpensHours: 24, reviewWindowDays: 30, moderationDeadlineHours: 72,
};
const GUEST: LegalFacts = { cancellationPolicy: REV4, guestProblemReportHours: 72, exceptionAnswerHours: 72, reviewOpensHours: 24, reviewWindowDays: 30, moderationDeadlineHours: 72 };
const section = (text: string, id = "a") => `<Section id="${id}" title="A">\n\n${text}\n\n</Section>\n`;
const EN = section("4.5%, 10%, 30 minutes, 24 hours, 72 hours, 7 days, 14 days, 30 days");
const NL = section("24 uur, 72 uur, 30 dagen");

describeWithDb("releases", () => {
  let db: Client;
  let day: (n: number) => Promise<string>;
  beforeAll(async () => {
    db = await legalTestDb();
    day = async (n) => (await db.query(`SELECT to_char((now() AT TIME ZONE 'Europe/Amsterdam')::date + $1::int, 'YYYY-MM-DD') AS day`, [n])).rows[0].day;
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await beginLegalTest(db);
    await emptyLegalTables(db);
    await publish(db, await midnight(db, 0), [
      { document: "host-agreement", version: "1.12", facts: HOST, texts: [{ markdown: EN }] },
      { document: "terms", version: "2026-12-18", facts: GUEST, texts: [{ markdown: EN }, { locale: "nl", markdown: NL, translationStatus: "draft" }] },
    ]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  /** A draft ready to announce, with `change` applied. */
  async function ready(document: LegalDocument, change: Partial<Draft> = {}): Promise<Draft> {
    const draft = (await loadDraft(db, await startDraft(db, document)))!;
    expect(await saveDraft(db, { ...draft, summary: "What changed.", ...change })).toEqual([]);
    return (await loadDraft(db, draft.id))!;
  }
  const input = async (drafts: Draft[], change: Partial<ReleaseInput> = {}): Promise<ReleaseInput> => ({
    drafts: drafts.map(({ id, revision }) => ({ id, revision })),
    changeType: "material",
    urgentGround: null,
    explanation: null,
    day: await day(31),
    ...change,
  });
  const problems = async (drafts: Draft[], change: Partial<ReleaseInput> = {}, apps = APPS) => (await checkRelease(db, await input(drafts, change), apps)).problems;
  const english = (draft: Draft, markdown: string) => draft.texts.map((t) => (t.locale === "en" ? { ...t, markdown } : t));
  async function announced(drafts: Draft[], change: Partial<ReleaseInput> = {}): Promise<string> {
    const result = await announce(db, await input(drafts, change), BY, APPS);
    if (!result.ok) throw new Error(result.error);
    return result.releaseId;
  }

  describe("the checks", () => {
    test("nothing blocks a good release", async () => {
      expect(await problems([await ready("host-agreement"), await ready("terms")])).toEqual([]);
    });

    test("a leftover placeholder, or a section that exists in one language only", async () => {
      const draft = await ready("terms");
      const open = await ready("terms", { texts: english(draft, `${EN}${section("Registered under [KVK].", "b")}`) });
      expect(await problems([open])).toEqual(["Terms, English: [KVK] is not filled in", "Terms, Nederlands: the sections are not the same as in English"]);
    });

    test("a tag that got into the draft without the editor", async () => {
      const draft = await ready("terms");
      await db.query(`UPDATE legal_texts SET markdown = '<Oops>x</Oops>' WHERE version_id = $1 AND locale = 'nl'`, [draft.id]);
      expect(await problems([draft])).toContain("Terms, Nederlands: Line 1: <Oops> is not a tag of the legal texts");
    });

    test("a fact that is missing, or that one language doesn't state", async () => {
      const { reviewWindowDays: _, ...rest } = GUEST;
      expect(await problems([await ready("terms", { facts: rest })])).toEqual(["Terms: Review window days is not filled in"]);
      const draft = await ready("terms");
      const dutch = draft.texts.map((t) => (t.locale === "nl" ? { ...t, markdown: section("24 uur, 72 uur, 60 dagen") } : t));
      expect(await problems([await ready("terms", { texts: dutch })])).toEqual(["Terms, Nederlands: Review window days: 30 days is not in the text"]);
    });

    test("a cancellation change goes out in both texts together, not in one", async () => {
      const host = await ready("host-agreement", { facts: { ...HOST, cancellationPolicy: REV3 } });
      const guest = await ready("terms", { facts: { ...GUEST, cancellationPolicy: REV3 } });
      expect(await problems([host])).toEqual([`Cancellation policy: Host Agreement says ${REV3}, Terms 2026-12-18 says ${REV4}`]);
      expect(await problems([guest])).toEqual([`Cancellation policy: Terms says ${REV3}, Host Agreement 1.12 says ${REV4}`]);
      expect(await problems([host, guest])).toEqual([]);
    });

    test("facts are compared with the text that applies on the release day, and with later ones", async () => {
      const guest = await ready("terms", { facts: { ...GUEST, cancellationPolicy: REV3 } });
      await announced([await ready("host-agreement", { facts: { ...HOST, cancellationPolicy: REV3 } }), guest], { day: await day(40) });
      // moderationDeadlineHours and consentYears are what the privacy text shares with the others.
      await publish(db, await midnight(db, 0), [{ document: "privacy", version: "p1", texts: [{ markdown: EN }] }]);
      const privacy = { messageDays: 30, moderationDeadlineHours: 24, moderationRecordMonths: 1, consentYears: 1, appGuestNameDays: 30, recentSearchDays: 30, supportBotDays: 30 };
      const draft = await ready("privacy", { facts: privacy, texts: [{ ...(await legalTexts(db, "privacy", "p1"))[0]!, markdown: section("30 days, 24 hours, 1 month, 1 year") }] });
      const found = await problems([draft], { day: await day(35) });
      expect(found.map((p) => p.match(/(?:Host Agreement|Terms) \S+ says/)?.[0])).toEqual([
        "Host Agreement 1.12 says", "Host Agreement 1.13 says", "Terms 2026-12-18 says", `Terms ${guest.version} says`,
      ]);
    });

    test("an app that doesn't know the rules, or doesn't answer", async () => {
      const drafts = [await ready("host-agreement"), await ready("terms")];
      const apps = [APPS[0]!, { app: "business", policyVersions: null, fromDatabase: null }, { ...APPS[2]!, policyVersions: [REV3] }];
      expect(await problems(drafts, {}, apps)).toEqual(["business doesn't answer", `support-bot doesn't know ${REV4} yet. Deploy it first.`]);
      expect(await problems(drafts, {}, [])).toEqual(["no app was asked which rules it knows"]);
    });

    test("a site that still shows the text from its own files: the links in the email would lead nowhere", async () => {
      const draft = await ready("terms");
      expect(await problems([draft], {}, [{ ...APPS[0]!, fromDatabase: ["privacy"] }, APPS[1]!, APPS[2]!])).toEqual(["web doesn't read the Terms from the database. Set LEGAL_SOURCE first."]);
      expect(await problems([draft], {}, [APPS[0]!, { ...APPS[1]!, fromDatabase: [] }, APPS[2]!])).toEqual([]);
      // Web stores the agreement with a booking, and Roy quotes it.
      const agreement = await ready("host-agreement");
      // One that can't say what it reads (down, or from before it could) stops it too.
      for (const silent of [0, 2]) {
        const apps = APPS.map((a, i) => (i === silent ? { ...a, fromDatabase: null } : a));
        expect(await problems([draft], {}, apps)).toEqual([`${APPS[silent]!.app} doesn't answer`]);
      }
      const elsewhere = [{ ...APPS[0]!, fromDatabase: ["terms"] }, APPS[1]!, { ...APPS[2]!, fromDatabase: [] }];
      expect((await problems([agreement], {}, elsewhere)).filter((p) => p.includes("LEGAL_SOURCE"))).toEqual(
        ["web", "support-bot"].map((app) => `${app} doesn't read the Host Agreement from the database. Set LEGAL_SOURCE first.`),
      );
    });

    test("a document that already has an upcoming version", async () => {
      await announced([await ready("terms")]);
      expect(await problems([await ready("terms")], { day: await day(60) })).toEqual(["Terms already has an upcoming version"]);
    });

    test("a date without enough notice, or none at all", async () => {
      const draft = await ready("terms");
      expect(await problems([draft], { day: await day(30) })).toEqual([`the date has to be at least 31 days ahead: ${await day(31)} or later`]);
      for (const wrong of ["", "2027-02-30", "tomorrow", "2027-3-1"]) expect(await problems([draft], { day: wrong })).toEqual(["pick a date"]);
      expect(await problems([draft], { day: await day(0), changeType: "editorial" })).toEqual([`the date has to be tomorrow or later: ${await day(1)}`]);
      expect(await problems([draft], { day: await day(1), changeType: "editorial" })).toEqual([]);
      const urgent = { changeType: "urgent", urgentGround: "legal_duty", explanation: "A new law." } as const;
      expect(await problems([draft], { ...urgent, day: await day(1) })).toEqual([]);
    });

    test("a version without a summary", async () => {
      expect(await problems([await ready("terms", { summary: " " })])).toEqual(["Terms: the summary is empty"]);
    });

    test("a number that changes in the fact but not in the text", async () => {
      expect(await problems([await ready("host-agreement", { facts: { ...HOST, commissionPercent: 10 } })])).toEqual([
        "Host Agreement, English: Commission percent went from 4.5 to 10, but the text didn't change with it. Write {{facts.commissionPercent}} where it belongs.",
      ]);
    });

    test("an explanation with something left open", async () => {
      const urgent = { changeType: "urgent", urgentGround: "legal_duty", explanation: "Because of [LAW]." } as const;
      expect(await problems([await ready("terms")], urgent)).toEqual(["explanation: [LAW] is not filled in"]);
    });

    test("an editorial change that changes a fact", async () => {
      const draft = await ready("terms", { facts: { ...GUEST, reviewWindowDays: 60 }, texts: english(await ready("terms"), section("24 hours, 72 hours, 60 days")) });
      expect((await problems([draft], { changeType: "editorial", day: await day(1) })).at(0)).toBe("Terms: an editorial change can't change a fact");
    });

    test("an urgent change without its ground or explanation, and those on another type", async () => {
      const draft = await ready("terms");
      expect(await problems([draft], { changeType: "urgent", explanation: " " })).toEqual(["an urgent change needs one of the two legal grounds", "an urgent change needs an explanation"]);
      expect(await problems([draft], { urgentGround: "legal_duty" })).toEqual(["only an urgent change has a legal ground"]);
      expect(await problems([draft], { changeType: "huge" as never })).toEqual(["pick a type of change"]);
    });

    test("no draft, two of one document, one that is gone, one that changed after it was opened", async () => {
      expect(await problems([])).toEqual(["pick at least one draft"]);
      expect(await problems([await ready("terms"), await ready("terms")])).toEqual(["Terms is in this release twice"]);
      const gone = await ready("terms");
      await deleteDraft(db, gone.id, gone.revision);
      expect(await problems([gone])).toEqual(["a draft is gone, or already announced"]);
      const draft = await ready("terms");
      await saveDraft(db, { ...draft, summary: "Other." });
      expect(await problems([draft])).toEqual(["Terms: changed after you opened it. Look at it again."]);
    });
  });

  test("announcing locks exactly what was checked, with the numbers filled in", async () => {
    const draft = await ready("terms");
    const texts = english(draft, EN.replace("30 days", "{{facts.reviewWindowDays}} days"));
    const ready2 = await ready("terms", { version: "next", texts });
    await announced([ready2]);
    const stored = await legalTexts(db, "terms", "next");
    expect(stored[0]!.markdown).toBe(EN);
    const version = (await upcoming(db, "terms"))!;
    expect(version).toMatchObject({ version: "next", facts: GUEST, contentHash: contentHash({ document: "terms", version: "next", facts: GUEST, texts: stored }) });
    expect(version.effectiveAt.toISOString()).toBe(await midnight(db, 31));
    expect((await inForce(db, "terms")).version).toBe("2026-12-18");
    const { rows } = await db.query(`SELECT event, actor, reason, old_effective_at, new_effective_at FROM legal_events`);
    expect(rows).toEqual([{ event: "announced", ...BY, old_effective_at: null, new_effective_at: version.effectiveAt }]);
  });

  test("a refused announcement writes nothing", async () => {
    const draft = await ready("terms", { summary: "" });
    const before = await loadDraft(db, draft.id);
    expect(await announce(db, await input([draft]), BY, APPS)).toEqual({ ok: false, error: "Terms: the summary is empty" });
    expect(await loadDraft(db, draft.id)).toEqual(before);
    expect((await db.query("SELECT 1 FROM legal_events")).rows).toEqual([]);
    expect(await upcoming(db, "terms")).toBeNull();
  });

  test("the whole road: draft, announce, postpone, release, and the old version still there", async () => {
    const draft = await ready("terms", { version: "next" });
    const id = await announced([draft]);
    expect(await postpone(db, id, await day(20), BY)).toEqual({ ok: false, error: "the new date has to be later than the one announced" });
    expect(await postpone(db, id, await day(45), BY)).toEqual({ ok: true });
    const at = new Date(await midnight(db, 45));
    expect((await inForce(db, "terms", new Date(at.getTime() - 1000))).version).toBe("2026-12-18");
    expect((await inForce(db, "terms", at)).version).toBe("next");
    expect((await listVersions(db, "terms", at)).map((v) => [v.version, v.status])).toEqual([["next", "in_force"], ["2026-12-18", "replaced"]]);
    expect((await legalTexts(db, "terms", "2026-12-18"))[0]!.markdown).toBe(EN);
    const { rows } = await db.query(`SELECT event, old_effective_at, new_effective_at FROM legal_events WHERE event = 'postponed'`);
    expect(rows).toEqual([{ event: "postponed", old_effective_at: new Date(await midnight(db, 31)), new_effective_at: at }]);
  });

  test("a withdrawn version stays readable, and makes room for another", async () => {
    const id = await announced([await ready("terms", { version: "wrong" })]);
    expect(await withdraw(db, id, BY)).toEqual({ ok: true });
    expect(await withdraw(db, id, BY)).toEqual({ ok: false, error: "this release is not upcoming any more" });
    expect(await postpone(db, id, await day(60), BY)).toEqual({ ok: false, error: "this release is not upcoming any more" });
    expect((await byVersion(db, "terms", "wrong")).version).toBe("wrong");
    await announced([await ready("terms", { version: "right" })]);
    expect((await upcoming(db, "terms"))!.version).toBe("right");
  });

  describe("who is told", () => {
    const user = async (id: string, type: "business" | "private", email = `${id}@example.test`) => {
      await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", "updatedAt", account_type) VALUES ($1, 'T', $2, true, now(), $3)`, [id, email, type]);
    };
    const member = async (userId: string, org: string, role: string) => {
      await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now()) ON CONFLICT DO NOTHING`, [org]);
      await db.query(`INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES ($1, $2, $3, $4, now())`, [crypto.randomUUID(), org, userId, role]);
    };
    const told = async (event = "announced") =>
      Object.fromEntries(
        (
          await db.query(
            `SELECT n.email, n.documents FROM legal_notices n JOIN legal_events e ON e.id = n.event_id WHERE e.event = $1 AND n.email LIKE 't0089-%' ORDER BY n.email`,
            [event],
          )
        ).rows.map((r) => [(r.email as string).replace("t0089-", "").replace("@example.test", ""), r.documents]),
      );

    beforeEach(async () => {
      await user("t0089-owner", "business", "T0089-Owner@example.test");
      await user("t0089-manager", "business");
      await user("t0089-staff", "business");
      await user("t0089-alone", "business");
      await user("t0089-guest", "private");
      await user("t0089-deleted", "private");
      await db.query(`UPDATE "user" SET deleted_at = now() WHERE id = 't0089-deleted'`);
      await member("t0089-owner", "t0089-a", "owner");
      await member("t0089-owner", "t0089-b", "owner");
      await member("t0089-manager", "t0089-a", "member,admin");
      await member("t0089-staff", "t0089-a", "member");
    });

    test("owners and admins for the Host Agreement, guests for the Terms, each once", async () => {
      await announced([await ready("host-agreement"), await ready("terms")]);
      expect(await told()).toEqual({ guest: ["terms"], manager: ["host-agreement"], owner: ["host-agreement"] });
    });

    test("every business user for their privacy notice, in one email with the Host Agreement", async () => {
      const facts = { moderationRecordMonths: 1, consentYears: 1, messageDays: 30, hostSessionHours: 24, invitationDays: 7, invitationKeptDays: 30, signRequestDays: 14, hostRecordYears: 1, supportBotDays: 30 };
      await publish(db, await midnight(db, 0), [{ document: "host-privacy", version: "h1", facts, texts: [{ markdown: `${EN}${section("1 month, 1 year", "b")}` }] }]);
      await announced([await ready("host-privacy"), await ready("host-agreement")]);
      const both = ["host-agreement", "host-privacy"];
      expect(await told()).toEqual({ owner: both, manager: both, staff: ["host-privacy"], alone: ["host-privacy"] });
    });

    test("not for a hotel that is only the demo; and with every hotel someone answers for", async () => {
      await member("t0089-alone", DEMO_ORG_ID, "owner");
      await member("t0089-manager", DEMO_ORG_ID, "owner");
      await member("t0089-manager", "t0089-0-staff", "member");
      await announced([await ready("host-agreement")]);
      expect(Object.keys(await told())).toEqual(["manager", "owner"]);
      const { rows } = await db.query(`SELECT user_id, organization_ids FROM legal_notices WHERE user_id LIKE 't0089-%' ORDER BY user_id`);
      expect(rows).toEqual([
        { user_id: "t0089-manager", organization_ids: ["t0089-a"] },
        { user_id: "t0089-owner", organization_ids: ["t0089-a", "t0089-b"] },
      ]);
    });

    test("nobody for an editorial change, also when it is postponed", async () => {
      const id = await announced([await ready("terms")], { changeType: "editorial", day: await day(1) });
      await postpone(db, id, await day(3), BY);
      expect((await db.query("SELECT 1 FROM legal_notices")).rows).toEqual([]);
    });

    test("a new date or a withdrawal goes to everyone who was told, and to who joined since", async () => {
      const id = await announced([await ready("host-agreement")]);
      await db.query(`DELETE FROM "member" WHERE "userId" = 't0089-manager'`);
      await db.query(`UPDATE "user" SET deleted_at = now() WHERE id = 't0089-owner'`);
      await member("t0089-alone", "t0089-c", "owner");
      await postpone(db, id, await day(40), BY);
      expect(Object.keys(await told("postponed"))).toEqual(["alone", "manager"]);
      await withdraw(db, id, BY);
      expect(Object.keys(await told("withdrawn"))).toEqual(["alone", "manager"]);
    });

    test("a new date or a withdrawal also goes to a host who accepted it while signing up, hotel or not", async () => {
      const id = await announced([await ready("host-agreement", { version: "1.13" })]);
      const accepted = { "legal-n-boring": { upcomingAgreements: { "host-agreement@1.13": { docId: "host-agreement@1.13" } } } };
      await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ('t0089-alone', '{}', $1), ('t0089-staff', '{}', '{}')`, [JSON.stringify(accepted)]);
      await postpone(db, id, await day(40), BY);
      await withdraw(db, id, BY);
      for (const event of ["postponed", "withdrawn"]) expect(Object.keys(await told(event))).toEqual(["alone", "manager", "owner"]);
    });
  });
});
