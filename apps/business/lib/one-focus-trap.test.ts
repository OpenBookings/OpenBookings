import { expect, test } from "bun:test";
import { createRequire } from "node:module";

const from = (path: string, name: string) => createRequire(path).resolve(name);

// The booking panel is a vaul drawer and its dialogs come from radix-ui. With two
// copies of the focus trap, the drawer takes focus back and nobody can type in them.
test("drawers and dialogs share one copy of Radix's focus trap", () => {
  const trap = (library: string) =>
    from(from(from(import.meta.path, library), "@radix-ui/react-dialog"), "@radix-ui/react-focus-scope");
  for (const library of ["vaul", "cmdk"]) expect(trap(library)).toBe(trap("radix-ui"));
});
