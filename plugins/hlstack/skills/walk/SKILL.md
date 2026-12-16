---
name: walk
description: >-
  Walk a project's screens the way a person does — web app in headless Chrome, mobile app on an
  Android emulator — one action at a time, a screenshot after every step that is OPENED and
  looked at, every defect filed under .hlstack/bugs/<run>/bug-N/ with before/after screenshots and
  fixed (requirement questions are written up, not fixed), and the screen map kept current.
  Judges each screen against the project's confirmed requirements. Use when asked to "walk",
  "eye-test", "test end to end", "test like a real human", "click through every screen",
  "verify the flow by screenshot", or to re-test an area after changes. Needs `/hlstack:walk-setup`
  to have been run in the project first (`.hlstack/walk.md`).
---

# Walk

Test like a person: real clicks and typing through the UI, never creating or editing data by
code. Every step: **act → wait until it settles → screenshot → open the image → verdict**.
A step never passes on page text or a UI dump alone; those only locate things and measure.

Everything project-specific (hosts, accounts, devices, check commands, pitfalls) is in the
project's **`.hlstack/walk.md`**. Read it first. If it does not exist, stop and run
`/hlstack:walk-setup`; do not guess hosts or accounts.

## 0. Ask first (always)

Ask with AskUserQuestion before touching anything:

1. **Mode:** *One by one in this session (Recommended)*: cheapest, every screenshot is seen
   by the main session, slower. *Parallel*: up to 3 runners at once (§7), faster, several
   times the tokens. Never start parallel runners without a yes.
2. **Scope:** which areas or screens. Default: the flow the user described.

Then create the run folder `.hlstack/bugs/<YYYY-MM-DD>/` (add `-HHMM` if that date exists) with a
`README.md` index and `walkthrough/<area>/`, and add the run to `.hlstack/bugs/README.md`.
Bug numbers restart at 1 in each run.

## 1. Set up the drivers

`<skill dir>` below is this skill's base directory, given when the skill loads (inside the
hlstack plugin's folder).

**Web** (`b.mjs`, next to this file; one Chrome per runner, own port and profile):

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new \
  --remote-debugging-port=9223 --user-data-dir=<scratchpad>/chrome-9223 \
  --ignore-certificate-errors --password-store=basic --window-size=1440,900 about:blank   # run_in_background
D=<skill dir>/b.mjs
CDP_PORT=9223 node $D go https://<host>/login
CDP_PORT=9223 CDP_WIDTH=390 node $D shot <file>      # phone width
```

Commands: `go, url, wait, shot <file> [full], click <text> [nth], clicksel <css> [nth],
clickjs <js>, type <css|label> <value>, key <Key>, keys [css] <chars>, select <css> <label>,
file <css> <path>, fields, text [css], eval <js>, drift`. After each command it prints
toasts, the page name and visible field errors; `walk.md` may set `CDP_TOAST_SEL`,
`CDP_ERROR_SEL`, `CDP_PAGE_JS` for the project's markup. `shot … full` captures the whole
scrolled page. Never pass `--hide-scrollbars`.

**Mobile** (`adb.sh`, one runner per device):

```bash
A=<skill dir>/adb.sh
$A <serial> ui                  # locate: content-desc/text + bounds
$A <serial> tap <x> <y>         # centre of a bounds box
$A <serial> text <string>  |  key <code>  |  log [n]
$A <serial> shot <file.png>     # full-size evidence + a 1280-wide .view.png to open
```

Open the **`.view.png`**: it costs a fraction of the original and the original stays in
the bug folder. Never kill a dev-server or app process you did not start; reload it the way `walk.md` says.
Booting an emulator includes whatever `walk.md` lists the app needing (a tunnel, the dev run):
start them in one go, without asking.

**After an app change**, reload the dev process you started (`walk.md` → Dev process / reload),
wait for its log to say it restarted, check that log for new errors or overflows, and say it
reloaded. A process someone else started (no pid file of yours): leave it, say the change is
ready to reload.

**Accounts and sign-in** come from `walk.md`. A second user needs its own Chrome profile or
port; a GET to `/logout` signs nobody out.

## 2. The loop, every step

1. One action.
2. Settle: the driver waits for load; on mobile poll `ui` until the expected text appears.
3. Screenshot into `.hlstack/bugs/<run>/walkthrough/<area>/NN-what.png`, numbered in order.
4. **Open it with Read and look.** Verdict: PASS, or what is wrong.

**On every screen check:**
- **Requirements:** `.hlstack/docs/requirements.md`. Breaking a `✓` rule is a DEFECT. Behaviour no
  rule covers becomes a new `?` line there, with the screenshot, for the user to answer after
  the run.
- **Alignment:** `drift` on every form (controls in one row at different heights).
- **Text:** overflow, clipping, wrapping, wording, plurals ("1 items"), date format, empty states.
- **Page furniture:** breadcrumbs or titles, a confirmation after every save.
- **Both paths:** invalid or empty first (read the messages), then valid; reload and confirm
  what was saved.
- **Numbers that must agree** across screens, as listed in `walk.md` (money, stock, totals).
- **Phone width:** clipped text, buttons off screen, keyboard over inputs, snackbars over
  buttons. Walk the same flow at every size the product supports.
- **Who sees what:** sign in as a limited role and check it sees only its own data.

**When a step fails or a number is off,** read before guessing: the server log, the last error
and the database through the Debug tools in `walk.md` (tool first, fallback second). Quote the
log line in the bug note. After a fix, reload the app the way that table says.

**Work area by area.** Finish an area (screens walked, bugs written, fixes re-checked,
screen map rows updated) before starting the next. Context gets summarised on long runs; a
finished area loses nothing.

## 3. A bug

Folder `.hlstack/bugs/<run>/bug-N/`: `bug.md` (template: `templates/bug.md`), `screenshot.png`,
the walk's `before/` shots, and for a fix `verified/` — the proof, written straight there (never a
scratch folder and a copy later):
- `before-<what>.png` and `after-<what>.png`, the same screen and steps, the thing the bug is about
  outlined in red in BOTH. Web: `b.mjs mark <css|text>` then `shot` (`mark` alone clears it).
  Android or any other image: leave it plain and box it in the compare.
- `compare-<what>.png`: `b.mjs compare verified/compare-<what>.png verified/before-<what>.png[@x,y,w,h]
  verified/after-<what>.png[@x,y,w,h]` — side by side, captioned, boxes in image pixels (`;` between
  several). Open it for the user.
- Open every image yourself first and check the red box sits on its target. Outline the element
  itself (`mark`), never a separate floating box: re-applied viewports and moving popovers leave
  a floating box beside the element.
The board shows `verified/` first on the card.

**Status line.** Under the `Type:` line a bug may carry `Status: Open | Needs decision | In progress
| Fixed | Verified | Closed` — its column on the bug board (`node <skill dir>/board.mjs`, run from
the project root, adds the project to the ONE board on http://localhost:4477 and starts it if none
runs; dragging a card rewrites that line). Without the line the board places it from `Type:`. When the user asks to work the
board, take the `Open` and `In progress` cards; after a fix set `Status: Fixed`. `Verified` and
`Closed` are the user's call — never set them.

**Replies.** The card dialog has a Reply box (every column but Closed). A reply is appended under
`## Decision` in the bug.md as `**You, <date time>:** …`, the card moves to In progress, and a JSON
line `{id, at, text, file}` lands in `.hlstack/bugs/.replies.jsonl`. When the user says "watch the
board", run `node <skill dir>/board.mjs --where` from the session's directory: it names the project
(this folder, or the main checkout when this is a git worktree), the board URL and the project's inbox. Then watch
that inbox with the Monitor tool (`tail -n0 -F <inbox>`, persistent). One watcher per project:
two sessions watching the same inbox would both act on every reply. On
each line: read the whole bug.md, treat the reply as the user's decision, and carry it out like any
fix (rules, root cause, test, `verified/` shots, Status: Fixed). If the reply leaves a real question
open, answer under `## Decision` as `**Claude, <date time>:** …` and set `Status: Needs decision`
instead of guessing. Commit only when the user asks, in chat or in the reply itself.

**Projects.** One board for all of them, with a project picker; each project keeps its own cards
and inbox in its own `.hlstack/`, and a `Repos:` line in its `walk.md` for other repos whose commits
count (paths relative to the project or `~`). The board lists the projects in `~/.hlstack/projects`
(one path per line): running `board.mjs` from a project adds it; delete the line to take it off.
Card ids on the board are `<project>/<run>/bug-N`; the commit line stays `Bug: <run>/bug-N`.

**Commit line.** Every commit for a bug ends its message with `Bug: <run>/bug-N` (one line per bug
it fixes). The board finds those commits in the project repo and in the repos named on the
`Repos:` line of `walk.md`, lists them on the card, writes them to its `Commits:` line and moves
the card to Fixed the first time one lands. Columns then read: Fixed = committed, Verified = checked
where it ships (staging, real printer, real device), Closed = released.

**DEFECT vs REQUIREMENT.** If the fix would change what the product does and no `✓`
requirement settles it, it is a REQUIREMENT: write it up, add the `?` line, do not fix.
Everything else is a DEFECT: fix it.

**Fixing:**
- Read the project's rules for the path first (`.hlstack/rules/index.md`, or wherever
  `walk.md` says they live).
- Fix at the root: one guard in the shared function beats a patch on the screen you saw.
- Every server-side change gets a test. Prove it by reverting the change and watching the
  test fail.
- Re-walk the screen into `verified/` (above), open the compare.
- Record a durable lesson in `.hlstack/rules/<area>.md` (+ `index.md`), the same format
  `walk-setup` writes; never through another tool's rule writer.

## 4. Wrap up a run

1. **Run index** `.hlstack/bugs/<run>/README.md`: bugs with title and type.
2. **Screen map** `.hlstack/atlas/screens.md`, per area as you finish it:
   - already listed: new screenshot, Walked = this run; check the code cells still exist
   - new screen: add a row; gone from the app: delete the row
   - not walked this run: leave it; its Walked date shows how fresh it is
3. **Requirements:** every new `?` line has a screenshot path; tell the user how many wait.
   If the project keeps behaviour notes (`.hlstack/docs/flows/*.md`) or a sync matrix
   (`.hlstack/atlas/sync-matrix.md`), refresh the parts for the areas walked and date the change.
4. **Checks**, once, at the end: the commands in `walk.md`, in order, each run from its app's
   path (the "Apps in this repo" table), respecting its notes (e.g. a shared test database
   means one test run at a time).
5. **Report:** fixed / requirement questions / not fixed, check results, and the data left
   behind (records made, sessions left open, users created, settings switched on).
6. **Never commit.** If asked:
   - check the current branch first (`git branch --show-current`, in every repo involved) — the
     user may have switched it since you last looked;
   - one commit per change (per bug, and two when a bug's fix is two standalone changes), staging
     only that change's lines when files are shared with other work;
   - message ending `Bug: <run>/bug-N`, no co-author trailer;
   - whatever `walk.md` says must be rebuilt first, and its **Before push** list as a reminder;
   - subagents never commit: write "Do NOT commit" in every brief.

## 5. Driver pitfalls

- **Chrome stopped reaching the page after a login:** it was offering to save the password.
  Always start with `--password-store=basic`.
- **`click` by text hit a link with the same text:** use `clicksel 'form button[type=submit]'`
  or `key Enter`.
- **Native selects:** `select <css> <option label>`. **Date inputs:** `keys <css> <digits>`.
  **Uploads:** `file <css> <path>`.
- **A field error that will not clear:** typing while the page re-rendered left a stale one;
  wait, then retype.
- **Mid-animation screenshots:** wait for the UI dump to show the expected text first.

## 6. Data hygiene

Prefer a fresh account or tenant per run. Note every record made outside normal use, close
sessions you opened, delete test uploads, restore any password you changed.

When `walk.md` says `Test data: free to change`, clear whatever blocks a test (a stale shift, an
open order, an occupied table, a leftover draft) without asking, and list what you changed in the
report. Never production or remote data, whatever `walk.md` says. Tell QA subagents the same.

## 7. Parallel mode (only after the user said yes)

- Runners are fresh `general-purpose` agents, not forks (a fork copies the whole conversation).
- At most 3 at a time; queue the rest and start one as each finishes.
- One Chrome port and profile per web runner; at most one runner per device.
- Brief each runner with: load the `walk` skill and follow it except §0 and §4.4; its area,
  port or device, accounts; its bug-number block (e.g. 20–29) and walkthrough prefix (`C-`);
  it fixes ONLY files of its own screens and returns shared-code fixes as proposed diffs in
  `bug.md`; keep tool calls lean (several driver commands per Bash call; a runner stops at
  about 200 steps); report steps → screenshot → PASS/FAIL, bugs, screen-map rows, shared fixes
  needed, data left behind.
- When a runner finishes, the main session opens every bug screenshot it made plus about 1 in
  10 of its walkthrough shots (re-do the area if they do not match the report), makes the
  shared fixes with a test each, merges the map rows and the index, and runs §4 once at the end.
- A runner that stops at its step limit is resumed with SendMessage: "finish what is left,
  then report".
