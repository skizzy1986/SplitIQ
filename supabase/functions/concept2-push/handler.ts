// handler.ts — concept2-push (#1002): send one live erg session to the
// Concept2 Logbook, on the user's tap, once.
//
// Type-only supabase-js import (see strava-activity/handler.ts): test.ts
// drives this with a structural fake; index.ts is the one value import.
//
// Every domain outcome is HTTP 200 with a `status`, because functions.invoke
// turns any non-2xx into an error whose body is awkward to read (the reason
// strava-activity gives, citing Context7 /supabase/supabase-js).
//
// THE SEND-ONCE RULE. Nothing is sent without a claim from
// concept2_claim_push (migration 035): one atomic statement that takes a
// session with no push row, a failed one, or a stale 'sending' one, and
// refuses a 'sent' row (AC5) or a live claim (AC9). Every final write is
// filtered on the claim_id it returned, so a claim that has been superseded
// writes nothing. A timeout or network failure is recorded as failed, never
// sent: Concept2 may or may not have the result, and a retry that it already
// has comes back 409, which is recorded as sent (duplicate).
//
// THE USER. Only from the verified JWT's `sub`; the session is read through
// sessions_no_strava filtered on that id, so another user's session reads as
// not_found (AC11, AC12).
//
// SENTRY. { userId, stage, status } only: never a token, a code, a payload
// value or a response body. A rejected result reports nothing of the fields.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { captureFunctionError } from "../_shared/sentry.ts";
import { subjectFromAuthHeader } from "../_shared/jwtSubject.ts";
import { type FetchFn, type PostOutcome, postResult, refresh as refreshTokens } from "../_shared/concept2/client.ts";
import { LEASE_S, resolveBaseUrl } from "../_shared/concept2/config.ts";
import { type CaptureFn, json, preflight, readJsonObject } from "../_shared/concept2/http.ts";
import {
  buildResultPayload,
  checkEligibility,
  isValidTimeZone,
  parseDurationTenths,
  resolveWorkoutDate,
  type SessionRow,
  type WeightClass,
} from "../_shared/concept2/mapper.ts";
import { createConcept2TokenStore } from "../_shared/concept2/store.ts";
import { getFreshAccessToken, type TokenStore } from "../_shared/concept2/tokens.ts";

export const FN = "concept2-push";

export const REQUIRED_ENV = ["CONCEPT2_CLIENT_ID", "CONCEPT2_CLIENT_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];

export const SESSION_COLUMNS = "id, user_id, date, label, duration, distance_m, type, source, status, created_at";

export type RefusedReason = "not_found" | "not_eligible" | "no_distance" | "duration_unparseable" | "date_unparseable";
export type FailedReason = "timeout" | "network" | "upstream" | "rate_limited" | "rejected";

export type PushResponse =
  | { status: "sent"; result_id: number | null; duplicate: boolean; already_sent: boolean }
  | { status: "refused"; reason: RefusedReason }
  | { status: "in_flight" }
  | { status: "not_connected" }
  | { status: "reconnect_required" }
  | { status: "failed"; reason: FailedReason; retryable: boolean; fields?: string[] };

export type PushDeps = {
  supa: SupabaseClient;
  base: string;
  clientId: string;
  clientSecret: string;
  fetch?: FetchFn;
  now?: () => number;
  capture?: CaptureFn;
  /** Default: the concept2_tokens store over `supa`. */
  store?: TokenStore;
};

const ok200 = (body: PushResponse) => ({ httpStatus: 200, body });

export async function handlePush(
  deps: PushDeps,
  userId: string,
  sessionId: number,
  timeZone: string,
): Promise<{ httpStatus: number; body: PushResponse | { error: string } }> {
  const { supa } = deps;
  const now = deps.now ?? (() => Date.now());
  const captureFn = deps.capture ?? captureFunctionError;
  const capture = (err: unknown, stage: string, status?: number) =>
    captureFn(FN, err, status == null ? { userId, stage } : { userId, stage, status });
  const iso = () => new Date(now()).toISOString();

  let claimId: string | null = null;

  // Final writes, each fenced on this request's claim. A failed write is
  // reported and does not change the answer: a 'sending' row left behind
  // reads as failed once its lease runs out, and a retry of a result Concept2
  // already holds comes back 409 and is recorded as sent.
  const finalWrite = async (patch: Record<string, unknown>, stage: string) => {
    const { error } = await supa
      .from("concept2_pushes")
      .update({ ...patch, updated_at: iso() })
      .eq("session_id", sessionId)
      .eq("claim_id", claimId);
    if (error) await capture(new Error(`concept2_pushes write failed: ${error.code ?? "unknown"}`), stage);
  };
  const markFailed = (code: string) => finalWrite({ status: "failed", last_error_code: code }, "mark_failed");
  const markSent = (id: number | null, duplicate: boolean) =>
    finalWrite(
      { status: "sent", sent_at: iso(), c2_result_id: id, duplicate, last_error_code: null },
      "mark_sent",
    );

  // The grant is refused or gone: flag the connection, release the claim so
  // the session reads "Not sent", and ask the user to reconnect (AC8).
  const reconnect = async () => {
    const flag = await supa
      .from("concept2_connections")
      .update({ needs_reconnect: true, updated_at: iso() })
      .eq("user_id", userId);
    if (flag.error) await capture(new Error(`concept2_connections flag failed: ${flag.error.code ?? "unknown"}`), "reconnect");
    const del = await supa.from("concept2_pushes").delete().eq("session_id", sessionId).eq("claim_id", claimId);
    if (del.error) await capture(new Error(`concept2_pushes release failed: ${del.error.code ?? "unknown"}`), "reconnect");
    return ok200({ status: "reconnect_required" });
  };

  const failed = async (reason: FailedReason, retryable: boolean, fields?: string[]) => {
    await markFailed(reason);
    return ok200(fields ? { status: "failed", reason, retryable, fields } : { status: "failed", reason, retryable });
  };

  try {
    // 4. The connection.
    const conn = await supa
      .from("concept2_connections")
      .select("weight_class, needs_reconnect")
      .eq("user_id", userId)
      .maybeSingle();
    if (conn.error) throw new Error(`concept2_connections read failed: ${conn.error.code ?? "unknown"}`);
    const connection = conn.data as { weight_class: WeightClass; needs_reconnect: boolean } | null;
    if (!connection) return ok200({ status: "not_connected" });
    if (connection.needs_reconnect) return ok200({ status: "reconnect_required" });

    // 5. The session, this user's only, through sessions_no_strava.
    const sess = await supa
      .from("sessions_no_strava")
      .select(SESSION_COLUMNS)
      .eq("id", sessionId)
      .eq("user_id", userId)
      .maybeSingle();
    if (sess.error) throw new Error(`sessions_no_strava read failed: ${sess.error.code ?? "unknown"}`);
    const row = sess.data as SessionRow | null;
    if (!row) return ok200({ status: "refused", reason: "not_found" });

    // 6. Eligibility and the date. A refusal claims nothing and sends nothing.
    const eligible = checkEligibility(row);
    if (eligible !== "ok") return ok200({ status: "refused", reason: eligible });
    const when = resolveWorkoutDate({ date: row.date, label: row.label, created_at: row.created_at }, timeZone);
    if (!when.ok) return ok200({ status: "refused", reason: when.reason });
    const payload = buildResultPayload({
      date: when.date,
      timezone: timeZone,
      distance: row.distance_m as number,
      timeTenths: parseDurationTenths(row.duration)!,
      weightClass: connection.weight_class,
    });

    // 7. The claim.
    const claim = await supa.rpc("concept2_claim_push", {
      p_user_id: userId,
      p_session_id: sessionId,
      p_lease_seconds: LEASE_S,
    });
    if (claim.error) throw new Error(`concept2_claim_push failed: ${claim.error.code ?? "unknown"}`);
    const outcome = claim.data as { outcome?: string; claim_id?: string; c2_result_id?: unknown; duplicate?: unknown };
    if (outcome?.outcome === "sent") {
      const id = outcome.c2_result_id;
      return ok200({
        status: "sent",
        result_id: typeof id === "number" && Number.isSafeInteger(id) ? id : null,
        duplicate: outcome.duplicate === true,
        already_sent: true,
      });
    }
    if (outcome?.outcome !== "claimed" || typeof outcome.claim_id !== "string") {
      return ok200({ status: "in_flight" });
    }
    claimId = outcome.claim_id;

    // 8. A live token. A refusal means reconnect; a transient failure is a
    //    retryable failure and the credential stays.
    const store = deps.store ?? createConcept2TokenStore(supa, now);
    const refreshFn = (rt: string) =>
      refreshTokens(deps.base, deps.clientId, deps.clientSecret, rt, { fetch: deps.fetch, now });
    let token = await getFreshAccessToken(store, refreshFn, userId, now());
    if (token.status === "auth_failed" || token.status === "not_connected") return await reconnect();
    if (token.status === "refresh_failed") {
      await capture(new Error("concept2 token refresh failed"), "token");
      return await failed("upstream", true);
    }

    // 9. The POST. One forced refresh and one retry after a 401.
    let posted: PostOutcome = await postResult(deps.base, token.accessToken, payload, { fetch: deps.fetch });
    if (posted.kind === "unauthorized") {
      token = await getFreshAccessToken(store, refreshFn, userId, now(), { force: true });
      if (token.status === "auth_failed" || token.status === "not_connected") return await reconnect();
      if (token.status === "refresh_failed") {
        await capture(new Error("concept2 token refresh failed"), "token");
        return await failed("upstream", true);
      }
      posted = await postResult(deps.base, token.accessToken, payload, { fetch: deps.fetch });
      if (posted.kind === "unauthorized") return await reconnect();
    }

    switch (posted.kind) {
      case "created":
        await markSent(posted.id, false);
        return ok200({ status: "sent", result_id: posted.id, duplicate: false, already_sent: false });
      case "duplicate":
        await markSent(null, true);
        return ok200({ status: "sent", result_id: null, duplicate: true, already_sent: false });
      case "forbidden":
        // The token is not allowed to write results: only a reconnect fixes
        // it. Reported, because it should not happen with results:write.
        await capture(new Error("concept2 result post forbidden: HTTP 403"), "post", 403);
        return await reconnect();
      case "rejected":
        await capture(new Error(`concept2 result rejected: HTTP ${posted.status}`), "post", posted.status);
        return await failed("rejected", false, posted.fields);
      case "rate_limited":
        return await failed("rate_limited", true);
      case "upstream":
        await capture(new Error(`concept2 result post failed: HTTP ${posted.status}`), "post", posted.status);
        return await failed("upstream", posted.status >= 500);
      case "timeout":
        return await failed("timeout", true);
      case "network":
        return await failed("network", true);
    }
    return await failed("upstream", true);
  } catch (e) {
    // 10. Unexpected: the claim, if taken, is marked failed so it can be retried.
    if (claimId) await markFailed("unexpected");
    await capture(e, "unexpected");
    return { httpStatus: 502, body: { error: "push_failed" } };
  }
}

/** `session_id` as a positive safe-integer JSON number, or null. */
export function parseSessionId(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}

export type ServeDeps = {
  env: (key: string) => string | undefined;
  makeSupa: (url: string, serviceKey: string) => SupabaseClient;
  fetch?: FetchFn;
  now?: () => number;
  capture?: CaptureFn;
  store?: TokenStore;
};

export async function serveRequest(req: Request, deps: ServeDeps): Promise<Response> {
  if (req.method === "OPTIONS") return preflight();
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const capture = deps.capture ?? captureFunctionError;

  // 1. From the verified bearer's `sub`, never the body. Safe only because the
  //    function is deployed with JWT verification ON (_shared/jwtSubject.ts).
  const userId = subjectFromAuthHeader(req);
  if (!userId) return json({ error: "unauthorized" }, 401);

  // 2. The body: a session id and the device's IANA time zone. Nothing else
  //    is read from it.
  const body = await readJsonObject(req);
  const sessionId = parseSessionId(body?.session_id);
  const timeZone = body?.timezone;
  if (sessionId == null || !isValidTimeZone(timeZone)) return json({ error: "bad_request" }, 400);

  // 3. Configuration.
  const missing = REQUIRED_ENV.filter((k) => !deps.env(k));
  const base = resolveBaseUrl(deps.env("CONCEPT2_ENV"));
  if (missing.length || !base.ok) {
    await capture(FN, new Error(`not configured: ${[...missing, ...(base.ok ? [] : ["CONCEPT2_ENV"])].join(", ")}`), {
      userId,
      stage: "config",
    });
    return json({ error: "not_configured" }, 500);
  }

  const result = await handlePush(
    {
      supa: deps.makeSupa(deps.env("SUPABASE_URL")!, deps.env("SUPABASE_SERVICE_ROLE_KEY")!),
      base: base.base,
      clientId: deps.env("CONCEPT2_CLIENT_ID")!,
      clientSecret: deps.env("CONCEPT2_CLIENT_SECRET")!,
      fetch: deps.fetch,
      now: deps.now,
      capture: deps.capture,
      store: deps.store,
    },
    userId,
    sessionId,
    timeZone,
  );
  return json(result.body, result.httpStatus);
}
