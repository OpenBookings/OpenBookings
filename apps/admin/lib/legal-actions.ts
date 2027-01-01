"use server";

import { revalidatePath } from "next/cache";
import { LEGAL_DOCUMENTS, type LegalDocument } from "@openbookings/legal";
import { announce, deleteDraft, postpone, saveDraft, startDraft, withdraw, type Draft, type Refused, type ReleaseInput } from "@openbookings/legal/admin";
import { dangerousAction } from "./dangerous";
import type { Confirmation, DangerousResult } from "./dangerous-actions";
import { readPool, withWriteTransaction } from "./db";
import { askApps, previewRelease, type ReleasePreview } from "./legal";
import { UUID_RE } from "./search";
import { requireStaff } from "./staff";

/**
 * The legal texts (/legal). Writing a draft is free: nobody sees it. Announcing,
 * postponing and withdrawing email people and can't be taken back, so they are
 * dangerous (./dangerous.ts).
 */

export async function adminStartDraft(document: LegalDocument): Promise<string> {
  await requireStaff();
  if (!LEGAL_DOCUMENTS.includes(document)) throw new Error("unknown document");
  const id = await withWriteTransaction((tx) => startDraft(tx, document));
  revalidatePath("/legal");
  return id;
}

/** Why it wasn't saved; empty when it was. */
export async function adminSaveDraft(draft: Draft): Promise<string[]> {
  await requireStaff();
  return withWriteTransaction((tx) => saveDraft(tx, draft));
}

/** `revision` is the one on the page: what a colleague saved since is not deleted. */
export async function adminDeleteDraft(id: string, revision: number): Promise<boolean> {
  await requireStaff();
  const deleted = await withWriteTransaction((tx) => deleteDraft(tx, id, revision));
  revalidatePath("/legal");
  return deleted;
}

export async function adminPreviewRelease(input: ReleaseInput): Promise<ReleasePreview> {
  await requireStaff();
  return previewRelease(readPool(), input, await askApps());
}

export async function adminAnnounce(input: ReleaseInput, confirm: Confirmation): Promise<DangerousResult<{ ok: true; releaseId: string } | Refused>> {
  await requireStaff();
  return dangerousAction(
    {
      action: "legal.announce",
      targetType: "legal_drafts",
      targetId: input.drafts.map((d) => d.id).sort().join(),
      reason: confirm?.reason,
      stepUpToken: confirm?.stepUpToken,
      detail: { drafts: input.drafts, change_type: input.changeType, urgent_ground: input.urgentGround, day: input.day },
    },
    async (staff) => {
      // Before the transaction: an app that answers slowly must not hold locks.
      const apps = await askApps();
      const result = await withWriteTransaction((tx) => announce(tx, input, { actor: staff.email, reason: confirm.reason.trim() }, apps));
      revalidatePath("/legal");
      return result;
    },
  );
}

const noRelease = { ok: true, value: { ok: false, error: "no such release" } } as const;

export async function adminPostpone(releaseId: string, day: string, confirm: Confirmation): Promise<DangerousResult<{ ok: true } | Refused>> {
  await requireStaff();
  if (!UUID_RE.test(releaseId)) return noRelease;
  return dangerousAction(
    { action: "legal.postpone", targetType: "legal_release", targetId: releaseId, reason: confirm?.reason, stepUpToken: confirm?.stepUpToken, detail: { day } },
    async (staff) => {
      const result = await withWriteTransaction((tx) => postpone(tx, releaseId, day, { actor: staff.email, reason: confirm.reason.trim() }));
      revalidatePath("/legal");
      return result;
    },
  );
}

export async function adminWithdraw(releaseId: string, confirm: Confirmation): Promise<DangerousResult<{ ok: true } | Refused>> {
  await requireStaff();
  if (!UUID_RE.test(releaseId)) return noRelease;
  return dangerousAction(
    { action: "legal.withdraw", targetType: "legal_release", targetId: releaseId, reason: confirm?.reason, stepUpToken: confirm?.stepUpToken },
    async (staff) => {
      const result = await withWriteTransaction((tx) => withdraw(tx, releaseId, { actor: staff.email, reason: confirm.reason.trim() }));
      revalidatePath("/legal");
      return result;
    },
  );
}
