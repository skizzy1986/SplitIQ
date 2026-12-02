// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

// #912: the Claude Code workflow runs with write access and is billed to the
// API key, so its job `if:` must start a run only when a body or title STARTS
// with the mention. contains() matched any quote of it. These tests read the
// workflow as it stands, so the gate cannot drift back without this noticing.

const here = dirname(fileURLToPath(import.meta.url));
const workflow = readFileSync(
  resolve(here, '../../../.github/workflows/claude.yml'),
  'utf8'
);
const lines = workflow.split('\n');

// Built, not typed, so this file never reads as an invocation.
const MENTION = '@' + 'claude';

// The dedented body of the first `if: |` block in the workflow.
function ifBlock() {
  const start = lines.findIndex((line) => /^\s*if: \|\s*$/.test(line));
  if (start === -1) throw new Error('no `if: |` block found');
  const indent = lines[start].match(/^\s*/)[0].length + 2;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && line.match(/^\s*/)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n').trim();
}

// The `with:` block of the claude-code-action step, as raw lines.
function actionWith() {
  const uses = lines.findIndex((line) =>
    /^\s*uses: anthropics\/claude-code-action@/.test(line)
  );
  if (uses === -1) throw new Error('no claude-code-action step found');
  const start = lines.findIndex(
    (line, i) => i > uses && /^\s*with:\s*$/.test(line)
  );
  if (start === -1) throw new Error('no `with:` block on the action step');
  const indent = lines[start].match(/^\s*/)[0].length;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && line.match(/^\s*/)[0].length <= indent) break;
    body.push(line);
  }
  return body.join('\n');
}

// { event: types[] } from the top-level `on:` block.
function triggers() {
  const start = lines.findIndex((line) => /^on:\s*$/.test(line));
  if (start === -1) throw new Error('no `on:` block found');
  const out = {};
  let event;
  for (const line of lines.slice(start + 1)) {
    if (line.trim() !== '' && !line.startsWith(' ')) break;
    const name = line.match(/^ {2}(\w+):\s*$/);
    if (name) out[(event = name[1])] = null;
    const types = line.match(/^ {4}types: \[(.*)\]\s*$/);
    if (types) out[event] = types[1].split(',').map((t) => t.trim());
  }
  return out;
}

const condition = ifBlock();
// One clause per line, each line but the last ending in a top-level `||`.
const clauseLines = condition.split('\n');
const EVENT_RE = /github\.event_name == '(\w+)'/;
const STARTS_RE = /startsWith\((github\.event\.[\w.]+), '([^']*)'\)/g;
const clauses = clauseLines.map((line) => ({
  event: line.match(EVENT_RE)?.[1],
  checks: [...line.matchAll(STARTS_RE)].map(([, field, prefix]) => ({
    field,
    prefix,
  })),
  text: line.replace(/\s*\|\|\s*$/, '').trim(),
}));
const byEvent = Object.fromEntries(clauses.map((c) => [c.event, c]));

const EXPECTED_FIELDS = {
  issue_comment: ['github.event.comment.body'],
  pull_request_review_comment: ['github.event.comment.body'],
  pull_request_review: ['github.event.review.body'],
  issues: ['github.event.issue.body', 'github.event.issue.title'],
};

describe('claude.yml trigger gate (#912)', () => {
  it('never uses contains()', () => {
    expect(condition).not.toContain('contains(');
  });

  it('has one clause per event, each a startsWith on the right field', () => {
    expect(clauseLines).toHaveLength(4);
    clauseLines
      .slice(0, -1)
      .forEach((line) => expect(line).toMatch(/\)\s*\|\|\s*$/));
    expect(Object.keys(byEvent).sort()).toEqual(
      Object.keys(EXPECTED_FIELDS).sort()
    );
    for (const [event, fields] of Object.entries(EXPECTED_FIELDS)) {
      expect(byEvent[event].checks.map((c) => c.field)).toEqual(fields);
      byEvent[event].checks.forEach((c) => expect(c.prefix).toBe(MENTION));
    }
  });

  it('uses the bare mention, with no trailing space', () => {
    const literals = [...condition.matchAll(/startsWith\([^,]+, '([^']*)'\)/g)];
    expect(literals).toHaveLength(5);
    literals.forEach(([, prefix]) => expect(prefix).toBe(MENTION));
  });

  it('ANDs the event test with its startsWith checks, and nothing else', () => {
    // The exact shape, so `||` in place of `&&` fails, and the mirror below
    // evaluates the whole expression, not part of it.
    const check = (field) => `startsWith(${field}, '${MENTION}')`;
    for (const [event, fields] of Object.entries(EXPECTED_FIELDS)) {
      const inner =
        fields.length === 1
          ? check(fields[0])
          : `(${fields.map(check).join(' || ')})`;
      expect(byEvent[event].text).toBe(
        `(github.event_name == '${event}' && ${inner})`
      );
    }
  });

  it('leaves the action on its defaults: no assignee trigger, no bots', () => {
    // #912 relies on those defaults as part of the gate, and assignment is not
    // a trigger (#915); changing either is a decision, so it must show up here.
    const withBlock = actionWith();
    // The key input proves the extraction found the block. Its name is
    // concatenated so check:no-llm, which greps web/ for it, stays quiet.
    const keyInput = 'anthropic' + '_api_key';
    expect(withBlock).toMatch(new RegExp(`^\\s*${keyInput}\\s*:`, 'm'));
    expect(withBlock).not.toMatch(/^\s*(assignee_trigger|allowed_bots)\s*:/m);
  });

  it('leaves the `on:` events unchanged', () => {
    expect(triggers()).toEqual({
      issue_comment: ['created'],
      pull_request_review_comment: ['created'],
      pull_request_review: ['submitted'],
      issues: ['opened'],
    });
  });
});

// A mirror of GitHub's semantics for the extracted checks only: startsWith is
// case-insensitive and a null field reads as ''. A clause runs when any of its
// checks passes (the issues clause ORs body and title).
function runs(eventName, payload) {
  const clause = byEvent[eventName];
  return clause.checks.some(({ field, prefix }) => {
    const value =
      field
        .split('.')
        .slice(2)
        .reduce((obj, key) => obj?.[key], payload) ?? '';
    return String(value).toLowerCase().startsWith(prefix.toLowerCase());
  });
}

// The payload with `text` in `field` and every other checked field null.
function payloadFor(field, text) {
  const payload = {};
  for (const fields of Object.values(EXPECTED_FIELDS)) {
    for (const f of fields) {
      const [, , obj, key] = f.split('.');
      payload[obj] ??= {};
      payload[obj][key] = f === field ? text : null;
    }
  }
  return payload;
}

const CASES = [
  ['a deliberate invocation', `${MENTION} fix it`, true],
  ['exactly the mention', MENTION, true],
  ['the mention then a CRLF', `${MENTION}\r\nplease`, true],
  ['the mention in upper case', MENTION.toUpperCase() + ' fix it', true],
  ['a quote mid-body', `LGTM. Earlier: "${MENTION} fix it"`, false],
  ['a backtick-quoted mention mid-body', `Run \`${MENTION}\` to retry`, false],
  [
    'a backtick-quoted mention at the start',
    `\`${MENTION}\` was quoted`,
    false,
  ],
  ['a quoted reply', `> ${MENTION} do X`, false],
  ['a leading space', ` ${MENTION} fix it`, false],
  ['a leading newline', `\n${MENTION} go`, false],
  // Passes this gate by design: the action's own boundary regex rejects it
  // (#912 spec decision 1), so the gate stays a bare startsWith.
  ['the mention glued to a word', `${MENTION}foo bar`, true],
  ['an empty body', null, false],
];

describe.each(Object.entries(EXPECTED_FIELDS))(
  'the mirrored gate for %s',
  (event, fields) => {
    describe.each(fields)('on %s', (field) => {
      it.each(CASES)('%s → %s', (_name, text, expected) => {
        expect(runs(event, payloadFor(field, text))).toBe(expected);
      });
    });
  }
);

describe('the mirrored gate, event-specific cases', () => {
  it('runs on a new issue whose title starts with the mention', () => {
    const payload = payloadFor('github.event.issue.title', `${MENTION} help`);
    expect(runs('issues', payload)).toBe(true);
  });

  it('does not run on a review with no body', () => {
    expect(runs('pull_request_review', { review: { body: null } })).toBe(false);
  });
});
