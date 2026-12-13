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
 * `unavailable` (VIES down) and `not_configured` (no VIES_REQUESTER_VAT, so no
 * check) let the host continue; nothing is stored, and billing checks again
 * later where it needs to.
 */
export type CompanyVatCheck =
  | { status: "verified" | "invalid"; vies: CompanyVies }
  | { status: "invalid"; vies?: undefined }
  | { status: "unavailable" | "not_configured"; vies?: undefined };

export const ONBOARDING_VIES_RETRY_DELAYS_MS = [1_000];
export const ONBOARDING_VIES_TIMEOUT_MS = 5_000;

export async function checkCompanyVat(
  vatNumber: string,
  deps: { check?: typeof checkVatId; requester?: ReturnType<typeof viesRequester> } = {},
): Promise<CompanyVatCheck> {
  const vat = compactVat(vatNumber);
  // VIES only answers for a country prefix and a number; anything else is the form's to fix.
  if (!isVatIdShape(vat)) return { status: "invalid" };

  const requester = deps.requester === undefined ? viesRequester() : deps.requester;
  if (!requester) return { status: "not_configured" };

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
    return { status: result.valid ? "verified" : "invalid", vies };
  } catch (error) {
    if (error instanceof ViesUnavailableError) return { status: "unavailable" };
    throw error;
  }
}
