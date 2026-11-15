"use server";

import { createStreamableValue } from "@ai-sdk/rsc";
import { ModelMessage, streamText } from "ai";
import { openai } from "@ai-sdk/openai";
import { google } from "@ai-sdk/google";
import { anthropic } from "@ai-sdk/anthropic";
import { xai } from "@ai-sdk/xai";
import {
  ADVICE_STREAM_TIMEOUT_MS,
  ADVICE_TIMED_OUT,
  ADVICE_TRUNCATED_NOTE,
  ADVICE_UNAVAILABLE,
  toPublicAdviceError,
} from "@/lib/adviceAccess";
import {
  ADVICE_MODELS,
  stripUnsupportedCallSettings,
  type AdviceCallSettings,
  type AdviceModelName,
} from "@/config/adviceModels";
import { consumeRateLimit } from "@/lib/rateLimit";
import { requireVerifiedUser } from "@/lib/requireAuth";
import { adviceChatRequestSchema, validateOrThrow } from "@/lib/validations";

/**
 * Get the AI model based on the model name. GPT-6.1 Sol and Grok 4.7 use the
 * Responses API, which their tool calling requires.
 */
async function getModel(modelName: AdviceModelName) {
  const models = {
    "gpt-6.1-sol": () => openai.responses("gpt-6.1-sol"),
    "claude-opus-5-5": () => anthropic("claude-opus-5-5"),
    "gemini-4-argon": () => google("gemini-4-argon"),
    "grok-4.7": () => xai.responses("grok-4.7"),
  } satisfies Record<AdviceModelName, () => unknown>;

  const modelFactory = models[modelName];
  if (!modelFactory) {
    throw new Error(`Unsupported model name: ${modelName}`);
  }

  return modelFactory();
}

/**
 * Generate a streaming response from the selected AI model
 */
async function generateResponse(
  systemPrompt: string,
  messages: ModelMessage[],
  modelName: AdviceModelName,
  callSettings: AdviceCallSettings = {}
) {
  const model = await getModel(modelName);

  // AI SDK v7+: system text goes in `instructions`, not a system message.
  const stream = createStreamableValue("");
  let hitDeadline = false;
  const result = streamText({
    ...stripUnsupportedCallSettings(modelName, callSettings),
    model,
    instructions: systemPrompt,
    messages,
    providerOptions: ADVICE_MODELS[modelName].providerOptions,
    // On timeout the SDK aborts the provider call and ends `textStream`
    // cleanly, so the reply closes before the function's maxDuration.
    timeout: { totalMs: ADVICE_STREAM_TIMEOUT_MS },
    onAbort: () => {
      hitDeadline = true;
    },
    onError: ({ error }) => {
      console.error("Advice provider error:", error);
      stream.error(new Error(ADVICE_UNAVAILABLE));
    },
  });

  (async () => {
    try {
      let full = "";
      for await (const chunk of result.textStream) {
        full += chunk;
        stream.update(full);
      }
      if (hitDeadline && !full.trim()) {
        stream.error(new Error(ADVICE_TIMED_OUT));
        return;
      }
      if (hitDeadline) {
        full += ADVICE_TRUNCATED_NOTE;
      }
      stream.done(full);
    } catch (error) {
      console.error("Advice stream error:", error);
      stream.error(toPublicAdviceError(error));
    }
  })();

  return stream.value;
}

function getSystemPrompt(tone: string) {
  const toneGuidance: Record<string, string> = {
    balanced: "Be clear, empathetic, and practical.",
    gentle: "Be extra empathetic, validating, and non-judgmental.",
    blunt: "Be direct and candid, but not cruel.",
    coach:
      "Be motivating, structured, and action-oriented. Use accountability.",
    funny: "Be playful and witty while still giving solid advice.",
  };

  const toneLine = toneGuidance[tone] ?? toneGuidance.balanced;

  return `You are an expert at helping people solve dilemmas.
Provide thoughtful, actionable advice to help the user out of their pickle.

Guidelines:
- Be empathetic and understanding
- Offer practical, step-by-step suggestions
- Consider multiple perspectives
- Keep advice concise but comprehensive
- End with encouragement

Tone:
- ${toneLine}

Output format:
- Use short headings and bullet points where helpful
- End with a short “Next 3 actions” section`;
}

/**
 * Server action to generate streaming AI advice (supports follow-ups)
 */
export async function getAdvice(input: unknown) {
  const gate = await requireVerifiedUser()
    .then((uid) => ({ ok: true as const, uid }))
    .catch((error: unknown) => ({ ok: false as const, error }));

  if (!gate.ok) {
    console.error("Advice request rejected:", gate.error);
    const stream = createStreamableValue("");
    stream.error(toPublicAdviceError(gate.error));
    return stream.value;
  }

  try {
    await consumeRateLimit(gate.uid, "advice");
  } catch (error) {
    console.error("Advice request rejected:", error);
    const stream = createStreamableValue("");
    stream.error(toPublicAdviceError(error));
    return stream.value;
  }

  const { messages, modelName, tone } = validateOrThrow(
    adviceChatRequestSchema,
    input
  );

  return generateResponse(
    getSystemPrompt(tone),
    messages as ModelMessage[],
    modelName
  );
}
