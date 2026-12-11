import { describe, expect, it } from "bun:test";
import { withoutTrailingSlashes } from "./trim-slashes";

describe("withoutTrailingSlashes", () => {
  it("drops every trailing slash and nothing else", () => {
    expect(withoutTrailingSlashes("https://ob.example/")).toBe("https://ob.example");
    expect(withoutTrailingSlashes("https://ob.example///")).toBe("https://ob.example");
    expect(withoutTrailingSlashes("https://ob.example/a/b")).toBe("https://ob.example/a/b");
    expect(withoutTrailingSlashes("")).toBe("");
  });

  it("stays fast on a long run of slashes that doesn't end the string", () => {
    const evil = `https://ob.example${"/".repeat(100_000)}x`;
    const start = performance.now();
    expect(withoutTrailingSlashes(evil)).toBe(evil);
    expect(performance.now() - start).toBeLessThan(50);
  });
});
