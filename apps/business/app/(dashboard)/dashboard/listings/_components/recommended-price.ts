import { centsToInput } from "@openbookings/pricing/money";
import { setBaseRate, type ActionResult } from "../rates-availability/_lib/actions";

/**
 * "Use €176" in the Non-refundable dialog. That dialog shows the price the
 * rate has and the one it would get, so pressing the button is the yes to a
 * big change as well. Only while the rate still has the price shown: if it
 * changed meanwhile, the question comes back as the answer.
 */
export async function saveRecommendedPrice(ratePlanId: string, cents: number, shownCents: number): Promise<ActionResult> {
  const bar = centsToInput(cents);
  const result = await setBaseRate({ ratePlanId, bar });
  if (result.ok || result.code !== "price_change" || result.warnings) return result;
  const [change] = result.changes ?? [];
  if (!change || change.beforeCents !== shownCents || !result.confirmKey) return result;
  return setBaseRate({ ratePlanId, bar, confirmKey: result.confirmKey });
}
