// minipg academy v2: the course on the left, your code on the right.
import { h, esc, md, mdEl, api, toast, renderOutput, today, addDays, shuffle, programFor } from './ui.js';
import { loadMonaco, snippetEditor, disposeSnippets, highlight } from './editor.js';
import * as ws from './workspace.js';
import { confirmDialog } from './dialog.js';
import { parts as PARTS, loadCourse } from '/course/index.js';

const $view = document.getElementById('view');
const $lesson = document.getElementById('lesson');
const LADDER = [1, 3, 7, 21, 60, 150];
const S = { course: null, lessons: [], p: null };

// ---------- progress ----------
const fresh = () => ({ version: 2, lessons: {}, cards: {}, days: [], activeTask: null });
function lp(id) {
  const x = (S.p.lessons[id] ??= {});
  x.quiz ??= {}; x.tasks ??= {}; x.recall ??= {};
  return x;
}
let saveTimer;
function save() {
  if (!S.p.days.includes(today())) S.p.days.push(today());
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('PUT', '/api/state', S.p).catch((e) => toast(`Could not save progress: ${e.message}`)), 250);
  renderRail();
}

// Refactor tasks carry a badge, so a "Refactor: " prefix in the title would say it twice.
const plainTitle = (t) => t.replace(/^Refactor: /i, '').replace(/^./, (c) => c.toUpperCase());
const sectionsOf = (l, type) => (l.sections ?? []).filter((s) => s.type === type);
const tasksOf = (l) => sectionsOf(l, 'task');
const recallsOf = (l) => sectionsOf(l, 'recall').flatMap((s) => s.questions);
const quizzesOf = (l) => sectionsOf(l, 'quiz').flatMap((s) => s.questions);
const wsOf = (l, t) => t.ws ?? l.ws;

function lessonState(l) {
  if (!l.written) return 'planned';
  const p = lp(l.id);
  const tasks = tasksOf(l);
  const tasksDone = tasks.every((t) => p.tasks[t.id]?.passed);
  const recallDone = recallsOf(l).every((r) => p.recall[r.id]);
  const quizDone = quizzesOf(l).every((q) => q.id in p.quiz);
  if (tasksDone && recallDone && quizDone) return 'done';
  const touched = Object.keys(p.quiz).length || Object.keys(p.tasks).length || Object.keys(p.recall).length || p.opened;
  return touched ? 'started' : 'new';
}
const lessonNum = (l) => {
  const pi = PARTS.findIndex((p) => p.id === l.part);
  const li = PARTS[pi].lessons.findIndex((x) => x.id === l.id);
  return `${pi}.${li + 1}`;
};
function nextUp() {
  for (const l of S.lessons) {
    if (!l.written) return { lesson: l, planned: true };
    if (lessonState(l) !== 'done') return { lesson: l };
  }
  return null;
}

// ---------- review cards ----------
const dueCards = () => Object.values(S.p.cards).filter((c) => c.due <= today());
function schedule(card, grade) {
  let step = card.step ?? -1;
  if (grade === 'again') { step = 0; card.lapses = (card.lapses ?? 0) + 1; }
  else if (grade === 'hard') step = Math.max(step, 0);
  else if (grade === 'good') step = Math.min(step + 1, LADDER.length - 1);
  else step = Math.min(step + 2, LADDER.length - 1);
  card.step = step;
  card.due = addDays(today(), LADDER[step]);
  card.reps = (card.reps ?? 0) + 1;
  card.history = [...(card.history ?? []), { day: today(), grade }];
}
const dayWord = (n) => (n === 1 ? '1 day' : `${n} days`);
const previewDays = (card, grade) => { const c = { ...card }; schedule(c, grade); return LADDER[c.step]; };
function addCard(lesson, kind, ref, grade) {
  const id = `${lesson}:${ref}`;
  if (S.p.cards[id]) return;
  const card = { id, lesson, kind, ref, step: -1, reps: 0, lapses: 0, history: [] };
  schedule(card, grade);
  S.p.cards[id] = card;
}

// ---------- rail ----------
function renderRail() {
  const rail = document.getElementById('rail');
  const route = location.hash;
  const due = dueCards().length;
  const items = [];
  for (const part of PARTS) {
    items.push(h('div', { class: 'rail-head' }, `${PARTS.indexOf(part)}. ${part.title}`));
    for (const meta of part.lessons) {
      const l = S.lessons.find((x) => x.id === meta.id);
      const st = lessonState(l);
      items.push(h(st === 'planned' ? 'span' : 'a', {
        class: `rail-lesson ${st} ${route.startsWith(`#/lesson/${l.id}`) ? 'active' : ''}`,
        href: st === 'planned' ? null : `#/lesson/${l.id}`,
        title: st === 'planned' ? 'Not written yet' : null,
      }, h('span', { class: 'rail-num' }, st === 'done' ? '✓' : lessonNum(l)), h('span', { class: 'rail-title' }, l.title)));
    }
  }
  rail.replaceChildren(
    h('a', { class: 'brand', href: '#/' }, h('span', { class: 'brand-mark' }, 'mpg'), 'minipg academy'),
    h('nav', { class: 'rail-nav' },
      h('a', { href: '#/', class: route === '' || route === '#/' ? 'active' : '' }, 'Course map'),
      h('a', { href: '#/review', class: route.startsWith('#/review') ? 'active' : '' }, 'Review', due ? h('span', { class: 'rail-count' }, due) : null),
      h('a', { href: '#/method', class: route.startsWith('#/method') ? 'active' : '' }, 'How this works')),
    ...items);
}

// ---------- blocks: the pieces a lesson is written in ----------
const svgEl = (svg, caption) => h('figure', { class: 'figure' }, h('div', { html: svg }), caption ? mdEl('figcaption', caption) : null);

function codeBlock(code, cls = 'code') {
  const pre = h('pre', { class: cls });
  highlight(pre, code);
  return pre;
}

function runnable(block) {
  const box = h('div', { class: 'runnable' });
  const out = h('div', { class: 'output' });
  const host = h('div');
  const stdin = block.stdin != null ? h('textarea', { class: 'stdin', rows: 2, spellcheck: 'false' }) : null;
  if (stdin) stdin.value = block.stdin;
  let ed;
  const run = async () => {
    btn.disabled = true; out.className = 'output loading';
    out.replaceChildren(h('div', { class: 'out-head' }, 'Compiling…'));
    try { renderOutput(out, await api('POST', '/api/run', { code: programFor({ code: ed.getValue(), wrap: block.wrap }), stdin: stdin?.value ?? '' })); }
    catch (e) { renderOutput(out, { error: e.message }); }
    btn.disabled = false;
  };
  const btn = h('button', { class: 'btn small primary', onclick: run }, 'Run');
  const resetBtn = h('button', { class: 'btn small ghost', onclick: () => { ed.setValue(block.code); out.replaceChildren(); } }, 'Reset');
  box.append(...[host, stdin ? h('label', { class: 'stdin-label' }, 'Input') : null, stdin,
    h('div', { class: 'row' }, btn, resetBtn, h('span', { class: 'muted small' }, block.wrap ? 'Inside fn main. ⌘Enter runs.' : '⌘Enter runs. Change it and run again.')), out].filter(Boolean));
  snippetEditor(host, { value: block.code, onRun: run }).then((e) => { ed = e; });
  return box;
}

function renderBlocks(blocks = []) {
  return blocks.map((b) => {
    if (typeof b === 'string') return mdEl('p', b, 'prose');
    if (b.h) return mdEl('h3', b.h, 'block-h');
    if (b.svg) return svgEl(b.svg, b.caption);
    if (b.code != null) return b.run ? runnable(b) : h('div', {}, b.file ? h('div', { class: 'code-file' }, b.file) : null, codeBlock(b.code));
    if (b.terminal != null) return h('pre', { class: 'terminal' }, b.terminal);
    if (b.note) return h('aside', { class: 'callout note' }, b.title ? h('b', {}, b.title) : null, mdEl('p', b.note));
    if (b.pg) return h('aside', { class: 'callout pg' }, h('b', {}, b.title ?? 'In Postgres'), mdEl('p', b.pg));
    if (b.mem) return h('aside', { class: 'callout mem' }, h('b', {}, b.title ?? 'In memory and on disk'), mdEl('p', b.mem));
    if (b.philosophy) return h('aside', { class: 'callout phil' }, h('b', {}, b.title ?? 'How we write code'), mdEl('p', b.philosophy));
    if (b.deep) return h('details', { class: 'deep' }, h('summary', {}, b.title ?? 'Go deeper'), ...renderBlocks(Array.isArray(b.deep) ? b.deep : [b.deep]));
    if (b.list) return h('ul', { class: 'prose-list' }, b.list.map((x) => h('li', { html: md(x) })));
    if (b.steps) return h('ol', { class: 'prose-list' }, b.steps.map((x) => h('li', { html: md(x) })));
    if (b.terms) return h('dl', { class: 'terms' }, b.terms.flatMap(([t, d]) => [h('dt', { html: md(t) }), h('dd', { html: md(d) })]));
    if (b.table) return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, b.table.head.map((c) => h('th', { html: md(c) })))),
      h('tbody', {}, b.table.rows.map((r) => h('tr', {}, r.map((c) => h('td', { html: md(String(c)) })))))));
    return h('pre', { class: 'code' }, JSON.stringify(b));
  });
}

// Explanations inside a task: [{ name, what, why?, blocks? }]. `name` is usually code.
function explainList(title, items, cls) {
  if (!items?.length) return null;
  return h('details', { class: `explain ${cls}`, open: true },
    h('summary', { class: 'lbl-s' }, title, h('span', { class: 'explain-n' }, ` ${items.length}`)),
    h('dl', { class: 'explain-list' }, items.flatMap((x) => [
      h('dt', { html: md(x.name) }),
      h('dd', {}, mdEl('p', x.what), x.why ? h('p', { class: 'why', html: `<b>Why:</b> ${md(x.why)}` }) : null, ...renderBlocks(x.blocks ?? [])),
    ])));
}

// ---------- section: read ----------
function readSection(l, s) {
  return [h('h2', { id: s.id }, s.title), ...renderBlocks(s.blocks)];
}

// ---------- section: quiz (predict first) ----------
function quizSection(l, s) {
  const p = lp(l.id);
  const out = [h('h2', { id: s.id }, s.title ?? 'Check yourself'),
    s.intro ? mdEl('p', s.intro, 'intro') : h('p', { class: 'intro' }, 'Pick an answer before you look anything up. If you guess wrong, the right answer is easier to remember.')];
  for (const q of s.questions) {
    const panel = h('div', { class: 'panel q' });
    const explain = h('div', { class: 'explain' });
    const res = h('div', { class: 'output' });
    const choices = h('div', { class: 'choices' });
    const reveal = (picked) => {
      choices.querySelectorAll('button').forEach((b, bi) => {
        b.disabled = true;
        if (bi === q.answer) b.classList.add('right'); else if (bi === picked) b.classList.add('wrong');
      });
      const ok = picked === q.answer;
      explain.replaceChildren(h('div', { class: `verdict ${ok ? 'good' : 'bad'}` }, ok ? 'Right.' : 'Not this one. The right answer is in green.'), mdEl('p', q.explain),
        q.code && q.runnable !== false ? h('button', { class: 'btn ghost small', onclick: async (e) => {
          e.target.disabled = true; renderOutput(res, await api('POST', '/api/run', { code: programFor(q), stdin: q.stdin ?? '' }).catch((err) => ({ error: err.message }))); e.target.disabled = false;
        } }, 'Run it and see') : null);
    };
    q.choices.forEach((c, ci) => choices.append(h('button', {
      class: 'choice', html: md(c),
      onclick: () => {
        p.quiz[q.id] = ci;
        addCard(l.id, 'quiz', q.id, ci === q.answer ? 'good' : 'again');
        save(); reveal(ci);
      },
    })));
    panel.append(mdEl('h3', q.q), q.code ? codeBlock(q.code) : null, choices, explain, res);
    if (q.id in p.quiz) reveal(p.quiz[q.id]);
    out.push(panel);
  }
  return out;
}

// ---------- section: task (build or refactor) ----------
function taskLabel(l, t) { return `${lessonNum(l)} ${t.title}`; }
function testsSourceFor(t) { return `// These tests are added under your code when you press Run tests.\n#[cfg(test)]\nmod academy_tests {\n    use super::*;\n\n${t.tests}\n}\n`; }

async function startTask(l, t, { open = true } = {}) {
  const w = wsOf(l, t);
  await api('POST', '/api/task/prepare', { lesson: l.id, task: t.id });
  S.p.activeTask = { lesson: l.id, task: t.id };
  save();
  ws.setTask({
    lesson: l.id, task: t.id, ws: w, label: taskLabel(l, t),
    testsSource: w === 'basics' ? testsSourceFor(t) : null,
    onResult: (res) => onTestResult(l, t, res),
  });
  if (t.tryInput) ws.setRunInput(t.tryInput);
  await ws.reloadAll();
  if (open) {
    if (w === 'basics') await ws.openFile('basics', t.file, { focus: true });
    else await ws.openFile('minipg', t.focus ?? 'src/main.rs', { focus: true });
  }
  document.body.classList.add('ws-open');
  document.querySelectorAll('.task').forEach((el) => el.classList.toggle('active', el.dataset.task === `${l.id}/${t.id}`));
}

function managedFor() {
  const set = new Set(['tests/common/mod.rs']);
  for (const l of S.lessons) for (const t of tasksOf(l)) if (wsOf(l, t) === 'minipg') for (const f of Object.keys(t.tests ?? {})) set.add(f);
  return [...set];
}

// Folders minipg gains later in the course, for the new-file dialog: { path, note }.
function plannedFolders() {
  const seen = new Map();
  for (const l of S.lessons) for (const t of tasksOf(l)) {
    if (wsOf(l, t) !== 'minipg') continue;
    for (const f of Object.keys(t.solution ?? {})) {
      const parts = f.split('/').slice(0, -1);
      parts.forEach((_, i) => {
        const dir = parts.slice(0, i + 1).join('/') + '/';
        if (!seen.has(dir)) seen.set(dir, `used from lesson ${lessonNum(l)}`);
      });
    }
  }
  return [...seen].map(([path, note]) => ({ path, note }));
}

function onTestResult(l, t, r) {
  const status = document.querySelector(`.task[data-task="${l.id}/${t.id}"] .task-status`);
  if (r.error || !r.build?.ok) { status && (status.replaceChildren(h('span', { class: 'bad' }, r.error ? 'The tests could not run.' : 'It does not compile yet. See the Tests panel.'))); return; }
  const tests = (r.tests ?? []).filter((x) => x.file !== 'doc-tests');
  const failed = tests.filter((x) => x.status === 'FAILED').length;
  const ok = tests.length > 0 && failed === 0;
  if (status) status.replaceChildren(h('span', { class: ok ? 'good' : 'bad' }, ok ? (tests.length === 1 ? 'The test passes.' : `All ${tests.length} tests pass.`) : `${tests.length - failed} of ${tests.length} tests pass.`));
  if (ok) {
    const p = lp(l.id);
    const first = !p.tasks[t.id]?.passed;
    p.tasks[t.id] = { ...(p.tasks[t.id] ?? {}), passed: true, day: today() };
    save();
    if (first) {
      toast(`${t.kind === 'refactor' ? 'Refactor done' : 'Step done'}: ${t.title}`);
      const el = document.querySelector(`.task[data-task="${l.id}/${t.id}"]`);
      el?.classList.add('passed');
      el?.querySelector('.task-after')?.removeAttribute('hidden');
    }
  }
}

function taskSection(l, t) {
  const p = lp(l.id);
  const st = p.tasks[t.id] ?? {};
  const w = wsOf(l, t);
  const kind = t.kind ?? 'build';
  const shown = st.hints ?? 0;
  const hints = t.hints ?? [];
  const hintBox = h('div', { class: 'hints' });
  const hintBtn = h('button', { class: 'btn small' });
  const renderHints = () => {
    const n = lp(l.id).tasks[t.id]?.hints ?? 0;
    hintBox.replaceChildren(...hints.slice(0, n).map((hint, i) => h('div', { class: 'hint' },
      h('div', { class: 'hint-n' }, `Hint ${i + 1}`),
      ...(typeof hint === 'string' ? [mdEl('p', hint)] : renderBlocks(Array.isArray(hint) ? hint : [hint])))));
    hintBtn.textContent = n >= hints.length ? 'No more hints' : `Show hint ${n + 1} of ${hints.length}`;
    hintBtn.disabled = n >= hints.length;
  };
  hintBtn.onclick = () => {
    const cur = (p.tasks[t.id] ??= {});
    cur.hints = (cur.hints ?? 0) + 1;
    save(); renderHints();
  };
  renderHints();

  const solutionFiles = w === 'basics' ? { [t.file]: t.solution } : (t.solution ?? {});
  const compare = h('button', { class: 'btn small ghost', onclick: async () => {
    if (!lp(l.id).tasks[t.id]?.passed && !(await confirmDialog({
      title: 'Look at the solution?',
      message: 'You remember more of what you work out yourself. If you have not opened every hint yet, try the next one first.',
      confirm: 'Show the solution', cancel: 'Try a hint first',
    }))) return;
    await startTask(l, t, { open: false });
    ws.showDiff(solutionFiles, t.title);
    document.querySelector(`.task[data-task="${l.id}/${t.id}"] .task-after`)?.removeAttribute('hidden');
  } }, 'Compare with the solution');
  const reset = h('details', { class: 'reset' }, h('summary', {}, 'Start over'),
    h('p', { class: 'small muted' }, w === 'minipg'
      ? 'Puts minipg/src back the way it should be at the start of this step (or the end). Your current files are copied to minipg/.academy-backups first.'
      : `Puts ${t.file} back to the starter code (or the solution). Your current file is copied to rust-basics/.academy-backups first.`),
    h('div', { class: 'row' },
      h('button', { class: 'btn small', onclick: () => doReset(l, t, 'start') }, 'Reset to the start of this step'),
      h('button', { class: 'btn small ghost', onclick: () => doReset(l, t, 'solution') }, 'Load the solution')));

  const el = h('section', { class: `task ${kind} ${st.passed ? 'passed' : ''}`, 'data-task': `${l.id}/${t.id}`, id: t.id },
    h('div', { class: 'task-kicker' }, h('span', { class: `badge ${kind}` }, kind === 'refactor' ? "Let's refactor" : 'Build'), h('span', { class: 'task-done' }, 'passed')),
    h('h2', {}, plainTitle(t.title)),
    ...renderBlocks(t.blocks),
    explainList('New in this code', t.newHere, 'new-here'),
    h('div', { class: 'task-where' }, w === 'basics'
      ? h('span', {}, 'You write this in ', h('code', {}, `rust-basics/${t.file}`), '.')
      : h('span', {}, 'You write this in ', h('code', {}, 'minipg/'), t.focus ? [', mostly ', h('code', {}, t.focus)] : null, '.')),
    h('div', { class: 'row task-actions' },
      h('button', { class: 'btn primary', onclick: () => startTask(l, t) }, 'Open in the editor'),
      h('button', { class: 'btn', onclick: async () => { await startTask(l, t, { open: false }); ws.runTests(); } }, 'Run the tests')),
    h('div', { class: 'task-status small' }),
    hints.length ? h('div', { class: 'hint-ladder' }, h('div', { class: 'row' }, hintBtn, h('span', { class: 'muted small' }, 'The first hint is a small nudge. Each one after it shows more.')), hintBox) : null,
    h('div', { class: 'row' }, compare), reset,
    t.after || t.why ? h('div', { class: 'task-after', hidden: st.passed ? null : true },
      explainList('Why the solution looks like this', t.why, 'why-list'),
      t.after ? [h('div', { class: 'lbl-s' }, 'Now that it passes'), ...renderBlocks(t.after)] : null) : null,
  );
  return el;
}

async function doReset(l, t, to) {
  const w = wsOf(l, t);
  const ok = await confirmDialog({
    title: to === 'start' ? 'Start this step over?' : 'Load the solution?',
    message: `${to === 'start' ? 'Your code goes back to how it was at the start of this step.' : 'Your code is replaced with the solution for this step.'} A copy of your current files is saved in ${w === 'minipg' ? 'minipg' : 'rust-basics'}/.academy-backups first.`,
    confirm: to === 'start' ? 'Start over' : 'Load the solution', danger: true,
  });
  if (!ok) return;
  try {
    const r = await api('POST', '/api/task/reset', { lesson: l.id, task: t.id, to });
    await startTask(l, t);
    await ws.reloadAll();
    toast(`Done. Backup in ${r.backup}`);
  } catch (e) { toast(e.message); }
}

// ---------- section: recall ----------
function recallCard(item, { onGrade, gradeSet }) {
  const card = h('div', { class: 'panel q recall' });
  const answerBox = item.draw ? null : h('textarea', { class: 'answer', rows: 3, placeholder: 'Type your answer from memory' });
  let conf = null;
  const revealBtn = h('button', { class: 'btn primary small', disabled: true }, 'Show the answer');
  const confRow = h('div', { class: 'conf' }, h('span', { class: 'lbl-s' }, 'How sure are you?'),
    ['Guessing', 'Unsure', 'Fairly sure', 'Certain'].map((label, i) => h('button', {
      class: 'chip-btn',
      onclick: (e) => { conf = i + 1; confRow.querySelectorAll('button').forEach((b) => b.classList.remove('picked')); e.target.classList.add('picked'); revealBtn.disabled = false; },
    }, label)));
  const after = h('div');
  revealBtn.onclick = () => {
    revealBtn.remove(); confRow.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    if (answerBox) answerBox.readOnly = true;
    after.append(h('div', { class: 'model' }, h('div', { class: 'lbl-s' }, 'Answer'), mdEl('p', item.a), item.svg ? svgEl(item.svg) : null, item.code ? codeBlock(item.code) : null));
    const grades = h('div', { class: 'grades' }, h('span', { class: 'lbl-s' }, 'How did you do?'),
      gradeSet.map(([key, label, sub]) => h('button', { class: `grade grade-${key}`, onclick: () => { grades.querySelectorAll('button').forEach((b) => { b.disabled = true; }); onGrade(key, conf); } }, h('b', {}, label), sub ? h('span', {}, sub) : null)));
    after.append(grades);
  };
  card.append(mdEl('h3', item.q), item.draw ? h('div', { class: 'draw-note' }, 'Draw it on paper first. Then say how sure you are and check.') : answerBox,
    confRow, h('div', { class: 'row' }, revealBtn), after);
  return card;
}

function recallSection(l, s) {
  const p = lp(l.id);
  const out = [h('h2', { id: s.id }, s.title ?? 'From memory'),
    h('p', { class: 'intro' }, "Don't scroll up. Answer from memory, then check. Each question joins your review deck and comes back in a few days.")];
  for (const r of s.questions) {
    const prev = p.recall[r.id];
    if (prev) { out.push(h('div', { class: 'panel q done-q' }, mdEl('h3', r.q), h('p', { class: 'muted small' }, `You said: ${prev.grade}. It is in your review deck.`))); continue; }
    out.push(recallCard(r, {
      gradeSet: [['missed', 'Missed'], ['partly', 'Partly'], ['got', 'Got it']],
      onGrade: (grade, conf) => {
        p.recall[r.id] = { grade, conf };
        addCard(l.id, 'recall', r.id, { missed: 'again', partly: 'hard', got: 'good' }[grade]);
        save();
        if (lessonState(l) === 'done') toast(`Lesson ${lessonNum(l)} complete`);
      },
    }));
  }
  return out;
}

// ---------- lesson page ----------
function sectionStatus(l, s) {
  const p = lp(l.id);
  if (s.type === 'task') return p.tasks[s.id]?.passed ? 'done' : '';
  if (s.type === 'quiz') return s.questions.every((q) => q.id in p.quiz) ? 'done' : '';
  if (s.type === 'recall') return s.questions.every((q) => p.recall[q.id]) ? 'done' : '';
  return '';
}

async function renderLesson(id, anchor) {
  const l = S.lessons.find((x) => x.id === id);
  if (!l || !l.written) { location.hash = '#/'; return; }
  const p = lp(l.id);
  if (!p.opened) { p.opened = today(); save(); }
  const part = PARTS.find((x) => x.id === l.part);
  const idx = S.lessons.indexOf(l);
  const prev = S.lessons.slice(0, idx).reverse().find((x) => x.written);
  const next = S.lessons.slice(idx + 1).find((x) => x.written);
  const toc = h('nav', { class: 'toc', 'aria-label': 'In this lesson' }, (l.sections ?? []).map((s) => h('a', {
    href: `#/lesson/${l.id}#${s.id}`, class: `toc-${s.type} ${sectionStatus(l, s)}`,
  }, s.type === 'task' ? (s.kind === 'refactor' ? 'Refactor: ' : 'Build: ') + plainTitle(s.title) : s.title ?? (s.type === 'quiz' ? 'Check yourself' : 'From memory'))));
  const body = [];
  for (const s of l.sections ?? []) {
    const wrap = h('section', { class: `sec sec-${s.type}`, 'data-id': s.id });
    if (s.type === 'read') wrap.append(...readSection(l, s));
    else if (s.type === 'quiz') wrap.append(...quizSection(l, s));
    else if (s.type === 'task') wrap.append(taskSection(l, s));
    else if (s.type === 'recall') wrap.append(...recallSection(l, s));
    body.push(wrap);
  }
  $view.replaceChildren(
    h('div', { class: 'lesson-kicker' }, `Part ${PARTS.indexOf(part)}, ${part.title}`),
    h('h1', {}, h('span', { class: 'lesson-n' }, lessonNum(l)), ' ', l.title),
    l.goal ? mdEl('p', l.goal, 'lead') : null,
    toc,
    ...body,
    h('div', { class: 'step-nav' },
      prev ? h('a', { class: 'btn', href: `#/lesson/${prev.id}` }, h('span', {}, 'Previous'), prev.title) : h('span'),
      next ? h('a', { class: 'btn primary', href: `#/lesson/${next.id}` }, h('span', {}, 'Next lesson'), next.title) : h('a', { class: 'btn', href: '#/' }, 'Back to the course map')),
  );
  if (anchor) document.getElementById(anchor)?.scrollIntoView();
  else $lesson.scrollTo(0, 0);
  const active = S.p.activeTask;
  if (active?.lesson === l.id) document.querySelector(`.task[data-task="${l.id}/${active.task}"]`)?.classList.add('active');
}

// ---------- home ----------
function diagNext(next) {
  const line = (s) => s + '\n';
  if (!next) return line('<span class="k-ok">finished</span>: every lesson is done. Keep your reviews going.');
  const l = next.lesson;
  if (next.planned) {
    return line(`<span class="k-warn">waiting</span>: <span class="t">${esc(l.title)}</span> is not written yet`)
      + line(`  <span class="g">=</span> <span class="n">note</span>: ask Claude to write lesson ${lessonNum(l)} (${l.file})`);
  }
  const tasks = tasksOf(l);
  const p = lp(l.id);
  const where = tasks.length ? (wsOf(l, tasks[0]) === 'minipg' ? 'minipg/' : 'rust-basics/') : 'reading';
  let s = line(`<span class="k-next">next[${lessonNum(l)}]</span>: <span class="t">${esc(l.title)}</span>`);
  s += line(`  <span class="g">--&gt;</span> ${where}`);
  s += line('   <span class="g">|</span>');
  const secs = (l.sections ?? []).filter((x) => x.type !== 'read');
  let pointed = false;
  secs.forEach((x, i) => {
    const done = sectionStatus(l, x) === 'done';
    const label = x.type === 'task' ? `${x.kind === 'refactor' ? 'refactor' : 'build'}: ${plainTitle(x.title)}` : (x.title ?? (x.type === 'quiz' ? 'check yourself' : 'from memory'));
    s += line(` <span class="g">${String(i + 1).padStart(2)} |</span> <span class="${done ? 'done' : !pointed ? 't' : ''}">${esc(label)}</span>${done ? ' <span class="h">ok</span>' : ''}`);
    if (!done && !pointed) { s += line(`    <span class="g">|</span> <span class="c">${'^'.repeat(Math.min(label.length, 40))} you are here</span>`); pointed = true; }
  });
  s += line('    <span class="g">|</span>');
  s += line(`    <span class="g">=</span> <span class="h">help</span>: ${esc(l.summary)}`);
  void p;
  return s;
}

const ANATOMY = [
  { label: 'psql connects over the network', note: 'wire protocol', part: 'p14' },
  { label: 'The prompt', note: 'reads your commands', part: 'p3' },
  { label: 'Parser', note: 'text to statement', part: ['p4', 'p11'] },
  { label: 'Executor', note: 'runs the plan', part: 'p12', half: 'left' },
  { label: 'Transactions and WAL', note: 'crash safety', part: 'p13', half: 'right' },
  { label: 'Tables and rows', note: 'your data', part: ['p5', 'p6'] },
  { label: 'B-tree index', note: 'fast lookups', part: 'p10' },
  { label: 'Buffer pool', note: 'hot pages in memory', part: 'p9' },
  { label: 'Pages', note: '8 KB blocks', part: 'p8' },
  { label: 'File on disk', note: 'survives restarts', part: 'p7' },
];
function anatomySvg() {
  const status = (a) => {
    const ids = [a.part].flat();
    const ls = S.lessons.filter((l) => ids.includes(l.part));
    if (ls.length && ls.every((l) => lessonState(l) === 'done')) return 'done';
    if (ls.some((l) => ['started', 'done'].includes(lessonState(l)))) return 'now';
    return 'todo';
  };
  const W = 640, rowH = 40, gap = 6, x0 = 70, w = W - x0 - 4;
  let y = 4, out = '';
  const rows = [];
  for (const a of ANATOMY) {
    if (a.half === 'right') continue;
    rows.push(a.half === 'left' ? [a, ANATOMY.find((q) => q.half === 'right')] : [a]);
  }
  for (const row of rows) {
    row.forEach((a, i) => {
      const pw = row.length === 2 ? (w - gap) / 2 : w;
      const px = x0 + i * (pw + gap);
      const st = status(a);
      const partIdx = PARTS.findIndex((p) => p.id === [a.part].flat()[0]);
      out += `<g class="part part-${st}"><rect x="${px}" y="${y}" width="${pw}" height="${rowH}" rx="3"/>
        <text x="${px + 14}" y="${y + 25}" class="t">${esc(a.label)}</text>
        <text x="${px + pw - 12}" y="${y + 25}" class="lbl" text-anchor="end">${st === 'done' ? 'built' : `part ${partIdx}`}</text></g>`;
    });
    y += rowH + gap;
  }
  out = `<text x="4" y="20" class="lbl">a query</text><text x="4" y="36" class="lbl">travels</text><text x="4" y="52" class="lbl">down</text><path class="arrow" d="M28 64 V${y - 16}"/>` + out;
  return `<svg viewBox="0 0 ${W} ${y}" role="img" aria-label="The parts of a database, from the network at the top to the file on disk at the bottom">${out}</svg>`;
}

function renderHome() {
  const next = nextUp();
  const due = dueCards().length;
  const total = Object.keys(S.p.cards).length;
  const reviewLine = !total ? '<span class="dim">note: nothing to review yet. Quizzes and recall questions join your deck as you go.</span>\n'
    : !due ? `<span class="k-ok">reviews</span>: nothing due today (${total} cards in your deck)\n`
      : `<span class="k-warn">warning</span>: ${due} card${due > 1 ? 's are' : ' is'} due for review\n  <span class="g">=</span> <span class="n">note</span>: remembering a card right before you would forget it is what makes it stay\n`;
  const diag = h('section', { class: 'diag', 'aria-label': 'Where you are' },
    h('pre', { html: diagNext(next) + '\n' + reviewLine }),
    h('div', { class: 'diag-actions' },
      next && !next.planned ? h('a', { class: 'btn primary', href: `#/lesson/${next.lesson.id}` }, lessonState(next.lesson) === 'new' ? 'Start the lesson' : 'Continue the lesson') : null,
      due ? h('a', { class: 'btn', href: '#/review' }, `Review ${due} card${due > 1 ? 's' : ''}`) : null));

  const map = h('div', { class: 'course-map' }, PARTS.map((part, pi) => h('section', { class: 'map-part' },
    h('h3', {}, h('span', { class: 'map-pn' }, pi), part.title),
    h('ol', { class: 'map-lessons' }, part.lessons.map((meta) => {
      const l = S.lessons.find((x) => x.id === meta.id);
      const st = lessonState(l);
      const title = st === 'planned' ? h('span', {}, l.title) : h('a', { href: `#/lesson/${l.id}` }, l.title);
      const steps = l.written ? tasksOf(l).map((t) => ({ title: t.title, kind: t.kind, done: lp(l.id).tasks[t.id]?.passed })) : (l.steps ?? []).map((t) => ({ title: t, kind: /^Refactor/.test(t) ? 'refactor' : 'build' }));
      return h('li', { class: `map-lesson ${st}` },
        h('div', { class: 'map-row' }, h('span', { class: 'map-n' }, st === 'done' ? '✓' : lessonNum(l)), title, st === 'planned' ? h('span', { class: 'chip quiet' }, 'coming') : null),
        mdEl('p', l.summary, 'map-sum'),
        steps.length ? h('ul', { class: 'map-steps' }, steps.map((x) => h('li', { class: `${x.kind === 'refactor' ? 'ref' : ''} ${x.done ? 'done' : ''}` }, x.title.replace(/^Refactor: /, '')))) : null);
    })))));

  $view.replaceChildren(
    h('h1', { class: 'sr-only' }, 'minipg academy'),
    diag,
    h('h2', {}, 'What you are building'),
    h('p', { class: 'prose muted' }, 'Every database has these parts. Each part of the course builds one, from the prompt down to the file on disk. The part you are working on turns rust orange, and the parts you have built turn green.'),
    h('div', { class: 'figure anatomy', html: anatomySvg() }),
    h('h2', {}, 'The whole course'),
    h('p', { class: 'prose muted' }, 'In parts 0 to 2 you learn Rust, how the machine works and what a database does, using small practice files. From part 3 you build one codebase, minipg, a step at a time. Refactor steps have a dashed line.'),
    map);
}

// ---------- method ----------
function renderMethod() {
  const rows = [
    ['Understand first', 'Every lesson explains the idea first, with a diagram, a few sentences and code you can run and change. It starts with what happens in memory and on disk, then shows the Rust, then the database part.'],
    ['Predict', 'You answer a few quick questions before you read the details. A wrong guess helps you remember the right answer.'],
    ['Build in small steps', 'Each step has tests. You write the code in the editor on the right and run the tests until they pass. The tests from earlier steps keep running, so nothing breaks quietly.'],
    ['Hints when you are stuck', 'Hints open one at a time, from a nudge to nearly the answer. The full solution is there as a side-by-side comparison, after you try.'],
    ['Refactor', 'Every few steps the code gets hard to change. A refactor step moves it into a better shape, and the tests you already have show that minipg still behaves the same.'],
    ['Recall and review', 'At the end of a lesson you answer from memory. Questions come back after 1, 3, 7, 21 and 60 days, mixed across lessons.'],
  ];
  $view.replaceChildren(
    h('h1', {}, 'How this works'),
    h('p', { class: 'prose' }, 'The course follows what learning research has found works: answering from memory, spacing reviews out, mixing topics, writing the code yourself, and pairing words with pictures. It takes more effort than reading, and that effort is what helps you remember.'),
    h('ol', { class: 'method-list' }, rows.map(([t, d]) => h('li', {}, h('div', {}, h('h3', {}, t), h('p', {}, d))))),
    h('h2', {}, 'Where your code lives'),
    h('ul', { class: 'prose-list' },
      h('li', { html: md('`rust-basics/`: one small practice file per task in parts 0 to 2.') }),
      h('li', { html: md('`minipg/`: the database. A normal cargo project. You can also open it in any editor and run `cargo test` in a terminal.') }),
      h('li', { html: md('Files in `minipg/tests/` are written by the course. Each step adds its tests there.') })),
  );
}

// ---------- review ----------
function findItem(card) {
  const l = S.lessons.find((x) => x.id === card.lesson);
  if (!l) return null;
  if (card.kind === 'recall') return { l, item: recallsOf(l).find((r) => r.id === card.ref) };
  return { l, item: quizzesOf(l).find((q) => q.id === card.ref) };
}

function renderReview() {
  const byLesson = {};
  for (const c of shuffle(dueCards())) (byLesson[c.lesson] ??= []).push(c);
  const piles = Object.values(byLesson);
  const queue = [];
  while (piles.some((p) => p.length) && queue.length < 25) for (const p of shuffle(piles)) if (p.length) queue.push(p.pop());
  const total = queue.length;
  const tally = { again: 0, hard: 0, good: 0, easy: 0 };
  const wrap = h('div');
  $view.replaceChildren(h('h1', {}, 'Review'), h('p', { class: 'prose muted' }, 'Mixed questions from every lesson you have done. Answer from memory first.'), wrap);
  if (!total) {
    wrap.append(h('div', { class: 'panel' }, h('h3', {}, 'Nothing due today'), h('p', { class: 'muted' }, 'Cards come back on their own schedule. Learn something new meanwhile.'), h('a', { class: 'btn primary', href: '#/' }, 'Back to the course map')));
    return;
  }
  const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
  const slot = h('div');
  wrap.append(bar, slot);
  let i = 0;
  const next = () => {
    disposeSnippets();
    bar.firstChild.style.width = `${(i / total) * 100}%`;
    if (i >= total) {
      slot.replaceChildren(h('div', { class: 'panel' }, h('h3', {}, `Done: ${total} card${total > 1 ? 's' : ''}`),
        h('p', {}, `Again ${tally.again}, hard ${tally.hard}, good ${tally.good}, easy ${tally.easy}`),
        h('p', { class: 'muted small' }, 'The ones you found hard come back sooner.'),
        h('a', { class: 'btn primary', href: '#/' }, 'Back to the course map')));
      return;
    }
    const card = queue[i];
    const found = findItem(card);
    if (!found?.item) { delete S.p.cards[card.id]; save(); i++; return next(); }
    const { l, item } = found;
    const tag = h('div', { class: 'card-src' }, `From ${lessonNum(l)}, ${l.title}`);
    const grade = (g) => { schedule(card, g); tally[g]++; save(); i++; setTimeout(next, 200); };
    const set = ['again', 'hard', 'good', 'easy'].map((g) => [g, g[0].toUpperCase() + g.slice(1), `in ${dayWord(previewDays(card, g))}`]);
    if (card.kind === 'recall') { slot.replaceChildren(tag, recallCard(item, { gradeSet: set, onGrade: grade })); return; }
    const explain = h('div', { class: 'explain' });
    const choices = h('div', { class: 'choices' });
    item.choices.forEach((c, ci) => choices.append(h('button', {
      class: 'choice', html: md(c),
      onclick: () => {
        choices.querySelectorAll('button').forEach((b, bi) => { b.disabled = true; if (bi === item.answer) b.classList.add('right'); else if (bi === ci) b.classList.add('wrong'); });
        const ok = ci === item.answer;
        explain.replaceChildren(h('div', { class: `verdict ${ok ? 'good' : 'bad'}` }, ok ? 'Right.' : 'Not this one.'), mdEl('p', item.explain),
          h('div', { class: 'row' }, ok
            ? [h('button', { class: 'btn small', onclick: () => grade('hard') }, 'Right, but hard'), h('button', { class: 'btn primary small', onclick: () => grade('good') }, 'Next card')]
            : h('button', { class: 'btn primary small', onclick: () => grade('again') }, 'Next card')));
      },
    }, )));
    slot.replaceChildren(tag, h('div', { class: 'panel q' }, mdEl('h3', item.q), item.code ? codeBlock(item.code) : null, choices, explain));
  };
  next();
}

// ---------- router and boot ----------
async function route() {
  disposeSnippets();
  const [path, anchor] = location.hash.replace(/^#\/?/, '').split('#');
  const seg = path.split('/');
  document.body.classList.remove('rail-open');
  renderRail();
  if (seg[0] === 'lesson') await renderLesson(seg[1], anchor);
  else {
    $lesson.scrollTo(0, 0);
    if (seg[0] === 'review') renderReview();
    else if (seg[0] === 'method') renderMethod();
    else renderHome();
  }
}

function setupResizer() {
  const handle = document.getElementById('resizer');
  const KEY = 'ws-width';
  try { const v = localStorage.getItem(KEY); if (v) document.documentElement.style.setProperty('--ws-width', v); } catch {}
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
    const move = (ev) => {
      const w = Math.min(Math.max(window.innerWidth - ev.clientX, 360), window.innerWidth - 420);
      document.documentElement.style.setProperty('--ws-width', `${w}px`);
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing');
      try { localStorage.setItem(KEY, getComputedStyle(document.documentElement).getPropertyValue('--ws-width').trim()); } catch {}
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
  });
}

async function boot() {
  S.course = await loadCourse();
  S.lessons = S.course.lessons;
  const saved = await api('GET', '/api/state').catch(() => null);
  S.p = saved?.version === 2 ? saved : fresh();
  loadMonaco();
  document.getElementById('menu').addEventListener('click', () => document.body.classList.toggle('rail-open'));
  document.getElementById('ws-toggle').addEventListener('click', () => document.body.classList.toggle('ws-open'));
  setupResizer();
  document.getElementById('ws-show').addEventListener('click', () => ws.setEditorHidden(false));
  document.getElementById('resizer').addEventListener('dblclick', () => ws.setEditorHidden(true));
  await ws.mountWorkspace(document.getElementById('workspace'));
  ws.setManagedTests(managedFor());
  ws.setPlannedFolders(plannedFolders());
  ws.setTask(null);
  const a = S.p.activeTask;
  if (a) {
    const l = S.lessons.find((x) => x.id === a.lesson);
    const t = l && tasksOf(l).find((x) => x.id === a.task);
    if (t) await startTask(l, t, { open: false }).catch(() => {});
  }
  window.addEventListener('hashchange', route);
  await route();
}
boot().catch((e) => {
  $view.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, 'Could not start'), h('pre', {}, String(e.stack ?? e)), h('p', {}, 'Is the server running? Start it with ./start.command')));
});
