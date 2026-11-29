import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

// The anatomy runtime is movement-neutral (R12, #440): a movement hands it its
// data; it never reaches for one. ESLint enforces this per import; this test
// resolves every relative import in the runtime's non-test code and checks
// where it actually lands, so a path the lint patterns miss is still caught.
const SRC = join(process.cwd(), 'src');
const ANATOMY = join(SRC, 'anatomy');

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.(js|jsx|mjs)$/.test(e.name) ? [p] : [];
  });
}

// Static, dynamic and side-effect imports, quoted or in a template literal,
// and every pattern of Vite's import.meta.glob (one string or an array, any
// leading `!`), which ESLint's import rules never see. Known gap: an asset or
// worker URL, `new URL('…', import.meta.url)`, is not read.
const IMPORT =
  /(?:\bfrom|\bimport(?:\.meta\.glob)?)\s*\(?\s*(\[[^\]]*\]|(['"`])[^'"`]*\2)/g;
const QUOTED = /(['"`])!?([^'"`]+)\1/g;
const specifiers = (src) =>
  [...src.matchAll(IMPORT)].flatMap(([, arg]) =>
    [...arg.matchAll(QUOTED)].map(([, , spec]) => spec)
  );

// Where a specifier lands: relative to its file, or, for Vite's root-absolute
// form ('/src/squat/…'), relative to the project root. Anything else (a
// package or an alias) is not a path into src/ and is skipped.
const ROOT = process.cwd();
const target = (file, spec) => {
  if (spec.startsWith('.')) return resolve(dirname(file), spec);
  if (spec.startsWith('/')) return join(ROOT, spec);
  return null;
};

const relativeToSrc = (target) => relative(SRC, target).split(sep).join('/');

const forbidden = (target) => {
  const rel = relativeToSrc(target);
  return (
    rel.startsWith('squat/') ||
    rel.startsWith('row/') ||
    rel.startsWith('tool/') ||
    rel.startsWith('movements/') ||
    /^utils\/movementRoute(\.|$)/.test(rel)
  );
};

// Every relative or root-absolute import in `files` that resolves somewhere
// `isBad` refuses.
function badImports(files, isBad) {
  const bad = [];
  for (const file of files) {
    for (const spec of specifiers(readFileSync(file, 'utf8'))) {
      const to = target(file, spec);
      if (to && isBad(to)) bad.push(`${relative(SRC, file)} → ${spec}`);
    }
  }
  return bad;
}

describe('src/anatomy layering', () => {
  const files = sourceFiles(ANATOMY);

  it('finds the runtime it is guarding', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('never imports squat/, row/, tool/, movements/ or utils/movementRoute', () => {
    expect(badImports(files, forbidden)).toEqual([]);
  });

  it('would flag each forbidden destination', () => {
    expect(forbidden(join(SRC, 'squat/constants/barbell.js'))).toBe(true);
    expect(forbidden(join(SRC, 'row/RowApp.jsx'))).toBe(true);
    expect(forbidden(join(SRC, 'tool/ToolShell.jsx'))).toBe(true);
    expect(forbidden(join(SRC, 'movements/squat/movement.js'))).toBe(true);
    expect(forbidden(join(SRC, 'utils/movementRoute.js'))).toBe(true);
    expect(forbidden(join(SRC, 'utils/squatTheme.js'))).toBe(false);
    expect(forbidden(join(SRC, 'rowing/x.js'))).toBe(false);
    expect(forbidden(join(SRC, 'constants/themeValues.js'))).toBe(false);
  });
});

// One tool never reaches into another's folder: shared code belongs in
// anatomy/ (or, from #758, tool/), where both can import it.
describe('src/row layering', () => {
  const files = sourceFiles(join(SRC, 'row'));
  const intoSquat = (target) => relativeToSrc(target).startsWith('squat/');

  it('finds the tool it is guarding', () => {
    expect(files.map((f) => relativeToSrc(f))).toContain('row/RowApp.jsx');
  });

  it('src/row never imports squat/', () => {
    expect(badImports(files, intoSquat)).toEqual([]);
  });

  it('would flag an import of squat/', () => {
    expect(intoSquat(join(SRC, 'squat/hooks/useSquatTheme.js'))).toBe(true);
    expect(intoSquat(join(SRC, 'hooks/useTheme.js'))).toBe(false);
  });
});

// The movement-neutral shell (#758 D5). ESLint refuses the same folders per
// import; this resolves every relative import in tool/ non-test code, so a
// dynamic import() or an import.meta.glob the lint rule cannot see is caught.
describe('src/tool layering', () => {
  const files = sourceFiles(join(SRC, 'tool'));
  const intoMovement = (target) => {
    const rel = relativeToSrc(target);
    return (
      rel.startsWith('squat/') ||
      rel.startsWith('row/') ||
      rel.startsWith('movements/') ||
      /^utils\/movementRoute(\.|$)/.test(rel)
    );
  };

  it('finds the shell it is guarding', () => {
    expect(files.map((f) => relativeToSrc(f))).toContain(
      'tool/utils/hashGrammar.js'
    );
  });

  it('never imports squat/, row/, movements/ or utils/movementRoute', () => {
    expect(badImports(files, intoMovement)).toEqual([]);
  });

  it('would flag each movement destination', () => {
    expect(intoMovement(join(SRC, 'squat/utils/squatHash.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'row/RowApp.jsx'))).toBe(true);
    expect(intoMovement(join(SRC, 'movements/squat/movement.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'utils/movementRoute.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'squat/*.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'anatomy/utils/cameraPose.js'))).toBe(false);
    expect(intoMovement(join(SRC, 'tool/hooks/useHashState.js'))).toBe(false);
    expect(intoMovement(join(SRC, 'utils/squatTheme.js'))).toBe(false);
  });

  it('reads static, dynamic and import.meta.glob specifiers alike', () => {
    expect(
      specifiers(
        [
          "import { a } from '../squat/a.js';",
          "import '../row/b.js';",
          "const c = import('../movements/c.js');",
          "const d = import.meta.glob('../squat/*.js');",
          "const e = import.meta.glob(['!../row/**', './x.js'], { eager: true });",
          "export * from '../utils/movementRoute.js';",
          'const f = (n) => import(`../squat/utils/${n}.js`);',
          "const g = import.meta.glob(['./a.js', '../squat/*.js']);",
          "const h = import('/src/squat/utils/squatHash.js');",
          "const i = import.meta.glob('/src/squat/constants/*.js');",
        ].join('\n')
      )
    ).toEqual([
      '../squat/a.js',
      '../row/b.js',
      '../movements/c.js',
      '../squat/*.js',
      '../row/**',
      './x.js',
      '../utils/movementRoute.js',
      '../squat/utils/${n}.js',
      './a.js',
      '../squat/*.js',
      '/src/squat/utils/squatHash.js',
      '/src/squat/constants/*.js',
    ]);
  });

  it('flags a template-literal import(), any glob pattern and the root-absolute form', () => {
    const file = join(SRC, 'tool/utils/x.js');
    const flagged = (line) =>
      specifiers(line).some((spec) => {
        const to = target(file, spec);
        return to !== null && intoMovement(to);
      });
    expect(flagged('import(`../../squat/utils/${n}.js`);')).toBe(true);
    expect(flagged("import.meta.glob(['./a.js', '../../squat/*.js']);")).toBe(
      true
    );
    expect(flagged("import('/src/squat/utils/squatHash.js');")).toBe(true);
    expect(flagged("import.meta.glob('/src/squat/constants/*.js');")).toBe(
      true
    );
    expect(flagged("import('/src/anatomy/utils/cameraPose.js');")).toBe(false);
    expect(flagged("import { useState } from 'react';")).toBe(false);
  });
});

// One tool never reaches into another's folder: the squat is not the row.
describe('src/squat layering', () => {
  const files = sourceFiles(join(SRC, 'squat'));
  const intoRow = (target) => relativeToSrc(target).startsWith('row/');

  it('finds the tool it is guarding', () => {
    expect(files.map((f) => relativeToSrc(f))).toContain('squat/SquatApp.jsx');
  });

  it('src/squat never imports row/', () => {
    expect(badImports(files, intoRow)).toEqual([]);
  });

  it('would flag an import of row/', () => {
    expect(intoRow(join(SRC, 'row/RowApp.jsx'))).toBe(true);
    expect(intoRow(join(SRC, 'rowing/x.js'))).toBe(false);
  });
});
