// Small helpers shared by every screen.

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// `code`, **bold** and [text](url). Nothing else, so Rust's * and & stay safe.
export const md = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
export const mdEl = (tag, s, cls) => h(tag, { class: cls, html: md(s) });

export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json', 'X-Academy': '1' } : { 'X-Academy': '1' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

export function toast(msg) {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
}

export function colorCompiler(text) {
  return esc(text).split('\n').map((line) => {
    if (/^error/.test(line)) return `<span class="c-err">${line}</span>`;
    if (/^warning/.test(line)) return `<span class="c-warn">${line}</span>`;
    if (/^\s*(=\s*)?help/.test(line)) return `<span class="c-help">${line}</span>`;
    if (/^\s*(=\s*)?note/.test(line)) return `<span class="c-note">${line}</span>`;
    if (/^\s*-->/.test(line)) return `<span class="c-loc">${line}</span>`;
    if (/^[\s\d|]*[\^-]+/.test(line) && /\^/.test(line)) return `<span class="c-caret">${line}</span>`;
    return line;
  }).join('\n');
}

// Shows the result of compiling and running something.
export function renderOutput(box, r) {
  box.replaceChildren();
  box.className = 'output';
  if (!r) return;
  if (r.error) { box.append(h('div', { class: 'out-head bad' }, r.error)); return; }
  if (r.phase === 'compile') {
    const errs = (r.stderr.match(/^error/gm) ?? []).length;
    box.append(
      h('div', { class: 'out-head bad' }, `It did not compile${errs > 1 ? ` (${errs} errors)` : ''}`, h('span', { class: 'out-tip' }, 'Read the first error first. The help: lines often say the fix.')),
      h('pre', { class: 'compiler', html: colorCompiler(r.stderr) }),
    );
    return;
  }
  const panicked = r.exitCode === 101;
  const head = r.timedOut ? ['warn', 'Stopped after 5 seconds. Is there a loop that never ends?']
    : panicked ? ['bad', 'It crashed while running (panic)'] : ['good', 'It ran'];
  box.append(h('div', { class: `out-head ${head[0]}` }, head[1]));
  box.append(h('pre', { class: 'stdout' }, r.stdout === '' ? '(no output)' : r.stdout));
  if (r.stderr) box.append(h('pre', { class: 'compiler', html: colorCompiler(r.stderr) }));
  const warnCount = (r.warnings?.match(/^warning/gm) ?? []).length;
  if (warnCount) {
    box.append(h('details', { class: 'warnings', open: true }, h('summary', {}, `${warnCount} warning${warnCount > 1 ? 's' : ''}, safe to ignore for now`), h('pre', { class: 'compiler', html: colorCompiler(r.warnings) })));
  }
}

export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function addDays(day, n) {
  const d = new Date(day + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export function programFor(item) {
  if (!item.wrap) return item.code;
  const body = item.code.split('\n').map((l) => (l ? '    ' + l : l)).join('\n');
  return `fn main() {\n${body}\n}\n`;
}

export const humanize = (name) => name.replace(/^.*::/, '').replace(/_/g, ' ');

// Let append and replaceChildren take nulls and nested arrays, like h() does. Without this,
// `el.append(cond ? x : null)` would print the word "null".
if (typeof Element !== 'undefined') {
  const clean = (f) => function (...kids) { return f.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false && k !== '')); };
  for (const proto of [Element.prototype, DocumentFragment.prototype]) {
    proto.append = clean(proto.append);
    proto.replaceChildren = clean(proto.replaceChildren);
  }
}
