import { oakAuthorizationHeaders } from "./oakAccountClient";

type OakAuthorizedFetchOptions = {
  signal?: AbortSignal;
  authorization?: (fresh?: boolean) => Promise<Record<string, string>>;
  retryFailedMint?: boolean;
};
const mintFailed = (error: unknown, codes: readonly string[]) => error instanceof Error && codes.includes(error.message);

/** 195, 202, 420, 422: a bearer request answered 401 invalid-session gets one fresh token and one resend. The Worker rejects a stale
 *  token in resolvePrincipal before any state changes, so the resend repeats no work; a new caller's route must keep that true.
 *  A fresh mint that finds no session keeps the real 401. `retryFailedMint` (chat, 202) also retries a first mint that failed. */
export async function oakAuthorizedFetch(send: (headers: Record<string, string>) => Promise<Response>,
  { signal, authorization = oakAuthorizationHeaders, retryFailedMint = false }: OakAuthorizedFetchOptions = {}): Promise<Response> {
  const headers = await authorization().catch((error: unknown) => {
    if (retryFailedMint && mintFailed(error, ["sign-in-required", "unavailable"])) return null;
    throw error;
  });
  signal?.throwIfAborted();
  const first = headers ? await send(headers) : null;
  if (first && (!headers?.Authorization || first.status !== 401 ||
    await first.clone().json().then((body: { error?: unknown } | null) => body?.error !== "invalid-session", () => true))) return first;
  signal?.throwIfAborted();
  const fresh = await authorization(true).catch((error: unknown) => {
    if (first && mintFailed(error, ["sign-in-required"])) return null;
    throw error;
  });
  signal?.throwIfAborted();
  return fresh ? send(fresh) : first!;
}
