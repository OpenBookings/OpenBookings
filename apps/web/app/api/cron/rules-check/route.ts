import * as Sentry from '@sentry/nextjs';
import { getSystemPool } from '@openbookings/db';
import { compareRules, recheckRefunds } from '@openbookings/db/rules-check';
import { agreementPolicy, legalSource, upcoming } from '@openbookings/legal';
import { bearerAuthorized } from '@openbookings/messaging/cron-auth';

export const dynamic = 'force-dynamic';

/** A bit over a day, so no booking falls between two runs. */
const LOOK_BACK_MS = 25 * 3_600_000;

/**
 * Works out again what every cancelled, missed or shortened stay should have
 * refunded under its booking's own rules, and reports the ones that differ. While a Host Agreement with
 * other cancellation rules is announced, it also logs what those would refund
 * on the new bookings. Reads only.
 *
 * POST /api/cron/rules-check (Authorization: Bearer $CRON_SECRET), daily
 * → 200 { checked, differences, compared }
 */
export async function POST(request: Request) {
  if (!bearerAuthorized(request, process.env.CRON_SECRET)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const db = getSystemPool();
    const { checked, differences } = await recheckRefunds(db);
    for (const difference of differences) {
      console.error('[rules-check] refund differs from its rules', JSON.stringify(difference));
    }
    if (differences.length > 0) {
      Sentry.captureMessage('refunds differ from the rules of their booking', {
        level: 'error',
        tags: { area: 'rules-check' },
        extra: { count: differences.length, first: differences.slice(0, 20) },
      });
    }

    const next = legalSource('host-agreement') === 'db' ? await upcoming(db, 'host-agreement') : null;
    const compared = next ? await compareRules(db, agreementPolicy(next), new Date(Date.now() - LOOK_BACK_MS)) : [];
    for (const booking of compared) console.log('[rules-check] announced rules', JSON.stringify(booking));
    return Response.json({ checked, differences: differences.length, compared: compared.length });
  } catch (error) {
    Sentry.captureException(error, { tags: { area: 'rules-check' } });
    console.error('[rules-check]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Rules check failed' }, { status: 500 });
  }
}
