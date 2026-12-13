/**
 * The check-digit algorithms the company step needs. Pure and import-free.
 *
 * Only these few: VIES already confirms that a VAT number exists, and most
 * countries' registration and tax numbers are taken from it, so they need no
 * check of their own. Each function takes the number as digits (or digits
 * and letters for Ireland) without separators, and says whether its check
 * digit is right. Lengths and formats are the caller's (countries.ts).
 */

const num = (c: string) => c.charCodeAt(0) - 48;

/**
 * Netherlands, RSIN: the elfproef. The digits weighted 9, 8, …, 2 and the
 * last one −1 add up to a multiple of 11.
 */
export function elfproef(d: string): boolean {
  if (!/^\d{9}$/.test(d) || /^0+$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += num(d[i]!) * (9 - i);
  sum -= num(d[8]!);
  return sum % 11 === 0;
}

/** Luhn (ISO/IEC 7812): Italy's codice fiscale / partita IVA for companies (11 digits). */
export function luhn(d: string): boolean {
  if (!/^\d+$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = num(d[d.length - 1 - i]!);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/**
 * Estonia's registry code (8 digits) and Lithuania's company code (9 digits):
 * the two-stage mod 11 of the Estonian personal code. The digits before the
 * last are weighted 1, 2, …, 9, 1, …; the remainder mod 11 is the check digit.
 * A remainder of 10 tries again with the weights 3, 4, …, 9, 1, 2, …; a second
 * 10 gives 0.
 */
export function mod11TwoStage(d: string): boolean {
  if (!/^\d{2,}$/.test(d)) return false;
  const body = d.slice(0, -1);
  const weighted = (offset: number) => {
    let sum = 0;
    for (let i = 0; i < body.length; i++) sum += num(body[i]!) * (((i + offset) % 9) + 1);
    return sum % 11;
  };
  let check = weighted(0);
  if (check === 10) {
    check = weighted(2);
    if (check === 10) check = 0;
  }
  return check === num(d[d.length - 1]!);
}

/**
 * The Czech and Slovak IČO (8 digits): the first seven weighted 8, 7, …, 2;
 * the check digit is (11 − sum mod 11) mod 10.
 */
export function ico(d: string): boolean {
  if (!/^\d{8}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += num(d[i]!) * (8 - i);
  return (11 - (sum % 11)) % 10 === num(d[7]!);
}

/**
 * Hungary, the first 8 digits of the adószám (the VAT number's digits): the
 * first seven weighted 9, 7, 3, 1, 9, 7, 3; the eighth is (10 − sum mod 10) mod 10.
 */
export function hungarianTaxBase(d: string): boolean {
  if (!/^\d{8}$/.test(d)) return false;
  const weights = [9, 7, 3, 1, 9, 7, 3];
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += num(d[i]!) * weights[i]!;
  return (10 - (sum % 10)) % 10 === num(d[7]!);
}

const IE_ALPHABET = "WABCDEFGHIJKLMNOPQRSTUV";

/**
 * Ireland's tax reference number, which is also the company's VAT number
 * without "IE". Two shapes:
 *
 * - 7 digits, a check letter and an optional second letter (1234567T,
 *   1234567TA). The digits weighted 8, 7, …, 2, plus 9 times the second
 *   letter's value (A = 1 … I = 9, W or none = 0), mod 23, index the letters
 *   W, A, B, …, V.
 * - The old shape: a digit, a letter (or + or *), 5 digits and the check
 *   letter (8D79739I). It is checked as 0, the 5 digits and the first digit.
 */
export function irishTaxReference(v: string): boolean {
  const check = (digits: string, letter: string, second: string) => {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += num(digits[i]!) * (8 - i);
    sum += 9 * (second ? IE_ALPHABET.indexOf(second) : 0);
    return IE_ALPHABET[sum % 23] === letter;
  };
  const modern = /^(\d{7})([A-W])([A-IW]?)$/.exec(v);
  if (modern) return check(modern[1]!, modern[2]!, modern[3]!);
  const old = /^(\d)[A-Z+*](\d{5})([A-W])$/.exec(v);
  if (old) return check(`0${old[2]}${old[1]}`, old[3]!, "");
  return false;
}
