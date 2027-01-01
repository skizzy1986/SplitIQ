// config.ts — the fixed facts of the Concept2 Logbook integration (#1002).
//
// The base URL is chosen by the CONCEPT2_ENV secret from two module constants
// and never read from the environment as a URL: a mistyped secret must not be
// able to point the OAuth exchange (which carries the client secret) at
// another host. Unset or "dev" is the Logbook's development server; anything
// other than "dev" or "production" is a configuration error.

export const CONCEPT2_DEV_BASE = "https://log-dev.concept2.com";
export const CONCEPT2_PRODUCTION_BASE = "https://log.concept2.com";

/** The only scope requested: write results. Nothing here reads the Logbook. */
export const SCOPE = "results:write";

/** Per Concept2 call. The user waits on push, so it is bounded. */
export const HTTP_TIMEOUT_MS = 10000;

/**
 * A 'sending' claim older than this may be taken again. Must equal
 * CONCEPT2_LEASE_MS / 1000 in web/src/constants/concept2.js.
 */
export const LEASE_S = 90;

/** Refresh this many seconds BEFORE the access token actually expires. */
export const EXPIRY_SKEW_S = 300;

/** OAuth state rows older than this are unusable and pruned. */
export const STATE_TTL_MS = 60 * 60 * 1000;

export function resolveBaseUrl(env: string | undefined): { ok: true; base: string } | { ok: false } {
  if (env === undefined || env === "" || env === "dev") return { ok: true, base: CONCEPT2_DEV_BASE };
  if (env === "production") return { ok: true, base: CONCEPT2_PRODUCTION_BASE };
  return { ok: false };
}
