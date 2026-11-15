import type { JSONValue, ToolChoice } from "ai";
import type { XaiResponsesProviderOptions } from "@ai-sdk/xai";

export type AdviceProvider = "openai" | "anthropic" | "google" | "xai";

/**
 * Call settings the advice action may forward to `streamText`. Each model
 * lists the ones its API rejects so they are stripped before the request.
 */
export interface AdviceCallSettings {
  temperature?: number;
  topP?: number;
  topK?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  stopSequences?: string[];
  toolChoice?: ToolChoice<Record<string, unknown>>;
}

type AdviceCallSettingKey = keyof AdviceCallSettings;

interface AdviceModelDefinition {
  provider: AdviceProvider;
  label: string;
  /** Vercel AI Gateway form of the id; accepted as an alias for saved data. */
  gatewayId: string;
  unsupportedCallSettings: readonly AdviceCallSettingKey[];
  /** The API accepts only automatic tool choice, never a forced tool. */
  rejectsForcedToolChoice: boolean;
  providerOptions?: Record<string, Record<string, JSONValue>>;
}

export const ADVICE_MODEL_NAMES = [
  "gpt-6.1-sol",
  "claude-opus-5-5",
  "gemini-4-argon",
  "grok-4.7",
] as const;

export type AdviceModelName = (typeof ADVICE_MODEL_NAMES)[number];

export const DEFAULT_ADVICE_MODEL: AdviceModelName = "gpt-6.1-sol";

export const ADVICE_MODELS: Record<AdviceModelName, AdviceModelDefinition> = {
  "gpt-6.1-sol": {
    provider: "openai",
    label: "OpenAI: GPT-6.1 Sol",
    gatewayId: "openai/gpt-6.1-sol",
    unsupportedCallSettings: [],
    rejectsForcedToolChoice: false,
  },
  "claude-opus-5-5": {
    provider: "anthropic",
    label: "Anthropic: Claude Opus 5.5",
    gatewayId: "anthropic/claude-opus-5.5",
    // Adaptive thinking is always on, so the API rejects sampling controls.
    unsupportedCallSettings: ["temperature", "topP", "topK"],
    rejectsForcedToolChoice: true,
  },
  "gemini-4-argon": {
    provider: "google",
    label: "Google: Gemini 4 Argon",
    gatewayId: "google/gemini-4-argon",
    unsupportedCallSettings: [],
    rejectsForcedToolChoice: false,
  },
  "grok-4.7": {
    provider: "xai",
    label: "xAI: Grok 4.7",
    gatewayId: "spacexai/grok-4.7",
    unsupportedCallSettings: ["presencePenalty", "frequencyPenalty", "stopSequences"],
    rejectsForcedToolChoice: false,
    // Grok cannot disable reasoning and defaults to high effort, which is too
    // slow to finish a long answer inside the advice deadline.
    providerOptions: {
      xai: { reasoningEffort: "low" } satisfies XaiResponsesProviderOptions,
    },
  },
};

export const ADVICE_MODEL_OPTIONS = ADVICE_MODEL_NAMES.map((value) => ({
  value,
  label: ADVICE_MODELS[value].label,
}));

/**
 * Model ids this app previously offered and saved on advice threads, mapped
 * to the current flagship. Retired providers (Mistral, Fireworks Llama) map to
 * the default model.
 */
export const LEGACY_ADVICE_MODEL_SUCCESSORS: Readonly<
  Record<string, AdviceModelName>
> = {
  "gpt-4o": "gpt-6.1-sol",
  "gpt-4.1": "gpt-6.1-sol",
  "gpt-5.2": "gpt-6.1-sol",
  "gpt-5.2-chat-latest": "gpt-6.1-sol",
  "claude-3-5-sonnet": "claude-opus-5-5",
  "claude-3-5-sonnet-20240620": "claude-opus-5-5",
  "claude-sonnet-4-5": "claude-opus-5-5",
  "gemini-1.5-pro": "gemini-4-argon",
  "gemini-2.5-flash": "gemini-4-argon",
  "grok-beta": "grok-4.7",
  "mistral-large": DEFAULT_ADVICE_MODEL,
  "mistral-large-latest": DEFAULT_ADVICE_MODEL,
  "llama-v3p1-405b": DEFAULT_ADVICE_MODEL,
  "accounts/fireworks/models/llama-v3p1-405b-instruct": DEFAULT_ADVICE_MODEL,
};

const PROVIDER_FLAGSHIPS: Record<AdviceProvider, AdviceModelName> = {
  openai: "gpt-6.1-sol",
  anthropic: "claude-opus-5-5",
  google: "gemini-4-argon",
  xai: "grok-4.7",
};

/** Older ids from the same provider family, including gateway prefixes. */
const PROVIDER_FAMILY_PATTERNS: ReadonlyArray<[RegExp, AdviceProvider]> = [
  [/^(?:openai\/)?(?:gpt-|chatgpt-|o[1-9](?:$|-))/, "openai"],
  [/^(?:anthropic\/)?claude-/, "anthropic"],
  [/^(?:google\/)?gemini-/, "google"],
  [/^(?:(?:spacex|x)ai\/)?grok-/, "xai"],
];

function isAdviceModelName(value: string): value is AdviceModelName {
  return (ADVICE_MODEL_NAMES as readonly string[]).includes(value);
}

/**
 * Resolve a current, gateway-form, or legacy model id to a supported model.
 * Returns `null` for ids that belong to no known provider family.
 */
export function resolveAdviceModel(
  value: string | null | undefined
): AdviceModelName | null {
  const id = value?.trim().toLowerCase();
  if (!id) return null;
  if (isAdviceModelName(id)) return id;

  const byGatewayId = ADVICE_MODEL_NAMES.find(
    (name) => ADVICE_MODELS[name].gatewayId === id
  );
  if (byGatewayId) return byGatewayId;

  if (Object.hasOwn(LEGACY_ADVICE_MODEL_SUCCESSORS, id)) {
    return LEGACY_ADVICE_MODEL_SUCCESSORS[id];
  }

  const family = PROVIDER_FAMILY_PATTERNS.find(([pattern]) => pattern.test(id));
  return family ? PROVIDER_FLAGSHIPS[family[1]] : null;
}

export function coerceAdviceModel(
  value: string | null | undefined
): AdviceModelName {
  return resolveAdviceModel(value) ?? DEFAULT_ADVICE_MODEL;
}

/** Drop call settings the selected model's API would reject. */
export function stripUnsupportedCallSettings(
  modelName: AdviceModelName,
  settings: AdviceCallSettings
): AdviceCallSettings {
  const { unsupportedCallSettings, rejectsForcedToolChoice } =
    ADVICE_MODELS[modelName];
  const result: AdviceCallSettings = { ...settings };
  for (const key of unsupportedCallSettings) {
    delete result[key];
  }
  if (
    rejectsForcedToolChoice &&
    result.toolChoice !== undefined &&
    result.toolChoice !== "auto" &&
    result.toolChoice !== "none"
  ) {
    delete result.toolChoice;
  }
  return result;
}
