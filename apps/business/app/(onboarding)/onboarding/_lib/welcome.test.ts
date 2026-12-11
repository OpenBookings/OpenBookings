import { describe, expect, test } from "bun:test";
import { welcomeTitle } from "./welcome";

describe("the welcome title", () => {
  test("greets by first name", () => {
    expect(welcomeTitle({ firstName: "Jane", name: "Jane de Vries" })).toBe("Welcome, Jane");
  });

  test("falls back to the first word of the name", () => {
    expect(welcomeTitle({ name: "  Jane de Vries " })).toBe("Welcome, Jane");
  });

  test("no name, or a name that is an email address: no name", () => {
    expect(welcomeTitle({})).toBe("Welcome");
    expect(welcomeTitle({ name: "jane@example.com", firstName: " " })).toBe("Welcome");
  });
});
