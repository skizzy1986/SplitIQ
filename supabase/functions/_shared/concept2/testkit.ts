// testkit.ts — fakes shared by the Concept2 suites (#1002). Test-only: no
// function imports it.
//
// makeDb: a structural Supabase client over in-memory tables, recording every
// call in order. It supports the calls the Concept2 code makes (select,
// insert, update, delete, upsert; eq, is, lt, gt; maybeSingle; select after a
// write) and models concept2_claim_push the way migration 035 defines it.
//
// makeFetch: a scripted fetch. Each route (token or results) answers from a
// queue; every call is recorded with its URL, headers and body.
export type Row = Record<string, unknown>;
export type Filter = [op: string, col: string, val: unknown];
export type DbCall = { table: string; op: string; payload?: unknown; filters: Filter[]; args?: Row };

export type DbOpts = {
  tables?: Record<string, Row[]>;
  /** Make one table + op fail with this code (e.g. { "concept2_pushes:update": "XX000" }). */
  fail?: Record<string, string>;
  /** The clock the claim model uses. */
  now?: () => number;
  /** Override the claim model's answer. */
  claim?: (args: Row) => unknown;
};

const KEYS: Record<string, string> = {
  concept2_tokens: "user_id",
  concept2_connections: "user_id",
  concept2_oauth_state: "state_hash",
  concept2_pushes: "session_id",
};

export function makeDb(opts: DbOpts = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, rows] of Object.entries(opts.tables ?? {})) tables[k] = rows.map((r) => ({ ...r }));
  const rowsOf = (t: string) => (tables[t] ??= []);
  const log: DbCall[] = [];
  const now = opts.now ?? (() => Date.now());

  const match = (row: Row, filters: Filter[]) =>
    filters.every(([op, col, val]) => {
      if (op === "eq") return row[col] === val;
      if (op === "is") return val === null ? row[col] == null : row[col] === val;
      if (op === "lt") return row[col] != null && Date.parse(String(row[col])) < Date.parse(String(val));
      if (op === "gt") return row[col] != null && Date.parse(String(row[col])) > Date.parse(String(val));
      return false;
    });

  const failed = (c: DbCall) => {
    const code = opts.fail?.[`${c.table}:${c.op}`];
    return code ? { data: null, error: { code } } : null;
  };

  const settle = (c: DbCall, single: boolean, selected: boolean) => {
    const f = failed(c);
    if (f) return f;
    const rows = rowsOf(c.table);
    if (c.op === "select") {
      const hit = rows.filter((r) => match(r, c.filters)).map((r) => ({ ...r }));
      return { data: single ? hit[0] ?? null : hit, error: null };
    }
    if (c.op === "insert") {
      const key = KEYS[c.table];
      const row = c.payload as Row;
      if (key && rows.some((r) => r[key] === row[key])) return { data: null, error: { code: "23505" } };
      rows.push({ ...row });
      return { data: null, error: null };
    }
    if (c.op === "upsert") {
      const key = KEYS[c.table];
      const row = c.payload as Row;
      const i = rows.findIndex((r) => r[key] === row[key]);
      if (i >= 0) rows[i] = { ...rows[i], ...row };
      else rows.push({ ...row });
      return { data: null, error: null };
    }
    if (c.op === "update") {
      const hit = rows.filter((r) => match(r, c.filters));
      for (const r of hit) Object.assign(r, c.payload as Row);
      return { data: selected ? hit.map((r) => ({ ...r })) : null, error: null };
    }
    if (c.op === "delete") {
      const keep = rows.filter((r) => !match(r, c.filters));
      rows.splice(0, rows.length, ...keep);
      return { data: null, error: null };
    }
    return { data: null, error: null };
  };

  const builder = (table: string, op: string, payload?: unknown) => {
    const c: DbCall = { table, op, payload, filters: [] };
    log.push(c);
    let selected = false;
    // deno-lint-ignore no-explicit-any
    const self: any = {
      select: () => {
        selected = true;
        return self;
      },
      maybeSingle: () => Promise.resolve(settle(c, true, selected)),
      // deno-lint-ignore no-explicit-any
      then: (ok: any, bad: any) => Promise.resolve(settle(c, false, selected)).then(ok, bad),
    };
    for (const m of ["eq", "is", "lt", "gt"]) {
      self[m] = (col: string, val: unknown) => {
        c.filters.push([m, col, val]);
        return self;
      };
    }
    return self;
  };

  // concept2_claim_push, as 035 defines it.
  const claimModel = (args: Row) => {
    const pushes = rowsOf("concept2_pushes");
    const userId = args.p_user_id;
    const sessionId = args.p_session_id;
    const lease = Number(args.p_lease_seconds) * 1000;
    const claimId = crypto.randomUUID();
    const t = now();
    const row = pushes.find((r) => r.session_id === sessionId);
    if (!row) {
      pushes.push({
        session_id: sessionId,
        user_id: userId,
        status: "sending",
        claim_id: claimId,
        attempts: 1,
        attempt_started_at: new Date(t).toISOString(),
        sent_at: null,
        c2_result_id: null,
        duplicate: false,
        last_error_code: null,
      });
      return { outcome: "claimed", claim_id: claimId };
    }
    const stale = row.status === "sending" && Date.parse(String(row.attempt_started_at)) < t - lease;
    if (row.user_id === userId && (row.status === "failed" || stale)) {
      Object.assign(row, {
        status: "sending",
        claim_id: claimId,
        attempts: Number(row.attempts) + 1,
        attempt_started_at: new Date(t).toISOString(),
        last_error_code: null,
      });
      return { outcome: "claimed", claim_id: claimId };
    }
    if (row.user_id === userId && row.status === "sent") {
      return { outcome: "sent", c2_result_id: row.c2_result_id, duplicate: row.duplicate };
    }
    return { outcome: "in_flight" };
  };

  const supa = {
    from: (table: string) => ({
      select: (_cols?: string) => builder(table, "select"),
      insert: (row: Row) => builder(table, "insert", row),
      update: (patch: Row) => builder(table, "update", patch),
      delete: () => builder(table, "delete"),
      upsert: (row: Row, _o?: unknown) => builder(table, "upsert", row),
    }),
    rpc: (name: string, args: Row) => {
      const c: DbCall = { table: name, op: "rpc", filters: [], args };
      log.push(c);
      const f = failed(c);
      if (f) return Promise.resolve(f);
      const data = opts.claim ? opts.claim(args) : name === "concept2_claim_push" ? claimModel(args) : null;
      return Promise.resolve({ data, error: null });
    },
  };

  return { supa, tables, rowsOf, log };
}

// ---------------------------------------------------------------------------
// The scripted fetch.
// ---------------------------------------------------------------------------
export type Reply = { status: number; body?: unknown; raw?: string } | "timeout" | "network";
export type FetchCall = { url: string; method: string; headers: Record<string, string>; body: string; hasSignal: boolean };

export function makeFetch(routes: { token?: Reply[]; results?: Reply[] }) {
  const queues = { token: [...(routes.token ?? [])], results: [...(routes.results ?? [])] };
  const calls: FetchCall[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? init.body : "",
      hasSignal: init?.signal instanceof AbortSignal,
    });
    const route = url.endsWith("/oauth/access_token") ? "token" : url.includes("/api/users/me/results") ? "results" : null;
    const reply = route ? queues[route].shift() : undefined;
    if (!reply) return Promise.reject(new Error(`unscripted fetch: ${url}`));
    if (reply === "timeout") return Promise.reject(new DOMException("timed out", "TimeoutError"));
    if (reply === "network") return Promise.reject(new TypeError("error sending request"));
    const text = reply.raw ?? (reply.body === undefined ? "" : JSON.stringify(reply.body));
    return Promise.resolve(new Response(text, { status: reply.status }));
  };
  return { fetch: fetchFn as typeof fetch, calls, left: () => queues };
}

/** A token endpoint success. */
export const tokenOk = (n: number, expiresIn = 7 * 24 * 3600): Reply => ({
  status: 200,
  body: {
    access_token: `c2-SECRET-access-${n}`,
    refresh_token: `c2-SECRET-refresh-${n}`,
    expires_in: expiresIn,
    token_type: "Bearer",
    scope: "results:write",
  },
});

/** A JWT-shaped bearer whose `sub` is the user. Unsigned: the gateway verifies, not the function. */
export function bearer(sub: string): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `Bearer ${b64({ alg: "HS256" })}.${b64({ sub, role: "authenticated" })}.sig`;
}

export type Captured = { fn: string; message: string; context: Record<string, unknown> };
export function captureSink() {
  const captured: Captured[] = [];
  const capture = (fn: string, error: unknown, context: Record<string, unknown>) => {
    captured.push({ fn, message: error instanceof Error ? error.message : String(error), context });
    return Promise.resolve();
  };
  return { captured, capture };
}
