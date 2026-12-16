import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { afterModalCloses } from "./after-modal";

// A page whose body Radix makes inert while a modal is open.
let inert: boolean;
let now: number;
let frames: Array<() => void>;
const saved = { ...globalThis } as Record<string, unknown>;

beforeEach(() => {
  inert = false;
  now = 0;
  frames = [];
  Object.assign(globalThis, {
    document: { body: {} },
    getComputedStyle: () => ({ pointerEvents: inert ? "none" : "auto" }),
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    performance: { now: () => now },
  });
});
afterEach(() => {
  for (const key of ["document", "getComputedStyle", "requestAnimationFrame", "performance"]) {
    (globalThis as Record<string, unknown>)[key] = saved[key];
  }
});

/** Run the next animation frame, `ms` later. */
const frame = (ms = 16) => {
  now += ms;
  frames.shift()?.();
};

describe("opening support over a modal sheet", () => {
  test("no modal: opens at once", () => {
    let opened = false;
    afterModalCloses(() => (opened = true));
    expect(opened).toBe(true);
  });

  test("waits until the closing sheet has gone", () => {
    inert = true;
    let opened = false;
    afterModalCloses(() => (opened = true));
    frame();
    frame();
    expect(opened).toBe(false);
    inert = false;
    frame();
    expect(opened).toBe(true);
  });

  test("a modal that never closes doesn't swallow the click: opens after a second", () => {
    inert = true;
    let opened = false;
    afterModalCloses(() => (opened = true));
    frame(500);
    expect(opened).toBe(false);
    frame(600);
    expect(opened).toBe(true);
  });
});
