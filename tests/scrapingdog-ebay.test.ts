import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchSoldListings,
  ScrapingdogEbayError,
} from "../src/lib/scrapingdog-ebay.ts";

test("Scrapingdog exposes provider HTTP status without leaking its key", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.SCRAPINGDOG_API_KEY;

  try {
    process.env.SCRAPINGDOG_API_KEY = "scrapingdog-key-for-test";
    globalThis.fetch = async () =>
      new Response('{"message":"Account Limit reached"}', { status: 403 });

    await assert.rejects(fetchSoldListings("test card"), (error: unknown) => {
      assert(error instanceof ScrapingdogEbayError);
      assert.equal(error.status, 403);
      assert.match(error.message, /Account Limit reached/);
      assert.doesNotMatch(error.message, /scrapingdog-key-for-test/);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.SCRAPINGDOG_API_KEY;
    else process.env.SCRAPINGDOG_API_KEY = originalKey;
  }
});
