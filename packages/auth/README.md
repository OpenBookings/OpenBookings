# @openbookings/auth

Better Auth setup shared by `apps/web` (guest portal) and `apps/business`
(host portal). One email = one account; an account is either guest
(`account_type = 'private'`) or host (`account_type = 'business'`), never
both, enforced in one `user` table in the single Neon Postgres.

## The host/guest boundary

Three layers, all of which must hold:

1. **Sign-in time** — `session.create.before` rejects a user whose
   `account_type` doesn't match the app, and stamps the session row with
   `portal` (`'guest'` / `'host'`).
2. **Every read** — `sessionForApp()` re-checks `account_type` and `portal`
   on each session resolution. Both apps' `getServerSession()` and their
   middleware go through it; never call `auth.api.getSession` directly in
   app code.
3. **Cookies** — each instance has its own cookie namespace (`ob-guest` /
   `ob-host`) from the required `AUTH_COOKIE_PREFIX` env var.
   `crossSubDomainCookies` is disabled and no `Domain` attribute is ever
   set. In production (https base URL) the four core cookies are named with
   the browser-enforced `__Host-` prefix.

## Environment (validated in `src/env.ts`, throws at boot)

| Var | Value |
|---|---|
| `BETTER_AUTH_SECRET` | ≥ 32 chars |
| `AUTH_COOKIE_PREFIX` | `ob-guest` (web) / `ob-host` (business) |
| `AUTH_BASE_URL` | app origin; `BETTER_AUTH_URL` accepted as legacy alias |

Validation is skipped during `next build` (`NEXT_PHASE`), because Docker
builds only receive `NEXT_PUBLIC_*` args; it runs when the server boots.

## Local development

Cookies ignore ports, so two apps on `localhost` share one cookie jar and
the boundary is untestable. Dev therefore runs on:

- guest: `http://app.localhost:3002`
- host: `http://business.localhost:3001`

Chrome and Firefox resolve `*.localhost` to 127.0.0.1 without config. For
Safari add to `/etc/hosts`:

```
127.0.0.1 app.localhost
127.0.0.1 business.localhost
```

Signing in on one dev app must leave the other unauthenticated — if it
doesn't, the boundary is broken.

**OAuth redirect URIs**: the guest Google and Apple apps need the new dev
callback origins registered, e.g.
`http://app.localhost:3002/api/auth/callback/google` (same pattern per
provider). Until then, magic-link sign-in works unchanged in dev. Hosts have
no OAuth sign-in.

## Host sign-in methods

Passkeys (only from the login page's "Sign in with a passkey" button: no
automatic prompt, no autofill suggestions) and magic link. Google sign-in for hosts was
removed (migration `0076` deleted the stored host Google `account` rows and
the Google profile picture; hosts sign in with a magic link to the same
address, which reaches the same account). There is no
Microsoft sign-in: it was removed, because a multi-tenant Entra app cannot
vouch for an email address, and verifying it needed optional ID-token claims
that tenants control. The `account.tenant_id` column from
migration `0010_microsoft_tenant.sql` is now unused and can be dropped.

## Account linking

Implicit (sign-in-time) OAuth account linking is **disabled** on both
instances (`disableImplicitLinking: true`). With hard email exclusivity, an
OAuth sign-in on the wrong portal must fail outright instead of Better Auth
attaching the OAuth account row to the other portal's user before the
session hook rejects it (orphan `account` row on a user who never consented
to it). Explicit linking via `linkSocial()` while signed in still works.
Consequence to know about: a user who signed up with magic link cannot
implicitly attach Google by just signing in with it — they get the
collision/not-linked error and must link from account settings once that UI
exists.

Signup with an email that already exists (either portal) is rejected in
`user.create.before` with a clear message ("already registered as a
guest/host account") instead of a raw Postgres unique-violation error.

## Passkeys, step-up, and recovery (host portal)

**Factors**: passkey (`@better-auth/passkey`) and our own backup codes
(`backup-codes.ts`). Only a passkey counts for the team requirement and the
"at least one owner or general manager with a passkey" rule. An authenticator
app (TOTP, the twoFactor plugin) set up earlier still confirms risky actions,
but setup is no longer offered and it never counts for those rules.

**Backup codes.** 10 per set, single-use, 16 characters
(`xxxx-xxxx-xxxx-xxxx`, about 79 bits), shown once and stored only as plain
SHA-256 hashes. There is no secret key, so rotating `BETTER_AUTH_SECRET` never
invalidates them, and at this length a leaked hash can't be brute-forced.
A code is consumed atomically (single-use under concurrency) and counts as a
factor check. A new set replaces the old one (needs a passkey check).

**Enrolment.** Onboarding has no passkey step (still Company, Hotel,
Agreement, Payments). A new account adds a passkey and saves the backup codes
right after its first sign-in with a login link, before onboarding, with no
"Not now". Someone who signs in with a pending invitation accepts it first;
then the hotel's setting decides whether they must add a passkey or may skip
with "Not now" (the skip is `"user".passkey_setup_skipped_at`). The team
question (`Require passkeys for everyone on your team?`, stored as
`org_profile.auth_policy = '{"requirePasskey": true|false}'`) is an optional
"Team passkeys" row on the Overview checklist for owners and general managers.
It links to the Security page: "Require for everyone" or "Keep it optional",
later a switch. Until they choose, passkeys are optional for the team. Copy must say
passkeys sync via iCloud Keychain / Google Password Manager: most users
assume they are device-bound.

**The gate** (`passkey-gate.ts`, `passkey-gate-hook.ts`). One SQL read gives
the facts and `passkeyGateDecision` turns them into `allow`, `confirm`,
`setup-required` or `setup-optional`:

- a user with a passkey whose session has no factor check yet gets `confirm`
  (a login link alone is not enough: confirm with the passkey or a backup
  code); the confirm page, `/security/confirm`, only offers that and sign-out;
- a user without one gets `setup-required` when any of their hotels requires
  passkeys, or when they are an owner or general manager of a hotel where no
  owner or general manager has a passkey; otherwise `setup-optional` (a
  member of a finished hotel who hasn't skipped) or `allow`;
- impersonation sessions and the demo organisation are never gated.

The proxy (`apps/business/proxy.ts`, Node.js runtime) enforces it on pages.
Only the setup and confirm screens' server actions may use the gate-aware
session (`getSessionForGate`); every ordinary dashboard action must use the
normal session, or it would work for a gated user. The confirm action's backup
code path is a server action, not a Better Auth endpoint, so it never passes
the before-hook.

**Invariant guard** (`last-passkey-holder.ts`): removing or demoting the last
owner or general manager who holds a passkey is refused, as is deleting one's
own last passkey, until another owner or general manager has one.

**Two clocks.** `lastVerifiedAt` (below) is stamped at every sign-in, and
hosts sign in by magic link or OAuth, so on its own "recently verified" can
mean "clicked an email link". `session.lastFactorVerifiedAt` is stamped only
when a passkey, authenticator code or backup code is verified. A host who has
a factor must have a fresh *factor* verification for gated actions; a host
with none falls back to sign-in recency, which keeps them able to enrol their
first one (`stepUpSatisfied` in `shared.ts`). Also gated now: inviting a
member, storing or deleting a passkey, enabling or disabling two-factor, and
regenerating backup codes (and asking for passkey registration options, so
the refusal comes before the device ceremony).

The hooks live in `step-up-hooks.ts` and are tested against the real Better
Auth dispatch (`step-up-hooks.test.ts`). Three things that are easy to get
wrong and that those tests pin:

- Better Auth runs after-hooks for **failed** requests too. The hook checks
  the returned value and stamps nothing on failure; otherwise a wrong code
  would unlock the gate.
- `/passkey/verify-authentication` always creates a **new** session for the
  passkey's owner. The hook stamps that new session, and retires the old one
  when it belonged to the same user. It never stamps the session the request
  arrived with, or anyone's passkey could vouch for a stolen cookie.
- `/two-factor/get-totp-uri` is blocked: with passwordless hosts it returns
  the authenticator secret to any session.

Wrong codes from a signed-in session are counted in `audit_log`
(`auth.factor-failed`); after five in 15 minutes further tries are refused. Payout bank details are not gated here: they are
changed in the host's own Stripe Dashboard, behind Stripe's login, and owners
are emailed when they change.

**Step-up**: `session.lastVerifiedAt` is stamped at sign-in and refreshed
by a successful passkey/TOTP/backup-code verification. Sensitive actions
require it fresher than 15 minutes — recency is the mechanism; merely
owning a passkey proves nothing about who holds this session cookie. The
gate reads the session row from the database, never the cookie cache.
Enforced today on the Better Auth endpoints: organization delete, member
removal, promotion to owner/admin, change email, delete user (403
`STEP_UP_REQUIRED`). The remaining gated actions from the handoff — change
Stripe payout destination, bulk guest-data export — are app endpoints that
must call `isStepUpFresh` when they are built. Everything else (bookings,
rates, ARI, messaging, property content, statements) runs on a normal
session.

**Recovery ladder** (what hosts are told, and the staff runbook):
1. A synced passkey (iCloud Keychain, Google Password Manager) on the new
   device: nothing to do.
2. A backup code: confirms the login link and satisfies step-up, so they can
   add a new passkey and make a new set of codes.
3. Another owner or general manager resets the member's passkeys and backup
   codes from the Team page. The member then signs in with a login link and
   adds a new passkey.
4. Support. Manual verification by staff: KvK number, Stripe account holder name,
   last payout amount and date, recent booking reference. Identity
   documents alone are NOT sufficient — they prove who someone is, not
   that they control this account. Log everything to audit_log.

**Hard rule** (enforced via `payoutChangeBlockedUntil`): staff credential
resets write `audit_log` action `recovery.credential-reset`; the
payout-destination endpoint must refuse changes for
`RECOVERY_PAYOUT_COOLDOWN_HOURS` (72h) after the latest such row.

## Session hygiene (host portal)

- Host sessions: 24h idle expiry, hourly refresh (guest keeps Better
  Auth's 7-day default).
- Every sign-in writes `audit_log` action `auth.sign-in`; a user-agent
  never seen for that user emails all org owners
  (`sendSecurityAlert` in apps/business). This log is also the feed for
  Tirreno once that integration lands.
- Device list + revoke: Better Auth's `listSessions` / `revokeSession`
  endpoints are mounted; the Account → Security UI still needs building.

## Production rollout order (PR "auth boundary")

1. Apply `packages/db/drizzle/0009_auth_boundary.sql` by hand (adds
   `session.portal` + backfill). Must land **before** the deploy — sessions
   write `portal` on creation from then on.
2. Set `AUTH_COOKIE_PREFIX` (and optionally `AUTH_BASE_URL`) on both Cloud
   Run services. Missing vars fail the boot loudly by design.
3. Deploy. The cookie rename (`better-auth.*` → `__Host-ob-*.*`) signs
   everyone out once; existing sessions stay valid server-side but the old
   cookie is never read again.
