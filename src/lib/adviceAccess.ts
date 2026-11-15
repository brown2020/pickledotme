export const EMAIL_VERIFICATION_REQUIRED =
  "Verify your email before requesting advice.";

export const ADVICE_UNAVAILABLE =
  "The advice service is unavailable. Please try again.";

export const ADVICE_TIMED_OUT =
  "The model took too long to answer. Please try again or choose another model.";

/** Appended to a reply that hit the deadline after some text had streamed. */
export const ADVICE_TRUNCATED_NOTE =
  "\n\n_This reply was cut short to stay within the time limit. Ask a follow-up to continue._";

/**
 * Provider deadline for one advice reply. The /pickle page sets
 * `maxDuration = 60`; this leaves 10s for auth, the quota write, and closing
 * the stream before the platform kills the function.
 */
export const ADVICE_STREAM_TIMEOUT_MS = 50_000;

export class RateLimitError extends Error {
  constructor(message = "Too many requests. Please wait and try again.") {
    super(message);
    this.name = "RateLimitError";
  }
}

export function assertVerifiedAdviceSession(
  session: { uid: string; emailVerified: boolean } | null
): string {
  if (!session) {
    throw new Error("Authentication required.");
  }
  if (!session.emailVerified) {
    throw new Error(EMAIL_VERIFICATION_REQUIRED);
  }
  return session.uid;
}

/** Messages safe to show to the user. Provider errors stay on the server. */
export function toPublicAdviceError(error: unknown): Error {
  if (error instanceof RateLimitError) {
    return new RateLimitError(error.message);
  }
  if (
    error instanceof Error &&
    error.message === EMAIL_VERIFICATION_REQUIRED
  ) {
    return new Error(EMAIL_VERIFICATION_REQUIRED);
  }
  return new Error(ADVICE_UNAVAILABLE);
}
