/**
 * Draws every headline as a picture, into out/headlines, and writes
 * src/headline-sizes.json. Needs ImageMagick:
 *
 *   bun run headlines
 *
 * The pictures then go to Public/email/ on the CDN.
 */
import { $ } from "bun";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND, CREAM, HEADLINES, PICTURE_VERSION } from "../src/headlines";

const root = join(import.meta.dir, "..");
const font = join(root, "assets/Gloock-Regular.ttf");
const out = join(root, "out/headlines");
/** The text column on a 360px phone: 28px of padding on each side. */
const MAX_WIDTH = 304;
const SMALLEST = 44;
/** Drawn twice as large as shown, for sharp screens. */
const SCALE = 2;

mkdirSync(out, { recursive: true });
const sizes: Record<string, { text: string; width: number; height: number }> = {};

for (const [id, { text, look }] of Object.entries(HEADLINES)) {
  const file = join(out, `${id}-${PICTURE_VERSION}.png`);
  let size = text.includes("\n") ? 68 : 50;
  for (; ; size -= 2) {
    if (size < SMALLEST) throw new Error(`"${id}" is too long for a phone: shorten it or break the line`);
    const px = size * SCALE;
    // Gloock's own line height is 1.206 times its size; the headline is set at 1.04.
    const style = ["-background", BACKGROUND[look], "-fill", CREAM, "-font", font, "-pointsize", `${px}`, "-kerning", `${-px * 0.01}`, "-interline-spacing", `${-px * 0.166}`];
    // An even canvas, so the picture is a whole number of pixels when shown at half its size.
    await $`magick ${style} label:${text} -bordercolor ${BACKGROUND[look]} -gravity NorthWest -extent ${"%[fx:2*ceil(w/2)]x%[fx:2*ceil(h/2)]"} -strip -colors 64 PNG8:${file}`.quiet();
    const [w, h] = (await $`magick identify -format ${"%w %h"} ${file}`.text()).split(" ").map(Number);
    if (w! / SCALE <= MAX_WIDTH) {
      sizes[id] = { text, width: w! / SCALE, height: h! / SCALE };
      break;
    }
  }
  console.log(`${id}: ${size}px, ${sizes[id]!.width}x${sizes[id]!.height}`);
}

writeFileSync(join(root, "src/headline-sizes.json"), `${JSON.stringify(sizes, null, 2)}\n`);
