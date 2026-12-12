// @vitest-environment node
//
// Retro Gate 3 (#806, RC 1 / CR 1): docs/DEV_DATABASE.md must describe dev as
// it is now, not only as it was built. Every migration or function applied to
// dev after the build gets a line in its "Changes since the build" log, with
// the time, who approved it and the PR, and the current counts follow it.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const doc = readFileSync(
  resolve(here, '../../../docs/DEV_DATABASE.md'),
  'utf8'
);
const section = (heading) => {
  const start = doc.indexOf(`## ${heading}`);
  if (start < 0) return '';
  const next = doc.indexOf('\n## ', start + 3);
  return doc.slice(start, next < 0 ? undefined : next);
};

describe('DEV_DATABASE.md', () => {
  it('logs every post-build apply to dev, each with time, approver and PR', () => {
    const log = section('Changes since the build');
    for (const [name, pr, when] of [
      ['022_sessions_unique_per_user', '#807', '25 Nov 2026'],
      ['023_invite_codes', '#808', '25 Nov 2026'],
      ['024_sample_data', '#812', '25 Nov 2026'],
      ['invite-signup', '#812', '25 Nov 2026'],
      ['025_set_my_rowing_cp', '#817', '26 Nov 2026'],
    ]) {
      const line = log.split('\n').find((l) => l.includes(name));
      expect(line, name).toBeTruthy();
      expect(line).toContain(pr);
      expect(line).toMatch(new RegExp(when));
      expect(line).toMatch(/Scott/);
    }
  });

  it('gives the current counts, and keeps the build counts as history', () => {
    const now = section('Changes since the build');
    expect(now).toMatch(/25 public tables/);
    expect(now).toMatch(/24 policies/);
    expect(section('What dev holds')).not.toMatch(/and nothing else\./);
  });
  it('logs the 027 apply with time, approver, PR and the rolled-back first attempt', () => {
    const log = section('Changes since the build');
    const line = log
      .split('\n')
      .find((l) => l.includes('027_user_training_settings'));
    expect(line).toBeTruthy();
    expect(line).toContain('#826');
    expect(line).toMatch(/27 Nov 2026/);
    expect(line).toMatch(/Scott/);
    expect(line).toMatch(/rolled back/);
    expect(log).toMatch(/Apply record: 027/);
    expect(log).toMatch(/20261127060130/);
    expect(log).toMatch(/25 public tables/);
    expect(log).toMatch(/24 policies/);
    expect(doc).not.toMatch(/Pending, not applied yet/);
  });

  it('logs the 028 apply with time, approver, PR and pinned counts', () => {
    const log = section('Changes since the build');
    const line = log
      .split('\n')
      .find((l) => l.includes('028_anchor_provenance'));
    expect(line).toBeTruthy();
    expect(line).toContain('#840');
    expect(line).toMatch(/28 Nov 2026/);
    expect(line).toMatch(/Scott/);
    expect(log).toMatch(/Apply record: 028/);
    expect(log).toMatch(/20261128010235/);
    expect(log).toMatch(/25 public tables/);
    expect(log).toMatch(/24 policies/);
    expect(log).toMatch(/30 public functions/);
  });

  it('logs the 031 apply with time, approver, PR and pinned counts', () => {
    const log = section('Changes since the build');
    const line = log
      .split('\n')
      .find((l) => l.includes('031_drop_set_my_rowing_cp'));
    expect(line).toBeTruthy();
    expect(line).toContain('#849');
    expect(line).toMatch(/29 Nov 2026/);
    expect(line).toMatch(/Scott/);
    expect(log).toMatch(/Apply record: 031/);
    expect(log).toMatch(/20261128184158/);
    expect(log).toMatch(/25 public tables/);
    expect(log).toMatch(/24 policies/);
    expect(log).toMatch(/29 public functions/);
    expect(log).toMatch(/applied to SplitIQ dev only/i);
  });

  it('logs the 034 apply with time, approver, PR, version and md5', () => {
    const log = section('Changes since the build');
    const line = log
      .split('\n')
      .find((l) => l.includes('034_strength_sync_owner_scope'));
    expect(line).toBeTruthy();
    expect(line).toContain('#943');
    expect(line).toMatch(/4 Dec 2026/);
    expect(line).toMatch(/Scott/);
    expect(log).toMatch(/### Apply record: 034/);
    expect(log).toMatch(/20261204022437/);
    expect(log).toMatch(/9df4d4a8993f948746a644c67c36b685/);
    expect(log).toMatch(/applied to SplitIQ dev only/i);
    expect(section('Removing a tester')).toMatch(
      /`034_strength_sync_owner_scope`,\s+which the rehearsal waits on \(#935\), is applied/
    );
  });

  it('has the #795 "Removing a tester" runbook, in the spec order, record kept private', () => {
    const runbook = section('Removing a tester');
    expect(runbook).toContain('#795');
    const steps = [
      /1\. \*\*Storage and snapshot checks\.\*\*/,
      /2\. \*\*Inspect\.\*\*/,
      /3\. \*\*Ban\.\*\*/,
      /4\. \*\*Wait out the JWT window\.\*\*/,
      /5\. \*\*Purge\.\*\*/,
      /6\. \*\*Delete the user\.\*\*/,
      /7\. \*\*Verify\.\*\*/,
    ].map((re) => runbook.search(re));
    expect(steps.every((i) => i > -1)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(runbook).toContain('remove-tester.mjs');
    expect(runbook).toContain('"876000h"');
    expect(runbook).toContain('user_banned');
    expect(runbook).toMatch(/--commit/);
    expect(runbook).toMatch(/--orphan/);
    expect(runbook).toMatch(/Never commit it to\s+this repo/);
    expect(runbook).toMatch(/agents never\s+run it or read/);
    expect(runbook).toMatch(/invite code stays spent/i);
    expect(runbook).toMatch(/nothing here is\s+ever run against production/);
    // 033 was applied to dev on 4 Dec 2026: the runbook says so and the
    // apply log has its row and record.
    expect(runbook).toMatch(/`033_purge_account` is applied to dev/);
    const changes = section('Changes since the build');
    expect(changes).toContain('Migration `033_purge_account`');
    expect(changes).toMatch(/### Apply record: 033/);
  });
});
