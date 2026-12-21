// Modal dialogs built on <dialog>: a confirm box and the new-file / rename dialog.
import { h } from './ui.js';

// Opens a modal and resolves with whatever `finish` is called with. Esc and a click on the
// backdrop resolve with null.
function modal(build, { label, wide = false } = {}) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: `dlg ${wide ? 'wide' : ''}`, 'aria-label': label });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(value);
    };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); if (!dlg.dataset.busy) finish(null); });
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) finish(null); });
    dlg.append(h('div', { class: 'dlg-in' }, ...build(finish, dlg)));
    document.body.append(dlg);
    dlg.showModal();
    (dlg.querySelector('[autofocus]') ?? dlg.querySelector('input, button.primary, button'))?.focus();
  });
}

/** Asks a yes or no question. Resolves true when confirmed. */
export function confirmDialog({ title, message, confirm = 'Continue', cancel = 'Cancel', danger = false }) {
  return modal((finish) => [
    h('h2', { class: 'dlg-title' }, title),
    message ? h('p', { class: 'dlg-text' }, message) : null,
    h('div', { class: 'dlg-actions' },
      h('span', { class: 'grow' }),
      h('button', { class: 'btn small ghost', onclick: () => finish(false) }, cancel),
      h('button', { class: `btn small ${danger ? 'danger' : 'primary'}`, autofocus: true, onclick: () => finish(true) }, confirm)),
  ], { label: title }).then((v) => v === true);
}

const FOLDER_ICON = '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M1.5 3.5h4.2l1.5 1.5h7.3v8h-13z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
const FILE_ICON = '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';

const TYPES = [
  { ext: '.rs', label: 'Rust' },
  { ext: '.toml', label: 'TOML' },
  { ext: '.sql', label: 'SQL' },
  { ext: '.md', label: 'Markdown' },
  { ext: '.txt', label: 'Text' },
];
const typeOf = (path) => TYPES.slice().sort((a, b) => b.ext.length - a.ext.length).find((t) => path.endsWith(t.ext)) ?? null;
const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');
const baseOf = (path) => path.slice(path.lastIndexOf('/') + 1);

/**
 * The new-file and rename dialog.
 * Resolves with { action: 'create' | 'open' | 'rename' | 'delete', path } or null.
 *
 * files:   every file in the project
 * folders: extra folders to suggest that do not exist yet ({ path, note })
 * locked:  (path) => reason string when the path cannot be written, else null
 */
export function fileDialog({ mode = 'new', project, files, folders = [], locked = () => null, initial = '' }) {
  const renaming = mode === 'rename';
  const original = renaming ? initial : null;
  const existingDirs = [...new Set(files.flatMap((f) => {
    const parts = f.split('/').slice(0, -1);
    return parts.map((_, i) => parts.slice(0, i + 1).join('/') + '/');
  }))].sort();
  const planned = folders.filter((f) => !existingDirs.includes(f.path));

  return modal((finish) => {
    let type = typeOf(initial) ?? TYPES[0];
    let active = -1;          // highlighted suggestion
    let items = [];           // current suggestions
    let armedDelete = false;

    const input = h('input', {
      class: 'dlg-input', type: 'text', spellcheck: 'false', autocomplete: 'off', autofocus: true,
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'dlg-suggest',
      placeholder: project === 'minipg' ? 'src/storage/page.rs' : 'scratch.rs',
    });
    input.value = initial;
    const list = h('ul', { class: 'dlg-suggest', id: 'dlg-suggest', role: 'listbox', hidden: true });
    const chips = h('div', { class: 'dlg-types', role: 'radiogroup', 'aria-label': 'File type' });
    const status = h('p', { class: 'dlg-status', 'aria-live': 'polite' });
    const submit = h('button', { class: 'btn small primary', onclick: () => accept() }, renaming ? 'Rename' : 'Create');

    // The path that will be written: the typed path, with the chosen type's extension added
    // when the name has no known extension.
    const finalPath = () => {
      let p = input.value.trim().replace(/^\.?\/+/, '');
      if (!p || p.endsWith('/')) return p;
      return typeOf(p) ? p : p + type.ext;
    };

    const check = () => {
      const p = finalPath();
      if (!p) return { ok: false, msg: 'Type a file name. Folders are made for you.' };
      if (p.endsWith('/')) return { ok: false, msg: `Now type a file name inside ${p}` };
      if (p.split('/').some((s) => s === '..' || s === '.' || s === '')) return { ok: false, msg: 'Use a plain path inside the project, like src/storage/page.rs' };
      if (/[^A-Za-z0-9._\-/]/.test(p)) return { ok: false, msg: 'Use letters, numbers, dots, dashes, underscores and / only.' };
      if (renaming && p === original) return { ok: false, msg: 'That is the current name.' };
      const why = locked(p);
      if (why) return { ok: false, msg: why };
      if (files.includes(p)) return renaming ? { ok: false, msg: `${p} already exists.` } : { ok: true, open: true, msg: `${p} already exists. Press Enter to open it.` };
      const dir = dirOf(p);
      const newDir = dir && !existingDirs.includes(dir);
      const verb = renaming ? 'Moves it to' : 'Creates';
      return { ok: true, msg: `${verb} ${project}/${p}${newDir ? `, with the new folder ${dir}` : ''}` };
    };

    const suggestions = () => {
      const v = input.value.trim().replace(/^\.?\/+/, '');
      const dir = dirOf(v);
      const name = baseOf(v).toLowerCase();
      const out = [];
      // Folders one level below what is typed so far.
      const childDirs = (all) => all.filter((d) => d.startsWith(dir) && d !== dir && !d.slice(dir.length, -1).includes('/'));
      for (const d of childDirs(existingDirs)) if (d.slice(dir.length).toLowerCase().startsWith(name)) out.push({ kind: 'folder', path: d });
      for (const f of planned.filter((f) => childDirs([f.path]).length)) if (f.path.slice(dir.length).toLowerCase().startsWith(name)) out.push({ kind: 'plan', path: f.path, note: f.note });
      // Files in this folder that match, so you can see what is already there.
      if (!renaming) {
        for (const f of files) if (dirOf(f) === dir && baseOf(f).toLowerCase().includes(name) && name.length > 0) out.push({ kind: 'file', path: f });
      }
      return out.slice(0, 8);
    };

    const pick = (item) => {
      if (item.kind === 'file') { input.value = item.path; refresh(); return; }
      input.value = item.path;
      input.setSelectionRange(input.value.length, input.value.length);
      refresh();
    };

    const renderList = () => {
      list.replaceChildren(...items.map((it, i) => h('li', {
        id: `dlg-opt-${i}`, role: 'option', 'aria-selected': String(i === active), class: `opt ${it.kind} ${i === active ? 'on' : ''}`,
        onmousedown: (e) => { e.preventDefault(); pick(it); input.focus(); },
      },
      h('span', { class: 'opt-icon', 'aria-hidden': 'true', html: it.kind === 'file' ? FILE_ICON : FOLDER_ICON }),
      h('span', { class: 'opt-path' }, it.path),
      h('span', { class: 'opt-note' }, it.kind === 'folder' ? 'folder' : it.kind === 'plan' ? it.note : 'exists'))));
      list.hidden = items.length === 0;
      input.setAttribute('aria-expanded', String(items.length > 0));
      if (active >= 0) input.setAttribute('aria-activedescendant', `dlg-opt-${active}`); else input.removeAttribute('aria-activedescendant');
    };

    const renderChips = () => {
      const typed = typeOf(input.value.trim());
      if (typed) type = typed;
      chips.replaceChildren(...TYPES.map((t) => h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(t === type), class: `chip-type ${t === type ? 'on' : ''}`,
        onclick: () => setType(t),
      }, t.label, h('span', { class: 'ext' }, t.ext))));
    };

    const setType = (t) => {
      type = t;
      const v = input.value.trim();
      const cur = typeOf(v);
      if (v && !v.endsWith('/')) input.value = (cur ? v.slice(0, -cur.ext.length) : v) + t.ext;
      refresh();
      input.focus();
      // Put the cursor before the extension so you can keep typing the name.
      const at = input.value.length - (input.value.endsWith(t.ext) ? t.ext.length : 0);
      input.setSelectionRange(at, at);
    };

    const refresh = () => {
      items = suggestions();
      active = -1;
      renderList();
      renderChips();
      const c = check();
      status.textContent = c.msg;
      status.className = `dlg-status ${c.ok ? (c.open ? 'note' : 'good') : 'muted'}`;
      submit.disabled = !c.ok;
      submit.textContent = c.open ? 'Open it' : renaming ? 'Rename' : 'Create';
    };

    const accept = () => {
      const c = check();
      if (!c.ok) return;
      finish({ action: c.open ? 'open' : renaming ? 'rename' : 'create', path: finalPath() });
    };

    input.addEventListener('input', refresh);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); active = (active + 1) % items.length; renderList(); }
      else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); active = (active - 1 + items.length) % items.length; renderList(); }
      else if (e.key === 'Tab' && items.length && !e.shiftKey) { e.preventDefault(); pick(items[Math.max(active, 0)]); }
      else if (e.key === 'Enter') { e.preventDefault(); if (active >= 0) pick(items[active]); else accept(); }
      else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); items = []; active = -1; renderList(); }
    });
    input.addEventListener('blur', () => setTimeout(() => { items = []; renderList(); }, 100));
    input.addEventListener('focus', () => { items = suggestions(); renderList(); });

    const del = renaming ? h('button', { class: 'btn small ghost danger-text', onclick: () => {
      if (armedDelete) return finish({ action: 'delete', path: original });
      armedDelete = true;
      del.textContent = `Delete ${baseOf(original)} for good`;
      del.classList.add('danger');
    } }, 'Delete file') : null;

    queueMicrotask(() => {
      refresh();
      // Select the name without its extension, like a file manager does.
      const t = typeOf(input.value);
      const start = dirOf(input.value).length;
      const end = input.value.length - (t ? t.ext.length : 0);
      if (renaming) input.setSelectionRange(start, end); else input.setSelectionRange(input.value.length, input.value.length);
    });

    return [
      h('h2', { class: 'dlg-title' }, renaming ? 'Rename or delete' : 'New file'),
      h('p', { class: 'dlg-text muted' }, renaming
        ? h('span', {}, 'In ', h('code', {}, `${project}/`), '. Change the path to move the file into another folder.')
        : h('span', {}, 'In ', h('code', {}, `${project}/`), '. Type a path. Folders that do not exist yet are made for you.')),
      h('label', { class: 'dlg-label', for: 'dlg-path' }, 'Type'),
      chips,
      h('label', { class: 'dlg-label', for: 'dlg-path' }, 'Path'),
      h('div', { class: 'dlg-combo' },
        h('span', { class: 'dlg-prefix', 'aria-hidden': 'true' }, `${project}/`),
        Object.assign(input, { id: 'dlg-path' }),
        list),
      status,
      h('div', { class: 'dlg-actions' },
        del,
        h('span', { class: 'grow' }),
        h('span', { class: 'dlg-keys muted' }, h('kbd', {}, 'Tab'), ' completes ', h('kbd', {}, 'Esc'), ' closes'),
        h('button', { class: 'btn small ghost', onclick: () => finish(null) }, 'Cancel'),
        submit),
    ];
  }, { label: renaming ? 'Rename or delete file' : 'New file', wide: true });
}
