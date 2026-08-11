import { fetchViaScrapfly } from "./scrapfly.ts";

const DIRECT_TIMEOUT_MS = 20_000;

export type YuyuteiTransport = "direct" | "scrapfly";

export interface YuyuteiFetchResult {
  html: string;
  transport: YuyuteiTransport;
}

export interface YuyuteiTransportFailure {
  transport: YuyuteiTransport;
  status: number | null;
  message: string;
}

export class YuyuteiFetchError extends Error {
  readonly status: number | null;
  readonly failures: YuyuteiTransportFailure[];

  constructor(message: string, failures: YuyuteiTransportFailure[]) {
    super(message);
    this.name = "YuyuteiFetchError";
    this.failures = failures;
    // The fallback is the authoritative provider failure when both paths fail.
    this.status = failures.at(-1)?.status ?? null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Fetch a public Yuyu-tei page directly, falling back to Scrapfly only when
 * the direct response fails or does not contain the expected page data.
 */
export async function fetchYuyuteiHtml(
  url: string,
  isUsable: (html: string) => boolean
): Promise<YuyuteiFetchResult> {
  let directError = "unknown direct-fetch failure";
  let directStatus: number | null = null;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        accept: "text/html,application/xhtml+xml",
        "accept-language": "ja,en;q=0.8",
        "user-agent": "Mozilla/5.0 (compatible; MoonMarketPriceSync/1.0)",
      },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(DIRECT_TIMEOUT_MS),
    });

    if (!response.ok) {
      directStatus = response.status;
      directError = `HTTP ${response.status}`;
    } else {
      const html = await response.text();
      if (isUsable(html)) return { html, transport: "direct" };
      directError = "response did not contain expected listing data";
    }
  } catch (error) {
    directError = errorMessage(error);
    directStatus =
      error && typeof error === "object" && "status" in error
        ? Number((error as { status?: unknown }).status) || null
        : null;
  }

  // Scrapfly is an optional fallback. If it is not configured, preserve the
  // direct transport as the causal failure (for example Yuyu 429/503) instead
  // of misclassifying the absent fallback credential as the upstream fault.
  if (!process.env.SCRAPFLY_API_KEY) {
    throw new YuyuteiFetchError(
      `Yuyu-tei fetch failed (direct: ${directError}; Scrapfly fallback skipped: not configured)`,
      [{ transport: "direct", status: directStatus, message: directError }]
    );
  }

  try {
    const html = await fetchViaScrapfly(url, { asp: true, country: "jp" });
    if (!isUsable(html)) {
      throw new Error("response did not contain expected listing data");
    }
    return { html, transport: "scrapfly" };
  } catch (error) {
    const fallbackStatus =
      error && typeof error === "object" && "status" in error
        ? Number((error as { status?: unknown }).status) || null
        : null;
    const fallbackMessage = errorMessage(error);
    throw new YuyuteiFetchError(
      `Yuyu-tei fetch failed (direct: ${directError}; Scrapfly fallback: ${fallbackMessage})`,
      [
        { transport: "direct", status: directStatus, message: directError },
        { transport: "scrapfly", status: fallbackStatus, message: fallbackMessage },
      ]
    );
  }
}
