// tokens.ts — a live Concept2 access token for one user (#1002).
//
// The same semantics as supabase/functions/strava-import/tokens.ts, which
// explains them at length; read it first. In short:
//   * A refresh may rotate the refresh token, so the rotation is STORED before
//     the new access token is used, by a compare-and-swap on the refresh token
//     that was presented (`where user_id = $1 and refresh_token = $presented`).
//     A worker that loses the swap uses the winner's stored token instead.
//   * One invalid_grant is what a lost race looks like, so the row is re-read
//     and the refresh tried once more. Only a second consecutive invalid_grant
//     is a revocation: the row is removed and the result is auth_failed.
//   * Anything else (invalid_request or any other error code, a 5xx, a
//     timeout, a network failure) leaves the row as it is and returns
//     refresh_failed. Deleting a credential is reserved for invalid_grant.
// Added here: `force`, so concept2-push can refresh once after a 401 on a
// token that looked fresh.
import { C2AuthError, type C2Tokens } from "./client.ts";
import { EXPIRY_SKEW_S } from "./config.ts";

export type StoredTokens = {
  access_token: string;
  refresh_token: string;
  /** ISO timestamptz as PostgREST returns it. */
  expires_at: string;
  scope: string;
};

export type RotatedTokens = { access_token: string; refresh_token: string; expires_at: string };

export type TokenStore = {
  read(userId: string): Promise<StoredTokens | null>;
  /**
   * Compare-and-swap. MUST write only when the stored refresh_token still
   * equals `expectedRefreshToken`, and MUST return false (not throw) when it
   * does not.
   */
  rotate(userId: string, expectedRefreshToken: string, next: RotatedTokens): Promise<boolean>;
  remove(userId: string): Promise<void>;
};

export type RefreshFn = (refreshToken: string) => Promise<C2Tokens>;

export type TokenResult =
  | { status: "ok"; accessToken: string; rotated: boolean }
  | { status: "not_connected" }
  | { status: "auth_failed" }
  | { status: "refresh_failed" };

export function isFresh(stored: StoredTokens, nowMs: number, skewS = EXPIRY_SKEW_S): boolean {
  const expiry = Date.parse(stored.expires_at);
  if (!Number.isFinite(expiry)) return false; // unparseable -> refresh, never assume valid
  return expiry > nowMs + skewS * 1000;
}

export async function getFreshAccessToken(
  store: TokenStore,
  refresh: RefreshFn,
  userId: string,
  nowMs: number,
  opts: { force?: boolean } = {},
): Promise<TokenResult> {
  const stored = await store.read(userId);
  if (!stored) return { status: "not_connected" };
  if (!opts.force && isFresh(stored, nowMs)) {
    return { status: "ok", accessToken: stored.access_token, rotated: false };
  }

  let presented = stored.refresh_token;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let fresh: C2Tokens;
    try {
      fresh = await refresh(presented);
    } catch (e) {
      if (!(e instanceof C2AuthError) || e.code !== "invalid_grant") return { status: "refresh_failed" };
      if (attempt === 2) {
        await store.remove(userId);
        return { status: "auth_failed" };
      }
      const reread = await store.read(userId);
      if (!reread) return { status: "not_connected" };
      // Retried even when unchanged: two consecutive refusals on a freshly
      // read token is the evidence required before removing the connection.
      presented = reread.refresh_token;
      continue;
    }

    const wrote = await store.rotate(userId, presented, {
      access_token: fresh.access_token,
      refresh_token: fresh.refresh_token,
      expires_at: fresh.expires_at,
    });
    if (wrote) return { status: "ok", accessToken: fresh.access_token, rotated: true };

    // CAS lost: another worker rotated first. Use what is stored now.
    const winner = await store.read(userId);
    if (!winner) return { status: "not_connected" };
    return { status: "ok", accessToken: winner.access_token, rotated: false };
  }
  return { status: "auth_failed" };
}
