// Compiles and runs Rust: lesson snippets and practice files with rustc, minipg with cargo.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const OUTPUT_CAP = 200_000;
export const EDITION = '2024';

export function runProcess(cmd, args, { cwd, stdin = '', timeoutMs = 5000, env, mergeOutput = false } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let finished = false;
    const child = spawn(cmd, args, { cwd, env: { ...process.env, CARGO_TERM_COLOR: 'never', ...env } });
    const add = (which) => (chunk) => {
      const text = chunk.toString();
      if (which === 'out' || mergeOutput) {
        if (stdout.length < OUTPUT_CAP) stdout += text; else truncated = true;
      } else if (stderr.length < OUTPUT_CAP) stderr += text; else truncated = true;
    };
    child.stdout.on('data', add('out'));
    child.stderr.on('data', add('err'));
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    const finish = (code, extra = '') => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr: stderr + extra, timedOut, truncated });
    };
    child.on('error', (err) => finish(-1, String(err)));
    child.on('close', (code) => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

// One compile job at a time, so builds never fight over the same files.
let queue = Promise.resolve();
export function serial(job) {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

async function inTemp(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'minipg-academy-'));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

const rustc = (dir, extra) => runProcess('rustc', ['--edition', EDITION, '-C', 'debuginfo=0', ...extra], { cwd: dir, timeoutMs: 90_000 });

// Compile one file as a program and run it.
export function runSnippet(code, stdin = '') {
  return inTemp(async (dir) => {
    await writeFile(path.join(dir, 'main.rs'), code);
    const compile = await rustc(dir, ['-o', 'prog', 'main.rs']);
    if (compile.code !== 0) return { phase: 'compile', ok: false, stderr: compile.stderr, timedOut: compile.timedOut };
    const run = await runProcess(path.join(dir, 'prog'), [], { cwd: dir, stdin, timeoutMs: 5000 });
    return {
      phase: 'run', ok: run.code === 0 && !run.timedOut, exitCode: run.code,
      stdout: run.stdout, stderr: run.stderr, warnings: compile.stderr, timedOut: run.timedOut, truncated: run.truncated,
    };
  });
}

// Practice files: the learner's file plus the lesson's tests, compiled with rustc --test.
export function withTests(code, tests) {
  return `${code}\n\n// ---- tests added by minipg academy ----\n#[cfg(test)]\n#[allow(unused_imports)]\nmod academy_tests {\n    use super::*;\n\n${tests}\n}\n`;
}

export function testSnippet(code, tests, label = 'lesson') {
  return inTemp(async (dir) => {
    const name = /^[a-z0-9_]+\.rs$/.test(label) ? label : 'main.rs';
    await writeFile(path.join(dir, name), withTests(code, tests));
    const compile = await rustc(dir, ['--test', '-A', 'dead_code', '-A', 'unused', '-o', 'tests', name]);
    if (compile.code !== 0) return { build: { ok: false, stderr: compile.stderr }, tests: [] };
    const run = await runProcess(path.join(dir, 'tests'), ['--test-threads=1', '--color', 'never'], { cwd: dir, timeoutMs: 20_000, mergeOutput: true });
    const parsed = parseTestOutput(`     Running ${label}\n` + run.stdout);
    if (run.timedOut) parsed.note = 'The tests were stopped after 20 seconds. Is there a loop that never ends?';
    return { build: { ok: true, stderr: compile.stderr }, ...parsed };
  });
}

export async function cargoTest(projectDir) {
  const res = await runProcess('cargo', ['test', '--no-fail-fast', '--color', 'never'], { cwd: projectDir, timeoutMs: 300_000, mergeOutput: true });
  const out = res.stdout;
  if (/error: could not compile|error\[E\d+\]|^error:/m.test(out) && !/^test result:/m.test(out)) {
    return { build: { ok: false, stderr: out.split('\n').filter((l) => !/^\s+(Compiling|Finished|Running|Blocking)/.test(l)).join('\n') }, tests: [] };
  }
  const parsed = parseTestOutput(out);
  if (res.timedOut) parsed.note = 'The tests were stopped after 5 minutes.';
  return { build: { ok: true, stderr: '' }, ...parsed };
}

// Turns libtest output into [{ file, name, status, message }].
export function parseTestOutput(out) {
  const lines = out.split('\n');
  const tests = [];
  const failures = {};
  let file = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^\s+Running (?:unittests )?(\S+)/))) { file = m[1]; continue; }
    if ((m = line.match(/^\s*Doc-tests (\S+)/))) { file = 'doc-tests'; continue; }
    if ((m = line.match(/^test (\S+) \.\.\. (ok|FAILED|ignored)/))) { tests.push({ file, name: m[1], status: m[2] }); continue; }
    if ((m = line.match(/^---- (\S+) stdout ----$/))) {
      const buf = [];
      while (i + 1 < lines.length && !/^---- \S+ stdout ----$/.test(lines[i + 1]) && !/^failures:\s*$/.test(lines[i + 1])) buf.push(lines[++i]);
      failures[`${file}::${m[1]}`] = cleanPanic(buf.join('\n'));
    }
  }
  for (const t of tests) if (t.status === 'FAILED') t.message = failures[`${t.file}::${t.name}`] ?? '';
  return { tests };
}

function cleanPanic(text) {
  return text
    .split('\n')
    .filter((l) => !/^note: run with `RUST_BACKTRACE=1`/.test(l))
    .map((l) => l.replace(/^thread '.*?'(?: \(\d+\))? panicked at (.*):$/, 'Failed at $1:'))
    .join('\n')
    .trim();
}

export async function cargoBuild(projectDir) {
  const build = await runProcess('cargo', ['build', '--quiet', '--color', 'never'], { cwd: projectDir, timeoutMs: 300_000 });
  return { ok: build.code === 0, stderr: build.stderr, timedOut: build.timedOut };
}

export function runBinary(projectDir, stdin, args = [], timeoutMs = 5000) {
  return runProcess(path.join(projectDir, 'target', 'debug', 'minipg'), args, { cwd: projectDir, stdin, timeoutMs });
}
