# Changelog

All notable changes to OpenBookings are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until `1.0.0`, any minor release may
contain breaking changes, which are listed under **Changed** or **Removed**.

## [Unreleased]

### Added

- Open-source project files: contributing guide, code of conduct, security policy, governance,
  trademark policy, Contributor License Agreement and Developer Certificate of Origin.
- Issue forms, a pull-request template, and CLA and DCO checks on pull requests.
- Dependabot for dependency and security updates.
- `.env.example` files for the repository root and for each app.
- `testing/`: a local Postgres with PostGIS, a schema snapshot, and seed data with fixed IDs for
  trying the apps.
- `EMAIL_TRANSPORT=console`, which prints outgoing emails (sign-in links included) to the terminal
  instead of sending them, so the apps run locally without an email provider.
- An email address whose domain can't receive email is refused before anything is sent to it: on
  both sign-in forms, a guest's email change, team invitations, Host Agreement signers, and a
  hotel's contact and billing email. The sign-in forms also ask "Did you mean jan@gmail.com?" for
  common typos. The apps ask their server's own DNS; no answer lets the address through.
- Addresses our email provider no longer delivers to (after a bounce or a spam complaint) are known to
  the apps through `/api/lettermint/webhook`, stored as hashes in `email_suppressions`. Both sign-in
  forms say so instead of "check your inbox", and the team page marks an invitation "Not delivered".
- Support tickets show the team which booking or listing a host linked: in the hand-off note and in two new
  Chatwoot attributes, `about` and `about_url` (with `ADMIN_APP_URL` set in the host dashboard and the support bot).
- `self-host/`: a Docker Compose project that runs every app, with an optional Cloudflare Tunnel and the
  scheduled jobs. Images are built for ARM.
- Self-hosting documentation, organised as tutorials, how-to guides, reference and explanation.
- Docs site: a changelog for hosts at `/changelog`, with the newest entries on the home page. Each
  pull request has a `## Release note` (a title and text for hosts, or `None`), checked by the
  `Release note` workflow and the docs claims sweeps. When a release is approved, the release job
  publishes the notes of every pull request since the last release as a GitHub Release named after
  the release version, and the docs site shows them within 15 minutes.
- Business console: one login can work across several hotels, also in different organisations.
  Pick the hotel from the sidebar; every page and save stays on that hotel, menu items your role
  can't open are greyed out, and a tab left on another hotel tells you. Needs migration `0055`.
- Channel manager: a hotel can connect SiteMinder from **About → CM**. SiteMinder then sets its
  prices, rooms to sell and restrictions, and receives its bookings and cancellations. The new app
  `apps/siteminder` talks to SiteMinder and reaches the rest of OpenBookings only through the Apps
  API (`/api/apps/v1` on the business app). Needs migration `0079`, its own database, and the
  `app-delivery-watchdog` background job.
  The app removes guests' names from its copy of a booking 30 days after check-out; Privacy
  Policy 2026-12-20 says what SiteMinder gets and how long that copy keeps a name.
- Price protection: a room can have a lowest price, which no mix of pricing rules and discounts goes
  under. A base or date price that changes by more than 25% is shown with its old and new price
  before it is saved, and a price history shows who changed which price, with undo per save. Price
  changes are deleted after 2 years by the `host-retention` job (Privacy notice for hosts
  2026-12-20). Needs migration `0080`.
- Support assistant: a slow model gets more time and a silent one less, as its answer is now streamed to
  the bot; half an answer is never sent. The support panel shows what Roy is doing, such as "Checking the
  payment…". When he can't answer, his calculated amounts go to the team and no longer to the host.
- Support assistant: every answer Roy writes to a host is checked before it is sent. Code puts in the
  calculated lines, buttons and links and stops any other amount, date or link; a second model checks
  that the answer fits the question. A rejected answer is rewritten at most twice, then a person takes
  over. New optional settings `AI_HOST_MODELS` and `AI_HOST_CHECK_MODELS` (until 2026.53.14 `ROY_MODELS`
  and `ROY_CHECK_MODELS`, which are no longer read), both `AI_MODELS` when unset. Needs migration 0084.
- Support assistant: each host message is first read into a fixed form, and code looks up the bookings,
  calculations and help texts before Roy writes. Two messages in a row get one answer. Needs migration
  0083.
- Support assistant: Roy works out refunds with code. For an early departure, a no-show, a cancellation or
  a refund of an amount he gives the room price, the tourist tax and the commission that comes back, from
  the booking's own rules and what was already refunded.
- Support assistant: answers how-to and policy questions from the help docs, Terms, Privacy
  Policy and Host Agreement, with a link to the exact version it read, and declines questions
  outside OpenBookings in one sentence.
- Support assistant: message limits per contact and per conversation, a daily token budget
  (`SUPPORT_BOT_DAILY_TOKEN_BUDGET`), a token limit per conversation, a guest kill switch
  (`GUEST_ASSISTANT_ENABLED`) and a usage record per message without its text, including the
  model and cached prompt tokens. Needs migrations `0063` and `0064`.
- Support bot: `POST /cron/support-retention` deletes the assistant's conversation copy after 24
  hours and its usage records after 90 days. Needs `CRON_SECRET` on the bot.
- Support assistant: payout questions get a fixed message ("Payouts are handled in Stripe…")
  with **Speak to a person** and **Close ticket** in the business panel, instead of an answer or
  a hand-off. Needs migration `0066`.
- Support bot: choose its language models with `AI_MODELS`, an ordered list such as
  `mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct` (`packages/ai`, on the Vercel AI
  SDK without its gateway). Providers: Mistral, Scaleway Generative APIs, and any
  OpenAI-compatible server (Ollama, vLLM). A conversation stays on one model and moves to the next
  only when that model is down or refuses the key. The usage record says which model answered
  (`model_ref`, migration `0067`). `scripts/check-models.ts` checks a model before it's added.
- Host passkeys: a new host adds a passkey and saves ten single-use backup codes right after their
  first sign-in, before onboarding. Hosts with a passkey who sign in with an email link confirm with
  the passkey or a backup code. Every hotel keeps at least one owner or general manager with a
  passkey; owners and general managers can require passkeys for the whole team (optional "Team
  passkeys" checklist row, Security page) and reset a member's passkeys from the Team page.
- Tourist tax rules: **My town also taxes nights paid for but not stayed** (off by default). When
  on, the tourist tax of nights a guest paid for but didn't stay is kept after a no-show, and
  after an early departure for nights the hotel doesn't refund. Needs migration `0078`
  (`tourist_tax_rules.taxes_unstayed_nights`, `refund_reason` value `no_show`).
- Cloudflare Turnstile on both sign-in forms, against bots that have sign-in emails sent to made-up
  addresses. It only logs its result for now (`[login-turnstile]`) and refuses nobody. To check
  hosts too, set `TURNSTILE_SECRET` and `TURNSTILE_HOSTNAMES` on the business app and add its
  hostname to the widget.

### Changed

- Before check-in time, "Refund booking" cancels the booking with a full refund. To refund for another reason and
  keep the booking, hotels contact support, who can still do it in the admin console.
- The admin console starts invoice runs on the `invoice-job` container instead of a Scaleway Serverless Job,
  and shows what the latest run printed. Set `INVOICE_JOB_SECRET` in `self-host/.env` and fill in
  `env/invoice-job.env`; `SCW_JOBS_REGION`, `SCW_INVOICE_JOB_DEFINITION_ID` and `SCW_JOBS_SECRET_KEY` are gone.
- Emails have a new layout, built with React Email in `packages/mailing`: a headline, the key facts
  and one button first, the details underneath. Headlines are pictures from the CDN.
  `EMAIL_PICTURES_URL` optionally names a folder with a picture per email; without it, emails have
  none.
- Leaving early (Annex B B.5.2): the hotel decides how much of the unused nights' room price to
  refund, from nothing to all of it, in **Guest left early**; the next 7 nights are no longer kept
  automatically. Guests read it on the property page, at checkout (the leave-early step is back)
  and in the booking confirmation email.
- No-shows refund the tourist tax (Annex B B.5.1, B.5.3), as a `no_show` refund with its own
  email, unless the town option above is on. The room price is still kept.
- Bookings keep the rules they were made under: `POLICY_VERSION` is now
  `annex-b-2026-12-18-rev4`, and on bookings made under rev. 3 or earlier the hotel still keeps 7
  unused nights on leaving early and everything on a no-show, tourist tax included.
- Refunds OpenBookings makes on its own grounds (Host Agreement 5.1): the host first gets 30 minutes,
  2 hours or 24 hours to fix the problem, depending on how close arrival is, and can ask for a
  review within 14 days. Guests report a problem within 72 hours of finding it (Annex B B.5.5).
- Travel bans and emergencies (Annex B B.5.6): OpenBookings may declare an event for an area and
  dates, so guests inside it need no evidence, and an event that starts mid-stay refunds the nights
  not yet stayed. Requests for an exception, such as illness (B.5.6A): the hotel answers within 72
  hours or by check-in, and no answer is a no. People apply these rules; no screen or job is new.
- Host Agreement 1.10 (hosts accept it again) and Terms of Service of 18 December 2026 state all of
  these rules; the help docs follow, and the support assistant reads the new texts.
- CI builds each image once. The merge queue builds and pushes the affected apps for the exact
  commit main moves to, and the push to main reuses those images instead of building them again
  (it still builds any the queue did not). Which apps a change affects comes from Turborepo's
  package graph, so a change to one package or one app's dependencies no longer rebuilds every
  app. The registry prune keeps the newest three releases on main, deleting queue images whose
  commit never landed after a day.
- Support bot: `MISTRAL_MODEL` is replaced by `AI_MODELS`. An install with only `MISTRAL_MODEL`
  keeps working on that model.

- Support assistant: a guest handed to the team now gets a short fixed message saying a person
  will reply, instead of silence. The bot stays out of conversations a person has taken over, and
  hands off instead of posting when the model fails, runs out of length, or states an amount none
  of its lookups returned.
- Privacy Policy 2026-12-06: says what the support assistant keeps and for how long.
- Support assistant: Roy answers from the rules a booking was made under, only points to buttons the
  booking still has, finds bookings by guest name and date of the stay, and reads the ticket back from
  Chatwoot, so he knows what a colleague told the host. A large refund no longer hands a host ticket to
  the team; a dispute still does. With host support on, the bot now needs
  `CHATWOOT_BUSINESS_INBOX_IDENTIFIER` (the value the host dashboard has) and won't start without it.
  Needs migration `0082`. Privacy notice for hosts 2026-12-28.
- Support assistant: hands off less. Roy walks hosts through changes they can make themselves,
  searches the docs again with other words before giving up, and posts the part of a question he
  can answer before handing the rest to a person. Each turn records why it went to a person and
  how the help search did (migration `0066`); Privacy Policy 2026-12-10 says so.
- Business support chat: the AI assistant is shown the same way everywhere (one name and icon on
  the intake, its messages, the status, the composer and the ticket list), and links in its replies
  only open when they point to the OpenBookings docs or site.
- Guest checkout on phones: three steps on one page (your stay, your details, payment), with the
  step in the URL so the back button walks back through them. The hold timer, the hotel and
  OpenBookings marks and the policies stay on screen at every step, Pay sits in the bottom bar, and
  a one-line recap of rooms, dates and guests shows right above it. Details, payment and the
  Stripe form use the hotel page's dark glass; Libre Franklin is self-hosted for Stripe's form.
  The search bar, date pickers, hotel hero and rooms carousel fit a phone too.

- **License:** OpenBookings is now licensed under the GNU Affero General Public License v3.0
  (`AGPL-3.0-only`), replacing the Mozilla Public License 2.0. Running a modified version as a
  service now means offering its source code to that service's users.

### Fixed

- Sign-in links: "Yes, sign me in" came back to the same page in Safari, on the business app and the
  guest site.
- Checkout: long room facts wrapped off the screen on narrow phones, and the country select zoomed
  the page in on iOS.
- Docs site: the animated hero stayed blank in development ("shader compile failed: null"),
  because its WebGL context was released while the canvas was still in use.
- Reservations: the amount fields in **Refund booking** and **Guest left early** took no typing. The
  panel and the dialog each used their own copy of Radix's focus trap; they now share one.
- **Refund booking** keeps room price and tourist tax apart, in the business app and the admin console:
  an amount of room price, and all tourist tax that is left or none (Host Agreement 1.12). It used to count everything as room price, so refunding tourist tax gave commission back
  that was never charged, and a later cancellation or early departure refunded the same tax again.
- **Guest left early** stays available after check-out, until it is recorded once. It was gone as soon
  as the stay ended, which left only a goodwill refund. A one-night stay no longer offers it.

### Removed

- Google sign-in for hosts (the business app). Stored Google links and profile pictures of hosts are
  deleted by migration 0076; hosts sign in with a passkey or an email link to the same address.
- The Docker layer cache in the image registry (a `buildcache` tag per image). Saving it took
  longer than the dependency install it skipped, and it was never pruned.
- The unused `limited` cancellation tier from the database enums (migration 0077). The code no
  longer reads or writes `properties.tax_rate` or `rate_plans.booking_fee_rate`; a later migration
  drops both columns.
- Renovate configuration (replaced by Dependabot).
- The internal design notes under `docs/` (still available in the git history).

## 0.1.0 (not tagged)

The state of OpenBookings before the open-source release:

- **Guest site:** search with a map, property pages, a multi-room checkout with Stripe, a guest
  account with saved rooms, and booking management with cancellation.
- **Host dashboard:** onboarding, property and room editors, photos, a rates-and-availability
  grid with restrictions, reservations, guest messaging, reviews and replies, team members and
  per-property access, analytics, and payouts through Stripe Connect.
- **Cancellation policy:** Flex (24 hours) and Standard (7 days) per property, non-refundable per
  rate plan, with the policy recorded on each reservation at booking time.
- **Billing:** a 4.5% commission, tax-inclusive rates with tourist tax, monthly commission
  invoices, and quarterly VAT, ICP and DAC7 reports.
- **Support:** the Chatwoot support assistant for guests and hosts.
- **Testing mode:** generated demo hotels that cover the booking flow's edge cases.

