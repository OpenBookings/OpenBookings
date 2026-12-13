/** How a typed number fares: right, the wrong shape, or a check digit that doesn't add up. */
export type Check = "ok" | "format" | "checksum";

/** A number taken from the VAT number, which VIES confirms. The host doesn't type it. */
export type FromVat = {
  kind: "from-vat";
  label: string;
  /** The number, compact, from the VAT number without its country prefix. */
  fromVat(vatDigits: string): string;
  /** How the number is usually written (0123.456.749). */
  display(v: string): string;
};

/** A number the host types, checked as far as the number itself allows. */
export type Typed = {
  kind: "typed";
  label: string;
  /** Shown as the placeholder. */
  example: string;
  check(v: string): Check;
  /** The message for a number of the wrong shape ("Enter the 8-digit KvK number"). */
  formatMessage: string;
  /** The number as stored: compact, or in its usual written form where that is the norm (HRB 245871). */
  normalize(v: string): string;
};

export type RegistrationRule =
  | FromVat
  /** EE, LT: one number is both the registration and the tax number; the TIN field fills both. */
  | { kind: "same-as-tin" }
  /** `court`: Germany, where the number belongs to a court's register ("Amtsgericht München", "HRB 245871"). */
  | (Typed & { court?: { label: string; example: string } });

export type TinRule =
  | FromVat
  /** Usually the VAT number's digits (prefilled, editable); `differsNote` says when not. */
  | (Omit<Typed, "kind"> & {
      kind: "usually-from-vat";
      fromVat(vatDigits: string): string;
      differsNote: string;
      /** A warning, not an error, when the typed number isn't the one in the VAT number. */
      mismatchWarning: string;
    })
  | Typed;

export type CompanyRules = {
  /** ISO 3166 code: "GR" for Greece. */
  country: string;
  /** The VAT prefix: "EL" for Greece. */
  vatPrefix: string;
  /** "VAT number", or with its local name ("VAT number (USt-IdNr.)"). */
  vatLabel: string;
  /** The VAT number after the prefix, as the company form accepts it. */
  vatFormat: RegExp;
  /** An example of the part after the prefix, for the placeholder and the message. */
  vatExample: string;
  /** Whether VIES gives the company's name and address (not DE, ES, CY, MT). */
  viesSharesNameAndAddress: boolean;
  registration: RegistrationRule;
  tin: TinRule;
  /** The document a host checks a number against, in the checksum message ("KvK extract"). */
  document: string;
  /** The one-line DAC7 reason, plus where to find the number. */
  tinHelp: string;
};
