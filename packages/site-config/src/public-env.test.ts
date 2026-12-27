import { expect, test } from "bun:test";
import { publicEnv, publicEnvScript } from "./public-env";

test("the script carries public settings only, and can't be closed by a value", () => {
  const script = publicEnvScript({ NEXT_PUBLIC_BRAND_NAME: "</script><b>&", NEXT_PUBLIC_EMPTY: "", STRIPE_SECRET_KEY: "sk" });
  expect(script).not.toContain("<");
  expect(script).not.toContain("STRIPE_SECRET_KEY");
  expect(script).not.toContain("NEXT_PUBLIC_EMPTY");
  const page: { __OB_ENV?: Record<string, string> } = {};
  new Function("window", script)(page);
  expect(page.__OB_ENV).toEqual({ NEXT_PUBLIC_BRAND_NAME: "</script><b>&" });
});

test("a built-in value wins, then the server's environment; empty counts as unset", () => {
  process.env.NEXT_PUBLIC_TEST_ONLY = "runtime";
  expect(publicEnv("NEXT_PUBLIC_TEST_ONLY", "built")).toBe("built");
  expect(publicEnv("NEXT_PUBLIC_TEST_ONLY", "")).toBe("runtime");
  process.env.NEXT_PUBLIC_TEST_ONLY = "";
  expect(publicEnv("NEXT_PUBLIC_TEST_ONLY", undefined)).toBeUndefined();
});
