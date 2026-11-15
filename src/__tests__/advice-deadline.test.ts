import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";

const TEST_DEADLINE_MS = 150;

const { streamable, consumeRateLimit, models } = vi.hoisted(() => ({
  streamable: {
    update: vi.fn(),
    done: vi.fn(),
    error: vi.fn(),
  },
  consumeRateLimit: vi.fn(async () => undefined),
  models: { current: undefined as unknown },
}));

vi.mock("@/lib/adviceAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/adviceAccess")>()),
  ADVICE_STREAM_TIMEOUT_MS: TEST_DEADLINE_MS,
}));
vi.mock("@ai-sdk/rsc", () => ({
  createStreamableValue: () => ({ value: "stream", ...streamable }),
}));
vi.mock("@ai-sdk/openai", () => ({
  openai: { responses: () => models.current },
}));
vi.mock("@ai-sdk/anthropic", () => ({ anthropic: () => models.current }));
vi.mock("@ai-sdk/google", () => ({ google: () => models.current }));
vi.mock("@ai-sdk/xai", () => ({ xai: { responses: () => models.current } }));
vi.mock("@/lib/requireAuth", () => ({
  requireVerifiedUser: vi.fn(async () => "user-a"),
}));
vi.mock("@/lib/rateLimit", () => ({ consumeRateLimit }));

const FINISH = {
  type: "finish",
  finishReason: { unified: "stop", raw: "stop" },
  usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
} as const;

/** A provider that emits one word every `delayMs` and honors abort. */
function slowModel(words: string[], delayMs: number, firstChunkDelayMs = 0) {
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => ({
      stream: new ReadableStream({
        async start(controller) {
          const sleep = (ms: number) =>
            new Promise((resolve) => setTimeout(resolve, ms));
          controller.enqueue({ type: "stream-start", warnings: [] });
          await sleep(firstChunkDelayMs);
          controller.enqueue({ type: "text-start", id: "t" });
          for (const word of words) {
            if (abortSignal?.aborted) {
              controller.error(abortSignal.reason);
              return;
            }
            controller.enqueue({ type: "text-delta", id: "t", delta: word });
            await sleep(delayMs);
          }
          controller.enqueue({ type: "text-end", id: "t" });
          controller.enqueue(FINISH);
          controller.close();
        },
      }),
    }),
  });
}

async function runAdvice() {
  const { getAdvice } = await import("@/actions/getAdvice");
  await getAdvice({
    messages: [{ role: "user", content: "Help me decide." }],
    modelName: "grok-4.7",
  });
  await vi.waitFor(
    () => {
      expect(
        streamable.done.mock.calls.length + streamable.error.mock.calls.length
      ).toBeGreaterThan(0);
    },
    { timeout: 2_000 }
  );
}

describe("advice reply deadline", () => {
  beforeEach(() => {
    streamable.update.mockClear();
    streamable.done.mockClear();
    streamable.error.mockClear();
    consumeRateLimit.mockClear();
  });

  it("finishes a fast reply unchanged", async () => {
    models.current = slowModel(["Take ", "the ", "job."], 1);
    await runAdvice();
    expect(streamable.error).not.toHaveBeenCalled();
    expect(streamable.done).toHaveBeenCalledWith("Take the job.");
  });

  it("closes a slow reply at the deadline with the partial text and a note", async () => {
    const { ADVICE_TRUNCATED_NOTE } = await import("@/lib/adviceAccess");
    models.current = slowModel(
      Array.from({ length: 100 }, (_, index) => `w${index} `),
      20
    );
    const started = Date.now();
    await runAdvice();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(streamable.error).not.toHaveBeenCalled();
    expect(streamable.done).toHaveBeenCalledTimes(1);
    const [final] = streamable.done.mock.calls[0] as [string];
    expect(final.startsWith("w0 ")).toBe(true);
    expect(final).not.toContain("w99");
    expect(final.endsWith(ADVICE_TRUNCATED_NOTE)).toBe(true);
  });

  it("reports a timeout when the deadline passes before any text", async () => {
    const { ADVICE_TIMED_OUT } = await import("@/lib/adviceAccess");
    models.current = slowModel(["late"], 1, 500);
    await runAdvice();
    expect(streamable.done).not.toHaveBeenCalled();
    expect(streamable.error).toHaveBeenCalledTimes(1);
    expect((streamable.error.mock.calls[0] as [Error])[0].message).toBe(
      ADVICE_TIMED_OUT
    );
  });

  it("charges the hourly quota once and writes nothing to release on timeout", async () => {
    models.current = slowModel(["late"], 1, 500);
    await runAdvice();
    expect(consumeRateLimit).toHaveBeenCalledTimes(1);
    expect(consumeRateLimit).toHaveBeenCalledWith("user-a", "advice");
  });
});

describe("advice function limits", () => {
  it("gives the /pickle page a 60s limit with at least 5s headroom over the deadline", async () => {
    vi.doMock("@/app/pickle/PickleContent", () => ({ PickleContent: () => null }));
    const { maxDuration } = await import("@/app/pickle/page");
    const { ADVICE_STREAM_TIMEOUT_MS } = await vi.importActual<
      typeof import("@/lib/adviceAccess")
    >("@/lib/adviceAccess");
    expect(maxDuration).toBe(60);
    expect(ADVICE_STREAM_TIMEOUT_MS).toBeLessThanOrEqual(
      maxDuration * 1_000 - 5_000
    );
  });
});
