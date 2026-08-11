import { classifyProviderFailure } from "./provider-failure.ts";

const DEFAULT_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 750;

export interface JustTcgRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
}

/** Retry transient JustTCG/network failures without hammering permanent account errors. */
export function isRetryableJustTcgError(error: unknown): boolean {
  return classifyProviderFailure(error).retryable;
}

export async function retryJustTcgOperation<T>(
  operation: () => Promise<T>,
  options: JustTcgRetryOptions = {}
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? DEFAULT_RETRY_ATTEMPTS));
  const baseDelayMs = Math.max(0, Math.floor(options.baseDelayMs ?? DEFAULT_RETRY_DELAY_MS));

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= attempts || !isRetryableJustTcgError(error)) throw error;
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  throw new Error("JustTCG retry loop exhausted unexpectedly");
}
