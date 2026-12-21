// Monaco (the editor inside VS Code), loaded from a CDN. Offline, code shows as plain text boxes.
import { installRust, modelOwners, SNIPPET_FILE } from './rust-lsp.js';

const BASE = 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.52.2/min';
let loading = null;
let snippetEditors = [];

const dark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
const themeName = () => (dark() ? 'academy-dark' : 'academy-light');

export function loadMonaco() {
  if (loading) return loading;
  loading = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = `${BASE}/vs/loader.min.js`;
    script.onload = () => {
      window.MonacoEnvironment = {
        getWorkerUrl: () => `data:text/javascript;charset=utf-8,${encodeURIComponent(
          `self.MonacoEnvironment={baseUrl:'${BASE}/'};importScripts('${BASE}/vs/base/worker/workerMain.js');`)}`,
      };
      window.require.config({ paths: { vs: `${BASE}/vs` } });
      window.require(['vs/editor/editor.main'], () => {
        const m = window.monaco;
        m.editor.defineTheme('academy-dark', { base: 'vs-dark', inherit: true, rules: [], colors: { 'editor.background': '#1d1f21', 'diffEditor.insertedTextBackground': '#7cc06c22', 'diffEditor.removedTextBackground': '#ea6a5f22' } });
        m.editor.defineTheme('academy-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.background': '#f6f6f3' } });
        m.editor.setTheme(themeName());
        installRust(m);
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => m.editor.setTheme(themeName()));
        resolve(m);
      }, () => resolve(null));
    };
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
    setTimeout(() => resolve(null), 20000);
  });
  return loading;
}

export const EDITOR_OPTIONS = {
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontSize: 14,
  lineHeight: 21,
  fontFamily: '"Source Code Pro", ui-monospace, Menlo, monospace',
  fontLigatures: false,
  tabSize: 4,
  automaticLayout: true,
  padding: { top: 10, bottom: 10 },
  overviewRulerLanes: 0,
  stickyScroll: { enabled: false },
  scrollbar: { alwaysConsumeMouseWheel: false },
};

export function disposeSnippets() {
  for (const e of snippetEditors) e.dispose();
  snippetEditors = [];
}

// A small editor for a runnable example inside a lesson.
export async function snippetEditor(container, { value, onRun, readOnly = false }) {
  container.classList.add('editor');
  const monaco = await loadMonaco();
  if (!monaco) {
    const ta = document.createElement('textarea');
    ta.className = 'fallback-editor';
    ta.value = value; ta.readOnly = readOnly; ta.spellcheck = false;
    ta.style.height = Math.min(460, value.split('\n').length * 21 + 24) + 'px';
    ta.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && onRun) { e.preventDefault(); onRun(); } });
    container.append(ta);
    return { getValue: () => ta.value, setValue: (v) => { ta.value = v; }, dispose() {} };
  }
  const ed = monaco.editor.create(container, { ...EDITOR_OPTIONS, value, language: 'rust', readOnly, lineNumbers: 'off', renderLineHighlight: 'none', folding: false, glyphMargin: false, lineDecorationsWidth: 8 });
  // Lesson examples get suggestions too, analysed as one scratch file in rust-basics.
  if (!readOnly) modelOwners.set(ed.getModel(), { ws: 'basics', path: SNIPPET_FILE });
  const fit = () => { container.style.height = Math.min(460, Math.max(50, ed.getContentHeight())) + 'px'; };
  ed.onDidContentSizeChange(fit);
  fit();
  if (onRun) ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, onRun);
  const handle = { getValue: () => ed.getValue(), setValue: (v) => ed.setValue(v), dispose: () => ed.dispose() };
  snippetEditors.push(handle);
  return handle;
}

export async function highlight(pre, code) {
  pre.textContent = code;
  const monaco = await loadMonaco();
  if (monaco) pre.innerHTML = await monaco.editor.colorize(code, 'rust', { tabSize: 4 });
}
