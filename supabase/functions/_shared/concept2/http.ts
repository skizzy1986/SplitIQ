// http.ts — the response helpers the browser-called Concept2 functions share
// (#1002): concept2-connect and concept2-push.

// Same header list as strava-connect, strava-activity and vitals-sync, and for
// the same reason: supabase.functions.invoke goes through the
// Sentry-instrumented global fetch, so sentry-trace and baggage appear in the
// preflight. Dropping either fails the OPTIONS and the request is never sent
// (incident #301).
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, sentry-trace, baggage",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export const preflight = () => new Response("ok", { headers: { ...CORS, "Cache-Control": "no-store" } });

/** The JSON body as a plain object, or null. Never throws. */
export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body != null && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {
    // Expected non-event: an empty or unparseable body is the caller's 400.
    return null;
  }
}

export type CaptureFn = (fn: string, error: unknown, context: Record<string, unknown>) => Promise<void>;
