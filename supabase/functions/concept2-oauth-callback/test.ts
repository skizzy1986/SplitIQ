// concept2-oauth-callback test suite (#1002). Run from supabase/functions:
//
//   deno run --allow-env concept2-oauth-callback/test.ts
//
// The real handler runs against the structural fake database and the scripted
// fetch in _shared/concept2/testkit.ts. No network, no wall clock.
import { harness, silenceSentry } from "../strava-import/testkit.ts";
import { captureSink, makeDb, makeFetch, type Reply, type Row, tokenOk } from "../_shared/concept2/testkit.ts";
import { sha256Hex } from "../concept2-connect/handler.ts";
import { handleCallback } from "./handler.ts";

const { check, finish } = harness();
const restoreSentry = silenceSentry();

const USER = "11111111-2222-3333-4444-555555555555";
const NOW = Date.parse("2026-12-20T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const STATE = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE"; // 43 base64url chars
const CODE = "c2-auth-code-0123456789";
const APP = "https://app.example/settings";

const ENV: Record<string, string> = {
  CONCEPT2_CLIENT_ID: "cid-123",
  CONCEPT2_CLIENT_SECRET: "c2-SECRET-client",
  CONCEPT2_OAUTH_CALLBACK_URL: "https://fn.example/functions/v1/concept2-oauth-callback",
  CONCEPT2_APP_REDIRECT_URL: APP,
  SUPABASE_URL: "https://db.example",
  SUPABASE_SERVICE_ROLE_KEY: "svc",
};

const stateRow = async (o: Row = {}): Promise<Row> => ({
  state_hash: await sha256Hex(STATE),
  user_id: USER,
  weight_class: "L",
  created_at: iso(NOW - 5 * 60_000),
  redeemed_at: null,
  ...o,
});

async function setup(o: {
  state?: Row | null;
  tables?: Record<string, Row[]>;
  token?: Reply[];
  env?: Record<string, string | undefined>;
  fail?: Record<string, string>;
} = {}) {
  const tables: Record<string, Row[]> = { concept2_oauth_state: [], ...o.tables };
  if (o.state !== null) tables.concept2_oauth_state = [...tables.concept2_oauth_state, o.state ?? await stateRow()];
  const db = makeDb({ tables, fail: o.fail, now: () => NOW });
  const f = makeFetch({ token: o.token ?? [tokenOk(1)] });
  const sink = captureSink();
  const env = { ...ENV, ...o.env };
  const run = async (query: Record<string, string> | string, method = "GET") => {
    const qs = typeof query === "string" ? query : new URLSearchParams(query).toString();
    const res = await handleCallback(
      new Request(`https://fn.example/functions/v1/concept2-oauth-callback?${qs}`, { method }),
      { env: (k) => env[k], makeSupa: () => db.supa as never, fetch: f.fetch, now: () => NOW, capture: sink.capture },
    );
    const body = await res.text();
    const loc = res.headers.get("location");
    return { status: res.status, body, loc, to: loc ? new URL(loc) : null, headers: res.headers };
  };
  return { db, f, sink, run };
}
const reasonOf = (r: { to: URL | null }) =>
  r.to?.searchParams.get("concept2") === "error" ? r.to.searchParams.get("reason") : r.to?.searchParams.get("concept2");
const OK = { state: STATE, code: CODE };

// ---------------------------------------------------------------------------
console.log("\nCB-01 the happy path (AC1)");
// ---------------------------------------------------------------------------
{
  const t = await setup({
    tables: { concept2_connections: [{ user_id: USER, weight_class: "H", needs_reconnect: true }] },
  });
  const r = await t.run(OK);
  check("CB-01 -> 302 to the configured app URL with concept2=connected, no body, no-store",
    r.status === 302 && r.loc === `${APP}?concept2=connected` && r.body === "" &&
      r.headers.get("cache-control") === "no-store", r);
  const st = t.db.rowsOf("concept2_oauth_state")[0];
  check("CB-01 the state is redeemed (single-use)", st.redeemed_at === iso(NOW));
  const redeem = t.db.log.find((c) => c.table === "concept2_oauth_state" && c.op === "update")!;
  check("CB-01 the redeem is one UPDATE fenced on hash, unredeemed and the one-hour window",
    redeem.filters.length === 3 && redeem.filters[0][1] === "state_hash" &&
      redeem.filters[1][0] === "is" && redeem.filters[1][1] === "redeemed_at" &&
      redeem.filters[2][0] === "gt" && redeem.filters[2][2] === iso(NOW - 3600_000), redeem.filters);
  const call = t.f.calls[0];
  const form = new URLSearchParams(call?.body);
  check("CB-01 the code exchange goes to the dev token URL with the right form and a timeout signal",
    t.f.calls.length === 1 && call.url === "https://log-dev.concept2.com/oauth/access_token" &&
      form.get("grant_type") === "authorization_code" && form.get("code") === CODE &&
      form.get("client_id") === "cid-123" && form.get("redirect_uri") === ENV.CONCEPT2_OAUTH_CALLBACK_URL &&
      call.hasSignal, call);
  const tok = t.db.rowsOf("concept2_tokens")[0];
  check("CB-01 the tokens are stored for the state's user, expiry from expires_in",
    tok?.user_id === USER && tok.access_token === "c2-SECRET-access-1" && tok.refresh_token === "c2-SECRET-refresh-1" &&
      tok.expires_at === iso(NOW + 7 * 24 * 3600_000) && tok.scope === "results:write", tok);
  const conn = t.db.rowsOf("concept2_connections");
  check("CB-01 the connection carries the class chosen at start and clears needs_reconnect",
    conn.length === 1 && conn[0].weight_class === "L" && conn[0].needs_reconnect === false &&
      conn[0].connected_at === iso(NOW), conn);
  check("CB-01 nothing is reported", t.sink.captured.length === 0);
}

// ---------------------------------------------------------------------------
console.log("\nCB-02 quiet failures: no database, no Sentry, never an echo");
// ---------------------------------------------------------------------------
{
  const cases: [string, Record<string, string> | string, string, string?][] = [
    ["consent denied", { error: "access_denied", state: STATE }, "denied"],
    ["missing state", { code: CODE }, "state"],
    ["short state", { state: STATE.slice(1), code: CODE }, "state"],
    ["state with a bad character", { state: STATE.slice(1) + "!", code: CODE }, "state"],
    ["missing code", { state: STATE }, "code"],
    ["code too short", { state: STATE, code: "abc" }, "code"],
    ["code with a space", { state: STATE, code: "abc def ghi" }, "code"],
  ];
  for (const [name, q, reason] of cases) {
    const t = await setup();
    const r = await t.run(q);
    check(`CB-02 ${name} -> 302 reason=${reason}, nothing touched`,
      r.status === 302 && r.body === "" && reasonOf(r) === reason && t.db.log.length === 0 &&
        t.f.calls.length === 0 && t.sink.captured.length === 0, { loc: r.loc, log: t.db.log.length });
  }
  const t = await setup();
  const post = await t.run(OK, "POST");
  check("CB-02 a POST -> 302 reason=method", post.status === 302 && reasonOf(post) === "method" && t.db.log.length === 0);
  const echo = await t.run({ state: STATE.slice(1), code: "<script>" });
  check("CB-02 the redirect never echoes the code or the state",
    !String(echo.loc).includes("script") && !String(echo.loc).includes(STATE.slice(1)) &&
      !String(post.loc).includes(CODE));
  const evil = await t.run({ ...OK, error: "x", redirect_uri: "https://evil.example" });
  check("CB-02 the target is always the configured URL, never a request value", evil.to?.origin === new URL(APP).origin);
}

// ---------------------------------------------------------------------------
console.log("\nCB-03 the state row: expired, used, unknown (quiet)");
// ---------------------------------------------------------------------------
{
  const variants: [string, Row | null][] = [
    ["expired (older than an hour)", await stateRow({ created_at: iso(NOW - 3600_000 - 1000) })],
    ["already used", await stateRow({ redeemed_at: iso(NOW - 60_000) })],
    ["unknown", null],
  ];
  for (const [name, row] of variants) {
    const t = await setup({ state: row });
    const r = await t.run(OK);
    check(`CB-03 ${name} -> reason=state, no exchange, not reported`,
      reasonOf(r) === "state" && t.f.calls.length === 0 && t.sink.captured.length === 0 &&
        t.db.rowsOf("concept2_tokens").length === 0);
  }
  const t = await setup();
  await t.run(OK);
  const replay = await t.run(OK);
  check("CB-03 a replayed callback is refused (state single-use)", reasonOf(replay) === "state" && t.f.calls.length === 1);
}

// ---------------------------------------------------------------------------
console.log("\nCB-04 the code exchange");
// ---------------------------------------------------------------------------
{
  const quiet: [string, Reply][] = [
    ["invalid_grant", { status: 400, body: { error: "invalid_grant" } }],
    ["invalid_request", { status: 400, body: { error: "invalid_request" } }],
    ["a 401 without a grant code", { status: 401, body: {} }],
    ["a 200 without tokens", { status: 200, body: { token_type: "Bearer" } }],
  ];
  for (const [name, reply] of quiet) {
    const t = await setup({ token: [reply] });
    const r = await t.run(OK);
    check(`CB-04 ${name} -> reason=exchange, quiet, nothing stored`,
      reasonOf(r) === "exchange" && t.sink.captured.length === 0 && t.db.rowsOf("concept2_tokens").length === 0 &&
        t.db.rowsOf("concept2_connections").length === 0);
  }
  const loud: [string, Reply, number | undefined][] = [
    ["a 503", { status: 503, raw: "<html>down</html>" }, 503],
    ["a timeout", "timeout", undefined],
    ["a network failure", "network", undefined],
  ];
  for (const [name, reply, status] of loud) {
    const t = await setup({ token: [reply] });
    const r = await t.run(OK);
    const c = t.sink.captured[0];
    check(`CB-04 ${name} -> reason=exchange, reported with stage and user only`,
      reasonOf(r) === "exchange" && t.sink.captured.length === 1 && c.context.stage === "exchange" &&
        c.context.userId === USER && c.context.status === status && t.db.rowsOf("concept2_tokens").length === 0, c);
    check(`CB-04 ${name}: no secret or code reaches Sentry`,
      !/SECRET|c2-auth-code/.test(JSON.stringify(t.sink.captured)));
  }
}

// ---------------------------------------------------------------------------
console.log("\nCB-05 configuration and database faults (reported)");
// ---------------------------------------------------------------------------
{
  const noApp = await setup({ env: { CONCEPT2_APP_REDIRECT_URL: undefined } });
  const r404 = await noApp.run(OK);
  check("CB-05 no CONCEPT2_APP_REDIRECT_URL -> 404, no body, reported",
    r404.status === 404 && r404.body === "" && r404.loc === null && noApp.sink.captured[0]?.context.stage === "config");

  const noSecret = await setup({ env: { CONCEPT2_CLIENT_SECRET: undefined } });
  const rs = await noSecret.run(OK);
  check("CB-05 a missing secret -> reason=server, reported by name, nothing redeemed",
    reasonOf(rs) === "server" && noSecret.sink.captured[0]?.message === "not configured: CONCEPT2_CLIENT_SECRET" &&
      noSecret.db.log.length === 0);
  const badEnv = await setup({ env: { CONCEPT2_ENV: "staging" } });
  check("CB-05 CONCEPT2_ENV not dev|production -> reason=server", reasonOf(await badEnv.run(OK)) === "server");
  const prod = await setup({ env: { CONCEPT2_ENV: "production" } });
  await prod.run(OK);
  check("CB-05 CONCEPT2_ENV=production exchanges against log.concept2.com",
    prod.f.calls[0]?.url === "https://log.concept2.com/oauth/access_token");

  for (const [key, stage] of [
    ["concept2_oauth_state:update", "redeem"],
    ["concept2_tokens:upsert", "tokens"],
    ["concept2_connections:upsert", "connection"],
  ]) {
    const t = await setup({ fail: { [key]: "XX000" } });
    const r = await t.run(OK);
    check(`CB-05 a failed ${key} -> reason=server, reported at stage ${stage}`,
      r.status === 302 && reasonOf(r) === "server" && t.sink.captured[0]?.context.stage === stage &&
        !/SECRET/.test(JSON.stringify(t.sink.captured)), t.sink.captured);
  }
  const t = await setup({ fail: { "concept2_tokens:upsert": "XX000" } });
  await t.run(OK);
  check("CB-05 no connection row is written when the tokens could not be stored",
    t.db.rowsOf("concept2_connections").length === 0);
}

restoreSentry();
finish();
