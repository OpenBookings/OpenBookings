"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState, useTransition } from "react";
import {
  compareTexts,
  documentFacts,
  draftProblems,
  factUnit,
  fillFacts,
  LEGAL_DOCUMENT_LABELS,
  LEGAL_FACTS,
  LEGAL_LOCALE_LABELS,
  LegalBody,
  LegalChanges,
  LegalMarkdownError,
  tidyDraft,
  type FactKey,
  type LegalFacts,
  type LegalLocale,
  type LegalText,
} from "@openbookings/legal/editor";
import { POLICY_VERSIONS } from "@openbookings/pricing";
import type { Draft } from "@openbookings/legal/admin";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adminDeleteDraft, adminSaveDraft } from "@/lib/legal-actions";
import { runAction } from "@/lib/run-action";

const PANE = "h-[calc(100vh-7rem)] overflow-y-auto rounded-md";

export function Editor({ saved, before }: { saved: Draft; before: { version: string; facts: LegalFacts; texts: Partial<Record<LegalLocale, string>> } }) {
  const router = useRouter();
  const [draft, setDraft] = useState(saved);
  const [stored, setStored] = useState(saved);
  const dirty = draft !== stored;
  const [locale, setLocale] = useState<LegalLocale>("en");
  const [view, setView] = useState<"page" | "changes">("page");
  const [refused, setRefused] = useState<{ title: string; problems: string[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, start] = useTransition();
  const text = draft.texts.find((t) => t.locale === locale)!;

  // Typing stays quick: the page on the right follows when there is time.
  const shown = useDeferredValue(draft);
  // Without the document's name, which is the title of this page.
  const problems = useMemo(() => draftProblems(shown, before).map((problem) => problem.slice(LEGAL_DOCUMENT_LABELS[shown.document].length + 2)), [shown, before]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    // A link inside the console doesn't unload the page. Before React sees the click.
    // shortcut: the browser's Back button isn't caught, when staff lose text to it.
    const ask = (event: MouseEvent) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target || link.origin !== location.origin || link.pathname === location.pathname || event.metaKey || event.ctrlKey) return;
      if (window.confirm("Leave without saving?")) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", ask, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", ask, true);
    };
  }, [dirty]);

  const change = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));
  const changeText = (next: Partial<LegalText>) => change({ texts: draft.texts.map((t) => (t.locale === locale ? { ...t, ...next } : t)) });
  const changeFact = (key: FactKey, value: string) => {
    const facts: LegalFacts = { ...draft.facts };
    delete facts[key];
    change({ facts: value === "" ? facts : { ...facts, [key]: key === "cancellationPolicy" ? value : Number(value) } });
  };

  const save = () =>
    start(async () => {
      const answer = await runAction(() => adminSaveDraft(draft));
      const why = answer.ok ? answer.value : [answer.message];
      setRefused(why.length > 0 ? { title: "Not saved", problems: why } : null);
      if (why.length > 0) return;
      const next = { ...tidyDraft(draft), revision: draft.revision + 1 };
      setStored(next);
      // What was typed while it saved stays, and stays unsaved.
      setDraft((d) => (d === draft ? next : { ...d, revision: next.revision }));
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">{LEGAL_DOCUMENT_LABELS[draft.document]}</h1>
        <Input aria-label="Version" value={draft.version} onChange={(e) => change({ version: e.target.value })} className="w-36" />
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" onClick={() => setDeleting(true)}>
            Delete
          </Button>
          <Button disabled={busy || !dirty} onClick={save}>
            {busy ? "Saving…" : dirty ? "Save" : "Saved"}
          </Button>
        </div>
      </div>
      {refused && (
        <div role="alert">
          <Problems {...refused} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${PANE} space-y-5 pr-2`}>
          {problems.length > 0 && <Problems title="Before you can announce" problems={problems} />}
          <div className="grid gap-2">
            <Label htmlFor="summary">What changes, as the email says it</Label>
            <Textarea id="summary" rows={3} value={draft.summary ?? ""} onChange={(e) => change({ summary: e.target.value })} />
          </div>
          <details open={Object.keys(saved.facts).length === 0}>
            <summary className="cursor-pointer text-sm font-medium">Facts</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {documentFacts(draft.document).map((key) => (
                <Fact key={key} name={key} value={draft.facts[key]} onChange={(value) => changeFact(key, value)} />
              ))}
            </div>
          </details>
          <div className="space-y-3">
            {draft.texts.length > 1 && <Choice label="Language" value={locale} options={draft.texts.map((t) => [t.locale, LEGAL_LOCALE_LABELS[t.locale]])} onChange={setLocale} />}
            <div className="grid gap-2">
              <Label htmlFor="title">Title</Label>
              <Input id="title" value={text.title} onChange={(e) => changeText({ title: e.target.value })} />
            </div>
            {draft.document === "host-agreement" && (
              <div className="grid gap-2">
                <Label htmlFor="in-short">In short, one per line, beside Accept</Label>
                <Textarea id="in-short" rows={4} value={text.inShort.join("\n")} onChange={(e) => changeText({ inShort: e.target.value.split("\n") })} />
              </div>
            )}
            {!text.isAuthoritative && (
              <Label className="font-normal">
                <Checkbox checked={text.translationStatus === "draft"} onCheckedChange={(on) => changeText({ translationStatus: on === true ? "draft" : "translated" })} />
                Draft translation
              </Label>
            )}
            <Textarea
              aria-label={`Text in ${LEGAL_LOCALE_LABELS[locale]}`}
              value={text.markdown}
              onChange={(e) => changeText({ markdown: e.target.value })}
              className="field-sizing-fixed h-[70vh] resize-y font-mono text-xs leading-relaxed md:text-xs"
            />
          </div>
        </div>

        <div className={`${PANE} relative bg-[oklch(0.1405_0.0044_285.8238)] text-white`}>
          <div className="sticky top-0 z-10 bg-[oklch(0.1405_0.0044_285.8238)] p-3">
            <Choice
              label="Show"
              value={view}
              options={[
                ["page", "Page"],
                ["changes", `Changes since ${before.version}`],
              ]}
              onChange={setView}
            />
          </div>
          <Shown draft={shown} locale={locale} view={view} before={before.texts[locale] ?? ""} />
        </div>
      </div>

      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete draft {saved.version}?</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                start(async () => {
                  const answer = await runAction(() => adminDeleteDraft(draft.id, draft.revision));
                  if (answer.ok && answer.value) return router.push("/legal");
                  setDeleting(false);
                  setRefused({ title: "Not deleted", problems: [answer.ok ? "Someone saved this draft after you opened it, or it is announced. Reload." : answer.message] });
                })
              }
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The page as its readers get it, or what changed since the version in force. */
function Shown({ draft, locale, view, before }: { draft: Draft; locale: LegalLocale; view: "page" | "changes"; before: string }) {
  const text = draft.texts.find((t) => t.locale === locale)!;
  const shown = useMemo(() => {
    try {
      const markdown = fillFacts(text.markdown, draft.facts, locale);
      // Called here, so that a text it can't read ends up below.
      return view === "changes" ? { changes: compareTexts(before, markdown) } : { page: LegalBody({ markdown, locale }) };
    } catch (error) {
      if (!(error instanceof LegalMarkdownError)) throw error;
      return { problem: error.message };
    }
  }, [text.markdown, draft.facts, locale, view, before]);
  return (
    <div className="px-8 pb-16 pt-6" lang={locale}>
      <p className="font-serif mb-10 text-5xl font-bold tracking-tight">{text.title}</p>
      <div className="space-y-14">
        {shown.page}
        {shown.changes && <LegalChanges changes={shown.changes} locale={locale} />}
        {shown.problem && <p>{shown.problem}</p>}
      </div>
    </div>
  );
}

function Fact({ name, value, onChange }: { name: FactKey; value: number | string | undefined; onChange: (value: string) => void }) {
  const unit = factUnit(name);
  const id = `fact-${name}`;
  return (
    <div className="grid content-start gap-1">
      <Label htmlFor={id}>{LEGAL_FACTS[name].label}</Label>
      {unit ? (
        <>
          <Input id={id} type="number" min={unit.min} max={unit.max} step={unit.step} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
          <code className="text-xs text-muted-foreground">{`{{facts.${name}}}`}</code>
        </>
      ) : (
        <select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)} className="h-9 rounded-md border border-input bg-transparent px-3 text-sm">
          <option value="" />
          {POLICY_VERSIONS.map((version) => (
            <option key={version}>{version}</option>
          ))}
        </select>
      )}
    </div>
  );
}

function Problems({ title, problems }: { title: string; problems: string[] }) {
  return (
    <div className="rounded-md border border-destructive/40 p-3 text-sm">
      <p className="font-medium text-destructive">{title}</p>
      <ul className="list-disc pl-5">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </div>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex gap-4 text-sm">
      {options.map(([option, name]) => (
        <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)} className="cursor-pointer border-b-2 border-transparent pb-1 opacity-60 aria-pressed:border-current aria-pressed:opacity-100">
          {name}
        </button>
      ))}
    </div>
  );
}
