/** For tests: the html with apostrophes and spaces as typed, so a sentence can be checked as it reads. */
export function readable(html: string): string {
  return html.replaceAll("&#x27;", "'").replaceAll("\u00a0", " ");
}
