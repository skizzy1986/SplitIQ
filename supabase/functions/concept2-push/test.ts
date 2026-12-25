// concept2-push test suite (#1002). Same hand-rolled harness as
// strava-import/test.ts, run the same way (from supabase/functions):
//
//   deno run --allow-env concept2-push/test.ts
//
// The real handler, mapper, client and token logic run; the database is the
// structural fake in _shared/concept2/testkit.ts (with migration 035's claim
// modelled) and Concept2 is a scripted fetch. No network, no database, no
// wall clock. Every id and value is invented.
import { harness, silenceSentry } from "../strava-import/testkit.ts";
import { bearer, captureSink, makeDb, makeFetch, type Reply, type Row, tokenOk } from "../_shared/concept2/testkit.ts";
import { serveRequest } from "./handler.ts";

const { check, finish } = harness();
const restoreSentry = silenceSentry();

const USER = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const SID = 4242;
const OTHER_SID = 5151;
const TZ = "Australia/Perth";
const NOW = Date.parse("2026-12-20T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const ENV: Record<string, string> = {
  CONCEPT2_CLIENT_ID: "cid",
  CONCEPT2_CLIENT_SECRET: "c2-SECRET-client",
  SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "svc",
};

const session = (over: Row = {}): Row => ({
  id: SID,
  user_id: USER,
  date: "12/20/26",
  label: "PM5 06:30",
  duration: "07:30",
  distance_m: 2000,
  type: "erg",
  source: "bluetooth",
  status: "logged",
  created_at: "2026-12-19T22:40:00Z",
  ...over,
});
const tokensRow = (over: Row = {}): Row => ({
  user_id: USER,
  access_token: "c2-SECRET-access-0",
  refresh_token: "c2-SECRET-refresh-0",
  expires_at: iso(NOW + 3600_000),
  scope: "results:write",
  ...over,
});

type Setup = {
  connection?: Row | null;
  sessions?: Row[];
  tokens?: Row | null;
  pushes?: Row[];
  token?: Reply[];
  results?: Reply[];
  env?: Record<string, string | undefined>;
  fail?: Record<string, string>;
};

function setup(s: Setup = {}) {
  const db = makeDb({
    now: () => NOW,
    fail: s.fail,
    tables: {
      concept2_connections: s.connection === null
        ? []
        : [{ user_id: USER, weight_class: "L", connected_at: iso(NOW - 86400_000), needs_reconnect: false, ...s.connection }],
      sessions_no_strava: s.sessions ?? [session(), session({ id: OTHER_SID, user_id: OTHER })],
      concept2_tokens: s.tokens === null ? [] : [s.tokens ?? tokensRow()],
      concept2_pushes: s.pushes ?? [],
    },
  });
  const net = makeFetch({ token: s.token, results: s.results });
  const sink = captureSink();
  const env = { ...ENV, ...s.env };
  const run = async (body: unknown = { session_id: SID, timezone: TZ }, auth: string | null = bearer(USER), method = "POST") => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (auth) headers.authorization = auth;
    const req = new Request("https://fn.example/concept2-push", {
      method,
      headers,
      body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    });
    const res = await serveRequest(req, {
      env: (k) => env[k],
      makeSupa: () => db.supa as never,
      fetch: net.fetch,
      now: () => NOW,
      capture: sink.capture,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // The preflight answers plain "ok".
    }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  const push = () => db.rowsOf("concept2_pushes").find((r) => r.session_id === SID);
  const rpcs = () => db.log.filter((c) => c.op === "rpc");
  return { db, net, sink, run, push, rpcs };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------
console.log("\nCP-01 the HTTP shell");
// ---------------------------------------------------------------------------
{
  const t = setup();
  const pre = await t.run(undefined, null, "OPTIONS");
  check("CP-01 OPTIONS answers with the CORS headers (sentry-trace, baggage)",
    pre.status === 200 &&
      pre.headers.get("access-control-allow-headers") ===
        "authorization, x-client-info, apikey, content-type, sentry-trace, baggage" &&
      pre.headers.get("access-control-allow-origin") === "*" &&
      pre.headers.get("access-control-allow-methods") === "POST, OPTIONS");
  check("CP-01 GET is 405", (await t.run(undefined, bearer(USER), "GET")).status === 405);
  const noAuth = await t.run(undefined, null);
  check("CP-01 no bearer -> 401 unauthorized", noAuth.status === 401 && same(noAuth.body, { error: "unauthorized" }));
  check("CP-01 a bearer whose sub is not a uuid -> 401", (await t.run(undefined, bearer("not-a-user"))).status === 401);
  for (
    const bad of [
      "not json",
      {},
      { session_id: "4242", timezone: TZ },
      { session_id: 0, timezone: TZ },
      { session_id: 1.5, timezone: TZ },
      { session_id: SID },
      { session_id: SID, timezone: "Mars/Olympus" },
    ]
  ) {
    const r = await t.run(bad);
    check(`CP-01 body ${JSON.stringify(bad)} -> 400 bad_request`, r.status === 400 && same(r.body, { error: "bad_request" }));
  }
  check("CP-01 nothing above touched the database or Concept2", t.db.log.length === 0 && t.net.calls.length === 0);

  const m = setup({ env: { CONCEPT2_CLIENT_SECRET: undefined } });
  const r = await m.run();
  check("CP-01 missing env -> 500 not_configured, reported by name only",
    r.status === 500 && same(r.body, { error: "not_configured" }) &&
      m.sink.captured[0]?.message === "not configured: CONCEPT2_CLIENT_SECRET", m.sink.captured);
  const bad = setup({ env: { CONCEPT2_ENV: "https://evil.example" } });
  check("CP-01 CONCEPT2_ENV not dev|production -> 500 not_configured", (await bad.run()).status === 500);
  const prod = setup({ env: { CONCEPT2_ENV: "production" }, results: [{ status: 201, body: { data: { id: 1 } } }] });
  await prod.run();
  check("CP-01 CONCEPT2_ENV=production posts to log.concept2.com",
    prod.net.calls[0]?.url === "https://log.concept2.com/api/users/me/results", prod.net.calls[0]?.url);
}

// ---------------------------------------------------------------------------
console.log("\nCP-02 sent (AC3, AC12)");
// ---------------------------------------------------------------------------
{
  const t = setup({ results: [{ status: 201, body: { data: { id: 880001 } } }] });
  const r = await t.run({ session_id: SID, timezone: TZ, user_id: OTHER, weight_class: "H", distance: 1 });
  check("CP-02 201 -> sent with the result id", r.status === 200 &&
    same(r.body, { status: "sent", result_id: 880001, duplicate: false, already_sent: false }), r.body);
  const sent = JSON.parse(t.net.calls[0].body);
  check("CP-02 the payload is built from the session and the connection, never the body", same(sent, {
    type: "rower",
    date: "2026-12-20 06:30:00",
    timezone: TZ,
    distance: 2000,
    time: 4500,
    weight_class: "L",
    workout_type: "unknown",
  }), sent);
  const p = t.push();
  check("CP-02 the push row is sent, with sent_at and the id",
    p?.status === "sent" && p?.sent_at === iso(NOW) && p?.c2_result_id === 880001 && p?.duplicate === false &&
      p?.user_id === USER && p?.last_error_code === null, p);
  const read = t.db.log.find((c) => c.table === "sessions_no_strava");
  check("CP-02 the session is read through sessions_no_strava filtered on the JWT user",
    same(read?.filters, [["eq", "id", SID], ["eq", "user_id", USER]]), read?.filters);
  check("CP-02 no sessions or strava_* table is touched",
    !t.db.log.some((c) => c.table === "sessions" || c.table.startsWith("strava_")));
  const claim = t.rpcs()[0];
  check("CP-02 one claim, for the JWT user, with the 90 s lease",
    t.rpcs().length === 1 && same(claim.args, { p_user_id: USER, p_session_id: SID, p_lease_seconds: 90 }), claim?.args);
  const final = t.db.log.filter((c) => c.table === "concept2_pushes" && c.op === "update");
  check("CP-02 the final write is fenced on session_id and claim_id",
    final.length === 1 && final[0].filters[0]?.[1] === "session_id" && final[0].filters[1]?.[1] === "claim_id", final);
  check("CP-02 nothing reported", t.sink.captured.length === 0);
}

// ---------------------------------------------------------------------------
console.log("\nCP-03 refusals: nothing claimed, nothing sent (AC4, AC10, AC11)");
// ---------------------------------------------------------------------------
{
  const cases: [string, Row[], number, string][] = [
    ["another user's session", [session({ id: OTHER_SID, user_id: OTHER })], OTHER_SID, "not_found"],
    ["a missing session", [], SID, "not_found"],
    ["a portal session", [session({ source: "portal" })], SID, "not_eligible"],
    ["a strength session", [session({ type: "strength" })], SID, "not_eligible"],
    ["a planned session", [session({ status: "planned" })], SID, "not_eligible"],
    ["no distance", [session({ distance_m: null })], SID, "no_distance"],
    ["a fractional distance", [session({ distance_m: 2000.5 })], SID, "no_distance"],
    ["an unparseable duration", [session({ duration: "7.5 min" })], SID, "duration_unparseable"],
    ["an invalid date", [session({ date: "2/30/26" })], SID, "date_unparseable"],
    ["no label time and created_at on another local day",
      [session({ label: "PM5", created_at: "2026-12-20T17:00:00Z" })], SID, "date_unparseable"],
  ];
  for (const [name, sessions, id, reason] of cases) {
    const t = setup({ sessions });
    const r = await t.run({ session_id: id, timezone: TZ });
    check(`CP-03 ${name} -> refused/${reason}, no claim, zero fetch`,
      r.status === 200 && same(r.body, { status: "refused", reason }) && t.rpcs().length === 0 &&
        t.net.calls.length === 0 && t.db.rowsOf("concept2_pushes").length === 0, r.body);
  }
  const fb = setup({ sessions: [session({ label: "PM5", created_at: "2026-12-19T22:40:07Z" })], results: [{ status: 201, body: {} }] });
  await fb.run();
  check("CP-03 the created_at fallback on the same local day is sent",
    JSON.parse(fb.net.calls[0]?.body ?? "{}").date === "2026-12-20 06:40:07", fb.net.calls[0]?.body);
}

// ---------------------------------------------------------------------------
console.log("\nCP-04 connection state (AC8)");
// ---------------------------------------------------------------------------
{
  const none = setup({ connection: null });
  check("CP-04 no connection row -> not_connected, no claim",
    same((await none.run()).body, { status: "not_connected" }) && none.rpcs().length === 0 && none.net.calls.length === 0);
  const flagged = setup({ connection: { needs_reconnect: true } });
  check("CP-04 needs_reconnect -> reconnect_required, no claim",
    same((await flagged.run()).body, { status: "reconnect_required" }) && flagged.rpcs().length === 0 &&
      flagged.net.calls.length === 0);
}

// ---------------------------------------------------------------------------
console.log("\nCP-05 send once (AC5, AC6, AC9)");
// ---------------------------------------------------------------------------
{
  const sentRow = { session_id: SID, user_id: USER, status: "sent", claim_id: "c-old", attempts: 1,
    attempt_started_at: iso(NOW - 9e6), sent_at: iso(NOW - 9e6), c2_result_id: 770001, duplicate: false };
  const a = setup({ pushes: [sentRow] });
  check("CP-05 an already-sent session -> sent, already_sent, zero fetch",
    same((await a.run()).body, { status: "sent", result_id: 770001, duplicate: false, already_sent: true }) &&
      a.net.calls.length === 0 && a.push()?.claim_id === "c-old");

  const live = { session_id: SID, user_id: USER, status: "sending", claim_id: "c-live", attempts: 1,
    attempt_started_at: iso(NOW - 30_000) };
  const b = setup({ pushes: [live] });
  check("CP-05 a live claim -> in_flight, zero fetch, row untouched",
    same((await b.run()).body, { status: "in_flight" }) && b.net.calls.length === 0 && b.push()?.claim_id === "c-live");

  const other = setup({ pushes: [{ ...live, user_id: OTHER, attempt_started_at: iso(NOW - 9e6) }] });
  check("CP-05 a row owned by another account is never reclaimed",
    same((await other.run()).body, { status: "in_flight" }) && other.net.calls.length === 0);

  const stale = setup({ pushes: [{ ...live, attempt_started_at: iso(NOW - 91_000) }], results: [{ status: 201, body: { id: 3 } }] });
  const sr = await stale.run();
  check("CP-05 a stale lease is reclaimed and sent", (sr.body as Row).status === "sent" &&
    stale.push()?.attempts === 2 && stale.push()?.claim_id !== "c-live", stale.push());

  const failedRow = setup({ pushes: [{ ...live, status: "failed", last_error_code: "timeout" }], results: [{ status: 201, body: {} }] });
  const fr = await failedRow.run();
  check("CP-05 a failed push is retried (claimed again) and sent",
    same(fr.body, { status: "sent", result_id: null, duplicate: false, already_sent: false }) &&
      failedRow.push()?.attempts === 2 && failedRow.push()?.status === "sent");

  const dup = setup({ results: [{ status: 409, body: { message: "duplicate" } }] });
  check("CP-05 409 -> sent, duplicate, null id",
    same((await dup.run()).body, { status: "sent", result_id: null, duplicate: true, already_sent: false }) &&
      dup.push()?.status === "sent" && dup.push()?.duplicate === true && dup.push()?.c2_result_id === null);

  // A worker whose claim was superseded while it waited on Concept2 writes nothing.
  const fence = setup({ results: [{ status: 201, body: { id: 9 } }] });
  const realFetch = fence.net.fetch;
  const req = new Request("https://fn.example/concept2-push", {
    method: "POST",
    headers: { authorization: bearer(USER) },
    body: JSON.stringify({ session_id: SID, timezone: TZ }),
  });
  const res = await serveRequest(req, {
    env: (k) => ENV[k],
    makeSupa: () => fence.db.supa as never,
    fetch: (i, init) => {
      Object.assign(fence.push()!, { claim_id: "someone-else", status: "sending" });
      return realFetch(i, init);
    },
    now: () => NOW,
    capture: fence.sink.capture,
  });
  await res.text();
  check("CP-05 the claim_id fence: a superseded claim's final write changes nothing",
    fence.push()?.status === "sending" && fence.push()?.claim_id === "someone-else" && fence.push()?.c2_result_id === null,
    fence.push());
}

// ---------------------------------------------------------------------------
console.log("\nCP-06 tokens (AC7, AC8)");
// ---------------------------------------------------------------------------
{
  // Stale token: the rotation is stored before the POST uses it.
  const t = setup({ tokens: tokensRow({ expires_at: iso(NOW - 1) }), token: [tokenOk(1)], results: [] });
  let storedAtPost: unknown = null;
  const realFetch = t.net.fetch;
  const req = () =>
    new Request("https://fn.example/concept2-push", {
      method: "POST",
      headers: { authorization: bearer(USER) },
      body: JSON.stringify({ session_id: SID, timezone: TZ }),
    });
  const r = await serveRequest(req(), {
    env: (k) => ENV[k],
    makeSupa: () => t.db.supa as never,
    fetch: (i, init) => {
      if (String(i).includes("/results")) {
        storedAtPost = t.db.rowsOf("concept2_tokens")[0]?.refresh_token;
        return Promise.resolve(new Response(JSON.stringify({ data: { id: 5 } }), { status: 201 }));
      }
      return realFetch(i, init);
    },
    now: () => NOW,
    capture: t.sink.capture,
  });
  const body = await r.json();
  check("CP-06 a stale token is refreshed and the rotation stored BEFORE the POST",
    body.status === "sent" && storedAtPost === "c2-SECRET-refresh-1", { body, storedAtPost });
  const rot = t.db.log.find((c) => c.table === "concept2_tokens" && c.op === "update");
  check("CP-06 the rotation is a compare-and-swap on the presented refresh token",
    same(rot?.filters, [["eq", "user_id", USER], ["eq", "refresh_token", "c2-SECRET-refresh-0"]]), rot?.filters);

  // 401 on a fresh-looking token: one forced refresh, one retry.
  const u = setup({ token: [tokenOk(2)], results: [{ status: 401 }, { status: 201, body: { data: { id: 6 } } }] });
  const ur = await u.run();
  const posts = u.net.calls.filter((c) => c.url.includes("/results"));
  check("CP-06 401 -> one forced refresh, then the retry is sent with the new token",
    (ur.body as Row).status === "sent" && posts.length === 2 &&
      posts[0].headers.authorization === "Bearer c2-SECRET-access-0" &&
      posts[1].headers.authorization === "Bearer c2-SECRET-access-2" &&
      u.net.calls.filter((c) => c.url.endsWith("/oauth/access_token")).length === 1, posts.map((p) => p.headers.authorization));

  // 401 twice: reconnect.
  const w = setup({ token: [tokenOk(3)], results: [{ status: 401 }, { status: 401 }] });
  const wr = await w.run();
  check("CP-06 a second 401 -> reconnect_required, needs_reconnect set, claim released",
    same(wr.body, { status: "reconnect_required" }) &&
      w.db.rowsOf("concept2_connections")[0].needs_reconnect === true && w.push() === undefined, w.push());

  // invalid_grant twice: the credential is gone.
  const g = setup({
    tokens: tokensRow({ expires_at: iso(NOW - 1) }),
    token: [{ status: 400, body: { error: "invalid_grant" } }, { status: 400, body: { error: "invalid_grant" } }],
  });
  const gr = await g.run();
  check("CP-06 invalid_grant twice -> tokens removed, needs_reconnect, claim deleted, reconnect_required",
    same(gr.body, { status: "reconnect_required" }) && g.db.rowsOf("concept2_tokens").length === 0 &&
      g.db.rowsOf("concept2_connections")[0].needs_reconnect === true && g.push() === undefined &&
      g.net.calls.filter((c) => c.url.includes("/results")).length === 0, g.db.tables);
  check("CP-06 the release delete is fenced on the claim",
    g.db.log.some((c) => c.table === "concept2_pushes" && c.op === "delete" && c.filters[1]?.[1] === "claim_id"));

  // No token row although connected.
  const n = setup({ tokens: null });
  check("CP-06 no token row -> reconnect_required, claim released",
    same((await n.run()).body, { status: "reconnect_required" }) && n.push() === undefined && n.net.calls.length === 0);

  // invalid_request is not a revocation: two of them keep the credential.
  const q = setup({
    tokens: tokensRow({ expires_at: iso(NOW - 1) }),
    token: [{ status: 400, body: { error: "invalid_request" } }, { status: 400, body: { error: "invalid_request" } }],
  });
  const qr = await q.run();
  check("CP-06 invalid_request (twice queued) -> failed upstream retryable; token row and connection left in place",
    same(qr.body, { status: "failed", reason: "upstream", retryable: true }) &&
      q.db.rowsOf("concept2_tokens").length === 1 &&
      q.db.rowsOf("concept2_tokens")[0].refresh_token === "c2-SECRET-refresh-0" &&
      q.db.rowsOf("concept2_connections")[0].needs_reconnect === false &&
      !q.db.log.some((c) => c.table === "concept2_tokens" && c.op === "delete") &&
      q.push()?.status === "failed" && q.net.calls.filter((c) => c.url.includes("/results")).length === 0,
    { body: qr.body, tables: q.db.tables });

  // 403 on the POST: the token cannot write results; reconnect.
  const fb = setup({ results: [{ status: 403 }] });
  const fbr = await fb.run();
  check("CP-06 403 -> reconnect_required, needs_reconnect set, claim released by claim_id, token kept, reported",
    same(fbr.body, { status: "reconnect_required" }) &&
      fb.db.rowsOf("concept2_connections")[0].needs_reconnect === true && fb.push() === undefined &&
      fb.db.log.some((c) => c.table === "concept2_pushes" && c.op === "delete" && c.filters[1]?.[1] === "claim_id") &&
      fb.db.rowsOf("concept2_tokens").length === 1 &&
      fb.net.calls.filter((c) => c.url.includes("/results")).length === 1 &&
      fb.sink.captured.length === 1 && fb.sink.captured[0].context.status === 403, { body: fbr.body, push: fb.push() });

  // A transient refresh failure keeps the credential and fails retryably.
  const h = setup({ tokens: tokensRow({ expires_at: iso(NOW - 1) }), token: [{ status: 503 }] });
  const hr = await h.run();
  check("CP-06 refresh 503 -> failed upstream retryable, credential kept, row failed",
    same(hr.body, { status: "failed", reason: "upstream", retryable: true }) &&
      h.db.rowsOf("concept2_tokens")[0].refresh_token === "c2-SECRET-refresh-0" &&
      h.db.rowsOf("concept2_connections")[0].needs_reconnect === false && h.push()?.status === "failed" &&
      h.push()?.last_error_code === "upstream" && h.sink.captured[0]?.context.stage === "token");
}

// ---------------------------------------------------------------------------
console.log("\nCP-07 failures are never Sent (AC9)");
// ---------------------------------------------------------------------------
{
  const cases: [string, Reply, Row, boolean][] = [
    ["timeout", "timeout", { status: "failed", reason: "timeout", retryable: true }, false],
    ["network", "network", { status: "failed", reason: "network", retryable: true }, false],
    ["503", { status: 503 }, { status: "failed", reason: "upstream", retryable: true }, true],
    ["404", { status: 404 }, { status: "failed", reason: "upstream", retryable: false }, true],
    ["429", { status: 429 }, { status: "failed", reason: "rate_limited", retryable: true }, false],
    [
      "422",
      { status: 422, body: { errors: { distance: ["c2-VALUE-x"] } } },
      { status: "failed", reason: "rejected", retryable: false, fields: ["distance"] },
      true,
    ],
    ["400", { status: 400, raw: "bad" }, { status: "failed", reason: "rejected", retryable: false, fields: [] }, true],
    ["410", { status: 410 }, { status: "failed", reason: "upstream", retryable: false }, true],
  ];
  for (const [name, reply, want, reported] of cases) {
    const t = setup({ results: [reply] });
    const r = await t.run();
    check(`CP-07 ${name} -> ${JSON.stringify(want)}, row failed (not sent)`,
      r.status === 200 && same(r.body, want) && t.push()?.status === "failed" &&
        t.push()?.last_error_code === want.reason && t.push()?.sent_at == null, { body: r.body, push: t.push() });
    check(`CP-07 ${name} ${reported ? "is" : "is not"} reported`, (t.sink.captured.length > 0) === reported, t.sink.captured);
    if (reported) {
      check(`CP-07 ${name} is reported with the actual upstream status`,
        t.sink.captured[0]?.context.status === (reply as { status: number }).status, t.sink.captured);
    }
  }
}

// ---------------------------------------------------------------------------
console.log("\nCP-08 unexpected errors and what reaches Sentry");
// ---------------------------------------------------------------------------
{
  const a = setup({ fail: { "concept2_connections:select": "XX000" } });
  const ar = await a.run();
  check("CP-08 a database read failure -> 502 push_failed, reported, nothing claimed",
    ar.status === 502 && same(ar.body, { error: "push_failed" }) && a.rpcs().length === 0 &&
      a.sink.captured[0]?.context.stage === "unexpected");

  const b = setup({ fail: { "concept2_tokens:select": "XX000" } });
  const br = await b.run();
  check("CP-08 a throw after the claim -> 502, and the claim is marked failed",
    br.status === 502 && b.push()?.status === "failed" && b.push()?.last_error_code === "unexpected", b.push());

  const c = setup({ fail: { "concept2_claim_push:rpc": "XX000" } });
  check("CP-08 a claim RPC failure -> 502, zero fetch", (await c.run()).status === 502 && c.net.calls.length === 0);

  const d = setup({ results: [{ status: 201, body: { id: 4 } }], fail: { "concept2_pushes:update": "XX000" } });
  const dr = await d.run();
  check("CP-08 a failed final write is reported and still answers sent",
    (dr.body as Row).status === "sent" && d.sink.captured.some((x) => x.context.stage === "mark_sent"));

  // Nothing secret or user-supplied in any capture across a noisy run.
  const e = setup({
    tokens: tokensRow({ expires_at: iso(NOW - 1) }),
    token: [tokenOk(7)],
    results: [{ status: 422, body: { errors: { time: ["c2-VALUE-secret"] } } }],
  });
  await e.run();
  const dump = JSON.stringify(e.sink.captured);
  check("CP-08 captures carry { userId, stage, status } and no token, payload or response value",
    e.sink.captured.length > 0 && !/SECRET|VALUE|rower|2000|06:30/.test(dump) &&
      e.sink.captured.every((x) => Object.keys(x.context).every((k) => ["userId", "stage", "status"].includes(k))), dump);
}

restoreSentry();
finish();
