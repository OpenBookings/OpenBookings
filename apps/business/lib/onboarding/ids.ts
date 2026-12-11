/**
 * Dutch company numbers, checked as far as the number itself allows. Pure and
 * import-free, so the onboarding form can show the same message the server
 * gives.
 *
 * - KvK: the Chamber of Commerce number, 8 digits. It has no check digit.
 * - RSIN: the legal entity's tax number (DAC7's TIN for a Dutch company), 9
 *   digits that pass the elfproef: the digits weighted 9, 8, …, 2 and the last
 *   one −1 add up to a multiple of 11.
 */

/** Digits only: hosts type spaces and dots between the groups. */
function digits(value: string): string {
  return value.replace(/[\s.]/g, "");
}

export function isValidKvk(value: string): boolean {
  const v = digits(value);
  return /^\d{8}$/.test(v) && !/^0+$/.test(v);
}

export function isValidRsin(value: string): boolean {
  const v = digits(value);
  if (!/^\d{9}$/.test(v) || /^0+$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(v[i]) * (9 - i);
  sum -= Number(v[8]);
  return sum % 11 === 0;
}

/** The number as stored: digits only. */
export function compactCompanyNumber(value: string): string {
  return digits(value);
}
