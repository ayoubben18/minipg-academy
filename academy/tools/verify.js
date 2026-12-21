// Checks lessons: structure, runnable code, practice-file tests and the minipg chain.
//   node academy/tools/verify.js            every written lesson
//   node academy/tools/verify.js p1-04 p3   some lessons or whole parts
//   --quick                                  skip compiling (structure only)
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadCourse } from '../course/index.js';
import { snapshot } from '../course/chain.js';
import { runSnippet, testSnippet, runProcess, parseTestOutput } from '../lib/runner.js';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const picks = args.filter((a) => !a.startsWith('--'));
const course = await loadCourse();
const chosen = (l) => !picks.length || picks.some((p) => l.id === p || l.part === p);

let failures = 0;
const fail = (where, msg) => { failures++; console.log(`  FAIL ${where}: ${msg}`); };
const ok = (where, msg = '') => console.log(`  ok   ${where}${msg ? `: ${msg}` : ''}`);
const programFor = (item) => (item.wrap ? `fn main() {\n${item.code.split('\n').map((l) => (l ? '    ' + l : l)).join('\n')}\n}\n` : item.code);
const firstLines = (s, n = 12) => s.split('\n').filter((l) => l.trim()).slice(0, n).map((l) => '       ' + l).join('\n');

function walkBlocks(blocks, out = []) {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== 'object') continue;
    if (Array.isArray(b)) { walkBlocks(b, out); continue; }
    if (b.code != null && b.run) out.push(b);
    if (b.deep) walkBlocks(Array.isArray(b.deep) ? b.deep : [b.deep], out);
  }
  return out;
}

async function checkRunnable(where, item) {
  const r = await runSnippet(programFor(item), item.stdin ?? '');
  const expect = item.expect ?? 'run';
  if (expect === 'compile-error') return r.phase === 'compile' ? ok(where, 'fails to compile as intended') : fail(where, 'expected a compile error, but it compiled');
  if (r.phase === 'compile') return fail(where, `does not compile\n${firstLines(r.stderr)}`);
  if (expect === 'panic') return r.exitCode === 101 ? ok(where, 'panics as intended') : fail(where, 'expected a panic');
  if (r.timedOut) return fail(where, 'timed out');
  if (r.exitCode !== 0) return fail(where, `exited with ${r.exitCode}\n${firstLines(r.stderr)}`);
  ok(where);
}

function structure(l) {
  const ids = new Set();
  const where = l.id;
  if (!Array.isArray(l.sections) || !l.sections.length) fail(where, 'no sections');
  if (!l.goal) fail(where, 'no goal');
  for (const s of l.sections ?? []) {
    if (!s.id) fail(where, `a ${s.type} section has no id`);
    if (ids.has(s.id)) fail(where, `duplicate section id ${s.id}`);
    ids.add(s.id);
    if (!['read', 'quiz', 'task', 'recall'].includes(s.type)) fail(where, `unknown section type ${s.type}`);
    const qids = new Set();
    for (const q of s.questions ?? []) {
      if (!q.id || qids.has(q.id)) fail(`${where}/${s.id}`, `missing or duplicate question id ${q.id}`);
      qids.add(q.id);
      if (s.type === 'quiz' && !(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < (q.choices?.length ?? 0))) fail(`${where}/${q.id}`, 'answer index out of range');
      if (s.type === 'quiz' && !q.explain) fail(`${where}/${q.id}`, 'no explain');
      if (s.type === 'recall' && !q.a) fail(`${where}/${q.id}`, 'no answer');
    }
    if (s.type === 'task') {
      const w = s.ws ?? l.ws;
      if (!s.title) fail(`${where}/${s.id}`, 'no title');
      if (!(s.hints?.length >= 2)) fail(`${where}/${s.id}`, 'fewer than 2 hints');
      if (w === 'basics' && !(s.file && s.starter && s.tests && s.solution)) fail(`${where}/${s.id}`, 'basics task needs file, starter, tests, solution');
      if (w === 'basics' && s.file && !/^[a-z0-9_]+\.rs$/.test(s.file)) fail(`${where}/${s.id}`, `bad file name ${s.file}`);
      if (w === 'minipg' && !(s.tests && s.solution)) fail(`${where}/${s.id}`, 'minipg task needs tests and solution maps');
      if (!(s.why?.length >= 1)) fail(`${where}/${s.id}`, 'no why entries (explain the solution\'s choices)');
      for (const x of [...(s.newHere ?? []), ...(s.why ?? [])]) if (!x.name || !x.what) fail(`${where}/${s.id}`, 'newHere/why entries need name and what');
    }
  }
}

// ---------- minipg chain ----------
// Each run gets its own project folder.
const proj = path.join(tmpdir(), `minipg-academy-verify-${process.pid}`);
// Separate build folder per run too: two runs sharing one would overwrite each other's minipg binary.
const target = path.join(tmpdir(), `minipg-academy-verify-target-${process.pid}`);

async function writeProject(files, tests) {
  for (const dir of ['src', 'tests']) await rm(path.join(proj, dir), { recursive: true, force: true });
  await mkdir(proj, { recursive: true });
  for (const [rel, content] of Object.entries({ ...files, ...tests })) {
    await mkdir(path.dirname(path.join(proj, rel)), { recursive: true });
    await writeFile(path.join(proj, rel), content);
  }
}

async function cargo(argv) {
  return runProcess('cargo', argv, { cwd: proj, timeoutMs: 600_000, mergeOutput: true, env: { CARGO_TARGET_DIR: target } });
}

async function checkChainTask(l, t) {
  const where = `${l.id}/${t.id}`;
  const snap = snapshot(course, l.id, t.id);
  // start: must not pass
  await writeProject(snap.start.files, snap.testsForTask);
  let r = await cargo(['test', '--no-fail-fast', '--color', 'never']);
  let parsed = parseTestOutput(r.stdout);
  const startFailing = r.code !== 0;
  if (!startFailing) fail(where, 'the tests already pass on the previous step\'s code (they should fail first)');
  else {
    const built = /^test result:/m.test(r.stdout);
    ok(where, built ? `start fails (${parsed.tests.filter((x) => x.status === 'FAILED').length} failing)` : 'start fails to compile with the new tests');
  }
  // end: must pass, without warnings
  await writeProject(snap.end.files, snap.testsForTask);
  r = await cargo(['test', '--no-fail-fast', '--color', 'never']);
  parsed = parseTestOutput(r.stdout);
  const failed = parsed.tests.filter((x) => x.status === 'FAILED');
  if (r.code !== 0) fail(where, `solution does not pass\n${failed.length ? failed.map((f) => `       ${f.file} ${f.name}\n${firstLines(f.message ?? '', 8)}`).join('\n') : firstLines(r.stdout, 30)}`);
  else ok(where, `solution passes ${parsed.tests.length} tests`);
  const warn = r.stdout.split('\n').filter((x) => /^warning: /.test(x) && !/generated \d+ warning/.test(x));
  if (warn.length) fail(where, `solution has warnings:\n${warn.slice(0, 6).map((w) => '       ' + w).join('\n')}`);
}

// ---------- run ----------
const lessons = course.lessons.filter((l) => l.written && chosen(l));
console.log(`Checking ${lessons.length} lesson(s)${quick ? ' (structure only)' : ''}`);
for (const l of lessons) {
  console.log(`\n${l.id} ${l.title}`);
  structure(l);
  if (quick) continue;
  for (const s of l.sections) {
    const blocks = [...walkBlocks(s.blocks), ...walkBlocks((s.hints ?? []).flat()), ...walkBlocks(s.after), ...[...(s.newHere ?? []), ...(s.why ?? [])].flatMap((x) => walkBlocks(x.blocks))];
    for (const [i, b] of blocks.entries()) await checkRunnable(`${l.id}/${s.id} example ${i + 1}`, b);
    for (const q of s.questions ?? []) if (q.code && q.runnable !== false) await checkRunnable(`${l.id}/${q.id}`, q);
    if (s.type !== 'task') continue;
    const w = s.ws ?? l.ws;
    if (w === 'basics') {
      const start = await testSnippet(s.starter, s.tests, s.file);
      if (!start.build.ok) fail(`${l.id}/${s.id}`, `starter + tests do not compile (the learner should see failing tests, not errors)\n${firstLines(start.build.stderr)}`);
      else if (!start.tests.some((x) => x.status === 'FAILED')) fail(`${l.id}/${s.id}`, 'starter already passes the tests');
      else ok(`${l.id}/${s.id}`, `starter fails ${start.tests.filter((x) => x.status === 'FAILED').length} of ${start.tests.length}`);
      const end = await testSnippet(s.solution, s.tests, s.file);
      if (!end.build.ok) fail(`${l.id}/${s.id}`, `solution does not compile\n${firstLines(end.build.stderr)}`);
      else if (!end.tests.length || end.tests.some((x) => x.status !== 'ok')) fail(`${l.id}/${s.id}`, `solution fails: ${end.tests.filter((x) => x.status !== 'ok').map((x) => `${x.name}\n${firstLines(x.message ?? '', 6)}`).join('\n')}`);
      else ok(`${l.id}/${s.id}`, `solution passes ${end.tests.length}`);
      const run = await runSnippet(s.solution, '');
      if (run.phase === 'compile') fail(`${l.id}/${s.id}`, `solution does not compile as a program\n${firstLines(run.stderr)}`);
      else if (/^warning/m.test(run.warnings ?? '')) fail(`${l.id}/${s.id}`, `solution has warnings\n${firstLines(run.warnings, 8)}`);
    } else if (w === 'minipg') {
      await checkChainTask(l, s);
    }
  }
}

// Every minipg task in chain order must be reachable (no gaps from unwritten lessons in the middle).
const firstGap = course.lessons.findIndex((l) => l.ws === 'minipg' && !l.written);
if (firstGap >= 0 && course.lessons.slice(firstGap).some((l) => l.ws === 'minipg' && l.written)) {
  fail('chain', `lesson ${course.lessons[firstGap].id} is not written, but later minipg lessons are`);
}

await rm(proj, { recursive: true, force: true });
await rm(target, { recursive: true, force: true });
console.log(failures ? `\n${failures} problem(s)` : '\nall good');
process.exit(failures ? 1 : 0);
