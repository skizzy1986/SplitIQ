# invite-signup (#791)

Lets a tester with an invite code create their own account and choose their own
password, on the **dev** project only. Public sign-up stays off.

**Never deploy this to production** (`swdrueaserjzhuxnzmeu`). Testers never get
a production account (D32). The function refuses to run there, and does nothing
unless `INVITE_SIGNUP_ENABLED=true` is set as a secret on dev.

## Request and reply

```
POST /functions/v1/invite-signup
{ "email": "...", "password": "...", "code": "7K3M-9QWX-2BDF-HJ4R", "consent": true }
```

Reply is `{ "ok": true }` or `{ "ok": false, "error": "<code>" }`. The error codes
are `invalid`, `weak_password`, `leaked_password`, `consent_required`,
`rate_limited`, `bad_request`, `disabled` and `server`. `invalid` covers an
unknown, expired, revoked, used-up or wrong-email code **and** an email that
already has an account, so the reply never says which.

- `weak_password`: shorter than 8 characters or longer than 72 bytes (#925).
  No composition rules.
- `leaked_password`: the password appears in a known breach (#925).
- `server` also covers the breach check being unreachable, slow (over 3 s) or
  answering anything but 200: the function fails closed.

## How it works

Before anything touches the code, the body is checked in this order: enabled,
well-formed, consent ticked, password length. A refusal at any of these steps
costs no attempt and no use of the code.

1. **Leaked-password check (#925).** `logic.ts` takes the password's SHA-1 and
   sends only its first 5 hex characters to Have I Been Pwned's range API
   (`https://api.pwnedpasswords.com/range/<prefix>`, header `Add-Padding: true`,
   3 s timeout, no retry, no custom User-Agent). It matches the other 35
   characters against the reply, ignoring the padding rows counted 0. A match
   answers `leaked_password`. An API that cannot answer, or a 200 whose body
   is not a range reply (empty, or an HTML page from something in front of
   the API), gives `server` and a Sentry report (`where: pwnedCheck`, the
   reason only: `timeout`, `unreachable`, `malformed` or `status <n>`).
   Either way nothing is claimed. Nothing is
   written on this step, and the password, its hash and the prefix never reach
   a reply or Sentry.
2. `logic.ts` normalises the code, hashes it (SHA-256), and calls
   `invite_signup_claim` (migration `023_invite_codes.sql`). That function checks
   the code, takes one use, applies the rate limit and records the attempt, all in
   one atomic step.
3. It creates a confirmed user with the Auth admin API. The consent record and
   the invite id go in `app_metadata`, which the user cannot edit.
4. If the account could not be made, `invite_signup_release` gives the use back.
5. Once the account exists, it calls `sample_data_load` (migration
   `024_sample_data.sql`, #799) to stage about 8 weeks of made-up, labelled
   sessions in that account so the first screens are not blank. A failure there
   is reported and swallowed: the sign-up still succeeds. Set the secret
   `INVITE_SAMPLE_DATA=false` to switch this off.

The code itself is never stored; only its hash. Callers are recorded only as an
HMAC of their address, keyed with the service key.

## Deploying (Scott, dev only, after migration 023 is applied to dev)

Deployed to SplitIQ dev (`niytwgtsclzuhyggvbhd`) as v1 on 25 Nov 2026 about
6:30 PM Perth (AWST), after 023 was applied there on Scott's yes. That build
came from #812's branch (this function plus the sample-data auto-load), not
from this PR alone. Until `INVITE_SIGNUP_ENABLED=true` is set as a secret on
dev, it answers `disabled`.

```
supabase secrets set INVITE_SIGNUP_ENABLED=true --project-ref niytwgtsclzuhyggvbhd
supabase functions deploy invite-signup --no-verify-jwt --project-ref niytwgtsclzuhyggvbhd
```

`--no-verify-jwt` is needed because the caller has no session yet. The function
makes its own checks (see above).

v2 (#925: leaked-password check, 8-character minimum): deployed to dev on
4 Dec 2026 at 8:54 AM Perth, on Scott's yes, from `main` at `d45ccd8` (#938).
That was the platform's version 5, with `verify_jwt` still off. Smoke checks
used a made-up code and a placeholder email:
- a 7-character password got `weak_password`;
- `password123` got `leaked_password`;
- a random password got `invalid`, because the made-up code was refused.

The random-password check added one attempt to the rate-limit ledger.

## Minting a code

`node web/scripts/mint-invite-code.mjs --uses 1 --days 14 [--email x@y.z] [--note "Paul"]`
prints the code once, and the SQL to insert its hash. Run that SQL on dev only.

## Sample data (#799)

Every staged row is labelled `[Sample] ...`, carries `source = 'sample'` where
the table has one, and is listed in `public.sample_data_rows`. A tester clears
exactly those rows with `select clear_my_sample_data()` (a Settings button can
call it later); from SQL, `select sample_data_clear('<user id>')`. To load again
for an existing account: `select sample_data_load('<user id>')` as service_role
(add `, null, true` to force it into an account that already has sessions).

## Tests

From `supabase/functions`:
`deno run --allow-env --allow-read=invite-signup/index.ts invite-signup/test.ts`

No network: Have I Been Pwned is stubbed through `Deps.pwnedRange`, and the
`index.ts` wiring (timeout, padding header, URL from the prefix only, cleaned
errors) is checked as text.
