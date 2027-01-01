// concept2-connect — start and end the Concept2 Logbook connection (#1002).
// Deployed with JWT verification ON (the default; do NOT use --no-verify-jwt).
//
// The flow is handler.ts; this file only binds it to Deno.serve, the
// environment and the real Supabase client (via strava-import/supaClient.ts).
import { serviceClient } from "../strava-import/supaClient.ts";
import { serveRequest } from "./handler.ts";

Deno.serve((req: Request) => serveRequest(req, { env: (k) => Deno.env.get(k), makeSupa: serviceClient }));
