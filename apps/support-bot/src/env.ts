/**
 * Env access for the support bot. Everything is read lazily so unit tests and
 * `bun run dev` don't need the full production set; each getter throws with
 * the variable's name the moment it's actually needed.
 *
 * DATABASE_URL and STRIPE_SECRET_KEY are consumed inside @openbookings/db and
 * @openbookings/stripe respectively — not read here.
 */

import { loadModels, requiredModelEnv, type ModelEntry } from "@openbookings/ai";
import { parseInboxIds } from "./chatwoot/identity";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * Every variable the service needs to serve a request, including the ones read
 * inside the workspace packages. Lazy getters alone would let a revision start
 * healthy and then 500 on every webhook — Chatwoot would retry a request that
 * can never succeed — so the entrypoint asserts the whole set up front and the
 * revision fails to go live instead.
 *
 * The set depends on the configuration: inline dispatch (local dev) needs no
 * queue credentials, and host support adds its own.
 */
const ALWAYS_REQUIRED = [
  "CHATWOOT_BASE_URL",
  "CHATWOOT_ACCOUNT_ID",
  "CHATWOOT_BOT_ACCESS_TOKEN",
  "CHATWOOT_BOT_WEBHOOK_SECRET",
  "SERVICE_BASE_URL",
  "DATABASE_URL", // read by @openbookings/db
  "STRIPE_SECRET_KEY", // read by @openbookings/stripe
] as const;

const QUEUE_REQUIRED = ["QSTASH_TOKEN", "QSTASH_CURRENT_SIGNING_KEY", "QSTASH_NEXT_SIGNING_KEY"] as const;

/** Needed only while host support is switched on (SUPPORT_CHAT_ENABLED). */
const SUPPORT_REQUIRED = [
  "CHATWOOT_BUSINESS_INBOX_ID",
  "CHATWOOT_BUSINESS_INBOX_IDENTIFIER", // read by @openbookings/support, for the ticket's messages
  "CHATWOOT_ACCOUNT_WEBHOOK_SECRET",
  "BUSINESS_APP_URL",
  "LETTERMINT_PROJECT_TOKEN", // read by @openbookings/mailing
] as const;

function tasksAuthDisabledFlag(): boolean {
  return process.env.TASKS_AUTH_DISABLED?.trim() === "true";
}

/**
 * Whether `value` is an http(s) URL on the loopback interface or a
 * *.localhost name (RFC 6761: never resolves off the machine).
 */
export function isLocalBaseUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const { hostname } = new URL(value);
    return (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function flag(name: string): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  return value === "true" || value === "1";
}

/** Roy's own model lists. Each falls back to AI_MODELS, which the guest assistant uses. */
const HOST_MODEL_LISTS = ["AI_HOST_MODELS", "AI_HOST_CHECK_MODELS"];

/**
 * The language models' variables: AI_MODELS (or MISTRAL_MODEL, which it
 * replaces) and each listed provider's key. See packages/ai.
 */
function modelVariables(): string[] {
  if (!process.env.AI_MODELS?.trim() && !process.env.MISTRAL_MODEL?.trim()) return ["AI_MODELS"];
  return requiredModelEnv(process.env, flag("SUPPORT_CHAT_ENABLED") ? HOST_MODEL_LISTS : []);
}

/** The variables this configuration needs. Exported for the startup check's tests. */
export function requiredAtStartup(): string[] {
  const names: string[] = [...modelVariables(), ...ALWAYS_REQUIRED];
  // Inline dispatch never touches a queue.
  if (!flag("TASKS_INLINE")) names.push(...QUEUE_REQUIRED);
  if (flag("SUPPORT_CHAT_ENABLED")) names.push(...SUPPORT_REQUIRED);
  return names;
}

/** Throw listing *every* missing variable, not just the first one. */
export function assertRequiredEnv(): void {
  const missing = requiredAtStartup().filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(
      `support-bot is missing required environment variables:\n  ${missing.join("\n  ")}`,
    );
  }

  // Parse the values whose format matters now, not on the first webhook.
  void env.models;
  if (flag("SUPPORT_CHAT_ENABLED")) void [env.businessInboxId, env.hostModels, env.hostCheckModels];
  void env.verifiedGuestInboxIds;
  void env.dailyTokenBudget;

  // The local-dev escape hatches disable webhook-to-task authentication
  // entirely. Refuse to boot rather than let a stray value in a production
  // revision leave /tasks/* open to anyone who can reach the service.
  if (tasksAuthDisabledFlag() && !isLocalBaseUrl(process.env.SERVICE_BASE_URL)) {
    throw new Error(
      "TASKS_AUTH_DISABLED is set but SERVICE_BASE_URL is not a localhost address — refusing to start with task authentication off.",
    );
  }
  if (process.env.NODE_ENV === "production") {
    const unsafe = (["TASKS_AUTH_DISABLED", "TASKS_INLINE"] as const).filter(
      (name) => process.env[name]?.trim() === "true",
    );
    if (unsafe.length > 0) {
      throw new Error(
        `${unsafe.join(" and ")} must not be set in production — these disable task authentication.`,
      );
    }
  }
}

export const env = {
  /**
   * The models for every assistant call, guest and host, in failover order:
   * AI_MODELS, e.g. "mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct".
   * Building them only sets up clients; nothing is called.
   */
  get models(): ModelEntry[] {
    return loadModels();
  },
  /** The models Roy reads and answers host tickets with: AI_HOST_MODELS, or AI_MODELS. */
  get hostModels(): ModelEntry[] {
    return loadModels(process.env, "AI_HOST_MODELS");
  },
  /** The models that check Roy's replies before they go out: AI_HOST_CHECK_MODELS, or AI_MODELS. */
  get hostCheckModels(): ModelEntry[] {
    return loadModels(process.env, "AI_HOST_CHECK_MODELS");
  },
  /** The admin console, for the link in a hand-off note. Optional: no link without it. */
  get adminAppUrl(): string | null {
    return process.env.ADMIN_APP_URL?.trim().replace(/\/$/, "") || null;
  },
  get chatwootBaseUrl() {
    return required("CHATWOOT_BASE_URL").replace(/\/$/, "");
  },
  /** Settings → Bots → your bot → Access token. */
  get chatwootApiToken() {
    return required("CHATWOOT_BOT_ACCESS_TOKEN");
  },
  get chatwootAccountId() {
    return required("CHATWOOT_ACCOUNT_ID");
  },
  /**
   * Settings → Bots → your bot → Webhook secret. Chatwoot signs the bot's
   * outgoing webhook (/webhooks/chatwoot) with it.
   */
  get chatwootWebhookSecret() {
    return required("CHATWOOT_BOT_WEBHOOK_SECRET");
  },
  /**
   * Public base URL of this service. QStash posts back to it, and the
   * delivery signature binds this URL, so it must match exactly.
   */
  get serviceBaseUrl() {
    return required("SERVICE_BASE_URL").replace(/\/$/, "");
  },
  /**
   * Local-dev escape hatch: dispatch straight to the task handler instead of
   * enqueueing, so the pipeline is testable without a QStash account.
   * Requires TASKS_AUTH_DISABLED too, or the self-call is rejected with 403.
   * Never set in production.
   */
  get tasksInline() {
    return process.env.TASKS_INLINE?.trim() === "true";
  },
  /**
   * Local-dev escape hatch: skip signature verification on /tasks/*.
   *
   * Honoured only when this service's own base URL is a loopback address (see
   * isLocalBaseUrl) and NODE_ENV is not production. The flag alone is not
   * enough: a deployed revision has a public SERVICE_BASE_URL, so a stray
   * TASKS_AUTH_DISABLED=true there stays inert instead of leaving /tasks/*
   * open, whatever NODE_ENV the platform happens to set. assertRequiredEnv
   * goes further and refuses to boot with the flag set anywhere it would not
   * be honoured.
   */
  get tasksAuthDisabled() {
    // Trimmed: a stray trailing space in a .env file would otherwise make
    // this silently false, and the failure mode (auth unexpectedly ON in
    // local dev) looks like a broken queue rather than a typo.
    return (
      tasksAuthDisabledFlag() &&
      process.env.NODE_ENV !== "production" &&
      isLocalBaseUrl(process.env.SERVICE_BASE_URL)
    );
  },
  get qstashToken() {
    return required("QSTASH_TOKEN");
  },
  /** QStash's publish endpoint; the EU region uses its own URL. */
  get qstashUrl() {
    return (process.env.QSTASH_URL?.trim() || "https://qstash.upstash.io").replace(/\/$/, "");
  },
  get qstashCurrentSigningKey() {
    return required("QSTASH_CURRENT_SIGNING_KEY");
  },
  get qstashNextSigningKey() {
    return required("QSTASH_NEXT_SIGNING_KEY");
  },
  /** Host support (the business app's tickets) is switched on. */
  get supportChatEnabled() {
    return flag("SUPPORT_CHAT_ENABLED");
  },
  /**
   * The assistant answers guests. On unless set to false: switching it off
   * hands every new guest message straight to the support team (with the
   * public hand-off line), so nothing is left waiting on a bot that won't
   * answer. The kill switch for a bad model day or a cost spike.
   */
  get guestAssistantEnabled() {
    const value = process.env.GUEST_ASSISTANT_ENABLED?.trim().toLowerCase();
    return !(value === "false" || value === "0");
  },
  /**
   * Tokens (prompt + completion, all conversations, guest and host) the bot
   * may use per UTC day. Once spent, new messages go straight to a person
   * until midnight UTC. See src/limits.ts.
   */
  get dailyTokenBudget() {
    return parseTokenBudget(process.env.SUPPORT_BOT_DAILY_TOKEN_BUDGET);
  },
  /**
   * Public URLs the support knowledge links to (src/knowledge). Defaults are
   * the production sites; a self-hosted install sets its own.
   */
  get knowledgeUrls() {
    const url = (value: string | undefined, fallback: string) => (value?.trim() || fallback).replace(/\/$/, "");
    return {
      docs: url(process.env.DOCS_URL, "https://docs.openbookings.co"),
      web: url(process.env.NEXT_PUBLIC_WEB_URL, "https://openbookings.co"),
      business: url(process.env.BUSINESS_APP_URL, "https://business.openbookings.co"),
    };
  },
  /** The assistant answers host tickets. Off: host messages are left to people. */
  get supportAssistantEnabled() {
    return flag("SUPPORT_ASSISTANT_ENABLED");
  },
  /**
   * Numeric id of the Business support API inbox. Messages from it are host
   * tickets; everything else is guest support. Null when unset, so a
   * misconfiguration can only ever route a host message to "ignored", never
   * to the guest tools.
   */
  get businessInboxId(): number | null {
    const raw = process.env.CHATWOOT_BUSINESS_INBOX_ID?.trim();
    if (!raw) return null;
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`CHATWOOT_BUSINESS_INBOX_ID must be a positive integer, got "${raw}"`);
    }
    return id;
  },
  /**
   * Chatwoot inbox ids (comma-separated) where "Enforce user identity
   * validation" (HMAC) is turned on, so a contact's email there was set by a
   * signed call from our server and not typed by the visitor. Only those
   * inboxes let the bot list a guest's bookings by email. Empty (the default)
   * means no inbox is trusted: bookings can then only be reached with an
   * explicit booking reference. See chatwoot/identity.ts.
   */
  get verifiedGuestInboxIds(): number[] {
    return parseInboxIds(process.env.CHATWOOT_VERIFIED_INBOX_IDS, "CHATWOOT_VERIFIED_INBOX_IDS");
  },
  /**
   * Settings → Integrations → Webhooks → the /webhooks/business-support entry.
   * Keeps support_tickets current.
   */
  get supportWebhookSecret() {
    return required("CHATWOOT_ACCOUNT_WEBHOOK_SECRET");
  },
  /** Public URL of apps/business, for links in reply emails. */
  get businessAppUrl() {
    return required("BUSINESS_APP_URL").replace(/\/$/, "");
  },
  /**
   * On guest conversations, refunds at or above this amount (euros) force
   * escalation to a human before the model answers — real financial exposure
   * is not left to model judgment. Host tickets only hand off on a dispute: a
   * refund the host made themselves is theirs to ask about.
   */
  get refundEscalationThresholdEur() {
    return parseRefundThreshold(process.env.REFUND_ESCALATION_THRESHOLD_EUR);
  },
};

export const DEFAULT_REFUND_ESCALATION_THRESHOLD_EUR = 250;

/**
 * An *empty* `REFUND_ESCALATION_THRESHOLD_EUR=` is not the same as an unset
 * one: `?? "250"` does not fire for `""`, and `Number("")` is 0 — which would
 * silently escalate every single payment lookup. Treat blank as unset, and
 * refuse anything that isn't a sane number rather than degrading to 0.
 */
export function parseRefundThreshold(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_REFUND_ESCALATION_THRESHOLD_EUR;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(
      `REFUND_ESCALATION_THRESHOLD_EUR must be a non-negative number, got "${raw}"`,
    );
  }
  return parsed;
}

/**
 * Default daily token budget. A typical turn is two model calls of a few
 * thousand tokens; the worst case (five tool rounds) is around 25,000. Five
 * million is room for several hundred ordinary conversations a day.
 */
export const DEFAULT_DAILY_TOKEN_BUDGET = 5_000_000;

/** Blank means the default; anything that isn't a positive whole number is refused. */
export function parseTokenBudget(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) return DEFAULT_DAILY_TOKEN_BUDGET;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`SUPPORT_BOT_DAILY_TOKEN_BUDGET must be a positive whole number, got "${raw}"`);
  }
  return parsed;
}
