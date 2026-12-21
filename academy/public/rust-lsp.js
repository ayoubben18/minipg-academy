// Autocomplete and hover for Rust in the editor, from rust-analyzer running behind the server.
// Each editor model is tied to a file through `modelOwners`. Models without an owner (diffs,
// read-only tabs) get no suggestions from here.
import { api } from './ui.js';

export const modelOwners = new WeakMap(); // monaco model -> { ws, path }
export const SNIPPET_FILE = '.academy-snippet.rs'; // where lesson examples are analysed

let status = null; // a callback that shows "indexing" in the workspace header
export function onAnalyzerStatus(fn) { status = fn; }

// LSP CompletionItemKind (1 to 25) to Monaco's names.
const KINDS = [null, 'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'];

const toRange = (r) => ({ startLineNumber: r.start.line + 1, startColumn: r.start.character + 1, endLineNumber: r.end.line + 1, endColumn: r.end.character + 1 });
const toDoc = (d) => (d == null ? undefined : typeof d === 'string' ? d : { value: d.value });
const PASS_COMMANDS = new Set(['editor.action.triggerParameterHints', 'editor.action.triggerSuggest']);

function request(model, position) {
  const owner = modelOwners.get(model);
  if (!owner) return null;
  return { ws: owner.ws, path: owner.path, content: model.getValue(), line: position.lineNumber - 1, character: position.column - 1 };
}

function toItem(monaco, it, fallback, ws) {
  const K = monaco.languages.CompletionItemKind;
  const edit = it.textEdit;
  const range = edit ? (edit.range ? toRange(edit.range) : { insert: toRange(edit.insert), replace: toRange(edit.replace) }) : fallback;
  return {
    label: it.labelDetails ? { label: it.label, detail: it.labelDetails.detail, description: it.labelDetails.description } : it.label,
    kind: K[KINDS[it.kind]] ?? K.Text,
    detail: it.detail,
    documentation: toDoc(it.documentation),
    sortText: it.sortText,
    filterText: it.filterText,
    preselect: it.preselect,
    tags: it.deprecated || it.tags?.includes(1) ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
    insertText: edit?.newText ?? it.insertText ?? it.label,
    insertTextRules: it.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
    range,
    additionalTextEdits: it.additionalTextEdits?.map((e) => ({ range: toRange(e.range), text: e.newText })),
    command: it.command && PASS_COMMANDS.has(it.command.command) ? { id: it.command.command, title: it.command.title } : undefined,
    lsp: it,
    ws,
  };
}

export function installRust(monaco) {
  monaco.languages.registerCompletionItemProvider('rust', {
    triggerCharacters: ['.', ':', '<', '('],
    async provideCompletionItems(model, position) {
      const body = request(model, position);
      if (!body) return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      const fallback = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
      try {
        const r = await api('POST', '/api/lsp/complete', body);
        status?.(r.ready ? null : 'Rust analyzer is still reading the project. Suggestions are partial.');
        return { suggestions: r.items.map((it) => toItem(monaco, it, fallback, body.ws)), incomplete: r.incomplete || !r.ready };
      } catch (e) {
        status?.(String(e.message ?? e));
        return { suggestions: [] };
      }
    },
    async resolveCompletionItem(item) {
      if (!item.lsp) return item;
      try {
        const it = await api('POST', '/api/lsp/resolve', { ws: item.ws, item: item.lsp });
        return {
          ...item,
          detail: it.detail ?? item.detail,
          documentation: toDoc(it.documentation) ?? item.documentation,
          additionalTextEdits: it.additionalTextEdits?.map((e) => ({ range: toRange(e.range), text: e.newText })) ?? item.additionalTextEdits,
        };
      } catch { return item; }
    },
  });

  monaco.languages.registerHoverProvider('rust', {
    async provideHover(model, position) {
      const body = request(model, position);
      if (!body) return null;
      try {
        const { hover } = await api('POST', '/api/lsp/hover', body);
        if (!hover?.contents) return null;
        const c = hover.contents;
        const contents = (Array.isArray(c) ? c : [c]).map((x) => ({ value: typeof x === 'string' ? x : x.language ? '```' + x.language + '\n' + x.value + '\n```' : x.value }));
        return { contents, range: hover.range ? toRange(hover.range) : undefined };
      } catch { return null; }
    },
  });
}
