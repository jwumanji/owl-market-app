import assert from "node:assert/strict";
import test from "node:test";

import {
  isRetryableJustTcgError,
  retryJustTcgOperation,
} from "../src/lib/justtcg-retry.ts";

test("JustTCG retries transient provider failures", async () => {
  let attempts = 0;
  const result = await retryJustTcgOperation(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("JustTCG 503: upstream unavailable");
      return "ok";
    },
    { baseDelayMs: 0 }
  );

  assert.equal(result, "ok");
  assert.equal(attempts, 3);
});

test("JustTCG does not retry permanent credential or quota failures", async () => {
  for (const message of [
    "Invalid API key",
    "DAILY_LIMIT_EXCEEDED",
    "REQUEST_LIMIT_EXCEEDED",
  ]) {
    let attempts = 0;
    await assert.rejects(
      retryJustTcgOperation(
        async () => {
          attempts += 1;
          throw new Error(message);
        },
        { baseDelayMs: 0 }
      ),
      new RegExp(message)
    );
    assert.equal(attempts, 1);
    assert.equal(isRetryableJustTcgError(new Error(message)), false);
  }
});
