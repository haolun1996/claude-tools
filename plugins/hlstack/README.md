# hlstack

Hands-on QA for any project: Claude walks the screens like a person (web in headless Chrome,
Android over adb), files every bug with screenshots, fixes defects with a test and before/after
proof, and tracks it all on a local bug board.

## Install

```
/plugin install hlstack --marketplace haolun1996/claude-tools
```

Needs Node 22+ (built-in WebSocket) and Google Chrome; `adb` and an emulator for Android.
Then, in a project: `/hlstack:walk-setup`, review `.hlstack/walk.md`, and `/hlstack:walk`.

## Skills

| Skill | What it does |
| --- | --- |
| [`walk-setup`](skills/walk-setup/SKILL.md) | Prepares a project: writes `.hlstack/` (settings, stack, conventions as glob-indexed rules, behaviour requirements read from the code and confirmed by you, a screen-map skeleton from the routes), adds the project to the bug board. Any stack: it detects what the project uses. Run once per project, re-run when things change. |
| [`walk`](skills/walk/SKILL.md) | Walks the screens, a screenshot after every step, opened and judged; bugs filed under `.hlstack/bugs/<run>/bug-N/`; defects fixed with a test and red-boxed before/after shots plus a compare in `verified/`; requirement questions written up for a decision. |

**Skills detect the stack, never hard-code it.** No per-stack checklists or "if Laravel then …"
in a skill: the skill holds the method, `walk-setup` reads the project's manifests and code, and
what it learns goes into that project's `.hlstack/`. A new stack needs nothing added here.

## The bug board

One board for every project, on http://localhost:4477 (`skills/walk/board.mjs`, no dependencies).
Each project keeps its cards and settings in its own `.hlstack/`; the board lists the projects in
`~/.hlstack/projects` and has a project picker.

- **Columns:** Open, Needs decision, In progress, Fixed, Verified, Closed. Dragging a card rewrites the
  `Status:` line of its `bug.md`.
- **Opens by itself:** the plugin's SessionStart hook, in a project with `.hlstack/bugs` (or a git
  worktree of one), starts the board if none runs, adds the project, opens it in the browser and
  tells the session the column counts and any replies waiting. Elsewhere it does nothing.
- **Reply on a card:** your decision is written under `## Decision` in the card, the card moves to
  In progress, and the session watching that project's inbox (say "watch the board") carries it out.
- **Commits:** a commit whose message ends `Bug: <run>/bug-N` is listed on the card, and the first
  one moves it to Fixed. `Repos:` in `walk.md` names other repos to search.
- **Proof first:** a card shows its `verified/` before/after/compare shots ahead of the walk's own.

## What a project ends up with

```
.hlstack/
  walk.md            settings the walk skill reads (hosts, accounts, devices, checks, Repos:, Test data:)
  rules/             conventions; index.md maps file globs → rule files
  docs/              checklist.md (detected stack + dimensions swept), requirements.md (✓ / ✗ / ?), flows/
  atlas/             screens.md (screen → URL → code → screenshot → last walked), sync-matrix.md
  bugs/<run>/        one folder per walk: README index, walkthrough screenshots, bug-N/ (bug.md, verified/)
```

## Tools inside

- `skills/walk/b.mjs` drives Chrome over CDP (`go`, `click`, `type`, `shot`, `mark` for a red outline,
  `compare` for side-by-side shots with red boxes, …).
- `skills/walk/adb.sh` drives an Android emulator or device.
- `skills/walk/hooks/cited.sh` is a PostToolUse hook `walk-setup` installs per project (asking first):
  when an edited file is cited in `.hlstack/`, Claude is reminded to update those lines too.

## Develop

`claude --plugin-dir ./plugins/hlstack` loads the plugin straight from the repo, so edits take effect
without reinstalling. Check with `claude plugin validate plugins/hlstack`.
