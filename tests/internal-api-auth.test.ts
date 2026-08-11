import assert from "node:assert/strict";
import test from "node:test";
import { authorizeInternalRequest } from "../src/lib/internal-api-auth.ts";

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("internal requests accept every configured secret", () => {
  const previousSync = process.env.SYNC_SECRET;
  const previousCron = process.env.CRON_SECRET;

  try {
    process.env.SYNC_SECRET = "sync-secret-for-test";
    process.env.CRON_SECRET = "cron-secret-for-test";

    assert.deepEqual(
      authorizeInternalRequest(
        new Request("https://example.test/api/sync/summaries", {
          headers: { authorization: "Bearer sync-secret-for-test" },
        })
      ),
      { ok: true }
    );
    assert.deepEqual(
      authorizeInternalRequest(
        new Request("https://example.test/api/sync/summaries", {
          headers: { authorization: "Bearer cron-secret-for-test" },
        })
      ),
      { ok: true }
    );
    assert.deepEqual(
      authorizeInternalRequest(
        new Request("https://example.test/api/sync/summaries?token=cron-secret-for-test")
      ),
      { ok: true }
    );
    assert.deepEqual(
      authorizeInternalRequest(
        new Request("https://example.test/api/sync/summaries", {
          headers: { authorization: "Bearer unknown-secret" },
        })
      ),
      { ok: false, status: 401, error: "Unauthorized" }
    );
  } finally {
    restoreEnv("SYNC_SECRET", previousSync);
    restoreEnv("CRON_SECRET", previousCron);
  }
});

test("internal requests fail clearly when no accepted secret is configured", () => {
  const previousSync = process.env.SYNC_SECRET;
  const previousCron = process.env.CRON_SECRET;

  try {
    delete process.env.SYNC_SECRET;
    delete process.env.CRON_SECRET;
    assert.deepEqual(
      authorizeInternalRequest(new Request("https://example.test/api/sync/summaries")),
      {
        ok: false,
        status: 500,
        error: "SYNC_SECRET or CRON_SECRET is not set",
      }
    );
  } finally {
    restoreEnv("SYNC_SECRET", previousSync);
    restoreEnv("CRON_SECRET", previousCron);
  }
});
