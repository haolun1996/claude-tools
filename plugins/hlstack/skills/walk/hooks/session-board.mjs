#!/usr/bin/env node
// SessionStart hook (matcher "startup"): in a project with .hlstack/bugs (or a worktree of one),
// make sure the shared bug board runs, open it in the browser, and tell the session what is waiting.
// Anywhere else it does nothing. Never fails the session: every error ends in a silent exit 0.
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BOARD = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'board.mjs');
const done = (out) => { if (out) process.stdout.write(JSON.stringify(out)); process.exit(0); };

let input = {};
try { input = JSON.parse(await new Promise((r) => { let s = ''; process.stdin.on('data', (c) => (s += c)); process.stdin.on('end', () => r(s || '{}')); })); } catch {}
const cwd = input.cwd || process.cwd();

let where;
try { where = JSON.parse(execFileSync('node', [BOARD, '--where'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { done(); }

// Adds the project to the board; starts the board if none runs (it exits by itself if one does).
spawn('node', [BOARD], { cwd: where.project, detached: true, stdio: 'ignore' }).unref();

let data;
for (let i = 0; i < 20 && !data; i++) {
  try { data = await (await fetch(`${where.board}/api/bugs`)).json(); } catch { await new Promise((r) => setTimeout(r, 150)); }
}
if (!data) done({ systemMessage: `Bug board did not start: node ${BOARD} from ${where.project}` });

const name = path.basename(where.project);
const mine = data.bugs.filter((b) => !b.project || b.project === name);
const count = (s) => mine.filter((b) => b.status === s).length;
// A reply waits when the card's last word under ## Decision is the user's, not Claude's.
const waiting = mine.filter((b) => b.status === 'In progress' && b.md.lastIndexOf('**You,') > b.md.lastIndexOf('**Claude,'));

try { execFileSync('open', [where.board], { stdio: 'ignore' }); } catch {}

const line = `Open ${count('Open')} · Needs decision ${count('Needs decision')} · In progress ${count('In progress')} · Fixed ${count('Fixed')}`;
done({
  systemMessage: `Bug board ${where.board} — ${name}: ${line}${waiting.length ? ` · ${waiting.length} repl${waiting.length > 1 ? 'ies' : 'y'} waiting` : ''}`,
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext: `hlstack bug board for ${name} is open at ${where.board} (${line}).`
      + (waiting.length ? ` Replies waiting for you to act on: ${waiting.map((b) => '#' + b.n + ' ' + b.title).join('; ')}. Read each card's bug.md (${where.project}/.hlstack/bugs/<run>/bug-N/) and its ## Decision before acting.` : '')
      + ` To act on new replies as they arrive, the user says "watch the board": then Monitor \`tail -n0 -F ${where.inbox}\` (walk skill, "Replies").`,
  },
});
