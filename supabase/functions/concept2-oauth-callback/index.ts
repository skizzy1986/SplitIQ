// concept2-oauth-callback — where Concept2 sends the browser back (#1002).
// Deployed with --no-verify-jwt: a browser redirect carries no session JWT.
// The rules that follow from being public are in handler.ts.
//
// This file only binds handler.ts to Deno.serve, the environment and the real
// Supabase client (via strava-import/supaClient.ts).
import { serviceClient } from "../strava-import/supaClient.ts";
import { handleCallback } from "./handler.ts";

Deno.serve((req: Request) => handleCallback(req, { env: (k) => Deno.env.get(k), makeSupa: serviceClient }));
