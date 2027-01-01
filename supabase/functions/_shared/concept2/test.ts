// Concept2 shared modules test suite (#1002): config, mapper, client, tokens.
// The hand-rolled harness of strava-import/test.ts, run the same way (from
// supabase/functions):
//
//   deno run --allow-env _shared/concept2/test.ts
//
// No network, no database, no wall clock: fetch is a scripted stub and every
// time derives from NOW. Every value below is invented.
import { harness, silenceSentry } from "../../strava-import/testkit.ts";
import { C2AuthError, C2HttpError, exchangeCode, postResult, refresh } from "./client.ts";
import { CONCEPT2_DEV_BASE, CONCEPT2_PRODUCTION_BASE, HTTP_TIMEOUT_MS, LEASE_S, resolveBaseUrl, SCOPE } from "./config.ts";
import {
  buildResultPayload,
  checkEligibility,
  isValidTimeZone,
  parseDurationTenths,
  parseLabelTime,
  parseLogDate,
  resolveWorkoutDate,
} from "./mapper.ts";
import { makeFetch, tokenOk } from "./testkit.ts";
import { getFreshAccessToken, isFresh, type StoredTokens, type TokenStore } from "./tokens.ts";

const { check, finish } = harness();
const restoreSentry = silenceSentry();
const NOW = Date.parse("2026-12-20T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const BASE = CONCEPT2_DEV_BASE;

// ---------------------------------------------------------------------------
console.log("\nC2-01 config");
// ---------------------------------------------------------------------------
{
  check("C2-01 unset -> dev", JSON.stringify(resolveBaseUrl(undefined)) === JSON.stringify({ ok: true, base: CONCEPT2_DEV_BASE }));
  check("C2-01 empty -> dev", resolveBaseUrl("").ok === true);
  check("C2-01 dev -> log-dev.concept2.com", CONCEPT2_DEV_BASE === "https://log-dev.concept2.com" &&
    (resolveBaseUrl("dev") as { base: string }).base === CONCEPT2_DEV_BASE);
  check("C2-01 production -> log.concept2.com", CONCEPT2_PRODUCTION_BASE === "https://log.concept2.com" &&
    (resolveBaseUrl("production") as { base: string }).base === CONCEPT2_PRODUCTION_BASE);
  check("C2-01 anything else (incl. a URL) is a config error",
    ["prod", "Production", "https://evil.example", " dev"].every((v) => resolveBaseUrl(v).ok === false));
  check("C2-01 constants", SCOPE === "results:write" && HTTP_TIMEOUT_MS === 10000 && LEASE_S === 90);
}

// ---------------------------------------------------------------------------
console.log("\nC2-02 parseDurationTenths (AC3, AC10)");
// ---------------------------------------------------------------------------
{
  check("C2-02 mm:ss", parseDurationTenths("05:07") === 3070, parseDurationTenths("05:07"));
  check("C2-02 minutes over 99 (formatElapsed)", parseDurationTenths("125:00") === 75000);
  check("C2-02 h:mm:ss", parseDurationTenths("1:02:03") === 37230);
  check("C2-02 zero is null", parseDurationTenths("00:00") === null);
  for (const bad of ["5:60", "5", "", "05:7", "1:60:00", "-1:00", "1:00.5", " 05:00", "05:00 ", null, 300]) {
    check(`C2-02 ${JSON.stringify(bad)} is null`, parseDurationTenths(bad) === null);
  }
}

// ---------------------------------------------------------------------------
console.log("\nC2-03 checkEligibility (AC2, AC10)");
// ---------------------------------------------------------------------------
{
  const ok = { type: "erg", source: "bluetooth", status: "logged", distance_m: 2000, duration: "07:30" };
  check("C2-03 a live PM5 session is ok", checkEligibility(ok) === "ok");
  check("C2-03 strength is not_eligible", checkEligibility({ ...ok, type: "strength" }) === "not_eligible");
  check("C2-03 a portal entry is not_eligible", checkEligibility({ ...ok, source: "portal" }) === "not_eligible");
  check("C2-03 a strava row is not_eligible", checkEligibility({ ...ok, source: "strava" }) === "not_eligible");
  check("C2-03 planned is not_eligible", checkEligibility({ ...ok, status: "planned" }) === "not_eligible");
  check("C2-03 completed (imported) is not_eligible", checkEligibility({ ...ok, status: "completed" }) === "not_eligible");
  for (const d of [null, 0, -5, 1999.5, "2000"]) {
    check(`C2-03 distance ${JSON.stringify(d)} is no_distance`, checkEligibility({ ...ok, distance_m: d }) === "no_distance");
  }
  check("C2-03 a bad duration is duration_unparseable", checkEligibility({ ...ok, duration: "7.5" }) === "duration_unparseable");
  check("C2-03 a null duration is duration_unparseable", checkEligibility({ ...ok, duration: null }) === "duration_unparseable");
}

// ---------------------------------------------------------------------------
console.log("\nC2-04 dates (AC4)");
// ---------------------------------------------------------------------------
{
  check("C2-04 12/20/26", parseLogDate("12/20/26") === "2026-12-20");
  check("C2-04 unpadded 1/5/26", parseLogDate("1/5/26") === "2026-01-05");
  check("C2-04 padded 01/05/26 is accepted", parseLogDate("01/05/26") === "2026-01-05");
  check("C2-04 2/29/28 (leap year)", parseLogDate("2/29/28") === "2028-02-29");
  for (const bad of ["2/29/27", "2/30/26", "13/1/26", "0/1/26", "1/0/26", "4/31/26", "12/20/2026", "2026-12-20", "", null]) {
    check(`C2-04 ${JSON.stringify(bad)} is null`, parseLogDate(bad) === null);
  }
  check("C2-04 label ' 06:30' -> 06:30:00", parseLabelTime("Erg 06:30") === "06:30:00");
  check("C2-04 label 23:59", parseLabelTime("Erg 23:59") === "23:59:00");
  check("C2-04 label 24:00 is null", parseLabelTime("Erg 24:00") === null);
  check("C2-04 label 6:30 (unpadded) is null", parseLabelTime("Erg 6:30") === null);
  check("C2-04 time with no space before it is null", parseLabelTime("Erg@06:30") === null);
  check("C2-04 time not at the end is null", parseLabelTime("Erg 06:30 hard") === null);

  const tz = "Australia/Perth"; // UTC+8, no DST
  const r1 = resolveWorkoutDate({ date: "12/20/26", label: "PM5 06:30", created_at: "2026-12-19T23:10:00Z" }, tz);
  check("C2-04 the label time wins over created_at", r1.ok && r1.date === "2026-12-20 06:30:00", r1);
  const r2 = resolveWorkoutDate({ date: "12/20/26", label: "PM5", created_at: "2026-12-19T23:10:05Z" }, tz);
  check("C2-04 fallback: created_at in the user's zone on the same day", r2.ok && r2.date === "2026-12-20 07:10:05", r2);
  const r3 = resolveWorkoutDate({ date: "12/20/26", label: "PM5", created_at: "2026-12-19T15:59:00Z" }, tz);
  check("C2-04 fallback refused when the local day differs (never guessed)", !r3.ok && r3.reason === "date_unparseable", r3);
  const r3b = resolveWorkoutDate({ date: "12/20/26", label: "PM5", created_at: "2026-12-19T16:00:00Z" }, tz);
  check("C2-04 local midnight is 00:00:00, not 24:00:00", r3b.ok && r3b.date === "2026-12-20 00:00:00", r3b);
  const r4 = resolveWorkoutDate({ date: "2/30/26", label: "PM5 06:30", created_at: "2026-02-28T00:00:00Z" }, tz);
  check("C2-04 a bad session date is refused even with a label time", !r4.ok, r4);
  const r5 = resolveWorkoutDate({ date: "12/20/26", label: "PM5", created_at: null }, tz);
  check("C2-04 no label time and no created_at is refused", !r5.ok, r5);
  check("C2-04 time zones", isValidTimeZone("Europe/London") && isValidTimeZone("UTC") &&
    !isValidTimeZone("Mars/Olympus") && !isValidTimeZone("") && !isValidTimeZone(42) && !isValidTimeZone("x".repeat(65)));
}

// ---------------------------------------------------------------------------
console.log("\nC2-05 buildResultPayload (AC3)");
// ---------------------------------------------------------------------------
{
  const p = buildResultPayload({ date: "2026-12-20 06:30:00", timezone: "Australia/Perth", distance: 2000, timeTenths: 4500, weightClass: "L" });
  check("C2-05 exactly the result fields", JSON.stringify(p) === JSON.stringify({
    type: "rower",
    date: "2026-12-20 06:30:00",
    timezone: "Australia/Perth",
    distance: 2000,
    time: 4500,
    weight_class: "L",
    workout_type: "unknown",
  }), p);
}

// ---------------------------------------------------------------------------
console.log("\nC2-06 client: token exchange and refresh");
// ---------------------------------------------------------------------------
{
  const net = makeFetch({ token: [tokenOk(1, 3600)] });
  const t = await exchangeCode(BASE, "cid", "csecret", "the-code-123", "https://fn.example/cb", { fetch: net.fetch, now: () => NOW });
  const c = net.calls[0];
  const form = new URLSearchParams(c.body);
  check("C2-06 exchange POSTs form-urlencoded to /oauth/access_token",
    c.url === `${BASE}/oauth/access_token` && c.method === "POST" &&
      c.headers["content-type"] === "application/x-www-form-urlencoded", c);
  check("C2-06 exchange sends grant, code, redirect_uri, client and scope",
    form.get("grant_type") === "authorization_code" && form.get("code") === "the-code-123" &&
      form.get("redirect_uri") === "https://fn.example/cb" && form.get("client_id") === "cid" &&
      form.get("client_secret") === "csecret" && form.get("scope") === "results:write", c.body);
  check("C2-06 every call carries a timeout signal", c.hasSignal);
  check("C2-06 expires_in -> ISO expires_at", t.expires_at === iso(NOW + 3600_000) && t.access_token === "c2-SECRET-access-1" &&
    t.refresh_token === "c2-SECRET-refresh-1", t);

  const net2 = makeFetch({ token: [{ status: 200, body: { access_token: "a", refresh_token: "r" } }] });
  const t2 = await refresh(BASE, "cid", "cs", "old-r", { fetch: net2.fetch, now: () => NOW });
  const f2 = new URLSearchParams(net2.calls[0].body);
  check("C2-06 refresh sends grant_type=refresh_token and the presented token",
    f2.get("grant_type") === "refresh_token" && f2.get("refresh_token") === "old-r");
  check("C2-06 no expiry in the response -> already stale, never assumed valid", t2.expires_at === iso(NOW));

  for (const [status, err] of [[400, "invalid_grant"], [401, "invalid_grant"]] as const) {
    const n = makeFetch({ token: [{ status, body: { error: err, error_description: "c2-SECRET-detail" } }] });
    let thrown: unknown;
    try {
      await refresh(BASE, "cid", "cs", "r", { fetch: n.fetch });
    } catch (e) {
      thrown = e;
    }
    check(`C2-06 ${status} ${err} -> C2AuthError`, thrown instanceof C2AuthError && thrown.code === err);
  }
  for (
    const reply of [
      { status: 400, body: { error: "invalid_request" } },
      { status: 401, body: { error: "invalid_request" } },
      { status: 400, body: { error: "unsupported_grant_type" } },
      { status: 500, raw: "<html>" },
      { status: 503 },
    ]
  ) {
    const n = makeFetch({ token: [reply] });
    let thrown: unknown;
    try {
      await refresh(BASE, "cid", "cs", "r", { fetch: n.fetch });
    } catch (e) {
      thrown = e;
    }
    const what = "body" in reply ? (reply.body as { error: string }).error : "other";
    check(`C2-06 ${reply.status} ${what} -> C2HttpError(${reply.status}), not C2AuthError`,
      thrown instanceof C2HttpError && !(thrown instanceof C2AuthError) && thrown.status === reply.status);
  }
  {
    const n = makeFetch({ token: [{ status: 200, body: { access_token: "c2-SECRET-only" } }] });
    let thrown: unknown;
    try {
      await exchangeCode(BASE, "cid", "cs", "code-12345", "https://x", { fetch: n.fetch });
    } catch (e) {
      thrown = e;
    }
    check("C2-06 a 200 without both tokens is an error that quotes nothing",
      thrown instanceof C2HttpError && !String(thrown.message).includes("SECRET"), String(thrown));
  }
}

// ---------------------------------------------------------------------------
console.log("\nC2-07 client: postResult");
// ---------------------------------------------------------------------------
{
  const payload = { type: "rower", distance: 2000 };
  const post = async (reply: Parameters<typeof makeFetch>[0]["results"]) => {
    const n = makeFetch({ results: reply });
    return { out: await postResult(BASE, "c2-SECRET-tok", payload, { fetch: n.fetch }), call: n.calls[0] };
  };
  const { out, call } = await post([{ status: 201, body: { data: { id: 77001 } } }]);
  check("C2-07 POST /api/users/me/results with the v1 Accept, bearer and JSON",
    call.url === `${BASE}/api/users/me/results` && call.method === "POST" &&
      call.headers["accept"] === "application/vnd.c2logbook.v1+json" &&
      call.headers["authorization"] === "Bearer c2-SECRET-tok" && call.headers["content-type"] === "application/json" &&
      call.body === JSON.stringify(payload) && call.hasSignal, call);
  check("C2-07 201 data.id -> created with id", JSON.stringify(out) === JSON.stringify({ kind: "created", id: 77001 }), out);
  check("C2-07 201 top-level id", (await post([{ status: 201, body: { id: 77002 } }])).out.kind === "created" &&
    JSON.stringify((await post([{ status: 201, body: { id: 77002 } }])).out) === '{"kind":"created","id":77002}');
  check("C2-07 201 with an unsafe or string id -> id null",
    JSON.stringify((await post([{ status: 201, body: { data: { id: "77003" } } }])).out) === '{"kind":"created","id":null}' &&
      JSON.stringify((await post([{ status: 201, body: { data: { id: 2 ** 60 } } }])).out) === '{"kind":"created","id":null}');
  check("C2-07 201 with no body -> created, id null",
    JSON.stringify((await post([{ status: 201, raw: "" }])).out) === '{"kind":"created","id":null}');
  check("C2-07 409 -> duplicate", (await post([{ status: 409, body: { data: { id: 5 } } }])).out.kind === "duplicate");
  check("C2-07 401 -> unauthorized", (await post([{ status: 401 }])).out.kind === "unauthorized");
  const rej = (await post([{ status: 422, body: { errors: { distance: ["c2-VALUE-too-short"], time: ["bad"] } } }])).out;
  check("C2-07 422 -> rejected with field NAMES only",
    JSON.stringify(rej) === JSON.stringify({ kind: "rejected", status: 422, fields: ["distance", "time"] }), rej);
  check("C2-07 400 without errors -> rejected with status 400, no fields",
    JSON.stringify((await post([{ status: 400, raw: "nope" }])).out) === '{"kind":"rejected","status":400,"fields":[]}');
  check("C2-07 403 -> forbidden", JSON.stringify((await post([{ status: 403 }])).out) === '{"kind":"forbidden"}');
  check("C2-07 429 -> rate_limited", (await post([{ status: 429 }])).out.kind === "rate_limited");
  check("C2-07 503 -> upstream 503", JSON.stringify((await post([{ status: 503 }])).out) === '{"kind":"upstream","status":503}');
  check("C2-07 404 -> upstream 404", JSON.stringify((await post([{ status: 404 }])).out) === '{"kind":"upstream","status":404}');
  check("C2-07 a timeout -> timeout", (await post(["timeout"])).out.kind === "timeout");
  check("C2-07 a network failure -> network", (await post(["network"])).out.kind === "network");
}

// ---------------------------------------------------------------------------
console.log("\nC2-08 tokens (AC7, AC8)");
// ---------------------------------------------------------------------------
function memStore(init: StoredTokens | null, events: string[]) {
  let row: StoredTokens | null = init ? { ...init } : null;
  const store: TokenStore = {
    read: () => {
      events.push("read");
      return Promise.resolve(row ? { ...row } : null);
    },
    rotate: (_u, expected, next) => {
      events.push("rotate");
      if (!row || row.refresh_token !== expected) return Promise.resolve(false);
      row = { ...row, ...next };
      return Promise.resolve(true);
    },
    remove: () => {
      events.push("remove");
      row = null;
      return Promise.resolve();
    },
  };
  return { store, get: () => row, set: (r: StoredTokens | null) => (row = r) };
}
const stored = (over: Partial<StoredTokens> = {}): StoredTokens => ({
  access_token: "c2-SECRET-a0",
  refresh_token: "c2-SECRET-r0",
  expires_at: iso(NOW + 3600_000),
  scope: "results:write",
  ...over,
});
const toks = (n: number) => ({ access_token: `a${n}`, refresh_token: `r${n}`, expires_at: iso(NOW + 86400_000), scope: null });
{
  check("C2-08 isFresh honours the 300 s skew", isFresh(stored({ expires_at: iso(NOW + 301_000) }), NOW) &&
    !isFresh(stored({ expires_at: iso(NOW + 299_000) }), NOW) && !isFresh(stored({ expires_at: "garbage" }), NOW));

  const ev: string[] = [];
  const m = memStore(stored(), ev);
  let calls = 0;
  const r = await getFreshAccessToken(m.store, () => (calls++, Promise.resolve(toks(1))), "u", NOW);
  check("C2-08 fresh: no refresh", r.status === "ok" && r.accessToken === "c2-SECRET-a0" && calls === 0);

  const forced = await getFreshAccessToken(m.store, () => (calls++, Promise.resolve(toks(1))), "u", NOW, { force: true });
  check("C2-08 force refreshes a fresh token and stores the rotation",
    forced.status === "ok" && forced.accessToken === "a1" && forced.rotated && calls === 1 && m.get()?.refresh_token === "r1");

  const ev2: string[] = [];
  const m2 = memStore(stored({ expires_at: iso(NOW - 1) }), ev2);
  const r2 = await getFreshAccessToken(m2.store, () => (ev2.push("refresh"), Promise.resolve(toks(2))), "u", NOW);
  check("C2-08 stale: refresh, then the CAS rotation is stored before the token is returned",
    r2.status === "ok" && r2.accessToken === "a2" && ev2.join() === "read,refresh,rotate" && m2.get()?.refresh_token === "r2", ev2);

  // Race: another worker rotates between our read and our write.
  const m3 = memStore(stored({ expires_at: iso(NOW - 1) }), []);
  const r3 = await getFreshAccessToken(m3.store, () => {
    m3.set(stored({ access_token: "winner-a", refresh_token: "winner-r", expires_at: iso(NOW + 9e6) }));
    return Promise.resolve(toks(3));
  }, "u", NOW);
  check("C2-08 CAS lost: the winner's stored token is used, not overwritten",
    r3.status === "ok" && r3.accessToken === "winner-a" && m3.get()?.refresh_token === "winner-r", r3);

  // First invalid_grant is a lost race: re-read and retry with the new token.
  const m4 = memStore(stored({ expires_at: iso(NOW - 1) }), []);
  const presented: string[] = [];
  const r4 = await getFreshAccessToken(m4.store, (rt) => {
    presented.push(rt);
    if (presented.length === 1) {
      m4.set(stored({ refresh_token: "rotated-by-other", expires_at: iso(NOW - 1) }));
      return Promise.reject(new C2AuthError("invalid_grant"));
    }
    return Promise.resolve(toks(4));
  }, "u", NOW);
  check("C2-08 one invalid_grant: re-read and retry with the stored token",
    r4.status === "ok" && r4.accessToken === "a4" && presented.join() === "c2-SECRET-r0,rotated-by-other", presented);

  const ev5: string[] = [];
  const m5 = memStore(stored({ expires_at: iso(NOW - 1) }), ev5);
  const r5 = await getFreshAccessToken(m5.store, () => Promise.reject(new C2AuthError("invalid_grant")), "u", NOW);
  check("C2-08 two invalid_grants: the row is removed and auth_failed", r5.status === "auth_failed" && m5.get() === null &&
    ev5.includes("remove"), ev5);

  // Two invalid_request answers (through the real client) are not a revocation:
  // the credential stays and the result is refresh_failed.
  {
    const ev8: string[] = [];
    const m8 = memStore(stored({ expires_at: iso(NOW - 1) }), ev8);
    const net8 = makeFetch({
      token: [{ status: 400, body: { error: "invalid_request" } }, { status: 400, body: { error: "invalid_request" } }],
    });
    const r8 = await getFreshAccessToken(m8.store, (rt) => refresh(BASE, "cid", "cs", rt, { fetch: net8.fetch }), "u", NOW);
    check("C2-08 invalid_request: refresh_failed, the token row is left in place (never removed)",
      r8.status === "refresh_failed" && m8.get()?.refresh_token === "c2-SECRET-r0" && !ev8.includes("remove") &&
        !ev8.includes("rotate"), { r8, ev8 });
  }

  for (const err of [new C2HttpError(503, "token refresh"), new C2HttpError(400, "token refresh"), new DOMException("t", "TimeoutError"), new TypeError("net")]) {
    const ev6: string[] = [];
    const m6 = memStore(stored({ expires_at: iso(NOW - 1) }), ev6);
    const r6 = await getFreshAccessToken(m6.store, () => Promise.reject(err), "u", NOW);
    check(`C2-08 ${(err as Error).name}: refresh_failed, row untouched`,
      r6.status === "refresh_failed" && m6.get()?.refresh_token === "c2-SECRET-r0" && !ev6.includes("remove") &&
        !ev6.includes("rotate"), ev6);
  }
  const r7 = await getFreshAccessToken(memStore(null, []).store, () => Promise.resolve(toks(7)), "u", NOW);
  check("C2-08 no row: not_connected", r7.status === "not_connected");
}

restoreSentry();
finish();
