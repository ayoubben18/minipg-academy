const rs = String.raw;

export default {
  goal: 'Follow one query from psql through every part of real Postgres to the bytes on disk and back. Learn which part of this course builds each piece of minipg.',
  sections: [
    {
      type: 'read', id: 'map', title: 'The whole map',
      blocks: [
        'You type `SELECT name FROM users WHERE id = 42;` and press Enter. A few milliseconds later a row comes back. This lesson follows that query the whole way, starting with the whole map.',
        { svg: `<svg viewBox="0 0 640 540" role="img" aria-label="psql connects to the postmaster, which forks a backend process. Inside the backend the query goes through parser, analyzer and rewriter, planner and executor. The executor reads and changes pages in shared buffers and writes WAL records to WAL buffers, both in shared memory. Background processes write those out to the data files under base and the WAL files under pg_wal. Each box is tagged with the minipg part that builds it">
  <rect x="10" y="30" width="140" height="50" rx="3" class="box"/><text x="80" y="52" text-anchor="middle" class="t">psql</text><text x="80" y="70" text-anchor="middle" class="lbl">client · p3, p14</text>
  <path class="arrow" d="M80 80 V128"/><text x="88" y="108" class="lbl">1 connect</text>
  <rect x="10" y="130" width="140" height="50" rx="3" class="box"/><text x="80" y="152" text-anchor="middle" class="t">postmaster</text><text x="80" y="170" text-anchor="middle" class="lbl">port 5432 · p14</text>
  <path class="arrow" d="M150 155 H198"/><text x="156" y="148" class="lbl">2 fork</text>
  <path class="arrow-o" d="M150 68 H213"/><text x="156" y="61" class="lbl">3 query</text>

  <rect x="200" y="20" width="250" height="300" rx="3" class="frame"/>
  <text x="212" y="40" class="lbl">backend process, one per connection</text>
  <rect x="215" y="50" width="220" height="40" rx="3" class="box"/><text x="227" y="75" class="t">parser</text><text x="423" y="75" text-anchor="end" class="lbl">p4, p11</text>
  <rect x="215" y="100" width="220" height="40" rx="3" class="box"/><text x="227" y="125" class="t">analyzer, rewriter</text><text x="423" y="125" text-anchor="end" class="lbl">p11</text>
  <rect x="215" y="150" width="220" height="40" rx="3" class="box"/><text x="227" y="175" class="t">planner</text><text x="423" y="175" text-anchor="end" class="lbl">p10, p12</text>
  <rect x="215" y="200" width="220" height="40" rx="3" class="hot"/><text x="227" y="225" class="t">executor</text><text x="423" y="225" text-anchor="end" class="lbl">p5, p12</text>
  <path class="arrow" d="M325 90 V98"/><path class="arrow" d="M325 140 V148"/><path class="arrow" d="M325 190 V198"/>
  <path class="arrow" d="M310 240 V358"/><text x="318" y="285" class="lbl">read and change</text><text x="318" y="301" class="lbl">pages (bufmgr)</text>
  <path class="arrow" d="M435 225 H540 V358"/><text x="548" y="290" class="lbl">log changes</text>

  <text x="470" y="30" class="lbl">background processes</text>
  <rect x="470" y="40" width="160" height="32" rx="3" class="box"/><text x="482" y="61">checkpointer</text><text x="620" y="61" text-anchor="end" class="lbl">p13</text>
  <rect x="470" y="80" width="160" height="32" rx="3" class="box"/><text x="482" y="101">background writer</text><text x="620" y="101" text-anchor="end" class="lbl">p9</text>
  <rect x="470" y="120" width="160" height="32" rx="3" class="box"/><text x="482" y="141">walwriter</text><text x="620" y="141" text-anchor="end" class="lbl">p13</text>
  <rect x="470" y="160" width="160" height="32" rx="3" class="ghost"/><text x="482" y="181" class="lbl">autovacuum, others</text>

  <rect x="200" y="335" width="430" height="80" rx="3" class="frame"/>
  <text x="212" y="352" class="lbl">shared memory</text>
  <rect x="215" y="360" width="220" height="44" rx="3" class="hot"/><text x="227" y="387" class="mono">shared_buffers</text><text x="423" y="387" text-anchor="end" class="lbl">p9</text>
  <rect x="455" y="360" width="160" height="44" rx="3" class="lend"/><text x="467" y="387" class="mono">WAL buffers</text><text x="605" y="387" text-anchor="end" class="lbl">p13</text>

  <path class="arrow" d="M345 404 V463"/><text x="352" y="440" class="lbl">write dirty pages</text>
  <path class="arrow-b" d="M260 463 V406"/><text x="160" y="440" class="lbl blue">read on a miss</text>
  <path class="arrow" d="M535 404 V463"/><text x="542" y="440" class="lbl">at commit</text>

  <rect x="10" y="455" width="620" height="78" rx="3" class="frame"/>
  <text x="22" y="475" class="lbl">disk: the data directory</text>
  <text x="22" y="495" class="mono">$PGDATA/</text>
  <rect x="215" y="465" width="220" height="58" rx="3" class="box"/><text x="227" y="487" class="mono">base/16384/16389</text><text x="227" y="508" class="lbl">tables, indexes: 8 KB pages</text><text x="423" y="487" text-anchor="end" class="lbl">p6 to p10</text>
  <rect x="455" y="465" width="160" height="58" rx="3" class="box"/><text x="467" y="487" class="mono">pg_wal/</text><text x="467" y="508" class="lbl">16 MB log segments</text>

  <text x="10" y="230" class="lbl">tags: the minipg part</text>
  <text x="10" y="248" class="lbl">that builds a small</text>
  <text x="10" y="266" class="lbl">version of that box</text>
</svg>`, caption: 'Read it top to bottom: connect, understand the query, run it, touch pages in memory, and only later on disk.' },
        'The map has three kinds of thing. **Processes** are programs running at the same time (psql, the postmaster, your backend, the background helpers). **Shared memory** is a region of RAM that every Postgres process can see. **Files** make up the data directory on disk, where everything lives when the power is off.',
        { table: { head: ['box', 'its job in one line', 'Postgres source', 'minipg'], rows: [
          ['psql', 'Reads your input, sends SQL, prints the rows.', '`src/bin/psql/`', 'p3 (our REPL), p14'],
          ['postmaster', 'Listens for connections, starts one backend each.', '`src/backend/postmaster/postmaster.c`', 'p14'],
          ['parser', 'Turns text into a syntax tree. It only checks grammar.', '`src/backend/parser/scan.l`, `gram.y`', 'p4, p11'],
          ['analyzer', 'Looks up names in the catalog: which table, which column, which type.', '`src/backend/parser/analyze.c`', 'p11 (catalog)'],
          ['rewriter', 'Expands views and rules.', '`src/backend/rewrite/`', 'not built'],
          ['planner', 'Picks the cheapest way: full scan, index scan, join order.', '`src/backend/optimizer/`', 'p10, p12 (`EXPLAIN`)'],
          ['executor', 'Runs the plan, pulling one row at a time.', '`src/backend/executor/`', 'p5, p12'],
          ['heap access', 'Reads and writes rows inside table pages.', '`src/backend/access/heap/heapam.c`', 'p6, p8'],
          ['buffer manager', 'Keeps hot pages in shared memory.', '`src/backend/storage/buffer/bufmgr.c`', 'p9'],
          ['storage manager', 'Reads and writes 8 KB blocks of files.', '`src/backend/storage/smgr/md.c`', 'p7, p8'],
          ['B-tree index', 'Finds a row by key without a full scan.', '`src/backend/access/nbtree/`', 'p10'],
          ['WAL', 'Logs every change before it touches the data files.', '`src/backend/access/transam/xlog.c`', 'p13'],
        ] } },
        { note: 'You do not need to remember the source paths. They are there so that later, when you want to see how the real thing does it, you know where to look. The Postgres source is very readable C.' },
      ],
    },
    {
      type: 'read', id: 'connect', title: 'Connecting: postmaster, backends and the wire protocol',
      blocks: [
        'psql and the server are two separate programs, often on two computers. They talk over a TCP connection by sending **messages**, in a format called the Postgres **wire protocol**.',
        { svg: `<svg viewBox="0 0 640 320" role="img" aria-label="Sequence: psql connects to the postmaster on port 5432. The postmaster forks a backend. psql sends a startup message, the backend answers authentication ok and ready for query. psql sends a Query message, the backend answers with a row description, data rows, command complete and ready for query">
  <rect x="20" y="10" width="120" height="34" rx="3" class="box"/><text x="80" y="32" text-anchor="middle" class="t">psql</text>
  <rect x="260" y="10" width="120" height="34" rx="3" class="box"/><text x="320" y="32" text-anchor="middle" class="t">postmaster</text>
  <rect x="480" y="10" width="140" height="34" rx="3" class="hot"/><text x="550" y="32" text-anchor="middle" class="t">backend</text>
  <path class="ghost" d="M80 44 V312 M320 44 V312"/>
  <path class="ghost" d="M550 92 V312"/>
  <path class="arrow" d="M80 74 H318"/><text x="200" y="67" text-anchor="middle" class="lbl">TCP connect, port 5432</text>
  <path class="arrow" d="M320 100 H478"/><text x="400" y="93" text-anchor="middle" class="lbl">fork(): a new process</text>
  <path class="arrow" d="M80 134 H548"/><text x="200" y="127" text-anchor="middle" class="mono">StartupMessage: user, database</text>
  <path class="arrow-b" d="M550 166 H82"/><text x="200" y="159" text-anchor="middle" class="mono">AuthenticationOk ... Z</text>
  <path class="arrow-o" d="M80 206 H548"/><text x="200" y="199" text-anchor="middle" class="mono">Q  SELECT name FROM users ...</text>
  <path class="arrow-b" d="M550 246 H82"/><text x="200" y="239" text-anchor="middle" class="mono">T  (columns)   D  (one per row)</text>
  <path class="arrow-b" d="M550 286 H82"/><text x="200" y="279" text-anchor="middle" class="mono">C  SELECT 1    Z  (ready)</text>
  <text x="330" y="190" class="lbl">back to listening</text>
</svg>`, caption: 'One letter starts each message: Q for query, T for row description, D for a data row, C for command complete, Z for ready for query.' },
        { steps: [
          'psql opens a TCP connection to port 5432, where the **postmaster** listens. The postmaster is the first Postgres process, and it starts all the others.',
          'The postmaster calls `fork()`. The operating system copies the process, and the copy becomes a **backend** that serves only this connection. The postmaster goes back to listening.',
          'psql sends a startup message (user name, database name). The backend checks the password and answers `ReadyForQuery`.',
          'Then psql sends a `Query` message with your SQL text. The backend answers with the column names and one `DataRow` per row. Then it sends `CommandComplete` with the tag psql prints (like `SELECT 1` or `INSERT 0 1`), and `ReadyForQuery` again.',
        ] },
        { svg: `<svg viewBox="0 0 640 130" role="img" aria-label="A Query message as bytes: the letter Q, a 4-byte big-endian length 27, then the SQL text and a zero byte">
  <rect x="10" y="30" width="50" height="40" class="hot"/><text x="35" y="55" text-anchor="middle" class="mono">Q</text>
  <rect x="60" y="30" width="140" height="40" class="lend"/><text x="130" y="55" text-anchor="middle" class="mono">00 00 00 1b</text>
  <rect x="200" y="30" width="380" height="40" class="box"/><text x="390" y="55" text-anchor="middle" class="mono">SELECT name FROM users</text>
  <rect x="580" y="30" width="50" height="40" class="box"/><text x="605" y="55" text-anchor="middle" class="mono">00</text>
  <text x="10" y="90" class="lbl">1 byte: type</text>
  <text x="60" y="20" class="lbl">4 bytes: length 27, big-endian</text>
  <text x="260" y="20" class="lbl">22 bytes of SQL text</text>
  <text x="580" y="20" class="lbl">end</text>
  <text x="10" y="118" class="lbl">the length counts itself (4) + the text (22) + the zero byte (1) = 27, but not the type byte</text>
</svg>`, caption: 'Every message after startup has this shape. You will parse these bytes in part 14.' },
        'Ask your own Postgres to show its processes, and you see the map:',
        { terminal: `$ ps -e -o pid,command | grep postgres
  501 /usr/lib/postgresql/17/bin/postgres -D /var/lib/postgresql/17/main
  502 postgres: checkpointer
  503 postgres: background writer
  505 postgres: walwriter
  506 postgres: autovacuum launcher
  507 postgres: logical replication launcher
  812 postgres: ayoub shop [local] idle` },
        'Process 501 is the postmaster. The last line is a backend: user `ayoub`, database `shop`, connected through a local socket, currently idle. Open a second psql and a second backend line appears.',
        { mem: 'Each backend is a whole process with its own private memory. Its parse trees, plans and sort space (`work_mem`) live there and vanish when you disconnect. All backends share one block of **shared memory** that the postmaster sets up at startup. It holds the page cache (`shared_buffers`), the WAL buffers and the lock tables. That shared block is how many processes, one per connection, still see one database.' },
        { pg: 'The backend\'s main loop is `PostgresMain` in `src/backend/tcop/postgres.c` ("tcop" is the traffic cop). For a `Query` message it calls `exec_simple_query`, which runs parse, analyze, rewrite, plan and execute in order. The next section follows those steps. In part 14 minipg uses a thread per connection instead of a process, because threads are simpler in Rust. The design stays the same.' },
      ],
    },
    {
      type: 'read', id: 'brain', title: 'Understanding the query: parser, analyzer, rewriter, planner, executor',
      blocks: [
        'Inside the backend, the SQL text goes through five stages. Each takes the previous stage\'s output and turns it into something closer to "do this".',
        { svg: `<svg viewBox="0 0 640 400" role="img" aria-label="Five stages, each with its output. Parser: a raw parse tree. Analyzer: a query tree with table and column ids. Rewriter: the same query with views expanded. Planner: a plan, index scan using users_pkey. Executor: rows, one at a time">
  <text x="10" y="18" class="mono">SELECT name FROM users WHERE id = 42</text>
  <path class="arrow" d="M110 24 V38"/>
  <rect x="10" y="40" width="200" height="48" rx="3" class="box"/><text x="22" y="60" class="t">parser</text><text x="22" y="79" class="lbl">parser/scan.l, gram.y</text>
  <rect x="260" y="40" width="370" height="48" rx="3" class="box"/><text x="272" y="60" class="mono">SelectStmt: target name, from users,</text><text x="272" y="79" class="mono">where (id = 42). Names not checked.</text>
  <rect x="10" y="102" width="200" height="48" rx="3" class="box"/><text x="22" y="122" class="t">analyzer</text><text x="22" y="141" class="lbl">parser/analyze.c</text>
  <rect x="260" y="102" width="370" height="48" rx="3" class="lend"/><text x="272" y="122" class="mono">Query: users = table oid 16389,</text><text x="272" y="141" class="mono">id = column 1 (int4), name = column 2</text>
  <rect x="10" y="164" width="200" height="48" rx="3" class="box"/><text x="22" y="184" class="t">rewriter</text><text x="22" y="203" class="lbl">rewrite/rewriteHandler.c</text>
  <rect x="260" y="164" width="370" height="48" rx="3" class="ghost"/><text x="272" y="193" class="mono">same Query (users is not a view)</text>
  <rect x="10" y="226" width="200" height="48" rx="3" class="box"/><text x="22" y="246" class="t">planner</text><text x="22" y="265" class="lbl">optimizer/plan/planner.c</text>
  <rect x="260" y="226" width="370" height="48" rx="3" class="hot"/><text x="272" y="246" class="mono">Plan: Index Scan using users_pkey</text><text x="272" y="265" class="mono">cost 8.30, about 1 row expected</text>
  <rect x="10" y="288" width="200" height="48" rx="3" class="hot"/><text x="22" y="308" class="t">executor</text><text x="22" y="327" class="lbl">executor/execMain.c</text>
  <rect x="260" y="288" width="370" height="48" rx="3" class="ok"/><text x="272" y="308" class="mono">rows, pulled one at a time:</text><text x="272" y="327" class="mono">('bob')</text>
  <path class="arrow" d="M110 88 V100"/><path class="arrow" d="M110 150 V162"/><path class="arrow" d="M110 212 V224"/><path class="arrow" d="M110 274 V286"/>
  <path class="arrow" d="M210 64 H258"/><path class="arrow" d="M210 126 H258"/><path class="arrow" d="M210 188 H258"/><path class="arrow" d="M210 250 H258"/><path class="arrow" d="M210 312 H258"/>
  <text x="10" y="364" class="lbl">left: the stage and where it lives in src/backend/. right: what it hands to the next stage.</text>
  <text x="10" y="384" class="lbl">only the executor touches data. Everything above it works on trees in memory.</text>
</svg>`, caption: 'The parser builds a tree, and the analyzer resolves its names and types. The planner turns the tree into a plan, and the executor runs the plan to produce rows.' },
        { terms: [
          ['parser', 'Splits the text into tokens (words, numbers, symbols) and checks the grammar. `SELEC name` fails here with `syntax error`. It does not know whether `users` exists.'],
          ['analyzer', 'Looks every name up in the **catalog**, the tables that describe tables (`pg_class`, `pg_attribute`). `FROM userz` fails here: `relation "userz" does not exist`.'],
          ['rewriter', 'Replaces views with the query that defines them. For a plain table it changes nothing.'],
          ['planner', 'Lists the ways to run the query and estimates the cost of each from table statistics. Then it picks the cheapest.'],
          ['executor', 'Runs the plan, which is a tree of nodes like Seq Scan, Index Scan, Filter, Sort. Each node asks its child for the next row.'],
        ] },
        'You can ask the planner what it chose. `EXPLAIN` stops before the executor and prints the plan:',
        { terminal: `shop=> EXPLAIN SELECT name FROM users WHERE id = 42;
                               QUERY PLAN
-------------------------------------------------------------------------
 Index Scan using users_pkey on users  (cost=0.29..8.30 rows=1 width=6)
   Index Cond: (id = 42)
(2 rows)

shop=> EXPLAIN SELECT name FROM users WHERE name = 'bob';
                        QUERY PLAN
----------------------------------------------------------
 Seq Scan on users  (cost=0.00..180.00 rows=1 width=6)
   Filter: (name = 'bob'::text)
(2 rows)` },
        'The two queries read the same table with different plans. There is an index on `id` (the primary key made one), so the first query jumps straight to the row. There is none on `name`, so the second reads every page of the table. That is called a **sequential scan**.',
        { mem: 'The executor works lazily. The top node asks its child for one row, and that child asks its own child, down to the scan. The scan reads one tuple from one page. Rows flow up one at a time, so a `SELECT` over a billion rows never holds a billion rows in memory. This is the **iterator model** (also called Volcano), and you will build it in part 12 with a Rust trait.' },
        { philosophy: 'minipg keeps the same split in a smaller form. Its parser only knows grammar (part 4, then a real one in part 11). A catalog handles names (part 11), and the executor is made of small operators (part 12). Each is its own module, so you can test each one alone.', title: 'The same stages in minipg' },
      ],
    },
    {
      type: 'quiz', id: 'check-front', title: 'Check yourself',
      questions: [
        { id: 'q-backend', q: 'Three psql windows are connected to one Postgres server. How many backend processes serve them?',
          choices: ['One, shared by all', 'Three, one per connection', 'One per CPU core'], answer: 1,
          explain: 'The postmaster forks one backend process per connection. They share data through shared memory.' },
        { id: 'q-userz', q: 'Which stage reports this error?', runnable: false, code: `shop=> SELECT name FROM userz;
ERROR:  relation "userz" does not exist`,
          choices: ['The parser', 'The analyzer', 'The executor'], answer: 1,
          explain: 'The grammar is fine, so the parser accepts it. The analyzer looks `userz` up in the catalog and finds nothing.' },
        { id: 'q-selec', q: 'Which stage reports this error?', runnable: false, code: `shop=> SELEC name FROM users;
ERROR:  syntax error at or near "SELEC"`,
          choices: ['The parser', 'The analyzer', 'The planner'], answer: 0,
          explain: 'This is a grammar error. The parser rejects it before any name is looked up.' },
        { id: 'q-explain', q: 'What does `EXPLAIN` show?', choices: ['The rows, more slowly', 'The plan the planner chose, without running it', 'The parse tree'], answer: 1,
          explain: '`EXPLAIN` prints the plan tree with cost estimates. `EXPLAIN ANALYZE` also runs it and shows real times.' },
        { id: 'q-msg', q: 'In the wire protocol, which message carries your SQL text to the server?', choices: ['`D` (DataRow)', '`Q` (Query)', '`Z` (ReadyForQuery)'], answer: 1,
          explain: 'The client sends `Q` with the text. The server answers with `T` (row description), `D` per row, `C` (command complete) and `Z` (ready).' },
      ],
    },
    {
      type: 'read', id: 'pages', title: 'Down to the disk: pages, heap files and the buffer pool',
      blocks: [
        'The plan says "Index Scan on users". The executor now needs real rows. Here is where they live.',
        { terminal: `shop=> SELECT pg_relation_filepath('users');
 pg_relation_filepath
----------------------
 base/16384/16389
(1 row)

shop=> SHOW block_size;
 block_size
------------
 8192
(1 row)` },
        'The table `users` is one file, `$PGDATA/base/16384/16389`: database number 16384, table file number 16389 (the numbers are object ids, OIDs, given out by Postgres). The file is a list of **pages** (also called blocks), each exactly 8192 bytes. Block 0 is bytes 0 to 8191, block 1 is the next 8192, and so on.',
        'Finding a page is arithmetic: multiply the block number by 8192. A file also never grows past 1 GB (131072 pages). After that, Postgres starts `16389.1`, then `16389.2`. Run this to see where some blocks live:',
        { code: rs`
const BLCKSZ: u64 = 8192; // bytes per page
const RELSEG_SIZE: u64 = 131_072; // pages per 1 GB file

fn main() {
    for block in [0, 3, 131_071, 131_072, 200_000] {
        let segment = block / RELSEG_SIZE;
        let offset = (block % RELSEG_SIZE) * BLCKSZ;
        let file = if segment == 0 {
            String::from("16389")
        } else {
            format!("16389.{segment}")
        };
        println!("block {block:>7} is in file {file:<8} at byte {offset}");
    }
}`, run: true },
        { terms: [
          ['`const BLCKSZ: u64 = 8192;`', 'a constant, a named value fixed at compile time (lesson 1.13). The names copy the ones in the Postgres source.'],
          ['`block / RELSEG_SIZE`', 'integer division, which drops the remainder. It says which 1 GB file the block is in.'],
          ['`block % RELSEG_SIZE`', 'the remainder of that division: the block\'s number inside its file'],
          ['`let file = if ... { ... } else { ... };`', 'an `if` is an expression, so its result can go into a variable. Both branches must give the same type, here a `String`.'],
          ['`{block:>7}` and `{file:<8}`', 'width and alignment. `>7` right-aligns in 7 characters, and `<8` left-aligns in 8, so the columns line up.'],
        ] },
        { h: 'Inside one page' },
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="An 8 KB heap page: a 24-byte header, then line pointers 1, 2 and 3 growing forward, free space in the middle, and tuples 3, 2 and 1 growing backward from the end. Each line pointer points to its tuple. Below, tuple 2 up close: a 23-byte header with xmin, xmax, cid, ctid and flags, then the column values">
  <path class="arrow-b" d="M75 40 V14 H590 V38"/><path class="arrow-b" d="M105 40 V22 H510 V38"/><path class="arrow-b" d="M135 40 V30 H435 V38"/>
  <rect x="10" y="40" width="50" height="60" class="box"/><text x="35" y="66" text-anchor="middle" class="lbl">header</text><text x="35" y="84" text-anchor="middle" class="lbl">24 B</text>
  <rect x="60" y="40" width="30" height="60" class="lend"/><text x="75" y="75" text-anchor="middle" class="mono">1</text>
  <rect x="90" y="40" width="30" height="60" class="lend"/><text x="105" y="75" text-anchor="middle" class="mono">2</text>
  <rect x="120" y="40" width="30" height="60" class="lend"/><text x="135" y="75" text-anchor="middle" class="mono">3</text>
  <rect x="150" y="40" width="250" height="60" class="ghost"/><text x="275" y="75" text-anchor="middle" class="lbl">free space</text>
  <rect x="400" y="40" width="70" height="60" class="hot"/><text x="435" y="75" text-anchor="middle" class="mono">tuple 3</text>
  <rect x="470" y="40" width="80" height="60" class="hot"/><text x="510" y="75" text-anchor="middle" class="mono">tuple 2</text>
  <rect x="550" y="40" width="80" height="60" class="hot"/><text x="590" y="75" text-anchor="middle" class="mono">tuple 1</text>
  <text x="60" y="118" class="lbl blue">line pointers grow forward</text>
  <text x="630" y="118" text-anchor="end" class="lbl">tuples grow backward from the end</text>
  <text x="10" y="134" class="lbl">byte 0</text><text x="630" y="134" text-anchor="end" class="lbl">byte 8191</text>
  <path class="arrow" d="M510 100 V160"/>
  <text x="10" y="155" class="lbl">tuple 2 up close: a 23-byte header, then the column values</text>
  <rect x="10" y="164" width="70" height="40" class="box"/><text x="45" y="189" text-anchor="middle" class="mono">xmin</text>
  <rect x="80" y="164" width="70" height="40" class="box"/><text x="115" y="189" text-anchor="middle" class="mono">xmax</text>
  <rect x="150" y="164" width="60" height="40" class="box"/><text x="180" y="189" text-anchor="middle" class="mono">cid</text>
  <rect x="210" y="164" width="80" height="40" class="box"/><text x="250" y="189" text-anchor="middle" class="mono">ctid</text>
  <rect x="290" y="164" width="120" height="40" class="box"/><text x="350" y="189" text-anchor="middle" class="mono">flags, hoff</text>
  <rect x="410" y="164" width="220" height="40" class="hot"/><text x="520" y="189" text-anchor="middle" class="mono">id 2 | name 'bob'</text>
  <text x="10" y="228" class="lbl">xmin: the transaction that inserted it. xmax: the one that deleted or replaced it (0 if none).</text>
  <text x="10" y="248" class="lbl">its address, the TID, is (block 0, line pointer 2). Indexes store this address.</text>
</svg>`, caption: 'This layout is called a slotted page. A row can move inside the page while its line pointer number stays the same, so addresses stay valid.' },
        { terms: [
          ['page header', '24 bytes at the start: the LSN of the last WAL record that changed the page, a checksum, and `pd_lower` and `pd_upper`, the two ends of the free space.'],
          ['line pointer (ItemId)', 'A 4-byte slot: where the tuple starts in this page and how long it is. Numbered from 1.'],
          ['tuple', 'One stored row: a header (`HeapTupleHeaderData`, 23 bytes) and the column values as bytes.'],
          ['TID / ctid', 'A tuple\'s address: (block number, line pointer number). `(0,2)` is block 0, slot 2.'],
          ['heap', 'Postgres\'s name for a table\'s file of pages, where rows go in no particular order.'],
        ] },
        { terminal: `shop=> SELECT ctid, * FROM users;
 ctid  | id | name
-------+----+-------
 (0,1) |  1 | alice
 (0,2) |  2 | bob
 (0,3) |  3 | chen
(3 rows)` },
        { h: 'The buffer pool keeps pages in memory' },
        'Reading from disk is about a thousand times slower than reading RAM. So the executor never reads a file directly. It asks the **buffer manager** for "block 0 of users", and the buffer manager keeps recently used pages in `shared_buffers`.',
        { svg: `<svg viewBox="0 0 640 270" role="img" aria-label="The executor asks for users block 0. The buffer manager looks it up in a hash table. On a hit it returns the buffer. On a miss it picks a victim buffer with the clock sweep, writes it out first if it is dirty, then reads the block from the file into it. Below, shared buffers as a row of slots with a clock hand">
  <rect x="10" y="20" width="160" height="50" rx="3" class="hot"/><text x="22" y="42" class="t">executor</text><text x="22" y="60" class="lbl">wants users, block 0</text>
  <path class="arrow" d="M170 45 H218"/>
  <rect x="220" y="20" width="190" height="50" rx="3" class="box"/><text x="232" y="42" class="t">buffer lookup</text><text x="232" y="60" class="lbl">hash table: page to slot</text>
  <path class="arrow" d="M410 45 H438"/><text x="414" y="36" class="lbl">hit</text>
  <rect x="440" y="20" width="190" height="50" rx="3" class="ok"/><text x="452" y="42" class="t">use it</text><text x="452" y="60" class="lbl">no disk read</text>
  <path class="arrow" d="M315 70 V108"/><text x="323" y="94" class="lbl">miss</text>
  <rect x="220" y="110" width="190" height="50" rx="3" class="box"/><text x="232" y="132" class="t">pick a victim slot</text><text x="232" y="150" class="lbl">clock sweep</text>
  <path class="arrow" d="M410 135 H438"/>
  <rect x="440" y="110" width="190" height="50" rx="3" class="err"/><text x="452" y="132" class="t">if dirty, write it</text><text x="452" y="150" class="lbl">its WAL must be on disk first</text>
  <path class="arrow" d="M535 160 V188"/>
  <rect x="440" y="190" width="190" height="50" rx="3" class="lend"/><text x="452" y="212" class="t">read the block</text><text x="452" y="230" class="lbl">8 KB at offset 0 × 8192</text>
  <text x="10" y="198" class="lbl">shared_buffers: 16384 slots of 8 KB (128 MB)</text>
  <rect x="10" y="208" width="24" height="30" class="box"/><rect x="34" y="208" width="24" height="30" class="hot"/><rect x="58" y="208" width="24" height="30" class="box"/><rect x="82" y="208" width="24" height="30" class="box"/><rect x="106" y="208" width="24" height="30" class="hot"/><rect x="130" y="208" width="24" height="30" class="box"/><rect x="154" y="208" width="24" height="30" class="box"/><rect x="178" y="208" width="24" height="30" class="box"/><rect x="202" y="208" width="24" height="30" class="hot"/><rect x="226" y="208" width="24" height="30" class="box"/><rect x="250" y="208" width="24" height="30" class="box"/><rect x="274" y="208" width="24" height="30" class="ghost"/>
  <path class="arrow-o" d="M142 262 V242"/><text x="150" y="262" class="lbl">clock hand: skips recently used slots</text>
  <text x="10" y="180" class="lbl">orange = dirty: changed in memory, not yet on disk</text>
</svg>`, caption: 'A hit costs a hash lookup. A miss costs a disk read, and maybe a write first.' },
        { mem: 'There are two caches. Postgres asks the OS to `read` 8 KB at offset `block × 8192`. The OS may already have those bytes in its own page cache (the one from part 1). So a "miss" in `shared_buffers` often ends as a copy from RAM, with no disk access. That double caching is one reason `shared_buffers` defaults to a modest 128 MB.' },
        { pg: '`ReadBuffer` in `src/backend/storage/buffer/bufmgr.c` does the lookup. The clock sweep that picks a victim is `StrategyGetBuffer` in `freelist.c`. Each slot has a usage count that the hand lowers as it passes, and a slot is taken when its count reaches 0. The page layout is in `src/include/storage/bufpage.h`, the tuple header in `src/include/access/htup_details.h`. `BLCKSZ` is 8192, fixed when Postgres is compiled.' },
        { deep: [
          'Everything Postgres stores is a plain file that you could list with `ls`:',
          { terminal: `$PGDATA/
  base/                one folder per database, named by its OID
    16384/             the shop database
      16389            users: the heap, 8 KB pages
      16389_fsm        free space map: which pages have room
      16389_vm         visibility map: pages with only visible rows
      16392            users_pkey: the B-tree index, also 8 KB pages
  global/              tables shared by all databases, like pg_database
  pg_wal/              the write-ahead log, 16 MB segment files
  pg_xact/             commit status of every transaction
  postgresql.conf      settings, like shared_buffers` },
        ], title: 'Go deeper: the whole data directory' },
      ],
    },
    {
      type: 'read', id: 'wal', title: 'Changing data safely: the WAL and the background writers',
      blocks: [
        'Reading is the easy direction. Now run `UPDATE users SET name = \'bobby\' WHERE id = 2;` and follow the write.',
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="Timeline in two lanes, memory and disk. 1: the page is changed in a shared buffer and marked dirty. 2: a WAL record goes into WAL buffers. 3: at commit, the WAL is written and fsynced to pg_wal. 4: the client gets COMMIT. 5: later, the checkpointer writes the dirty page to the table file">
  <text x="10" y="62" class="lbl">memory</text>
  <text x="10" y="172" class="lbl">disk</text>
  <path class="ghost" d="M10 118 H630"/>
  <rect x="70" y="30" width="110" height="58" rx="3" class="hot"/><text x="82" y="52" class="t">1 UPDATE</text><text x="82" y="70" class="lbl">page changed,</text><text x="82" y="84" class="lbl">marked dirty</text>
  <rect x="195" y="30" width="110" height="58" rx="3" class="lend"/><text x="207" y="52" class="t">2 WAL record</text><text x="207" y="70" class="lbl">into WAL</text><text x="207" y="84" class="lbl">buffers</text>
  <rect x="310" y="140" width="110" height="58" rx="3" class="ok"/><text x="322" y="162" class="t">3 COMMIT</text><text x="322" y="180" class="lbl">write + fsync</text><text x="322" y="194" class="lbl">pg_wal/</text>
  <rect x="430" y="30" width="90" height="58" rx="3" class="box"/><text x="442" y="52" class="t">4 reply</text><text x="442" y="70" class="lbl">client sees</text><text x="442" y="84" class="lbl">COMMIT</text>
  <rect x="530" y="140" width="100" height="58" rx="3" class="ghost"/><text x="542" y="162" class="t">5 later</text><text x="542" y="180" class="lbl">checkpointer</text><text x="542" y="194" class="lbl">writes page</text>
  <path class="arrow" d="M180 59 H193"/><path class="arrow" d="M290 88 L330 138"/><path class="arrow" d="M420 150 L455 90"/><path class="arrow" d="M520 75 L560 138"/>
  <text x="10" y="228" class="lbl">a crash between 4 and 5 loses nothing: the change is in pg_wal/, and recovery replays it.</text>
  <text x="10" y="248" class="lbl">the write-ahead rule: a change reaches the WAL on disk before the changed page does.</text>
</svg>`, caption: 'At commit, Postgres writes only a small log record, appended in order. The scattered 8 KB pages are written later, in bulk.' },
        'This is how Postgres makes commits durable and still fast. A WAL record is small and is appended to the end of one file, so writing and fsyncing it is quick. The changed pages can be anywhere in the table files, and writing them at every commit would mean many slow random writes. So the pages wait in memory, dirty, and are written later.',
        { terms: [
          ['WAL', 'Write-ahead log: an append-only record of every change ("in block 0 of users, slot 2 now holds this tuple"). Files in `pg_wal/`.'],
          ['LSN', 'Log sequence number: a position in the WAL, like a byte offset. Each page header stores the LSN of the last record that changed it.'],
          ['checkpoint', 'A moment when every dirty page has been written to the data files. Recovery only needs the WAL from the last checkpoint onward.'],
          ['recovery', 'After a crash, Postgres starts at the last checkpoint and replays (redoes) the WAL records, so every committed change is back.'],
        ] },
        { table: { head: ['background process', 'what it does', 'why'], rows: [
          ['checkpointer', 'Every few minutes, writes all dirty pages and records a checkpoint.', 'Keeps recovery short and lets old WAL files be recycled.'],
          ['background writer', 'Writes some dirty pages ahead of time.', 'So a backend that needs a free slot rarely has to write one itself.'],
          ['walwriter', 'Flushes WAL buffers to disk regularly.', 'Helps transactions that do not wait for their own fsync.'],
          ['autovacuum', 'Cleans out old row versions left by updates and deletes.', 'MVCC never overwrites in place, so dead versions pile up.'],
        ] } },
        { mem: 'Follow the bytes of `bobby`. They start in the backend\'s memory while the executor builds the new tuple. Then they sit in a shared buffer (RAM, shared memory), and a description of the change goes into the WAL buffers (RAM). At commit, the WAL record goes to the OS page cache and, after fsync, to disk in `pg_wal/`. Much later the page reaches the table file `base/16384/16389`, first in the OS page cache and then on disk when the checkpointer fsyncs it.' },
        { pg: 'Inserting WAL records is `XLogInsert` and flushing is `XLogFlush`, both in `src/backend/access/transam/xlog.c`. Before the buffer manager writes a dirty page, it calls `XLogFlush` up to that page\'s LSN. That one check enforces "WAL before data". minipg follows the same rule in part 13, with a much simpler log.' },
      ],
    },
    {
      type: 'quiz', id: 'check-storage', title: 'Check the storage side',
      questions: [
        { id: 'q-segment', q: 'What does this print?', wrap: true, code: rs`
let block: u64 = 131_073;
let segment = block / 131_072;
let offset = (block % 131_072) * 8192;
println!("{segment} {offset}");`,
          choices: ['`1 8192`', '`0 1073750016`', '`1 0`'], answer: 0,
          explain: 'Block 131073 is the second block of the second 1 GB file (`16389.1`): segment 1, and 1 × 8192 bytes into it.' },
        { id: 'q-blcksz', q: 'Block 3 of a Postgres table file starts at which byte offset?', choices: ['3', '3 × 4096 = 12288', '3 × 8192 = 24576'], answer: 2,
          explain: 'Pages are 8192 bytes (BLCKSZ) and numbered from 0, so block 3 starts at 3 × 8192 = 24576.' },
        { id: 'q-ctid', q: 'A row has `ctid = (5,3)`. What does that mean?', choices: ['Row 5 of transaction 3', 'Block 5 of the table file, line pointer 3 in that page', 'Byte 5, length 3'], answer: 1,
          explain: 'A TID is (block number, line pointer number). The line pointer then says where in the page the tuple sits.' },
        { id: 'q-hit', q: 'The executor needs a page that is already in `shared_buffers`. What happens?', choices: ['It is read from disk anyway, to be safe', 'It is used straight from shared memory, no read', 'The OS page cache is checked first'], answer: 1,
          explain: 'A buffer hit means the page is already in shared memory. Skipping the disk read is what the buffer pool is for.' },
        { id: 'q-commit-writes', q: 'When `COMMIT` returns, what has Postgres certainly fsynced to disk?', choices: ['The changed table pages', 'The WAL records of the transaction', 'Both'], answer: 1,
          explain: 'Only the WAL must be on disk at commit. Dirty pages are written later by the checkpointer and background writer. After a crash, the WAL rebuilds them.' },
        { id: 'q-wal-rule', q: 'Why may a dirty page not be written to disk before the WAL records that changed it?', choices: ['Because the disk would be too busy', 'Because after a crash the page could hold a change that the log does not know about', 'It may, because the order does not matter'], answer: 1,
          explain: 'Recovery trusts the WAL. If a page held changes that never reached the log, an uncommitted or half-done change could survive. So the WAL goes to disk first and the data after.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-map', q: 'Draw the journey of a SELECT: from psql to the rows on disk and back. Name each box.', draw: true,
          a: 'psql connects to the postmaster, which forks a backend. In the backend: parser, analyzer, rewriter, planner, executor. The executor asks the buffer manager for pages in shared_buffers. On a miss they are read from base/<db>/<table> files of 8 KB pages. Rows go back to psql as D messages.' },
        { id: 'r-stages', q: 'What does each of the five stages hand to the next?', a: 'Parser: a raw parse tree (grammar only). Analyzer: a query tree with names resolved to catalog ids and types. Rewriter: the query with views expanded. Planner: a plan tree with chosen scans and joins. Executor: rows, one at a time.' },
        { id: 'r-page', q: 'Draw an 8 KB heap page. Where do line pointers and tuples go?', draw: true,
          a: 'A 24-byte header at the start, then line pointers (4 bytes each) growing forward, free space in the middle, tuples growing backward from the end. Each line pointer holds its tuple\'s offset and length. A tuple has a 23-byte header (xmin, xmax, cid, ctid, flags) then its column values.' },
        { id: 'r-buffer', q: 'What happens on a miss in the buffer pool?', a: 'A victim slot is chosen by clock sweep. If it is dirty it is written out first (after the WAL up to its LSN is flushed). Then the wanted block is read from the file at offset block × 8192 into that slot.' },
        { id: 'r-wal', q: 'Why is writing the WAL at commit cheaper than writing the changed pages, and what happens after a crash?', a: 'The WAL is small and appended sequentially to one file, so one fsync covers it. Pages are scattered and large. After a crash, recovery replays the WAL from the last checkpoint, so committed changes come back.' },
      ],
    },
  ],
};
