// store.ts — the concept2_tokens TokenStore over a service-role client (#1002).
//
// Type-only supabase-js import, for the reason strava-import/importer.ts
// gives: the tests drive this with a structural fake and must not need jsr.io
// in their module graph.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { RotatedTokens, StoredTokens, TokenStore } from "./tokens.ts";

const TABLE = "concept2_tokens";

export function createConcept2TokenStore(supa: SupabaseClient, now: () => number = () => Date.now()): TokenStore {
  return {
    async read(userId: string): Promise<StoredTokens | null> {
      const { data, error } = await supa
        .from(TABLE)
        .select("access_token, refresh_token, expires_at, scope")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(`concept2_tokens read failed: ${error.code ?? "unknown"}`);
      return (data as StoredTokens | null) ?? null;
    },

    // `.eq("refresh_token", expectedRefreshToken)` IS the compare-and-swap;
    // see tokens.ts. Removing it makes this last-writer-wins.
    async rotate(userId: string, expectedRefreshToken: string, next: RotatedTokens): Promise<boolean> {
      const { data, error } = await supa
        .from(TABLE)
        .update({
          access_token: next.access_token,
          refresh_token: next.refresh_token,
          expires_at: next.expires_at,
          updated_at: new Date(now()).toISOString(),
        })
        .eq("user_id", userId)
        .eq("refresh_token", expectedRefreshToken)
        .select("user_id");
      if (error) throw new Error(`concept2_tokens rotate failed: ${error.code ?? "unknown"}`);
      return Array.isArray(data) && data.length === 1;
    },

    async remove(userId: string): Promise<void> {
      const { error } = await supa.from(TABLE).delete().eq("user_id", userId);
      if (error) throw new Error(`concept2_tokens delete failed: ${error.code ?? "unknown"}`);
    },
  };
}
