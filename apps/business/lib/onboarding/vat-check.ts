import { checkVatId, ViesUnavailableError } from "@openbookings/billing/vies";
import { viesRequester } from "@/lib/billing/details";
import { isVatIdShape } from "@/lib/onboarding/company-ids";
import { compactVat, type CompanyVies } from "@/app/(onboarding)/onboarding/_lib/step-data";

/**
 * The VIES check on onboarding's company step (Q2, P4).
 *
 * Every EU VAT number is checked, Dutch ones too (billing readiness keeps its
 * own rule: VIES only for reverse charge). The host is waiting on the form,
 * so a check gives VIES one retry and 5 seconds per call instead of the
 * invoice run's 1+4+16 s.
 *
 * Only `invalid` blocks the step: VIES says it doesn't know the number.
 * `unavailable` (VIES down) lets the host continue; nothing is stored, and
 * billing checks again later where it needs to.
 *
 * The check runs without VIES_REQUESTER_VAT too: VIES then gives no request
 * identifier, but still says valid or not and gives the name and address the
 * form fills in. (OpenBookings has no VAT number of its own until the B.V.
 * exists.) Billing's reverse-charge check still needs the requester.
 *
 * Every check writes one `[onboarding:vies]` log line: the outcome, whether
 * VIES gave a name and an address, and how long it took. The VAT number is
 * shortened to its prefix and last three characters; names and addresses are
 * not logged.
 */
export type CompanyVatCheck =
  | { status: "verified" | "invalid"; vies: CompanyVies }
  | { status: "invalid"; vies?: undefined }
  | { status: "unavailable" | "not_configured"; vies?: undefined };

export const ONBOARDING_VIES_RETRY_DELAYS_MS = [1_000];
export const ONBOARDING_VIES_TIMEOUT_MS = 5_000;

export async function checkCompanyVat(
  vatNumber: string,
  deps: {
    check?: typeof checkVatId;
    requester?: ReturnType<typeof viesRequester>;
    log?: (entry: ViesCheckLog) => void;
  } = {},
): Promise<CompanyVatCheck> {
  const vat = compactVat(vatNumber);
  const log = deps.log ?? logViesCheck;
  const started = Date.now();
  // VIES only answers for a country prefix and a number; anything else is the form's to fix.
  if (!isVatIdShape(vat)) {
    log({ vat: maskVat(vat), outcome: "not-sent", reason: "no country prefix and number" });
    return { status: "invalid" };
  }

  const requester = deps.requester === undefined ? viesRequester() : deps.requester;

  try {
    const result = await (deps.check ?? checkVatId)(vat, {
      requester,
      retryDelaysMs: ONBOARDING_VIES_RETRY_DELAYS_MS,
      timeoutMs: ONBOARDING_VIES_TIMEOUT_MS,
    });
    const vies: CompanyVies = {
      vatNumber: vat,
      valid: result.valid,
      requestId: result.requestId,
      checkedAt: result.checkedAt.toISOString(),
      name: result.name ?? null,
      address: result.address ?? null,
    };
    log({
      vat: maskVat(vat),
      outcome: result.valid ? "verified" : "invalid",
      requester: Boolean(requester),
      requestId: Boolean(result.requestId),
      name: Boolean(vies.name),
      address: Boolean(vies.address),
      ms: Date.now() - started,
    });
    return { status: result.valid ? "verified" : "invalid", vies };
  } catch (error) {
    if (error instanceof ViesUnavailableError) {
      log({ vat: maskVat(vat), outcome: "unavailable", reason: error.message, ms: Date.now() - started });
      return { status: "unavailable" };
    }
    throw error;
  }
}

export type ViesCheckLog = {
  vat: string;
  outcome: "verified" | "invalid" | "unavailable" | "not-sent" | "rate-limited";
  reason?: string;
  requester?: boolean;
  requestId?: boolean;
  name?: boolean;
  address?: boolean;
  ms?: number;
};

export function logViesCheck(entry: ViesCheckLog): void {
  const line = `[onboarding:vies] ${JSON.stringify(entry)}`;
  if (entry.outcome === "unavailable" || entry.outcome === "rate-limited") console.warn(line);
  else console.info(line);
}

/** "NL859371244B01" → "NL…B01": enough to match a log line to a host's report. */
export function maskVat(vat: string): string {
  return vat.length <= 5 ? vat.slice(0, 2) : `${vat.slice(0, 2)}…${vat.slice(-3)}`;
}
