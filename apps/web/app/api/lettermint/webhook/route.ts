import * as Sentry from '@sentry/nextjs';
import { getSystemPool, systemQuery } from '@openbookings/db';
import { addSuppression, removeSuppressions } from '@openbookings/db/email-suppressions';
import { recordDelivery } from '@openbookings/legal/admin';
import { handleLettermintWebhook } from '@openbookings/mailing/suppressions';

export const dynamic = 'force-dynamic';

/**
 * Lettermint's webhook for addresses it stops, or starts again, delivering to,
 * and for whether an email about our legal texts arrived. One for both sites:
 * they share the tables. Subscribe it, on the route we send through, to
 * `suppression.added`, `suppression.removed`, `message.delivered`,
 * `message.hard_bounced`, `message.failed`, `message.policy_rejected` and
 * `message.suppressed`, and put its signing secret in this app's
 * LETTERMINT_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  return handleLettermintWebhook(req, {
    secret: process.env.LETTERMINT_WEBHOOK_SECRET,
    add: (suppression) => addSuppression(suppression, systemQuery),
    remove: (id) => removeSuppressions([id], systemQuery),
    delivery: (delivery) => recordDelivery(getSystemPool(), delivery),
    report: (error) => Sentry.captureException(error, { tags: { area: 'lettermint-webhook' } }),
  });
}
