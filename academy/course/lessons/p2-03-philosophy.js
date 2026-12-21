const rs = String.raw;

export default {
  goal: 'See the shape minipg will grow into and the rules we write its code by, with small before and after examples. Then see how the course turns it into a chain of small tested steps.',
  sections: [
    {
      type: 'read', id: 'target', title: 'Where we are going',
      blocks: [
        'At the end of the course, minipg is a small Postgres: `psql` can connect to it, create tables, insert, select with `WHERE`, use a B-tree index, and survive a crash. Here is its source code, grouped the way the last lesson grouped Postgres.',
        { svg: `<svg viewBox="0 0 640 440" role="img" aria-label="minipg's source as layers. Front door: main.rs, meta.rs, server. Understand the SQL: sql and catalog.rs. Run it: exec. Rows and indexes: access, heap and btree. Pages: storage, page, pager, buffer pool. Then the database file. On the side, error.rs is used by every layer and wal.rs logs changes to pages">
  <text x="10" y="18" class="mono">minipg/src/</text>
  <rect x="10" y="30" width="460" height="56" rx="3" class="box"/><text x="22" y="52" class="t">front door</text><text x="458" y="52" text-anchor="end" class="lbl">like psql, postmaster · p3, p14</text><text x="22" y="74" class="mono">main.rs  lib.rs  meta.rs  server/</text>
  <rect x="10" y="96" width="460" height="56" rx="3" class="box"/><text x="22" y="118" class="t">understand the SQL</text><text x="458" y="118" text-anchor="end" class="lbl">parser, analyzer · p4, p11</text><text x="22" y="140" class="mono">sql/lexer.rs parser.rs ast.rs  catalog.rs</text>
  <rect x="10" y="162" width="460" height="56" rx="3" class="hot"/><text x="22" y="184" class="t">run it</text><text x="458" y="184" text-anchor="end" class="lbl">planner, executor · p5, p12</text><text x="22" y="206" class="mono">exec/plan.rs executor.rs format.rs</text>
  <rect x="10" y="228" width="460" height="56" rx="3" class="box"/><text x="22" y="250" class="t">rows and indexes</text><text x="458" y="250" text-anchor="end" class="lbl">heapam, nbtree · p6, p10</text><text x="22" y="272" class="mono">access/heap.rs btree.rs</text>
  <rect x="10" y="294" width="460" height="56" rx="3" class="box"/><text x="22" y="316" class="t">pages</text><text x="458" y="316" text-anchor="end" class="lbl">smgr, bufmgr · p8, p9</text><text x="22" y="338" class="mono">storage/page.rs pager.rs buffer_pool.rs</text>
  <path class="arrow" d="M240 86 V94"/><path class="arrow" d="M240 152 V160"/><path class="arrow" d="M240 218 V226"/><path class="arrow" d="M240 284 V292"/><path class="arrow" d="M240 350 V378"/>
  <rect x="10" y="380" width="460" height="44" rx="3" class="ghost"/><text x="240" y="407" text-anchor="middle" class="mono">the database file, 8 KB pages</text>
  <rect x="490" y="30" width="140" height="122" rx="3" class="lend"/><text x="502" y="54" class="mono">error.rs</text><text x="502" y="78" class="lbl">DbError: the one</text><text x="502" y="96" class="lbl">error type every</text><text x="502" y="114" class="lbl">layer returns</text><text x="502" y="140" class="lbl">p4</text>
  <rect x="490" y="228" width="140" height="122" rx="3" class="ok"/><text x="502" y="252" class="mono">wal.rs</text><text x="502" y="276" class="lbl">log each change</text><text x="502" y="294" class="lbl">before the page,</text><text x="502" y="312" class="lbl">replay on start</text><text x="502" y="338" class="lbl">p13</text>
  <path class="arrow" d="M488 300 H472"/><path class="arrow" d="M560 350 V400 H472"/>
</svg>`, caption: 'Each layer only talks to the one below it. The tags say which part of the course builds it.' },
        { terms: [
          ['`main.rs`', 'The thin shell. It reads arguments and runs the prompt loop or the server, with almost no logic of its own.'],
          ['`lib.rs`', 'The library. It lists the modules with `pub mod`, and tests use minipg through it.'],
          ['`sql/`', 'Turns text into a syntax tree (`ast.rs` holds the tree types).'],
          ['`catalog.rs`', 'Which tables exist and what their columns are, like `pg_class` and `pg_attribute`.'],
          ['`exec/`', 'Plans and the operators that run them, plus `format.rs` for psql-style output.'],
          ['`access/`', 'How rows and index entries are laid out inside pages.'],
          ['`storage/`', 'Pages, reading and writing them (the pager), and keeping hot ones in memory (the buffer pool).'],
        ] },
        'Next to `src/` sits `tests/`, with one file per concern (`repl.rs`, `parser.rs`, `table.rs`...). `tests/common/mod.rs` is a helper that starts the real minipg binary, types into it and captures what it prints.',
        { note: 'In part 3 minipg is one `main.rs` of 20 lines. Each folder appears in the step that needs it, so you will watch this tree grow.' },
        { mem: 'The whole database is one file of 8 KB pages, like one Postgres table file. Page 0 is bytes 0 to 8191, page 1 the next 8192. Every layer above `storage/` works with pages and rows. Only `storage/` calls `read`, `write` and `fsync` on the file.' },
      ],
    },
    {
      type: 'read', id: 'errors', title: 'Errors are values, and logic returns data',
      blocks: [
        'Nine rules guide every solution in this course. They are easiest to see as small before and after pictures. Start with the two that shape every function you write.',
        { h: 'Errors are values' },
        'Here is a function that turns the text `42` into a number. It works, until someone types something else:',
        { code: rs`
fn parse_id(text: &str) -> u32 {
    text.parse().unwrap() // a bad input panics
}

fn main() {
    println!("{}", parse_id("42"));
    println!("{}", parse_id("forty-two"));
    println!("this line never runs");
}`, run: true, expect: 'panic' },
        '`text.parse()` tries to turn text into a number and returns a `Result` (lesson 1.11). The return type `u32` tells it which number type to make. `.unwrap()` takes the number out of an `Ok` and panics on an `Err`.',
        'A panic stops the whole program. In a database, one typo would then cut off every user\'s connection. Here is the same function returning a `Result`:',
        { code: rs`
#[derive(Debug)]
enum DbError {
    BadInteger(String),
}

fn parse_id(text: &str) -> Result<u32, DbError> {
    text.parse().map_err(|_| DbError::BadInteger(text.to_string()))
}

// ? passes an error up to the caller, so code stays short.
fn parse_range(from: &str, to: &str) -> Result<(u32, u32), DbError> {
    Ok((parse_id(from)?, parse_id(to)?))
}

fn main() {
    for (a, b) in [("1", "10"), ("1", "ten")] {
        match parse_range(a, b) {
            Ok((x, y)) => println!("range {x} to {y}"),
            Err(DbError::BadInteger(t)) => {
                println!("ERROR:  invalid input syntax for type integer: \"{t}\"")
            }
        }
    }
    println!("still running");
}`, run: true },
        { terms: [
          ['`.map_err(|_| DbError::BadInteger(text.to_string()))`', 'replaces the error from `parse` with our own `DbError`, as in lesson 1.16. `|_|` ignores the original error.'],
          ['`Result<(u32, u32), DbError>`', 'on success a pair of numbers, on failure a `DbError`'],
          ['`Ok((parse_id(from)?, parse_id(to)?))`', 'each `?` returns the error at once if that call fails. If both work, the pair goes back inside `Ok`.'],
          ['`for (a, b) in [("1", "10"), ("1", "ten")]`', 'loops over an array of pairs and splits each pair into `a` and `b`'],
          ['`Err(DbError::BadInteger(t)) => { ... }`', 'a pattern inside a pattern. It matches that error variant and puts the text inside into `t`.'],
        ] },
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="Left: a panic deep in the parser unwinds and kills the process. Right: an error value travels up through question marks to main, which prints ERROR and shows the prompt again">
  <text x="10" y="18" class="t">panic</text>
  <rect x="10" y="30" width="270" height="34" rx="3" class="box"/><text x="22" y="52" class="mono">main: the prompt loop</text>
  <rect x="10" y="76" width="270" height="34" rx="3" class="box"/><text x="22" y="98" class="mono">execute</text>
  <rect x="10" y="122" width="270" height="34" rx="3" class="err"/><text x="22" y="144" class="mono">parse_id: unwrap fails</text>
  <text x="10" y="186" class="lbl">the panic unwinds through every frame</text>
  <text x="10" y="204" class="lbl">and the process exits. Everyone is cut off.</text>
  <text x="350" y="18" class="t">error value</text>
  <rect x="350" y="30" width="280" height="34" rx="3" class="ok"/><text x="362" y="52" class="mono">main: print ERROR:  ...</text>
  <rect x="350" y="76" width="280" height="34" rx="3" class="box"/><text x="362" y="98" class="mono">execute: ? passes it up</text>
  <rect x="350" y="122" width="280" height="34" rx="3" class="lend"/><text x="362" y="144" class="mono">parse_id: Err(BadInteger)</text>
  <path class="arrow-b" d="M620 122 V112"/><path class="arrow-b" d="M620 76 V66"/>
  <text x="350" y="186" class="lbl">the error travels up as a normal return value.</text>
  <text x="350" y="204" class="lbl">main prints it and shows the prompt again.</text>
</svg>`, caption: 'Only `main` decides how an error looks. Every other function returns it.' },
        { philosophy: 'Library code returns `Result`. Only `main` (the shell) turns an error into `ERROR:  ...` text. From part 4 on, there is no `unwrap()` in library code. One `DbError` enum in `error.rs` names every way things can fail.', title: 'Errors are values' },
        { h: 'Functional core, imperative shell' },
        'Here is a tiny database that works fine. Try to write a test for it:',
        { code: rs`
fn handle(line: &str, rows: &mut Vec<String>) {
    if let Some(name) = line.strip_prefix("insert ") {
        rows.push(name.to_string());
        println!("INSERT 0 1");
    } else if line == "select" {
        for row in rows.iter() {
            println!("{row}");
        }
        println!("({} rows)", rows.len());
    } else {
        println!("ERROR:  syntax error at or near \"{line}\"");
    }
}` },
        { terms: [
          ['`if let Some(name) = line.strip_prefix("insert ")`', '`strip_prefix` gives the text after `insert `, or `None` (lesson 1.13). `if let` runs the block only for `Some`, with the rest in `name` (lesson 1.10).'],
          ['`rows: &mut Vec<String>`', 'the function borrows the rows mutably, so it can add to them'],
          ['`for row in rows.iter()`', 'walks the rows by reference without taking them'],
        ] },
        'Testing it is hard, because the answer goes straight to the terminal. A test would have to run the program and capture its output. The function decides what happened and also prints it, so split those two jobs:',
        { code: rs`
#[derive(Debug, PartialEq)]
enum Outcome {
    Inserted,
    Rows(Vec<String>),
    Error(String),
}

// The core: data in, data out. No printing.
fn execute(line: &str, rows: &mut Vec<String>) -> Outcome {
    if let Some(name) = line.strip_prefix("insert ") {
        rows.push(name.to_string());
        Outcome::Inserted
    } else if line == "select" {
        Outcome::Rows(rows.clone())
    } else {
        Outcome::Error(format!("syntax error at or near \"{line}\""))
    }
}

// Also pure: an outcome becomes text.
fn render(outcome: &Outcome) -> String {
    match outcome {
        Outcome::Inserted => String::from("INSERT 0 1"),
        Outcome::Rows(rows) => {
            let n = rows.len();
            let word = if n == 1 { "row" } else { "rows" };
            let mut out = String::new();
            for row in rows {
                out.push_str(row);
                out.push('\n');
            }
            out.push_str(&format!("({n} {word})"));
            out
        }
        Outcome::Error(msg) => format!("ERROR:  {msg}"),
    }
}

// The shell: the only place that does input and output.
fn main() {
    let mut rows = Vec::new();
    for line in ["insert alice", "insert bob", "select", "selec"] {
        println!("minipg=> {line}");
        println!("{}", render(&execute(line, &mut rows)));
    }

    // And now the core is easy to check: no terminal needed.
    let mut fresh = Vec::new();
    assert_eq!(execute("insert ann", &mut fresh), Outcome::Inserted);
    assert_eq!(execute("select", &mut fresh), Outcome::Rows(vec![String::from("ann")]));
    println!("checks passed");
}`, run: true },
        { terms: [
          ['`Outcome::Rows(rows.clone())`', 'the outcome carries its own copy of the rows, so the caller can keep it while the table changes later'],
          ['`let word = if n == 1 { "row" } else { "rows" };`', 'an `if` used as an expression that picks one of two texts'],
          ['`out.push(\'\\n\')`', 'adds one `char`, a newline, to the end of the `String`. `push_str` adds a whole `&str`.'],
          ['`assert_eq!(a, b)` with no message', 'the message is optional. Without it, a failure shows only the two values.'],
        ] },
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="An outer ring, the imperative shell, reads stdin and writes stdout and files. Inside, the functional core: parse, execute and render take data and return data">
  <rect x="10" y="10" width="620" height="180" rx="6" class="frame"/>
  <text x="24" y="34" class="t">imperative shell</text><text x="24" y="54" class="lbl">main.rs, the REPL loop, the server</text>
  <text x="24" y="150" class="lbl">reads stdin, prints,</text><text x="24" y="168" class="lbl">opens files, sockets</text>
  <rect x="200" y="40" width="410" height="130" rx="6" class="hot"/>
  <text x="216" y="64" class="t">functional core</text><text x="216" y="84" class="lbl">data in, data out. Easy to test.</text>
  <rect x="216" y="100" width="110" height="44" rx="3" class="box"/><text x="271" y="127" text-anchor="middle" class="mono">parse</text>
  <rect x="350" y="100" width="110" height="44" rx="3" class="box"/><text x="405" y="127" text-anchor="middle" class="mono">execute</text>
  <rect x="484" y="100" width="110" height="44" rx="3" class="box"/><text x="539" y="127" text-anchor="middle" class="mono">render</text>
  <path class="arrow" d="M326 122 H348"/><path class="arrow" d="M460 122 H482"/>
  <path class="arrow-b" d="M150 122 H214"/><text x="150" y="112" class="lbl blue">a line</text>
</svg>`, caption: 'The shell stays thin. The logic lives in the core, where tests can reach it.' },
        { note: 'Storage is the exception, because the pager has to read and write a file. We keep that I/O inside `storage/`, behind small functions, so the layers above it still work on plain data.' },
      ],
    },
    {
      type: 'read', id: 'growing', title: 'One module per idea, tests first, simple first',
      blocks: [
        { h: 'One module per idea' },
        'A Rust module is a named box of code. In a real project each module is its own file (`src/format.rs`). Here they sit in one file so you can run it. Each module owns one idea, and `pub` marks what others may use.',
        { code: rs`
mod format {
    // psql says "(1 row)" but "(2 rows)" and "(0 rows)".
    pub fn row_count(n: usize) -> String {
        if n == 1 {
            String::from("(1 row)")
        } else {
            format!("({n} rows)")
        }
    }
}

mod row {
    pub struct Row {
        pub id: u32,
        pub name: String,
    }

    pub fn describe(r: &Row) -> String {
        format!("{} | {}", r.id, r.name)
    }
}

fn main() {
    let rows = vec![
        row::Row { id: 1, name: String::from("alice") },
        row::Row { id: 2, name: String::from("bob") },
    ];
    for r in &rows {
        println!("{}", row::describe(r));
    }
    println!("{}", format::row_count(rows.len()));
}`, run: true },
        { terms: [
          ['`pub struct Row { pub id: u32, pub name: String }`', 'a struct is private to its module unless marked `pub`, and so is each field. `pub` on each field lets `main` build a `Row` and read its fields.'],
          ['`row::Row { ... }` and `row::describe(r)`', 'paths into the module `row`, as in lesson 1.13'],
          ['`for r in &rows`', 'loops over the `Vec` by reference, so each `r` is a `&Row`'],
        ] },
        'When something is wrong with how row counts print, you know where to look: `format`. When the row layout changes, only `row` changes. Each small file has one reason to change.',
        { h: 'Tests first' },
        'Every step in minipg starts with tests that the course writes. They are the spec, so read them before you write any code. Here is one you will meet in part 3:',
        { code: rs`
mod common;

#[test]
fn backslash_q_quits() {
    let out = common::run("a\n\\q\nb\n");
    assert!(out.finished, "minipg should exit after \\q");
    assert_eq!(
        out.stdout, "minipg=> a\nminipg=> ",
        "after \\q minipg should stop at once: no more prompts, and \"b\" should never be read"
    );
}`, file: 'tests/repl_quit.rs' },
        { terms: [
          ['`mod common;`', 'loads `tests/common/mod.rs`, a helper module the course provides. Its `run` function starts minipg and types the input into it.'],
          ['`common::run("a\\n\\\\q\\nb\\n")`', 'starts minipg, sends three lines (`a`, `\\q`, `b`), and collects what it printed'],
          ['`out.finished` and `out.stdout`', 'fields of the result: whether minipg exited by itself, and everything it printed'],
          ['`assert!(cond, "msg")`', 'fails the test unless `cond` is `true`, as in lesson 1.13'],
        ] },
        'Read it in order: start minipg, type `a`, then `\\q`, then `b`. It must have finished, and printed exactly one echo and two prompts. The test name and the message say in plain English what should happen, so a failure tells you what to fix.',
        { h: 'Simple first, refactor when it hurts' },
        'Say minipg prints a command tag after each statement. With one statement, a string is the simplest thing that works. With three, the strings start to hurt:',
        { code: rs`
fn tag_for(kind: &str, n: usize) -> String {
    if kind == "insert" {
        format!("INSERT 0 {n}")
    } else if kind == "select" {
        format!("SELECT {n}")
    } else if kind == "delete" {
        format!("DELETE {n}")
    } else {
        String::from("???") // a typo like "slect" silently lands here
    }
}

fn main() {
    println!("{}", tag_for("insert", 1));
    println!("{}", tag_for("slect", 2));
}`, run: true },
        'That is the moment to refactor and give the idea a type. An enum cannot be misspelled, and `match` makes the compiler check that every case is handled.',
        { code: rs`
enum CommandTag {
    Insert(usize),
    Select(usize),
    Delete(usize),
}

fn tag_text(tag: &CommandTag) -> String {
    match tag {
        CommandTag::Insert(n) => format!("INSERT 0 {n}"),
        CommandTag::Select(n) => format!("SELECT {n}"),
        CommandTag::Delete(n) => format!("DELETE {n}"),
    }
}

fn main() {
    println!("{}", tag_text(&CommandTag::Insert(1)));
    println!("{}", tag_text(&CommandTag::Select(2)));
    println!("{}", tag_text(&CommandTag::Delete(0)));
    // CommandTag::Slect(2) would not compile: the typo is caught for you.
}`, run: true },
        { philosophy: 'On day one there was one statement, and a string was enough. When the code starts to hurt (repetition, ideas passed as strings, one function doing three jobs), a refactor step fixes it. The old tests prove nothing broke.', title: 'Simple first' },
        { h: 'All nine rules' },
        { table: { head: ['rule', 'in one line', 'you will see it'], rows: [
          ['1. always working', 'Every step ends with all tests passing, and steps stay small.', 'every step'],
          ['2. tests describe behaviour first', 'Read the tests before the code, because they are the spec.', 'every step'],
          ['3. one module per idea', '`meta`, `parser`, `table`, `row`, `pager`. Files stay small.', 'lesson 3.2 onward'],
          ['4. errors are values', 'Library code returns `Result`, and only `main` prints errors.', 'lesson 4.2 onward'],
          ['5. functional core, imperative shell', 'Logic returns data, and `main` and the REPL do the I/O.', 'lesson 5.2 onward'],
          ['6. no dependencies', 'Only the standard library, so no code is hidden from you.', 'always'],
          ['7. no `unsafe`', 'We work with low-level bytes and pages in safe Rust.', 'always'],
          ['8. simple first, refactor when it hurts', 'Design only for problems we already have.', 'refactor steps'],
          ['9. talk like Postgres', 'Same prompt style, `INSERT 0 1`, `(2 rows)`, `ERROR:  ...`, names like heap, page, tuple.', 'every output'],
        ] } },
      ],
    },
    {
      type: 'quiz', id: 'check-rules', title: 'Check yourself',
      questions: [
        { id: 'q-panic', q: 'What does this print?', code: rs`
fn parse_id(text: &str) -> Result<u32, String> {
    text.parse().map_err(|_| format!("bad id: {text}"))
}

fn main() {
    match parse_id("4x") {
        Ok(n) => println!("ok {n}"),
        Err(e) => println!("ERROR:  {e}"),
    }
}`,
          choices: ['`ok 4`', '`ERROR:  bad id: 4x`', 'It panics'], answer: 1,
          explain: '`"4x".parse::<u32>()` fails, `map_err` turns that into our message, and `main` prints it. Nothing panics, because the error is a value.' },
        { id: 'q-question', q: 'What does `?` do when the `Result` is an `Err`?', choices: ['It panics with the error', 'It returns the error from the current function, to the caller', 'It ignores the error and continues'], answer: 1,
          explain: '`?` unwraps an `Ok`, or returns early with the `Err`. That is how an error climbs from the parser up to `main`.' },
        { id: 'q-core', q: 'Why does `execute` return an `Outcome` instead of printing?', choices: ['Printing is slow', 'So it can be tested and reused without a terminal, and only the shell does I/O', 'Rust functions cannot print'], answer: 1,
          explain: 'This is functional core, imperative shell. Logic returns data, so a test can call it and compare values. The shell turns data into output.' },
        { id: 'q-enum', q: 'Why is `CommandTag::Insert(1)` better than the string `"insert"`?', choices: ['It uses less memory', 'The compiler rejects a misspelled variant and checks that match handles every case', 'Strings cannot hold numbers'], answer: 1,
          explain: 'A typo in a string is still a valid string, so the bug hides. A typo in an enum variant does not compile, and a match must cover every variant.' },
        { id: 'q-when', q: 'When do we refactor in this course?', choices: ['Before writing any code, to get the design right', 'When the code starts to hurt: repetition, tangled jobs, ideas passed as strings', 'Only at the end'], answer: 1,
          explain: 'We refactor when a real problem shows up, and the existing tests prove the behaviour did not change.' },
      ],
    },
    {
      type: 'read', id: 'chain', title: 'How the course builds minipg: one chain of steps',
      blocks: [
        'From part 3 to the end, minipg is one codebase that grows a little at every step. Each step\'s start is the previous step\'s finished code, and its tests are added to all the tests before it.',
        { svg: `<svg viewBox="0 0 640 270" role="img" aria-label="Four steps in a row. Each step's code is the previous step's solution plus a small change. Test files pile up: step 1 has one, step 2 has two, step 3 has three, and the refactor step keeps all three and adds one that checks the new structure">
  <rect x="10" y="20" width="140" height="44" rx="3" class="box"/><text x="22" y="40" class="t">step 1</text><text x="22" y="56" class="lbl">print the prompt</text>
  <rect x="170" y="20" width="140" height="44" rx="3" class="box"/><text x="182" y="40" class="t">step 2</text><text x="182" y="56" class="lbl">loop until the end</text>
  <rect x="330" y="20" width="140" height="44" rx="3" class="box"/><text x="342" y="40" class="t">step 3</text><text x="342" y="56" class="lbl">the quit command</text>
  <rect x="490" y="20" width="140" height="44" rx="3" class="lend"/><text x="502" y="40" class="t">refactor</text><text x="502" y="56" class="lbl">same behaviour</text>
  <path class="arrow" d="M150 42 H168"/><path class="arrow" d="M310 42 H328"/><path class="arrow" d="M470 42 H488"/>
  <text x="10" y="90" class="lbl">tests that must pass at the end of the step:</text>
  <rect x="10" y="100" width="140" height="24" rx="3" class="hot"/><text x="20" y="117" class="mono">prompt</text>
  <rect x="170" y="100" width="140" height="24" rx="3" class="ok"/><text x="180" y="117" class="mono">prompt</text>
  <rect x="170" y="128" width="140" height="24" rx="3" class="hot"/><text x="180" y="145" class="mono">loop</text>
  <rect x="330" y="100" width="140" height="24" rx="3" class="ok"/><text x="340" y="117" class="mono">prompt</text>
  <rect x="330" y="128" width="140" height="24" rx="3" class="ok"/><text x="340" y="145" class="mono">loop</text>
  <rect x="330" y="156" width="140" height="24" rx="3" class="hot"/><text x="340" y="173" class="mono">quit</text>
  <rect x="490" y="100" width="140" height="24" rx="3" class="ok"/><text x="500" y="117" class="mono">prompt</text>
  <rect x="490" y="128" width="140" height="24" rx="3" class="ok"/><text x="500" y="145" class="mono">loop</text>
  <rect x="490" y="156" width="140" height="24" rx="3" class="ok"/><text x="500" y="173" class="mono">quit</text>
  <rect x="490" y="184" width="140" height="24" rx="3" class="hot"/><text x="500" y="201" class="mono">structure</text>
  <text x="10" y="236" class="lbl">orange: new tests, failing when the step starts. green: old tests, which must keep passing.</text>
  <text x="10" y="256" class="lbl">a step is done when all of them pass. The next step starts from that code.</text>
</svg>`, caption: 'Tests accumulate. By the end of the course, every test since the first prompt still runs on every step.' },
        { steps: [
          'Read the lesson\'s explanation: the idea, the diagram, how Postgres does it.',
          'Open the task and read its new test file in `tests/`, which is the spec.',
          'Press **Run tests** before writing anything. The new tests fail (red). Every step starts this way.',
          'Write the change in `src/`, usually 5 to 30 lines. Run the tests again until all are green, old and new.',
          'Read the "after" note, which sums up what you did and says what comes next.',
        ] },
        { h: 'Refactor steps' },
        'Every few lessons, a step is a **refactor**. You change the shape of the code (new modules, new types, new files) and keep what it does. If the old tests still pass, the behaviour did not change. A refactor step usually adds one small test for the new structure. For example, it calls `minipg::meta::parse` from the library to check that the new shape exists.',
        { h: 'When an old test breaks' },
        'Sometimes your change for step 7 breaks a test from step 3. It means you changed behaviour you did not mean to change, and the chain caught it. Read that old test\'s message, which says what used to work. Rarely, a lesson changes behaviour deliberately (for example when semicolons become required in part 11). Then it replaces the old test file with an updated one and tells you so.',
        { mem: 'Each integration test starts the real minipg binary as a separate process. It writes your input to its stdin and reads its stdout, the way a user at a terminal would. Tests that need a database file each get their own fresh temporary file, so tests never see each other\'s data and can run in parallel.' },
        { note: 'You can also run the same tests outside the app. Open a terminal in `minipg/` and type `cargo test`. The app and the terminal run the same files.' },
        { pg: 'Postgres works the same way at a much larger scale. Its regression tests (`src/test/regress/`) are SQL files with the exact output expected. `make check` starts a temporary server and compares the output. A change that alters any expected output fails the build. The tests pin the behaviour down, and refactors change the code underneath.' },
      ],
    },
    {
      type: 'quiz', id: 'check-chain', title: 'Check the chain',
      questions: [
        { id: 'q-start', q: 'Where does the code at the start of a minipg step come from?', choices: ['A fresh template each time', 'The previous step\'s finished solution', 'Whatever the lesson author chose'], answer: 1,
          explain: 'The course is a chain: each step starts from the end of the one before, across lessons and parts.' },
        { id: 'q-red', q: 'You open a new step and run the tests before writing code. Some fail. What does that mean?', choices: ['Something is broken in your setup', 'It is normal, because the new tests describe behaviour you have not built yet', 'You must start over'], answer: 1,
          explain: 'Every step starts red. The failing tests are the to-do list.' },
        { id: 'q-refactor-test', q: 'In a refactor step, how do you know you did not change the behaviour?', choices: ['The code looks cleaner', 'All the old tests still pass', 'The compiler gives no warnings'], answer: 1,
          explain: 'The old tests describe the behaviour. If they all pass after the refactor, the behaviour is the same.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-layers', q: 'Draw minipg\'s layers from the front door down to the file. Name the folder or file for each.', draw: true,
          a: 'Front door: main.rs, meta.rs, server/. Understand the SQL: sql/ (lexer, parser, ast) and catalog.rs. Run it: exec/ (plan, executor, format). Rows and indexes: access/ (heap, btree). Pages: storage/ (page, pager, buffer_pool). Then the database file of 8 KB pages. On the side: error.rs (used everywhere) and wal.rs.' },
        { id: 'r-errors', q: 'What does "errors are values" mean, and who prints the error?', a: 'Functions that can fail return `Result` instead of panicking, and pass errors up with `?`. Only `main` (the shell) turns an error into `ERROR:  ...` text, and the program keeps running.' },
        { id: 'r-core', q: 'What is "functional core, imperative shell", and why does it help testing?', a: 'The core (parse, execute, render) takes data and returns data, with no I/O. The shell (main, the REPL loop, the server) does all the reading and printing. Tests can call the core directly and compare values, without a terminal.' },
        { id: 'r-chain', q: 'How do tests work across the minipg steps?', a: 'Each step adds new tests, which fail at the start. All earlier tests keep running. A step is done when every test, old and new, passes, and the next step starts from that code. Refactor steps change structure, and the old tests prove behaviour did not change.' },
        { id: 'r-refactor', q: 'Give two signs that code needs a refactor.', a: 'Any two of: the same code repeated in several places; one function doing several jobs (reading, deciding, printing); ideas passed around as strings that could be misspelled; every new feature adds another branch to a long if chain.' },
      ],
    },
  ],
};
