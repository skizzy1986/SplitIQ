// The Concept2 Logbook push (#1002) is off unless the build sets
// VITE_CONCEPT2_ENABLED=true. Its tables and functions are not on production
// until Concept2 approves the client, so a build without the flag must not
// read them.
export function isConcept2Enabled(env = import.meta.env) {
  return env?.VITE_CONCEPT2_ENABLED === 'true';
}
