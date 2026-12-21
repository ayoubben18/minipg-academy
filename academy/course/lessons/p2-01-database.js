const rs = String.raw;

export default {
  goal: 'Know the five jobs a database does, read tables and basic SQL, and understand the ACID promises through the failures they prevent.',
  sections: [
    {
      type: 'read', id: 'jobs', title: 'Five jobs',
      blocks: [
        'A **database** is a separate program that stores an app\'s data and answers questions about it. Take a shop app with customers, products and orders. Many people use it at once, from many computers, and the shop loses money if one order disappears.',
        'The app could keep that data in its own memory and files, but most apps use a database.',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Three app processes send SQL to one database server, which does five jobs: store, find, change, keep safe and share, on top of files on disk">
  <rect x="10" y="20" width="130" height="40" rx="3" class="box"/><text x="75" y="45" text-anchor="middle">shop website</text>
  <rect x="10" y="75" width="130" height="40" rx="3" class="box"/><text x="75" y="100" text-anchor="middle">phone app</text>
  <rect x="10" y="130" width="130" height="40" rx="3" class="box"/><text x="75" y="155" text-anchor="middle">psql (you)</text>
  <path class="arrow" d="M140 40 L218 85"/><path class="arrow" d="M140 95 H218"/><path class="arrow" d="M140 150 L218 105"/>
  <text x="150" y="190" class="lbl">SQL in, rows out</text>
  <rect x="220" y="20" width="410" height="150" rx="3" class="hot"/>
  <text x="425" y="44" text-anchor="middle" class="t">database server</text>
  <rect x="235" y="60" width="70" height="44" rx="3" class="box"/><text x="270" y="87" text-anchor="middle">store</text>
  <rect x="315" y="60" width="70" height="44" rx="3" class="box"/><text x="350" y="87" text-anchor="middle">find</text>
  <rect x="395" y="60" width="70" height="44" rx="3" class="box"/><text x="430" y="87" text-anchor="middle">change</text>
  <rect x="475" y="60" width="70" height="44" rx="3" class="ok"/><text x="510" y="80" text-anchor="middle">keep</text><text x="510" y="96" text-anchor="middle">safe</text>
  <rect x="555" y="60" width="65" height="44" rx="3" class="lend"/><text x="587" y="87" text-anchor="middle">share</text>
  <text x="425" y="135" text-anchor="middle" class="lbl">only this program reads and writes the data</text>
  <path class="arrow" d="M425 170 V198"/>
  <rect x="220" y="200" width="410" height="40" rx="3" class="box"/>
  <text x="425" y="225" text-anchor="middle" class="mono">files on disk</text>
</svg>`, caption: 'Only the database reads and writes the files. That is what lets it keep its promises.' },
        { terms: [
          ['store', 'Keep the data, on disk, after the program and the computer stop.'],
          ['find', 'Answer questions like "the order with id 42" or "all orders from today" fast, without reading everything.'],
          ['change', 'Insert, update and delete, while keeping the rest intact.'],
          ['keep safe', 'Survive crashes and power cuts, and refuse data that breaks the rules.'],
          ['share', 'Let many users read and write at the same time without stepping on each other.'],
        ] },
        'Each job has its own part of this course. You build store in parts 6 to 8 and find (the B-tree) in part 10. Change comes in parts 5 and 11, keep safe in parts 7 and 13 (the WAL), and a first taste of share in part 14.',
        { pg: 'Postgres is a **client/server** database. The server is a program called `postgres` that runs all the time. Clients like `psql` or your app connect to it over the network. SQLite works the other way. It is a library inside your app that reads the database file directly. minipg starts like SQLite (one program) and grows into a server in part 14.' },
      ],
    },
    {
      type: 'read', id: 'tables', title: 'Tables, rows, columns and SQL',
      blocks: [
        'A relational database keeps data in **tables**. A table is a grid with a fixed set of named, typed columns, and any number of rows.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="The accounts table with columns id, name and balance. One row is highlighted, one column is highlighted, and the schema line above names the column types">
  <text x="20" y="22" class="lbl">schema: the shape every row must have</text>
  <text x="20" y="42" class="mono">accounts (id int, name text, balance int)</text>
  <rect x="20" y="60" width="90" height="34" class="lend"/><text x="65" y="82" text-anchor="middle" class="t">id</text>
  <rect x="110" y="60" width="150" height="34" class="box"/><text x="185" y="82" text-anchor="middle" class="t">name</text>
  <rect x="260" y="60" width="120" height="34" class="box"/><text x="320" y="82" text-anchor="middle" class="t">balance</text>
  <rect x="20" y="94" width="90" height="34" class="lend"/><text x="65" y="116" text-anchor="middle" class="mono">1</text>
  <rect x="110" y="94" width="150" height="34" class="box"/><text x="185" y="116" text-anchor="middle" class="mono">alice</text>
  <rect x="260" y="94" width="120" height="34" class="box"/><text x="320" y="116" text-anchor="middle" class="mono">100</text>
  <rect x="20" y="128" width="90" height="34" class="lend"/><text x="65" y="150" text-anchor="middle" class="mono">2</text>
  <rect x="110" y="128" width="150" height="34" class="hot"/><text x="185" y="150" text-anchor="middle" class="mono">bob</text>
  <rect x="260" y="128" width="120" height="34" class="hot"/><text x="320" y="150" text-anchor="middle" class="mono">50</text>
  <rect x="20" y="162" width="90" height="34" class="lend"/><text x="65" y="184" text-anchor="middle" class="mono">3</text>
  <rect x="110" y="162" width="150" height="34" class="box"/><text x="185" y="184" text-anchor="middle" class="mono">chen</text>
  <rect x="260" y="162" width="120" height="34" class="box"/><text x="320" y="184" text-anchor="middle" class="mono">0</text>
  <rect x="20" y="128" width="360" height="34" class="window"/>
  <path class="arrow" d="M388 145 H440"/><text x="448" y="140">a row</text><text x="448" y="158" class="lbl">one record: one account</text>
  <path class="arrow-b" d="M65 215 V200"/><text x="80" y="222" class="lbl blue">a column: one field of every row, with one type</text>
  <path class="arrow" d="M440 184 H388"/><text x="448" y="182">a cell</text><text x="448" y="200" class="lbl">one value: the int 0</text>
</svg>`, caption: 'Rows are records, columns are fields. The schema says which columns exist and what type each holds.' },
        { terms: [
          ['table', 'A named set of rows that all have the same columns. Postgres also calls it a **relation**.'],
          ['row', 'One record. Postgres calls a stored row a **tuple**.'],
          ['column', 'One named, typed field. Postgres calls it an **attribute**.'],
          ['schema', 'The list of columns and their types. The database refuses a row that does not fit it.'],
          ['primary key', 'A column (here `id`) whose value is unique, so it names exactly one row.'],
        ] },
        { h: 'SQL describes the result you want' },
        'You talk to the database in **SQL**. A SQL statement describes the result you want, and the database works out the steps. Here is a whole session in `psql`, with what Postgres answers:',
        { terminal: `shop=> CREATE TABLE accounts (id int PRIMARY KEY, name text, balance int);
CREATE TABLE
shop=> INSERT INTO accounts VALUES (1, 'alice', 100);
INSERT 0 1
shop=> INSERT INTO accounts VALUES (2, 'bob', 50);
INSERT 0 1
shop=> SELECT * FROM accounts;
 id | name  | balance
----+-------+---------
  1 | alice |     100
  2 | bob   |      50
(2 rows)

shop=> SELECT name FROM accounts WHERE id = 2;
 name
------
 bob
(1 row)

shop=> UPDATE accounts SET balance = balance - 10 WHERE id = 1;
UPDATE 1
shop=> DELETE FROM accounts WHERE id = 2;
DELETE 1` },
        { table: { head: ['statement', 'what it does', 'Postgres answers'], rows: [
          ['`CREATE TABLE`', 'Defines a new table and its schema.', '`CREATE TABLE`'],
          ['`INSERT INTO ... VALUES`', 'Adds a row.', '`INSERT 0 1` (the 0 is a leftover field, always 0 today; 1 is the row count)'],
          ['`SELECT ... FROM ... WHERE`', 'Reads rows that match a condition, and the columns you name.', 'an aligned table, then `(N rows)`'],
          ['`UPDATE ... SET ... WHERE`', 'Changes values in matching rows.', '`UPDATE n`'],
          ['`DELETE FROM ... WHERE`', 'Removes matching rows.', '`DELETE n`'],
        ] } },
        'Look at `WHERE id = 2`. It names the row, and the database picks the fastest way to find it, such as a full read or the index. That choice, the **plan**, is the subject of the next lesson.',
        { mem: 'On disk the data is bytes. Each row becomes a run of bytes (part 6). Rows are packed into fixed-size blocks called pages (part 8), and a table is a file of pages. SQL shows you a grid, and minipg will manage the bytes underneath it.' },
        { note: 'minipg starts much smaller: one built-in table and two statements, `insert` and `select`, in parts 4 and 5. Real `CREATE TABLE` and `WHERE` arrive in part 11.' },
      ],
    },
    {
      type: 'quiz', id: 'check-tables', title: 'Check yourself',
      questions: [
        { id: 'q-row-name', q: 'In Postgres vocabulary, what is a stored row called?', choices: ['A relation', 'A tuple', 'An attribute'], answer: 1,
          explain: 'A stored row is a tuple. A table is a relation, and a column is an attribute.' },
        { id: 'q-insert-out', q: 'What does Postgres print after this statement succeeds?', runnable: false, code: `INSERT INTO accounts VALUES (3, 'chen', 0);`,
          choices: ['`INSERT 1`', '`INSERT 0 1`', '`(1 row)`'], answer: 1,
          explain: 'In `INSERT 0 1`, the first number is an old object id field that is always 0 now. The second is the number of rows inserted. minipg prints the same thing.' },
        { id: 'q-sql-what', q: 'A SQL `SELECT` says...', choices: ['which file to read and in what order', 'what result you want, and the database decides how to get it', 'which index to use'], answer: 1,
          explain: 'SQL is declarative, which means you describe the result. The planner picks how to get it, for example a full scan or an index lookup.' },
        { id: 'q-schema', q: 'The table is `accounts (id int, name text, balance int)`. What happens?', runnable: false, code: `INSERT INTO accounts VALUES ('three', 'chen', 0);`,
          choices: ['The row is stored with id = three', 'It fails because `three` is not an integer', 'The id is set to 0'], answer: 1,
          explain: 'The schema says `id` is an `int`. Postgres answers `ERROR:  invalid input syntax for type integer: "three"` and stores nothing.' },
      ],
    },
    {
      type: 'read', id: 'acid', title: 'ACID and the failures it prevents',
      blocks: [
        'Four promises, called **ACID**, cover the "keep safe" and "share" jobs. Each letter is easiest to understand through the disaster it prevents. All four stories use a bank.',
        { h: 'A is for atomic: the crash halfway' },
        'Alice sends Bob 30. That is two changes: take 30 from Alice, give 30 to Bob. The power goes out between them.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Timeline: alice minus 30 is written, then a crash, and bob plus 30 never happens, so 30 disappears. With a transaction both changes happen or neither does">
  <text x="10" y="20" class="lbl">without a transaction</text>
  <path class="arrow" d="M10 50 H620"/>
  <rect x="30" y="30" width="150" height="40" rx="3" class="box"/><text x="105" y="55" text-anchor="middle" class="mono">alice: 100 to 70</text>
  <rect x="230" y="30" width="90" height="40" rx="3" class="err"/><text x="275" y="55" text-anchor="middle" class="t">crash</text>
  <rect x="370" y="30" width="150" height="40" rx="3" class="ghost"/><text x="445" y="55" text-anchor="middle" class="mono">bob: 50 to 80</text>
  <text x="370" y="88" class="lbl">never happens: 30 has vanished from the bank</text>
  <text x="10" y="118" class="lbl">with a transaction</text>
  <rect x="30" y="128" width="490" height="34" rx="3" class="ok"/>
  <text x="275" y="150" text-anchor="middle">BEGIN; alice - 30; bob + 30; COMMIT;  all or nothing</text>
</svg>`, caption: 'After the restart, the database must show both changes or neither of them.' },
        { terminal: `shop=> BEGIN;
BEGIN
shop=*> UPDATE accounts SET balance = balance - 30 WHERE name = 'alice';
UPDATE 1
shop=*> UPDATE accounts SET balance = balance + 30 WHERE name = 'bob';
UPDATE 1
shop=*> COMMIT;
COMMIT` },
        'A **transaction** groups statements into one unit. Until `COMMIT`, nobody else sees the changes, and if anything fails (or you type `ROLLBACK`) they are thrown away. The `*` in the prompt shows that a transaction is open.',
        { h: 'C is for consistent: the rule breaker' },
        'The bank has a rule: no balance below zero. Chen has 0 and tries to send 10. A consistent database refuses, because the schema says so:',
        { terminal: `shop=> ALTER TABLE accounts ADD CHECK (balance >= 0);
ALTER TABLE
shop=> UPDATE accounts SET balance = balance - 10 WHERE name = 'chen';
ERROR:  new row for relation "accounts" violates check constraint "accounts_balance_check"` },
        'Types, `PRIMARY KEY`, `NOT NULL` and `CHECK` are rules the database enforces on every change. A transaction moves the data from one valid state to another valid state.',
        { h: 'I is for isolated: two users at once' },
        'One concert ticket is left. Two clerks sell it at the same moment. Both read "1 left", both write "0 left", and both print a ticket.',
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="Two clerks over time. Both read seats left equals 1, both write 0, both sell. Two tickets for one seat: a lost update">
  <text x="10" y="40" class="t">clerk A</text>
  <text x="10" y="120" class="t">clerk B</text>
  <path class="arrow" d="M80 35 H620"/><path class="arrow" d="M80 115 H620"/>
  <rect x="100" y="18" width="120" height="34" rx="3" class="box"/><text x="160" y="40" text-anchor="middle" class="mono">read left = 1</text>
  <rect x="160" y="98" width="120" height="34" rx="3" class="box"/><text x="220" y="120" text-anchor="middle" class="mono">read left = 1</text>
  <rect x="300" y="18" width="120" height="34" rx="3" class="box"/><text x="360" y="40" text-anchor="middle" class="mono">write left = 0</text>
  <rect x="360" y="98" width="120" height="34" rx="3" class="box"/><text x="420" y="120" text-anchor="middle" class="mono">write left = 0</text>
  <rect x="470" y="18" width="110" height="34" rx="3" class="err"/><text x="525" y="40" text-anchor="middle" class="mono">sell seat 12</text>
  <rect x="500" y="98" width="110" height="34" rx="3" class="err"/><text x="555" y="120" text-anchor="middle" class="mono">sell seat 12</text>
  <text x="80" y="170" class="lbl">time runs left to right. B read before A wrote, so B decided on old data.</text>
  <text x="80" y="192" class="lbl">result: two people own seat 12. This bug is called a lost update.</text>
</svg>`, caption: 'Each clerk follows the right steps. The bug comes from how their steps interleave, and isolation controls that.' },
        'Isolation means each transaction behaves as if it ran alone. In Postgres, the second clerk\'s `UPDATE ... SET left = left - 1 WHERE left > 0` waits on a lock until the first commits. Then it checks `left > 0` again on the new value and changes nothing.',
        { h: 'D is for durable: the power cut after "COMMIT"' },
        'The bank tells Alice "transfer done". One millisecond later the server loses power. When it restarts, the transfer must still be there.',
        { mem: 'You saw this in part 1. `write` only copies your bytes into the **OS page cache** in RAM, and the kernel writes them to disk later. A power cut loses them. Only `fsync` waits until the disk has the bytes, and it is slow (often milliseconds). So a database must fsync something before it says `COMMIT`, and it wants that something to be small.' },
        { table: { head: ['letter', 'promise', 'disaster it prevents', 'how Postgres keeps it', 'minipg'], rows: [
          ['A', 'all or nothing', 'half a transfer after a crash', 'changes of an unfinished transaction are ignored', 'part 13'],
          ['C', 'rules always hold', 'negative balances, duplicate ids', 'types and constraints checked on every change', 'parts 5, 11'],
          ['I', 'as if alone', 'two tickets for one seat', 'MVCC snapshots and row locks', 'not built (a note in part 13)'],
          ['D', 'committed means kept', 'lost "done" transfer after power cut', 'the WAL is fsynced before `COMMIT` returns', 'parts 7, 13'],
        ] } },
        { pg: 'Postgres never overwrites a row in place. An `UPDATE` writes a **new version** of the row and marks the old one as replaced. Each version carries the id of the transaction that made it (`xmin`) and the one that replaced it (`xmax`). A reader only sees versions from committed transactions, looked up in `pg_xact/`. That is MVCC (multi-version concurrency control), and it is how both atomicity and isolation work without readers blocking writers.', title: 'In Postgres: row versions' },
      ],
    },
    {
      type: 'read', id: 'json', title: 'What goes wrong with a JSON file',
      blocks: [
        'You could keep the accounts in a JSON file instead: load it, change it, save it. This program does that with 100,000 users and counts the cost.',
        { code: rs`
fn main() {
    // The "database": one text file, one JSON object per line.
    let mut users: Vec<String> = Vec::new();
    for id in 1..=100_000 {
        users.push(format!("{{\"id\": {id}, \"name\": \"user{id}\"}}"));
    }
    let file = users.join("\n");
    println!("the file is {} bytes", file.len());

    // Change one name. A text file cannot grow in the middle,
    // so we rebuild and rewrite the whole thing.
    users[41_999] = String::from("{\"id\": 42000, \"name\": \"ayoub\"}");
    let file = users.join("\n");
    println!("to change 1 row we write {} bytes", file.len());

    // Find user 99999: read lines from the top until we hit it.
    let mut looked_at = 0;
    for line in file.lines() {
        looked_at += 1;
        if line.contains("\"id\": 99999,") {
            break;
        }
    }
    println!("to find 1 row we looked at {looked_at} rows");

    // The power goes out halfway through writing the file.
    let half = &file[..file.len() / 2];
    println!("after the crash the file ends with: {:?}", half.lines().last().unwrap_or(""));
}`, run: true },
        { terms: [
          ['`{{` and `}}` in `format!`', 'a literal `{` and `}`. A single brace would start a placeholder, so you write it twice to print it.'],
          ['`\\"` inside a string', 'a double quote that does not end the string'],
          ['`users.join("\\n")`', 'one `String` with all the items, a newline between each two'],
          ['`users[41_999] = ...`', 'replaces the item at index 41,999 (user 42,000, because indexes start at 0). The old `String` is dropped.'],
          ['`file.lines()` and `line.contains(...)`', '`lines` gives the text one line at a time. `contains` is `true` when the line includes the given text.'],
          ['`break`', 'leaves the loop at once'],
          ['`&file[..file.len() / 2]`', 'a slice of the first half of the text, standing in for a file cut off by a crash'],
          ['`half.lines().last().unwrap_or("")`', 'the last line of that half, or `""` if there is none'],
        ] },
        'Run it. The table lists each problem with the part of this course that fixes it.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="A 3 megabyte file is rewritten to change one row. A database file is split into 8 kilobyte pages, and only the one page holding the row is written">
  <text x="10" y="20" class="lbl">a JSON file: change one row, rewrite everything</text>
  <rect x="10" y="30" width="620" height="40" rx="3" class="err"/>
  <text x="320" y="55" text-anchor="middle" class="mono">whole file written again (about 3 MB)</text>
  <rect x="268" y="30" width="6" height="40" class="hot"/>
  <text x="10" y="110" class="lbl">a database file: fixed-size pages, change one row, write one page</text>
  <rect x="10" y="120" width="620" height="40" rx="3" class="box"/>
  <path class="ghost" d="M88 120 V160 M166 120 V160 M244 120 V160 M322 120 V160 M400 120 V160 M478 120 V160 M556 120 V160"/>
  <rect x="244" y="120" width="78" height="40" class="hot"/>
  <text x="283" y="145" text-anchor="middle" class="mono">8 KB</text>
  <text x="10" y="190" class="lbl">and an index says which page, so finding a row reads only a few pages</text>
</svg>`, caption: 'Fixed-size pages are why changes stay cheap and why an index can point straight at a row.' },
        { table: { head: ['JSON file problem', 'what a database does', 'minipg'], rows: [
          ['To change one row, rewrite the whole file.', 'Store rows in fixed-size pages; write only the changed page.', 'part 8'],
          ['To find one row, read and parse everything.', 'Keep an index (a B-tree) that points at the right page.', 'part 10'],
          ['A crash mid-write leaves half a file.', 'Log the change first (WAL), replay it after a crash.', 'parts 7, 13'],
          ['Two programs save at once; the last one wins and the other\'s changes vanish.', 'One server owns the file; transactions and locks order the changes.', 'part 14 (one server)'],
          ['Nothing stops `"balance": "lots"`.', 'A schema with types, checked on every insert.', 'parts 5, 11'],
          ['The whole file must fit in memory to edit it.', 'Keep only hot pages in memory (a buffer pool).', 'part 9'],
        ] } },
        { note: 'A JSON file is a fine choice for small settings files read by one program. Problems start when the file grows, when a crash hits, or when a second program writes to it. A database is built for those cases.' },
      ],
    },
    {
      type: 'quiz', id: 'check-acid', title: 'Check the promises',
      questions: [
        { id: 'q-acid-crash', q: 'The server crashes after `alice - 30` but before `bob + 30`, both inside one transaction that never committed. After the restart, what do you see?',
          choices: ['Alice 70, Bob 50', 'Alice 100, Bob 50', 'Alice 70, Bob 80'], answer: 1,
          explain: 'Atomicity: an unfinished transaction leaves no trace. Neither change is visible, so both balances are as before.' },
        { id: 'q-acid-tickets', q: 'Two clerks both read "1 seat left" and both sell it. Which ACID letter is about stopping this?',
          choices: ['A, atomic', 'I, isolated', 'D, durable'], answer: 1,
          explain: 'This is a lost update between two concurrent transactions. Isolation makes each behave as if it ran alone.' },
        { id: 'q-acid-commit', q: 'Postgres replies `COMMIT`. A power cut hits one millisecond later. What must be true?',
          choices: ['The change may be lost; it was still in RAM', 'The change survives the restart', 'The transaction is rolled back on restart'], answer: 1,
          explain: 'Durability: before saying `COMMIT`, Postgres fsyncs the transaction\'s WAL records to disk. After a crash it replays them.' },
        { id: 'q-fsync', q: 'Your program calls `write` on a file and gets success back. Where are the bytes, most likely?',
          choices: ['On the disk platter or flash cells', 'In the operating system\'s page cache in RAM', 'In the CPU cache'], answer: 1,
          explain: '`write` copies the bytes into the OS page cache and returns. The kernel writes them out later. Only `fsync` waits for the disk.' },
        { id: 'q-json', q: 'Why does changing one row in a big JSON file cost so much?',
          choices: ['JSON parsing is slow in Rust', 'You cannot grow the middle of a file in place, so you rewrite all of it', 'Files can only be written once'], answer: 1,
          explain: 'Bytes in a file sit back to back. A longer value shifts everything after it, so the program rewrites the file. Databases use fixed-size pages with free space to avoid this.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-jobs', q: 'Name the five jobs of a database.', a: 'Store (on disk, durably), find (fast, without reading everything), change (insert, update, delete), keep safe (crashes and rules), share (many users at once).' },
        { id: 'r-vocab', q: 'Give the Postgres word for a table, a row and a column.', a: 'A table is a relation, a stored row is a tuple, a column is an attribute.' },
        { id: 'r-acid', q: 'For each ACID letter, tell the disaster it prevents.', a: 'Atomic: half a transfer after a crash. Consistent: data that breaks the rules (negative balance, duplicate id). Isolated: two users interleaving, like two tickets sold for one seat. Durable: a committed change lost in a power cut.' },
        { id: 'r-durable', q: 'Why must a database call `fsync` before it replies `COMMIT`?', a: '`write` only puts the bytes in the OS page cache in RAM. A power cut loses them. `fsync` waits until the disk has them, so the promise holds. Postgres fsyncs only the small WAL records and writes the data pages later.' },
        { id: 'r-json', q: 'Name three things that go wrong when a JSON file is your database.', a: 'Any three of: changing one row rewrites the whole file; finding a row reads everything; a crash mid-write leaves a broken file; two writers overwrite each other; nothing checks the types; the whole file must fit in memory.' },
      ],
    },
  ],
};
