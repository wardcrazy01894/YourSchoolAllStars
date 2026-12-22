# YourSchoolAllStars — working agreement

A daily draft game: spin a 4-year window of one school's history, draft an
all-time starting five (basketball) or 12-man roster (football), and see how
good a team you can build. First school: **Michigan**. See `docs/PLAN.md` for
architecture and `docs/DATA-SOURCING.md` for the data pipeline. This file is the
contract for how changes get made — it mirrors the KnowYourCity setup.

**Leaderboard + streaks worker:** `worker/` is this game's own Cloudflare
Worker + D1 (`ysas-leaderboard`), separate from KnowYourCity's. The client
submits official daily plays and mirrors the server's streak; the server streak
rules (`worker/leaderboard-lib.mjs` `advanceStreak`, incl. `OUTAGE_DAYS`) must
stay identical to `src/lib/progress.ts` `nextStreak` — change both together
(`worker/parity.test.mjs` fails CI if the rules or the school/mode/outage
allowlists drift).
**Accounts** (optional; username + password + display name, no email) live in
the same worker (`worker/accounts-lib.mjs`, client `src/lib/account.ts` +
`src/lib/sync.ts`): an account's rows are ordinary `scores`/`streaks` rows keyed
`acct:<id>`, signing in folds the device's streaks into it, and display names
show on the boards. The server's streak MERGE (`mergeStreaks`) must stay
identical to the client's (`src/lib/sync.ts` `mergeStreak`) — the parity test
covers that too. A new worker migration must be applied (`--remote`) and the
worker deployed by hand; the site deploys on merge.
Deploy / repair / password-reset recipes: `worker/README.md`.

## Branch & PR workflow

- **All changes land via a Pull Request — never push directly to `main`.**
- Every PR runs these CI checks (must be green before merge):
  - **build / typecheck / lint** — `npm ci`, `tsc --noEmit`, `eslint`,
    `prettier --check`, `vite build`, and a `wrangler deploy --dry-run` of the
    worker (bundles + checks `worker/wrangler.toml`; no credentials).
  - **test** — `vitest run`. No test may pass or fail on how long it took: a
    time limit is there to stop a hang, and is set far above any real run
    (`testTimeout` in `vite.config.ts`). A test that hits the limit is
    run once more; any other failure is never retried.
  - **secret scan** — gitleaks over the branch history.
- Branches **delete automatically on merge**. Use short-lived feature branches:
  `feat/…`, `fix/…`, `chore/…`, `docs/…`, `data/…`.
- Prefer **squash merge** to keep `main` linear.
- Branch protection (`bash scripts/protect-main.sh`): required + strict checks,
  conversation-resolution required, applies to admins, no force-push/deletion.
  Required approvals are **0** in GitHub (solo repo — you can't approve your own
  PR), so CI is the hard gate. The review below is the quality gate.

## Every PR gets reviewed before merge

CI green is necessary but **not sufficient**. Before merging any PR, run an
**adversarial review of the diff** and address what it finds:

- Use the **`adversarial-reviewer`** agent (or the **`/code-review`** skill) on
  the PR's diff — it actively hunts bugs, regressions, and unexamined
  assumptions, not just style.
- **Post the findings on the PR** (a comment or inline) so there's a record, and
  **resolve or fix** each one. Substantive fixes go in the same branch before
  merge; conversation-resolution is required by branch protection.
- Scale effort to the change: a docs/config one-liner gets a light pass; anything
  touching engine logic, the rating model, the draft state machine, or data
  integrity gets a full review. Trivial typo PRs can note "review: trivial".
- This is non-negotiable going forward (Alex's call) — no self-merging unreviewed
  code, even though GitHub lets a solo owner do it.

## How we write code — TDD is mandatory

Every behavior change is **test-first**: red → green → refactor. Keep game logic
in **pure functions** under `src/lib` (`windows`, `daily`, `rating`, `game`,
`result`, `football*`, `full*`, `modes`, `progress`, `leaderboard`, `share`,
`honors`, …) so it's unit-testable without the DOM; keep the React shell
thin and verify it manually / with Playwright. New logic without a failing-first
test is incomplete.

## Data integrity — NO fabricated stats

This is a stats game; wrong numbers poison it. **Every season row must carry a
real `source`** (a URL it was taken/verified from) — never fabricate a number.
Prefer the highest-priority source that has it: **UMich statsarchive → Wikipedia
(CC-BY-SA) → mgoblue.com → ESPN**. **Sports-Reference** is fine both to verify and
as a cited `source` for a long-tail player no higher-priority source covers — a
hand-picked factual line is OK; bulk-scraping or mirroring their database is not.
So **don't drop a real player just because only SR has the number** — completeness
matters too, on two axes: a **complete `pts/reb/ast/stl/blk` line for every row**,
and a **row for every year a player actually played** (verify their true span at
the school against SR — a too-narrow `firstYear`/`lastYear` silently drops real
seasons). The dataset guard test (`src/data/dataset.test.ts`) enforces shape,
uniqueness, the complete-5-stat-line guard, per-player tenure coverage, and the
window-era and year position-coverage guards. Full policy + rationale:
`docs/DATA-SOURCING.md`.

## Local commands

```bash
npm install          # first time
npm run hooks:install # once per clone: pre-push hook = the CI gates
npm run dev          # local dev server (http://localhost:5173/YourSchoolAllStars/)
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm test             # vitest run (write the test first!)
npm run format       # prettier --write (format:check in CI)
npm run build        # typecheck + vite build (what CI runs)
```

Run `npm run typecheck && npm run lint && npm run format:check && npm test &&
npm run build` before opening a PR — exactly what CI gates on. A PostToolUse hook
auto-formats/lints `.ts/.tsx` on edit; after editing Markdown/JSON/`.mjs`, run
`npm run format` yourself (`format:check` covers them).

Playtesting: append `?date=YYYY-MM-DD` to play any day's deterministic puzzle.

## Git identity

Commits Claude makes are authored and committed as `wardcrazy01894`
(`2790686+wardcrazy01894@users.noreply.github.com`) via the `GIT_AUTHOR_*` /
`GIT_COMMITTER_*` env vars in `~/.claude/settings.json` — no per-command `-c`
flags needed. Pushes use the `github-wardcrazy` SSH remote alias.
