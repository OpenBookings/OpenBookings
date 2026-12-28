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
- the legal texts (Terms, Privacy Policy, Host Agreement, Privacy notice for hosts): they are not in
  this repository but on the legal site (`apps/legal`). Changed a rule that one of them states?
  Publish the new text there first;
- the copy on the sites: the home pages, FAQs, calculators, checkout and email text;
- the pull request's `## Release note`, which becomes the changelog;
- the test data and its description: `testing/seed`, `apps/docs/content/docs/self-hosted/reference/test-data.mdx`.

Every pull request description has a `## Release note`: what hosts read in the changelog on the
docs site once it is released. One `### ` title and a short text per change, in the hosts' words,
or `None` when hosts won't notice. Link to the help page rather than repeating a rule's number.
The `Release note` check refuses a pull request without one; see `apps/docs/lib/release-notes.ts`.

Put each number such a rule depends on in one named constant (in `@openbookings/pricing`,
`@openbookings/stripe/commission-rate` and so on) and have code and UI copy import it
instead of typing the number again. Legal texts and docs state the number literally:

- `apps/docs/lib/claims.test.ts` checks the help docs against the constants. When you add a rule
  or a statement of one, add it there. When it fails after a code change, update the text, not
  the test.
- The `Legal texts` check compares the published legal texts with the constants
  (`apps/legal/lib/numbers.ts` and `app-numbers.ts`). It only warns.

Reviewers: flag a pull request that changes such a rule without the matching text change.
