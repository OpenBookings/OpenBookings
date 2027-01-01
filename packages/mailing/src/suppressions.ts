import type { Suppression, SuppressionType } from "@openbookings/db/email-suppressions";
import { Webhook, WebhookVerificationError } from "lettermint";

/**
 * What Lettermint tells us: the addresses it won't deliver to, as our own
 * table needs them (from its webhook, and from its API for the import script),
 * and what happened to the emails about our legal texts.
 */

const TYPES: readonly string[] = ["email", "domain", "extension"] satisfies SuppressionType[];

type LettermintSuppression = { type: string; value: string; reason: string; applies_to: string };

/** Null for a block that doesn't touch us: `broadcast` ones stop only marketing mail, which we don't send. */
export function toSuppression(id: string, s: LettermintSuppression): Suppression | null {
  if (s.applies_to === "broadcast" || !TYPES.includes(s.type)) return null;
  return { id, type: s.type as SuppressionType, value: s.value, reason: s.reason };
}

/** What became of an email. `noticeId` is ours, from the metadata it was sent with; a late bounce may lack it. */
export type Delivery = { noticeId: string | undefined; messageId: string; outcome: "delivered" | "failed" };

/** Final answers only: after a soft bounce Lettermint tries again. */
const OUTCOMES: Record<string, Delivery["outcome"]> = {
  "message.delivered": "delivered",
  "message.hard_bounced": "failed",
  "message.failed": "failed",
  "message.policy_rejected": "failed",
  "message.suppressed": "failed",
};

export type LettermintWebhookOptions = {
  /** The webhook's signing secret (`whsec_…`). */
  secret: string | undefined;
  add: (suppression: Suppression) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** For every email we send: whoever takes this skips the ones it doesn't know. */
  delivery: (delivery: Delivery) => Promise<void>;
  /** Something a person must look at (Sentry). */
  report: (error: unknown) => void;
};

/**
 * One request from Lettermint's webhook. Any answer other than 2xx makes
 * Lettermint try again later, so a missing secret and a failed write are 500s.
 * Logs never hold the address.
 */
export async function handleLettermintWebhook(req: Request, options: LettermintWebhookOptions): Promise<Response> {
  if (!options.secret) {
    options.report(new Error("LETTERMINT_WEBHOOK_SECRET is not set"));
    return Response.json({ error: "Webhook not configured" }, { status: 500 });
  }

  let payload;
  try {
    payload = await new Webhook(options.secret).verify<LettermintSuppression & { suppression_id: string; message_id: string; metadata?: { legal_notice?: string } | null }>(
      await req.text(),
      req.headers,
    );
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error;
    console.warn("[lettermint-webhook] signature did not verify");
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  // The dashboard's test button can send any event, with a made-up address.
  if (payload.test === true) return Response.json({ received: true });

  try {
    if (payload.event === "suppression.added") {
      const suppression = toSuppression(payload.data.suppression_id, payload.data);
      if (suppression) await options.add(suppression);
    } else if (payload.event === "suppression.removed") {
      await options.remove(payload.data.suppression_id);
    } else if (Object.hasOwn(OUTCOMES, payload.event)) {
      const { message_id, metadata } = payload.data;
      await options.delivery({ noticeId: metadata?.legal_notice, messageId: message_id, outcome: OUTCOMES[payload.event]! });
    }
  } catch (error) {
    options.report(error);
    return Response.json({ error: "Handler failed" }, { status: 500 });
  }
  return Response.json({ received: true });
}
