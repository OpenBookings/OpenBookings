"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  CURRENT_PROPERTY_SQL,
  getPropertyScopedDb,
  roomRatesConfirmed,
  userOwnsProperty,
  userOwnsRoom,
} from "@openbookings/authz";
import { getPool, withTransaction } from "@openbookings/db";
import { MANAGED_BY_APP, MANAGED_BY_APP_MESSAGE, managedBy } from "@/lib/apps/managed";
import { getServerSession } from "@/lib/auth";
import { currentPropertyPin, pinnedAccess, switchedReason } from "@/lib/current-property";
import { euroCents } from "@/lib/euro-input";
import { purgePropertyPage } from "@/lib/purge-property-page";
import type { ActionResult } from "./actions";
import {
  loadPriceHistory,
  saveLowestPrice,
  undoPriceChange,
  type PriceHistoryEntry,
} from "./price-changes";
import { RATES_CONFIRMATION_MESSAGE, RATES_CONFIRMATION_REQUIRED } from "./rates-confirmation";

/**
 * The room's lowest price, and the price history with its undo. Same rules as
 * the other price actions (actions.ts): access is checked here, pinned to the
 * current hotel, and refused while SiteMinder sets the prices.
 */

const managedRefusal = { ok: false, code: MANAGED_BY_APP, error: MANAGED_BY_APP_MESSAGE } as const;

/** The grid, the Rooms editor and its rate table all show these prices. */
function revalidatePrices() {
  revalidatePath("/dashboard/listings/rates-availability");
  revalidatePath("/dashboard/listings/rooms", "layout");
}

const lowestPriceSchema = z.object({
  roomId: z.string().uuid(),
  /** As typed ("89,50"), stored as cents; null takes the lowest price away. */
  price: euroCents.pipe(z.number().int().min(1, "Enter a lowest price above 0")).nullable(),
  /** The host said yes to what it lifts: the key the question came with. */
  confirmKey: z.string().max(64).optional(),
});

export type LowestPriceInput = z.input<typeof lowestPriceSchema>;

export async function setLowestPrice(input: LowestPriceInput): Promise<ActionResult> {
  const parsed = lowestPriceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { roomId, price, confirmKey } = parsed.data;

  const session = await getServerSession();
  if (!session) throw new Error("Not signed in");
  const current = await currentPropertyPin();
  const access = await pinnedAccess(current, (pin) => userOwnsRoom(session, roomId, pin));
  if (access !== "ok") return { ok: false, error: "Room type not found", ...switchedReason(access) };
  if (await managedBy(current.currentPropertyId)) return managedRefusal;
  // It can become what guests pay, so it says the same as any price: VAT included.
  if (price !== null && !(await roomRatesConfirmed(roomId))) {
    return { ok: false, error: RATES_CONFIRMATION_MESSAGE, code: RATES_CONFIRMATION_REQUIRED };
  }

  const saved = await withTransaction((client) =>
    saveLowestPrice(client, { roomId, cents: price, userId: session.user.id, confirmKey }),
  );
  if (!saved.ok) return saved;
  revalidatePrices();
  // The hotel page's "from" price stops at it.
  await purgePropertyPage({ roomId });
  return { ok: true, affected: saved.affected };
}

export type UndoActionResult = { ok: true } | { ok: false; error: string };

/** Put the prices of one save back. The change set is looked up on the current hotel only. */
export async function undoPrices(changeSetId: string): Promise<UndoActionResult> {
  if (!z.string().uuid().safeParse(changeSetId).success) return { ok: false, error: "That change is no longer there." };
  const session = await getServerSession();
  if (!session) throw new Error("Not signed in");
  const current = await currentPropertyPin();
  const propertyId = current.currentPropertyId;
  const access = await pinnedAccess(current, (pin) => userOwnsProperty(session, propertyId, pin));
  if (access !== "ok") return { ok: false, error: "That change is no longer there." };
  if (await managedBy(propertyId)) return managedRefusal;

  const undone = await withTransaction((client) =>
    undoPriceChange(client, { changeSetId, propertyId, userId: session.user.id }),
  );
  if (!undone.ok) return { ok: false, error: undone.error };
  revalidatePrices();
  await purgePropertyPage({ propertyId });
  return { ok: true };
}

/** The current hotel's price changes, or one room's. Anyone who can see the prices can see these. */
export async function priceHistory(roomId?: string): Promise<PriceHistoryEntry[]> {
  if (roomId !== undefined && !z.string().uuid().safeParse(roomId).success) return [];
  const session = await getServerSession();
  if (!session) throw new Error("Not signed in");
  const { currentPropertyId } = await currentPropertyPin();
  if (!currentPropertyId) return [];
  const visible = await getPropertyScopedDb(session, currentPropertyId).queryOne(
    `SELECT 1 FROM properties p WHERE ${CURRENT_PROPERTY_SQL}`,
  );
  if (!visible) return [];
  return loadPriceHistory(getPool(), { propertyId: currentPropertyId, roomId });
}
