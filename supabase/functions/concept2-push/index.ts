// concept2-push — send one live erg session to the Concept2 Logbook (#1002).
// Deployed with JWT verification ON (the default; do NOT use --no-verify-jwt):
// the user id is read from the verified bearer, and nothing else identifies
// the caller.
//
// The flow is handler.ts; this file only binds it to Deno.serve, the
// environment and the real Supabase client (the one value import of
// supabase-js, via strava-import/supaClient.ts).
import { serviceClient } from "../strava-import/supaClient.ts";
import { serveRequest } from "./handler.ts";

Deno.serve((req: Request) => serveRequest(req, { env: (k) => Deno.env.get(k), makeSupa: serviceClient }));
