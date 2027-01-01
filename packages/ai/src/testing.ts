/** Test doubles for code built on @openbookings/ai. */
import type { MockLanguageModelV4 } from "ai/test";

export { APICallError } from "ai";
export { MockLanguageModelV4 } from "ai/test";

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;
type Finish = Extract<StreamPart, { type: "finish" }>;

/** A finished answer the way a provider streams it: text and reasoning in small pieces. For `doStream`. */
export function streamed(
  parts: Array<{ type: "text" | "reasoning"; text: string } | Extract<StreamPart, { type: "tool-call" }>>,
  reason: Finish["finishReason"]["unified"],
  usage: Finish["usage"],
): StreamResult {
  const out: StreamPart[] = [{ type: "stream-start", warnings: [] }];
  for (const [i, p] of parts.entries()) {
    const id = String(i);
    if (p.type === "tool-call") out.push(p);
    else {
      out.push({ type: `${p.type}-start`, id });
      for (const delta of p.text.match(/[^]{1,20}/g) ?? []) out.push({ type: `${p.type}-delta`, id, delta });
      out.push({ type: `${p.type}-end`, id });
    }
  }
  out.push({ type: "finish", finishReason: { unified: reason, raw: reason }, usage });
  return {
    stream: new ReadableStream({
      start(c) {
        for (const p of out) c.enqueue(p);
        c.close();
      },
    }),
  };
}
