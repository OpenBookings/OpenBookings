import { describe, expect, test } from "bun:test";
import {
  afterConnectionFailure,
  afterDiscard,
  afterSave,
  initialSectionState,
} from "./section-form-state";

const loaded = { name: "Grand Hotel" };

describe("SectionForm state", () => {
  test("a rejected save shows the typed values but keeps the saved ones", () => {
    const rejected = afterSave(initialSectionState(loaded), {
      values: { name: "" },
      errors: { name: ["Enter a name"] },
      success: false,
    });
    expect(rejected.values).toEqual({ name: "" });
    expect(rejected.saved).toEqual(loaded);
    expect(rejected.errors).toEqual({ name: ["Enter a name"] });
  });

  test("Discard after a rejected save restores the saved values and clears the errors", () => {
    const rejected = afterSave(initialSectionState(loaded), {
      values: { name: "" },
      errors: { name: ["Enter a name"] },
      success: false,
    });
    const discarded = afterDiscard(rejected);
    expect(discarded.values).toEqual(loaded);
    expect(discarded.errors).toBeNull();
    expect(discarded.formError).toBeNull();
    expect(discarded.generation).toBe(rejected.generation + 1);
  });

  test("a successful save becomes what Discard returns to", () => {
    const saved = afterSave(initialSectionState(loaded), {
      values: { name: "Hotel Nieuw" },
      errors: null,
      success: true,
    });
    expect(saved.saved).toEqual({ name: "Hotel Nieuw" });
    expect(afterDiscard(saved).values).toEqual({ name: "Hotel Nieuw" });
  });

  test("a failed request keeps the state and says so", () => {
    const rejected = afterSave(initialSectionState(loaded), {
      values: { name: "" },
      errors: { name: ["Enter a name"] },
      success: false,
    });
    const failed = afterConnectionFailure(rejected, "offline");
    expect(failed.values).toEqual({ name: "" });
    expect(failed.saved).toEqual(loaded);
    expect(failed.formError).toBe("offline");
    expect(failed.success).toBe(false);
    // The next answer clears it.
    expect(afterSave(failed, { values: loaded, errors: null, success: true }).formError).toBeNull();
  });
});
