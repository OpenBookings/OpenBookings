import type { Suppression, SuppressionType } from "@openbookings/db/email-suppressions";
import { Webhook, WebhookVerificationError } from "lettermint";

/**
 * Lettermint's list of addresses it won't deliver to, as our own table needs
 * it: from its webhook, and from its API for the import script.
 */

const TYPES: readonly string[] = ["email", "domain", "extension"] satisfies SuppressionType[];

type LettermintSuppression = { type: string; value: string; reason: string; applies_to: string };

/** Null for a block that doesn't touch us: `broadcast` ones stop only marketing mail, which we don't send. */
export function toSuppression(id: string, s: LettermintSuppression): Suppression | null {
  if (s.applies_to === "broadcast" || !TYPES.includes(s.type)) return null;
  return { id, type: s.type as SuppressionType, value: s.value, reason: s.reason };
}

export type SuppressionWebhookOptions = {
  /** The webhook's signing secret (`whsec_…`). */
  secret: string | undefined;
  add: (suppression: Suppression) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Something a person must look at (Sentry). */
  report: (error: unknown) => void;
};

/**
 * One request from Lettermint's webhook. Any answer other than 2xx makes
 * Lettermint try again later, so a missing secret and a failed write are 500s.
 * Logs never hold the address.
 */
export async function handleSuppressionWebhook(req: Request, options: SuppressionWebhookOptions): Promise<Response> {
  if (!options.secret) {
    options.report(new Error("LETTERMINT_WEBHOOK_SECRET is not set"));
    return Response.json({ error: "Webhook not configured" }, { status: 500 });
  }

  let payload;
  try {
    payload = await new Webhook(options.secret).verify<LettermintSuppression & { suppression_id: string }>(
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
    }
  } catch (error) {
    options.report(error);
    return Response.json({ error: "Handler failed" }, { status: 500 });
  }
  return Response.json({ received: true });
}
