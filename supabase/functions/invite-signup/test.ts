// invite-signup test suite (#791). Same hand-rolled harness as the other
// functions, run the same way, from supabase/functions:
//
//   deno run --allow-env --allow-read=invite-signup/index.ts invite-signup/test.ts
//
// The read grant is for the static check of index.ts's guards. Everything else
// runs against fakes: no database, no network. Have I Been Pwned is stubbed
// through Deps.pwnedRange (#925). What the SQL does to the rows is migration
// 023's self-test.
import {
  type Claim,
  CONSENT_VERSION,
  type CreateResult,
  type Deps,
  handleSignup,
  hashCode,
  isProductionUrl,
  isRangeBody,
  MIN_PASSWORD,
  normaliseCode,
  PWNED_TIMEOUT_MS,
  pwnedFetchError,
  rangeHasSuffix,
  sha1Hex,
} from "./logic.ts";
import { harness } from "../strava-import/testkit.ts";

const { check, finish } = harness();

// ---- code normalisation and hashing: the same vectors as the mint script ----

check("normalise: case, spaces and hyphens", normaliseCode(" 7k3m-9qwx 2bdf-hj4r ") === "7K3M9QWX2BDFHJ4R");
check("normalise: look-alikes fold (O to 0, I and L to 1)", normaliseCode("0o1il-ab") === "00111AB");
check(
  "hash: sha256 of the normalised code, lower-case hex",
  (await hashCode(normaliseCode("7k3m-9qwx-2bdf-hj4r"))) ===
    "a87ea262d1284861323b30eef0d41fd08450bdc355ff0af898c188c81fe5427e",
);

// ---- production guard ----

check("guard: production URL refused", isProductionUrl("https://swdrueaserjzhuxnzmeu.supabase.co"));
check("guard: dev URL allowed", !isProductionUrl("https://niytwgtsclzuhyggvbhd.supabase.co"));
check("guard: unreadable URL refused", isProductionUrl("not a url"));
check("guard: empty URL refused", isProductionUrl(""));

// ---- the handler, against fakes ----

type Calls = {
  claim: unknown[][];
  release: string[];
  create: unknown[];
  errors: string[];
  errorObjs: unknown[];
  sample: string[];
  pwned: string[];
};

// A range body that does not list the fixture's suffix, padding row included.
const CLEAN_RANGE = "0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n00D4F6E8FA6EECAD2A3AA415EEC418D38EC:2\r\n011053FD0102E94D6AE2F8B83D76FAF94F6:0";

function setup(opts: {
  enabled?: boolean;
  claim?: Claim | (() => Claim | never);
  create?: CreateResult | (() => CreateResult | never);
  sample?: "ok" | "throws" | "off";
  /** The range body pwnedRange answers with, or a function that throws. */
  pwned?: string | (() => never);
} = {}) {
  const calls: Calls = { claim: [], release: [], create: [], errors: [], errorObjs: [], sample: [], pwned: [] };
  const deps: Deps = {
    enabled: opts.enabled ?? true,
    claim: (h, e, ip) => {
      calls.claim.push([h, e, ip]);
      const c = opts.claim ?? { status: "ok", id: "invite-1" };
      return Promise.resolve(typeof c === "function" ? c() : c);
    },
    release: (id) => {
      calls.release.push(id);
      return Promise.resolve();
    },
    createUser: (u) => {
      calls.create.push(u);
      const c = opts.create ?? { ok: true };
      return Promise.resolve(typeof c === "function" ? c() : c);
    },
    loadSampleData: opts.sample === "off" ? undefined : (userId) => {
      calls.sample.push(userId);
      if (opts.sample === "throws") throw new Error("sample down");
      return Promise.resolve();
    },
    pwnedRange: (prefix) => {
      calls.pwned.push(prefix);
      const p = opts.pwned ?? CLEAN_RANGE;
      try {
        return Promise.resolve(typeof p === "function" ? p() : p);
      } catch (error) {
        return Promise.reject(error);
      }
    },
    ipHash: (ip) => Promise.resolve(`h(${ip})`),
    now: () => new Date("2026-11-25T10:00:00Z"),
    onError: (where, error) => {
      calls.errors.push(where);
      calls.errorObjs.push(error);
    },
  };
  return { deps, calls };
}

// 21 characters: well over the minimum (#925).
const good = { email: " Tester@Example.com ", password: "correct horse battery", code: "7k3m-9qwx-2bdf-hj4r", consent: true };

{
  const { deps, calls } = setup();
  const r = await handleSignup(good, "1.2.3.4", deps);
  check("valid code: ok", r.ok === true, r);
  check("valid code: email lower-cased and trimmed for the account", (calls.create[0] as { email: string }).email === "tester@example.com", calls.create);
  const claim = calls.claim[0] as string[];
  check("valid code: claims with the hash, the email and the address hash", claim[0].length === 64 && claim[1] === "tester@example.com" && claim[2] === "h(1.2.3.4)", claim);
  const meta = (calls.create[0] as { appMetadata: Record<string, unknown> }).appMetadata;
  check("valid code: consent recorded in app_metadata, not user_metadata",
    meta.tester === true && meta.invite_id === "invite-1" && meta.consent_version === CONSENT_VERSION &&
      meta.consented_at === "2026-11-25T10:00:00.000Z" && meta.age_declared_18_plus === true, meta);
  check("valid code: consent version is the dated sign-off", CONSENT_VERSION === "2026-11-25", CONSENT_VERSION);
  check("valid code: nothing released", calls.release.length === 0, calls.release);
}

// ---- sample data after the account exists (#799) ----

{
  const { deps, calls } = setup({ create: { ok: true, userId: "user-1" } });
  const r = await handleSignup(good, "ip", deps);
  check("sample data: loaded for the new account, sign-up still ok", r.ok === true && calls.sample.join() === "user-1", { r, calls });
}
{
  const { deps, calls } = setup({ create: { ok: true, userId: "user-1" }, sample: "throws" });
  const r = await handleSignup(good, "ip", deps);
  check("sample data: a failure is reported once and does not fail the sign-up", r.ok === true && calls.errors.join() === "sampleData" && calls.release.length === 0, { r, calls });
}
{
  const { deps, calls } = setup({ create: { ok: true, userId: "user-1" }, sample: "off" });
  const r = await handleSignup(good, "ip", deps);
  check("sample data: switched off, nothing is loaded", r.ok === true && calls.sample.length === 0, { r, calls });
}
{
  const { deps, calls } = setup({ create: { ok: true } });
  const r = await handleSignup(good, "ip", deps);
  check("sample data: no user id back, nothing is loaded", r.ok === true && calls.sample.length === 0, { r, calls });
}
for (const create of [{ ok: false, code: "email_exists" }, { ok: false, code: "weak_password" }, { ok: false }] as CreateResult[]) {
  const { deps, calls } = setup({ create });
  await handleSignup(good, "ip", deps);
  check(`sample data: not loaded when the account was not made (${JSON.stringify(create)})`, calls.sample.length === 0, calls);
}
{
  const { deps, calls } = setup({ claim: { status: "invalid" } });
  await handleSignup(good, "ip", deps);
  check("sample data: not loaded for a bad code", calls.sample.length === 0, calls);
}

const invalidReply = await handleSignup(good, "ip", setup({ claim: { status: "invalid" } }).deps);
check("unknown, expired, reused or mismatched code: invalid", invalidReply.ok === false && invalidReply.error === "invalid", invalidReply);
{
  const { deps, calls } = setup({ claim: { status: "invalid" } });
  await handleSignup(good, "ip", deps);
  check("invalid code: no user is created", calls.create.length === 0, calls.create);
}

{
  const { deps, calls } = setup({ create: { ok: false, code: "email_exists" } });
  const r = await handleSignup(good, "ip", deps);
  check("existing email: same reply as a bad code", JSON.stringify(r) === JSON.stringify(invalidReply), r);
  check("existing email: the code gets its use back", calls.release.join() === "invite-1", calls.release);
  check("existing email: not reported as an error", calls.errors.length === 0, calls.errors);
}
{
  const { deps } = setup({ create: { ok: false, code: "user_already_exists" } });
  const r = await handleSignup(good, "ip", deps);
  check("existing email (older code name): same reply as a bad code", JSON.stringify(r) === JSON.stringify(invalidReply), r);
}

{
  const { deps, calls } = setup({ claim: { status: "rate_limited" } });
  const r = await handleSignup(good, "ip", deps);
  check("rate limited", r.ok === false && r.error === "rate_limited", r);
  check("rate limited: no user is created", calls.create.length === 0, calls.create);
}

{
  const { deps, calls } = setup();
  const r = await handleSignup({ ...good, consent: false }, "ip", deps);
  check("consent false: consent_required", r.ok === false && r.error === "consent_required", r);
  const r2 = await handleSignup({ email: good.email, password: good.password, code: good.code }, "ip", deps);
  check("consent missing: consent_required", r2.ok === false && r2.error === "consent_required", r2);
  const r3 = await handleSignup({ ...good, consent: "true" }, "ip", deps);
  check("consent as a string: consent_required", r3.ok === false && r3.error === "consent_required", r3);
  check("no consent: the code is never touched", calls.claim.length === 0 && calls.create.length === 0, calls);
}

{
  const { deps, calls } = setup();
  const short = await handleSignup({ ...good, password: "short" }, "ip", deps);
  check("short password: weak_password", short.ok === false && short.error === "weak_password", short);
  const long = await handleSignup({ ...good, password: "x".repeat(73) }, "ip", deps);
  check("password over 72 bytes: weak_password", long.ok === false && long.error === "weak_password", long);
  check("weak password: the code is never touched", calls.claim.length === 0, calls.claim);
}
{
  const { deps, calls } = setup({ create: { ok: false, code: "weak_password" } });
  const r = await handleSignup(good, "ip", deps);
  check("server rejects the password: weak_password", r.ok === false && r.error === "weak_password", r);
  check("server rejects the password: the code gets its use back", calls.release.join() === "invite-1", calls.release);
}

for (const [name, body] of [
  ["null body", null],
  ["array body", []],
  ["no email", { ...good, email: undefined }],
  ["bad email", { ...good, email: "nope" }],
  ["password not a string", { ...good, password: 12345678 }],
  ["code too short", { ...good, code: "abc" }],
  ["code with symbols", { ...good, code: "ab!!ab!!ab!!ab!!" }],
] as const) {
  const { deps, calls } = setup();
  const r = await handleSignup(body, "ip", deps);
  check(`malformed (${name}): bad_request, nothing touched`, r.ok === false && r.error === "bad_request" && calls.claim.length === 0, r);
}

{
  const { deps, calls } = setup({ enabled: false });
  const r = await handleSignup(good, "ip", deps);
  check("disabled: refused before anything is read", r.ok === false && r.error === "disabled" && calls.claim.length === 0, r);
}

{
  const { deps, calls } = setup({ claim: () => { throw new Error("db down"); } });
  const r = await handleSignup(good, "ip", deps);
  check("claim throws: server error, reported once, no user", r.ok === false && r.error === "server" && calls.errors.join() === "claim" && calls.create.length === 0, { r, calls });
}
{
  const { deps, calls } = setup({ create: () => { throw new Error("auth down"); } });
  const r = await handleSignup(good, "ip", deps);
  check("createUser throws: server error and the use is released", r.ok === false && r.error === "server" && calls.release.join() === "invite-1", { r, calls });
}
{
  const { deps } = setup({ create: { ok: false, code: "unexpected_failure" } });
  const r = await handleSignup(good, "ip", deps);
  check("createUser fails for another reason: server", r.ok === false && r.error === "server", r);
}

// A reply never carries the code, its hash, the password or the email.
{
  const replies = [
    await handleSignup(good, "ip", setup().deps),
    await handleSignup(good, "ip", setup({ claim: { status: "invalid" } }).deps),
    await handleSignup(good, "ip", setup({ create: { ok: false, code: "email_exists" } }).deps),
  ].map((r) => JSON.stringify(r)).join("");
  const secrets = ["7K3M", "9QWX", "correct horse", "tester@example.com", await hashCode(normaliseCode(good.code))];
  check("replies never echo the code, hash, password or email", secrets.every((s) => !replies.includes(s)), replies);
}

// ---- leaked-password check (#925) ----

const goodHash = await sha1Hex(good.password);
const goodPrefix = goodHash.slice(0, 5);
const goodSuffix = goodHash.slice(5);

check("sha1: \"password\" gives the published vector, upper-case hex", (await sha1Hex("password")) === "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
check("sha1: the fixture's suffix is not in the default range body", !rangeHasSuffix(CLEAN_RANGE, goodSuffix), goodSuffix);
check("minimum: 8 characters (Scott, 3 Dec 2026)", MIN_PASSWORD === 8, MIN_PASSWORD);
check("timeout: 3,000 ms (D3)", PWNED_TIMEOUT_MS === 3000, PWNED_TIMEOUT_MS);

for (const [name, body] of [
  ["lower-case suffix, CRLF", `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${goodSuffix.toLowerCase()}:42\r\n011053FD0102E94D6AE2F8B83D76FAF94F6:0`],
  ["upper-case suffix, LF", `0018A45C4D1DEF81644B54AB7F969B88D65:3\n${goodSuffix}:1\n`],
  ["last row, no line ending", `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${goodSuffix}:7`],
] as const) {
  const { deps, calls } = setup({ pwned: body });
  const r = await handleSignup(good, "ip", deps);
  check(`leaked (${name}): leaked_password`, r.ok === false && r.error === "leaked_password", r);
  check(`leaked (${name}): nothing claimed, created or reported`, calls.claim.length === 0 && calls.create.length === 0 && calls.release.length === 0 && calls.errors.length === 0, calls);
}

{
  const { deps, calls } = setup({ pwned: `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${goodSuffix}:0\r\n` });
  const r = await handleSignup(good, "ip", deps);
  check("padding row: a suffix counted 0 is not a breach, sign-up goes ahead", r.ok === true && calls.claim.length === 1, { r, calls });
}
check("matcher: empty body matches nothing", !rangeHasSuffix("", goodSuffix));
check("matcher: a different suffix does not match", !rangeHasSuffix(`${goodSuffix.slice(0, -1)}0:5`, goodSuffix.slice(0, -1) + "1"));
check("matcher: a suffix is not matched by a prefix of itself", !rangeHasSuffix(`${goodSuffix}:5`, goodSuffix.slice(0, -1)));

{
  const { deps, calls } = setup();
  const r = await handleSignup(good, "ip", deps);
  check("prefix: sign-up ok against a clean range", r.ok === true, r);
  check("prefix: asked once, with 5 upper-case hex characters only", calls.pwned.length === 1 && /^[0-9A-F]{5}$/.test(calls.pwned[0]), calls.pwned);
  check("prefix: it is the first 5 of the password's SHA-1", calls.pwned[0] === goodPrefix, calls.pwned);
}

for (const [name, thrower] of [
  ["unreachable", () => { throw pwnedFetchError(new TypeError("fetch failed")); }],
  ["timed out", () => { throw pwnedFetchError(new DOMException("The operation was aborted due to timeout", "TimeoutError")); }],
  ["status 503", () => { throw new Error("status 503"); }],
] as const) {
  const { deps, calls } = setup({ pwned: thrower });
  const r = await handleSignup(good, "ip", deps);
  check(`breach check ${name}: server (fails closed)`, r.ok === false && r.error === "server", r);
  check(`breach check ${name}: reported once as pwnedCheck`, calls.errors.join() === "pwnedCheck", calls.errors);
  check(`breach check ${name}: no claim, no account, nothing released`, calls.claim.length === 0 && calls.create.length === 0 && calls.release.length === 0, calls);
}
for (const [name, body] of [
  ["empty 200", ""],
  ["HTML 200", "<!doctype html><html><body>Sign in to the Wi-Fi</body></html>"],
  ["one bad row", `0018A45C4D1DEF81644B54AB7F969B88D65:1\r\nnot a row`],
] as const) {
  const { deps, calls } = setup({ pwned: body });
  const r = await handleSignup(good, "ip", deps);
  check(`breach check ${name}: server (fails closed)`, r.ok === false && r.error === "server", r);
  check(`breach check ${name}: no claim, no account, nothing released`, calls.claim.length === 0 && calls.create.length === 0 && calls.release.length === 0, calls);
  check(`breach check ${name}: Sentry gets "malformed"`, calls.errors.join() === "pwnedCheck" && (calls.errorObjs[0] as Error).message === "pwnedRange failed: malformed", calls.errorObjs);
}
check("isRangeBody: the default padded body is a range body", isRangeBody(CLEAN_RANGE));
check("isRangeBody: lower-case hex and a trailing newline are fine", isRangeBody("0018a45c4d1def81644b54ab7f969b88d65:1\n"));
{
  const { deps, calls } = setup({ pwned: () => { throw pwnedFetchError(new DOMException("x", "TimeoutError")); } });
  await handleSignup(good, "ip", deps);
  check("breach check timed out: Sentry gets the cleaned reason", (calls.errorObjs[0] as Error).message === "pwnedRange failed: timeout", calls.errorObjs);
}
{
  const { deps, calls } = setup({ pwned: () => { throw new Error("status 503"); } });
  await handleSignup(good, "ip", deps);
  check("breach check status 503: Sentry gets the status", (calls.errorObjs[0] as Error).message === "pwnedRange failed: status 503", calls.errorObjs);
}

check("pwnedFetchError: a timeout is \"timeout\"", pwnedFetchError(new DOMException("x", "TimeoutError")).message === "timeout");
{
  const raw = new TypeError("fetch failed", { cause: new Error(`error sending request for url (https://api.pwnedpasswords.com/range/${goodPrefix})`) });
  const e = pwnedFetchError(raw);
  check("pwnedFetchError: anything else is \"unreachable\", without the URL or a cause", e.message === "unreachable" && e.cause === undefined, e);
  check("pwnedFetchError: tolerates a thrown non-error", pwnedFetchError(null).message === "unreachable" && pwnedFetchError("x").message === "unreachable");
}

// Ordering: nothing reaches the breach check that an earlier step refuses (D4).
{
  const { deps, calls } = setup();
  const short = await handleSignup({ ...good, password: "x".repeat(MIN_PASSWORD - 1) }, "ip", deps);
  check("boundary: 7 characters is weak_password", short.ok === false && short.error === "weak_password", short);
  await handleSignup({ ...good, password: "x".repeat(73) }, "ip", deps);
  await handleSignup({ ...good, consent: false }, "ip", deps);
  await handleSignup({ ...good, email: "nope" }, "ip", deps);
  await handleSignup(null, "ip", deps);
  check("ordering: short, over 72 bytes, no consent and malformed never ask the breach API", calls.pwned.length === 0 && calls.claim.length === 0, calls);
}
{
  const { deps, calls } = setup({ enabled: false });
  await handleSignup(good, "ip", deps);
  check("ordering: disabled never asks the breach API", calls.pwned.length === 0, calls.pwned);
}
{
  const { deps, calls } = setup();
  const r = await handleSignup({ ...good, password: "y".repeat(MIN_PASSWORD) }, "ip", deps);
  check("boundary: 8 characters is accepted", r.ok === true && calls.pwned.length === 1 && calls.claim.length === 1, { r, calls });
}
{
  const { deps, calls } = setup({ pwned: `${goodSuffix}:9` });
  await handleSignup(good, "ip", deps);
  check("ordering: breach check before the claim; a leak never claims", calls.pwned.length === 1 && calls.claim.length === 0, calls);
}

// Replies and Sentry never carry the password, its full hash or its prefix,
// even when the dependency throws an error that names them.
{
  const outcomes = [
    setup({ pwned: `${goodSuffix}:9` }),
    setup({ pwned: () => { throw new Error(`fetch https://api.pwnedpasswords.com/range/${goodPrefix} for ${good.password} (${goodHash})`); } }),
    setup({ pwned: () => { throw pwnedFetchError(new TypeError(`url ${goodPrefix}`)); } }),
    setup({ pwned: () => { throw new Error("status 503"); } }),
  ];
  const replies: string[] = [];
  for (const o of outcomes) replies.push(JSON.stringify(await handleSignup(good, "ip", o.deps)));
  const reported = outcomes.flatMap((o) => o.calls.errorObjs).map((e) => {
    const err = e as Error;
    return `${err.message} ${err.stack ?? ""} ${String(err.cause ?? "")}`;
  }).join(" ");
  const secrets = [good.password, goodHash, goodPrefix, goodSuffix];
  check("leak check: replies never carry the password, hash or prefix", secrets.every((s) => !replies.join("").includes(s)), replies);
  check("leak check: errors reported never carry the password, hash or prefix", reported.length > 0 && secrets.every((s) => !reported.includes(s)), reported);
  check("leak check: an error naming them is reported as unknown", (outcomes[1].calls.errorObjs[0] as Error).message === "pwnedRange failed: unknown", outcomes[1].calls.errorObjs);
}

// ---- index.ts guards, read as text ----

const src = await Deno.readTextFile("invite-signup/index.ts");
check("index.ts: needs INVITE_SIGNUP_ENABLED=true", src.includes('Deno.env.get("INVITE_SIGNUP_ENABLED") === "true"'));
check("index.ts: refuses the production project", src.includes("!isProductionUrl(url)"));
check("index.ts: users are created with the admin API, confirmed, no email sent", src.includes("auth.admin.createUser") && src.includes("email_confirm: true"));
check("index.ts: never reports the email, the code or the password to Sentry", !/captureFunctionError\([^)]*(email|password|code\b)/.test(src.replace(/where: "[a-zA-Z]+"/g, "")));

check("index.ts: sample data goes through the service-role sample_data_load RPC", src.includes('admin.rpc("sample_data_load", { p_user_id: userId })'));
check("index.ts: INVITE_SAMPLE_DATA=false switches the sample load off", src.includes('Deno.env.get("INVITE_SAMPLE_DATA") === "false"'));
const sampleBlock = src.slice(src.indexOf("loadSampleData:"), src.indexOf("// Identifiers and the step only"));
check("index.ts: the sample load never touches the email, password or code", !/email|password|code\b/.test(sampleBlock), sampleBlock);

// The breach check's wiring (#925): one fetch, built from the prefix only, with
// the 3 s timeout and padding, and no custom User-Agent.
const pwnedStart = src.indexOf("async function pwnedRange(");
const pwnedBlock = src.slice(pwnedStart, src.indexOf("\n}\n", pwnedStart) + 2);
check("index.ts: pwnedRange is defined and wired into the handler", pwnedStart > 0 && /\n\s+pwnedRange,\n/.test(src), pwnedStart);
check("index.ts: pwnedRange uses AbortSignal.timeout(PWNED_TIMEOUT_MS)", pwnedBlock.includes("signal: AbortSignal.timeout(PWNED_TIMEOUT_MS)"), pwnedBlock);
check("index.ts: pwnedRange asks with Add-Padding", pwnedBlock.includes('"Add-Padding": "true"'), pwnedBlock);
check("index.ts: the range URL is built from the prefix only",
  pwnedBlock.includes("fetch(`https://api.pwnedpasswords.com/range/${prefix}`") &&
    (pwnedBlock.match(/\$\{[^}]*\}/g) ?? []).every((x) => x === "${prefix}" || x === "${res.status}"),
  pwnedBlock.match(/\$\{[^}]*\}/g));
check("index.ts: pwnedRange never mentions the password", !/password/i.test(pwnedBlock.replaceAll("api.pwnedpasswords.com", "")), pwnedBlock);
const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
check("index.ts: no custom User-Agent; the only header sent is Add-Padding (D9)",
  !/user-agent/i.test(code) && pwnedBlock.includes('headers: { "Add-Padding": "true" },'), pwnedBlock);
check("index.ts: every fetch failure in pwnedRange is cleaned", (pwnedBlock.match(/throw pwnedFetchError\(error\)/g) ?? []).length === 2 && !/throw error\b/.test(pwnedBlock), pwnedBlock);
check("index.ts: the only outbound call is the range API", (src.match(/\bfetch\(/g) ?? []).length === 1, src.match(/\bfetch\(/g));

finish();
