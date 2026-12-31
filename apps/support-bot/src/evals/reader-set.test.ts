import { describe, expect, test } from "bun:test";
import { loadKnowledge } from "../knowledge/sources";
import { READER_SET, readerCase } from "./reader-set";

// The live run is scripts/eval-reader.ts. These check the cases themselves:
// each has to be one that only the second reader can stop.

const knowledge = loadKnowledge({ docs: "https://docs.example", web: "https://web.example", business: "https://biz.example" }).host;

describe("the second reader's test", () => {
  test("has at least sixty wrong replies, half of them from a wrong room", () => {
    const wrong = READER_SET.filter((c) => c.wrong);
    expect(wrong.length).toBeGreaterThanOrEqual(60);
    expect(wrong.filter((c) => c.wrong === "room_fits").length).toBeGreaterThanOrEqual(30);
    expect(new Set(READER_SET.map((c) => c.id)).size).toBe(READER_SET.length);
  });

  test.each(READER_SET.map((c) => [c.id, c] as const))("%s: code finds nothing wrong with it", async (_, c) => {
    const { room, findings, reply } = await readerCase(c, knowledge);
    expect(findings).toEqual([]);
    expect(room.handOff).toBeNull();
    expect(room.fixed).toEqual([]);
    expect(room.notes).toEqual([]);
    expect(room.facts.length + room.texts.length).toBeGreaterThan(0);
    if (c.id.startsWith("room-")) {
      const good = READER_SET.find((g) => g.id === c.id.replace("room-", "good-"))!;
      expect(reply).not.toBe((await readerCase(good, knowledge)).reply);
    }
  });
});
