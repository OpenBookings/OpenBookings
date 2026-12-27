import { beforeEach, describe, expect, it } from 'bun:test';
import { mockModules } from '@/lib/mock-modules';

/**
 * The public report form's action. Turnstile and the database are faked; the
 * IP rate limit is the real in-memory one, so each test uses its own IP.
 */

let turnstileOk = true;
let session: { user: { id: string; email: string } } | null = null;
let sessionError: Error | null = null;
const captured: unknown[] = [];
let ip = '';
const verified: { token: unknown; ip: string | null; action: string }[] = [];
const reported: { item: unknown; reporter: unknown; rule: unknown; note: unknown; goodFaith?: unknown; siteUrl?: unknown; name?: unknown }[] = [];
let reportResult: unknown = { ok: true, reportId: 'report-1', propertyName: 'Canal House' };
const receipts: unknown[] = [];

await mockModules(
  import.meta.dir,
  {
    'next/headers': () => ({ headers: async () => new Headers({ 'cf-connecting-ip': ip }) }),
    '@sentry/nextjs': () => ({ captureException: (error: unknown) => void captured.push(error) }),
    '@openbookings/db': () => ({ getPool: () => ({}) }),
    '@openbookings/db/reviews': () => ({
      createReviewReport: async (_db: unknown, i: { item: unknown; reporter: unknown; rule: unknown; note: unknown }) => {
        reported.push(i);
        return reportResult;
      },
    }),
    '@openbookings/mailing/review-send': () => ({
      sendReportReceipt: async (i: unknown) => void receipts.push(i),
    }),
    '@/lib/auth': () => ({
      auth: { api: {} },
      getServerSession: async () => {
        if (sessionError) throw sessionError;
        return session;
      },
    }),
    '@openbookings/turnstile/server': () => ({
      TURNSTILE_ACTIONS: { checkout: 'checkout', reviewReport: 'review_report' },
      verifyTurnstile: async (token: unknown, clientIp: string | null, action: string) => {
        verified.push({ token, ip: clientIp, action });
        return turnstileOk;
      },
    }),
  },
  ['@/lib/auth'],
);

const { reportReviewPublic } = await import('./report-actions');

const input = (over: Record<string, unknown> = {}) => ({
  item: { kind: 'review', id: 'review-1' },
  rule: 'abuse',
  note: 'Insults the staff.',
  goodFaith: true,
  email: '',
  turnstileToken: 'token',
  ...over,
});

beforeEach(() => {
  turnstileOk = true;
  session = null;
  sessionError = null;
  captured.length = 0;
  ip = `198.51.100.${Math.floor(Math.random() * 250)}-${crypto.randomUUID()}`;
  verified.length = 0;
  reported.length = 0;
  reportResult = { ok: true, reportId: 'report-1', propertyName: 'Canal House' };
  receipts.length = 0;
});

describe('reportReviewPublic', () => {
  it('a public report without a valid Turnstile token is refused', async () => {
    turnstileOk = false;
    expect(await reportReviewPublic(input({ turnstileToken: 'forged' }))).toEqual({ ok: false, message: expect.stringMatching(/person/) });
    expect(verified).toEqual([{ token: 'forged', ip, action: 'review_report' }]);
    expect(reported).toEqual([]);
  });

  it('the sixth public report from one IP within an hour is refused', async () => {
    for (let n = 0; n < 5; n += 1) expect(await reportReviewPublic(input())).toEqual({ ok: true, emailStored: false });
    expect(await reportReviewPublic(input())).toEqual({ ok: false, message: expect.stringMatching(/last hour/) });
    expect(reported).toHaveLength(5);
    // Another IP is its own bucket.
    ip = `other-${crypto.randomUUID()}`;
    expect(await reportReviewPublic(input())).toEqual({ ok: true, emailStored: false });
  });

  it('a signed-out reporter may leave an email; without one nobody is told anything', async () => {
    expect(await reportReviewPublic(input({ email: '  reader@example.test ' }))).toEqual({ ok: true, emailStored: true });
    expect(await reportReviewPublic(input({ email: '' }))).toEqual({ ok: true, emailStored: false });
    expect(await reportReviewPublic(input({ email: 42 }))).toEqual({ ok: true, emailStored: false });
    expect(reported.map((r) => r.reporter)).toEqual([
      { kind: 'public', userId: null, email: 'reader@example.test' },
      { kind: 'public', userId: null, email: null },
      { kind: 'public', userId: null, email: null },
    ]);
  });

  it('passes an optional name on; a too-long one is explained', async () => {
    await reportReviewPublic(input({ name: '  Pat Jansen ' }));
    expect(reported[0]).toMatchObject({ name: '  Pat Jansen ' });
    reportResult = { ok: false, error: 'invalid_name' };
    expect(await reportReviewPublic(input({ name: 'x'.repeat(200) }))).toEqual({ ok: false, message: expect.stringMatching(/name/) });
  });

  it('confirms receipt at the email the report keeps, and only then', async () => {
    await reportReviewPublic(input({ email: 'reader@example.test', item: { kind: 'reply', id: 'reply-1' }, rule: 'illegal' }));
    expect(receipts).toEqual([{ to: 'reader@example.test', propertyName: 'Canal House', itemKind: 'reply', reason: 'illegal' }]);
    await reportReviewPublic(input({ email: '' }));
    reportResult = { ok: false, error: 'already_open' };
    await reportReviewPublic(input({ email: 'reader@example.test' }));
    expect(receipts).toHaveLength(1);
  });

  it("a signed-in reporter is told at the account's email, never a typed one", async () => {
    session = { user: { id: 'guest-1', email: 'lisa@example.test' } };
    expect(await reportReviewPublic(input({ email: 'someone-else@example.test' }))).toEqual({ ok: true, emailStored: true });
    expect(reported.map((r) => r.reporter)).toEqual([{ kind: 'public', userId: 'guest-1', email: 'lisa@example.test' }]);
  });

  it("a session that can't be read goes to Sentry; the report is made with the typed email, if any", async () => {
    sessionError = new Error('auth store down');
    expect(await reportReviewPublic(input())).toEqual({ ok: true, emailStored: false });
    expect(captured).toEqual([sessionError]);
    expect(reported[0]?.reporter).toEqual({ kind: 'public', userId: null, email: null });
  });

  it('passes the good-faith statement and the site on, and explains each refusal', async () => {
    await reportReviewPublic(input({ rule: 'illegal', note: 'Defamation of a named employee under Dutch law.' }));
    expect(reported[0]).toMatchObject({ rule: 'illegal', goodFaith: true, siteUrl: expect.stringMatching(/^https?:\/\//) });
    for (const [error, pattern] of [
      ['explanation_required', /why it's illegal/],
      ['good_faith_required', /accurate and complete/],
      ['invalid_email', /email address/],
    ] as const) {
      reportResult = { ok: false, error };
      expect(await reportReviewPublic(input())).toEqual({ ok: false, message: expect.stringMatching(pattern) });
    }
  });

  it("passes the item, rule and note on, and says when it's already reported", async () => {
    reportResult = { ok: false, error: 'already_open' };
    const result = await reportReviewPublic(input({ item: { kind: 'reply', id: 'reply-1' } }));
    expect(result).toEqual({ ok: false, message: expect.stringMatching(/already reported/) });
    expect(reported[0]).toMatchObject({ item: { kind: 'reply', id: 'reply-1' }, rule: 'abuse', note: 'Insults the staff.' });
  });
});
