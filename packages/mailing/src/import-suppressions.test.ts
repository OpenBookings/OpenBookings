import { describe, expect, test } from "bun:test";
import type { ProjectData, SuppressedRecipientData } from "lettermint";
import { importSuppressions } from "./import-suppressions";

const item = (id: string, project_id: string | null = null, applies_to = "all") =>
  ({ id, type: "email", value: `${id}@example.test`, reason: "hard_bounce", applies_to, project_id }) as SuppressedRecipientData;

/** Lettermint's list and our table, with what happens between two steps of the import. */
function world(list: SuppressedRecipientData[], held: string[] = []) {
  const table = new Set(held);
  const events: { afterFirstList?: () => void; duringSecondList?: () => void } = {};
  let reads = 0;
  const run = (projectId?: string) =>
    importSuppressions({
      lettermint: {
        projects: {
          retrieve: async (id) => {
            if (!["p1", "p2", "quiet"].includes(id)) throw new Error("404");
            return {} as ProjectData;
          },
        },
        suppressions: {
          iterate: async function* () {
            const read = ++reads;
            yield* [...list];
            if (read === 1) events.afterFirstList?.();
            else events.duringSecondList?.();
          },
        },
      },
      projectId,
      add: async ({ id }) => void table.add(id),
      ids: async () => [...table],
      remove: async (ids) => ids.forEach((id) => table.delete(id)),
    });
  return { table, events, run, lift: (id: string) => void (list.splice(list.findIndex((s) => s.id === id), 1), table.delete(id)) };
}

describe("importSuppressions", () => {
  test("adds what Lettermint blocks, without marketing-only blocks, and drops what it lifted", async () => {
    const w = world([item("a"), item("b", "p1"), item("news", null, "broadcast")], ["b", "lifted"]);
    expect(await w.run()).toBe(2);
    expect([...w.table].sort()).toEqual(["a", "b"]);
  });

  test("a block lifted while the import runs doesn't come back", async () => {
    const w = world([item("a"), item("b")]);
    w.events.afterFirstList = () => w.lift("a");
    await w.run();
    expect([...w.table]).toEqual(["b"]);
  });

  test("a block the webhook adds during the last reading stays", async () => {
    const w = world([item("a")]);
    w.events.duringSecondList = () => void w.table.add("just-now");
    await w.run();
    expect([...w.table]).toEqual(["a", "just-now"]);
  });

  test("an unknown project changes nothing; one without blocks is fine", async () => {
    const w = world([item("b", "p1")], ["old"]);
    await expect(w.run("typo")).rejects.toThrow("404");
    expect([...w.table]).toEqual(["old"]);
    expect(await w.run("quiet")).toBe(0);
    expect([...w.table]).toEqual([]);
  });

  test("with blocks in several projects it asks which one, and changes nothing", async () => {
    const w = world([item("a"), item("b", "p1"), item("c", "p2")], ["old"]);
    await expect(w.run()).rejects.toThrow("p1, p2");
    expect([...w.table]).toEqual(["old"]);
    await w.run("p2");
    expect([...w.table].sort()).toEqual(["a", "c"]);
  });
});
