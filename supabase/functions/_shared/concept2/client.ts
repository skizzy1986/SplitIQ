// client.ts — every HTTP call to the Concept2 Logbook (#1002), and nothing
// else. fetch is injected; no Supabase import and no environment reads.
//
// SECRET DISCIPLINE, as in strava-import/client.ts: no thrown error, no
// message and no returned field ever carries an access token, refresh token,
// client secret, authorization code or a response body. Errors carry a status
// and a bounded code. A rejected result reports the names of the fields
// Concept2 objected to, never their values.
//
// UNVERIFIED Concept2 details (checked on log-dev before rollout): the token
// error codes, the 201 envelope (`data.id` or `id`), and whether a 409
// duplicate carries an id. Everything below reads them defensively.
import { HTTP_TIMEOUT_MS, SCOPE } from "./config.ts";

export type FetchFn = typeof fetch;
export type ClientOpts = { fetch?: FetchFn; now?: () => number };

export type C2Tokens = {
  access_token: string;
  refresh_token: string;
  /** ISO timestamptz. */
  expires_at: string;
  scope: string | null;
};

/**
 * Concept2 refused the grant itself: invalid_grant only, the OAuth 2.0 code
 * for a revoked, expired or already-used grant. invalid_request (and every
 * other error code) says the request was malformed, not that the user's
 * credential is dead, so it is a C2HttpError: tokens.ts would otherwise
 * delete a working credential over it.
 */
export class C2AuthError extends Error {
  code: "invalid_grant";
  constructor(code: "invalid_grant") {
    super(`concept2 auth rejected: ${code}`);
    this.name = "C2AuthError";
    this.code = code;
  }
}

export class C2HttpError extends Error {
  status: number;
  constructor(status: number, what: string) {
    super(`concept2 ${what} failed: HTTP ${status}`);
    this.name = "C2HttpError";
    this.status = status;
  }
}

export type PostOutcome =
  | { kind: "created"; id: number | null }
  | { kind: "duplicate" }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "rejected"; status: 400 | 422; fields: string[] }
  | { kind: "rate_limited" }
  | { kind: "upstream"; status: number }
  | { kind: "timeout" }
  | { kind: "network" };

const isObject = (v: unknown): v is Record<string, unknown> =>
  v != null && typeof v === "object" && !Array.isArray(v);

/** Parse without throwing: a non-JSON error page must not mask the status. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Expected non-event: an HTML error page or an empty body.
    return null;
  }
}

/** AbortSignal.timeout rejects with a DOMException named TimeoutError. */
function isTimeout(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
}

async function postToken(
  base: string,
  form: Record<string, string>,
  what: "token exchange" | "token refresh",
  opts: ClientOpts,
): Promise<C2Tokens> {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? (() => Date.now());
  const res = await doFetch(`${base}/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  const body = parseJson(await res.text());

  if (!res.ok) {
    const code = isObject(body) ? body.error : undefined;
    if ((res.status === 400 || res.status === 401) && code === "invalid_grant") {
      throw new C2AuthError(code);
    }
    throw new C2HttpError(res.status, what);
  }

  const access = isObject(body) ? body.access_token : undefined;
  const refresh = isObject(body) ? body.refresh_token : undefined;
  if (typeof access !== "string" || !access || typeof refresh !== "string" || !refresh) {
    throw new C2HttpError(res.status, `${what} (no tokens in response)`);
  }
  // expires_in (seconds) is the OAuth 2.0 field; an absolute expires_at
  // (unix seconds) is accepted too. Neither: treat the token as already stale,
  // never assume it is valid.
  const expiresIn = (body as Record<string, unknown>).expires_in;
  const expiresAt = (body as Record<string, unknown>).expires_at;
  const expiryMs = typeof expiresIn === "number" && Number.isFinite(expiresIn)
    ? now() + expiresIn * 1000
    : typeof expiresAt === "number" && Number.isFinite(expiresAt)
    ? expiresAt * 1000
    : now();
  const scope = (body as Record<string, unknown>).scope;
  return {
    access_token: access,
    refresh_token: refresh,
    expires_at: new Date(expiryMs).toISOString(),
    scope: typeof scope === "string" ? scope : null,
  };
}

/** One-time exchange of an authorization code. Called only by the OAuth callback. */
export function exchangeCode(
  base: string,
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  opts: ClientOpts = {},
): Promise<C2Tokens> {
  return postToken(base, {
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    scope: SCOPE,
  }, "token exchange", opts);
}

/** Refresh. The response may carry a new refresh token; tokens.ts stores it before use. */
export function refresh(
  base: string,
  clientId: string,
  clientSecret: string,
  refreshToken: string,
  opts: ClientOpts = {},
): Promise<C2Tokens> {
  return postToken(base, {
    grant_type: "refresh_token",
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    scope: SCOPE,
  }, "token refresh", opts);
}

/** POST one result. Never throws: every outcome is a tagged value. */
export async function postResult(
  base: string,
  accessToken: string,
  payload: unknown,
  opts: ClientOpts = {},
): Promise<PostOutcome> {
  const doFetch = opts.fetch ?? fetch;
  let status: number;
  let body: unknown;
  try {
    const res = await doFetch(`${base}/api/users/me/results`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.c2logbook.v1+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    status = res.status;
    body = parseJson(await res.text());
  } catch (e) {
    return isTimeout(e) ? { kind: "timeout" } : { kind: "network" };
  }

  if (status >= 200 && status < 300) {
    const data = isObject(body) && isObject(body.data) ? body.data : null;
    const raw = data?.id ?? (isObject(body) ? body.id : undefined);
    return { kind: "created", id: typeof raw === "number" && Number.isSafeInteger(raw) ? raw : null };
  }
  if (status === 409) return { kind: "duplicate" };
  if (status === 401) return { kind: "unauthorized" };
  // 403: the token is accepted but not allowed to write results (scope
  // withdrawn, account changed). Only a fresh consent fixes it.
  if (status === 403) return { kind: "forbidden" };
  if (status === 400 || status === 422) {
    const errors = isObject(body) ? body.errors : undefined;
    return { kind: "rejected", status, fields: isObject(errors) ? Object.keys(errors) : [] };
  }
  if (status === 429) return { kind: "rate_limited" };
  return { kind: "upstream", status };
}
