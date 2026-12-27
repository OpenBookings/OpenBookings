import type { LegalSlug } from "@openbookings/site-config/legal";
import { loadKnowledge } from "../knowledge/sources";

/** Short stand-ins for the legal texts, which live on the legal site. Not our wording: tests only need their shape and topics. */
const TEXTS: Record<LegalSlug, string> = {
  terms: `# Terms

A stand-in for the guest terms.

## 1. About these Terms

They hold between a guest and the platform. See the [privacy policy](/privacy).

## 8. Cancellations, changes and refunds

### 8.1 When the property cancels

If the property cancels your booking, you get a full refund.
`,
  privacy: `# Privacy Policy

A stand-in for the guest privacy policy.

## 4. How long we keep things

| Data | Period |
| --- | --- |
| Bookings | We keep this data for as long as the law asks. |
`,
  "host-agreement": `# Host Agreement

A stand-in for the agreement.

## 2. Listing

### 2.3 Listing Requirements

The host keeps its listing description accurate.

## 3. Bookings and No-Shows

What the hotel does when a guest does not arrive.

## 4. Payments and Commission

What we charge and when we pay out.

## 5. Refunds and Disputes

Who pays when a bank takes money back.

## 6. Content

The host answers for the photos and words in its listing.

## 8. Term and Termination

### 8.3 Suspension

We may suspend or delist a property that breaks the rules.

## 9. Liability

The host is liable for a wrong listing description.

## 10. Governing Law

Which law applies: Dutch law applies to this Host Agreement.

## Annex A: Data

What each side does with guest data.

## Annex B: Cancellation tiers

The free cancellation window of each policy.

## Annex C: Service Levels

The uptime we aim for. This service level is not a guarantee.
`,
  "host-privacy": `# Privacy notice for hosts

A stand-in for the notice.

## 2. What we collect

### 2.1 Your account

Your name and your sessions.
`,
};

export const LEGAL_ENV = { NEXT_PUBLIC_LEGAL_SITE_URL: "https://legal.example" };

/** Answers like the legal site does, with version 2.0 of every text in `texts`. */
export function legalSite(texts: Partial<Record<LegalSlug, string>> = TEXTS): typeof fetch {
  return (async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/current.json") {
      const current = (slug: string) => {
        const url = `https://legal.example/${slug}/v/2.0`;
        return { version: "2.0", effectiveFrom: "2027-01-01", url, copyUrl: `${url}/copy`, textUrl: `${url}/text`, inShort: [], numbers: {} };
      };
      return Response.json(Object.fromEntries(Object.keys(texts).map((slug) => [slug, { current: current(slug), upcoming: [] }])));
    }
    const text = texts[path.split("/")[1] as LegalSlug];
    return text ? new Response(text) : new Response("Not found", { status: 404 });
  }) as unknown as typeof fetch;
}

export { TEXTS as LEGAL_TEXTS };

/** The real help docs with the stand-in legal texts. */
export const loadTestKnowledge = () => loadKnowledge("https://docs.example", { env: LEGAL_ENV, fetch: legalSite() });
