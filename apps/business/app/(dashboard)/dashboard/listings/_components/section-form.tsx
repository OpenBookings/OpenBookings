"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertCircleIcon } from "lucide-react";
import posthog from "posthog-js";
import { EditFieldset, useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
import { PageHeader } from "@/components/dashboard/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { withConnectionFallback } from "@/lib/run-action";
import type { FormState } from "../_lib/editor";
import {
  afterConnectionFailure,
  afterDiscard,
  afterSave,
  initialSectionState,
  toFormState,
  type SectionFormState,
} from "../_lib/section-form-state";

/** Discard goes through the action queue too, so it can't race a save. */
type SectionPayload = FormData | "discard";

interface SectionFormProps<T> {
  /** Used for the heading, the toast, and the posthog event's `section` property. */
  sectionId: string;
  title: string;
  description: string;
  /** The record being edited. Posted as a hidden field; the action re-authorizes it. */
  entityId: string;
  /** The hidden field's name. Each editor's actions read their own id. */
  entityField?: "propertyId" | "roomId";
  /** The posthog event fired on a successful save. */
  analyticsEvent?: string;
  initialValues: T;
  action: (prev: FormState<T>, formData: FormData) => Promise<FormState<T>>;
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Called when the host discards. Only sections holding a field in React state
   * rather than in the DOM need it: a form reset restores DOM defaults, but a
   * controlled value re-renders straight back from state, so Discard would
   * silently leave that field changed.
   */
  onReset?: () => void;
  /**
   * `markDirty` is for fields the form's own `onChange` cannot see. React
   * writing a hidden input's `value` fires no input event, so a map pin or any
   * other state-backed control has to say so itself.
   */
  children: (state: FormState<T>, pending: boolean, markDirty: () => void) => React.ReactNode;
}

/**
 * The machinery every section shares: action wiring, the error summary, focus
 * management, the save bar, and the success toast.
 *
 * Sections own their fields and nothing else. That keeps six near-identical
 * components from drifting apart, which is the failure mode this wrapper exists
 * to prevent.
 */
/**
 * The element to focus for a field name. A RadioGroup submits through a
 * hidden input, so focus its checked radio (or the first one) instead.
 */
function fieldElement(form: HTMLFormElement | null, name: string): HTMLElement | null {
  const el = form?.querySelector<HTMLElement>(`[name="${name}"]`) ?? null;
  const group = el?.getAttribute("aria-hidden") === "true" ? el.closest<HTMLElement>('[role="radiogroup"]') : null;
  if (!group) return el;
  return (
    group.querySelector<HTMLElement>('[role="radio"][data-state="checked"]') ??
    group.querySelector<HTMLElement>('[role="radio"]') ??
    el
  );
}

export function SectionForm<T>({
  sectionId,
  title,
  description,
  entityId,
  entityField = "propertyId",
  analyticsEvent = "property_section_saved",
  initialValues,
  action,
  onDirtyChange,
  onReset,
  children,
}: SectionFormProps<T>) {
  const sectionAction = React.useMemo(
    () =>
      withConnectionFallback<SectionFormState<T>, SectionPayload>(
        async (prev, payload) =>
          payload === "discard" ? afterDiscard(prev) : afterSave(prev, await action(toFormState(prev), payload)),
        (prev, _payload, message) => afterConnectionFailure(prev, message),
      ),
    [action],
  );
  const [state, formAction, pending] = React.useActionState(sectionAction, initialSectionState(initialValues));
  const [dirty, setDirty] = React.useState(false);
  const { canEdit } = useEditAccess();
  const formRef = React.useRef<HTMLFormElement>(null);

  const errorEntries = Object.entries(state.errors ?? {}).filter(
    ([, messages]) => (messages?.length ?? 0) > 0,
  );

  // Keyed on the state object, not `state.success`: two saves in a row both
  // succeed, and the second must clear the dirty flag too.
  React.useEffect(() => {
    if (!state.success) return;
    // The server action's result is the only signal that the form is saved, and
    // this component does not own state.success's lifecycle. Deriving `dirty`
    // instead risks the unsaved-changes guard misfiring.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDirty(false);
    onDirtyChange?.(false);
    toast.success("Saved", { description: `${title} is up to date.` });
    posthog.capture(analyticsEvent, { section: sectionId });
  }, [state, sectionId, title, onDirtyChange, analyticsEvent]);

  // Guide the host to the first problem rather than making them hunt for the
  // red outline. Focus, not just scroll: it also announces to a screen reader.
  React.useEffect(() => {
    if (errorEntries.length === 0) return;
    const first = errorEntries[0][0];
    const el = fieldElement(formRef.current, first);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state.errors]);

  function focusField(name: string) {
    const el = fieldElement(formRef.current, name);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function markDirty() {
    if (dirty) return;
    setDirty(true);
    onDirtyChange?.(true);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={title} description={description} className="border-b px-6 py-5" />

      {/* onSubmit, not `action`: React resets a form after its action, which would wipe
          fields that default from page data when the save comes back with errors. */}
      <form
        ref={formRef}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canEdit) return;
          const data = new FormData(event.currentTarget);
          React.startTransition(() => formAction(data));
        }}
        id={`section-${sectionId}`}
        onChange={markDirty}
        className="flex-1 overflow-y-auto px-6 py-6"
      >
        <input type="hidden" name={entityField} value={entityId} />

        {state.formError && (
          <Alert variant="destructive" role="alert" className="mb-6">
            <AlertCircleIcon />
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{state.formError}</AlertDescription>
          </Alert>
        )}

        {errorEntries.length > 0 && (
          <Alert variant="destructive" role="alert" className="mb-6">
            <AlertCircleIcon />
            <AlertTitle>
              {errorEntries.length === 1
                ? "One field needs your attention"
                : `${errorEntries.length} fields need your attention`}
            </AlertTitle>
            <AlertDescription>
              <ul className="flex flex-col gap-1">
                {errorEntries.map(([name, messages]) => (
                  <li key={name}>
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => focusField(name)}
                      className="h-auto whitespace-normal p-0 text-left font-normal text-destructive underline underline-offset-2 hover:no-underline"
                    >
                      {messages![0]}
                    </Button>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {/* View-only roles see the fields, disabled. Keyed on Discard's generation
            so every field remounts with the last saved values as its default. */}
        <EditFieldset key={state.generation}>{children(state, pending, markDirty)}</EditFieldset>
      </form>

      <div className="flex items-center justify-between gap-3 border-t px-6 py-4">
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {dirty ? "Unsaved changes" : "All changes saved"}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending || !dirty}
            onClick={() => {
              // Not a form reset: that restores the DOM defaults, which after a
              // rejected save are the rejected values. Back to the saved ones.
              setDirty(false);
              onDirtyChange?.(false);
              onReset?.();
              React.startTransition(() => formAction("discard"));
            }}
          >
            Discard
          </Button>
          <ViewOnlyHint side="top">
            <Button type="submit" size="sm" form={`section-${sectionId}`} disabled={pending || !canEdit}>
              {pending && <Spinner />}
              Save changes
            </Button>
          </ViewOnlyHint>
        </div>
      </div>
    </div>
  );
}
