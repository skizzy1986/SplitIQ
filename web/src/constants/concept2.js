// Concept2 Logbook push (#1002). Plain data.

// How long a 'sending' push row holds its claim. Must equal LEASE_S in
// supabase/functions/_shared/concept2/config.ts: past it the server lets the
// session be claimed again, so the browser reads the row as failed.
export const CONCEPT2_LEASE_MS = 90000;

// Concept2's weight classes: Heavyweight and Lightweight.
export const CONCEPT2_WEIGHT_CLASSES = ['H', 'L'];
