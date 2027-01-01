import { listDrafts, loadDraft, type Draft } from "@openbookings/legal/admin";
import { readPool } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { AnnounceForm } from "./announce-form";

export default async function AnnouncePage() {
  await requireStaff();
  const db = readPool();
  const drafts = (await Promise.all((await listDrafts(db)).map(({ id }) => loadDraft(db, id)))).filter((d): d is Draft => d !== null);
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-lg font-semibold">Announce</h1>
      <AnnounceForm drafts={drafts.map(({ id, document, version, revision }) => ({ id, document, version, revision }))} />
    </div>
  );
}
