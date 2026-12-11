import { describe, expect, test } from "bun:test";
import { sectionFromParam } from "./section-param";

describe("sectionFromParam", () => {
  test("opens the section the link names", () => {
    expect(sectionFromParam("photos")).toBe("photos");
    expect(sectionFromParam("tourist-tax")).toBe("tourist-tax");
    expect(sectionFromParam("policies")).toBe("policies");
  });

  test("anything else opens the first section", () => {
    expect(sectionFromParam(undefined)).toBe("identity");
    expect(sectionFromParam("")).toBe("identity");
    expect(sectionFromParam("rooms")).toBe("identity");
    expect(sectionFromParam("__proto__")).toBe("identity");
  });

  test("a repeated parameter takes the first value", () => {
    expect(sectionFromParam(["legal", "photos"])).toBe("legal");
  });
});
