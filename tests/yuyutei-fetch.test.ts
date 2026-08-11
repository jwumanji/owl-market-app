import assert from "node:assert/strict";
import test from "node:test";
import { fetchYuyuteiHtml, YuyuteiFetchError } from "../src/lib/yuyutei-fetch.ts";
import { classifyProviderFailure } from "../src/lib/provider-failure.ts";

const TARGET = "https://example.test/yuyutei";
const usable = (html: string) => html.includes("expected-listing");

test("Yuyu-tei fetch prefers direct HTML and falls back safely", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.SCRAPFLY_API_KEY;

  try {
    await t.test("uses a valid direct response without spending fallback credits", async () => {
      let calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        return new Response("<html>expected-listing</html>", { status: 200 });
      };

      const result = await fetchYuyuteiHtml(TARGET, usable);
      assert.equal(result.transport, "direct");
      assert.equal(calls, 1);
    });

    await t.test("preserves a direct rate limit when the optional fallback is unavailable", async () => {
      delete process.env.SCRAPFLY_API_KEY;
      globalThis.fetch = async () => new Response("rate limited", { status: 429 });

      await assert.rejects(fetchYuyuteiHtml(TARGET, usable), (error: unknown) => {
        assert(error instanceof YuyuteiFetchError);
        assert.equal(error.failures.length, 1);
        assert.equal(error.failures[0]?.status, 429);
        const failure = classifyProviderFailure(error);
        assert.equal(failure.kind, "rate_limit");
        assert.equal(failure.providerBlocked, false);
        return true;
      });
    });

    await t.test("preserves a direct outage when the optional fallback is unavailable", async () => {
      delete process.env.SCRAPFLY_API_KEY;
      globalThis.fetch = async () => new Response("upstream unavailable", { status: 503 });

      await assert.rejects(fetchYuyuteiHtml(TARGET, usable), (error: unknown) => {
        assert(error instanceof YuyuteiFetchError);
        const failure = classifyProviderFailure(error);
        assert.equal(failure.kind, "transient");
        assert.equal(failure.providerBlocked, false);
        return true;
      });
    });

    await t.test("uses Scrapfly when the direct page is unusable", async () => {
      process.env.SCRAPFLY_API_KEY = "fallback-key-for-test";
      let calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        if (calls === 1) return new Response("<html>blocked</html>", { status: 200 });
        return new Response(
          JSON.stringify({
            result: { success: true, content: "<html>expected-listing</html>" },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      };

      const result = await fetchYuyuteiHtml(TARGET, usable);
      assert.equal(result.transport, "scrapfly");
      assert.equal(calls, 2);
    });

    await t.test("reports both transport failures without exposing the key", async () => {
      process.env.SCRAPFLY_API_KEY = "fallback-key-for-test";
      let calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        return calls === 1
          ? new Response("unavailable", { status: 503 })
          : new Response("unauthorized", { status: 401 });
      };

      await assert.rejects(
        fetchYuyuteiHtml(TARGET, usable),
        (error: unknown) => {
          assert(error instanceof YuyuteiFetchError);
          assert.equal(error.status, 401);
          assert.deepEqual(error.failures.map((failure) => failure.status), [503, 401]);
          assert.match(error.message, /direct: HTTP 503/);
          assert.match(error.message, /Scrapfly fallback:.*HTTP 401/);
          assert.doesNotMatch(error.message, /fallback-key-for-test/);
          return true;
        }
      );
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.SCRAPFLY_API_KEY;
    else process.env.SCRAPFLY_API_KEY = originalKey;
  }
});
