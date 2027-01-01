"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { LEGAL_DOCUMENT_LABELS, LEGAL_FACTS, LEGAL_LOCALE_LABELS, LegalChanges, MATERIAL_NOTICE_DAYS, URGENT_GROUNDS, type ChangeType } from "@openbookings/legal/editor";
import type { Draft, ReleaseInput } from "@openbookings/legal/admin";
import { DangerousDialog } from "@/components/dangerous-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ReleasePreview } from "@/lib/legal";
import { adminAnnounce, adminPreviewRelease } from "@/lib/legal-actions";
import { runAction } from "@/lib/run-action";

const TYPES: [ChangeType, string][] = [
  ["material", `Material: at least ${MATERIAL_NOTICE_DAYS} days ahead, with an email`],
  ["editorial", "Editorial: the meaning stays the same, no email"],
  ["urgent", "Urgent: from tomorrow, with an email"],
];
const SELECT = "h-9 rounded-md border border-input bg-transparent px-3 text-sm";

export function AnnounceForm({ drafts }: { drafts: Pick<Draft, "id" | "document" | "version" | "revision">[] }) {
  const router = useRouter();
  const [input, setInput] = useState<ReleaseInput>({ drafts: [], changeType: "material", urgentGround: null, explanation: null, day: "" });
  const [checked, setChecked] = useState<{ input: ReleaseInput; preview: ReleasePreview } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();

  const change = (next: Partial<ReleaseInput>) => setInput((i) => ({ ...i, ...next }));
  /** What was looked at is what is announced: any change, also while it is being checked, asks for a new look. */
  const preview = checked?.input === input ? checked.preview : null;
  const picked = drafts.filter((d) => input.drafts.some((p) => p.id === d.id));
  const names = picked.map((d) => `${LEGAL_DOCUMENT_LABELS[d.document]} ${d.version}`).join(" and ");

  return (
    <>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const answer = await runAction(() => adminPreviewRelease(input));
            setError(answer.ok ? null : answer.message);
            if (answer.ok) setChecked({ input, preview: answer.value });
          });
        }}
      >
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Drafts</legend>
          {drafts.map((d) => (
            <Label key={d.id} className="font-normal">
              <Checkbox
                checked={picked.includes(d)}
                onCheckedChange={(on) => change({ drafts: on === true ? [...input.drafts, { id: d.id, revision: d.revision }] : input.drafts.filter((p) => p.id !== d.id) })}
              />
              {LEGAL_DOCUMENT_LABELS[d.document]} {d.version}
            </Label>
          ))}
        </fieldset>
        <div className="grid gap-2">
          <Label htmlFor="type">Change</Label>
          <select id="type" className={SELECT} value={input.changeType} onChange={(e) => change({ changeType: e.target.value as ChangeType, urgentGround: null, explanation: null })}>
            {TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {input.changeType === "urgent" && (
          <>
            <div className="grid gap-2">
              <Label htmlFor="ground">Legal ground</Label>
              <select id="ground" required className={SELECT} value={input.urgentGround ?? ""} onChange={(e) => change({ urgentGround: (e.target.value || null) as ReleaseInput["urgentGround"] })}>
                <option value="" />
                {Object.entries(URGENT_GROUNDS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="explanation">Why so soon, as the email says it</Label>
              <Textarea id="explanation" required value={input.explanation ?? ""} onChange={(e) => change({ explanation: e.target.value })} />
            </div>
          </>
        )}
        <div className="grid gap-2">
          <Label htmlFor="day">Takes effect, at 00:00 in Amsterdam</Label>
          <Input id="day" type="date" required className="w-44" value={input.day} onChange={(e) => change({ day: e.target.value })} />
        </div>
        <Button type="submit" variant={preview ? "outline" : "default"} disabled={busy || picked.length === 0}>
          {busy ? "Checking…" : "Check"}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>

      {preview && (
        <section className="space-y-5">
          {preview.problems.length > 0 ? (
            <div role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">
              <p className="font-medium text-destructive">Can&apos;t be announced yet</p>
              <ul className="list-disc pl-5">
                {preview.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex items-center gap-4">
              <Button onClick={() => setOpen(true)}>Announce</Button>
              <span role="status" className="text-sm">{preview.recipients === 1 ? "1 person gets an email." : `${preview.recipients} people get an email.`}</span>
            </div>
          )}
          {preview.changes.map((c) => (
            <div key={c.document} className="space-y-3">
              <h2 className="font-semibold">
                {LEGAL_DOCUMENT_LABELS[c.document]} {c.from} → {c.version}
              </h2>
              {c.summary && <p className="whitespace-pre-line text-sm">{c.summary}</p>}
              {c.facts.length > 0 && (
                <ul className="text-sm">
                  {c.facts.map((f) => (
                    <li key={f.key}>
                      {LEGAL_FACTS[f.key].label}: {f.from ?? "–"} → {f.to ?? "–"}
                    </li>
                  ))}
                </ul>
              )}
              {c.texts.map((t) => (
                <details key={t.locale} open={t.locale === "en"}>
                  <summary className="cursor-pointer text-sm font-medium">{LEGAL_LOCALE_LABELS[t.locale]}</summary>
                  {t.title && <Was lang={t.locale} label="Title" from={t.title.from} to={t.title.to} />}
                  {t.inShort && <Was lang={t.locale} label="In short" from={t.inShort.from.join("\n")} to={t.inShort.to.join("\n")} />}
                  <div lang={t.locale} className="mt-2 rounded-md bg-[oklch(0.1405_0.0044_285.8238)] p-5 text-white">
                    <LegalChanges changes={t.sections} locale={t.locale} />
                  </div>
                </details>
              ))}
            </div>
          ))}
        </section>
      )}

      {preview && (
        <DangerousDialog
          open={open}
          onOpenChange={setOpen}
          action="legal.announce"
          targetId={input.drafts.map((d) => d.id).sort().join()}
          summary={`${names} ${input.drafts.length === 1 ? "takes" : "take"} effect on ${input.day} at 00:00 in Amsterdam. ${preview.recipients === 1 ? "1 person gets" : `${preview.recipients} people get`} an email. The text can't be changed any more.`}
          onConfirm={async (reason, stepUpToken) => {
            const answer = await adminAnnounce(input, { reason, stepUpToken });
            if (!answer.ok) return answer.message;
            if (!answer.value.ok) return answer.value.error;
            router.push("/legal");
            return null;
          }}
        />
      )}
    </>
  );
}

function Was({ lang, label, from, to }: { lang: string; label: string; from: string; to: string }) {
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 whitespace-pre-line text-sm">
      <dt>{label} was</dt>
      <dd lang={lang}>{from || "–"}</dd>
      <dt>{label} is</dt>
      <dd lang={lang}>{to || "–"}</dd>
    </dl>
  );
}
