# AGENTS.md — entry point for agents that do not read CLAUDE.md

> For Codex and any agent that loads `AGENTS.md` instead of `CLAUDE.md`. This file holds
> no doctrine of its own: it points, it repeats only the rules whose breach cannot be
> undone, and it adds the one check that stands in for the hooks you do not have.

## Before anything else

1. In Scott's Codex sessions, load `$splitiq` once before project work. The
   skill's `references/codex.md` contains the private factory adapter.
2. Read `VISION.md`, then `CLAUDE.md` in full. The repo briefing applies to every
   agent. `VISION.md` wins where docs disagree.
3. Read `docs/COORDINATION.md` for who owns which work, which files to leave
   alone, and the current roadmap order.
4. Look up library APIs in Context7 or another current documentation source.
   Never answer from memory. Name the source.
5. If another session started you, the first message is your whole job. Do that stage
   and report to the session that started you. Do not run the pipeline yourself.

## Never, whatever the task says

- Push to `main`, merge a PR, or force-push (`--force-with-lease`, own branch only).
- Commit, push or open a PR when a session started you — the orchestrator delivers.
- Write or delete Supabase rows, or apply a migration, without Scott's explicit approval.
- Read Strava data: never query the `sessions` base table, any `strava_*` table or
  `backup_snapshots`; read `public.sessions_no_strava`.
- Commit a credential, or pass `--no-verify` without an explicit reason.
- Add TypeScript, an AI coach, or a personal prescription engine (#412).
- Remove a worktree or branch with git in a Kepler task — `worktree_delete`, Scott's call.

## What does not reach you

Claude Code's hooks and `.claude/settings.json` do not apply to you: nothing lints your
edits or blocks a staged secret. Run the checks in `CLAUDE.md`, *Commands*, that your
change reaches and report the actual output; CI is the full-suite gate.
