# @openbookings/ai

The one way OpenBookings code reaches a language model. Built on the Vercel AI
SDK (`ai`, Apache-2.0), which runs in our own containers and calls each
provider directly. We don't use the Vercel AI Gateway, so Vercel is not a
processor.

Used by the support bot (`apps/support-bot`). Review moderation
(`packages/moderation`) still calls Mistral's own SDK.

## Configuration

```
AI_MODELS=mistral:mistral-small-2603,scaleway:llama-3.3-70b-instruct
```

An ordered list of `<provider>:<model>`, split at the first colon, so a model id
may contain colons (`openai-compatible:llama3.3:70b`). Without `AI_MODELS`,
`MISTRAL_MODEL` alone still works (`mistral:<MISTRAL_MODEL>`).

| Provider | Variables |
| --- | --- |
| `mistral` | `MISTRAL_API_KEY` |
| `scaleway` | `SCALEWAY_AI_API_KEY`, optional `SCALEWAY_AI_BASE_URL` (default `https://api.scaleway.ai/v1`) |
| `openai-compatible` | `OPENAI_COMPATIBLE_BASE_URL` (Ollama, vLLM, ...), optional `OPENAI_COMPATIBLE_API_KEY` |

`loadModels()` builds the list and throws on an unreadable entry or a missing
key; `requiredModelEnv()` lists the variables for a service's startup check.

**Send no temperature.** Models differ in what they accept (Mistral 5 answers a
temperature with a 400), so each runs on its own defaults; the support bot's
behaviour set scored the same without one. Leave the reasoning effort out too,
unless a call needs more: the `mistral` provider option `reasoningEffort` is
dropped for a model the SDK knows has no such choice. Reasoning
counts toward `maxOutputTokens`: leave thousands of tokens for it, and limit the
answer's length on the text.

## Failover

`withFailover(models, run, { preferred })` runs `run` on one model and moves to
the next only on a provider failure (`isFailoverError`): 429, 5xx, 408, a
timeout, a dropped connection, or 401/403 (logged as an error: a refused key
would otherwise take the feature down while the next model works). Any other
error is thrown at once. A failed model is skipped for a minute in this process
(`Cooldowns`); when every model is cooling down they are tried anyway.

`run` is the unit that must stay on one model. In the support bot that is a
whole turn: models don't accept each other's tool-call ids.

Logs carry the error's name and status, never its message: provider messages
can quote the request.

## Guardrails

- **Never a bare string model id.** The SDK sends `model: "provider/model"` to
  the Vercel AI Gateway. Importing this package sets
  `globalThis.AI_SDK_DEFAULT_PROVIDER` to a provider that throws instead.
- **One door.** Outside `packages/ai`, nothing imports `ai` or `@ai-sdk/*` or
  depends on them, and nothing anywhere imports the gateway.
  `src/no-gateway.test.ts` checks every tracked file (ESLint doesn't run on
  `apps/support-bot` or `packages/*`). Need another SDK function? Re-export it
  from `src/index.ts`.

## Not built yet: write them here when a feature needs them

- **Streaming.** Fall back to the next model only before the first token
  arrives; after that, a failure is the request's failure.
- **Embeddings.** One pinned model (its own variable, a single value, never a
  list, no failover), stored with every vector: vectors from two models can't
  be compared, so a fallback would silently break the pgvector index.

## Adding a model

1. `bun run scripts/check-models.ts --model <ref>` and
   `bun run eval:live --model <ref> --repeat 3` in `apps/support-bot`.
2. The provider receives the conversations: for openbookings.co, add it to the
   Privacy Policy (a new dated version) and, if it is a new service provider,
   the Host Agreement (a new version; hosts get 30 days' notice) first.
3. `support_bot_turns.model_ref` records which model answered each message.
