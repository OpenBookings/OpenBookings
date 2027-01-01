import { afterEach, describe, expect, it } from "bun:test";
import { DEFAULT_DAILY_TOKEN_BUDGET, DEFAULT_REFUND_ESCALATION_THRESHOLD_EUR, assertRequiredEnv, env, isLocalBaseUrl, parseRefundThreshold, parseTokenBudget, requiredAtStartup } from "./env";

describe("parseRefundThreshold", () => {
  it("falls back to the default when unset", () => {
    expect(parseRefundThreshold(undefined)).toBe(DEFAULT_REFUND_ESCALATION_THRESHOLD_EUR);
  });

  it("treats a blank value as unset rather than zero", () => {
    // `REFUND_ESCALATION_THRESHOLD_EUR=` in a .env file yields "" — Number("")
    // is 0, which would escalate every payment lookup.
    expect(parseRefundThreshold("")).toBe(DEFAULT_REFUND_ESCALATION_THRESHOLD_EUR);
    expect(parseRefundThreshold("   ")).toBe(DEFAULT_REFUND_ESCALATION_THRESHOLD_EUR);
  });

  it("parses a configured value, tolerating surrounding whitespace", () => {
    expect(parseRefundThreshold("500")).toBe(500);
    expect(parseRefundThreshold(" 125.50 ")).toBe(125.5);
  });

  it("allows an explicit zero (escalate every refund) when asked for", () => {
    expect(parseRefundThreshold("0")).toBe(0);
  });

  it("throws rather than degrading to 0 on a nonsense value", () => {
    expect(() => parseRefundThreshold("abc")).toThrow("non-negative number");
    expect(() => parseRefundThreshold("-10")).toThrow("non-negative number");
  });
});

describe("TASKS_AUTH_DISABLED", () => {
  const KEYS = ["TASKS_AUTH_DISABLED", "SERVICE_BASE_URL", "NODE_ENV", "AI_MODELS"] as const;
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const restore = () => KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
  const set = (vars: Partial<Record<(typeof KEYS)[number], string>>) => {
    restore();
    Object.assign(process.env, vars);
  };
  afterEach(restore);

  it("is honoured for a local run against a loopback base URL", () => {
    for (const url of ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080", "http://bot.localhost:8080"]) {
      set({ TASKS_AUTH_DISABLED: "true", SERVICE_BASE_URL: url, NODE_ENV: "development" });
      expect(env.tasksAuthDisabled).toBe(true);
    }
  });

  it("is inert on a deployed (non-loopback) base URL, whatever NODE_ENV says", () => {
    for (const nodeEnv of ["production", "development", undefined]) {
      set({ TASKS_AUTH_DISABLED: "true", SERVICE_BASE_URL: "https://bot.openbookings.co" });
      if (nodeEnv) process.env.NODE_ENV = nodeEnv;
      expect(env.tasksAuthDisabled).toBe(false);
    }
  });

  it("is inert in production even on a loopback URL", () => {
    set({ TASKS_AUTH_DISABLED: "true", SERVICE_BASE_URL: "http://localhost:8080", NODE_ENV: "production" });
    expect(env.tasksAuthDisabled).toBe(false);
  });

  it("lookalike hosts are not local", () => {
    for (const url of ["https://localhost.evil.example", "https://evil.example/localhost", "https://127.0.0.1.evil.example", "not a url", ""]) {
      expect(isLocalBaseUrl(url)).toBe(false);
    }
    expect(isLocalBaseUrl(undefined)).toBe(false);
  });

  it("the boot check refuses a flag that would not be honoured", () => {
    // Fill every required variable so the only thing wrong is the flag.
    const filled: string[] = [];
    set({ TASKS_AUTH_DISABLED: "true", SERVICE_BASE_URL: "https://bot.openbookings.co", AI_MODELS: "mistral:mistral-small-2603" });
    for (const name of requiredAtStartup()) {
      if (!process.env[name]) {
        process.env[name] = "x";
        filled.push(name);
      }
    }
    try {
      expect(() => assertRequiredEnv()).toThrow("refusing to start with task authentication off");
      // ...and boots when the same flag is paired with a loopback URL.
      process.env.SERVICE_BASE_URL = "http://localhost:8080";
      expect(() => assertRequiredEnv()).not.toThrow();
    } finally {
      for (const name of filled) delete process.env[name];
    }
  });

  it("off by default", () => {
    set({ SERVICE_BASE_URL: "http://localhost:8080" });
    delete process.env.TASKS_AUTH_DISABLED;
    expect(env.tasksAuthDisabled).toBe(false);
  });
});

describe("parseTokenBudget", () => {
  it("falls back to the default when unset or blank", () => {
    expect(parseTokenBudget(undefined)).toBe(DEFAULT_DAILY_TOKEN_BUDGET);
    expect(parseTokenBudget(" ")).toBe(DEFAULT_DAILY_TOKEN_BUDGET);
  });

  it("refuses zero, negatives and fractions rather than blocking or unblocking everything", () => {
    for (const raw of ["0", "-5", "1.5", "lots"]) expect(() => parseTokenBudget(raw)).toThrow();
  });

  it("reads a whole number", () => {
    expect(parseTokenBudget("250000")).toBe(250_000);
  });
});

describe("guestAssistantEnabled", () => {
  afterEach(() => {
    delete process.env.GUEST_ASSISTANT_ENABLED;
  });

  it("is on unless switched off explicitly", () => {
    delete process.env.GUEST_ASSISTANT_ENABLED;
    expect(env.guestAssistantEnabled).toBe(true);
    process.env.GUEST_ASSISTANT_ENABLED = "false";
    expect(env.guestAssistantEnabled).toBe(false);
    process.env.GUEST_ASSISTANT_ENABLED = "0";
    expect(env.guestAssistantEnabled).toBe(false);
  });
});

describe("language models at startup", () => {
  const KEYS = ["AI_MODELS", "AI_HOST_MODELS", "AI_HOST_CHECK_MODELS", "MISTRAL_MODEL", "MISTRAL_API_KEY", "SCALEWAY_AI_API_KEY", "SUPPORT_CHAT_ENABLED"] as const;
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const restore = () => KEYS.forEach((k) => (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k])));
  const set = (vars: Partial<Record<(typeof KEYS)[number], string>>) => {
    KEYS.forEach((k) => delete process.env[k]);
    Object.assign(process.env, vars);
  };
  afterEach(restore);

  it("asks for AI_MODELS when no model is configured", () => {
    set({});
    expect(requiredAtStartup()).toContain("AI_MODELS");
  });

  it("asks for the key of every provider the list names", () => {
    set({ AI_MODELS: "mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct" });
    expect(requiredAtStartup()).toEqual(expect.arrayContaining(["MISTRAL_API_KEY", "SCALEWAY_AI_API_KEY"]));
    expect(requiredAtStartup()).not.toContain("AI_MODELS");
  });

  it("gives Roy and his second reader their own lists, or AI_MODELS", () => {
    set({ AI_MODELS: "mistral:a", MISTRAL_API_KEY: "k", SCALEWAY_AI_API_KEY: "k", AI_HOST_CHECK_MODELS: "scaleway:x" });
    expect(env.hostModels.map((m) => m.ref)).toEqual(["mistral:a"]);
    expect(env.hostCheckModels.map((m) => m.ref)).toEqual(["scaleway:x"]);
    expect(env.models.map((m) => m.ref)).toEqual(["mistral:a"]);
  });

  it("asks for the key of Roy's providers, only when host chat is on", () => {
    set({ AI_MODELS: "mistral:a", AI_HOST_CHECK_MODELS: "scaleway:x" });
    expect(requiredAtStartup()).not.toContain("SCALEWAY_AI_API_KEY");
    process.env.SUPPORT_CHAT_ENABLED = "true";
    expect(requiredAtStartup()).toContain("SCALEWAY_AI_API_KEY");
  });

  it("keeps an install configured with MISTRAL_MODEL working", () => {
    set({ MISTRAL_MODEL: "mistral-small-2603", MISTRAL_API_KEY: "k" });
    expect(env.models.map((m) => m.ref)).toEqual(["mistral:mistral-small-2603"]);
  });

  it("refuses an unreadable list at boot, not on the first message", () => {
    set({ AI_MODELS: "mistral-small-2603", MISTRAL_API_KEY: "k" });
    expect(() => env.models).toThrow("is not <provider>:<model>");
  });
});
