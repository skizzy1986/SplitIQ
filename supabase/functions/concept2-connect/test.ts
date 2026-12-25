// concept2-connect test suite (#1002). Run from supabase/functions:
//
//   deno run --allow-env concept2-connect/test.ts
//
// The real handler runs against the structural fake database in
// _shared/concept2/testkit.ts. No network, no database, no wall clock.
import { harness, silenceSentry } from "../strava-import/testkit.ts";
import { bearer, captureSink, makeDb, type Row } from "../_shared/concept2/testkit.ts";
import { base64url, serveRequest, sha256Hex } from "./handler.ts";

const { check, finish } = harness();
const restoreSentry = silenceSentry();

const USER = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const NOW = Date.parse("2026-12-20T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const BYTES = new Uint8Array(32).map((_, i) => i * 7 + 1);
const STATE = base64url(BYTES);

const ENV: Record<string, string> = {
  CONCEPT2_CLIENT_ID: "cid-123",
  CONCEPT2_OAUTH_CALLBACK_URL: "https://fn.example/functions/v1/concept2-oauth-callback",
  SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "svc",
};

function setup(o: { tables?: Record<string, Row[]>; env?: Record<string, string | undefined>; fail?: Record<string, string> } = {}) {
  const db = makeDb({ tables: o.tables, fail: o.fail, now: () => NOW });
  const sink = captureSink();
  const env = { ...ENV, ...o.env };
  const run = async (body: unknown, auth: string | null = bearer(USER), method = "POST") => {
    const headers: Record<string, string> = {};
    if (auth) headers.authorization = auth;
    const res = await serveRequest(
      new Request("https://fn.example/concept2-connect", {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(body) : undefined,
      }),
      { env: (k) => env[k], makeSupa: () => db.supa as never, now: () => NOW, capture: sink.capture, randomBytes: () => BYTES },
    );
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // The preflight answers plain "ok".
    }
    return { status: res.status, body: parsed as Row, headers: res.headers };
  };
  return { db, sink, run };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------
console.log("\nCC-01 the shell and the request checks");
// ---------------------------------------------------------------------------
{
  const t = setup();
  const pre = await t.run(null, null, "OPTIONS");
  check("CC-01 OPTIONS carries the CORS headers",
    pre.status === 200 &&
      pre.headers.get("access-control-allow-headers") ===
        "authorization, x-client-info, apikey, content-type, sentry-trace, baggage");
  const anon = await t.run({ action: "start", weight_class: "H" }, null);
  check("CC-01 no bearer -> 401 unauthorized", anon.status === 401 && same(anon.body, { error: "unauthorized" }));
  check("CC-01 GET -> 405", (await t.run(null, bearer(USER), "GET")).status === 405);
  check("CC-01 start without a weight class -> 400 weight_class_required (no default, AC14)",
    same((await t.run({ action: "start" })).body, { error: "weight_class_required" }));
  check("CC-01 start with weight class X -> 400",
    (await t.run({ action: "start", weight_class: "X" })).status === 400);
  check("CC-01 disconnect without confirm:true -> 400 confirm_required",
    same((await t.run({ action: "disconnect", confirm: "yes" })).body, { error: "confirm_required" }));
  check("CC-01 an unknown or missing action -> 400 unknown_action",
    same((await t.run({ action: "disconnect_preview" })).body, { error: "unknown_action" }) &&
      same((await t.run({})).body, { error: "unknown_action" }));
  check("CC-01 none of that touched the database", t.db.log.length === 0);

  const m = setup({ env: { CONCEPT2_OAUTH_CALLBACK_URL: undefined } });
  const mr = await m.run({ action: "start", weight_class: "H" });
  check("CC-01 missing env -> 500 not_configured, reported by name",
    mr.status === 500 && same(mr.body, { error: "not_configured" }) &&
      m.sink.captured[0]?.message === "not configured: CONCEPT2_OAUTH_CALLBACK_URL");
  check("CC-01 CONCEPT2_ENV not dev|production -> 500",
    (await setup({ env: { CONCEPT2_ENV: "staging" } }).run({ action: "start", weight_class: "H" })).status === 500);
}

// ---------------------------------------------------------------------------
console.log("\nCC-02 start (AC1)");
// ---------------------------------------------------------------------------
{
  const t = setup({
    tables: {
      concept2_oauth_state: [
        { state_hash: "old", user_id: OTHER, weight_class: "H", created_at: iso(NOW - 2 * 3600_000), redeemed_at: null },
        { state_hash: "recent", user_id: OTHER, weight_class: "L", created_at: iso(NOW - 600_000), redeemed_at: null },
      ],
    },
  });
  const r = await t.run({ action: "start", weight_class: "L", user_id: OTHER });
  check("CC-02 -> 200 { ok, authorize_url }", r.status === 200 && r.body.ok === true && typeof r.body.authorize_url === "string");
  const u = new URL(String(r.body.authorize_url));
  check("CC-02 the authorize URL is the dev Logbook's, with results:write, code, redirect_uri and the state",
    u.origin + u.pathname === "https://log-dev.concept2.com/oauth/authorize" &&
      u.searchParams.get("client_id") === "cid-123" && u.searchParams.get("scope") === "results:write" &&
      u.searchParams.get("response_type") === "code" &&
      u.searchParams.get("redirect_uri") === ENV.CONCEPT2_OAUTH_CALLBACK_URL && u.searchParams.get("state") === STATE,
    String(r.body.authorize_url));
  check("CC-02 the state is 43 base64url characters", /^[A-Za-z0-9_-]{43}$/.test(STATE));
  const rows = t.db.rowsOf("concept2_oauth_state");
  const mine = rows.find((x) => x.user_id === USER);
  check("CC-02 only the SHA-256 of the state is stored, with the JWT user and the chosen class",
    mine?.state_hash === await sha256Hex(STATE) && mine?.weight_class === "L" && !JSON.stringify(rows).includes(STATE), mine);
  check("CC-02 states older than an hour are pruned first; recent ones stay",
    !rows.some((x) => x.state_hash === "old") && rows.some((x) => x.state_hash === "recent") &&
      t.db.log[0].op === "delete" && t.db.log[0].filters[0][0] === "lt");
  check("CC-02 the state never reaches Sentry", t.sink.captured.length === 0);

  const p = setup({ env: { CONCEPT2_ENV: "production" } });
  const pr = await p.run({ action: "start", weight_class: "H" });
  check("CC-02 CONCEPT2_ENV=production -> log.concept2.com",
    String(pr.body.authorize_url).startsWith("https://log.concept2.com/oauth/authorize?"));

  const f = setup({ fail: { "concept2_oauth_state:insert": "XX000" } });
  const fr = await f.run({ action: "start", weight_class: "H" });
  check("CC-02 a failed state insert -> 502 start_failed, reported without the state",
    fr.status === 502 && same(fr.body, { error: "start_failed" }) && f.sink.captured[0]?.context.stage === "start" &&
      !JSON.stringify(f.sink.captured).includes(STATE));
  const pf = setup({ fail: { "concept2_oauth_state:delete": "XX000" } });
  const pfr = await pf.run({ action: "start", weight_class: "H" });
  check("CC-02 a failed prune is reported and does not block the connect",
    pfr.status === 200 && pf.sink.captured[0]?.context.stage === "prune");
}

// ---------------------------------------------------------------------------
console.log("\nCC-03 disconnect (AC13)");
// ---------------------------------------------------------------------------
{
  const tables = () => ({
    concept2_tokens: [{ user_id: USER, access_token: "a" }, { user_id: OTHER, access_token: "b" }],
    concept2_oauth_state: [{ state_hash: "s1", user_id: USER }, { state_hash: "s2", user_id: OTHER }],
    concept2_connections: [{ user_id: USER, weight_class: "H" }, { user_id: OTHER, weight_class: "L" }],
    concept2_pushes: [{ session_id: 1, user_id: USER, status: "sent" }],
  });
  const t = setup({ tables: tables() });
  const r = await t.run({ action: "disconnect", confirm: true });
  check("CC-03 -> 200 { ok, disconnected }", r.status === 200 && same(r.body, { ok: true, disconnected: true }));
  check("CC-03 the user's tokens, state and connection are deleted; other users' stay",
    ["concept2_tokens", "concept2_oauth_state", "concept2_connections"].every((tb) =>
      t.db.rowsOf(tb).length === 1 && t.db.rowsOf(tb)[0].user_id === OTHER
    ));
  check("CC-03 pushes are never touched (results stay recorded)",
    t.db.rowsOf("concept2_pushes").length === 1 && !t.db.log.some((c) => c.table === "concept2_pushes"));
  check("CC-03 every delete is filtered on the JWT user",
    t.db.log.filter((c) => c.op === "delete").every((c) => same(c.filters, [["eq", "user_id", USER]])));
  const again = await t.run({ action: "disconnect", confirm: true });
  check("CC-03 idempotent: a second disconnect also succeeds", again.status === 200 && again.body.disconnected === true);

  const f = setup({ tables: tables(), fail: { "concept2_tokens:delete": "XX000" } });
  const fr = await f.run({ action: "disconnect", confirm: true });
  check("CC-03 a failed delete -> 502 disconnect_failed, reported",
    fr.status === 502 && same(fr.body, { error: "disconnect_failed" }) && f.sink.captured[0]?.context.stage === "disconnect");
}

restoreSentry();
finish();
