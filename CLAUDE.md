# OpenBookings

## Less is more: keep text to a minimum

In anything people see (screens, emails, dialogs, toasts, empty states), use the least text
that works. Before adding a line, try leaving it out.

- No subtitles, helper text or descriptions that repeat a title, label or button, or explain
  what the screen already shows.
- One short sentence beats two; a clear label beats a sentence.
- Keep only what is strictly necessary (what someone needs to decide or act, prices and terms
  we must state, errors) or there for accessibility (labels, alt text, screen-reader text).

Reviewers: flag text that could go.

## What we say must match what the code does

Hosts and guests rely on what the docs, the legal texts and the site tell them.
When a change alters a rule about money, cancellation, guests or personal data,
the words that describe that rule change in the same pull request.

A change touches such a rule when it changes, for example:

- the commission rate, what it is charged on, or when it comes back on a refund;
- cancellation tiers, their free-cancellation windows, no-show or early-departure refunds;
- the Non-refundable rules, such as the price gap to a refundable rate;
- tourist tax, VAT, cots and extra beds, or the guest age bands;
- reviews (when they open and close), invoices, payouts;
- what personal data is kept, for how long, and which vendors receive it.

Then check, and update where they no longer hold:

- the help docs: `apps/docs/content/docs`;
- the legal texts: guest Terms, guest Privacy Policy, Host Agreement and the privacy notice
  for hosts. See "Changing a legal text";
- the copy on the sites: the home pages, FAQs, calculators, checkout and email text;
- the pull request's `## Release note`, which becomes the changelog;
- the test data and its description: `testing/seed`, `apps/docs/content/docs/self-hosted/reference/test-data.mdx`.

Every pull request description has a `## Release note`: what hosts read in the changelog on the
docs site once it is released. One `### ` title and a short text per change, in the hosts' words,
or `None` when hosts won't notice. Link to the help page rather than repeating a rule's number.
The `Release note` check refuses a pull request without one; see `apps/docs/lib/release-notes.ts`.

Put each number such a rule depends on in one named constant (in `@openbookings/pricing`,
`@openbookings/stripe/commission-rate` and so on) and have code and UI copy import it
instead of typing the number again. Legal texts and docs state the number literally, so
tests check them against the constant:

- `apps/docs/lib/claims.test.ts`: the help docs;
- `apps/web/lib/legal/terms.test.ts` and `documents.test.ts`: the Terms and Privacy Policy;
- `apps/business/lib/legal/host-agreement.test.ts`: the Host Agreement;
- `packages/legal/scripts/check-facts.ts`: the published versions, in force and announced. CI runs it.

When you add a rule or a statement of one, add it to these tests. When one of them fails
after a code change, update the text (with a new legal version where needed), not the test.
A number a legal text states is also a fact in `packages/legal/src/facts.ts`, with its
constant in `packages/legal/scripts/app-facts.ts`.

Reviewers: flag a pull request that changes such a rule without the matching text change.

### Changing a legal text

A published version never changes, not even a typo: a correction is a new version.
Where the next one is written depends on `LEGAL_SOURCE` in production, per document:

- in the database: in the admin console, under Legal. Not in a pull request. Say in the
  description which sentences have to change, and don't merge code that already acts on them.
  An announcement takes at least 30 days, unless the change is editorial or urgent;
- in the repository (`apps/web/content/legal`, `apps/business/content/legal`): add a new dated
  version and register it. Not for a document that is read from the database: it has one source.

When a version that is announced says something else than the one in force, code reads that
rule from the version (`inForce(...).facts` in `@openbookings/legal`), never from a constant.
Release that first, with the fact in `READ_FROM_VERSION` (`packages/legal/scripts/app-facts.ts`);
otherwise every pull request fails from the announcement on.

### Changing a rule that bookings already have

A booking keeps the rules it was made under. First decide: new bookings only, or all?
Anything promised to a guest or host is for new bookings only, unless it is better for them.
How a screen or button works can change for all.

For new bookings only, in two releases:

1. Add a row to `packages/pricing/src/policy-rules.ts`, with its words and fixed amounts.
   Release every app. Nothing changes yet.
2. With the Host Agreement in the database: announce it and the Terms as one release, with the
   fact `cancellationPolicy` set to the new row. On its date new bookings get the row, without a
   deploy. That same day, point `POLICY_VERSION` at it and set `replacedOn` on the old row, with the
   help docs: until then the docs, and Roy, still describe the old rules.
   In the repository: on the start date (after the notice the Terms and Host Agreement promise), do
   those two and publish the new legal versions. Deploy the support bot before web, so Roy has the
   new texts before a booking names them.
   A help section that restates Annex B goes on `HELP_ON_ANNEX_B` in
   `apps/support-bot/src/knowledge/sources.ts`, so Roy leaves it out for older bookings.

Never edit an existing row or its fixed amounts, and never compare version names in code:
read the row. For what a booking made now gets, ask `policyInForce` (`@openbookings/legal`), not
`POLICY_VERSION`. A rule the table has no field for gets a new field, filled in for every row.
