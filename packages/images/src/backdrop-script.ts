import manifest from "../manifest.json";
import previews from "../previews.json";
import { BACKDROP_COOKIE, parseBackdropManifest, selfHostedBackdrops } from "./backdrops";
import { cdnImageUrl, DEVICE_SIZES, IMAGE_SIZES } from "./cdn";

/** What the script leaves on `window` for react.tsx. */
export type PageBackdrop = {
  id: string;
  name: string;
  /** Loads the full-screen photo, then lets it fade in (`data-backdrop-photo` on <html>). */
  show: () => void;
};
declare global {
  interface Window {
    __obBackdrop?: PageBackdrop;
  }
}

const SIZED = "width=1,quality=1,";

const photos = (selfHostedBackdrops(manifest) ?? parseBackdropManifest(manifest)).map(({ id, name, url }) => ({
  id,
  name,
  // The script fills in the width for this screen.
  url: cdnImageUrl(url, { width: 1, quality: 1 }),
  preview: (previews as Record<string, string>)[id] ?? "",
}));

/** A value as a JavaScript literal that is safe inside an inline <script>: it can't close the tag. */
const literal = (value: unknown) =>
  JSON.stringify(value).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/**
 * Picks the visitor's backdrop before the first paint. Runs in <head>, so a
 * page can be the same for every visitor, and cached, without showing black
 * until React has loaded.
 *
 * It takes the photo saved in the cookie, or a random one, and sets on <html>:
 * - `--backdrop-preview`: the photo as a tiny inline image, there at once;
 * - `--backdrop-photo`: the photo at full-screen width (the homepage);
 * - `--backdrop-glass`: a small version, for under a blur;
 * - `--backdrop-name`: its name, for CSS `content`.
 * On the homepage it also loads the photo, and marks <html> once it can fade in
 * over the preview: "ready", or "instant" if the browser still had it in memory.
 *
 * globals.css (`.backdrop-*`) draws them. Only a photo that a page draws is
 * downloaded. The cookie is written later, by a page that shows the backdrop
 * (`RememberPageBackdrop`).
 *
 * The photos come from the manifest bundled with the app, so a new one shows
 * after a deploy.
 */
export const BACKDROP_SCRIPT = `try{(function(){var l=${literal(photos)},m=document.cookie.match(/(?:^|; )${BACKDROP_COOKIE}=([^;]*)/),b=l.find(function(p){return m&&p.id===m[1]})||l[Math.floor(Math.random()*l.length)];if(!b)return;var s=document.documentElement.style,w=innerWidth*(devicePixelRatio||1),u=function(a,n,q){return b.url.replace("${SIZED}","width="+(a.find(function(x){return x>=n})||a[a.length-1])+",quality="+q+",")},c=function(k,v){s.setProperty("--backdrop-"+k,'url("'+v+'")')},f=u(${literal(DEVICE_SIZES)},w,75);if(b.preview)c("preview",b.preview);c("photo",f);c("glass",u(${literal([...IMAGE_SIZES, ...DEVICE_SIZES])},w/4,40));s.setProperty("--backdrop-name",JSON.stringify(b.name));var o=window.__obBackdrop={id:b.id,name:b.name,show:function(){o.show=function(){};var i=new Image(),d=function(v){document.documentElement.setAttribute("data-backdrop-photo",v)},r=function(){d("ready")};i.fetchPriority="high";i.src=f;if(i.complete&&i.naturalWidth)d("instant");else i.decode().then(r,function(){})}};if(location.pathname==="/")o.show()})()}catch(e){}`;
