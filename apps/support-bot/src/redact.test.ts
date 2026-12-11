import { describe, expect, it } from "bun:test";
import { AgentLoopError } from "./agent/loop";
import { safeError, safeMessage } from "./redact";

describe("safeMessage", () => {
  it("keeps a Chatwoot failure up to its status, never the response body", () => {
    expect(safeMessage('Chatwoot POST /conversations/14/messages failed: 422 {"error":"Guest Jan de Vries said …"}')).toBe(
      "Chatwoot POST /conversations/14/messages failed: 422",
    );
  });

  it("drops JSON, quotes and later lines, and masks emails and booking references", () => {
    expect(safeMessage('Tool failed: {"guest_name":"Jan"}')).toBe("Tool failed: …");
    expect(safeMessage('invalid input syntax for type uuid: "Jan de Vries"')).toBe("invalid input syntax for type uuid: …");
    expect(safeMessage("value 'jan@example.com' rejected")).toBe("value … rejected");
    expect(safeMessage('unterminated "Jan de')).toBe("unterminated …");
    expect(safeMessage("not found for jan@example.com on OB-112B-7B02\nsecond line")).toBe(
      "not found for <email> on <booking>",
    );
    // A database identifier is the clue, and stays.
    expect(safeMessage('column "model_ref" does not exist')).toBe('column "model_ref" does not exist');
    expect(safeMessage("x".repeat(500)).length).toBeLessThan(210);
  });
});

describe("safeError", () => {
  it("never carries an error's own properties, such as the agent loop's tool log", () => {
    const toolLog = [{ name: "get_booking", args: { ref: "OB-112B-7B02" }, result: { guest_name: "Jan de Vries" } }];
    const err = new AgentLoopError(new Error("Mistral 503"), { modelCalls: 1, promptTokens: 0, completionTokens: 0 }, toolLog);
    const safe = safeError(err);
    expect(safe.name).toBe("AgentLoopError");
    expect(safe.message).toBe("Agent loop failed: Mistral 503");
    expect(Object.keys(safe)).not.toContain("toolLog");
    expect(JSON.stringify({ ...safe, stack: safe.stack, cause: String(safe.cause) })).not.toContain("Jan de Vries");
    expect((safe.cause as Error).message).toBe("Mistral 503");
    expect(safe.stack?.split("\n")[0]).toBe("AgentLoopError: Agent loop failed: Mistral 503");
  });

  it("copes with things that are not errors", () => {
    expect(safeError("plain string").message).toBe("plain string");
    expect(safeError({ secret: "x" }).message).toBe("non-error value thrown");
  });
});
