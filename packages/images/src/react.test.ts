import { describe, expect, test } from "bun:test";
import type { Backdrop } from "./backdrops";
import { backdropToRemember } from "./react";

const LIST: Backdrop[] = [
  { id: "poland-warsaw", name: "Warsaw", url: "https://cdn.example/Warsaw.jpg" },
  { id: "italy-rome", name: "Rome", url: "https://cdn.example/Rome.jpg" },
];

describe("backdropToRemember", () => {
  test("keeps a returning visitor's saved photo: nothing to store", () => {
    expect(backdropToRemember(LIST, "poland-warsaw")).toBeNull();
    expect(backdropToRemember(LIST, "italy-rome")).toBeNull();
  });

  test("a first visit stores a photo from the list", () => {
    const id = backdropToRemember(LIST, null);
    expect(LIST.map((b) => b.id)).toContain(id!);
  });

  test("a stored id that is no longer in the list is replaced", () => {
    const id = backdropToRemember(LIST, "gone-photo");
    expect(LIST.map((b) => b.id)).toContain(id!);
  });

  test("an empty list stores nothing", () => {
    expect(backdropToRemember([], null)).toBeNull();
  });
});
