import { describe, expect, test } from "bun:test";
import { leavesPage } from "./use-unsaved-changes";

const here = "http://business.localhost:3001/dashboard/listings/property?section=identity";
const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

function link(href: string, target = "", download = false) {
  return { href, target, hasAttribute: (name: string) => name === "download" && download };
}

describe("leavesPage", () => {
  test("an in-app link to another page leaves", () => {
    expect(leavesPage(link("/dashboard/reservations"), plain, here)).toBe(true);
  });

  test("a different query on the same page leaves", () => {
    expect(leavesPage(link("/dashboard/listings/property?section=photos"), plain, here)).toBe(true);
  });

  test("an anchor on this page stays", () => {
    expect(leavesPage(link("/dashboard/listings/property?section=identity#name"), plain, here)).toBe(false);
  });

  test("new tabs, modified clicks and downloads stay; other sites get the browser's prompt", () => {
    expect(leavesPage(link("/dashboard", "_blank"), plain, here)).toBe(false);
    expect(leavesPage(link("/dashboard"), { ...plain, metaKey: true }, here)).toBe(false);
    expect(leavesPage(link("/export.csv", "", true), plain, here)).toBe(false);
    expect(leavesPage(link("https://openbookings.co/help"), plain, here)).toBe(false);
  });
});
