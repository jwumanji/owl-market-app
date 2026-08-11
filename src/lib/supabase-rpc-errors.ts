export type PostgrestErrorLike = {
  code?: string | null;
  message?: string | null;
};

/**
 * PostgREST reports a newly deployed-but-not-yet-migrated RPC as PGRST202.
 * Keep this check narrow so callers only use their compatibility fallback for
 * the function they attempted, rather than hiding permission or SQL failures.
 */
export function isMissingPostgrestRpcError(
  error: PostgrestErrorLike | null | undefined,
  rpcName: string
) {
  const message = error?.message?.toLowerCase() ?? "";
  const normalizedRpcName = rpcName.trim().toLowerCase();
  const mentionsAttemptedRpc = normalizedRpcName.length > 0
    && message.includes(normalizedRpcName);

  return mentionsAttemptedRpc && (
    error?.code === "PGRST202" || (
      message.includes("could not find the function") &&
      message.includes("schema cache")
    )
  );
}
