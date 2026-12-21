const rs = String.raw;

// ---------- the code at each step ----------

const LIB_3 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod parser;
pub mod repl;
pub mod table;
`;

const EXECUTOR = rs`
//! The executor: runs a parsed statement against the table and returns what happened.
//! It never prints. Turning results into text is the format module's job.

use crate::error::DbError;
use crate::parser::Statement;
use crate::table::{Row, Table};

/// What a statement produced.
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    /// One row was inserted. psql shows the command tag INSERT 0 1.
    Inserted,
    /// The rows a select found, in table order.
    Rows(Vec<Row>),
}

/// Runs one statement against the table.
pub fn execute(statement: Statement, table: &mut Table) -> Result<QueryResult, DbError> {
    match statement {
        Statement::Insert { id, name, email } => {
            table.insert(Row { id, name, email })?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select => Ok(QueryResult::Rows(table.rows().to_vec())),
    }
}
`;

const replWith = (imports, tableImport, tail) => rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
` + imports + rs`
use crate::meta::{self, MetaCommand};
use crate::parser;
use crate::table::` + tableImport + rs`

/// Runs the REPL until \q or the end of the input.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run(mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    let mut table = Table::new();
    loop {
        write!(output, "minipg=> ")?;
        output.flush()?;

        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            return Ok(()); // end of input: Ctrl+D, or the end of a piped file
        }

        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('\\') {
            match meta::parse(line) {
                MetaCommand::Quit => return Ok(()),
                MetaCommand::Help => write!(output, "{}", meta::HELP)?,
                MetaCommand::Unknown(name) => {
                    writeln!(output, "invalid command {name}")?;
                    writeln!(output, "Try \\? for help.")?;
                }
            }
            continue;
        }
        if let Err(err) = run_statement(line, &mut table, &mut output) {
            writeln!(output, "ERROR:  {err}")?;
        }
    }
}
` + tail;

const REPL_1 = replWith('use crate::executor::{self, QueryResult};', 'Table;', rs`
/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    match executor::execute(statement, table)? {
        QueryResult::Inserted => writeln!(output, "INSERT 0 1")?,
        QueryResult::Rows(rows) => {
            for row in rows {
                writeln!(output, "({}, {}, {})", row.id, row.name, row.email)?;
            }
        }
    }
    Ok(())
}
`);

const REPL_2 = replWith('use crate::executor::{self, QueryResult};', '{Row, Table};', rs`
/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    match executor::execute(statement, table)? {
        QueryResult::Inserted => writeln!(output, "INSERT 0 1")?,
        QueryResult::Rows(rows) => write_table(&rows, output)?,
    }
    Ok(())
}

/// Writes rows the way psql does: a centred header, a rule, aligned values, a row count.
fn write_table(rows: &[Row], output: &mut impl Write) -> Result<(), DbError> {
    // A column is as wide as its widest value, and never narrower than its name.
    let mut id_width = "id".len();
    let mut name_width = "name".len();
    let mut email_width = "email".len();
    for row in rows {
        id_width = id_width.max(row.id.to_string().len());
        name_width = name_width.max(row.name.chars().count());
        email_width = email_width.max(row.email.chars().count());
    }

    writeln!(output, " {} | {} | {} ", center("id", id_width), center("name", name_width), center("email", email_width))?;
    writeln!(output, "{}+{}+{}", "-".repeat(id_width + 2), "-".repeat(name_width + 2), "-".repeat(email_width + 2))?;
    for row in rows {
        // Numbers line up on the right, text on the left. The last column gets no padding.
        writeln!(output, " {:>id_width$} | {:<name_width$} | {}", row.id, row.name, row.email)?;
    }
    let noun = if rows.len() == 1 { "row" } else { "rows" };
    writeln!(output, "({} {noun})", rows.len())?;
    writeln!(output)?;
    Ok(())
}

/// Centres text in a field of the given width, like psql's headers. An odd space goes on the right.
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}
`);

const REPL_3 = replWith('use crate::executor;\nuse crate::format;', 'Table;', rs`
/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, table)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`);

const FORMAT = rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::executor::QueryResult;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows(rows) => format_rows(rows),
    }
}

/// Rows as a psql table: a centred header, a rule, aligned values, a row count, a blank line.
pub fn format_rows(rows: &[Row]) -> String {
    // A column is as wide as its widest value, and never narrower than its name.
    let mut id_width = "id".len();
    let mut name_width = "name".len();
    let mut email_width = "email".len();
    for row in rows {
        id_width = id_width.max(row.id.to_string().len());
        name_width = name_width.max(row.name.chars().count());
        email_width = email_width.max(row.email.chars().count());
    }

    let mut out = String::new();
    out.push_str(&format!(" {} | {} | {} \n", center("id", id_width), center("name", name_width), center("email", email_width)));
    out.push_str(&format!("{}+{}+{}\n", "-".repeat(id_width + 2), "-".repeat(name_width + 2), "-".repeat(email_width + 2)));
    for row in rows {
        // Numbers line up on the right, text on the left. The last column gets no padding.
        out.push_str(&format!(" {:>id_width$} | {:<name_width$} | {}\n", row.id, row.name, row.email));
    }
    let noun = if rows.len() == 1 { "row" } else { "rows" };
    out.push_str(&format!("({} {noun})\n\n", rows.len()));
    out
}

/// Centres text in a field of the given width, like psql's headers. An odd space goes on the right.
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}
`;

// ---------- tests ----------

const EXECUTOR_TESTS = rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
use minipg::error::DbError;
use minipg::executor::{self, QueryResult};
use minipg::parser;
use minipg::table::{Row, Table};

/// Parses and runs one statement against the table.
fn run(table: &mut Table, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    executor::execute(statement, table)
}

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn insert_returns_inserted() {
    let mut table = Table::new();
    let result = run(&mut table, "insert 1 alice alice@example.com").expect("the insert should work");
    assert_eq!(result, QueryResult::Inserted, "an insert should return QueryResult::Inserted");
}

#[test]
fn select_returns_the_rows_as_data() {
    let mut table = Table::new();
    run(&mut table, "insert 1 alice alice@example.com").expect("the insert should work");
    run(&mut table, "insert 2 bob bob@example.com").expect("the insert should work");
    let result = run(&mut table, "select").expect("the select should work");
    assert_eq!(
        result,
        QueryResult::Rows(vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]),
        "select should return QueryResult::Rows with every row, in order"
    );
}

#[test]
fn select_on_an_empty_table_returns_no_rows() {
    let mut table = Table::new();
    assert_eq!(run(&mut table, "select").expect("the select should work"), QueryResult::Rows(vec![]), "no rows is still a result");
}

#[test]
fn a_refused_insert_returns_the_error() {
    let mut table = Table::new();
    run(&mut table, "insert 1 alice alice@example.com").expect("the insert should work");
    let err = run(&mut table, "insert 1 bob bob@example.com").expect_err("a duplicate id should be refused");
    assert!(matches!(err, DbError::DuplicateKey(1)), "expected DbError::DuplicateKey(1), got {err:?}");
}
`;

const REPL_STATEMENTS_6 = rs`
// What minipg prints for a statement. Updated in p5-02: select prints a psql-style table.
mod common;

#[test]
fn insert_answers_insert_0_1() {
    let out = common::run("insert 1 alice alice@example.com\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "an insert should answer INSERT 0 1, like Postgres");
}

#[test]
fn select_prints_an_aligned_table() {
    let out = common::run("insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect\n");
    let expected = concat!(
        "minipg=> INSERT 0 1\n",
        "minipg=> INSERT 0 1\n",
        "minipg=>  id | name  |       email       \n",
        "----+-------+-------------------\n",
        "  1 | alice | alice@example.com\n",
        "  2 | bob   | bob@example.com\n",
        "(2 rows)\n",
        "\n",
        "minipg=> ",
    );
    assert_eq!(out.stdout, expected, "select should print the rows like psql (compare line by line)");
}

#[test]
fn one_row_says_1_row() {
    let out = common::run("insert 7 carol carol@example.com\nselect\n");
    assert!(out.stdout.contains("  7 | carol | carol@example.com\n(1 row)\n\n"), "one row ends with (1 row) and a blank line. Got {:?}", out.stdout);
}

#[test]
fn an_empty_table_still_shows_the_header() {
    let out = common::run("select\n");
    assert_eq!(
        out.stdout,
        "minipg=>  id | name | email \n----+------+-------\n(0 rows)\n\nminipg=> ",
        "with no rows, the header is as wide as the column names, and the count is (0 rows)"
    );
}

#[test]
fn a_wide_id_widens_its_column_and_centres_the_header() {
    let out = common::run("insert 12345 al a@x.io\nselect\n");
    assert!(
        out.stdout.contains("  id   | name | email  \n-------+------+--------\n 12345 | al   | a@x.io\n"),
        "the id column is 5 wide here; \"id\" is centred in it (an odd space goes on the right). Got {:?}",
        out.stdout
    );
}

#[test]
fn non_ascii_names_line_up_by_characters() {
    let out = common::run("insert 1 chlo\u{eb} c@x.io\ninsert 2 bob b@x.io\nselect\n");
    assert!(
        out.stdout.contains(" id | name  | email  \n----+-------+--------\n  1 | chlo\u{eb} | c@x.io\n  2 | bob   | b@x.io\n"),
        "chlo\u{eb} is 5 characters (6 bytes): widths count characters, so the columns line up. Got {:?}",
        out.stdout
    );
}
`;

const FORMAT_TESTS = rs`
// Step 3: formatting is a pure function in its own module. No REPL, no output stream:
// a QueryResult goes in, a String comes out.
use minipg::executor::QueryResult;
use minipg::format;
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn an_insert_formats_as_its_command_tag() {
    assert_eq!(format::format_result(&QueryResult::Inserted), "INSERT 0 1\n", "Inserted should format as the command tag and a newline");
}

#[test]
fn rows_format_as_a_psql_table() {
    let result = QueryResult::Rows(vec![row(1, "alice", "alice@example.com")]);
    assert_eq!(
        format::format_result(&result),
        " id | name  |       email       \n----+-------+-------------------\n  1 | alice | alice@example.com\n(1 row)\n\n",
        "one row: header, rule, the row, (1 row), and a blank line"
    );
}

#[test]
fn format_rows_works_on_a_plain_slice() {
    assert_eq!(
        format::format_rows(&[]),
        " id | name | email \n----+------+-------\n(0 rows)\n\n",
        "format_rows(&[]) should give the header, the rule and (0 rows)"
    );
}
`;

export default {
  goal: 'Learn exactly how psql lays out a result, then split minipg so that the code that finds rows is separate from the code that prints them. The executor returns data, and a pure format module turns it into psql\'s table.',
  sections: [
    {
      type: 'read', id: 'psql-output', title: 'How psql draws a table',
      blocks: [
        'This is what psql prints for a select. Every space in it follows a rule:',
        { terminal: 'postgres=# select * from users;\n id | name  |       email\n----+-------+-------------------\n  1 | alice | alice@example.com\n  2 | bob   | bob@example.com\n(2 rows)\n\npostgres=# ' },
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="Anatomy of psql's aligned output: each column has a width, the header is centred, a dashed rule joined by plus signs, numbers right-aligned, text left-aligned, a row count and a blank line">
  <g class="mono">
  <text x="20" y="40" xml:space="preserve" class="mono"> id | name  |       email       </text>
  <text x="20" y="64" xml:space="preserve" class="mono">----+-------+-------------------</text>
  <text x="20" y="88" xml:space="preserve" class="mono">  1 | alice | alice@example.com</text>
  <text x="20" y="112" xml:space="preserve" class="mono">  2 | bob   | bob@example.com</text>
  <text x="20" y="136" xml:space="preserve" class="mono">(2 rows)</text>
  </g>
  <rect x="18" y="26" width="248" height="20" class="window"/>
  <path class="arrow-b" d="M270 36 H330"/><text x="338" y="40" class="lbl blue">header: each name centred in its column</text>
  <path class="arrow" d="M270 60 H330"/><text x="338" y="64" class="lbl">rule: width + 2 dashes per column, joined by +</text>
  <rect x="18" y="74" width="24" height="44" class="window"/>
  <path class="arrow-b" d="M30 120 V160"/><text x="20" y="176" class="lbl blue">numbers: right-aligned</text>
  <rect x="62" y="74" width="48" height="44" class="window"/>
  <path class="arrow-b" d="M86 120 V196"/><text x="62" y="212" class="lbl blue">text: left-aligned</text>
  <path class="arrow" d="M270 108 H330"/><text x="338" y="104" class="lbl">last column: no padding after the value</text>
  <path class="arrow" d="M90 132 H330"/><text x="338" y="136" class="lbl">count: (1 row) or (N rows), then a blank line</text>
  <text x="20" y="246" class="lbl">every cell has one space on each side, and | joins the columns</text>
</svg>`, caption: 'A column is as wide as its widest value, and never narrower than its name.' },
        { list: [
          '**Width:** the longest value in the column, or the column name if that is longer. `email` is 17 wide here because of `alice@example.com`.',
          '**Header:** each name is centred. When the space cannot split evenly, the extra space goes on the right. The header line keeps its trailing spaces.',
          '**Rule:** for each column, width plus 2 dashes (for the spaces around the cell), joined by `+`.',
          '**Values:** integers right-aligned, text left-aligned. The last column has no padding, so data lines have no trailing spaces.',
          '**Footer:** `(1 row)` for exactly one, `(N rows)` otherwise, including `(0 rows)`. Then an empty line.',
        ] },
        { pg: 'psql does all of this formatting. The server sends rows as messages with raw values, and psql\'s `print_aligned_text` in `src/fe_utils/print.c` measures every value, picks the widths and draws the table. So the same query looks different in another client. You can find the exact output in Postgres\'s own test files, `src/test/regress/expected/*.out`, which are psql transcripts.' },
      ],
    },
    {
      type: 'read', id: 'core-shell', title: 'Finding rows and printing rows',
      blocks: [
        'Today the executor does two jobs. It runs the statement, and it decides what the answer looks like on a terminal:',
        { code: rs`
Statement::Select => {
    for row in table.rows() {
        writeln!(output, "({}, {}, {})", row.id, row.name, row.email)?;
    }
}`, file: 'src/executor.rs, today' },
        'This is the same smell as the first `main`, one level down. In part 14, rows go to real psql over the network as binary messages, and an executor that writes text cannot do that as well. Tests also get harder, because to check which rows a select found, they must parse printed text.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="Functional core: parser, executor and format are pure functions returning values. Imperative shell: the REPL reads input and writes the formatted string. Later, the wire protocol uses the same executor with a different output">
  <rect x="10" y="20" width="440" height="120" rx="3" class="frame"/><text x="20" y="38" class="lbl">functional core: values in, values out, no I/O</text>
  <rect x="20" y="52" width="100" height="40" rx="3" class="box"/><text x="70" y="77" text-anchor="middle" class="mono">parser</text>
  <path class="arrow" d="M120 72 H158"/>
  <rect x="160" y="52" width="110" height="40" rx="3" class="hot"/><text x="215" y="77" text-anchor="middle" class="mono">executor</text>
  <path class="arrow" d="M270 72 H318"/><text x="268" y="108" class="lbl">QueryResult</text>
  <rect x="320" y="52" width="110" height="40" rx="3" class="hot"/><text x="375" y="77" text-anchor="middle" class="mono">format</text>
  <text x="330" y="128" class="lbl">String</text>
  <rect x="480" y="52" width="150" height="40" rx="3" class="ok"/><text x="555" y="77" text-anchor="middle" class="mono">repl: write!</text>
  <path class="arrow" d="M430 72 H478"/>
  <text x="480" y="38" class="lbl">imperative shell</text>
  <rect x="160" y="160" width="270" height="34" rx="3" class="ghost"/><text x="170" y="182" class="lbl">part 14: protocol.rs sends rows as messages</text>
  <path class="arrow" d="M215 92 V158"/>
</svg>`, caption: 'Each box returns a value. Only the shell reads input or writes output.' },
        { philosophy: 'This design is called functional core, imperative shell. The logic (parse, execute, format) takes values and returns values, and it never reads input or writes output. A thin shell, the REPL, does the I/O. The core is easy to test and to reuse, and the shell is too small to hide bugs.', title: 'Logic returns data' },
        { pg: 'The Postgres executor never formats anything either. It hands each result tuple to a **DestReceiver**, an object with a `receiveSlot` function. For a normal client query that is `printtup` (`src/backend/access/common/printtup.c`), which encodes the tuple as a DataRow protocol message. For `CREATE TABLE AS` it is a receiver that writes into a new table. The executor code is the same in both cases.' },
        { mem: '`table.rows().to_vec()` clones every row, with new heap buffers for every name and email. That is fine for a table in memory, but a select briefly needs twice the memory. Postgres never collects all rows first. It passes them on one by one, as it finds them. minipg will do the same in part 12, with the iterator model.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-width', q: 'A column `name` holds `al` and `bo`. How wide is it in psql\'s output (not counting the spaces around cells)?', choices: ['2, the longest value', '4, the length of the column name', '6'], answer: 1,
          explain: 'A column is never narrower than its name. `name` is 4 characters, longer than any value.' },
        { id: 'q-center', q: 'psql centres the header `id` in a column 5 wide. Which is it?', choices: ['`" id  "` (1 space left, 2 right)', '`"  id "` (2 left, 1 right)', '`"   id"`'], answer: 0,
          explain: 'There are 3 spaces to share. Half, rounded down (1), go on the left, and the rest (2) go on the right.' },
        { id: 'q-who', q: 'Who decides the widths of the columns in psql\'s output?', choices: ['The Postgres server', 'psql, after it has received the rows', 'The table\'s schema'], answer: 1,
          explain: 'The server sends raw values. psql measures them all and then draws the table, which is why it needs every row before printing.' },
        { id: 'q-format', q: 'What does this print?', code: rs`
fn main() {
    let w = 5;
    println!("[{:>w$}]", 42);
    println!("[{:<w$}]", "ab");
}`, choices: ['`[   42]` then `[ab   ]`', '`[42   ]` then `[   ab]`', '`[42]` then `[ab]`'], answer: 0,
          explain: '`>` aligns right, `<` aligns left, and `w$` takes the width from the variable `w`.' },
      ],
    },
    {
      type: 'task', id: 't-results', kind: 'build', title: 'Return results instead of printing them',
      focus: 'src/executor.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        'Change the executor so it returns what happened instead of writing it. Add a `QueryResult` enum and drop the `output` parameter:',
        { code: rs`
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    Inserted,
    Rows(Vec<Row>),
}

pub fn execute(statement: Statement, table: &mut Table) -> Result<QueryResult, DbError>`, file: 'src/executor.rs' },
        'The REPL does the printing now, still in the old `(id, name, email)` style, so the output does not change in this step. Read `tests/executor.rs`. It checks the data directly, which was impossible before.',
      ],
      newHere: [
        { name: '`fn run(...)` in the tests', what: '`run` is a helper the test file defines. It parses the text with `parser::parse` and hands the statement to `executor::execute`, so each test runs a statement in one line.' },
        { name: '`QueryResult::Rows(vec![])`', what: 'This is the `Rows` variant holding an empty `Vec`. `vec![]` with nothing inside makes an empty list.' },
        { name: '`.to_vec()`', what: '`.to_vec()` copies a slice into a new `Vec` that you own. It clones each item, so the item type must implement `Clone`.' },
      ],
      tests: { 'tests/executor.rs': EXECUTOR_TESTS },
      solution: { 'src/executor.rs': EXECUTOR, 'src/repl.rs': REPL_1 },
      why: [
        { name: 'A `QueryResult` enum',
          what: 'The executor returns what happened as data, either `Inserted` or `Rows` with the rows it found.',
          why: 'Tests can now compare the rows directly, without reading printed text. Later, the same result can become psql\'s table in the REPL or binary messages on the network (part 14).' },
        { name: '`Inserted` carries no count',
          what: 'The `Inserted` variant holds nothing.',
          why: 'A minipg insert always adds exactly one row, so there is nothing to report beyond "it worked".' },
        { name: '`Rows(Vec<Row>)` owns its rows',
          what: 'The result holds its own copies of the rows.',
          why: 'Holding `&[Row]` would need a lifetime, `QueryResult<\'a>`, and keep the table borrowed while the result lives. Owned rows avoid both. The cost is a full copy of every row on each select, which part 12 removes.' },
        { name: '`table.rows().to_vec()`',
          what: 'This clones the rows into a new `Vec`.',
          why: 'This is where the `Clone` derived in lesson 5.1 is used. Each name and email gets a new heap buffer.' },
        { name: '`#[derive(Debug, PartialEq)]` on `QueryResult`',
          what: 'Results can be printed with `{:?}` and compared with `==`.',
          why: 'The tests use `assert_eq!` on results. `PartialEq` on `QueryResult` works because `Row` derives it too, and `Vec<Row>` compares item by item.' },
        { name: 'No `output` parameter',
          what: '`execute` takes the statement and the table, and nothing to write to. `use std::io::Write;` is gone from the file.',
          why: 'The executor finds rows and no longer decides how they look. Without an output to write to, it cannot print by accident.' },
        { name: 'The REPL prints the old style for now',
          what: '`run_statement` matches on the result and writes the same `(id, name, email)` lines as before.',
          why: 'This step moves code and keeps the output the same, so every old test stays green. The new look comes in the next step, on its own.' },
        { name: '`for row in rows`',
          what: 'The loop takes the `Vec` by value, and each `row` is an owned `Row`.',
          why: 'Looping over `&rows` would work too. The REPL owns the result and needs it only for this loop.' },
      ],
      hints: [
        'The executor no longer needs `std::io::Write`. An insert returns `Ok(QueryResult::Inserted)` after `table.insert(...)?`.',
        'For select, the result must own its rows, because it outlives the borrow of the table. `table.rows().to_vec()` clones the slice into a new `Vec<Row>`. This works because `Row` derives `Clone`.',
        'In `repl.rs`, `run_statement` now matches on `executor::execute(statement, table)?` and writes each case. Import `QueryResult` with `use crate::executor::{self, QueryResult};`.',
        { code: rs`
match executor::execute(statement, table)? {
    QueryResult::Inserted => writeln!(output, "INSERT 0 1")?,
    QueryResult::Rows(rows) => {
        // the old loop, writing each row
    }
}
Ok(())` },
      ],
    },
    {
      type: 'read', id: 'widths', title: 'Measuring and padding text',
      blocks: [
        'Drawing the table takes two passes over the rows: first measure every value to find each column\'s width, then write the rows padded to those widths.',
        { code: rs`
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}

fn main() {
    let names = ["alice", "bob", "chlo\u{eb}"];

    // pass 1: measure
    let mut width = "name".len();
    for name in names {
        width = width.max(name.chars().count());
    }
    println!("width {width}");

    // pass 2: pad
    println!("[{}]", center("name", width));
    for name in names {
        println!("[{name:<width$}]  {} bytes, {} chars", name.len(), name.chars().count());
    }
}`, run: true },
        { terms: [
          ['`{:<w$}`, `{:>w$}`', 'These pad a value to the width in variable `w`, with the value on the left or on the right. Padding counts characters, which can differ from the number of bytes.'],
          ['`"-".repeat(n)`', '`"-".repeat(n)` makes a new String of `n` dashes.'],
          ['`a.max(b)`', '`a.max(b)` is the larger of two numbers.'],
        ] },
        { mem: '`chloë` is 5 characters but 6 bytes, because `ë` takes 2 bytes in UTF-8. `.len()` gives 6, and `.chars().count()` walks the bytes and counts 5. Padding uses characters, so measuring with `.len()` would make that column one too wide. psql goes further and measures **display width**, because some characters, like Chinese ones, take two columns on screen.' },
        { svg: `<svg viewBox="0 0 640 120" role="img" aria-label="The name chloë in memory: six bytes, c h l o and two bytes for ë. Five characters">
  <text x="10" y="20" class="lbl">bytes (len = 6)</text>
  <rect x="10" y="30" width="60" height="34" class="box"/><text x="40" y="52" text-anchor="middle" class="mono">63 c</text>
  <rect x="70" y="30" width="60" height="34" class="box"/><text x="100" y="52" text-anchor="middle" class="mono">68 h</text>
  <rect x="130" y="30" width="60" height="34" class="box"/><text x="160" y="52" text-anchor="middle" class="mono">6C l</text>
  <rect x="190" y="30" width="60" height="34" class="box"/><text x="220" y="52" text-anchor="middle" class="mono">6F o</text>
  <rect x="250" y="30" width="120" height="34" class="hot"/><text x="280" y="52" text-anchor="middle" class="mono">C3</text><text x="340" y="52" text-anchor="middle" class="mono">AB</text>
  <text x="250" y="86" class="lbl">one character, two bytes</text>
  <text x="10" y="110" class="lbl">characters (chars().count() = 5): c h l o &#235;</text>
</svg>`, caption: 'Padding counts characters, so measure characters.' },
      ],
    },
    {
      type: 'task', id: 't-aligned', kind: 'build', title: 'Format an aligned table',
      focus: 'src/repl.rs', tryInput: 'insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect\n\\q\n',
      blocks: [
        'Make select print exactly like psql. Write a helper in `repl.rs`, `fn write_table(rows: &[Row], output: &mut impl Write) -> Result<(), DbError>`, and call it for `QueryResult::Rows`.',
        { terminal: 'minipg=> select\n id | name  |       email\n----+-------+-------------------\n  1 | alice | alice@example.com\n  2 | bob   | bob@example.com\n(2 rows)\n\nminipg=> ' },
        'The tests in the replaced `tests/repl_statements.rs` check every space, including the header\'s trailing ones, `(1 row)`, `(0 rows)`, a wide id, and a name with `ë`. When one fails, compare the expected and actual strings character by character.',
        { note: 'The table replaces the `(id, name, email)` output, so `tests/repl_statements.rs` is replaced under the same name.', title: 'Old tests, updated' },
      ],
      newHere: [
        { name: '`concat!("a", "b", ...)` in the tests', what: '`concat!` joins string literals into one when the program compiles. The test lists the expected output one line at a time this way.' },
        { name: '`"chlo\\u{eb}"`', what: '`"chlo\\u{eb}"` is the text `chloë`. `\\u{eb}` is the Unicode escape for ë, which takes 2 bytes in UTF-8.' },
        { name: '`{:>w$}`, `{:<w$}`, `.max()`, `.repeat()`', what: 'These come from the reading above. They pad to a width held in a variable, give the larger of two numbers, and repeat a string.' },
        { name: '`row.id.to_string()`', what: '`row.id.to_string()` turns the number into its text, such as `"12345"`. Any type with `Display` has `.to_string()`.' },
        { name: '`if rows.len() == 1 { "row" } else { "rows" }`', what: 'This gives back `"row"` or `"rows"`. In Rust, `if` / `else` returns the last expression of the branch that ran, and you can store it with `let`.' },
        { name: '`writeln!(output)`', what: '`writeln!` with no text writes only a newline, which makes an empty line.' },
        { name: '`space / 2`', what: '`3 / 2` is `1`. Dividing two whole numbers drops the remainder.' },
      ],
      tests: { 'tests/repl_statements.rs': REPL_STATEMENTS_6 },
      solution: { 'src/repl.rs': REPL_2 },
      why: [
        { name: 'Two passes over the rows',
          what: 'The first loop measures, and the second writes.',
          why: 'The header needs every column\'s width, and the widest value can be in the last row. You cannot write the first line until you have seen them all. psql does the same.' },
        { name: 'Widths start at the column names',
          what: '`let mut name_width = "name".len();` starts each width at its column name.',
          why: 'A column is never narrower than its name, and this also handles an empty table. `"name".len()` says where the number comes from, where a bare `4` would not. These names are ASCII, so bytes and characters agree.' },
        { name: 'The id measured as text',
          what: '`to_string().len()` gives the number of characters in the id\'s text, minus sign included.',
          why: 'Counting digits with arithmetic would avoid a small `String` per row, but it needs more code and a special case for negative numbers. The text has exactly the width that will be printed.' },
        { name: 'Text measured with `.chars().count()`',
          what: 'Name and email widths count characters.',
          why: 'Padding with `{:<w$}` counts characters. `chloë` is 6 bytes and 5 characters, and the test checks that its column lines up.' },
        { name: 'Trailing spaces only in the header',
          what: 'The header line is `" {} | {} | {} "`, with a space after every cell. A data line pads every column but the last.',
          why: 'That is exactly what psql prints, and the tests compare every space.' },
        { name: '`center` puts the odd space on the right',
          what: '`space / 2` spaces go left, and `space - space / 2` go right.',
          why: 'Integer division rounds down, so the left side gets the smaller half, as in psql. `width - text.chars().count()` never goes below 0, because every width starts at least as wide as its name. A `usize` subtraction below 0 would panic.' },
        { name: 'Numbers right, text left',
          what: '`{:>id_width$}` aligns the id on the right, and `{:<name_width$}` aligns the name on the left.',
          why: 'psql aligns numbers on the right so their digits line up, and text on the left.' },
        { name: 'Column names as fixed text',
          what: '`"id"`, `"name"` and `"email"` appear in the code.',
          why: 'minipg has one table with fixed columns until part 11. The catalog then supplies the names.' },
        { name: '`write_table` lives in `repl.rs` for now',
          what: '`write_table` writes the layout straight to `output`.',
          why: 'This step only gets the layout right. The next step moves it into its own module, where it can be tested without a REPL.' },
      ],
      hints: [
        'Pass 1: three width variables, starting at the lengths of `"id"`, `"name"` and `"email"`, grown with `.max(...)` for every row. For the id, measure `row.id.to_string().len()`. For text, measure `.chars().count()`.',
        'The header line is `" {} | {} | {} "` with each name centred, and it ends with a space. A `center(text, width)` helper puts half the spare space (rounded down) on the left and the rest on the right.',
        'The rule is `"-".repeat(width + 2)` for each column, joined with `+`. Each data line is `" {:>id_width$} | {:<name_width$} | {}"`, with the id on the right, the name on the left, and no padding for the last column.',
        { code: rs`
let noun = if rows.len() == 1 { "row" } else { "rows" };
writeln!(output, "({} {noun})", rows.len())?;
writeln!(output)?; // the blank line psql prints after the count` },
        'Remember to import `Row` in `repl.rs`: `use crate::table::{Row, Table};`.',
      ],
      after: [
        'This code writes straight to `output` inside the REPL, so the table layout is mixed into the shell again. You cannot test the layout without running a REPL. The next step refactors that.',
      ],
    },
    {
      type: 'task', id: 't-format', kind: 'refactor', title: 'Refactor: a format module',
      focus: 'src/format.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        'Move the table drawing out of the REPL into a new module, `src/format.rs`, as pure functions that return a `String`:',
        { table: { head: ['Function', 'Returns'], rows: [
          ['`pub fn format_result(result: &QueryResult) -> String`', '`"INSERT 0 1\\n"`, or the table for `Rows`'],
          ['`pub fn format_rows(rows: &[Row]) -> String`', 'the whole table, ending with the blank line'],
        ] } },
        'Then `run_statement` in the REPL shrinks to three lines that parse, execute, and `write!` the formatted text. The output does not change. Read `tests/format.rs`, which tests the layout without a REPL.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="File tree after the lesson: src contains main.rs, lib.rs, repl.rs, meta.rs, parser.rs, error.rs, table.rs, executor.rs and the new format.rs">
  <rect x="10" y="10" width="620" height="130" rx="3" class="box"/>
  <text x="24" y="34" class="mono">src/</text>
  <text x="44" y="58" class="mono">main.rs</text><text x="160" y="58" class="lbl">thin shell</text>
  <text x="44" y="80" class="mono">repl.rs</text><text x="160" y="80" class="lbl">the loop: read, run, write</text>
  <text x="44" y="102" class="mono">lib.rs, meta.rs, error.rs</text>
  <text x="340" y="58" class="mono">parser.rs</text><text x="440" y="58" class="lbl">text to Statement</text>
  <text x="340" y="80" class="mono">executor.rs</text><text x="440" y="80" class="lbl">Statement to QueryResult</text>
  <rect x="332" y="88" width="290" height="22" class="hot"/><text x="340" y="104" class="mono">format.rs</text><text x="440" y="104" class="lbl">QueryResult to String</text>
  <text x="340" y="128" class="mono">table.rs</text><text x="440" y="128" class="lbl">Row, Table, the rules</text>
</svg>`, caption: 'Each step of the pipeline has its own file.' },
      ],
      newHere: [
        { name: '`format::format_rows(&[])`', what: 'This calls `format_rows` with an empty slice. `&[]` borrows an empty array, and Rust turns it into a `&[Row]`.' },
        { name: '`String::new()` and `push_str(...)`', what: '`String::new()` makes an empty `String`. `push_str` adds text to its end, growing the heap buffer when needed.' },
        { name: 'A **pure function**', what: 'A pure function\'s result depends only on its arguments. It reads no input, writes no output, and changes nothing outside itself.' },
      ],
      tests: { 'tests/format.rs': FORMAT_TESTS },
      solution: { 'src/lib.rs': LIB_3, 'src/format.rs': FORMAT, 'src/repl.rs': REPL_3 },
      why: [
        { name: 'A `format` module of pure functions',
          what: '`format_result` and `format_rows` take values and return a `String`.',
          why: 'A test can check the layout by comparing two strings, with no REPL and no output stream. This is the functional core from the reading, and the REPL stays the shell that does the writing.' },
        { name: '`format_result` borrows',
          what: '`format_result(result: &QueryResult)` only reads the result.',
          why: 'Formatting needs no ownership. The caller keeps the result and could use it again.' },
        { name: '`match result` on a reference',
          what: 'Matching on a `&QueryResult` makes the arms bind references, so `rows` is a `&Vec<Row>`.',
          why: 'Nothing is moved out of the borrowed result. `format_rows(rows)` accepts it, because Rust turns `&Vec<Row>` into `&[Row]` where a slice is expected.' },
        { name: '`"INSERT 0 1\\n"` ends with a newline',
          what: 'Every formatted result ends its own lines.',
          why: 'The REPL then writes the text as it is, whatever the result was. One rule for every result keeps the shell simple.' },
        { name: '`format_rows` is `pub` on its own',
          what: 'Tests and other modules can format a plain slice of rows.',
          why: 'Formatting rows does not need a `QueryResult` around them. The test calls it with `&[]` to check the empty table.' },
        { name: '`out.push_str(&format!(...))`',
          what: 'Each line is built with `format!` and appended to `out`.',
          why: '`writeln!(out, ...)` can also write into a `String` if you import `std::fmt::Write`, which saves a temporary `String` per line. We kept `format!` because it needs no new trait. A handful of small strings costs nothing you would notice.' },
        { name: 'An explicit `\\n` on each line',
          what: 'Every `format!` ends with `\\n`.',
          why: '`writeln!` added the newline before. `format!` adds none, so the newline is now part of the text.' },
        { name: '`center` stays private',
          what: '`center` has no `pub`.',
          why: 'Only `format_rows` uses it. As a private function, it can change without affecting anything outside the module.' },
        { name: '`write!(output, "{}", ...)` in the REPL',
          what: 'The REPL writes the formatted text in one call.',
          why: 'The text already ends with its newline, so `writeln!` would add a blank line. `run_statement` is now three steps: parse, execute, write.' },
      ],
      hints: [
        'Add `pub mod format;` to `lib.rs`. In `format.rs`, `use crate::executor::QueryResult;` and `use crate::table::Row;`.',
        'Build the text in a `String`: `let mut out = String::new();` then `out.push_str(&format!(...))` for each line, where the old code had `writeln!`. Remember the `\\n` at the end of each line, since `format!` does not add one.',
        'Move `center` into `format.rs` too. It can stay private (no `pub`), because only `format_rows` uses it.',
        { code: rs`
// src/repl.rs
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, table)?;
    // one write! of format::format_result(&result)
    Ok(())
}` },
        'The compiler will warn about unused imports in `repl.rs` (`QueryResult`, `Row`) once the old code is gone. Remove them, because the verifier treats warnings as problems.',
      ],
      after: [
        'Follow one select through minipg now: `repl` reads the line, `parser` makes a `Statement`, `executor` returns a `QueryResult`, `format` makes a `String`, and `repl` writes it. Each step is a function you can test alone. The rest of the course adds storage, pages and indexes to this pipeline.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-anatomy', q: 'Draw psql\'s output for a select of two rows from users. Label the rules for widths, the header, the rule line, alignment and the footer.', draw: true,
          a: 'Each column is as wide as its widest value or its name. Header names centred (odd space on the right), with trailing spaces. Rule: width + 2 dashes per column joined by `+`. Numbers right-aligned, text left-aligned, no padding after the last column. Footer `(2 rows)` (or `(1 row)`), then a blank line.' },
        { id: 'r-core-shell', q: 'What is "functional core, imperative shell", and where is each in minipg?', a: 'Logic is pure functions that take and return values (parser, executor, format). A thin shell does the I/O (the REPL loop and main). The core is easy to test and reuse, and the shell is small.' },
        { id: 'r-destreceiver', q: 'How does the Postgres executor send rows somewhere without knowing where?', a: 'It hands each tuple to a DestReceiver. For a client, `printtup` turns it into a DataRow message; other receivers write into a table or a tuplestore. psql, on the client, does the table formatting.' },
        { id: 'r-chars', q: 'Why does minipg measure text widths with `.chars().count()` and not `.len()`?', a: '`.len()` counts bytes, but padding with `{:<w$}` counts characters. Non-ASCII characters take several bytes in UTF-8, so byte widths would misalign the columns.' },
      ],
    },
  ],
};
