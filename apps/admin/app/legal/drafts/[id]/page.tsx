import { notFound } from "next/navigation";
import { inForce, legalTexts } from "@openbookings/legal";
import { loadDraft } from "@openbookings/legal/admin";
import { readPool } from "@/lib/db";
import { requireStaff } from "@/lib/staff";
import { Editor } from "./editor";

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const db = readPool();
  const draft = await loadDraft(db, (await params).id);
  if (!draft) notFound();
  const current = await inForce(db, draft.document);
  const before = await legalTexts(db, draft.document, current.version);
  return <Editor key={draft.id} saved={draft} before={{ version: current.version, facts: current.facts, texts: Object.fromEntries(before.map((t) => [t.locale, t.markdown])) }} />;
}
