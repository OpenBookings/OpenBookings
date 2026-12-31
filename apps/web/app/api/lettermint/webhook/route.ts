import * as Sentry from '@sentry/nextjs';
import { systemQuery } from '@openbookings/db';
import { addSuppression, removeSuppressions } from '@openbookings/db/email-suppressions';
import { handleSuppressionWebhook } from '@openbookings/mailing/suppressions';

export const dynamic = 'force-dynamic';

/**
 * Lettermint's webhook for addresses it stops, or starts again, delivering to.
 * One for both sites: they share the table. Subscribe it to
 * `suppression.added` and `suppression.removed` only, on the route we send
 * through, and put its signing secret in this app's LETTERMINT_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  return handleSuppressionWebhook(req, {
    secret: process.env.LETTERMINT_WEBHOOK_SECRET,
    add: (suppression) => addSuppression(suppression, systemQuery),
    remove: (id) => removeSuppressions([id], systemQuery),
    report: (error) => Sentry.captureException(error, { tags: { area: 'lettermint-webhook' } }),
  });
}
