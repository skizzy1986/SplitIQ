// invite-signup logic (#791). Pure and dependency-injected so test.ts can drive
// every branch without a database or a network. index.ts wires the real ones.
//
// Contract with the testers form:
//   request   { email, password, code, consent: true }
//   response  { ok: true }  or  { ok: false, error }  — always HTTP 200 for the
//             outcomes below; only an unexpected failure is a 500.
//   error     invalid         the code or the details were not accepted. One
//                             answer for an unknown, expired, revoked, used-up or
//                             email-mismatched code AND for an email that already
//                             has an account, so the reply never says which.
//             weak_password   the password is too short or too weak
//             leaked_password the password is in a known breach (Have I Been
//                             Pwned's range API, #925); choose another
//             consent_required the consent tick was not sent
//             rate_limited    too many attempts; try again later
//             bad_request     a field is missing or malformed
//             disabled        this project does not take invite sign-ups
//             server          anything unexpected, including the breach check
//                             being unreachable: it fails closed (#925)
// The reply never contains the code, its hash, or any secret.

export const PRODUCTION_REF = "swdrueaserjzhuxnzmeu";

// The wording the tick refers to. Dated when Scott signed off the
// notice on 25 Nov 2026.
export const CONSENT_VERSION = "2026-11-25";

// 8, no composition rules. Scott's call on 3 Dec 2026 (#925), changing Gate 2
// D2's 15: the leaked-password check below carries most of the protection.
export const MIN_PASSWORD = 8;
// bcrypt, which GoTrue uses, ignores everything past 72 bytes.
export const MAX_PASSWORD_BYTES = 72;

export type ErrorCode =
  | "invalid"
  | "weak_password"
  | "leaked_password"
  | "consent_required"
  | "rate_limited"
  | "bad_request"
  | "disabled"
  | "server";

export type Reply = { ok: true } | { ok: false; error: ErrorCode };

export type Claim = { status: "ok"; id: string } | { status: "invalid" | "rate_limited" };

export type CreateResult = { ok: true; userId?: string } | { ok: false; code?: string };

export type Deps = {
  enabled: boolean;
  claim(codeHash: string, email: string, ipHash: string): Promise<Claim>;
  release(id: string): Promise<void>;
  createUser(
    user: { email: string; password: string; appMetadata: Record<string, unknown> },
  ): Promise<CreateResult>;
  /** Stages the made-up sample sessions in the new account (#799). Optional:
   *  absent when INVITE_SAMPLE_DATA=false. A failure never fails the sign-up. */
  loadSampleData?(userId: string): Promise<void>;
  /** The body of Have I Been Pwned's range API for a 5-character SHA-1
   *  prefix (#925). Throws, with a cleaned message, when it cannot answer. */
  pwnedRange(prefix: string): Promise<string>;
  ipHash(ip: string): Promise<string>;
  now(): Date;
  onError(where: string, error: unknown): Promise<void> | void;
};

/** Upper case, no spaces or hyphens, and Crockford's look-alike letters folded
 *  (O to 0, I and L to 1). web/scripts/mint-invite-code.mjs does the same. */
export function normaliseCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

export async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** The function refuses to run against production, whatever else is set. */
export function isProductionUrl(url: string): boolean {
  try {
    return new URL(url).hostname.split(".")[0] === PRODUCTION_REF;
  } catch {
    return true; // an unreadable URL is not a project we know is safe
  }
}

// One try, no retry: a sign-up that waits longer than this has failed (#925, D3).
export const PWNED_TIMEOUT_MS = 3000;

/** SHA-1 as upper-case hex, the form Have I Been Pwned's range API uses. */
export async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

/** True when a range body lists `suffix` with a count above 0. With
 *  Add-Padding the API pads the body with made-up suffixes counted 0, so
 *  those rows are not breaches. */
export function rangeHasSuffix(body: string, suffix: string): boolean {
  const want = suffix.toUpperCase();
  return body.split(/\r?\n/).some((line) => {
    const [s, count] = line.trim().split(":");
    return s?.toUpperCase() === want && Number(count) > 0;
  });
}

/** True when a body looks like a real range reply: at least one row, and every
 *  non-blank row is a 35-character hex suffix and a count. With Add-Padding a
 *  genuine reply is never empty, so anything else came from something in front
 *  of the API (a captive portal, an error page) and must not pass as "clean". */
export function isRangeBody(body: string): boolean {
  const rows = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return rows.length > 0 && rows.every((line) => /^[0-9A-F]{35}:\d+$/i.test(line));
}

/** What index.ts throws when the fetch itself fails. Deno's fetch error
 *  carries the URL, and with it the prefix, so it never travels on. */
export function pwnedFetchError(error: unknown): Error {
  return new Error((error as { name?: unknown } | null)?.name === "TimeoutError" ? "timeout" : "unreachable");
}

// Defence in depth for whatever pwnedRange throws: only these words reach Sentry.
const PWNED_REASON = /^(timeout|unreachable|malformed|status \d{3})$/;

function pwnedReport(error: unknown): Error {
  const message = (error as { message?: unknown } | null)?.message;
  const reason = typeof message === "string" && PWNED_REASON.test(message) ? message : "unknown";
  return new Error(`pwnedRange failed: ${reason}`);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Parsed = { email: string; password: string; code: string };

function parse(body: unknown): Parsed | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.email !== "string" || typeof b.password !== "string" || typeof b.code !== "string") {
    return null;
  }
  const email = b.email.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return null;
  const code = normaliseCode(b.code);
  if (code.length < 8 || code.length > 40 || !/^[0-9A-Z]+$/.test(code)) return null;
  return { email, password: b.password, code };
}

export async function handleSignup(body: unknown, ip: string, deps: Deps): Promise<Reply> {
  if (!deps.enabled) return { ok: false, error: "disabled" };

  const parsed = parse(body);
  if (!parsed) return { ok: false, error: "bad_request" };
  const { email, password, code } = parsed;

  // Checked before the code is touched, so a form mistake costs no attempt
  // and no use of the code.
  if ((body as Record<string, unknown>).consent !== true) {
    return { ok: false, error: "consent_required" };
  }
  if (
    password.length < MIN_PASSWORD ||
    new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES
  ) {
    return { ok: false, error: "weak_password" };
  }

  // Before the claim, so a leaked password costs no attempt and no use of the
  // code (#925, D4). Only the first 5 characters of the hash leave the function.
  const hash = await sha1Hex(password);
  let range: string;
  try {
    range = await deps.pwnedRange(hash.slice(0, 5));
    // A 200 that is not a range body fails closed too (D3).
    if (!isRangeBody(range)) throw new Error("malformed");
  } catch (error) {
    await deps.onError("pwnedCheck", pwnedReport(error));
    return { ok: false, error: "server" };
  }
  if (rangeHasSuffix(range, hash.slice(5))) return { ok: false, error: "leaked_password" };

  let claim: Claim;
  try {
    claim = await deps.claim(await hashCode(code), email, await deps.ipHash(ip));
  } catch (error) {
    await deps.onError("claim", error);
    return { ok: false, error: "server" };
  }
  if (claim.status === "rate_limited") return { ok: false, error: "rate_limited" };
  if (claim.status !== "ok") return { ok: false, error: "invalid" };

  const consentedAt = deps.now().toISOString();
  let created: CreateResult;
  try {
    created = await deps.createUser({
      email,
      password,
      // app_metadata, not user_metadata: a signed-in user can edit their own
      // user_metadata, but not this.
      appMetadata: {
        tester: true,
        invite_id: claim.id,
        consent_version: CONSENT_VERSION,
        consented_at: consentedAt,
        age_declared_18_plus: true,
      },
    });
  } catch (error) {
    created = { ok: false };
    await deps.onError("createUser", error);
  }

  if (created.ok) {
    // The account exists and the tester can sign in, so a failure here is
    // reported and swallowed: an empty account is a nuisance, a refused
    // sign-up with a spent code is worse.
    if (deps.loadSampleData && created.userId) {
      try {
        await deps.loadSampleData(created.userId);
      } catch (error) {
        await deps.onError("sampleData", error);
      }
    }
    return { ok: true };
  }

  // The account was not made, so the code gets its use back.
  try {
    await deps.release(claim.id);
  } catch (error) {
    await deps.onError("release", error);
  }
  if (created.code === "weak_password") return { ok: false, error: "weak_password" };
  // An email that already has an account looks exactly like a bad code.
  if (created.code === "email_exists" || created.code === "user_already_exists") {
    return { ok: false, error: "invalid" };
  }
  await deps.onError("createUser", new Error(`createUser failed: ${created.code ?? "unknown"}`));
  return { ok: false, error: "server" };
}
