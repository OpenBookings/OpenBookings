/**
 * `url` without trailing slashes. A loop instead of `replace(/\/+$/, "")`:
 * that regex backtracks polynomially on a long run of slashes that isn't at
 * the end (CodeQL js/polynomial-redos).
 */
export function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return url.slice(0, end);
}
