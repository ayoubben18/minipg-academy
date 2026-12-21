# minipg academy: the plan

This is a slow, complete course. You learn Rust, then what happens in memory and on disk, and
then you build a small Postgres one tested step at a time. This file is the source of truth for
anyone writing lessons (people or agents). The syllabus data lives in `course/index.js`, and the
lesson format lives in `course/FORMAT.md`.

## Who it's for

Ayoub is new to Rust and knows a little low-level programming and a little about Postgres
internals. He learns best from pictures and takes his time. He wants to *understand* each
idea before coding it, write every line himself, and get real tests that say what's broken.

## How every lesson works

1. **Understand first.** Short prose, runnable examples, and one diagram per idea that shows how
   the parts connect. Notes on what happens underneath (memory, disk, the OS). Database lessons
   also show how real Postgres does it and the design philosophy we'll use in our code.
2. **Quick checks.** Questions that ask the learner to predict the output. They also feed the
   review deck.
3. **Build in small steps.** Each task changes the code a little. The learner writes it in the
   editor on the right. Real Rust tests (`cargo test`) say in plain English what's broken.
4. **Hints.** The app has no AI. Each task has 3 to 5 hints, from a nudge up to the shape of the code.
   The last resort is "Compare with the solution", a side-by-side diff of their code and ours.
5. **Refactor sessions.** When the code starts to hurt, a lesson says "let's refactor this". It
   explains what hurts and shows the file tree before and after, and the tests prove the
   behaviour didn't change.
6. **Recall.** Questions answered from memory, then spaced review after 1, 3, 7, 21 and 60 days.

## The two workspaces

- `rust-basics/` holds practice files for parts 0 and 1, one file per lesson (`p1_04_stack.rs`).
  Each has a `main()` to play in. The app keeps the tests and appends them at test time
  (compiled with `rustc --test`), so the learner's file stays clean.
- `minipg/` is the database. It is a normal cargo project that grows from `cargo new` into a
  Postgres that real `psql` can talk to. Tests live in `minipg/tests/*.rs`. They are real
  integration tests, and the learner can read them and run them with `cargo test` in a terminal.

## Syllabus (every step, start to finish)

`course/index.js` has the exact lesson list, summaries and planned steps. In short:

- **Part 0: Before you start.** How the course works, and your tools: terminal, cargo, rustc,
  tests.
- **Part 1: Rust and the machine.** What a computer does with a program; bits, bytes and
  numbers; variables, functions, control flow; the stack; the heap, String and Vec;
  ownership; borrowing; slices and UTF-8; structs and memory layout; enums, Option and match;
  errors as values; collections and iterators; modules, crates and tests; traits; files, the
  OS and the disk; bytes and encoding.
- **Part 2: What a database is.** What a database does; a query's journey through Postgres;
  how we'll build minipg (philosophy and target architecture).
- **Part 3 onwards: building minipg.** Each part opens with an "understand" lesson. The parts
  cover the prompt (REPL) and a refactor into a library; statements (parser) and a unified
  error type; a table in memory and psql-style output; rows as bytes; saving to disk; pages and
  the pager; the buffer pool; the B-tree index (two lessons); real SQL (lexer, parser, catalog);
  the executor (iterator model, EXPLAIN); WAL and transactions; and the Postgres wire protocol,
  so `psql` can connect.

## Code philosophy for minipg (say it in lessons, follow it in solutions)

1. **Always working.** Every step ends with all tests passing, and steps stay small.
2. **Tests describe behaviour first.** Each step's tests are the spec. Read them before coding.
3. **One module per idea.** `meta`, `parser`, `table`, `row`, `pager` and so on, so files stay
   small.
4. **Errors are values.** Library code returns `Result`, and only `main` decides what to print.
   No `unwrap()` in library code once errors are taught (part 4).
5. **Functional core, imperative shell.** Logic returns data, and `main` or the REPL does the
   I/O.
6. **No dependencies.** Only the standard library, so no code is hidden from the learner.
7. **No `unsafe`.** We work with low-level bytes and pages in safe Rust.
8. **Simple first, refactor when it hurts.** We design only for problems we already have.
9. **Talk like Postgres.** Same prompt style, `INSERT 0 1`, `(2 rows)`, `ERROR:  ...` messages,
   and names like `heap`, `page`, `tuple`, `catalog` where they fit.

## User-visible behaviour (the contract tests check)

- Prompt: `minipg=> ` (exact, with a trailing space, no newline).
- `\q` quits and prints nothing more. End of input (Ctrl+D) also quits.
- `\?` prints help. Unknown backslash command: `invalid command \foo` then
  `Try \? for help.` (like psql).
- Statements end at the end of the line in parts 3 to 10; semicolons optional until part 11.
- Errors print as `ERROR:  <message>` (two spaces, like Postgres).
- Insert prints `INSERT 0 1`. Select prints a psql-style aligned table then `(N rows)` or
  `(1 row)`.

## Target architecture at the end

```
minipg/
  Cargo.toml
  src/
    main.rs            thin shell: args, REPL loop or server
    lib.rs             pub mod declarations
    meta.rs            \q, \?, \dt ...
    error.rs           DbError, the one error type
    sql/               lexer.rs, parser.rs, ast.rs
    catalog.rs         tables and their columns (like pg_class/pg_attribute)
    storage/           page.rs, pager.rs, buffer_pool.rs
    access/            heap.rs (table storage), btree.rs (index)
    exec/              plan.rs, executor.rs (iterator model), format.rs (psql output)
    wal.rs             write-ahead log and recovery
    server/            protocol.rs (Postgres wire protocol), listener.rs
  tests/
    common/mod.rs      helper that runs the minipg binary with input
    repl.rs, parser.rs, table.rs, ...   one file per concern
```

The lesson solutions define the exact code at each step. Each part starts from the previous
part's final solution.

## Chain decisions

These were made in parts 3 to 5 (p3-02 to p5-02), and later lessons build on them. Change one
only in a lesson that says it is changing it.

- **Modules at the end of p5-02:** `main.rs` (about 10 lines: calls `repl::run`, prints a final
  error to stderr, exits 1), `lib.rs` (`pub mod` lines only), `repl.rs`, `meta.rs`, `parser.rs`,
  `error.rs`, `table.rs`, `executor.rs`, `format.rs`. The REPL loop lives in the library as
  `repl::run(input: impl BufRead, output: impl Write) -> Result<(), DbError>`, so tests can run it
  in-process with `&[u8]` and `Vec<u8>`. Integration tests still drive the binary.
- **Meta-commands:** `meta::MetaCommand { Quit, Help, Unknown(String) }`, `meta::parse(line)`,
  help text in `pub const meta::HELP`. New commands (`\dt`, `\stats`) add a variant, a `HELP`
  line and a `match` arm in `repl.rs`.
- **Statement syntax until part 11:** words split on whitespace (`parser::words`), keywords
  case-insensitive. `select` (nothing after it) and `insert <id> <name> <email>` (exactly three
  values). Values cannot contain spaces. No semicolons, no table name: there is one built-in
  table, `users`.
- **Statement enum:** `parser::Statement { Select, Insert { id: i32, name: String, email: String } }`.
  `parser::parse(&str) -> Result<Statement, DbError>`. Tests call `parser::parse` rather than
  building `Statement` values, so the enum can grow.
- **The users table:** `id` integer (`i32`, unique, the primary key), `name` up to 32 bytes,
  `email` up to 255 bytes (`table::NAME_MAX`, `table::EMAIL_MAX`). Lengths count **bytes**, not
  characters (Postgres counts characters), because rows become fixed-size bytes in part 6.
  Insert checks lengths first, then the duplicate id (a linear scan until the B-tree).
- **Row and Table:** `table::Row { pub id, pub name, pub email }` derives `Debug, Clone,
  PartialEq`. `Table::new()`, `insert(&mut self, Row) -> Result<(), DbError>` (all rules live
  here, nothing is added on error), `rows(&self) -> &[Row]`. The REPL owns one `Table` for the
  whole run.
- **Errors:** one `error::DbError` enum, `Debug` + `Display` + `std::error::Error`, no
  `PartialEq` (it holds `io::Error`; tests use `matches!` and `.to_string()`). Variants so far:
  `SyntaxError(String)`, `UnexpectedEnd`, `InvalidInteger(String)`, `Io(io::Error)` (with
  `From<io::Error>`), `DuplicateKey(i32)`, `ValueTooLong { max: usize }`. `Display` is exactly the
  Postgres message after `ERROR:  `; a `DETAIL:` line is part of the Display text after `\n`
  (duplicate key does this). The REPL prints statement errors as `ERROR:  {err}` and goes on;
  an I/O error ends `repl::run`. No `unwrap`/`expect` in library code.
- **Messages used (exact):** `syntax error at or near "x"`, `syntax error at end of input`,
  `invalid input syntax for type integer: "x"`, `duplicate key value violates unique constraint
  "users_pkey"` + `DETAIL:  Key (id)=(1) already exists.`, `value too long for type character
  varying(32)`. Everything goes to stdout, including errors.
- **Executor and format:** `executor::execute(Statement, &mut Table) -> Result<QueryResult,
  DbError>`, with `QueryResult { Inserted, Rows(Vec<Row>) }` (select clones the rows for now; the
  iterator model in part 12 replaces this). `format::format_result(&QueryResult) -> String` and
  `format::format_rows(&[Row]) -> String` are pure. Insert prints `INSERT 0 1`. Select prints
  psql's aligned format exactly, as checked against Postgres's regression `.out` files: column
  width = max(name, widest value) in **characters**; header names centred (odd space on the
  right) with the header line keeping trailing spaces; rule = width + 2 dashes per column joined
  by `+`; `id` right-aligned, text left-aligned, no padding after the last column; then
  `(1 row)` / `(N rows)` / `(0 rows)` and an empty line. The column names are hard-coded in
  `format.rs` until the catalog (part 11).
- **Test files that exist at the end of p5-02:** `repl_prompt.rs`, `repl_loop.rs`,
  `repl_quit.rs`, `repl_unknown.rs`, `meta.rs`, `meta_help.rs`, `parser_words.rs`,
  `parser_select.rs`, `parser_insert.rs`, `parser_errors.rs`, `repl_errors.rs`,
  `repl_statements.rs`, `error_type.rs`, `repl_lib.rs`, `table.rs`, `constraints.rs`,
  `executor.rs`, `format.rs`. `repl_statements.rs` is the file that tracks what statements
  print; replace it when the output changes. Tests that only need stable output use `hello`
  (a syntax error) or `insert` (`INSERT 0 1`).

Made in parts 6 to 9 (p6-01 to p9-01):

- **Row bytes (`row.rs`):** `ROW_SIZE` = 291: `id` i32 little-endian at 0 (4 bytes), `name` at 4
  (32 bytes), `email` at 36 (255 bytes), text UTF-8 zero-padded. Constants `ID_SIZE`,
  `NAME_SIZE`, `EMAIL_SIZE`, `*_OFFSET`. `row::serialize(&Row) -> Result<[u8; ROW_SIZE],
  DbError>` does the length checks (`ValueTooLong`); `row::deserialize(&[u8]) -> Result<Row,
  DbError>` checks length and UTF-8 and trims trailing `\0`. `Row` stays in `table.rs`.
- **New errors:** `DbError::Corrupt(String)` (Display = the message; used for bad rows, bad file
  sizes, missing pages) and `DbError::NoFreeBuffer` (`no unpinned buffers available`).
- **Command line:** `minipg [file]`. `main.rs` has `start() -> Result<(), DbError>`: `Table::open(path)`
  or `Table::new()`, then `repl::run_with(table, input, output)`. `repl::run(input, output)` =
  `run_with(Table::new(), ..)`. Startup errors print `minipg: <err>` on stderr, exit 1, no prompt.
  `run_with` ends with `table.flush()` (both `\q` and end of input `break` out of the loop).
- **Storage (`storage/`):** `pager.rs`: `PAGE_SIZE` = 4096, `type Page = [u8; PAGE_SIZE]`,
  `Pager::open(path)` (read+write+create; size must be whole pages), `Pager::memory()` (a private
  `Disk::Memory(Vec<u8>)` with the file's layout), `page_count()`, `read_page(n)`, `write_page(n,
  &Page)` (n == page_count appends; n > page_count is `Corrupt`), `sync()`. Page numbers are `usize`.
  `page.rs` (heap page): bytes 0..2 = row count (u16 LE), slot s at `2 + s * 291`,
  `ROWS_PER_PAGE` = 14 (20 bytes unused), `location(row_no) -> (page, slot)`, `row_count`,
  `slot_offset`, `read_row`, `rows`, `push_row(&mut Page, &[u8; ROW_SIZE]) -> bool`.
  `buffer_pool.rs`: `DEFAULT_FRAMES` = 64, `FrameId = usize`, `BufferPool::new(pager, frames)`,
  `fetch_page(n) -> FrameId` (pins), `page(f)`, `page_mut(f)` (marks dirty), `unpin(f)`,
  `pin_count(f)`, `new_page()` (writes a zero page through the pager, then fetches it),
  `flush_all()` (writes dirty pages, one sync), `page_count()`, `stats() -> Stats { frames, hits,
  misses, evictions }`. Eviction: least recently used unpinned frame (a fetch counter stamps
  `last_used`), dirty victims written first (no sync). `new_page` counts as a miss.
- **File format:** the database file is the heap's pages, nothing else: no file header, no
  catalog page. Page 0 is the first heap page. (p7's format, raw rows back to back, is gone.)
- **Table (`table.rs`):** `Table { pool: BufferPool }`. `new()` (memory), `open(path)`,
  `from_pager(pager, frames)`, `insert` (serialize, duplicate scan via `rows()`, push into the last
  page if it has room else `new_page`), `rows(&mut self) -> Result<Vec<Row>, DbError>` (fetch,
  decode, unpin each page), `flush()`, `stats()`. `rows` and `insert` take `&mut self`.
- **Durability:** p7 synced every insert, p8 wrote and synced the changed page per insert, p9 is
  write-back: an insert lives in the pool until eviction or `flush` (at `\q`/end of input). A crash
  loses the session's inserts. The lessons say p13's WAL restores per-insert durability. The
  planned p8 step "Flush pages on exit" moved to p9 for that reason; p8 is write-through.
- **Meta-commands:** `MetaCommand::Stats`, `\stats` prints exactly `frames: N\nhits: N\nmisses:
  N\nevictions: N\n` via `format::format_stats(&Stats)`; HELP has a `\stats` line.
- **Test files added in p6 to p9:** `row_serialize.rs`, `row_deserialize.rs`, `persist_open.rs`,
  `persist_load.rs` (builds a page by hand), `persist_insert.rs`, `persist_format.rs` (documents the
  file format; replace it when the format changes), `persist_sync.rs` (when rows reach the file;
  p9 version: after `flush`, `\q`, end of input), `pager_read.rs`, `pager_write.rs`, `page.rs`,
  `pager_memory.rs`, `table_pages.rs`, `buffer_pool.rs`, `buffer_dirty.rs`, `table_pool.rs`,
  `buffer_evict.rs`, `stats.rs`. `table_storage.rs` (p6, `Table::as_bytes`) was removed in p8.
  `stats.rs` asserts exact counts for 2 selects over a 2-page file (2 misses, then 2 hits): a
  change to how `rows()` fetches pages must keep that, or replace the file.
- **For p10+:** the B-tree will need its own page layout. Either give pages a type byte (and
  change `page.rs` and `persist_format.rs`), or keep the heap file and put the index in a second
  file with its own `Pager`. Child pointers stored in pages should be u32 LE page numbers. The
  pool's pin API (ids, not references) lets a split hold parent and child pinned at once.
- **Heap cursor (p10-01):** `storage::page::RowId { page: usize, slot: usize }` (Debug, Clone,
  Copy, PartialEq), the TID. `Table::scan() -> Cursor`, `Cursor::next_row(&mut self, &mut Table)
  -> Result<Option<(RowId, Row)>, DbError>` (fetches each heap page once, so `stats.rs` counts are
  unchanged). `rows()` is built on the cursor.
- **B-tree (p10, `src/access/`):** `node.rs` works on raw `Page`s: byte 0 = type (`LEAF` 1,
  `INTERNAL` 2), bytes 1..3 = key count (u16 LE), `HEADER_SIZE` 3, 10-byte cells from byte 3:
  key i32 LE, page u32 LE, slot u16 LE (internal cells: child page, slot 0). `MAX_KEYS` 409.
  Functions: `init_leaf`, `init_internal`, `kind -> Result<NodeKind>` (Corrupt on other bytes),
  `key_count`, `key`, `value`, `child`, `keys`, `search -> Result<usize, usize>`, `insert_cell`,
  `insert_child`, `find_child`, `split(left, right) -> separator` (mid = count/2, upper half
  moves). Internal cell 0 has key `i32::MIN` (minus infinity). `btree.rs`: `BTree { pool,
  max_keys }`, root fixed at page 0 (a root split copies the old root to a new page and rewrites
  page 0; no metapage), `new(pool)`, `with_max_keys(pool, n)` (clamped to 4..=409; tests use 4),
  `insert(key, RowId)` (DuplicateKey; splits before inserting, recursive `insert_into` returning
  `Option<(separator, right_page)>`), `get(key) -> Option<RowId>`, `keys()`, `height()`,
  `flush()`. Nodes are read and written as 4 KiB copies (private `read`/`write`), so no pin is
  held across a descent. No delete, no sibling links.
- **Index file (p10-02):** the heap file format is unchanged. The index lives in `<path>.idx`
  (`table::index_path`), with its own `Pager` and a `BufferPool` of `DEFAULT_FRAMES`. `Table {
  pool, index: BTree }`. `\stats` still reports the heap pool only. `open` and `from_pager` return
  `Result`; when the index has 0 pages and the heap has some, the index is rebuilt from the heap
  with the cursor. `Table::get(id) -> Option<Row>` (index, then one heap fetch), `Table::fetch(RowId)
  -> Row`. Duplicate checks use the index (0 heap fetches). `flush` flushes heap then index.
  `table_pool.rs` and `buffer_evict.rs` were replaced (`.expect` on `from_pager`).
- **SQL front end (p11-01, `src/sql/`):** `lexer.rs`: `TokenKind { Word(lowercase), Number(String),
  Text(String), Symbol(&'static str) }`, `Token { kind, text, position }` (byte offset),
  `tokenize`, `statement_end(text) -> Option<usize>`. `!=` lexes as `<>`. `ast.rs`: `Statement {
  CreateTable { name, columns }, Insert { table, values }, Select { projection, table, filter:
  Option<Expr> } }`, `ColumnDef { name, data_type, primary_key }`, `DataType { Integer,
  Varchar(usize) }`, `Value { Integer(i64), Text(String) }`, `Projection { All, Columns }`, `Expr {
  Column, Literal, Compare { left, op, right }, And, Or }` (Box children), `CompareOp { Eq, NotEq,
  Less, LessEq, Greater, GreaterEq }`. `parser.rs`: `parse(sql)` (one statement, optional `;`),
  grammar in the file's top comment, `RESERVED` = and create from into or primary select table
  values where. The old `src/parser.rs` and its four test files are gone; `executor.rs` and
  `format.rs` stay at `src/` (no `exec/` folder yet).
- **Errors after p11-01:** `SyntaxError { near, position }`, `UnexpectedEnd { position }` (=
  statement length), `UnterminatedString { text, position }`, `DbError::position() ->
  Option<usize>`, `UndefinedTable(String)` (`relation "x" does not exist`),
  `FeatureNotSupported(String)` (whole message), `TooManyValues`, `NotNull(column)`. Tests match
  variants with `{ .. }` so shapes can change. `format::format_error(&err, sql)` prints `ERROR:
  msg` plus `LINE n: ...` and a caret line (indent = prefix length + character column).
- **Executor after p11-01:** `execute(Statement, &mut Table)`; only table `users` (anything else
  is UndefinedTable). CREATE TABLE -> FeatureNotSupported. SELECT only `*`; filter only `id =
  <int>` (via `Table::get`); others FeatureNotSupported. `executor::row_from_values(&[Value])`
  maps 3 values to a Row with Postgres's casts ('7' fills an integer, 5 fills text).
- **REPL after p11-01:** a statement ends at `;` outside quotes. `run_with` keeps a buffer;
  prompt `minipg=> ` when empty, `minipg-> ` when continuing. Several statements per line run in
  order; a lone `;` prints nothing; at end of input a leftover statement without `;` runs (psql
  file behaviour); `\q` drops it. Meta-commands are recognised only at the start of a line.
  Every REPL test types statements with `;`.
- **Rows and tables after p11-02:** `table::Row = Vec<Value>` in column order (the struct and
  `row::serialize/deserialize` are gone). `row::encode(values, columns)` / `decode(bytes,
  columns)`; `page.rs` is bytes-only (`rows_per_page(row_size)`, `row_bytes`, `push_row(&[u8])`).
  `Table::new(def)`, `open(path, def)`, `from_pager(pager, def, frames)`, `def()`. A table without
  a primary key gets a memory pager for its unused index, so no `.idx` file.
- **Catalog after p11-02:** `catalog.rs`: `TableDef { name, columns: Vec<ColumnDef> }` with
  `row_size`, `column(name)`, `primary_key()`, `check()`; `users()`, `pg_class()` (oid, relname
  varchar(63)), `pg_attribute()` (attrelid, attname, atttypid, attlen, attnum, attprimary, all
  integer but attname); consts `FIRST_OID` 16384, `PG_CLASS_OID` 1259, `PG_ATTRIBUTE_OID` 1249,
  `INT4_TYPE` 23, `VARCHAR_TYPE` 1043; `class_row`, `attribute_rows`, `read_defs`. Only integer
  primary keys. Next oid = 16384 + number of user tables (no DROP).
- **Database after p11-02:** `database.rs`: `Database { dir: Option<String>, class, attribute,
  tables }`; `memory()`, `open(dir)` (`create_dir_all`; files `dir/1259`, `dir/1249`,
  `dir/<oid>`, `dir/<oid>.idx`), `table_mut(name)`, `create_table(def)`, `table_names()` (sorted),
  `stats()` (user tables only, so `\stats` output is unchanged), `flush()` (catalog too). A new
  database is bootstrapped with `users` (Postgres starts empty; kept so every earlier test and
  habit works). The command-line path is now a folder. Each table has its own 64-frame pool.
- **Errors added in p11-02/p12-01:** `UniqueViolation { table, column, key }` (Postgres's
  `<table>_pkey` message; `DuplicateKey(i32)` stays the B-tree's own error), `NotNull { table,
  column }`, `DuplicateTable`, `DuplicateColumn`, `InvalidTableDefinition(msg)`,
  `UndefinedColumn`, `DatatypeMismatch(msg)`.
- **Executor after p12-01:** folder `src/exec/`: `mod.rs` (`execute(Statement, &mut Database)`,
  `QueryResult { CreatedTable, Inserted, Rows { columns: Vec<String>, rows } }`,
  `row_from_values(values, def)`), `format.rs` (`format_rows(columns, rows)`, `format_tables`),
  `executor.rs` (`trait Executor { fn next(&mut self, table: &mut Table) -> Result<Option<Row>,
  DbError> }`; `SeqScan`, `IndexScan`, `Filter { Box<dyn Executor>, Expr }`, `Project { input,
  Vec<usize> }`), `expr.rs` (`matches`, `value`; text compares by bytes, text vs integer reads
  the text as a number), `plan.rs` (`Plan` enum, `plan_select`, `columns`, `build`, `explain`,
  `show`). Index scan only for `<pk> = <int literal>`. Nodes take the table in `next` (single
  table, no joins). `Statement::Explain(Box<Statement>)`, SELECT only; result is one column
  `QUERY PLAN`; Filter/Project print as `  Filter:` / `  Output:` under the scan line, no costs.
- **Tests replaced in p11-02/p12-01:** each replaced file starts with an `Updated in p11-02:` or
  `Updated in p12-01:` line. `row_serialize.rs` and `row_deserialize.rs` were removed; the
  `persist_*` tests now treat the database as a folder.
- **WAL after p13-01:** `wal.rs`: `crc32` (bitwise, poly 0xEDB88320), `HEADER_SIZE` 8, kinds
  `PAGE` 1 / `COMMIT` 2, `Record { Page { file, page_no: u32, image: Box<Page> }, Commit }`,
  `encode`, `decode -> Option<(Record, usize)>`, `read_records -> (Vec<Record>, usize)`. Layout:
  `[len u32 LE][crc32 of body u32 LE][kind][page_no u32 LE][name_len u8][name][4096 image]`
  (4115 bytes for `16384`); commit is 9 bytes. `Wal { file, len }`: `open(path) -> (Wal,
  records)` cuts a torn tail with `set_len`, `append -> u64` LSN (byte offset), `sync`, `reset`.
  `redo(dir, records)` writes committed groups only, pads with zero pages, syncs each file.
  Physical full-page images at every commit (no LSN in pages, redo is idempotent).
- **Commit and recovery after p13-01:** `Database { ..., wal: Option<Wal>, state: TxState }`.
  `commit()`: page records of every dirty page in every pool (`pools()`: 1259, 1249, then `<oid>`,
  `<oid>.idx`), then Commit, fsync the log, then `BufferPool::write_dirty` (no fsync). `flush()`
  is a checkpoint: flush every pool, then `wal.reset()`. `open` recovers: `Wal::open`, `redo`,
  `trim_files` (cut trailing zero pages from every file but `wal`), `reset`. The folder now holds
  `wal` (`persist_format.rs` replaced). Crash tests: `tests/crash/mod.rs` (`kill_after`,
  `save_files` + `power_cut`).
- **Transactions after p13-01:** `Statement::{Begin, Commit, Rollback}` (optional `TRANSACTION` /
  `WORK`, words not reserved). `TxState { Idle, InBlock, Failed }`, `begin`, `rollback`
  (`discard_dirty` on every pool, which also trims the pager, then truncate `tables` to pg_class's
  row count), `fail`. `exec::execute` runs a statement then commits if Idle; an error rolls back
  when Idle, else fails the block; in a failed block everything but COMMIT/ROLLBACK is
  `InFailedTransaction` (25P02) and COMMIT answers ROLLBACK. `exec::execute_sql(sql, db)` parses
  too (a parse error fails a block); the REPL uses it. `QueryResult::{Begin, Commit, Rollback}`
  print their tag. The REPL checkpoints at exit only when Idle (quitting abandons a block).
  No-steal (`BufferPool::set_no_steal`) is on for every pool a Database owns, so a block can
  change at most 64 pages per table (`NoFreeBuffer`). Rolled-back CREATE TABLE leaves empty
  files that the next CREATE TABLE reuses. No MVCC.
- **Server after p14-01:** `minipg --listen <port> [dir]` (bad port: `InvalidInteger`); binds
  127.0.0.1, prints `LOG:  listening on IPv4 address "127.0.0.1", port N` (port 0 = any).
  `server/protocol.rs`: protocol 3.0 messages (big-endian), `read_startup`, `parse_startup ->
  Startup { Encryption, Cancel, Params }` (SSL/GSS answered `N`), `read_message`, builders for R,
  S (six PARAMETERS, server_version 17.0), K (pid, key 0), Z (I/T/E), T (types from the first row:
  int4 23 or varchar 1043), D, C (Postgres tags; EXPLAIN is `SELECT n`), I, E (S, V, C, M, D split
  on `\nDETAIL:  `, P in characters from 1). `DbError::ProtocolViolation` (08P01) and
  `DbError::sqlstate()`. Simple Query only, statements split with `lexer::statement_end`, an
  error skips the rest; any message but Q/X is a protocol violation. `Arc<Mutex<Database>>`, a
  thread per connection; a client keeps the guard while its block is open (serial
  transactions); a session's end rolls back an open block and checkpoints. Tests use the Rust
  client in `tests/server/mod.rs`; no psql needed. psql 18 connects (`\dt` fails: pg_catalog).
