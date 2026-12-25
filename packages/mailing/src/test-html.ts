/** For tests: the html with apostrophes as typed, so a sentence can be checked as it reads. */
export function readable(html: string): string {
  return html.replaceAll("&#x27;", "'");
}
