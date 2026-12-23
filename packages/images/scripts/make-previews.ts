/**
 * Writes previews.json: every backdrop in manifest.json as a tiny inline
 * image, shown while the photo itself loads. Run it after changing the
 * manifest, with the photos already on the CDN:
 *
 *   bun packages/images/scripts/make-previews.ts
 */
import manifest from "../manifest.json";
import { parseBackdropManifest } from "../src/backdrops";
import { cdnImageUrl } from "../src/cdn";

const WIDTH = 24;
const MAX_BYTES = 1000;

const entries = await Promise.all(
  parseBackdropManifest(manifest).map(async ({ id, url }) => {
    const response = await fetch(cdnImageUrl(url, { width: WIDTH, quality: 40 }), { headers: { accept: "image/webp" } });
    const type = response.headers.get("content-type");
    const image = Buffer.from(await response.arrayBuffer());
    // A failed resize redirects to the full photo, which must not be inlined.
    if (!response.ok || type !== "image/webp" || image.length > MAX_BYTES) {
      throw new Error(`${id}: HTTP ${response.status}, ${type}, ${image.length} bytes`);
    }
    return [id, `data:image/webp;base64,${image.toString("base64")}`] as const;
  }),
);

await Bun.write(new URL("../previews.json", import.meta.url), `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`);
console.log(`${entries.length} previews written`);
