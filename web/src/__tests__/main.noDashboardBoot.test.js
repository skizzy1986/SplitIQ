import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';
import { parse } from 'espree';

// What this pins (#467): main.jsx used to pull the dashboard bootstrap into
// the shared first-paint chunk. RouteRoot.noDashboardBoot.test.jsx covers
// what RouteRoot reaches; this covers the entry file itself. A size-budget
// guard is a follow-up (decision 3): about 12 KB of squat/row slack would
// still let a revert pass npm run size.
//
// Since #871 it is an allow-list, read by a parser rather than a pattern:
// main.jsx loads exactly these nine specifiers through static imports, and
// nothing else. Adding one (the dashboard's query client, supabaseClient,
// AuthGate, any package) or dropping one fails, and so does loading anything
// another way (import(), require(), a re-export, import.meta), whatever the
// specifier. Text in a comment is not an import, so it cannot trip this.
const MAIN = readFileSync(resolve(cwd(), 'src/main.jsx'), 'utf8');

const ALLOWED = [
  'react',
  'react-dom/client',
  '@sentry/react',
  './RouteRoot.jsx',
  './utils/sentry.js',
  './components/ErrorFallback.jsx',
  './constants/themeValues.js',
  './utils/themeCss.js',
  './fonts.css',
];

function visit(node, fn) {
  fn(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range') continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child.type === 'string') visit(child, fn);
    }
  }
}

const quoted = (n) =>
  n?.type === 'Literal' && typeof n.value === 'string'
    ? `'${n.value}'`
    : '<not a plain string>';

// Everything a source loads. A static import is its bare specifier, the only
// form the allow-list can match; every other way of loading is labelled with
// its form and line, so it shows in the failure and never matches.
function loads(src) {
  const ast = parse(src, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
    loc: true,
  });
  const out = [];
  const at = (n) => `line ${n.loc.start.line}`;
  visit(ast, (n) => {
    if (n.type === 'ImportDeclaration') out.push(n.source.value);
    else if (
      (n.type === 'ExportAllDeclaration' ||
        n.type === 'ExportNamedDeclaration') &&
      n.source
    )
      out.push(`re-export from '${n.source.value}' (${at(n)})`);
    else if (n.type === 'ImportExpression')
      out.push(`import(${quoted(n.source)}) (${at(n)})`);
    else if (
      n.type === 'CallExpression' &&
      n.callee.type === 'Identifier' &&
      n.callee.name === 'require'
    )
      out.push(`require(${quoted(n.arguments[0])}) (${at(n)})`);
    else if (n.type === 'MetaProperty' && n.meta.name === 'import')
      out.push(`import.meta (${at(n)})`);
  });
  return out;
}

const sorted = (list) => [...list].sort();

describe('main.jsx stays free of the dashboard bootstrap', () => {
  it('loads exactly the nine allowed specifiers, by static import only', () => {
    expect(ALLOWED).toHaveLength(9);
    expect(sorted(loads(MAIN))).toEqual(sorted(ALLOWED));
  });

  // The reader itself, on forms the old pattern missed or misread.
  it.each([
    ["import('./x.js');", ["import('./x.js') (line 1)"]],
    ['import(`./${name}.js`);', ['import(<not a plain string>) (line 1)']],
    [
      "const q = require('@tanstack/query-core');",
      ["require('@tanstack/query-core') (line 1)"],
    ],
    [
      "export { supabase } from './supabaseClient.js';",
      ["re-export from './supabaseClient.js' (line 1)"],
    ],
    [
      "export * from './views/AuthGate.jsx';",
      ["re-export from './views/AuthGate.jsx' (line 1)"],
    ],
    ['import\'./a.css\';import{b}from"./b.js";', ['./a.css', './b.js']],
    ["import.meta.glob('./views/*.jsx');", ['import.meta (line 1)']],
    ["// import x from 'react-query'\n/* from '@capacitor/core' */", []],
    ['const s = "import x from \'react-query\'";', []],
  ])('reads %j as %j', (src, expected) => {
    expect(loads(src)).toEqual(expected);
  });
});
