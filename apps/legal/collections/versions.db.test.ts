import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Payload } from "payload";
import { amsterdamToday } from "@/lib/in-force";
import { LEGAL_NUMBERS } from "@/lib/numbers";
import { createTestDatabase, paragraph } from "@/lib/testing";

const testDatabaseUrl = process.env.DATABASE_URL;
const describeWithDb = testDatabaseUrl ? describe : describe.skip;

const DAY = 24 * 60 * 60 * 1000;
const day = (offset: number) => amsterdamToday(new Date(Date.now() + offset * DAY));

const privacyNumbers = Object.entries(LEGAL_NUMBERS)
  .filter(([, n]) => (n.documents as readonly string[]).includes("privacy"))
  .map(([key], i) => ({ key, value: 100 + i }));
const privacyText = privacyNumbers.map((n) => `${n.value} days`).join(", ");

describeWithDb("versions of a legal text", () => {
  let payload: Payload;
  let user: { id: number; collection: "users" };
  let count = 0;

  /** A privacy policy that may be published, unless `data` breaks it. */
  const draft = (data: Record<string, unknown> = {}) =>
    payload.create({
      collection: "versions",
      overrideAccess: false,
      user,
      data: {
        document: "privacy", version: `1.${count++}`, effectiveFrom: day(1), state: "draft",
        text: paragraph(privacyText), keyNumbers: privacyNumbers, ...data,
      } as never,
    });
  const update = (id: number, data: Record<string, unknown>) =>
    payload.update({ collection: "versions", id, overrideAccess: false, user, data: data as never });

  /** Why Payload refused, as the editor shows it next to the fields. */
  const refusal = async (attempt: Promise<unknown>): Promise<string> => {
    const error = await attempt.then(() => null, (e) => e);
    return (error?.data?.errors ?? []).map((e: { message: string }) => e.message).join("; ");
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = await createTestDatabase(testDatabaseUrl!, "legal_versions_test");
    process.env.PAYLOAD_SECRET = "test";
    const [{ getPayload }, { default: config }, { migrations }] = await Promise.all([
      import("payload"), import("@/payload.config"), import("@/migrations"),
    ]);
    payload = await getPayload({ config });
    await payload.db.migrate({ migrations: migrations as never });
    const created = await payload.create({ collection: "users", data: { email: "editor@example.test", password: crypto.randomUUID() } });
    user = { ...created, collection: "users" } as never;
  }, 60_000);

  afterAll(async () => {
    await payload?.destroy();
    process.env.DATABASE_URL = testDatabaseUrl;
  });

  test("a draft can be changed, then published, and is locked from then on", async () => {
    const { id } = await draft();
    await update(id, { effectiveFrom: day(2) });
    const published = await update(id, { state: "published" });
    expect(published.publishedAt).toBeTruthy();

    await expect(update(id, { text: paragraph("something else") })).rejects.toThrow();
    await expect(update(id, { state: "draft" })).rejects.toThrow();
    await expect(payload.delete({ collection: "versions", id, overrideAccess: false, user })).rejects.toThrow();
    const kept = await payload.findByID({ collection: "versions", id });
    expect(kept.state).toBe("published");
    expect(kept.effectiveFrom.slice(0, 10)).toBe(day(2));
  });

  test("without signing in, only published versions can be read and nothing can be written", async () => {
    const { id } = await draft();
    const seen = await payload.find({ collection: "versions", overrideAccess: false, limit: 0 });
    expect(seen.docs.map((d) => d.id)).not.toContain(id);
    expect(seen.docs.every((d) => d.state === "published")).toBe(true);
    await expect(
      payload.update({ collection: "versions", id, overrideAccess: false, data: { state: "published" } }),
    ).rejects.toThrow();
    await expect(payload.find({ collection: "users", overrideAccess: false })).rejects.toThrow();
  });

  test("the date it was published can't be typed in", async () => {
    const created = await draft({ publishedAt: "2020-01-01T00:00:00.000Z" });
    expect(created.publishedAt ?? null).toBeNull();
    const published = await update(created.id, { state: "published", publishedAt: "2020-01-01T00:00:00.000Z" });
    expect(Date.now() - new Date(published.publishedAt!).getTime()).toBeLessThan(60_000);
  });

  test("a version that starts today can be published, one that started earlier can't", async () => {
    const today = await draft({ effectiveFrom: day(0) });
    await expect(update(today.id, { state: "published" })).resolves.toBeTruthy();
    const past = await draft({ effectiveFrom: day(-1) });
    expect(await refusal(update(past.id, { state: "published" }))).toContain("before today");
  });

  test("a number that is not in the text, or not filled in, stops publishing", async () => {
    const wrong = await draft({ text: paragraph("nothing here") });
    expect(await refusal(update(wrong.id, { state: "published" }))).toContain("is not in the text");
    const missing = await draft({ keyNumbers: [] });
    expect(await refusal(update(missing.id, { state: "published" }))).toContain("is missing");
  });

  test("creating a version as published goes through the same checks", async () => {
    expect(await refusal(draft({ state: "published", keyNumbers: [] }))).toContain("is missing");
  });

  test("the Host Agreement needs its four lines in short", async () => {
    const agreement = await draft({ document: "host-agreement", inShort: [{ line: "One" }] });
    expect(await refusal(update(agreement.id, { state: "published" }))).toContain("four lines");
  });

  test("a version number that can't be part of a link stops publishing", async () => {
    const created = await draft({ version: "2.0 copy" });
    expect(await refusal(update(created.id, { state: "published" }))).toContain("version number");
  });

  test("one document can't have the same version twice", async () => {
    await draft({ version: "9.9" });
    await expect(draft({ version: "9.9" })).rejects.toThrow();
  });

  test("duplicating a published version gives a draft", async () => {
    const { id } = await draft({ version: "8.0", state: "published" });
    const copy = await payload.duplicate({ collection: "versions", id, overrideAccess: false, user });
    expect(copy).toMatchObject({ state: "draft", version: "8.0 copy", document: "privacy" });
    expect(copy.publishedAt ?? null).toBeNull();
    await expect(update(copy.id, { version: "8.1" })).resolves.toMatchObject({ version: "8.1" });
  });
});
