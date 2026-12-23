import { describe, expect, test } from "bun:test";
import manifest from "../manifest.json";
import previews from "../previews.json";
import { BACKDROP_SCRIPT } from "./backdrop-script";
import { parseBackdropManifest } from "./backdrops";

const LIST = parseBackdropManifest(manifest);

/** Runs the script as a browser would, against just enough of a page. */
function run({ cookie = "", pathname = "/search", width = 1440, dpr = 1, inMemory = false, loads = true } = {}) {
  const vars: Record<string, string> = {};
  const attributes: Record<string, string> = {};
  const loaded: string[] = [];
  const window: { __obBackdrop?: { id: string; name: string; show: () => void } } = {};
  class Image {
    complete = inMemory;
    naturalWidth = inMemory ? 1440 : 0;
    set src(url: string) {
      loaded.push(url);
    }
    decode() {
      return loads ? Promise.resolve() : Promise.reject(new Error("no photo"));
    }
  }
  const document = {
    cookie,
    documentElement: {
      style: { setProperty: (key: string, value: string) => void (vars[key] = value) },
      setAttribute: (key: string, value: string) => void (attributes[key] = value),
    },
  };
  new Function("document", "window", "location", "innerWidth", "devicePixelRatio", "Image", BACKDROP_SCRIPT)(
    document,
    window,
    { pathname },
    width,
    dpr,
    Image,
  );
  return { vars, attributes, loaded, picked: window.__obBackdrop };
}

describe("BACKDROP_SCRIPT", () => {
  test("shows the saved photo, never another", () => {
    for (const { id, name } of LIST) {
      const { picked, vars } = run({ cookie: `a=1; ob_backdrop=${id}; b=2` });
      expect(picked).toMatchObject({ id, name });
      expect(vars["--backdrop-name"]).toBe(JSON.stringify(name));
      expect(vars["--backdrop-preview"]).toBe(`url("${(previews as Record<string, string>)[id]}")`);
    }
  });

  test.each(["", "ob_backdrop=gone-photo", "ob_backdrop=constructor", "ob_backdrop=%"])(
    "picks one from the list for cookie %p",
    (cookie) => {
      expect(LIST.map((b) => b.id)).toContain(run({ cookie }).picked!.id);
    },
  );

  test("asks the CDN for widths the apps already use", () => {
    const cookie = "ob_backdrop=italy-rome";
    const desktop = run({ cookie }).vars;
    expect(desktop["--backdrop-photo"]).toContain("/width=1440,quality=75,");
    expect(desktop["--backdrop-glass"]).toContain("/width=480,quality=40,");
    expect(run({ cookie, width: 390, dpr: 3 }).vars["--backdrop-photo"]).toContain("/width=1440,");
    expect(run({ cookie, width: 3840, dpr: 2 }).vars["--backdrop-photo"]).toContain("/width=2560,");
  });

  test("the homepage loads the photo at once, and fades it in only when it is there", async () => {
    const { vars, attributes, loaded } = run({ pathname: "/" });
    expect(vars["--backdrop-photo"]).toBe(`url("${loaded[0]}")`);
    expect(attributes).toEqual({});
    await Promise.resolve();
    expect(attributes).toEqual({ "data-backdrop-photo": "ready" });
  });

  test("a photo still in memory shows without a fade", () => {
    expect(run({ pathname: "/", inMemory: true }).attributes).toEqual({ "data-backdrop-photo": "instant" });
  });

  test("a photo that doesn't load leaves the preview", async () => {
    const { attributes } = run({ pathname: "/", loads: false });
    await Bun.sleep(1);
    expect(attributes).toEqual({});
  });

  test("other pages load it only when the homepage is opened, once", () => {
    const { loaded, picked } = run({ pathname: "/search" });
    expect(loaded).toHaveLength(0);
    picked!.show();
    picked!.show();
    expect(loaded).toHaveLength(1);
  });

  test("can't end its own <script> tag", () => {
    expect(BACKDROP_SCRIPT).not.toContain("</");
  });
});

test("every photo in the manifest has a preview (scripts/make-previews.ts)", () => {
  expect(Object.keys(previews).sort()).toEqual(LIST.map((b) => b.id).sort());
});
