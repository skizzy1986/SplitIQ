// Fetches the coached-session clips (#983) into public/audio/coached/ before
// a build. The 54 mp3s and pack index (about 2.1 MiB) are not in git. They
// ship as one GitHub release asset, verified by tarball SHA-256
// (coached-sessions.json) and per-file SHA-256 (coached-sessions-v1.sha256).
// Nothing is placed unless both pass, and the folder must hold exactly the
// listed files, no more.
//
// Set SPLITIQ_SKIP_COACHED_SESSIONS=1 to skip (offline work); coached beats
// then stay silent, which the player survives cleanly.
//
//   npm run coached:fetch
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const CLIP_DIRS = ['dry', 'enc'];
const INDEX_FILE = 'coached.index.json';

export function readCoachedSessionsPin() {
  return JSON.parse(readFileSync(join(here, 'coached-sessions.json'), 'utf8'));
}

export function coachedCacheName(tag) {
  return tag;
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function parseSums(text) {
  const sums = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!m) throw new Error(`Bad checksum line: ${line}`);
    sums.set(m[2], m[1]);
  }
  return sums;
}

function listPackFiles(dir) {
  const found = [];
  if (existsSync(join(dir, INDEX_FILE))) found.push(INDEX_FILE);
  for (const sub of CLIP_DIRS) {
    const base = join(dir, sub);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) found.push(`${sub}/${name}`);
  }
  return found.sort();
}

export function verifyPack(dir, sums) {
  const problems = [];
  for (const [path, want] of sums) {
    const file = join(dir, path);
    if (!existsSync(file)) problems.push(`missing ${path}`);
    else if (sha256(readFileSync(file)) !== want)
      problems.push(`changed ${path}`);
  }
  for (const path of listPackFiles(dir)) {
    if (!sums.has(path)) problems.push(`unexpected ${path}`);
  }
  return problems;
}

export async function fetchCoachedSessions({
  root = resolve(here, '..', 'public', 'audio', 'coached'),
  config = readCoachedSessionsPin(),
  sums = parseSums(
    readFileSync(join(here, 'coached-sessions-v1.sha256'), 'utf8')
  ),
  fetchFn = globalThis.fetch,
  untar = (file, dest) => execFileSync('tar', ['-xzf', file, '-C', dest]),
  log = console.log,
} = {}) {
  if (verifyPack(root, sums).length === 0) {
    log(
      `coached sessions: ${sums.size} files already in place, checksums match`
    );
    return 'present';
  }
  log(`coached sessions: fetching ${config.url}`);
  const res = await fetchFn(config.url);
  if (!res.ok)
    throw new Error(`coached sessions: HTTP ${res.status} for ${config.url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const got = sha256(bytes);
  if (got !== config.sha256) {
    throw new Error(
      `coached sessions: tarball checksum mismatch (want ${config.sha256}, got ${got})`
    );
  }
  const work = mkdtempSync(join(tmpdir(), 'coached-sessions-'));
  try {
    const tarball = join(work, config.asset);
    writeFileSync(tarball, bytes);
    const out = join(work, 'out');
    mkdirSync(out);
    untar(tarball, out);
    const problems = verifyPack(out, sums);
    if (problems.length) {
      throw new Error(
        `coached sessions: ${problems.length} pack checks failed, first: ${problems[0]}`
      );
    }
    mkdirSync(root, { recursive: true });
    cpSync(join(out, INDEX_FILE), join(root, INDEX_FILE));
    for (const sub of CLIP_DIRS) {
      rmSync(join(root, sub), { recursive: true, force: true });
      cpSync(join(out, sub), join(root, sub), { recursive: true });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  log(`coached sessions: ${sums.size} files fetched and verified`);
  return 'fetched';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.env.SPLITIQ_SKIP_COACHED_SESSIONS === '1') {
    console.warn('coached sessions: skipped (SPLITIQ_SKIP_COACHED_SESSIONS=1)');
  } else {
    fetchCoachedSessions().catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
  }
}
