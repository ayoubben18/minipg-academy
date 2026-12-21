// minipg academy: a local learning app. Run with `node academy/server.js` (or ./start.command).
import http from 'node:http';
import { readFile, writeFile, rename, mkdir, readdir, rm, stat, cp } from 'node:fs/promises';
import { exec } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSnippet, testSnippet, cargoTest, cargoBuild, runBinary, serial } from './lib/runner.js';
import { loadCourse } from './course/index.js';
import { RustAnalyzer } from './lib/lsp.js';
import { snapshot, allCourseTestFiles } from './course/chain.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(ROOT, '..');
const WS = {
  minipg: path.resolve(process.env.MINIPG_DIR ?? path.join(HOME, 'minipg')),
  basics: path.resolve(process.env.BASICS_DIR ?? path.join(HOME, 'rust-basics')),
};
const STATE = path.resolve(process.env.ACADEMY_STATE ?? path.join(ROOT, 'progress.json'));
const PORT = Number(process.env.PORT ?? 4242);
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8' };
const STATIC = { '/course/': path.join(ROOT, 'course'), '/': path.join(ROOT, 'public') };
const SKIP = new Set(['target', '.git', '.academy-backups', 'node_modules']);
const EDITABLE = /\.(rs|toml|sql|md|txt)$/;

await mkdir(WS.basics, { recursive: true });
let course = await loadCourse();

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4_000_000) throw new HttpError(413, 'Body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}

// A path inside a workspace, never outside it, never in target/ or .git/.
function wsPath(ws, rel) {
  const root = WS[ws];
  if (!root) throw new HttpError(400, `Unknown workspace ${ws}`);
  const clean = String(rel ?? '').replace(/^\/+/, '');
  const full = path.resolve(root, clean);
  if (!full.startsWith(root + path.sep)) throw new HttpError(403, 'Path outside the workspace');
  if (clean.split('/').some((seg) => SKIP.has(seg))) throw new HttpError(403, 'That folder is managed by cargo or git');
  return full;
}

async function listFiles(root, rel = '') {
  const out = [];
  let entries = [];
  try { entries = await readdir(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...await listFiles(root, r));
    else if (EDITABLE.test(e.name) || e.name === 'Cargo.lock') out.push(r);
  }
  return out.sort();
}

async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
}

function findTask(lessonId, taskId) {
  const lesson = course.lessons.find((l) => l.id === lessonId);
  const task = lesson?.sections?.find((s) => s.type === 'task' && s.id === taskId);
  if (!task) throw new HttpError(404, `No task ${lessonId}/${taskId}`);
  return { lesson, task, ws: task.ws ?? lesson.ws };
}

// Put the tests for this task into minipg/tests, and remove course tests from later tasks.
async function syncTests(lessonId, taskId) {
  const snap = snapshot(course, lessonId, taskId);
  for (const f of allCourseTestFiles(course)) {
    if (!(f in snap.testsForTask)) await rm(path.join(WS.minipg, f), { force: true });
  }
  await writeFiles(WS.minipg, snap.testsForTask);
  return snap;
}

async function backup(ws, files) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(WS[ws], '.academy-backups', stamp);
  for (const rel of files) {
    const from = path.join(WS[ws], rel);
    try { await stat(from); } catch { continue; }
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await cp(from, path.join(dir, rel));
  }
  return path.relative(HOME, dir);
}

// rust-analyzer, one per workspace, started the first time the editor asks for completions.
// It reads the files on disk, plus the text of the file you are typing in.
const ra = {};
async function analyzer(ws) {
  if (!WS[ws]) throw new HttpError(400, `Unknown workspace ${ws}`);
  if (ra[ws]?.failed) delete ra[ws];
  if (!ra[ws]) {
    ra[ws] = new RustAnalyzer(WS[ws], { detached: ws === 'basics' });
    const files = ws === 'basics' ? (await listFiles(WS.basics)).filter((f) => f.endsWith('.rs')).map((f) => path.join(WS.basics, f)) : [];
    ra[ws].start(files).catch(() => {});
  }
  await ra[ws].starting;
  if (ra[ws].failed) throw new HttpError(503, 'rust-analyzer is not available. Run `rustup component add rust-analyzer` and restart the app.');
  return ra[ws];
}
// Files changed on disk behind the editor's back (reset, rename, delete): forget open copies.
function diskChanged(ws) { ra[ws]?.closeAll(); }
process.on('exit', () => { for (const a of Object.values(ra)) a.stop(); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));

const SNIPPET_FILE = '.academy-snippet.rs'; // lesson examples, analysed as one scratch file
async function editorFile(b) {
  if (!String(b.path).endsWith('.rs')) throw new HttpError(400, 'Completions work in .rs files');
  const file = wsPath(b.ws, b.path);
  const text = String(b.content ?? '');
  if (b.ws === 'basics' && b.path === SNIPPET_FILE) await stat(file).catch(() => writeFile(file, text));
  return { file, text, line: Number(b.line) | 0, character: Number(b.character) | 0 };
}

const api = {
  // Completions and hover from rust-analyzer. `ready` is false while it is still indexing.
  'POST /api/lsp/complete': async (b) => {
    const a = await analyzer(b.ws);
    const { file, text, line, character } = await editorFile(b);
    const r = await a.complete(file, text, line, character);
    return { ready: a.ready, items: Array.isArray(r) ? r : r?.items ?? [], incomplete: !!r?.isIncomplete };
  },
  'POST /api/lsp/resolve': async (b) => (await analyzer(b.ws)).resolve(b.item),
  'POST /api/lsp/hover': async (b) => {
    const a = await analyzer(b.ws);
    const { file, text, line, character } = await editorFile(b);
    return { ready: a.ready, hover: await a.hover(file, text, line, character) };
  },

  'GET /api/state': async () => { try { return JSON.parse(await readFile(STATE, 'utf8')); } catch { return null; } },
  'PUT /api/state': async (b) => {
    await writeFile(STATE + '.tmp', JSON.stringify(b, null, 2));
    await rename(STATE + '.tmp', STATE);
    return { ok: true };
  },
  'POST /api/reload-course': async () => { course = await loadCourse(); return { ok: true }; },

  'POST /api/run': (b) => serial(() => runSnippet(String(b.code ?? ''), String(b.stdin ?? ''))),

  'GET /api/ws/files': async (_, q) => {
    if (!WS[q.ws]) throw new HttpError(400, `Unknown workspace ${q.ws}`);
    return { root: WS[q.ws], files: await listFiles(WS[q.ws]) };
  },
  'GET /api/ws/file': async (_, q) => {
    try { return { content: await readFile(wsPath(q.ws, q.path), 'utf8') }; } catch (e) { if (e.status) throw e; return { content: null }; }
  },
  'PUT /api/ws/file': async (b) => {
    if (!EDITABLE.test(b.path)) throw new HttpError(400, 'Only .rs, .toml, .sql, .md and .txt files can be edited here');
    const full = wsPath(b.ws, b.path);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, String(b.content ?? ''));
    diskChanged(b.ws);
    return { ok: true };
  },
  'POST /api/ws/delete': async (b) => { await rm(wsPath(b.ws, b.path), { force: true }); diskChanged(b.ws); return { ok: true }; },
  'POST /api/ws/rename': async (b) => {
    if (!EDITABLE.test(b.to)) throw new HttpError(400, 'Only .rs, .toml, .sql, .md and .txt files');
    const to = wsPath(b.ws, b.to);
    await mkdir(path.dirname(to), { recursive: true });
    await rename(wsPath(b.ws, b.from), to);
    diskChanged(b.ws);
    return { ok: true };
  },

  // Run minipg (cargo build, then the binary) or a practice file (rustc, then the program).
  'POST /api/ws/run': (b) => serial(async () => {
    if (b.ws === 'minipg') {
      const build = await cargoBuild(WS.minipg);
      if (!build.ok) return { phase: 'compile', ok: false, stderr: build.stderr };
      const args = String(b.args ?? '').split(/\s+/).filter(Boolean);
      const r = await runBinary(WS.minipg, String(b.stdin ?? ''), args);
      return { phase: 'run', ok: r.code === 0 && !r.timedOut, exitCode: r.code, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut };
    }
    const code = await readFile(wsPath('basics', b.path), 'utf8');
    return runSnippet(code, String(b.stdin ?? ''));
  }),

  // Run the tests for one task.
  'POST /api/task/test': (b) => serial(async () => {
    course = await loadCourse();
    const { task, ws } = findTask(b.lesson, b.task);
    if (ws === 'basics') {
      const code = await readFile(wsPath('basics', task.file), 'utf8').catch(() => null);
      if (code == null) throw new HttpError(404, `${task.file} does not exist yet. Open the task to create it.`);
      return { ...(await testSnippet(code, task.tests, task.file)), ownTests: null };
    }
    const snap = await syncTests(b.lesson, b.task);
    const result = await cargoTest(WS.minipg);
    return { ...result, ownTests: Object.keys(task.tests ?? {}), testFiles: Object.keys(snap.testsForTask) };
  }),

  // Make sure the task's practice file exists (basics) and its tests are in place (minipg).
  'POST /api/task/prepare': async (b) => {
    course = await loadCourse();
    const { lesson, task, ws } = findTask(b.lesson, b.task);
    if (ws === 'basics') {
      const full = wsPath('basics', task.file);
      try { await stat(full); return { created: false, file: task.file }; } catch {}
      await writeFile(full, task.starter);
      return { created: true, file: task.file };
    }
    await syncTests(lesson.id, task.id);
    return { created: false };
  },

  // Put the code back to the start (or the solution) of a task. Your current files are backed up first.
  'POST /api/task/reset': async (b) => {
    course = await loadCourse();
    const { lesson, task, ws } = findTask(b.lesson, b.task);
    if (ws === 'basics') {
      const where = await backup('basics', [task.file]);
      await writeFile(wsPath('basics', task.file), b.to === 'solution' ? task.solution : task.starter);
      diskChanged('basics');
      return { ok: true, backup: where };
    }
    const snap = snapshot(course, lesson.id, task.id);
    const target = b.to === 'solution' ? snap.end : snap.start;
    const current = (await listFiles(WS.minipg)).filter((f) => f.startsWith('src/') || f === 'Cargo.toml');
    const where = await backup('minipg', current);
    for (const f of current) if (!(f in target.files)) await rm(path.join(WS.minipg, f), { force: true });
    await writeFiles(WS.minipg, target.files);
    await syncTests(lesson.id, task.id);
    diskChanged('minipg');
    return { ok: true, backup: where };
  },
};

const server = http.createServer(async (req, res) => {
  // Only this machine, only this page: stops other websites from running code here.
  if (!HOSTS.has(req.headers.host ?? '')) return send(res, 403, { error: 'bad host' });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const handler = api[`${req.method} ${url.pathname}`];
  if (!handler) {
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    for (const [prefix, dir] of Object.entries(STATIC)) {
      if (!url.pathname.startsWith(prefix)) continue;
      const file = path.resolve(dir, decodeURIComponent(url.pathname.slice(prefix.length)) || 'index.html');
      if (!file.startsWith(dir + path.sep)) return send(res, 403, { error: 'forbidden' });
      try { return send(res, 200, await readFile(file), MIME[path.extname(file)] ?? 'application/octet-stream'); } catch { /* try next */ }
    }
    return send(res, 404, { error: 'not found' });
  }
  if (req.method !== 'GET') {
    const origin = req.headers.origin;
    if (req.headers['x-academy'] !== '1' || (origin && !HOSTS.has(origin.replace(/^https?:\/\//, '')))) return send(res, 403, { error: 'forbidden' });
  }
  try {
    const body = req.method === 'GET' ? {} : await readBody(req);
    send(res, 200, await handler(body, Object.fromEntries(url.searchParams)));
  } catch (err) {
    send(res, err.status ?? 500, { error: String(err.message ?? err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`;
  console.log(`minipg academy is running at ${url}`);
  console.log(`minipg:      ${WS.minipg}`);
  console.log(`rust-basics: ${WS.basics}`);
  console.log('Press Ctrl+C to stop.');
  if (!process.env.NO_OPEN) exec(`open ${url}`);
});
