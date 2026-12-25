// handler.ts — concept2-connect (#1002): start and end the Concept2 Logbook
// OAuth relationship. Called from the dashboard, deployed with JWT
// verification ON (the default; do NOT use --no-verify-jwt).
//
// Actions (the contract the dashboard codes against):
//   { action: "start", weight_class: "H" | "L" } -> { ok, authorize_url }
//   { action: "disconnect", confirm: true }      -> { ok, disconnected }
// Disconnect deletes the credential, any pending state and the connection
// row. It never touches concept2_pushes: what was sent stays recorded, and
// the results stay in the Logbook (AC13).
//
// Type-only supabase-js import; index.ts is the one value import.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { captureFunctionError } from "../_shared/sentry.ts";
import { subjectFromAuthHeader } from "../_shared/jwtSubject.ts";
import { resolveBaseUrl, SCOPE, STATE_TTL_MS } from "../_shared/concept2/config.ts";
import { type CaptureFn, json, preflight, readJsonObject } from "../_shared/concept2/http.ts";

export const FN = "concept2-connect";

export const REQUIRED_ENV = ["CONCEPT2_CLIENT_ID", "CONCEPT2_OAUTH_CALLBACK_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type ServeDeps = {
  env: (key: string) => string | undefined;
  makeSupa: (url: string, serviceKey: string) => SupabaseClient;
  now?: () => number;
  capture?: CaptureFn;
  /** Test seam: the 32 state bytes. */
  randomBytes?: () => Uint8Array;
};

export async function serveRequest(req: Request, deps: ServeDeps): Promise<Response> {
  if (req.method === "OPTIONS") return preflight();
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const capture = deps.capture ?? captureFunctionError;
  const now = deps.now ?? (() => Date.now());

  // The user id comes from the verified bearer's `sub` and from nowhere else.
  const userId = subjectFromAuthHeader(req);
  if (!userId) return json({ error: "unauthorized" }, 401);

  const body = await readJsonObject(req);
  const action = body?.action;
  let weightClass: "H" | "L" | null = null;
  if (action === "start") {
    // A required choice with no default (AC14): nothing is sent unless the
    // user picked one.
    if (body?.weight_class !== "H" && body?.weight_class !== "L") {
      return json({ error: "weight_class_required" }, 400);
    }
    weightClass = body.weight_class;
  } else if (action === "disconnect") {
    // Strictly `true`: a disconnect removes the credential.
    if (body?.confirm !== true) return json({ error: "confirm_required" }, 400);
  } else {
    return json({ error: "unknown_action" }, 400);
  }

  const missing = REQUIRED_ENV.filter((k) => !deps.env(k));
  const base = resolveBaseUrl(deps.env("CONCEPT2_ENV"));
  if (missing.length || !base.ok) {
    await capture(FN, new Error(`not configured: ${[...missing, ...(base.ok ? [] : ["CONCEPT2_ENV"])].join(", ")}`), {
      userId,
      stage: "config",
    });
    return json({ error: "not_configured" }, 500);
  }

  const supa = deps.makeSupa(deps.env("SUPABASE_URL")!, deps.env("SUPABASE_SERVICE_ROLE_KEY")!);

  if (action === "start") {
    try {
      // Prune first: abandoned states otherwise accumulate for ever. A failed
      // prune is reported and does not block the connect.
      const prune = await supa
        .from("concept2_oauth_state")
        .delete()
        .lt("created_at", new Date(now() - STATE_TTL_MS).toISOString());
      if (prune.error) {
        await capture(FN, new Error(`oauth state prune failed: ${prune.error.code ?? "unknown"}`), {
          userId,
          stage: "prune",
        });
      }

      // An opaque 32-byte random token; only its SHA-256 is stored, with the
      // chosen weight class. The row makes it single-use and binds it to the
      // user (strava-connect's reasoning).
      const state = base64url(deps.randomBytes ? deps.randomBytes() : crypto.getRandomValues(new Uint8Array(32)));
      const { error } = await supa
        .from("concept2_oauth_state")
        .insert({ state_hash: await sha256Hex(state), user_id: userId, weight_class: weightClass });
      if (error) throw new Error(`oauth state insert failed: ${error.code ?? "unknown"}`);

      const authorize = new URL(`${base.base}/oauth/authorize`);
      authorize.searchParams.set("client_id", deps.env("CONCEPT2_CLIENT_ID")!);
      authorize.searchParams.set("scope", SCOPE);
      authorize.searchParams.set("response_type", "code");
      authorize.searchParams.set("redirect_uri", deps.env("CONCEPT2_OAUTH_CALLBACK_URL")!);
      authorize.searchParams.set("state", state);
      // The state travels in the URL but is never logged or reported.
      return json({ ok: true, authorize_url: authorize.toString() });
    } catch (e) {
      await capture(FN, e, { userId, stage: "start" });
      return json({ error: "start_failed" }, 502);
    }
  }

  // disconnect. Idempotent: deleting rows that are not there succeeds.
  try {
    for (const table of ["concept2_tokens", "concept2_oauth_state", "concept2_connections"]) {
      const { error } = await supa.from(table).delete().eq("user_id", userId);
      if (error) throw new Error(`${table} delete failed: ${error.code ?? "unknown"}`);
    }
    return json({ ok: true, disconnected: true });
  } catch (e) {
    await capture(FN, e, { userId, stage: "disconnect" });
    return json({ error: "disconnect_failed" }, 502);
  }
}
