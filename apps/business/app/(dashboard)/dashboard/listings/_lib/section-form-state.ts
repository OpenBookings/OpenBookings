import type { FormState } from "./editor";

/**
 * SectionForm's state: what the fields show (`values`, echoed back by the
 * action so a rejected save keeps what the host typed) kept apart from what
 * was last *saved*. Discard goes back to `saved`, never to the echoed values:
 * resetting to the rejected values would read "All changes saved" while the
 * error is still on screen.
 */
export interface SectionFormState<T> extends FormState<T> {
  /** The values the server last accepted (or the page loaded with). */
  saved: T;
  /** A request that never answered. Field errors stay in `errors`. */
  formError: string | null;
  /** Bumped on Discard so the fields remount with `saved` as their defaults. */
  generation: number;
}

export function initialSectionState<T>(values: T): SectionFormState<T> {
  return { values, errors: null, success: false, saved: values, formError: null, generation: 0 };
}

/** The action answered: a success moves `saved` on, a rejection leaves it. */
export function afterSave<T>(prev: SectionFormState<T>, result: FormState<T>): SectionFormState<T> {
  return {
    ...prev,
    values: result.values,
    errors: result.errors,
    success: result.success,
    saved: result.success ? result.values : prev.saved,
    formError: null,
  };
}

/**
 * The request never answered. Nothing was saved, and the fields (uncontrolled,
 * so not re-rendered) still hold what the host typed.
 */
export function afterConnectionFailure<T>(prev: SectionFormState<T>, message: string): SectionFormState<T> {
  return { ...prev, success: false, formError: message };
}

/** Back to the last saved values, with no errors left on screen. */
export function afterDiscard<T>(prev: SectionFormState<T>): SectionFormState<T> {
  return {
    ...prev,
    values: prev.saved,
    errors: null,
    success: false,
    formError: null,
    generation: prev.generation + 1,
  };
}

/** What the action sends to the server: the plain FormState it expects. */
export function toFormState<T>(state: SectionFormState<T>): FormState<T> {
  return { values: state.values, errors: state.errors, success: state.success };
}
