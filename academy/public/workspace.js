// The workspace: the editor that stays on the right of every screen.
// Two projects: minipg (the database) and rust-basics (practice files).
import { h, api, toast, renderOutput, colorCompiler, humanize, esc } from './ui.js';
import { loadMonaco, EDITOR_OPTIONS } from './editor.js';
import { modelOwners, onAnalyzerStatus } from './rust-lsp.js';
import { confirmDialog, fileDialog } from './dialog.js';

const WS_LABEL = { minipg: 'minipg', basics: 'rust-basics' };

const W = {
  ws: 'basics',
  files: { minipg: [], basics: [] },
  tabs: [],              // [{ key, ws, path, virtual?, title? }]
  active: null,          // key
  models: new Map(),     // key -> { model, saved, ta? }
  task: null,            // { lesson, task, ws, label, onResult, solutionFiles, testsSource }
  managed: new Set(),    // test files the course writes (read-only in the editor)
  monaco: null,
  editor: null,
  diff: null,
  diffOn: false,
  el: {},
};

const keyOf = (ws, path) => `${ws}:${path}`;
const langOf = (path) => (path.endsWith('.rs') ? 'rust' : path.endsWith('.toml') ? 'ini' : path.endsWith('.sql') ? 'sql' : path.endsWith('.md') ? 'markdown' : 'plaintext');

export function setManagedTests(list) { W.managed = new Set(list); renderTree(); }
// Folders the course creates later ({ path, note }), suggested in the new-file dialog.
export function setPlannedFolders(list) { W.planned = list; }

function lockedReason(ws, path) {
  if (ws !== 'minipg') return null;
  if (W.managed.has(path)) return `The course writes ${path}, so it can't be replaced. Your code goes in src/.`;
  if (path.startsWith('tests/common/')) return 'tests/common/ is the helper the course keeps up to date.';
  return null;
}

export async function mountWorkspace(root) {
  const el = W.el;
  el.root = root;
  el.wsSwitch = h('div', { class: 'ws-switch', role: 'tablist', 'aria-label': 'Project' });
  el.tabs = h('div', { class: 'ws-tabs' });
  el.tree = h('div', { class: 'ws-tree' });
  el.editorHost = h('div', { class: 'ws-editor' });
  el.diffHost = h('div', { class: 'ws-editor', hidden: true });
  el.diffBar = h('div', { class: 'diff-bar', hidden: true });
  el.status = h('span', { class: 'ws-status' });
  el.lspNote = h('span', { class: 'ws-status lsp-note', hidden: true });
  onAnalyzerStatus((msg) => { el.lspNote.hidden = !msg; el.lspNote.textContent = msg ? 'Loading suggestions' : ''; el.lspNote.title = msg ?? ''; });
  el.taskLabel = h('div', { class: 'ws-task' });
  el.testBtn = h('button', { class: 'btn primary small', onclick: () => runTests() }, 'Run tests');
  el.runBtn = h('button', { class: 'btn small', onclick: () => { showPanel('run'); runProgram(); } }, 'Run');
  el.panelTabs = h('div', { class: 'panel-tabs' },
    h('button', { 'data-p': 'tests', onclick: () => showPanel('tests') }, 'Tests'),
    h('button', { 'data-p': 'run', onclick: () => showPanel('run') }, 'Run'),
    h('span', { class: 'grow' }), el.lspNote,
    el.panelToggle = h('button', { class: 'panel-toggle', title: 'Hide or show this panel. You can also drag its top edge.', onclick: () => setPanelMin(!root.classList.contains('panel-min')) }, 'Hide'));
  el.testsPanel = h('div', { class: 'panel-body', 'data-p': 'tests' }, h('p', { class: 'muted small' }, 'Results from Run tests appear here.'));
  el.stdin = h('textarea', { class: 'stdin', rows: 3, spellcheck: 'false', placeholder: 'What you would type, one line each' });
  el.args = h('input', { class: 'args', placeholder: 'arguments, e.g. test.db', spellcheck: 'false' });
  el.runOut = h('div', { class: 'output' });
  el.runPanel = h('div', { class: 'panel-body', 'data-p': 'run', hidden: true },
    h('label', { class: 'small muted' }, 'Input'), el.stdin,
    h('div', { class: 'row run-row' }, el.argsWrap = h('span', { class: 'args-wrap' }, el.args), h('button', { class: 'btn small', onclick: () => runProgram() }, 'Run with this input')),
    el.runOut);

  el.treeSplit = h('div', { class: 'split split-v', title: 'Drag to resize the file list. Double-click to hide it.', role: 'separator', 'aria-orientation': 'vertical' });
  el.panelSplit = h('div', { class: 'split split-h', title: 'Drag to resize. Double-click to hide or show the panel.', role: 'separator', 'aria-orientation': 'horizontal' });
  el.treeShow = h('button', { class: 'tree-show', title: 'Show the file list', onclick: () => setTreeMin(false) }, 'Files');
  el.main = h('div', { class: 'ws-main' }, el.tree, el.treeSplit, h('div', { class: 'ws-center' }, h('div', { class: 'tabs-row' }, el.treeShow, el.tabs), el.diffBar, el.editorHost, el.diffHost));
  el.panel = h('div', { class: 'ws-panel' }, el.panelTabs, el.testsPanel, el.runPanel);
  root.replaceChildren(
    h('div', { class: 'ws-head' }, h('button', { class: 'btn small ws-close', onclick: () => document.body.classList.remove('ws-open') }, 'Lesson'), el.wsSwitch, h('span', { class: 'grow' }), el.status,
      h('button', { class: 'btn ghost small', title: 'Save (⌘S)', onclick: () => saveAll(true) }, 'Save'), el.runBtn, el.testBtn,
      h('button', { class: 'btn ghost small ws-hide', title: 'Hide the editor. Show it again from the Editor button at the bottom right.', onclick: () => setEditorHidden(true) }, 'Hide editor')),
    el.taskLabel,
    el.main,
    el.panelSplit,
    el.panel,
  );
  setupSplits();
  showPanel('tests', { reveal: false });

  W.monaco = await loadMonaco();
  if (W.monaco) {
    W.editor = W.monaco.editor.create(el.editorHost, { ...EDITOR_OPTIONS, model: null });
    W.editor.addCommand(W.monaco.KeyMod.CtrlCmd | W.monaco.KeyCode.KeyS, () => saveAll(true));
    W.editor.onDidChangeModelContent(() => renderTabs());
  } else {
    el.editorHost.append(h('p', { class: 'muted small pad' }, 'The code editor could not load, maybe because you are offline. You can still type in plain text boxes.'));
  }
  window.addEventListener('focus', reloadFromDisk);
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); saveAll(true); }
  });
  await switchWs(localStorage.getItem('ws') || 'basics');
}

// ---------- resizable, collapsible panes (sizes kept in localStorage) ----------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

function setTreeMin(min) {
  W.el.root.classList.toggle('tree-min', min);
  store.set('ws-tree-min', min ? '1' : '');
  W.editor?.layout();
}
function setPanelMin(min) {
  W.el.root.classList.toggle('panel-min', min);
  W.el.panelToggle.textContent = min ? 'Show' : 'Hide';
  store.set('ws-panel-min', min ? '1' : '');
  W.editor?.layout();
}
export function setEditorHidden(hidden) {
  document.body.classList.toggle('ws-hidden', hidden);
  store.set('ws-hidden', hidden ? '1' : '');
  if (!hidden) setTimeout(() => W.editor?.layout(), 0);
}

// Drag a handle; `move` gets the pointer event, `done` runs once at the end.
function drag(handle, cls, move, done) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add(cls);
    const onMove = (ev) => move(ev);
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', () => {
      handle.removeEventListener('pointermove', onMove);
      document.body.classList.remove(cls);
      done();
    }, { once: true });
  });
}

function setupSplits() {
  const { root, main, treeSplit, panelSplit } = W.el;
  const treeW = store.get('ws-tree-w');
  const panelH = store.get('ws-panel-h');
  if (treeW) root.style.setProperty('--tree-w', treeW);
  if (panelH) root.style.setProperty('--panel-h', panelH);
  if (store.get('ws-tree-min')) root.classList.add('tree-min');
  if (store.get('ws-panel-min')) setPanelMin(true);
  if (store.get('ws-hidden')) document.body.classList.add('ws-hidden');

  drag(treeSplit, 'resizing-x', (ev) => {
    const w = Math.round(Math.min(Math.max(ev.clientX - main.getBoundingClientRect().left, 110), main.clientWidth * 0.6));
    root.style.setProperty('--tree-w', `${w}px`);
  }, () => store.set('ws-tree-w', root.style.getPropertyValue('--tree-w')));
  treeSplit.addEventListener('dblclick', () => setTreeMin(true));

  drag(panelSplit, 'resizing-y', (ev) => {
    if (root.classList.contains('panel-min')) setPanelMin(false);
    const box = root.getBoundingClientRect();
    const hgt = Math.round(Math.min(Math.max(box.bottom - ev.clientY, 80), box.height - 180));
    root.style.setProperty('--panel-h', `${hgt}px`);
  }, () => store.set('ws-panel-h', root.style.getPropertyValue('--panel-h')));
  panelSplit.addEventListener('dblclick', () => setPanelMin(!root.classList.contains('panel-min')));
}

function showPanel(p, { reveal = true } = {}) {
  W.el.panelTabs.querySelectorAll('button[data-p]').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
  W.el.testsPanel.hidden = p !== 'tests';
  W.el.runPanel.hidden = p !== 'run';
  if (reveal && W.el.root.classList.contains('panel-min')) setPanelMin(false);
}

async function refreshFiles(ws) {
  try { W.files[ws] = (await api('GET', `/api/ws/files?ws=${ws}`)).files; } catch { W.files[ws] = []; }
}

export async function switchWs(ws) {
  W.ws = ws;
  try { localStorage.setItem('ws', ws); } catch {}
  W.el.wsSwitch.replaceChildren(...Object.entries(WS_LABEL).map(([k, label]) => h('button', {
    role: 'tab', 'aria-selected': String(k === ws), class: k === ws ? 'on' : '', onclick: () => switchWs(k),
  }, label)));
  W.el.argsWrap.hidden = ws !== 'minipg';
  W.el.runBtn.title = ws === 'minipg' ? 'cargo run, with the input below' : 'Run this file';
  await refreshFiles(ws);
  renderTree();
  const visible = W.tabs.filter((t) => t.ws === ws);
  if (!visible.find((t) => t.key === W.active)) {
    const first = visible[0] ?? (ws === 'minipg' && W.files.minipg.includes('src/main.rs') ? { ws, path: 'src/main.rs' } : W.files[ws].find((f) => f.endsWith('.rs')) ? { ws, path: W.files[ws].find((f) => f.endsWith('.rs')) } : null);
    if (first) await openFile(ws, first.path); else { W.active = null; showModel(null); renderTabs(); }
  } else renderTabs();
}

function renderTree() {
  const ws = W.ws;
  const files = W.files[ws] ?? [];
  const groups = {};
  for (const f of files) {
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
    (groups[dir] ??= []).push(f);
  }
  const rows = [];
  for (const dir of Object.keys(groups).sort()) {
    if (dir) rows.push(h('div', { class: 'tree-dir' }, dir + '/'));
    for (const f of groups[dir]) {
      const name = f.split('/').pop();
      const locked = ws === 'minipg' && W.managed.has(f);
      rows.push(h('button', {
        class: `tree-file ${W.active === keyOf(ws, f) ? 'on' : ''} ${dir ? 'nested' : ''}`,
        title: locked ? `${f}. The course keeps this file up to date.` : `${f}. Right-click to rename or delete.`,
        onclick: () => openFile(ws, f),
        oncontextmenu: (e) => { e.preventDefault(); fileMenu(ws, f); },
      }, name, locked ? h('span', { class: 'lock', 'aria-label': 'managed by the course' }, 'course') : null));
    }
  }
  W.el.tree.replaceChildren(
    h('div', { class: 'tree-head' }, h('span', {}, 'Files'),
      h('span', { class: 'row-tight' },
        h('button', { class: 'icon-btn', title: 'New file', onclick: newFile }, '+'),
        h('button', { class: 'icon-btn', title: 'Hide the file list', 'aria-label': 'Hide the file list', onclick: () => setTreeMin(true) }, '‹'))),
    ...rows,
    files.length ? null : h('p', { class: 'muted small pad' }, ws === 'basics' ? 'Practice files appear here when you open a lesson task.' : 'No files yet.'),
  );
}

async function newFile() {
  const ws = W.ws;
  const r = await fileDialog({
    mode: 'new', project: WS_LABEL[ws], files: W.files[ws] ?? [],
    folders: ws === 'minipg' ? (W.planned ?? []) : [], locked: (p) => lockedReason(ws, p),
    initial: ws === 'minipg' ? 'src/' : '',
  });
  if (!r) return;
  try {
    if (r.action === 'create') await api('PUT', '/api/ws/file', { ws, path: r.path, content: '' });
    await refreshFiles(ws);
    await openFile(ws, r.path, { focus: true });
  } catch (e) { toast(e.message); }
}

async function fileMenu(ws, path) {
  if (lockedReason(ws, path)) return toast(lockedReason(ws, path));
  const r = await fileDialog({
    mode: 'rename', project: WS_LABEL[ws], files: W.files[ws] ?? [],
    folders: ws === 'minipg' ? (W.planned ?? []) : [], locked: (p) => lockedReason(ws, p), initial: path,
  });
  if (!r) return;
  const key = keyOf(ws, path);
  try {
    if (r.action === 'delete') {
      await api('POST', '/api/ws/delete', { ws, path });
    } else {
      await saveAll(false);
      await api('POST', '/api/ws/rename', { ws, from: path, to: r.path });
    }
    closeTab(key, true);
    W.models.get(key)?.model?.dispose?.();
    W.models.delete(key);
    await refreshFiles(ws);
    renderTree();
    if (r.action === 'rename') await openFile(ws, r.path);
    toast(r.action === 'delete' ? `Deleted ${path}` : `Renamed to ${r.path}`);
  } catch (e) { toast(e.message); }
}

function isDirty(key) {
  const m = W.models.get(key);
  if (!m || !m.model) return false;
  return m.model.getValue() !== m.saved;
}

function renderTabs() {
  const tabs = W.tabs.filter((t) => t.ws === W.ws || t.virtual);
  W.el.tabs.replaceChildren(...tabs.map((t) => h('div', { class: `tab ${t.key === W.active ? 'on' : ''}` },
    h('button', { class: 'tab-name', onclick: () => activate(t.key), ondblclick: () => !t.virtual && fileMenu(t.ws, t.path), title: t.virtual ? t.title : `${t.path}. Double-click or right-click to rename or delete.`,
      oncontextmenu: (e) => { if (!t.virtual) { e.preventDefault(); fileMenu(t.ws, t.path); } } },
      t.title ?? t.path.split('/').pop(), isDirty(t.key) ? h('span', { class: 'dot', 'aria-label': 'unsaved' }, ' ●') : null),
    h('button', { class: 'tab-x', title: 'Close', onclick: () => closeTab(t.key) }, '×'))));
  W.el.status.textContent = tabs.some((t) => isDirty(t.key)) ? 'Unsaved changes' : '';
  renderTree();
}

async function closeTab(key, force = false) {
  if (!force && isDirty(key) && !(await confirmDialog({
    title: 'Close without saving?',
    message: 'Your changes to this file are not on disk yet. They stay in memory until you reload the page.',
    confirm: 'Close it', cancel: 'Keep it open',
  }))) return;
  W.tabs = W.tabs.filter((t) => t.key !== key);
  if (W.active === key) {
    const next = W.tabs.filter((t) => t.ws === W.ws).at(-1);
    if (next) activate(next.key); else { W.active = null; showModel(null); }
  }
  renderTabs();
}

function makeModel(key, path, content, readOnly) {
  if (W.monaco) {
    const model = W.monaco.editor.createModel(content, langOf(path));
    modelOwners.set(model, { ws: key.slice(0, key.indexOf(':')), path });
    W.models.set(key, { model, saved: content, readOnly });
  } else {
    const ta = h('textarea', { class: 'fallback-editor big', spellcheck: 'false' });
    ta.value = content; ta.readOnly = !!readOnly;
    const model = { getValue: () => ta.value, setValue: (v) => { ta.value = v; }, dispose() {} };
    ta.addEventListener('input', () => renderTabs());
    W.models.set(key, { model, saved: content, readOnly, ta });
  }
}

function showModel(key) {
  const m = key ? W.models.get(key) : null;
  if (W.monaco && W.editor) {
    W.editor.setModel(m?.model ?? null);
    W.editor.updateOptions({ readOnly: !!m?.readOnly });
  } else {
    W.el.editorHost.replaceChildren(m?.ta ?? h('p', { class: 'muted small pad' }, 'Open a file on the left.'));
  }
}

function activate(key) {
  W.active = key;
  if (W.diffOn) closeDiff();
  showModel(key);
  renderTabs();
}

export async function openFile(ws, path, { focus = false } = {}) {
  if (ws !== W.ws) { W.ws = ws; await switchWs(ws); }
  const key = keyOf(ws, path);
  if (!W.models.has(key)) {
    const { content } = await api('GET', `/api/ws/file?ws=${ws}&path=${encodeURIComponent(path)}`);
    makeModel(key, path, content ?? '', ws === 'minipg' && W.managed.has(path));
  }
  if (!W.tabs.find((t) => t.key === key)) W.tabs.push({ key, ws, path });
  activate(key);
  if (focus) W.editor?.focus();
}

// A read-only tab that is not a file on disk (for example, the tests of a practice task).
export function openVirtual(id, title, content, lang = 'rust') {
  const key = `virtual:${id}`;
  if (!W.models.has(key)) {
    if (W.monaco) W.models.set(key, { model: W.monaco.editor.createModel(content, lang), saved: content, readOnly: true });
    else makeModel(key, 'x.rs', content, true);
  }
  if (!W.tabs.find((t) => t.key === key)) W.tabs.push({ key, virtual: true, title });
  activate(key);
}

export async function saveAll(announce) {
  const dirty = [...W.models.entries()].filter(([key, m]) => !key.startsWith('virtual:') && !m.readOnly && m.model.getValue() !== m.saved);
  for (const [key, m] of dirty) {
    const [ws, ...rest] = key.split(':');
    const content = m.model.getValue();
    await api('PUT', '/api/ws/file', { ws, path: rest.join(':'), content });
    m.saved = content;
  }
  renderTabs();
  if (announce) { W.el.status.textContent = dirty.length ? 'Saved' : 'Nothing to save'; setTimeout(() => renderTabs(), 1200); }
}

// Pick up edits made in another editor, for files you haven't changed here.
async function reloadFromDisk() {
  for (const [key, m] of W.models) {
    if (key.startsWith('virtual:')) continue;
    const [ws, ...rest] = key.split(':');
    const path = rest.join(':');
    const { content } = await api('GET', `/api/ws/file?ws=${ws}&path=${encodeURIComponent(path)}`).catch(() => ({ content: null }));
    if (content == null) continue;
    const managed = ws === 'minipg' && W.managed.has(path);
    if (content !== m.saved && (m.model.getValue() === m.saved || managed)) {
      m.model.setValue(content);
      m.saved = content;
    }
  }
  await refreshFiles(W.ws);
  renderTabs();
}

export async function reloadAll() { await reloadFromDisk(); }

// ---------- the current task ----------
export function setTask(task) {
  W.task = task;
  W.el.taskLabel.replaceChildren(task
    ? h('span', {}, h('span', { class: 'muted' }, 'Working on: '), h('a', { href: `#/lesson/${task.lesson}#${task.task}` }, task.label))
    : h('span', { class: 'muted' }, 'No task selected. Open a lesson task to test it here.'));
  W.el.testBtn.disabled = !task;
}

export async function runTests() {
  const t = W.task;
  if (!t) return toast('Open a task in a lesson first.');
  await saveAll(false);
  showPanel('tests');
  W.el.testBtn.disabled = true;
  W.el.testBtn.textContent = 'Testing…';
  W.el.testsPanel.replaceChildren(h('div', { class: 'out-head' }, t.ws === 'minipg' ? 'cargo test is building and running your project…' : 'Compiling your file with the tests…'));
  let r;
  try { r = await api('POST', '/api/task/test', { lesson: t.lesson, task: t.task }); } catch (e) { r = { error: e.message }; }
  W.el.testBtn.disabled = false;
  W.el.testBtn.textContent = 'Run tests';
  renderTestResults(r);
  if (t.ws === 'minipg') await reloadFromDisk();
  t.onResult?.(r);
  return r;
}

function renderTestResults(r) {
  const box = W.el.testsPanel;
  box.replaceChildren();
  if (r.error) { box.append(h('div', { class: 'out-head bad' }, r.error)); return; }
  if (!r.build.ok) {
    box.append(h('div', { class: 'out-head bad' }, 'It did not compile, so no tests ran', h('span', { class: 'out-tip' }, 'Fix the first error, then run the tests again.')),
      h('pre', { class: 'compiler', html: colorCompiler(r.build.stderr) }));
    return;
  }
  const tests = (r.tests ?? []).filter((t) => t.file !== 'doc-tests');
  const failed = tests.filter((t) => t.status === 'FAILED');
  const ok = failed.length === 0 && tests.length > 0;
  box.append(h('div', { class: `test-summary ${ok ? 'good' : 'bad'}` },
    ok ? `test result: ok. ${tests.length} passed` : tests.length ? `test result: FAILED. ${tests.length - failed.length} passed; ${failed.length} failed` : 'No tests ran'));
  if (r.note) box.append(h('p', { class: 'warn-text small' }, r.note));
  const byFile = {};
  for (const t of tests) (byFile[t.file] ??= []).push(t);
  const own = new Set((r.ownTests ?? []).map((f) => f));
  const order = Object.keys(byFile).sort((a, b) => Number(!isOwn(b, own)) - Number(!isOwn(a, own)));
  for (const file of order) {
    const list = byFile[file];
    const label = file.replace(/ \(.*\)$/, '');
    box.append(h('div', { class: 'test-file' },
      h('button', { class: 'linkish', onclick: () => openTestSource(label) }, label),
      isOwn(file, own) ? h('span', { class: 'chip' }, 'this step') : h('span', { class: 'chip quiet' }, 'earlier steps')));
    for (const t of list.sort((a, b) => (a.status === 'FAILED' ? -1 : 1) - (b.status === 'FAILED' ? -1 : 1))) {
      box.append(h('div', { class: `test-row ${t.status === 'FAILED' ? 'fail' : t.status === 'ok' ? 'pass' : 'skip'}` },
        h('span', { class: 'mark' }, t.status === 'FAILED' ? '✗' : t.status === 'ok' ? '✓' : '–'),
        h('span', {}, humanize(t.name)),
        t.message ? h('pre', { class: 'fail-msg' }, t.message) : null));
    }
  }
}

function isOwn(file, own) {
  for (const f of own) if (file.startsWith(f)) return true;
  return own.size === 0;
}

function openTestSource(file) {
  if (W.task?.ws === 'basics') {
    openVirtual(`tests:${W.task.lesson}/${W.task.task}`, 'tests (read-only)', W.task.testsSource ?? '');
  } else if (file.startsWith('tests/')) {
    openFile('minipg', file);
  }
}

async function runProgram() {
  await saveAll(false);
  const tab = W.tabs.find((t) => t.key === W.active);
  if (W.ws === 'basics' && (!tab || tab.ws !== 'basics' || !tab.path.endsWith('.rs'))) return toast('Open a practice .rs file to run it.');
  W.el.runOut.className = 'output loading';
  W.el.runOut.replaceChildren(h('div', { class: 'out-head' }, W.ws === 'minipg' ? 'cargo build…' : 'Compiling…'));
  let r;
  try {
    r = await api('POST', '/api/ws/run', { ws: W.ws, path: tab?.path, stdin: W.el.stdin.value, args: W.el.args.value });
  } catch (e) { r = { error: e.message }; }
  renderOutput(W.el.runOut, r);
}

export function setRunInput(text) { if (text != null) W.el.stdin.value = text; }

// ---------- comparing with the solution ----------
export async function showDiff(solutionFiles, title) {
  if (!W.monaco) return toast('Comparing needs the code editor, which could not load.');
  await saveAll(false);
  const paths = Object.keys(solutionFiles);
  const tab = W.tabs.find((t) => t.key === W.active);
  const wsOfTask = W.task?.ws ?? W.ws;
  const pick = tab && solutionFiles[tab.path] != null ? tab.path : paths[0];
  if (wsOfTask !== W.ws) await switchWs(wsOfTask);
  W.diffOn = true;
  W.el.editorHost.hidden = true;
  W.el.diffHost.hidden = false;
  W.el.diffBar.hidden = false;
  if (!W.diff) W.diff = W.monaco.editor.createDiffEditor(W.el.diffHost, { ...EDITOR_OPTIONS, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true, renderSideBySideInlineBreakpoint: 560, originalEditable: false, readOnly: true, enableSplitViewResizing: true });
  const show = async (path) => {
    const key = keyOf(wsOfTask, path);
    if (!W.models.has(key)) {
      const { content } = await api('GET', `/api/ws/file?ws=${wsOfTask}&path=${encodeURIComponent(path)}`);
      makeModel(key, path, content ?? '', false);
      if (!W.tabs.find((t) => t.key === key)) W.tabs.push({ key, ws: wsOfTask, path });
    }
    W.active = key;
    renderTabs();
    const original = W.monaco.editor.createModel(W.models.get(key).model.getValue(), langOf(path));
    const modified = W.monaco.editor.createModel(solutionFiles[path], langOf(path));
    const prev = W.diff.getModel();
    W.diff.setModel({ original, modified });
    prev?.original?.dispose(); prev?.modified?.dispose();
    W.el.diffBar.replaceChildren(
      h('span', {}, h('b', {}, 'Your code (red) next to the solution (green)'), ` for "${title}". Close this, then make the change in your file yourself.`),
      paths.length > 1 ? h('select', { onchange: (e) => show(e.target.value) }, paths.map((p) => h('option', { value: p, selected: p === path ? true : null }, p))) : null,
      h('button', { class: 'btn small', onclick: closeDiff }, 'Close comparison'));
  };
  await show(pick);
  W.diff.layout();
}

function closeDiff() {
  W.diffOn = false;
  W.el.editorHost.hidden = false;
  W.el.diffHost.hidden = true;
  W.el.diffBar.hidden = true;
  if (W.diff) { const m = W.diff.getModel(); W.diff.setModel(null); m?.original?.dispose(); m?.modified?.dispose(); }
  showModel(W.active);
}

export function currentWs() { return W.ws; }
export { esc };
