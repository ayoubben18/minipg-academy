// A small client for rust-analyzer, the Rust language server. It speaks LSP (JSON-RPC
// with Content-Length headers) over the child's stdin and stdout. The app uses it only for
// completions and hover, so the editor can suggest names as you type.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const CONTENT_MODIFIED = -32801;

export class RustAnalyzer {
  constructor(root, { detached = false } = {}) {
    this.root = root;
    this.detached = detached; // true for a folder of loose .rs files (no Cargo.toml)
    this.proc = null;
    this.ready = false;       // true once indexing is done
    this.failed = null;
    this.nextId = 1;
    this.pending = new Map();
    this.docs = new Map();    // uri -> { version, text }
    this.buf = Buffer.alloc(0);
    this.starting = null;
    this.files = new Set();   // detached mode: every loose .rs file rust-analyzer should know
  }

  options() {
    return {
      checkOnSave: false,
      files: { watcher: 'server' },
      cargo: { buildScripts: { enable: false } },
      procMacro: { enable: false },
      cachePriming: { enable: true },
      completion: { autoimport: { enable: true }, callable: { snippets: 'fill_arguments' } },
      ...(this.detached ? { linkedProjects: [...this.files] } : {}),
    };
  }

  start(files = []) {
    for (const f of files) this.files.add(f);
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const proc = spawn('rust-analyzer', [], { cwd: this.root, stdio: ['pipe', 'pipe', 'ignore'] });
      this.proc = proc;
      proc.on('error', (e) => { this.failed = e.message; this.rejectAll(e); });
      proc.on('exit', (code) => {
        if (!this.failed) this.failed = `rust-analyzer exited (${code})`;
        this.rejectAll(new Error(this.failed));
        this.proc = null; this.starting = null; this.ready = false; this.docs.clear();
      });
      proc.stdout.on('data', (chunk) => this.onData(chunk));
      this.failed = null;
      await this.request('initialize', {
        processId: process.pid,
        rootUri: pathToFileURL(this.root).href,
        workspaceFolders: [{ uri: pathToFileURL(this.root).href, name: 'workspace' }],
        initializationOptions: this.options(),
        capabilities: {
          textDocument: {
            completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], labelDetailsSupport: true, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } } },
            hover: { contentFormat: ['markdown', 'plaintext'] },
            synchronization: { didSave: false },
          },
          workspace: { configuration: true, didChangeWatchedFiles: { dynamicRegistration: false } },
          window: { workDoneProgress: false },
          experimental: { serverStatusNotification: true },
        },
      });
      this.notify('initialized', {});
    })();
    return this.starting;
  }

  rejectAll(err) {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }

  stop() { this.proc?.kill(); }

  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      const end = this.buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      const len = Number(/Content-Length: (\d+)/i.exec(this.buf.subarray(0, end).toString())?.[1]);
      if (this.buf.length < end + 4 + len) return;
      const msg = JSON.parse(this.buf.subarray(end + 4, end + 4 + len).toString());
      this.buf = this.buf.subarray(end + 4 + len);
      this.onMessage(msg);
    }
  }

  onMessage(msg) {
    if (msg.id !== undefined && msg.method) {
      // A request from the server. Answer the few it needs; null is fine for the rest.
      let result = null;
      if (msg.method === 'workspace/configuration') result = msg.params.items.map(() => this.options());
      this.write({ jsonrpc: '2.0', id: msg.id, result });
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'experimental/serverStatus') this.ready = !!msg.params.quiescent;
  }

  write(msg) {
    const body = Buffer.from(JSON.stringify(msg));
    this.proc?.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    this.proc?.stdin.write(body);
  }

  request(method, params, timeoutMs = 15000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); this.write({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id } }); reject(new Error(`${method} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method, params) { this.write({ jsonrpc: '2.0', method, params }); }

  // Tell the server what the editor holds, which may differ from the file on disk.
  sync(file, text) {
    if (this.detached && !this.files.has(file)) {
      // A new practice file: ask the server to reload its config, which now lists it.
      this.files.add(file);
      this.notify('workspace/didChangeConfiguration', { settings: {} });
    }
    const uri = pathToFileURL(file).href;
    const doc = this.docs.get(uri);
    if (!doc) {
      this.docs.set(uri, { version: 1, text });
      this.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'rust', version: 1, text } });
    } else if (doc.text !== text) {
      doc.version += 1; doc.text = text;
      this.notify('textDocument/didChange', { textDocument: { uri, version: doc.version }, contentChanges: [{ text }] });
    }
    return uri;
  }

  // The editor saved or reloaded files from disk: drop open copies so disk wins again.
  closeAll() {
    for (const uri of this.docs.keys()) this.notify('textDocument/didClose', { textDocument: { uri } });
    this.docs.clear();
  }

  async complete(file, text, line, character) {
    const uri = this.sync(file, text);
    try {
      return await this.request('textDocument/completion', { textDocument: { uri }, position: { line, character } });
    } catch (e) {
      if (e.code === CONTENT_MODIFIED) return null;
      throw e;
    }
  }

  async resolve(item) {
    try { return await this.request('completionItem/resolve', item); } catch { return item; }
  }

  async hover(file, text, line, character) {
    const uri = this.sync(file, text);
    try {
      return await this.request('textDocument/hover', { textDocument: { uri }, position: { line, character } });
    } catch (e) {
      if (e.code === CONTENT_MODIFIED) return null;
      throw e;
    }
  }
}
