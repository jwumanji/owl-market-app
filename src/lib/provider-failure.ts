export type ProviderFailureKind =
  | "credentials"
  | "account"
  | "rate_limit"
  | "transient"
  | "request"
  | "unknown";

export interface ProviderFailure {
  kind: ProviderFailureKind;
  message: string;
  status: number | null;
  /** Safe to retry immediately inside the same invocation. */
  retryable: boolean;
  /** Requires an account, credential, or billing change before retries can help. */
  providerBlocked: boolean;
  baseCooldownMs: number;
}

export interface ProviderFailureState {
  consecutiveFailures?: number;
  lastFailureAt?: string;
  lastFailureKind?: ProviderFailureKind | null;
  retryNotBefore?: string | null;
  providerBlocked?: boolean;
}

const MINUTE_MS = 60_000;
const MAX_TRANSIENT_COOLDOWN_MS = 6 * 60 * MINUTE_MS;

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusFor(error: unknown): number | null {
  if (error && typeof error === "object" && "status" in error) {
    const status = Number((error as { status?: unknown }).status);
    if (Number.isInteger(status) && status >= 100 && status <= 599) return status;
  }
  const match = messageFor(error).match(/(?:http|justtcg|scrapingdog(?: ebay)?)\s+(\d{3})\b/i);
  const parsed = match ? Number(match[1]) : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 100 && parsed <= 599 ? parsed : null;
}

/**
 * Classify an upstream failure without relying on a provider-specific SDK.
 * Account/quota failures intentionally do not receive an in-process retry.
 */
export function classifyProviderFailure(error: unknown): ProviderFailure {
  const message = messageFor(error);
  const normalized = message.toLowerCase();
  const status = statusFor(error);

  if (
    /account (?:limit|disabled|suspended)|billing|insufficient (?:credit|fund)|credits? exhausted/.test(normalized) ||
    /daily[_ ]limit[_ ]exceeded|monthly[_ ]limit[_ ]exceeded|request[_ ]limit[_ ]exceeded|quota exhausted/.test(normalized)
  ) {
    return {
      kind: "account",
      message,
      status,
      retryable: false,
      providerBlocked: true,
      baseCooldownMs: 12 * 60 * MINUTE_MS,
    };
  }

  if (
    status === 401 ||
    /invalid (?:api )?key|missing (?:api )?key|api[_ ]key is not set|unauthorized|authentication failed/.test(normalized)
  ) {
    return {
      kind: "credentials",
      message,
      status,
      retryable: false,
      providerBlocked: true,
      baseCooldownMs: 12 * 60 * MINUTE_MS,
    };
  }

  if (
    status === 403 ||
    /forbidden|insufficient permissions|permission denied/.test(normalized)
  ) {
    return {
      kind: "credentials",
      message,
      status,
      retryable: false,
      providerBlocked: true,
      baseCooldownMs: 12 * 60 * MINUTE_MS,
    };
  }

  if (status === 429 || /too many requests|rate[_ -]?limit/.test(normalized)) {
    return {
      kind: "rate_limit",
      message,
      status,
      retryable: false,
      providerBlocked: false,
      baseCooldownMs: 60 * MINUTE_MS,
    };
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 405 ||
    status === 409 ||
    status === 422 ||
    /invalid request|invalid_request|not found|max_limit_exceeded|maximum .*limit/.test(normalized)
  ) {
    return {
      kind: "request",
      message,
      status,
      retryable: false,
      providerBlocked: false,
      baseCooldownMs: 6 * 60 * MINUTE_MS,
    };
  }

  if (
    (status !== null && (status === 408 || status === 425 || status >= 500)) ||
    /timed? ?out|timeout|econnreset|econnrefused|enotfound|fetch failed|network|socket|upstream unavailable|temporar/.test(normalized)
  ) {
    return {
      kind: "transient",
      message,
      status,
      retryable: true,
      providerBlocked: false,
      baseCooldownMs: 15 * MINUTE_MS,
    };
  }

  return {
    kind: "unknown",
    message,
    status,
    retryable: true,
    providerBlocked: false,
    baseCooldownMs: 15 * MINUTE_MS,
  };
}

export function recordProviderFailure<T extends ProviderFailureState>(
  state: T,
  failure: ProviderFailure,
  occurredAt = new Date()
): T & Required<ProviderFailureState> {
  const sameFailure = state.lastFailureKind === failure.kind;
  const consecutiveFailures = sameFailure ? (state.consecutiveFailures ?? 0) + 1 : 1;
  const multiplier = failure.providerBlocked
    ? 1
    : Math.min(2 ** Math.max(0, consecutiveFailures - 1), 24);
  const cooldownMs = failure.providerBlocked
    ? failure.baseCooldownMs
    : Math.min(failure.baseCooldownMs * multiplier, MAX_TRANSIENT_COOLDOWN_MS);

  return {
    ...state,
    consecutiveFailures,
    lastFailureAt: occurredAt.toISOString(),
    lastFailureKind: failure.kind,
    retryNotBefore: new Date(occurredAt.getTime() + cooldownMs).toISOString(),
    providerBlocked: failure.providerBlocked,
  };
}

export function clearProviderFailure<T extends ProviderFailureState>(state: T): T {
  return {
    ...state,
    consecutiveFailures: 0,
    lastFailureKind: null,
    retryNotBefore: null,
    providerBlocked: false,
  };
}

export function providerRetryDelaySeconds(
  state: ProviderFailureState,
  now = new Date()
): number {
  if (!state.retryNotBefore) return 0;
  const retryAt = Date.parse(state.retryNotBefore);
  if (!Number.isFinite(retryAt)) return 0;
  return Math.max(0, Math.ceil((retryAt - now.getTime()) / 1000));
}

export function providerFailureHttpStatus(failure: ProviderFailure): number {
  if (failure.kind === "rate_limit") return 429;
  if (failure.providerBlocked) return 503;
  if (failure.kind === "request") return 422;
  return 502;
}
