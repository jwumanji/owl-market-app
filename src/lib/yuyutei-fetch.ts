import { fetchViaScrapfly } from "./scrapfly.ts";

const DIRECT_TIMEOUT_MS = 20_000;

export type YuyuteiTransport = "direct" | "scrapfly";

export interface YuyuteiFetchResult {
  html: string;
  transport: YuyuteiTransport;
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
      directError = `HTTP ${response.status}`;
    } else {
      const html = await response.text();
      if (isUsable(html)) return { html, transport: "direct" };
      directError = "response did not contain expected listing data";
    }
  } catch (error) {
    directError = errorMessage(error);
  }

  try {
    const html = await fetchViaScrapfly(url, { asp: true, country: "jp" });
    if (!isUsable(html)) {
      throw new Error("response did not contain expected listing data");
    }
    return { html, transport: "scrapfly" };
  } catch (error) {
    throw new Error(
      `Yuyu-tei fetch failed (direct: ${directError}; Scrapfly fallback: ${errorMessage(error)})`
    );
  }
}
