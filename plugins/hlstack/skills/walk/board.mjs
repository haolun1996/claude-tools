#!/usr/bin/env node
// hlstack bug board — ONE kanban for every project that has a .hlstack/bugs/, served on localhost,
// no dependencies. Each project keeps its own cards, settings and reply inbox in its own .hlstack/;
// the board only lists them side by side, with a project picker.
//   node <hlstack plugin>/skills/walk/board.mjs [port]   from a project: adds it to the board, then serves
//                                                  (if a board already runs, adding is all it does)
//   node <hlstack plugin>/skills/walk/board.mjs --where  prints this folder's project, the board URL and
//                                                  the project's reply inbox, and exits
// The project is the folder holding .hlstack/bugs: the current directory, or — from a git worktree
// that has none — the repo's main checkout, so every worktree shares one set of cards. Projects
// are listed in ~/.hlstack/projects, one path per line; delete a line to take one off the board.
// Port: argument, else BOARD_PORT, else 4477.
//
// A card is a bug.md, id `<project>/<run>/bug-N`. Its column is the `Status:` line under the title;
// a bug without one is placed from its Type line (fixed → Fixed, REQUIREMENT → Needs decision,
// duplicate → Closed, else Open). Dragging a card rewrites that `Status:` line, nothing else.
// Commits: a commit whose message has a line `Bug: <run>/bug-N` is listed on that card. The repos
// searched are the project plus a `Repos:` line in its .hlstack/walk.md (space-separated paths,
// relative to the project or ~). A commit the card has not seen is written to its `Commits:` line
// and moves an Open / Needs decision / In progress card to Fixed — once, so a card dragged back stays.
// Replies: the card dialog's Reply box appends a dated entry under `## Decision`, moves the card to
// In progress and adds a line to the project's .hlstack/bugs/.replies.jsonl — the inbox the Claude
// session working on that project watches (`tail -n0 -F`) to pick the card up and carry it out.
import http from 'node:http';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const COLUMNS = ['Open', 'Needs decision', 'In progress', 'Fixed', 'Verified', 'Closed'];
const PORT = Number((/^\d+$/.test(process.argv[2] ?? '') && process.argv[2]) || process.env.BOARD_PORT || 4477);
const REGISTRY = path.join(os.homedir(), '.hlstack/projects');
const ID = /^([\w.-]+)\/([\w-]+\/bug-\d+)$/;

const here = () => {
  if (fs.existsSync('.hlstack/bugs')) return process.cwd();
  try { const main = path.dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); return fs.existsSync(path.join(main, '.hlstack/bugs')) ? main : null; } catch { return null; }
};
const registered = () => (fs.existsSync(REGISTRY) ? fs.readFileSync(REGISTRY, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : []);
// name → path, the folder name (a second project with the same name gets its parent's name too)
function projects() {
  const out = {};
  for (const p of registered().filter((p) => fs.existsSync(path.join(p, '.hlstack/bugs')))) {
    let name = path.basename(p); if (out[name]) name = `${path.basename(path.dirname(p))}-${name}`;
    out[name] = p;
  }
  return out;
}
const projectOf = (id) => { const m = String(id).match(ID); const dir = m && projects()[m[1]]; if (!dir) throw new Error('no such bug'); return { dir, rel: m[2], file: path.join(dir, '.hlstack/bugs', m[2], 'bug.md') }; };

const me = here();
if (process.argv[2] === '--where') {
  if (!me) { console.error('No .hlstack/bugs here or in this repo\'s main checkout'); process.exit(1); }
  console.log(JSON.stringify({ project: me, board: `http://localhost:${PORT}`, inbox: path.join(me, '.hlstack/bugs/.replies.jsonl') })); process.exit(0);
}
if (me && !registered().includes(me)) { fs.mkdirSync(path.dirname(REGISTRY), { recursive: true }); fs.appendFileSync(REGISTRY, me + '\n'); console.log(`added ${me} to the board`); }

const setting = (dir, key) => { const f = path.join(dir, '.hlstack/walk.md'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').match(new RegExp(`^${key}: *(.+)$`, 'm'))?.[1].trim() : undefined; };

// `<run>/bug-N` → [{ repo, sha, date, subject }] for every commit carrying `Bug: <run>/bug-N`, all branches.
function bugCommits(dir) {
  const by = {};
  const repos = [dir, ...(setting(dir, 'Repos')?.split(/\s+/) ?? []).map((r) => path.resolve(dir, r.replace(/^~(?=\/|$)/, os.homedir())))];
  for (const repo of [...new Set(repos)]) {
    let log = '';
    try { log = execFileSync('git', ['-C', repo, 'log', '--all', '-E', '--grep=^Bug: ', '--date=short', '--format=%h%x1f%ad%x1f%s%x1f%B%x1e'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; }
    for (const rec of log.split('\x1e')) {
      const [sha, date, subject, body] = rec.trim().split('\x1f');
      if (!sha) continue;
      for (const [, id] of (body ?? '').matchAll(/^Bug: *([\w-]+\/bug-\d+) *$/gm)) (by[id] ??= []).push({ repo: path.basename(repo), sha, date, subject });
    }
  }
  return by;
}

const IMG = /\.(png|jpe?g|gif|webp)$/i;
const walkImgs = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walkImgs(dir, path.join(rel, e.name)) : IMG.test(e.name) ? [path.join(rel, e.name)] : []);

function inferStatus(type) {
  const t = type.toLowerCase();
  if (/duplicate/.test(t)) return 'Closed';
  if (/not fixed|not changed|nothing changed/.test(t)) return /requirement/.test(t) ? 'Needs decision' : 'Open';
  if (/fixed/.test(t)) return 'Fixed';
  if (/requirement/.test(t)) return 'Needs decision';
  return 'Open';
}

function readBugs() {
  const bugs = [];
  for (const [project, dir] of Object.entries(projects())) {
    const root = path.join(dir, '.hlstack/bugs'), commits = bugCommits(dir);
    for (const run of fs.readdirSync(root).filter((r) => fs.statSync(path.join(root, r)).isDirectory()).sort()) {
      for (const b of fs.readdirSync(path.join(root, run)).filter((b) => /^bug-\d+$/.test(b))) {
        const file = path.join(root, run, b, 'bug.md');
        if (!fs.existsSync(file)) continue;
        let md = fs.readFileSync(file, 'utf8');
        const mine = commits[`${run}/${b}`] ?? [];
        const seen = md.match(/^Commits:(.*)$/m)?.[1] ?? '';
        const fresh = mine.filter((c) => !seen.includes(c.sha));
        if (fresh.length) md = noteCommits(file, md, fresh);
        const title = (md.match(/^# (.*)$/m)?.[1] ?? b).replace(/^Bug \d+ — /, '');
        const type = md.match(/^Type:(.*)$/m)?.[1]?.trim() ?? '';
        const set = md.match(/^Status: *(.+)$/m)?.[1]?.trim();
        bugs.push({
          id: `${project}/${run}/${b}`, project, run, commits: mine, n: Number(b.slice(4)), title, md,
          kind: /requirement/i.test(type) ? 'REQUIREMENT' : 'DEFECT',
          type: type.replace(/\*\*/g, '').split(' · ')[0],
          area: type.match(/Area: ([^·]+)/)?.[1]?.trim() ?? '',
          status: COLUMNS.includes(set) ? set : inferStatus(type),
          // the fix's proof first: verified/ (before, after, compare), then the walk's own shots
          images: walkImgs(path.join(root, run, b)).sort((x, y) => (y.startsWith('verified/') - x.startsWith('verified/')) || x.localeCompare(y)),
        });
      }
    }
  }
  return bugs.sort((a, b) => a.project.localeCompare(b.project) || a.run.localeCompare(b.run) || a.n - b.n);
}

// Record new commits on the card, and move it to Fixed the first time a fix lands.
function noteCommits(file, md, fresh) {
  const add = fresh.map((c) => `${c.repo}@${c.sha}`).join(', ');
  if (/^Commits:.*$/m.test(md)) md = md.replace(/^Commits:(.*)$/m, (_, old) => `Commits:${old.trim() ? old.replace(/\s*$/, ', ') : ' '}${add}`);
  else if (/^Status:.*$/m.test(md)) md = md.replace(/^(Status:.*)$/m, `$1\nCommits: ${add}`);
  else if (/^Type:.*$/m.test(md)) md = md.replace(/^(Type:.*)$/m, `$1\nCommits: ${add}`);
  else md = md.replace(/^(# .*)$/m, `$1\n\nCommits: ${add}`);
  const cur = md.match(/^Status: *(.+)$/m)?.[1]?.trim();
  if (!cur || ['Open', 'Needs decision', 'In progress'].includes(cur)) {
    md = /^Status:.*$/m.test(md) ? md.replace(/^Status:.*$/m, 'Status: Fixed') : md.replace(/^(Type:.*)$/m, '$1\nStatus: Fixed');
  }
  fs.writeFileSync(file, md);
  return md;
}

function reply(id, text) {
  text = String(text ?? '').trim();
  if (!text || text.length > 10000) throw new Error('bad request');
  const { dir, rel, file } = projectOf(id);
  if (!fs.existsSync(file)) throw new Error('no such bug');
  const at = new Date().toLocaleString('sv-SE').slice(0, 16);
  let md = fs.readFileSync(file, 'utf8').replace(/\s*$/, '\n');
  if (!/^## Decision$/m.test(md)) md += '\n## Decision\n';
  fs.writeFileSync(file, md + `\n**You, ${at}:** ${text.replace(/\r/g, '').replace(/\n/g, '  \n')}\n`);
  setStatus(id, 'In progress');
  const ignore = path.join(dir, '.hlstack/.gitignore'); // the inbox is a queue, never history
  if (!(fs.existsSync(ignore) && fs.readFileSync(ignore, 'utf8').includes('.replies.jsonl'))) fs.appendFileSync(ignore, 'bugs/.replies.jsonl\n');
  fs.appendFileSync(path.join(dir, '.hlstack/bugs/.replies.jsonl'), JSON.stringify({ id: rel, at, text, file }) + '\n');
}

function setStatus(id, status) {
  if (!COLUMNS.includes(status)) throw new Error('bad request');
  const { file } = projectOf(id);
  let md = fs.readFileSync(file, 'utf8');
  if (/^Status:.*$/m.test(md)) md = md.replace(/^Status:.*$/m, `Status: ${status}`);
  else if (/^Type:.*$/m.test(md)) md = md.replace(/^(Type:.*)$/m, `$1\nStatus: ${status}`);
  else md = md.replace(/^(# .*)$/m, `$1\n\nStatus: ${status}`);
  fs.writeFileSync(file, md);
}

const json = (req, res, fn) => {
  if (req.headers['content-type'] !== 'application/json') return res.writeHead(415).end();
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => { try { fn(JSON.parse(body)); res.writeHead(204).end(); } catch (e) { res.writeHead(400).end(String(e.message)); } });
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  // Only this machine's own pages: a foreign Host is DNS rebinding, and a form-encoded POST is a
  // cross-site page writing without a CORS preflight. JSON forces the preflight, which fails here.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return res.writeHead(403).end();
  try {
    if (url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
    if (url.pathname === '/api/bugs') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ columns: COLUMNS, projects: Object.keys(projects()), bugs: readBugs() }));
    if (url.pathname === '/api/status' && req.method === 'POST') return json(req, res, ({ id, status }) => setStatus(id, status));
    if (url.pathname === '/api/reply' && req.method === 'POST') return json(req, res, ({ id, text }) => reply(id, text));
    if (url.pathname.startsWith('/file/')) { // /file/<project>/<run>/bug-N/<image>
      const [project, ...rest] = decodeURIComponent(url.pathname.slice(6)).split('/');
      const dir = projects()[project]; if (!dir) return res.writeHead(404).end();
      const root = path.join(dir, '.hlstack/bugs'), file = path.resolve(root, rest.join('/'));
      if (!file.startsWith(root + path.sep) || !IMG.test(file)) return res.writeHead(403).end();
      const ext = path.extname(file).slice(1).toLowerCase().replace('jpg', 'jpeg');
      return res.writeHead(200, { 'content-type': `image/${ext}` }).end(fs.readFileSync(file));
    }
    res.writeHead(404).end();
  } catch (e) { res.writeHead(500).end(String(e.message)); }
});
server.on('error', (e) => { if (e.code !== 'EADDRINUSE') throw e; console.log(`a board already runs on http://localhost:${PORT} — it picks this project up on its next refresh`); process.exit(0); });
server.listen(PORT, '127.0.0.1', () => console.log(`bug board: http://localhost:${PORT}  (${Object.keys(projects()).join(', ') || 'no projects yet'})`));

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bug board</title><style>
:root{--bg:#f6f7f9;--col:#eceef2;--card:#fff;--fg:#1d2330;--mute:#6b7280;--line:#d9dde5;--def:#c2410c;--req:#4f46e5;--acc:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#111318;--col:#1a1d24;--card:#232731;--fg:#e6e8ee;--mute:#9aa1ad;--line:#333845;--def:#fb923c;--req:#a5b4fc;--acc:#60a5fa}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}
header{display:flex;gap:12px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
header h1{font-size:16px;margin:0 8px 0 0}input,select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
#board{display:flex;gap:12px;padding:16px;overflow-x:auto;align-items:flex-start;min-height:calc(100vh - 60px)}
.col{flex:1 0 230px;background:var(--col);border-radius:10px;padding:8px;min-height:120px}
.col.over{outline:2px dashed var(--acc)}.col h2{font-size:13px;margin:4px 6px 8px;display:flex;justify-content:space-between;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px;cursor:grab}
.card:hover{border-color:var(--acc)}.card.drag{opacity:.4}.card .t{font-weight:500}
.meta{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;font-size:11px;color:var(--mute)}
.tag{border-radius:4px;padding:0 5px;font-weight:600}.DEFECT{color:var(--def);border:1px solid var(--def)}.REQUIREMENT{color:var(--req);border:1px solid var(--req)}
dialog{width:min(980px,96vw);max-height:92vh;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--fg);padding:0}
dialog::backdrop{background:#0008}.dh{position:sticky;top:0;background:var(--card);display:flex;gap:8px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
.dh b{flex:1}.db{padding:4px 20px 20px}.db pre{background:var(--col);padding:10px;border-radius:6px;overflow-x:auto}
.db code{background:var(--col);padding:0 4px;border-radius:3px}.db pre code{padding:0}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;margin-top:12px}
.gal figure{margin:0}.reply{display:flex;gap:8px;align-items:flex-end;margin-top:16px}.reply textarea{flex:1;font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}
#lb{width:100vw;height:100vh;max-width:none;max-height:none;border:0;border-radius:0;background:transparent;display:none;align-items:center;justify-content:center}
#lb[open]{display:flex}#lb::backdrop{background:#000d}#lb figure{margin:0;text-align:center;color:#ddd;font-size:12px}
#lb img{max-width:calc(100vw - 200px);max-height:calc(100vh - 130px);object-fit:contain;border-radius:6px;background:#fff}
#lb .nav,#lb .x{position:fixed;background:#0009;color:#fff;border:1px solid #fff4;border-radius:50%;width:44px;height:44px;font-size:24px;line-height:1;padding:0}
#lb .nav{top:50%;transform:translateY(-50%)}#lb .prev{left:16px}#lb .next{right:16px}#lb .x{top:16px;right:16px}#lb .nav[hidden]{display:none}.gal img{width:100%;border:1px solid var(--line);border-radius:6px;cursor:zoom-in}.gal figcaption{font-size:11px;color:var(--mute);word-break:break-all}
button{font:inherit;padding:5px 10px;border-radius:6px;border:1px solid var(--line);background:var(--col);color:var(--fg);cursor:pointer}
</style></head><body>
<header><h1>Bug board</h1><select id="proj"></select><select id="run"></select><select id="kind"><option value="">All types</option><option>DEFECT</option><option>REQUIREMENT</option></select>
<input id="q" placeholder="Search title, area, text…" size="28"><span id="count" style="color:var(--mute)"></span></header>
<div id="board"></div>
<dialog id="dlg"><div class="dh"><b id="dt"></b><select id="ds"></select><button onclick="dlg.close()">Close</button></div><div class="db" id="dbody"></div></dialog>
<dialog id="lb"><button class="nav prev" aria-label="Previous image">&#8249;</button><figure><img id="lbi" alt=""><figcaption id="lbc"></figcaption></figure><button class="nav next" aria-label="Next image">&#8250;</button><button class="x" aria-label="Close">&times;</button></dialog>
<script>
let D={columns:[],bugs:[]};const $=s=>document.querySelector(s);
const esc=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function md(src){const out=[];let list=false,code=null,para=[];
 const inl=s=>esc(s).replace(/\`([^\`]+)\`/g,'<code>$1</code>').replace(/\\*\\*([^*]+)\\*\\*/g,'<b>$1</b>');
 const flush=()=>{if(para.length)out.push('<p>'+inl(para.join(' '))+'</p>');para=[]};
 for(const l of src.split('\\n')){
  if(code!==null){if(l.startsWith('\`\`\`')){out.push('<pre><code>'+esc(code)+'</code></pre>');code=null}else code+=l+'\\n';continue}
  const li=l.match(/^\\s*(?:[-*]|\\d+\\.) (.*)/),h=l.match(/^(#{1,4}) (.*)/);
  if(l.startsWith('\`\`\`')||li||h||!l.trim())flush();
  if(list&&!li&&!(l.startsWith('  ')&&l.trim())){out.push('</ul>');list=false}
  if(l.startsWith('\`\`\`')){code='';continue}
  if(li){if(!list){out.push('<ul>');list=true}out.push('<li>'+inl(li[1])+'</li>');continue}
  if(list&&l.trim()){out[out.length-1]=out[out.length-1].replace('</li>',' '+inl(l.trim())+'</li>');continue}
  if(h){out.push('<h'+(h[1].length+1)+'>'+inl(h[2])+'</h'+(h[1].length+1)+'>');continue}
  if(l.trim())para.push(l.trim())}
 flush();if(list)out.push('</ul>');return out.join('')}
async function load(){D=await (await fetch('/api/bugs')).json();
 const pc=$('#proj').value||localStorage.boardProject||'';
 $('#proj').innerHTML='<option value="">All projects</option>'+D.projects.map(p=>'<option>'+esc(p)+'</option>').join('');$('#proj').value=D.projects.includes(pc)?pc:'';
 const runs=[...new Set(D.bugs.filter(b=>!$('#proj').value||b.project===$('#proj').value).map(b=>b.run))],cur=$('#run').value;
 $('#run').innerHTML='<option value="">All runs</option>'+runs.map(r=>'<option>'+r+'</option>').join('');$('#run').value=runs.includes(cur)?cur:'';
 if(!$('#ds').options.length)$('#ds').innerHTML=D.columns.map(c=>'<option>'+c+'</option>').join('');render()}
function shown(){const p=$('#proj').value,r=$('#run').value,k=$('#kind').value,q=$('#q').value.toLowerCase();
 return D.bugs.filter(b=>(!p||b.project===p)&&(!r||b.run===r)&&(!k||b.kind===k)&&(!q||(b.title+' '+b.area+' '+b.md).toLowerCase().includes(q)))}
function render(){const bugs=shown();$('#count').textContent=bugs.length+' bugs';
 $('#board').innerHTML=D.columns.map(c=>{const cs=bugs.filter(b=>b.status===c);
  return '<div class="col" data-col="'+c+'"><h2>'+c+'<span>'+cs.length+'</span></h2>'+cs.map(b=>
   '<div class="card" draggable="true" data-id="'+b.id+'"><div class="t">#'+b.n+' '+esc(b.title)+'</div><div class="meta"><span class="tag '+b.kind+'">'+b.kind+'</span><span>'+($('#proj').value?'':esc(b.project)+' · ')+b.run+'</span><span>'+esc(b.area)+'</span>'+(b.commits.length?'<span title="commits">&#x2387; '+b.commits.length+'</span>':'')+'</div></div>').join('')+'</div>'}).join('')}
async function move(id,status){const b=D.bugs.find(x=>x.id===id);if(!b||b.status===status)return;const old=b.status;b.status=status;render();
 const r=await fetch('/api/status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,status})});if(!r.ok){b.status=old;render();$('#ds').value=old;alert('Not saved: '+await r.text());return false}}
let dragId=null,openId=null;
document.addEventListener('dragstart',e=>{const c=e.target.closest('.card');if(c){dragId=c.dataset.id;c.classList.add('drag')}});
document.addEventListener('dragend',e=>{e.target.closest?.('.card')?.classList.remove('drag')});
document.addEventListener('dragover',e=>{const c=e.target.closest('.col');if(c){e.preventDefault();document.querySelectorAll('.over').forEach(x=>x!==c&&x.classList.remove('over'));c.classList.add('over')}});
document.addEventListener('drop',e=>{const c=e.target.closest('.col');document.querySelectorAll('.over').forEach(x=>x.classList.remove('over'));if(c&&dragId)move(dragId,c.dataset.col);dragId=null});
document.addEventListener('click',e=>{const c=e.target.closest('.card');if(c)openCard(c.dataset.id)});
function openCard(id){const b=D.bugs.find(x=>x.id===id);openId=b.id;
 $('#dt').textContent=b.project+' · '+b.run+' · #'+b.n+' — '+b.title;$('#ds').value=b.status;
 $('#dbody').innerHTML=(b.commits.length?'<h3>Commits</h3><ul>'+b.commits.map(c=>'<li><code>'+esc(c.repo)+'@'+c.sha+'</code> '+c.date+' — '+esc(c.subject)+'</li>').join('')+'</ul>':'')+md(b.md.replace(/^# .*\\n/,'').replace(/^Commits:.*\\n/m,''))+'<div class="gal">'+b.images.map(i=>{const u='/file/'+b.id+'/'+i;
  return '<figure><img loading="lazy" src="'+u+'"><figcaption>'+esc(i)+'</figcaption></figure>'}).join('')+'</div>'
  +(b.status==='Closed'?'':'<div class="reply"><textarea id="rt" rows="3" placeholder="Reply with your decision — Claude picks it up and carries it out"></textarea><button id="rb">Reply</button></div>');
 if(!dlg.open)dlg.showModal()}
document.addEventListener('click',async e=>{if(e.target.id!=='rb')return;const text=$('#rt').value.trim();if(!text)return;e.target.disabled=true;
 const r=await fetch('/api/reply',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:openId,text})});
 if(!r.ok){e.target.disabled=false;alert('Not saved: '+await r.text());return}await load();openCard(openId)});
let gal=[],gi=0;
function show(i){gi=(i+gal.length)%gal.length;$('#lbi').src=gal[gi].src;$('#lbc').textContent=(gi+1)+' / '+gal.length+' · '+gal[gi].cap;lb.querySelectorAll('.nav').forEach(n=>n.hidden=gal.length<2)}
$('#dbody').addEventListener('click',e=>{const im=e.target.closest('.gal img');if(!im)return;const all=[...document.querySelectorAll('#dbody .gal img')];
 gal=all.map(x=>({src:x.src,cap:x.nextElementSibling.textContent}));show(all.indexOf(im));lb.showModal()});
lb.querySelector('.prev').onclick=()=>show(gi-1);lb.querySelector('.next').onclick=()=>show(gi+1);lb.querySelector('.x').onclick=()=>lb.close();
lb.addEventListener('click',e=>{if(e.target===lb)lb.close()});
lb.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();show(gi-1)}else if(e.key==='ArrowRight'){e.preventDefault();show(gi+1)}});
$('#ds').onchange=async e=>{const v=e.target.value;if(await move(openId,v)!==false&&v==='Closed')dlg.close()};
['#run','#kind'].forEach(s=>$(s).onchange=render);$('#proj').onchange=()=>{localStorage.boardProject=$('#proj').value;$('#run').value='';load()};$('#q').oninput=render;
window.onfocus=()=>{if(!dlg.open&&!lb.open)load()};load();
</script></body></html>`;
