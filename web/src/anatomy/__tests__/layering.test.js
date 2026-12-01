import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse } from 'espree';

// The anatomy runtime is movement-neutral (R12, #440): a movement hands it its
// data; it never reaches for one. ESLint enforces this per import; this test
// parses every non-test file in the guarded folders and checks where each
// import actually lands, so a path the lint patterns miss is still caught.
const SRC = join(process.cwd(), 'src');
const ANATOMY = join(SRC, 'anatomy');

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.(js|jsx|mjs)$/.test(e.name) ? [p] : [];
  });
}

// sourceFiles() reads only what it can parse, so anything else in a guarded
// folder would be shipped unread (#886 Test Results Analyser Y4, Y5, Y6): a
// symlink, a .cjs file, an upper-case .JS. Every entry, tests included, must be
// a real folder, a file the scan reads, or one of the data types below.
const DATA_FILE = /\.(json|bin|md|po)$/;
function unscannedEntries(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return [`${relativeToSrc(p)} (symlink)`];
    if (st.isDirectory()) return unscannedEntries(p);
    return /\.(js|jsx|mjs)$/.test(name) || DATA_FILE.test(name)
      ? []
      : [relativeToSrc(p)];
  });
}

// The reader is a parser (espree), not a text pattern (#758 5c, first change).
// Comments, parentheses and escapes are gone once the code is parsed, so what
// is left is the specifier the bundler sees.
//
// `strict` (src/tool): every import() and every use of import.meta is refused
// outright, and static sources (`import … from`, `export … from`) are
// resolved. Otherwise (the squat, anatomy and row scans): a specifier that is
// not a plain string is refused, import.meta.glob (and any computed member of
// import.meta) is refused outright, and `new URL('<plain string>',
// import.meta.url)` is resolved the way an import is.
const isImportMeta = (n) =>
  n?.type === 'MetaProperty' &&
  n.meta.name === 'import' &&
  n.property.name === 'meta';
const isPlainString = (n) =>
  n?.type === 'Literal' && typeof n.value === 'string';
const isImportMetaUrl = (n) =>
  n?.type === 'MemberExpression' &&
  isImportMeta(n.object) &&
  !n.computed &&
  n.property.name === 'url';

function visit(node, fn) {
  fn(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'range') continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child.type === 'string') visit(child, fn);
    }
  }
}

function readImports(src, { strict }) {
  const ast = parse(src, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
    loc: true,
  });
  const specs = [];
  const refused = [];
  const refuse = (n, why) => refused.push(`${why} (line ${n.loc.start.line})`);
  visit(ast, (n) => {
    switch (n.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration':
        if (n.source) specs.push(n.source.value);
        break;
      case 'ImportExpression':
        if (strict) refuse(n, 'import()');
        else if (isPlainString(n.source)) specs.push(n.source.value);
        else refuse(n, 'import() of a specifier that is not a plain string');
        break;
      case 'MetaProperty':
        if (strict && isImportMeta(n)) refuse(n, 'import.meta');
        break;
      case 'MemberExpression':
        if (strict || !isImportMeta(n.object)) break;
        if (n.computed) refuse(n, 'computed import.meta member');
        else if (n.property.name.startsWith('glob')) {
          refuse(n, 'import.meta.glob');
        }
        break;
      case 'NewExpression':
        if (strict || !isImportMetaUrl(n.arguments[1])) break;
        if (isPlainString(n.arguments[0])) specs.push(n.arguments[0].value);
        else refuse(n, 'new URL() of a specifier that is not a plain string');
        break;
    }
  });
  return { specs, refused };
}

// Where a specifier lands: relative to its file, or, for Vite's root-absolute
// form ('/src/squat/…'), relative to the project root. Anything else (a
// package) is not a path into src/ and is skipped.
const ROOT = process.cwd();
const target = (file, spec) => {
  if (spec.startsWith('.')) return resolve(dirname(file), spec);
  if (spec.startsWith('/')) return join(ROOT, spec);
  return null;
};

const relativeToSrc = (target) => relative(SRC, target).split(sep).join('/');

// A shipped file never imports from a __tests__ folder: sourceFiles() skips
// those folders, so a helper there would be shipped unread (#886 Test Results
// Analyser Y1, Y13).
const intoTests = (target) =>
  relativeToSrc(target).split('/').includes('__tests__');

const forbidden = (target) => {
  const rel = relativeToSrc(target);
  return (
    /^(squat|row|tool|movements)(\/|$)/.test(rel) ||
    /^utils\/movementRoute(\.|$)/.test(rel)
  );
};

// What one file's source does wrong: every refused form, and every specifier
// that resolves somewhere `isBad` refuses.
function problemsIn(file, src, isBad, strict) {
  const { specs, refused } = readImports(src, { strict });
  const name = relative(SRC, file).split(sep).join('/');
  return [
    ...refused.map((why) => `${name} → refused ${why}`),
    ...specs
      .filter((spec) => {
        const to = target(file, spec);
        return to !== null && (isBad(to) || intoTests(to));
      })
      .map((spec) => `${name} → ${spec}`),
  ];
}

function badImports(files, isBad, strict = false) {
  return files.flatMap((file) =>
    problemsIn(file, readFileSync(file, 'utf8'), isBad, strict)
  );
}

// Every import form the #884 reviews found passing the pattern reader
// (`new URL`, C1, X1–X8, N1–N7), plus the forms it already caught, each
// pointing at `to` (a folder two levels up from the file it sits in).
const FORMS = (to) => [
  ['static import', `import { a } from '../../${to}/a.js';`],
  ['export from', `export * from '../../${to}/a.js';`],
  ['quoted import()', `import('../../${to}/a.js');`],
  ['template import()', `import(\`../../${to}/\${n}.js\`);`],
  ['glob', `import.meta.glob('../../${to}/*.js');`],
  ['glob array', `import.meta.glob(['./x.js', '../../${to}/*.js']);`],
  ['root-absolute import()', `import('/src/${to}/a.js');`],
  ['root-absolute glob', `import.meta.glob('/src/${to}/*.js');`],
  ['new URL', `new URL('../../${to}/a.worker.js', import.meta.url);`],
  [
    'new Worker(new URL)',
    `new Worker(new URL('../../${to}/a.worker.js', import.meta.url));`,
  ],
  ['C1.1', `import.meta.glob(['./x.js', '../../${to}/[a]b.js']);`],
  ['C1.1 one entry', `import.meta.glob(['../../${to}/[a]b.js']);`],
  ['C1.2', `import.meta.glob('./${to}/*.js', { base: '../../' });`],
  ['C1.3', `import.meta.glob('../../utils/movementRoute*.js');`],
  ['C1.4', `import(\`../../${to}/\${n ? "a" : "b"}.js\`);`],
  ['X1', `import(/* @vite-ignore */ '../../${to}/a.js');`],
  ['X2', `import(('../../${to}/a.js'));`],
  [
    'X3',
    `import('../../\\u00${to.charCodeAt(0).toString(16)}${to.slice(1)}/a.js');`,
  ],
  ['X4', `import.meta.glob(['./[a-z]*.js', '../../${to}/*.js']);`],
  ['X5', `import.meta.glob(['../../${to}/[a-z]*.js']);`],
  ['X6', `import(\`../../${to}/\${'a'}.js\`);`],
  ['X7', `import /* x */ ('../../${to}/a.js');`],
  ['X8', `import('../../${to.slice(0, 2)}' + '${to.slice(2)}/a.js');`],
  ['N1', `import.meta.glob('../../{${to},x}/a.js');`],
  ['N2', `import.meta.glob('../../${to[0]}*/a.js');`],
  ['N3', `import.meta.glob('../../**/a.js');`],
  ['N4', `import.meta.glob('../../[${to[0]}]${to.slice(1)}/a.js');`],
  ['N5', `import.meta.glob('../../?${to.slice(1)}/a.js');`],
  ['N6', `import.meta.glob(/* c */ '../../${to}/a.js');`],
  ['N7', `((p) => import(p))('../../${to}/a.js');`],
  // The folder itself, with nothing after its name (#886 Claude Code, 2).
  ['bare folder', `import * as x from '../../${to}';`],
];

describe('the import reader', () => {
  it('reads static, dynamic and new URL specifiers from parsed code', () => {
    const src = [
      "import { a } from '../squat/a.js';",
      "import '../row/b.js';",
      "import {\n  // a comment in the braces\n  C,\n} from '../utils/movementRoute.js';",
      "export * from './c.js';",
      'export { d } from "./d.js";',
      "const e = import('./e.js');",
      "const f = import(/* x */ ('./\\u0066.js'));",
      "const g = new URL('./g.worker.js', import.meta.url);",
      'const h = <div className="h" />;',
      'const i = import.meta.env.DEV;',
    ].join('\n');
    expect(readImports(src, { strict: false })).toEqual({
      specs: [
        '../squat/a.js',
        '../row/b.js',
        '../utils/movementRoute.js',
        './c.js',
        './d.js',
        './e.js',
        './f.js',
        './g.worker.js',
      ],
      refused: [],
    });
    expect(readImports(src, { strict: true })).toEqual({
      specs: [
        '../squat/a.js',
        '../row/b.js',
        '../utils/movementRoute.js',
        './c.js',
        './d.js',
      ],
      refused: [
        'import() (line 9)',
        'import() (line 10)',
        'import.meta (line 11)',
        'import.meta (line 13)',
      ],
    });
  });

  it('refuses what is not a plain string, and every glob, outside src/tool', () => {
    const { specs, refused } = readImports(
      [
        'import(`./a.js`);',
        "import('./' + b);",
        'import(p);',
        "import.meta.glob('./*.js');",
        "import.meta['glob']('./*.js');",
        'new URL(p, import.meta.url);',
        "new URL('./ok.js', 'https://example.test/');",
      ].join('\n'),
      { strict: false }
    );
    expect(specs).toEqual([]);
    expect(refused).toEqual([
      'import() of a specifier that is not a plain string (line 1)',
      'import() of a specifier that is not a plain string (line 2)',
      'import() of a specifier that is not a plain string (line 3)',
      'import.meta.glob (line 4)',
      'computed import.meta member (line 5)',
      'new URL() of a specifier that is not a plain string (line 6)',
    ]);
  });
});

// What sourceFiles() would not read, and where a shipped file may not reach
// (#886 Test Results Analyser Y1, Y4, Y5, Y6 and Y13).
describe('file selection', () => {
  it.each(['anatomy', 'row', 'squat', 'tool'])(
    'src/%s holds only files the scan reads, or data',
    (dir) => {
      expect(unscannedEntries(join(SRC, dir))).toEqual([]);
    }
  );

  it('would flag a symlink, a .cjs file and an upper-case extension', () => {
    const dir = mkdtempSync(join(tmpdir(), 'layering-'));
    try {
      writeFileSync(join(dir, 'a.js'), '');
      writeFileSync(join(dir, 'b.json'), '{}');
      writeFileSync(join(dir, 'leak.cjs'), '');
      writeFileSync(join(dir, 'Leak.JS'), '');
      symlinkSync(join(SRC, 'squat', 'utils'), join(dir, 'sq'));
      const at = relativeToSrc(dir);
      expect(unscannedEntries(dir).sort()).toEqual(
        [`${at}/Leak.JS`, `${at}/leak.cjs`, `${at}/sq (symlink)`].sort()
      );
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it.each([
    ['tool', "export { a } from '../__tests__/leak.js';", true],
    ['squat', "import { a } from '../__tests__/leak.js';", false],
    ['anatomy', "import '../../tool/__tests__/leak.js';", false],
    ['row', "import { a } from './__tests__/leak.js';", false],
  ])(
    'refuses a %s file that imports from a __tests__ folder',
    (dir, line, strict) => {
      const file = join(SRC, dir, 'utils/x.js');
      expect(problemsIn(file, line, () => false, strict)).toEqual([
        `${dir}/utils/x.js → ${line.match(/'(.*)'/)[1]}`,
      ]);
    }
  );
});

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

  it.each(FORMS('squat'))('flags %s into squat/', (_name, line) => {
    const file = join(ANATOMY, 'utils/x.js');
    expect(problemsIn(file, line, forbidden, false)).not.toEqual([]);
  });
});

// One tool never reaches into another's folder: shared code belongs in
// anatomy/ or tool/, where both can import it.
describe('src/row layering', () => {
  const files = sourceFiles(join(SRC, 'row'));
  const intoSquat = (target) => /^squat(\/|$)/.test(relativeToSrc(target));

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

  it.each(FORMS('squat'))('flags %s into squat/', (_name, line) => {
    const file = join(SRC, 'row/utils/x.js');
    expect(problemsIn(file, line, intoSquat, false)).not.toEqual([]);
  });
});

// The movement-neutral shell (#758 D5). ESLint refuses the same folders per
// import; this parses tool/ non-test code, refuses every import() and every
// import.meta (neither has a place in the shell), and resolves the rest.
describe('src/tool layering', () => {
  const files = sourceFiles(join(SRC, 'tool'));
  const intoMovement = (target) => {
    const rel = relativeToSrc(target);
    return (
      /^(squat|row|movements)(\/|$)/.test(rel) ||
      /^utils\/movementRoute(\.|$)/.test(rel)
    );
  };

  it('finds the shell it is guarding', () => {
    expect(files.map((f) => relativeToSrc(f))).toContain(
      'tool/utils/hashGrammar.js'
    );
  });

  it('never imports squat/, row/, movements/ or utils/movementRoute', () => {
    expect(badImports(files, intoMovement, true)).toEqual([]);
  });

  it('would flag each movement destination', () => {
    expect(intoMovement(join(SRC, 'squat/utils/squatHash.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'row/RowApp.jsx'))).toBe(true);
    expect(intoMovement(join(SRC, 'movements/squat/movement.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'utils/movementRoute.js'))).toBe(true);
    expect(intoMovement(join(SRC, 'anatomy/utils/cameraPose.js'))).toBe(false);
    expect(intoMovement(join(SRC, 'tool/hooks/useHashState.js'))).toBe(false);
    expect(intoMovement(join(SRC, 'utils/squatTheme.js'))).toBe(false);
  });

  it.each(FORMS('squat'))('flags %s into squat/', (_name, line) => {
    const file = join(SRC, 'tool/utils/x.js');
    expect(problemsIn(file, line, intoMovement, true)).not.toEqual([]);
  });

  it('refuses import() and import.meta even when they point inside tool/', () => {
    const file = join(SRC, 'tool/utils/x.js');
    expect(
      problemsIn(
        file,
        "import('./y.js');\nconst d = import.meta.env.DEV;",
        intoMovement,
        true
      )
    ).toEqual([
      'tool/utils/x.js → refused import() (line 1)',
      'tool/utils/x.js → refused import.meta (line 2)',
    ]);
    expect(
      problemsIn(
        file,
        "import { a } from '../../anatomy/utils/cameraPose.js';",
        intoMovement,
        true
      )
    ).toEqual([]);
  });
});

// One tool never reaches into another's folder: the squat is not the row.
describe('src/squat layering', () => {
  const files = sourceFiles(join(SRC, 'squat'));
  const intoRow = (target) => /^row(\/|$)/.test(relativeToSrc(target));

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

  it.each(FORMS('row'))('flags %s into row/', (_name, line) => {
    const file = join(SRC, 'squat/utils/x.js');
    expect(problemsIn(file, line, intoRow, false)).not.toEqual([]);
  });

  it('resolves the worker URL it uses, squat to squat', () => {
    const file = join(SRC, 'squat/workers/createAnatomyWorker.js');
    expect(
      readImports(readFileSync(file, 'utf8'), { strict: false }).specs
    ).toContain('./anatomyDecode.worker.js');
  });
});
