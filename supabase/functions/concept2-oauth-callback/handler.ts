// handler.ts — concept2-oauth-callback (#1002): the redirect target Concept2
// sends the browser back to.
//
// Deployed with --no-verify-jwt: the redirect is a plain browser navigation
// carrying no session JWT. That makes it public, and it follows
// strava-oauth-callback's three rules for the same reasons (read its header):
//   1. ALWAYS 302 to CONCEPT2_APP_REDIRECT_URL, NEVER A BODY: no echo of
//      `code` or `state`. Without that URL there is nowhere safe to send the
//      browser, so 404 (reported).
//   2. FAILED VALIDATION IS NOT AN ERROR: a bad, expired or used state, a
//      malformed code, a denied consent and a refused code exchange are
//      ordinary traffic and are not reported to Sentry. Sentry hears about a
//      configuration fault, an exchange 5xx or network failure, a database
//      failure and anything unexpected.
//   3. THE REDIRECT TARGET IS ALWAYS THE CONFIGURED URL, never a value from
//      the request.
// The user is whoever the redeemed state row names, never anything in the
// request.
//
// Outcome on the app URL: ?concept2=connected, or ?concept2=error&reason=
// method | denied | state | code | exchange | server.
//
// Type-only supabase-js import; index.ts is the one value import.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { captureFunctionError } from "../_shared/sentry.ts";
import { C2AuthError, type C2Tokens, C2HttpError, exchangeCode, type FetchFn } from "../_shared/concept2/client.ts";
import { resolveBaseUrl, SCOPE, STATE_TTL_MS } from "../_shared/concept2/config.ts";
import type { CaptureFn } from "../_shared/concept2/http.ts";

export const FN = "concept2-oauth-callback";

export const REQUIRED_ENV = [
  "CONCEPT2_CLIENT_ID",
  "CONCEPT2_CLIENT_SECRET",
  "CONCEPT2_OAUTH_CALLBACK_URL",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

// base64url of 32 bytes is exactly 43 characters; anything else was not
// minted by concept2-connect.
export const STATE_RE = /^[A-Za-z0-9_-]{43}$/;
// The code format is unverified, so the filter is wide but bounded.
export const CODE_RE = /^[A-Za-z0-9._~+/=-]{8,2048}$/;

export type CallbackDeps = {
  env: (key: string) => string | undefined;
  makeSupa: (url: string, serviceKey: string) => SupabaseClient;
  fetch?: FetchFn;
  now?: () => number;
  capture?: CaptureFn;
};

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleCallback(req: Request, deps: CallbackDeps): Promise<Response> {
  const capture = deps.capture ?? captureFunctionError;
  const now = deps.now ?? (() => Date.now());
  const appUrl = deps.env("CONCEPT2_APP_REDIRECT_URL");
  if (!appUrl) {
    await capture(FN, new Error("missing env: CONCEPT2_APP_REDIRECT_URL"), { stage: "config" });
    return new Response(null, { status: 404 });
  }

  const redirect = (params: Record<string, string>): Response => {
    const to = new URL(appUrl);
    for (const [k, v] of Object.entries(params)) to.searchParams.set(k, v);
    return new Response(null, { status: 302, headers: { Location: to.toString(), "Cache-Control": "no-store" } });
  };
  const fail = (reason: string) => redirect({ concept2: "error", reason });

  if (req.method !== "GET") return fail("method");

  const url = new URL(req.url);
  if (url.searchParams.get("error")) return fail("denied");

  // Shape first: one regex each, no crypto, no database, no Sentry.
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!state || !STATE_RE.test(state)) return fail("state");
  if (!code || !CODE_RE.test(code)) return fail("code");

  const missing = REQUIRED_ENV.filter((k) => !deps.env(k));
  const base = resolveBaseUrl(deps.env("CONCEPT2_ENV"));
  if (missing.length || !base.ok) {
    await capture(FN, new Error(`not configured: ${[...missing, ...(base.ok ? [] : ["CONCEPT2_ENV"])].join(", ")}`), {
      stage: "config",
    });
    return fail("server");
  }

  try {
    const supa = deps.makeSupa(deps.env("SUPABASE_URL")!, deps.env("SUPABASE_SERVICE_ROLE_KEY")!);

    // ONE atomic UPDATE ... WHERE redeemed_at IS NULL RETURNING, never
    // check-then-set: of two concurrent callbacks exactly one gets the row.
    const { data: redeemed, error: redeemErr } = await supa
      .from("concept2_oauth_state")
      .update({ redeemed_at: new Date(now()).toISOString() })
      .eq("state_hash", await sha256Hex(state))
      .is("redeemed_at", null)
      .gt("created_at", new Date(now() - STATE_TTL_MS).toISOString())
      .select("user_id, weight_class");
    if (redeemErr) {
      await capture(FN, new Error(`state redeem failed: ${redeemErr.code ?? "unknown"}`), { stage: "redeem" });
      return fail("server");
    }
    // Zero rows: expired, unknown or used. Not reported (rule 2).
    if (!Array.isArray(redeemed) || redeemed.length !== 1) return fail("state");
    const { user_id: userId, weight_class: weightClass } = redeemed[0] as { user_id: string; weight_class: string };

    let tokens: C2Tokens;
    try {
      tokens = await exchangeCode(
        base.base,
        deps.env("CONCEPT2_CLIENT_ID")!,
        deps.env("CONCEPT2_CLIENT_SECRET")!,
        code,
        deps.env("CONCEPT2_OAUTH_CALLBACK_URL")!,
        { fetch: deps.fetch, now },
      );
    } catch (e) {
      // A dead or replayed code is client-side and quiet; a 5xx, a timeout or
      // a network failure is an upstream fault worth an issue.
      if (e instanceof C2AuthError) return fail("exchange");
      if (e instanceof C2HttpError && e.status < 500) return fail("exchange");
      const status = e instanceof C2HttpError ? e.status : undefined;
      await capture(FN, new Error(`token exchange failed: ${e instanceof Error ? e.name : typeof e}`), {
        userId,
        stage: "exchange",
        status,
      });
      return fail("exchange");
    }

    const nowISO = new Date(now()).toISOString();
    const tok = await supa.from("concept2_tokens").upsert({
      user_id: userId,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: tokens.expires_at,
      scope: tokens.scope ?? SCOPE,
      updated_at: nowISO,
    }, { onConflict: "user_id" });
    if (tok.error) {
      await capture(FN, new Error(`tokens upsert failed: ${tok.error.code ?? "unknown"}`), { userId, stage: "tokens" });
      return fail("server");
    }

    const conn = await supa.from("concept2_connections").upsert({
      user_id: userId,
      weight_class: weightClass,
      connected_at: nowISO,
      needs_reconnect: false,
      updated_at: nowISO,
    }, { onConflict: "user_id" });
    if (conn.error) {
      await capture(FN, new Error(`connection upsert failed: ${conn.error.code ?? "unknown"}`), {
        userId,
        stage: "connection",
      });
      return fail("server");
    }

    return redirect({ concept2: "connected" });
  } catch (e) {
    await capture(FN, e, { stage: "callback" });
    return fail("server");
  }
}
