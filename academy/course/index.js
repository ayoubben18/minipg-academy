// The whole course, start to finish. A lesson with `file` is written (course/lessons/<file>);
// the others show on the map with their planned steps until they are written.
// ws: which workspace the lesson's tasks use ('basics' = rust-basics/, 'minipg' = minipg/).

export const parts = [
  {
    id: 'p0', title: 'Before you start',
    lessons: [
      { id: 'p0-01', title: 'How this course works', ws: null, file: 'p0-01-how.js',
        summary: 'The loop every lesson follows, where your code lives, and what to do when you are stuck.',
        steps: [] },
      { id: 'p0-02', title: 'Your tools', ws: 'basics', file: 'p0-02-tools.js',
        summary: 'What the terminal, cargo, rustc and tests do. You pass your first test.',
        steps: ['Make your first test pass'] },
    ],
  },
  {
    id: 'p1', title: 'Rust and the machine',
    lessons: [
      { id: 'p1-01', title: 'What a computer does with your program', ws: 'basics', file: 'p1-01-computer.js',
        summary: 'How the CPU, memory and disk work together, how source code becomes machine code, what a process is, and why Rust exists.',
        steps: ['Fix a program that does not compile', 'Change what it prints'] },
      { id: 'p1-02', title: 'Bits, bytes and numbers', ws: 'basics', file: 'p1-02-bytes.js',
        summary: 'How numbers are stored in bits and bytes, which integer types Rust has, how negative numbers work, what overflow is, and how to read hex.',
        steps: ['Show a byte in binary', 'Pick the right integer type', 'Catch overflow before it happens'] },
      { id: 'p1-03', title: 'Variables, functions and control flow', ws: 'basics', file: 'p1-03-flow.js',
        summary: 'How to use let and mut, write functions with types, and control the flow with if, loop, while and for.',
        steps: ['Write functions that return values', 'Use if as an expression', 'Loop with for and while'] },
      { id: 'p1-04', title: 'Memory, part 1: the stack', ws: 'basics', file: 'p1-04-stack.js',
        summary: 'How each function call gets a frame on the stack, why the stack is fast, and what a stack overflow is.',
        steps: ['Trace a call stack', 'Write a recursive function', 'Turn recursion into a loop'] },
      { id: 'p1-05', title: 'Memory, part 2: the heap, String and Vec', ws: 'basics', file: 'p1-05-heap.js',
        summary: 'How String and Vec keep a pointer, a length and a capacity, how a Vec grows, and what growing costs.',
        steps: ['Build a String', 'Build a Vec', 'Watch capacity grow'] },
      { id: 'p1-06', title: 'Ownership', ws: 'basics', file: 'p1-06-ownership.js',
        summary: 'How Rust frees memory without a garbage collector: every value has one owner, moves change the owner, and the value is dropped at the end of its scope.',
        steps: ['Fix ownership errors', 'Return ownership from a function', 'Choose clone or move'] },
      { id: 'p1-07', title: 'Borrowing and references', ws: 'basics', file: 'p1-07-borrowing.js',
        summary: 'References are addresses with rules. You can have many readers or one writer at a time.',
        steps: ['Read through a reference', 'Change through &mut', 'Fix a borrow checker error'] },
      { id: 'p1-08', title: 'Slices, strings and UTF-8', ws: 'basics', file: 'p1-08-slices.js',
        summary: 'How &str and &[T] point into existing data with a pointer and a length, and why bytes and characters differ in UTF-8.',
        steps: ['Slice a list', 'Find the first word', 'Count bytes and characters'] },
      { id: 'p1-09', title: 'Structs and memory layout', ws: 'basics', file: 'p1-09-structs.js',
        summary: 'How to group data in a struct and add methods, and how the fields sit in memory with size, alignment and padding.',
        steps: ['Define a struct', 'Add methods', 'Measure struct sizes'] },
      { id: 'p1-10', title: 'Enums, Option and match', ws: 'basics', file: 'p1-10-enums.js',
        summary: 'How an enum holds one of several variants with data, how Option replaces null, and why match must cover every case.',
        steps: ['Model choices with an enum', 'Return Option', 'Match on everything'] },
      { id: 'p1-11', title: 'Errors as values', ws: 'basics', file: 'p1-11-errors.js',
        summary: 'How functions return errors as Result values, how ? passes them up, and when a panic is the right choice.',
        steps: ['Return a Result', 'Make your own error type', 'Chain with ?'] },
      { id: 'p1-12', title: 'Collections and iterators', ws: 'basics', file: 'p1-12-collections.js',
        summary: 'How to use Vec, HashMap, iterators and closures, and why a scan costs more than a lookup.',
        steps: ['Count words with a HashMap', 'Transform with map and filter', 'Sort and search'] },
      { id: 'p1-13', title: 'Modules, crates and tests', ws: 'basics', file: 'p1-13-modules.js',
        summary: 'How to split code with mod, pub and use, how a library differs from a binary, and how to write your own tests.',
        steps: ['Organize code into modules', 'Write your own tests'] },
      { id: 'p1-14', title: 'Traits', ws: 'basics', file: 'p1-14-traits.js',
        summary: 'How traits describe shared behaviour: Display, Debug, From and Default, your own traits, generics and dyn.',
        steps: ['Implement Display', 'Write a trait', 'Use a trait object'] },
      { id: 'p1-15', title: 'Files, the OS and the disk', ws: 'basics', file: 'p1-15-files.js',
        summary: 'What happens between write() and the disk: system calls, file descriptors, buffering, the OS page cache and fsync.',
        steps: ['Write a file', 'Read it back', 'Append and flush'] },
      { id: 'p1-16', title: 'Bytes and encoding', ws: 'basics', file: 'p1-16-encoding.js',
        summary: 'How to turn numbers and records into bytes and back, with endianness, fixed sizes and length prefixes.',
        steps: ['Encode a number as bytes', 'Encode a record', 'Decode it back'] },
    ],
  },
  {
    id: 'p2', title: 'What a database is',
    lessons: [
      { id: 'p2-01', title: 'What a database does', ws: null, file: 'p2-01-database.js',
        summary: 'What a database does for you: tables, rows and SQL, and the ACID guarantees.', steps: [] },
      { id: 'p2-02', title: "A query's journey through Postgres", ws: null, file: 'p2-02-journey.js',
        summary: 'The path a query takes through Postgres, from the connection to the disk, and which minipg part builds each stage.', steps: [] },
      { id: 'p2-03', title: 'How we will build minipg', ws: null, file: 'p2-03-philosophy.js',
        summary: 'The rules we follow when we write minipg, and the architecture it grows into.', steps: [] },
    ],
  },
  {
    id: 'p3', title: 'minipg: the prompt',
    lessons: [
      { id: 'p3-01', title: 'A prompt like psql', ws: 'minipg', file: 'p3-01-repl.js',
        summary: 'How a program reads and writes through byte streams, and how stdin ends. You build the prompt.',
        steps: ['Print the prompt and echo a line', 'Loop until end of input', 'Quit with \\q', 'Reject unknown commands like psql'] },
      { id: 'p3-02', title: 'Refactor: split the REPL into a library', ws: 'minipg', file: 'p3-02-refactor.js',
        summary: 'You split minipg into a library and a small main, and turn meta-commands into an enum.',
        steps: ['Refactor: create the library and the meta module', 'Add \\? help on the new structure'] },
    ],
  },
  {
    id: 'p4', title: 'minipg: understanding statements',
    lessons: [
      { id: 'p4-01', title: 'Parsing: from text to meaning', ws: 'minipg', file: 'p4-01-parser.js',
        summary: 'What tokens and syntax trees are and how Postgres parses. You parse insert and select.',
        steps: ['Split a statement into words', 'Parse select', 'Parse insert with its values', 'Report syntax errors like Postgres'] },
      { id: 'p4-02', title: "Refactor: one error type", ws: 'minipg', file: 'p4-02-errors.js',
        summary: 'You collect every error into one DbError type, pass errors up with ?, and remove unwrap from the library.',
        steps: ['Refactor: introduce DbError', 'Refactor: remove unwrap from the library'] },
    ],
  },
  {
    id: 'p5', title: 'minipg: a table in memory',
    lessons: [
      { id: 'p5-01', title: 'Rows and tables', ws: 'minipg', file: 'p5-01-table.js',
        summary: 'How Postgres stores rows in a heap with a schema. You keep rows in memory and select them back.',
        steps: ['Define Row and Table', 'Execute insert and select', 'Reject duplicate ids and long strings'] },
      { id: 'p5-02', title: 'Print results like psql', ws: 'minipg', file: 'p5-02-format.js',
        summary: 'You print results as aligned columns with a row count, and move the printing out of the logic.',
        steps: ['Return results instead of printing them', 'Format an aligned table', 'Refactor: a format module'] },
    ],
  },
  {
    id: 'p6', title: 'minipg: rows as bytes',
    lessons: [
      { id: 'p6-01', title: 'Serialization', ws: 'minipg', file: 'p6-01-serialize.js',
        summary: 'You give each row a fixed-size layout in bytes, with little-endian numbers and zero padding, and check that rows survive the round trip.',
        steps: ['Serialize a row', 'Deserialize it back', 'Store the table as one byte buffer'] },
    ],
  },
  {
    id: 'p7', title: 'minipg: saving to disk',
    lessons: [
      { id: 'p7-01', title: 'Durability', ws: 'minipg', file: 'p7-01-persist.js',
        summary: 'You open a database file, load it on start and write each insert, and learn what fsync protects against a crash.',
        steps: ['Open a database file from the command line', 'Load rows on start', 'Write each insert to disk', 'Flush and fsync'] },
    ],
  },
  {
    id: 'p8', title: 'minipg: pages',
    lessons: [
      { id: 'p8-01', title: 'Pages and the pager', ws: 'minipg', file: 'p8-01-pager.js',
        summary: 'Why databases read and write fixed-size pages, and how a page number and offset find a row.',
        steps: ['Read and write one page', 'Find a row by page and slot', 'Flush pages on exit', 'Refactor: a storage module'] },
    ],
  },
  {
    id: 'p9', title: 'minipg: the buffer pool',
    lessons: [
      { id: 'p9-01', title: 'Keeping hot pages in memory', ws: 'minipg', file: 'p9-01-buffer.js',
        summary: 'You keep hot pages in a fixed number of frames, track dirty pages, and evict pages when the pool is full. You also see why Postgres uses clock sweep.',
        steps: ['A buffer pool with fixed frames', 'Track dirty pages', 'Evict the least recently used page', 'Show stats with \\stats'] },
    ],
  },
  {
    id: 'p10', title: 'minipg: the B-tree index',
    lessons: [
      { id: 'p10-01', title: 'Cursors and B-tree leaves', ws: 'minipg', file: 'p10-01-btree.js',
        summary: 'Why B-trees suit disks. You walk a table with a cursor, lay out a leaf node and insert keys in order.',
        steps: ['Refactor: scan through a cursor', 'Lay out a leaf node in a page', 'Insert keys in order', 'Find a key with binary search'] },
      { id: 'p10-02', title: 'Splitting nodes', ws: 'minipg', file: 'p10-02-split.js',
        summary: 'You split a full leaf, add an internal node, and let the tree grow.',
        steps: ['Split a full leaf', 'Create an internal node', 'Search through internal nodes', 'Use the index for WHERE id = n'] },
    ],
  },
  {
    id: 'p11', title: 'minipg: real SQL',
    lessons: [
      { id: 'p11-01', title: 'A lexer and a recursive descent parser', ws: 'minipg', file: 'p11-01-sql.js',
        summary: 'You write a lexer that records positions, a grammar, and a parser that builds a syntax tree.',
        steps: ['Write a lexer', 'Parse CREATE TABLE', 'Parse INSERT ... VALUES', 'Parse SELECT ... FROM ... WHERE'] },
      { id: 'p11-02', title: 'The catalog', ws: 'minipg', file: 'p11-02-catalog.js',
        summary: 'You describe many tables and their columns in a catalog, like pg_class.',
        steps: ['Store table definitions', 'Rows with any columns', 'List tables with \\dt'] },
    ],
  },
  {
    id: 'p12', title: 'minipg: the executor',
    lessons: [
      { id: 'p12-01', title: 'Plans and the iterator model', ws: 'minipg', file: 'p12-01-executor.js',
        summary: 'You build Volcano-style operators where scan, filter and project each pull rows from the one below.',
        steps: ['An Executor trait', 'Sequential scan', 'Filter and project', 'EXPLAIN a plan'] },
    ],
  },
  {
    id: 'p13', title: 'minipg: transactions and the WAL',
    lessons: [
      { id: 'p13-01', title: 'Write-ahead logging', ws: 'minipg', file: 'p13-01-wal.js',
        summary: 'You write to the log before changing pages, and replay the log after a crash.',
        steps: ['Append WAL records', 'Recover on start', 'BEGIN, COMMIT and ROLLBACK'] },
    ],
  },
  {
    id: 'p14', title: 'minipg: speaking Postgres',
    lessons: [
      { id: 'p14-01', title: 'The wire protocol', ws: 'minipg', file: 'p14-01-wire.js',
        summary: 'You speak the Postgres protocol over a TCP socket, so the real psql can connect to minipg.',
        steps: ['Listen on a TCP port', 'Answer the startup handshake', 'Run a simple query', 'One thread per connection'] },
    ],
  },
];

export const allLessons = () => parts.flatMap((p) => p.lessons.map((l) => ({ ...l, part: p.id, partTitle: p.title })));

// Loads every written lesson. Missing files are skipped, so the course works while being written.
export async function loadCourse() {
  const stamp = Date.now(); // fresh copies, so edited lessons show up without a restart
  const lessons = [];
  for (const meta of allLessons()) {
    let content = null;
    if (meta.file) {
      try { content = (await import(`./lessons/${meta.file}?v=${stamp}`)).default; } catch (e) {
        // A missing file is a lesson not written yet. Any other error is a broken lesson: skip it
        // so the rest of the course still works, and say why.
        if (!String(e?.message ?? e).match(/Cannot find module|Failed to fetch|404|ERR_MODULE_NOT_FOUND/)) {
          console.error(`Lesson ${meta.file} could not be loaded: ${e?.message ?? e}`);
        }
      }
    }
    lessons.push({ ...meta, written: !!content, ...(content ? tidy(content) : {}) });
  }
  return { parts, lessons };
}

// Code written as rs`<newline>...` starts with a blank line; drop it everywhere code lives.
const CODE_KEYS = new Set(['code', 'starter', 'solution', 'tests']);
function tidy(v, key) {
  if (typeof v === 'string') return CODE_KEYS.has(key) ? v.replace(/^\n/, '') : v;
  if (Array.isArray(v)) return v.map((x) => tidy(x, key));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      // file maps (tests/solution of minipg tasks): tidy each file's content
      out[k] = (key === 'tests' || key === 'solution') && typeof x === 'string' ? x.replace(/^\n/, '') : tidy(x, k);
    }
    return out;
  }
  return v;
}
