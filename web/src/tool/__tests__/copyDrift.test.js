import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { parse } from 'espree';

// The copy drift guard (#898): every word the shell shows comes from the
// movement's copy, never from a literal in the component, or a second movement
// would show the squat's words. Static, like layering.test.js: each non-test
// .jsx in the folders below is parsed (espree, JSX on) and two things are
// flagged:
//   1. JSX text with a letter in it;
//   2. a string or template literal with a letter that reaches a JSX child or
//      a visible attribute, directly or through ?:, &&, ||, ?? , + or a
//      template.
// A literal with no letter passes: punctuation (' / ', ' · ', '…') and the
// {' '} spacers carry no words to translate or to get wrong.
//
// What it cannot see: a string a helper returns, a literal in a .js file, one
// passed as a call argument or inside an object, and a prop that is not in
// VISIBLE below (label=, heading=). ToolApp.test.jsx is the second guard for
// those: it renders the shell with sentinel copy and fails on a squat word,
// in the states it renders.
const SRC = join(process.cwd(), 'src');
const FOLDERS = ['tool', 'squat'];
// The files the guard must find, so it cannot pass by finding nothing.
const FLOOR = 21;

const LETTER = /\p{L}/u;
const VISIBLE = new Set([
  'aria-label',
  'aria-valuetext',
  'aria-description',
  'title',
  'placeholder',
  'alt',
]);

const relativeToSrc = (p) => relative(SRC, p).split(sep).join('/');

function jsxFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : jsxFiles(p);
    return e.name.endsWith('.jsx') ? [p] : [];
  });
}

// The same set, found a second way: the count the guard reports must match it.
const walkCount = (dir) =>
  readdirSync(dir, { recursive: true }).filter(
    (p) => p.endsWith('.jsx') && !p.split(sep).includes('__tests__')
  ).length;

function visit(node, fn, parent = null) {
  fn(node, parent);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range') continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child.type === 'string') visit(child, fn, node);
    }
  }
}

// The literals an expression can hand over as text.
function prose(expr) {
  switch (expr?.type) {
    case 'Literal':
      return typeof expr.value === 'string' && LETTER.test(expr.value)
        ? [expr]
        : [];
    case 'TemplateLiteral':
      return expr.quasis.some((q) => LETTER.test(q.value.cooked ?? ''))
        ? [expr]
        : expr.expressions.flatMap(prose);
    case 'ConditionalExpression':
      return [...prose(expr.consequent), ...prose(expr.alternate)];
    case 'LogicalExpression':
      return [...prose(expr.left), ...prose(expr.right)];
    case 'BinaryExpression':
      return expr.operator === '+'
        ? [...prose(expr.left), ...prose(expr.right)]
        : [];
    default:
      return [];
  }
}

const isJsxParent = (n) =>
  n?.type === 'JSXElement' || n?.type === 'JSXFragment';
const where = (n, src) =>
  `line ${n.loc.start.line}: ${JSON.stringify(src.slice(...n.range).trim())}`;

function inlineProse(src) {
  const ast = parse(src, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
    loc: true,
    range: true,
  });
  const found = [];
  visit(ast, (n, parent) => {
    if (n.type === 'JSXText') {
      if (LETTER.test(n.value)) found.push(where(n, src));
    } else if (n.type === 'JSXExpressionContainer' && isJsxParent(parent)) {
      found.push(...prose(n.expression).map((l) => where(l, src)));
    } else if (
      n.type === 'JSXAttribute' &&
      n.name.type === 'JSXIdentifier' &&
      VISIBLE.has(n.name.name) &&
      n.value
    ) {
      const value =
        n.value.type === 'JSXExpressionContainer'
          ? n.value.expression
          : n.value;
      found.push(...prose(value).map((l) => where(l, src)));
    }
  });
  return found;
}

describe('copy drift guard (#898)', () => {
  const files = FOLDERS.flatMap((f) => jsxFiles(join(SRC, f)));
  const n = files.length;

  it(`finds no inline prose in ${n} files`, () => {
    expect(n).toBe(
      FOLDERS.reduce((sum, f) => sum + walkCount(join(SRC, f)), 0)
    );
    expect(n).toBeGreaterThanOrEqual(FLOOR);
    const found = files.flatMap((f) =>
      inlineProse(readFileSync(f, 'utf8')).map(
        (p) => `${relativeToSrc(f)} ${p}`
      )
    );
    expect(found).toEqual([]);
  });

  it.each([
    ['JSX text', '<p>Clear selection</p>'],
    ['a string child', "<p>{'Clear selection'}</p>"],
    ['a template child', '<p>{`Clear ${x}`}</p>'],
    ['a string inside a template', "<p>{`${a}${'Clear'}`}</p>"],
    ['either side of ?:', "<p>{a ? b : 'Loading'}</p>"],
    ['the right of &&', "<p>{a && 'Loading'}</p>"],
    ['the right of ||', "<p>{a || 'Loading'}</p>"],
    ['the right of ??', "<p>{a ?? 'Loading'}</p>"],
    ['either side of +', "<p>{a + ' muscles'}</p>"],
    ['a fragment child', '<>Loading</>'],
    ['an aria-label', '<b aria-label="Close" />'],
    ['an aria-valuetext', '<b aria-valuetext={`${t} s`} />'],
    ['an aria-description', "<b aria-description={'Shown'} />"],
    ['a title', "<b title={a ? 'Light' : b} />"],
    ['a placeholder', '<input placeholder="glutes" />'],
    ['an alt', '<img alt="Squat" />'],
  ])('flags %s', (_name, jsx) => {
    expect(inlineProse(`const x = ${jsx};`)).toHaveLength(1);
  });

  it.each([
    ['punctuation', "<p>{a}{' / '}{b} · {c}…</p>"],
    ['an entity and an arrow', '<p>&nbsp;→</p>'],
    ['a spacer', "<p>{a}{' '}<b /></p>"],
    ['a test id and an id', '<p data-testid="squat-hero" id="phases-title" />'],
    ['a style value', "<p style={{ fontFamily: 'mono' }} />"],
    ['a role and a type', '<button type="button" role="switch" />'],
    ['a comparison', "<p>{stage === 'error' && b}</p>"],
    [
      'a string held outside JSX',
      "(() => { const t = 'Loading'; return <p>{t}</p>; })()",
    ],
    ['a comment', '<p>{/* Loading */}</p>'],
  ])('passes %s', (_name, jsx) => {
    expect(inlineProse(`const x = ${jsx};`)).toEqual([]);
  });
});
