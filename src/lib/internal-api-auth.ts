type InternalAuthOptions = {
  queryParam?: string;
  secretNames?: string[];
};

type InternalAuthResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

function configuredSecrets(secretNames: string[]) {
  return secretNames
    .map((name) => process.env[name]?.trim())
    .filter((value): value is string => Boolean(value));
}

export function authorizeInternalRequest(
  request: Request,
  { queryParam = "token", secretNames = ["SYNC_SECRET", "CRON_SECRET"] }: InternalAuthOptions = {}
): InternalAuthResult {
  const secrets = configuredSecrets(secretNames);

  if (secrets.length === 0) {
    return { ok: false, status: 500, error: `${secretNames.join(" or ")} is not set` };
  }

  const { searchParams } = new URL(request.url);
  const token = searchParams.get(queryParam);
  const authorization = request.headers.get("authorization");
  const isAuthorized = secrets.some(
    (secret) => authorization === `Bearer ${secret}` || token === secret
  );

  return isAuthorized ? { ok: true } : { ok: false, status: 401, error: "Unauthorized" };
}
