import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  classifyProviderFailure,
  clearProviderFailure,
  providerRetryDelaySeconds,
  recordProviderFailure,
} from "../src/lib/provider-failure.ts";

test("provider failures distinguish account, credential, rate, and transient faults", () => {
  assert.deepEqual(
    classifyProviderFailure(Object.assign(new Error("Account Limit reached"), { status: 403 })),
    {
      kind: "account",
      message: "Account Limit reached",
      status: 403,
      retryable: false,
      providerBlocked: true,
      baseCooldownMs: 43_200_000,
    }
  );
  assert.equal(
    classifyProviderFailure(Object.assign(new Error("unauthorized"), { status: 401 })).kind,
    "credentials"
  );
  assert.equal(
    classifyProviderFailure(Object.assign(new Error("too many requests"), { status: 429 })).kind,
    "rate_limit"
  );
  assert.equal(classifyProviderFailure(new Error("fetch failed: ECONNRESET")).retryable, true);
  assert.deepEqual(
    {
      kind: classifyProviderFailure(new Error("JustTCG 503: upstream unavailable")).kind,
      status: classifyProviderFailure(new Error("JustTCG 503: upstream unavailable")).status,
    },
    { kind: "transient", status: 503 }
  );
  assert.equal(
    classifyProviderFailure(Object.assign(new Error("not found"), { status: 404 })).retryable,
    false
  );
});

test("provider cooldown grows for repeated transient faults and clears after success", () => {
  const started = new Date("2026-08-11T00:00:00.000Z");
  const failure = classifyProviderFailure(new Error("upstream unavailable"));
  const first = recordProviderFailure({}, failure, started);
  const second = recordProviderFailure(first, failure, started);

  assert.equal(first.consecutiveFailures, 1);
  assert.equal(providerRetryDelaySeconds(first, started), 15 * 60);
  assert.equal(second.consecutiveFailures, 2);
  assert.equal(providerRetryDelaySeconds(second, started), 30 * 60);
  assert.deepEqual(
    clearProviderFailure(second),
    {
      ...second,
      consecutiveFailures: 0,
      lastFailureKind: null,
      retryNotBefore: null,
      providerBlocked: false,
    }
  );
});

test("sync routes reserve provider cooldown state for upstream failures", () => {
  const read = (relativePath: string) =>
    fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
  const onePiece = read("src/app/api/sync/justtcg/route.ts");
  const ebay = read("src/app/api/sync/ebay/route.ts");
  const jp = read("src/app/api/sync/jp-prices/route.ts");

  assert.match(onePiece, /error && isJustTcgProviderFailureMessage\(error\)/);
  assert.match(ebay, /if \(isEbayProviderFailure\(err\)\)/);
  assert.doesNotMatch(ebay, /recordProviderFailure\([^)]*storage/i);
  assert.match(ebay, /nextCursorState = providerFailure[\s\S]+: clearProviderFailure\(cursorState\)/);
  assert.match(jp, /nextCursorState = providerFailure[\s\S]+: clearProviderFailure\(baseNextState\)/);
});
