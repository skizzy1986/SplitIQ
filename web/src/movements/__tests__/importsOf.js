// Test helper, never shipped: which modules a movement.js loads (#758). Read
// from its source, so a bare side-effect import counts as much as a named one.
// Every module specifier a source file loads statically: `import … from`,
// a bare `import '…'`, and `export … from`, in either quote style.
const IMPORT = /\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?(['"])([^'"\n]+)\1/g;
const EXPORT_FROM =
  /\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g;
export const importsOf = (src) =>
  [...src.matchAll(IMPORT), ...src.matchAll(EXPORT_FROM)].map((m) => m[2]);

// What a movement.js loads from outside its own constants folder.
export function foreignImports(id, src) {
  const specs = importsOf(src);
  const out = specs
    .filter((f) => !f.startsWith(`../../${id}/constants/`))
    .map((f) => `imports ${f}`);
  if (!specs.length) out.push('imports no constants');
  if (/\bimport\s*\(/.test(src)) out.push('imports at run time');
  return out;
}
