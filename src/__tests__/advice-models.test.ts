import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADVICE_MODEL_NAMES,
  ADVICE_MODEL_OPTIONS,
  ADVICE_MODELS,
  DEFAULT_ADVICE_MODEL,
  LEGACY_ADVICE_MODEL_SUCCESSORS,
  coerceAdviceModel,
  resolveAdviceModel,
  stripUnsupportedCallSettings,
  type AdviceCallSettings,
} from "@/config/adviceModels";
import { adviceChatRequestSchema, adviceRequestSchema } from "@/lib/validations";

const RETIRED_IDS = [
  "gpt-4o",
  "gpt-4.1",
  "gpt-5.2",
  "gpt-5.2-chat-latest",
  "claude-3-5-sonnet",
  "claude-3-5-sonnet-20240620",
  "claude-sonnet-4-5",
  "gemini-1.5-pro",
  "gemini-2.5-flash",
  "grok-beta",
  "mistral-large",
  "mistral-large-latest",
  "llama-v3p1-405b",
  "accounts/fireworks/models/llama-v3p1-405b-instruct",
];

describe("advice model registry", () => {
  it("offers exactly the four current flagships, defaulting to GPT-6.1 Sol", () => {
    expect([...ADVICE_MODEL_NAMES]).toEqual([
      "gpt-6.1-sol",
      "claude-opus-5-5",
      "gemini-4-argon",
      "grok-4.7",
    ]);
    expect(DEFAULT_ADVICE_MODEL).toBe("gpt-6.1-sol");
    expect(ADVICE_MODEL_OPTIONS).toEqual([
      { value: "gpt-6.1-sol", label: "OpenAI: GPT-6.1 Sol" },
      { value: "claude-opus-5-5", label: "Anthropic: Claude Opus 5.5" },
      { value: "gemini-4-argon", label: "Google: Gemini 4 Argon" },
      { value: "grok-4.7", label: "xAI: Grok 4.7" },
    ]);
  });

  it("records the Vercel AI Gateway form of each id", () => {
    expect(ADVICE_MODELS["gpt-6.1-sol"].gatewayId).toBe("openai/gpt-6.1-sol");
    expect(ADVICE_MODELS["claude-opus-5-5"].gatewayId).toBe(
      "anthropic/claude-opus-5.5"
    );
    expect(ADVICE_MODELS["gemini-4-argon"].gatewayId).toBe(
      "google/gemini-4-argon"
    );
    expect(ADVICE_MODELS["grok-4.7"].gatewayId).toBe("spacexai/grok-4.7");
  });

  it("does not offer any retired id as a selectable option", () => {
    const offered = new Set<string>(ADVICE_MODEL_NAMES);
    for (const id of RETIRED_IDS) {
      expect(offered.has(id)).toBe(false);
    }
  });
});

describe("resolveAdviceModel successor map", () => {
  it("keeps current ids and accepts gateway-form aliases", () => {
    for (const id of ADVICE_MODEL_NAMES) {
      expect(resolveAdviceModel(id)).toBe(id);
      expect(resolveAdviceModel(ADVICE_MODELS[id].gatewayId)).toBe(id);
    }
  });

  it.each([
    ["gpt-4o", "gpt-6.1-sol"],
    ["gpt-4.1", "gpt-6.1-sol"],
    ["gpt-5.2", "gpt-6.1-sol"],
    ["gpt-5.2-chat-latest", "gpt-6.1-sol"],
    ["claude-3-5-sonnet-20240620", "claude-opus-5-5"],
    ["claude-sonnet-4-5", "claude-opus-5-5"],
    ["gemini-1.5-pro", "gemini-4-argon"],
    ["gemini-2.5-flash", "gemini-4-argon"],
    ["grok-beta", "grok-4.7"],
    ["mistral-large-latest", "gpt-6.1-sol"],
    ["llama-v3p1-405b", "gpt-6.1-sol"],
    ["accounts/fireworks/models/llama-v3p1-405b-instruct", "gpt-6.1-sol"],
  ])("maps saved id %s to %s", (legacy, successor) => {
    expect(LEGACY_ADVICE_MODEL_SUCCESSORS[legacy]).toBe(successor);
    expect(resolveAdviceModel(legacy)).toBe(successor);
  });

  it.each([
    ["gpt-4-turbo", "gpt-6.1-sol"],
    ["o3-mini", "gpt-6.1-sol"],
    ["openai/gpt-5.6-sol", "gpt-6.1-sol"],
    ["claude-3-opus-20240229", "claude-opus-5-5"],
    ["anthropic/claude-opus-4.8", "claude-opus-5-5"],
    ["gemini-3.1-pro-preview", "gemini-4-argon"],
    ["grok-2-1212", "grok-4.7"],
    ["grok-4.6", "grok-4.7"],
    ["xai/grok-3", "grok-4.7"],
    ["spacexai/grok-4.6", "grok-4.7"],
  ])("maps other retired %s ids to the provider flagship %s", (legacy, successor) => {
    expect(resolveAdviceModel(legacy)).toBe(successor);
  });

  it("returns null for ids from no known provider family", () => {
    expect(resolveAdviceModel("not-a-model")).toBeNull();
    expect(resolveAdviceModel("toString")).toBeNull();
    expect(resolveAdviceModel("__proto__")).toBeNull();
    expect(resolveAdviceModel("")).toBeNull();
    expect(resolveAdviceModel(undefined)).toBeNull();
  });

  it("coerces unknown saved ids to the default instead of erroring", () => {
    expect(coerceAdviceModel("not-a-model")).toBe(DEFAULT_ADVICE_MODEL);
    expect(coerceAdviceModel(null)).toBe(DEFAULT_ADVICE_MODEL);
    expect(coerceAdviceModel("grok-beta")).toBe("grok-4.7");
  });
});

describe("advice request model validation", () => {
  const messages = [{ role: "user", content: "Help me decide." }];

  it("defaults to GPT-6.1 Sol", () => {
    expect(adviceChatRequestSchema.parse({ messages }).modelName).toBe(
      "gpt-6.1-sol"
    );
  });

  it("normalizes retired ids to their successor", () => {
    expect(
      adviceChatRequestSchema.parse({ messages, modelName: "grok-beta" })
        .modelName
    ).toBe("grok-4.7");
    expect(
      adviceRequestSchema.parse({
        dilemma: "Should I take the job offer?",
        modelName: "gemini-2.5-flash",
      }).modelName
    ).toBe("gemini-4-argon");
  });

  it("rejects ids that resolve to no supported model", () => {
    expect(
      adviceChatRequestSchema.safeParse({ messages, modelName: "not-a-model" })
        .success
    ).toBe(false);
    expect(
      adviceChatRequestSchema.safeParse({ messages, modelName: 42 }).success
    ).toBe(false);
  });
});

describe("stripUnsupportedCallSettings", () => {
  const settings: AdviceCallSettings = {
    temperature: 0.7,
    topP: 0.9,
    topK: 40,
    presencePenalty: 0.1,
    frequencyPenalty: 0.2,
    stopSequences: ["END"],
    toolChoice: "required",
  };

  it("drops sampling controls and forced tool choice for Claude Opus 5.5", () => {
    expect(stripUnsupportedCallSettings("claude-opus-5-5", settings)).toEqual({
      presencePenalty: 0.1,
      frequencyPenalty: 0.2,
      stopSequences: ["END"],
    });
    expect(
      stripUnsupportedCallSettings("claude-opus-5-5", {
        toolChoice: { type: "tool", toolName: "lookup" },
      })
    ).toEqual({});
    expect(
      stripUnsupportedCallSettings("claude-opus-5-5", { toolChoice: "auto" })
    ).toEqual({ toolChoice: "auto" });
  });

  it("drops penalties and stop sequences for Grok 4.7", () => {
    expect(stripUnsupportedCallSettings("grok-4.7", settings)).toEqual({
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
      toolChoice: "required",
    });
  });

  it("passes settings through unchanged for the other models", () => {
    expect(stripUnsupportedCallSettings("gpt-6.1-sol", settings)).toEqual(
      settings
    );
    expect(stripUnsupportedCallSettings("gemini-4-argon", settings)).toEqual(
      settings
    );
  });

  it("does not mutate the caller's settings", () => {
    const input = { ...settings };
    stripUnsupportedCallSettings("claude-opus-5-5", input);
    expect(input).toEqual(settings);
  });
});

const { streamText, openaiResponses, anthropicModel, googleModel, xaiResponses } =
  vi.hoisted(() => ({
    streamText: vi.fn(),
    openaiResponses: vi.fn((id: string) => ({ provider: "openai", id })),
    anthropicModel: vi.fn((id: string) => ({ provider: "anthropic", id })),
    googleModel: vi.fn((id: string) => ({ provider: "google", id })),
    xaiResponses: vi.fn((id: string) => ({ provider: "xai", id })),
  }));

vi.mock("ai", () => ({ streamText }));
vi.mock("@ai-sdk/openai", () => ({
  openai: Object.assign(vi.fn(), { responses: openaiResponses }),
}));
vi.mock("@ai-sdk/anthropic", () => ({ anthropic: anthropicModel }));
vi.mock("@ai-sdk/google", () => ({ google: googleModel }));
vi.mock("@ai-sdk/xai", () => ({
  xai: Object.assign(vi.fn(), { responses: xaiResponses }),
}));
vi.mock("@ai-sdk/rsc", () => ({
  createStreamableValue: () => ({
    value: "stream",
    update: vi.fn(),
    done: vi.fn(),
    error: vi.fn(),
  }),
}));
vi.mock("@/lib/requireAuth", () => ({
  requireVerifiedUser: vi.fn(async () => "user-a"),
}));
vi.mock("@/lib/rateLimit", () => ({
  consumeRateLimit: vi.fn(async () => undefined),
}));

describe("getAdvice provider wiring", () => {
  beforeEach(() => {
    streamText.mockReset();
    streamText.mockReturnValue({
      textStream: (async function* () {
        yield "ok";
      })(),
    });
    for (const factory of [
      openaiResponses,
      anthropicModel,
      googleModel,
      xaiResponses,
    ]) {
      factory.mockClear();
    }
  });

  const messages = [{ role: "user", content: "Help me decide." }];

  it.each([
    ["gpt-6.1-sol", openaiResponses, "openai"],
    ["claude-opus-5-5", anthropicModel, "anthropic"],
    ["gemini-4-argon", googleModel, "google"],
    ["grok-4.7", xaiResponses, "xai"],
  ] as const)("routes %s to its native provider id", async (modelName, factory, provider) => {
    const { getAdvice } = await import("@/actions/getAdvice");
    await getAdvice({ messages, modelName });
    expect(factory).toHaveBeenCalledWith(modelName);
    expect(streamText).toHaveBeenCalledTimes(1);
    expect(streamText.mock.calls[0][0].model).toEqual({
      provider,
      id: modelName,
    });
  });

  it("sends no parameters Claude Opus 5.5 or Grok 4.7 reject", async () => {
    const { getAdvice } = await import("@/actions/getAdvice");
    for (const modelName of ["claude-opus-5-5", "grok-4.7"] as const) {
      streamText.mockClear();
      await getAdvice({ messages, modelName });
      const options = streamText.mock.calls[0][0];
      for (const key of ADVICE_MODELS[modelName].unsupportedCallSettings) {
        expect(options).not.toHaveProperty(key);
      }
      expect(options).not.toHaveProperty("toolChoice");
    }
  });

  it("requests low reasoning effort for Grok 4.7 only", async () => {
    const { getAdvice } = await import("@/actions/getAdvice");
    const providerOptionsByModel: Record<string, unknown> = {};
    for (const modelName of ADVICE_MODEL_NAMES) {
      streamText.mockClear();
      await getAdvice({ messages, modelName });
      providerOptionsByModel[modelName] =
        streamText.mock.calls[0][0].providerOptions;
    }
    expect(providerOptionsByModel).toEqual({
      "gpt-6.1-sol": undefined,
      "claude-opus-5-5": undefined,
      "gemini-4-argon": undefined,
      "grok-4.7": { xai: { reasoningEffort: "low" } },
    });
  });

  it("gives every model the advice deadline", async () => {
    const { ADVICE_STREAM_TIMEOUT_MS } = await import("@/lib/adviceAccess");
    const { getAdvice } = await import("@/actions/getAdvice");
    for (const modelName of ADVICE_MODEL_NAMES) {
      streamText.mockClear();
      await getAdvice({ messages, modelName });
      expect(streamText.mock.calls[0][0].timeout).toEqual({
        totalMs: ADVICE_STREAM_TIMEOUT_MS,
      });
    }
  });

  it("serves a retired saved id with the provider's current model", async () => {
    const { getAdvice } = await import("@/actions/getAdvice");
    await getAdvice({ messages, modelName: "grok-beta" });
    expect(xaiResponses).toHaveBeenCalledWith("grok-4.7");
  });
});
