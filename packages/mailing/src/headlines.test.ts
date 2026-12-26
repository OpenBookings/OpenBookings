import { expect, test } from "bun:test";
import sizes from "./headline-sizes.json";
import { HEADLINES, headlinePicture, type HeadlineId } from "./headlines";

const ids = Object.keys(HEADLINES) as HeadlineId[];

test("every headline has a picture that fits a 360px phone", () => {
  for (const id of ids) {
    const p = headlinePicture(id);
    expect(p.width, id).toBeGreaterThan(0);
    expect(p.width, id).toBeLessThanOrEqual(304);
    expect(p.alt).toBe(HEADLINES[id].text.replaceAll("\n", " "));
    expect(p.src).toBe(`https://cdn.openbookings.co/Public/email/${id}-v1.png`);
  }
});

test("the sizes file was made from the current words", () => {
  expect(Object.keys(sizes).sort()).toEqual([...ids].sort());
  for (const id of ids) expect(sizes[id].text).toBe(HEADLINES[id].text);
});
