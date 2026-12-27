import { expect, test } from "bun:test";
import { oneLine, originsOf, setSecurityHeaders } from "./csp";

test("originsOf keeps http(s) origins, once each, and drops the rest", () => {
  expect(originsOf("https://a.example/media", "https://a.example", undefined, "", "javascript:alert(1)", "http://b.localhost:8080/x")).toBe(
    "https://a.example http://b.localhost:8080",
  );
});

test("a value can't add its own directive", () => {
  expect(originsOf("https://a.example/; script-src *")).toBe("https://a.example");
  expect(oneLine("img-src 'self'  ;\n  font-src 'self';")).toBe("img-src 'self'; font-src 'self';");
});

const manifest = () => ({
  headers: [{ source: "/(.*)", headers: [{ key: "Strict-Transport-Security", value: "x" }, { key: "Content-Security-Policy", value: "x" }, { key: "Other", value: "kept" }] }],
});

test("setSecurityHeaders sets the policy, and HSTS only on https", () => {
  const values = (url: string) => setSecurityHeaders(manifest(), "policy", url).headers[0]!.headers.map((h) => h.value);
  expect(values("https://a.example")).toEqual(["max-age=63072000", "policy", "kept"]);
  expect(values("http://localhost")).toEqual(["max-age=0", "policy", "kept"]);
});

test("a manifest without the header is refused", () => {
  expect(() => setSecurityHeaders({ headers: [] }, "p", undefined)).toThrow();
});
