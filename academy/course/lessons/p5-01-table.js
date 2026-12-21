const rs = String.raw;

// ---------- the code at each step ----------

const LIB_1 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod meta;
pub mod parser;
pub mod repl;
pub mod table;
`;

const LIB_2 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod executor;
pub mod meta;
pub mod parser;
pub mod repl;
pub mod table;
`;

const TABLE_1 = rs`
//! The users table, kept in memory.

use crate::error::DbError;

/// One row of the users table. Postgres calls a row a tuple.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub id: i32,
    pub name: String,
    pub email: String,
}

/// The users table: its rows in the order they were inserted.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    rows: Vec<Row>,
}

impl Table {
    /// An empty table.
    pub fn new() -> Table {
        Table { rows: Vec::new() }
    }

    /// Adds a row at the end. It cannot fail yet; constraints come in step 3.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        self.rows.push(row);
        Ok(())
    }

    /// Every row, in the order they were inserted.
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }
}
`;

const TABLE_3 = rs`
//! The users table, kept in memory.

use crate::error::DbError;

/// The longest name, in bytes: the column is varchar(32).
pub const NAME_MAX: usize = 32;
/// The longest email, in bytes: the column is varchar(255).
pub const EMAIL_MAX: usize = 255;

/// One row of the users table. Postgres calls a row a tuple.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub id: i32,
    pub name: String,
    pub email: String,
}

/// The users table: its rows in the order they were inserted.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    rows: Vec<Row>,
}

impl Table {
    /// An empty table.
    pub fn new() -> Table {
        Table { rows: Vec::new() }
    }

    /// Adds a row at the end, if it obeys the table's rules:
    /// strings fit their columns, and no other row has the same id.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        if row.name.len() > NAME_MAX {
            return Err(DbError::ValueTooLong { max: NAME_MAX });
        }
        if row.email.len() > EMAIL_MAX {
            return Err(DbError::ValueTooLong { max: EMAIL_MAX });
        }
        if self.rows.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }
        self.rows.push(row);
        Ok(())
    }

    /// Every row, in the order they were inserted.
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }
}
`;

const EXECUTOR = rs`
//! The executor: runs a parsed statement against the table.

use std::io::Write;

use crate::error::DbError;
use crate::parser::Statement;
use crate::table::{Row, Table};

/// Runs one statement and writes its answer to the output.
pub fn execute(statement: Statement, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    match statement {
        Statement::Insert { id, name, email } => {
            table.insert(Row { id, name, email })?;
            writeln!(output, "INSERT 0 1")?;
        }
        Statement::Select => {
            for row in table.rows() {
                writeln!(output, "({}, {}, {})", row.id, row.name, row.email)?;
            }
        }
    }
    Ok(())
}
`;

const REPL = rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
use crate::executor;
use crate::meta::{self, MetaCommand};
use crate::parser;
use crate::table::Table;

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

/// Parses one statement and runs it against the table.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    executor::execute(statement, table, output)
}
`;

const ERROR_3 = rs`
//! DbError: the one error type for all of minipg.

use std::fmt;
use std::io;

/// Everything that can go wrong in minipg.
/// Display gives the message Postgres would print after "ERROR:  ".
#[derive(Debug)]
pub enum DbError {
    /// A word that does not fit the grammar.
    SyntaxError(String),
    /// The statement ended before it was complete.
    UnexpectedEnd,
    /// A value that should be an integer is not one.
    InvalidInteger(String),
    /// Reading input or writing output failed.
    Io(io::Error),
    /// A row with this id already exists.
    DuplicateKey(i32),
    /// A text value is longer than its column allows.
    ValueTooLong { max: usize },
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError(word) => write!(f, "syntax error at or near \"{word}\""),
            DbError::UnexpectedEnd => write!(f, "syntax error at end of input"),
            DbError::InvalidInteger(text) => {
                write!(f, "invalid input syntax for type integer: \"{text}\"")
            }
            DbError::Io(err) => write!(f, "could not read or write: {err}"),
            DbError::DuplicateKey(id) => write!(
                f,
                "duplicate key value violates unique constraint \"users_pkey\"\nDETAIL:  Key (id)=({id}) already exists."
            ),
            DbError::ValueTooLong { max } => {
                write!(f, "value too long for type character varying({max})")
            }
        }
    }
}

impl std::error::Error for DbError {}

/// Lets ? turn an io::Error into a DbError on its way out of a function.
impl From<io::Error> for DbError {
    fn from(err: io::Error) -> DbError {
        DbError::Io(err)
    }
}
`;

// ---------- tests ----------

const TABLE_TESTS = rs`
// Step 1: Row and Table, as a library. These tests do not start minipg; they use the table directly.
use minipg::table::{Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn a_new_table_is_empty() {
    let table = Table::new();
    assert!(table.rows().is_empty(), "Table::new() should have no rows");
}

#[test]
fn inserted_rows_come_back_in_order() {
    let mut table = Table::new();
    table.insert(row(1, "alice", "alice@example.com")).expect("the first insert should work");
    table.insert(row(2, "bob", "bob@example.com")).expect("the second insert should work");
    assert_eq!(
        table.rows(),
        &[row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")],
        "rows() should return every inserted row, in the order they were inserted"
    );
}
`;

const REPL_STATEMENTS_5 = rs`
// What minipg prints for a statement. Updated in p5-01: statements now run against the table.
mod common;

#[test]
fn insert_answers_insert_0_1() {
    let out = common::run("insert 1 alice alice@example.com\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "an insert should answer INSERT 0 1, like Postgres");
}

#[test]
fn select_shows_every_inserted_row() {
    let out = common::run("insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect\n");
    assert_eq!(
        out.stdout,
        "minipg=> INSERT 0 1\nminipg=> INSERT 0 1\nminipg=> (1, alice, alice@example.com)\n(2, bob, bob@example.com)\nminipg=> ",
        "select should print each row as (id, name, email), one per line, in insertion order"
    );
}

#[test]
fn select_on_an_empty_table_prints_nothing() {
    let out = common::run("select\n");
    assert_eq!(out.stdout, "minipg=> minipg=> ", "with no rows, select prints no lines (for now)");
}
`;

const REPL_ERRORS_5 = rs`
// minipg prints errors like Postgres: "ERROR:", two spaces, the message.
// Updated in p5-01: after an error, an insert runs instead of printing a parsed statement.
mod common;

#[test]
fn errors_are_printed_like_postgres() {
    let out = common::run("hello\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ",
        "a bad statement should print ERROR:, two spaces, the message, then prompt again"
    );
}

#[test]
fn an_error_does_not_stop_minipg() {
    let out = common::run("hello\ninsert 1 alice alice@example.com\n");
    assert!(out.stdout.ends_with("minipg=> INSERT 0 1\nminipg=> "), "after an error minipg should keep going. Got {:?}", out.stdout);
}
`;

const CONSTRAINT_TESTS = rs`
// Step 3: the table's rules, checked on insert.
mod common;

use minipg::error::DbError;
use minipg::table::{EMAIL_MAX, NAME_MAX, Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn the_column_limits_are_32_and_255_bytes() {
    assert_eq!(NAME_MAX, 32, "name is varchar(32)");
    assert_eq!(EMAIL_MAX, 255, "email is varchar(255)");
}

#[test]
fn a_duplicate_id_is_rejected_and_nothing_is_added() {
    let mut table = Table::new();
    table.insert(row(1, "alice", "alice@example.com")).expect("the first insert should work");
    let err = table.insert(row(1, "bob", "bob@example.com")).expect_err("a second row with id 1 should be refused");
    assert!(matches!(err, DbError::DuplicateKey(1)), "expected DbError::DuplicateKey(1), got {err:?}");
    assert_eq!(table.rows().len(), 1, "a refused insert must not add a row");
}

#[test]
fn a_name_of_exactly_32_bytes_fits() {
    let mut table = Table::new();
    table.insert(row(1, &"a".repeat(32), "a@example.com")).expect("a 32-byte name is allowed");
}

#[test]
fn a_name_of_33_bytes_is_too_long() {
    let mut table = Table::new();
    let err = table.insert(row(1, &"a".repeat(33), "a@example.com")).expect_err("a 33-byte name should be refused");
    assert!(matches!(err, DbError::ValueTooLong { max: 32 }), "expected ValueTooLong {{ max: 32 }}, got {err:?}");
    assert!(table.rows().is_empty(), "a refused insert must not add a row");
}

#[test]
fn an_email_of_256_bytes_is_too_long() {
    let mut table = Table::new();
    let err = table.insert(row(1, "alice", &"e".repeat(256))).expect_err("a 256-byte email should be refused");
    assert!(matches!(err, DbError::ValueTooLong { max: 255 }), "expected ValueTooLong {{ max: 255 }}, got {err:?}");
}

#[test]
fn the_limit_counts_bytes_not_characters() {
    let mut table = Table::new();
    let name = "\u{e9}".repeat(17); // 17 characters, but each is 2 bytes in UTF-8: 34 bytes
    assert!(table.insert(row(1, &name, "a@example.com")).is_err(), "a name of 17 two-byte characters is 34 bytes, over the limit");
}

#[test]
fn a_duplicate_prints_like_postgres() {
    let out = common::run("insert 1 alice alice@example.com\ninsert 1 bob bob@example.com\n");
    assert_eq!(
        out.stdout,
        "minipg=> INSERT 0 1\nminipg=> ERROR:  duplicate key value violates unique constraint \"users_pkey\"\nDETAIL:  Key (id)=(1) already exists.\nminipg=> ",
        "a duplicate id should print Postgres's two lines: the ERROR and the DETAIL"
    );
}

#[test]
fn a_long_name_prints_like_postgres() {
    let input = format!("insert 1 {} a@example.com\n", "n".repeat(40));
    let out = common::run(&input);
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  value too long for type character varying(32)\nminipg=> ",
        "a name over 32 bytes should print Postgres's message"
    );
}
`;

export default {
  goal: 'Understand tuples, heaps and schemas, and how a row sits in memory, then give minipg a real table: insert rows, select them back, and enforce the rules Postgres would.',
  sections: [
    {
      type: 'read', id: 'tuples', title: 'Rows, tuples and the heap',
      blocks: [
        'Here is minipg\'s one table after two inserts. Every row has the same three columns. The **schema** names the columns and the type that each one holds.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="The users table: a schema with columns id integer, name varchar(32) and email varchar(255), and two rows, each a tuple. The rows sit in a heap in insertion order">
  <text x="10" y="18" class="lbl">schema: the shape every row must have</text>
  <rect x="10" y="26" width="80" height="44" class="hot"/><text x="50" y="45" text-anchor="middle" class="mono">id</text><text x="50" y="62" text-anchor="middle" class="lbl">integer</text>
  <rect x="90" y="26" width="160" height="44" class="hot"/><text x="170" y="45" text-anchor="middle" class="mono">name</text><text x="170" y="62" text-anchor="middle" class="lbl">varchar(32)</text>
  <rect x="250" y="26" width="220" height="44" class="hot"/><text x="360" y="45" text-anchor="middle" class="mono">email</text><text x="360" y="62" text-anchor="middle" class="lbl">varchar(255)</text>
  <rect x="10" y="80" width="80" height="34" class="box"/><text x="50" y="102" text-anchor="middle" class="mono">1</text>
  <rect x="90" y="80" width="160" height="34" class="box"/><text x="100" y="102" class="mono">alice</text>
  <rect x="250" y="80" width="220" height="34" class="box"/><text x="260" y="102" class="mono">alice@example.com</text>
  <rect x="10" y="114" width="80" height="34" class="box"/><text x="50" y="136" text-anchor="middle" class="mono">2</text>
  <rect x="90" y="114" width="160" height="34" class="box"/><text x="100" y="136" class="mono">bob</text>
  <rect x="250" y="114" width="220" height="34" class="box"/><text x="260" y="136" class="mono">bob@example.com</text>
  <rect x="10" y="148" width="460" height="34" class="ghost"/><text x="20" y="170" class="lbl">the next insert goes at the end</text>
  <path class="arrow" d="M480 97 H520"/><text x="528" y="94" class="lbl">one row</text><text x="528" y="110" class="lbl">= one tuple</text>
  <path class="arrow" d="M480 50 H520"/><text x="528" y="47" class="lbl">one column</text><text x="528" y="63" class="lbl">= one attribute</text>
  <text x="10" y="208" class="lbl">together the rows form a heap, kept in the order they arrived, unsorted</text>
</svg>`, caption: 'A table is a schema plus a pile of rows that fit it.' },
        { terms: [
          ['tuple', 'A tuple is one row, a fixed list of values with one per column. Postgres source code calls a row a tuple.'],
          ['attribute', 'An attribute is one column of a tuple, with a name and a type.'],
          ['schema', 'The schema is the list of attributes a table\'s tuples must have.'],
          ['relation', 'Relation is the formal name for a table, a set of tuples with the same schema. Postgres calls tables relations everywhere (`pg_class`, `relname`).'],
          ['heap', 'A heap stores a table\'s rows in no particular order, and new rows go wherever there is room. It is a different thing from the memory heap with the same name.'],
        ] },
        { pg: 'A Postgres table is a **heap file**: a file of 8 KB pages, each holding as many tuples as fit. A new tuple goes into any page with free space. Each tuple has a 23-byte header (`HeapTupleHeaderData`, in `src/include/access/htup_details.h`) and an address called its **ctid**: page number and slot, like `(0,1)`. Try `SELECT ctid, * FROM users;` in real Postgres. The schema itself lives in the catalog. `pg_class` has one row per table, and `pg_attribute` has one row per column.' },
        'For now minipg\'s heap is a `Vec<Row>` in memory. Rows go at the end, like new tuples going into a heap\'s last page. When minipg exits, the rows are gone. Part 7 saves them to disk.',
      ],
    },
    {
      type: 'read', id: 'row-memory', title: 'A row in memory',
      blocks: [
        'A row is a struct with one field per column:',
        { code: rs`
#[derive(Debug, Clone, PartialEq)]
struct Row {
    id: i32,
    name: String,
    email: String,
}

fn main() {
    let rows = vec![
        Row { id: 1, name: "alice".to_string(), email: "alice@example.com".to_string() },
        Row { id: 2, name: "bob".to_string(), email: "bob@example.com".to_string() },
    ];
    println!("one Row is {} bytes", std::mem::size_of::<Row>());
    println!("the Vec itself is {} bytes", std::mem::size_of_val(&rows));
    println!("{:?}", rows[1]);
}`, run: true },
        { terms: [
          ['`std::mem::size_of_val(&rows)`', '`size_of_val` gives the size in bytes of the value itself. For a `Vec` that is its pointer, length and capacity, without the heap buffer.'],
          ['`rows[1]`', '`rows[1]` is the item at index 1, the second one. Indexes start at 0.'],
        ] },
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="The Vec on the stack points to a heap buffer of Row slots, 56 bytes each. Each Row holds an id and two Strings, whose bytes are in further heap buffers">
  <text x="10" y="18" class="lbl">stack</text>
  <rect x="10" y="26" width="150" height="54" rx="3" class="hot"/><text x="20" y="48" class="mono">rows: Vec&lt;Row&gt;</text><text x="20" y="68" class="mono">ptr | len 2 | cap 2</text>
  <path class="arrow" d="M160 52 H208"/>
  <text x="210" y="18" class="lbl">heap: the Vec's buffer, 56 bytes per Row</text>
  <rect x="210" y="26" width="200" height="98" class="box"/>
  <text x="220" y="46" class="mono">name: ptr|len|cap</text><text x="220" y="70" class="mono">email: ptr|len|cap</text><text x="220" y="94" class="mono">id: 1  (+4 padding)</text><text x="220" y="116" class="lbl">Row 0</text>
  <rect x="210" y="124" width="200" height="98" class="box"/>
  <text x="220" y="144" class="mono">name: ptr|len|cap</text><text x="220" y="168" class="mono">email: ptr|len|cap</text><text x="220" y="192" class="mono">id: 2  (+4 padding)</text><text x="220" y="214" class="lbl">Row 1</text>
  <path class="arrow" d="M410 42 H458"/><rect x="460" y="30" width="80" height="24" class="lend"/><text x="468" y="47" class="mono">alice</text>
  <path class="arrow" d="M410 66 H458"/><rect x="460" y="58" width="170" height="24" class="lend"/><text x="468" y="75" class="mono">alice@example.com</text>
  <path class="arrow" d="M410 140 H458"/><rect x="460" y="128" width="80" height="24" class="lend"/><text x="468" y="145" class="mono">bob</text>
  <path class="arrow" d="M410 164 H458"/><rect x="460" y="156" width="170" height="24" class="lend"/><text x="468" y="173" class="mono">bob@example.com</text>
  <text x="10" y="248" class="lbl">2 rows: 1 buffer of Row slots, plus 4 small text buffers scattered around the heap</text>
</svg>`, caption: 'The ids sit inside each Row. The text is elsewhere on the heap, behind pointers.' },
        { mem: 'A `Row` is 56 bytes: two Strings of 24 bytes (pointer, length, capacity) and a 4-byte `i32`, plus 4 bytes of padding so the next Row\'s pointers start on an 8-byte boundary. Rust put the id last to waste as little space as possible. The text lives outside the Row, because each String points to its own heap allocation. So reading every name means jumping around memory. You also cannot write this table to a file as it is, because pointers mean nothing outside this process. Part 6 fixes both problems by packing each row into a fixed run of bytes.' },
        { pg: 'Postgres stores a tuple\'s values inside the tuple itself: the 4-byte integer, then each text value with a short length header in front of its bytes. A tuple holds no pointers, so a page can be written to disk and read back as is.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-heap', q: 'In database terms, what is a heap?', choices: ['The memory a program gets from malloc', 'A table\'s rows stored in no particular order', 'A sorted tree of rows'], answer: 1,
          explain: 'The word is the same as the memory heap, but the idea is different. A heap table keeps rows wherever there is room, in no order. Finding one row means scanning, unless there is an index.' },
        { id: 'q-size', q: 'How many heap allocations hold the text of 3 rows in a `Vec<Row>` (not counting the Vec\'s own buffer)?', choices: ['0, because the text is inside each Row', '3, one per row', '6, one per String'], answer: 2,
          explain: 'Each Row has two Strings, and each non-empty String owns its own heap buffer. 3 rows, 2 Strings each.' },
        { id: 'q-tuple', q: 'What does Postgres call one row of a table in its source code?', choices: ['A record', 'A tuple', 'A page'], answer: 1,
          explain: 'A tuple. A page is the 8 KB unit that holds many tuples.' },
        { id: 'q-struct', q: 'What does this print?', code: rs`
#[derive(Debug, Clone, PartialEq)]
struct Row { id: i32, name: String }

fn main() {
    let a = Row { id: 1, name: "alice".to_string() };
    let b = a.clone();
    println!("{}", a == b);
}`, choices: ['`true`', '`false`, they are at different addresses', 'It does not compile'], answer: 0,
          explain: '`clone` makes a new Row with its own copy of the text. The derived `PartialEq` compares field by field and ignores addresses, so they are equal.' },
      ],
    },
    {
      type: 'task', id: 't-row-table', kind: 'build', title: 'Define Row and Table',
      focus: 'src/table.rs',
      blocks: [
        'Create `src/table.rs` with a `pub struct Row` (`id: i32`, `name: String`, `email: String`, all `pub`) and a `pub struct Table` that keeps its rows in a private `Vec<Row>`.',
        { table: { head: ['Method', 'Does'], rows: [
          ['`Table::new() -> Table`', 'an empty table'],
          ['`insert(&mut self, row: Row) -> Result<(), DbError>`', 'adds the row at the end and returns `Ok(())`'],
          ['`rows(&self) -> &[Row]`', 'lends out every row, in order'],
        ] } },
        '`insert` cannot fail yet, but it returns a `Result` already, because it can fail from step 3 on. Read `tests/table.rs`. main and the REPL do not change in this step.',
      ],
      newHere: [
        { name: '`fn row(...)` in the tests', what: '`row` is a small helper the test file defines for itself. Each test builds a `Row` with one short call.' },
        { name: '`Row { id, name: name.to_string(), ... }`', what: 'This builds a struct (lesson 1.9). `id` alone is short for `id: id`, allowed when a variable has the same name as the field.' },
        { name: '`pub struct` and `pub` fields', what: '`pub struct` makes the struct visible outside its module, and each field needs its own `pub` too. A field without it is private, so only code in `table.rs` can read or change it.' },
        { name: '`impl Table { ... }`, `&self` and `&mut self`', what: 'An `impl` block holds the methods of a type (lesson 1.9). A method with `&self` reads the value, and one with `&mut self` may change it.' },
        { name: '`Result<(), DbError>`', what: '`()` is the **unit type**, the empty value that means "nothing to return". `Ok(())` says "it worked, and there is no value to hand back".' },
        { name: '`-> &[Row]`', what: '`-> &[Row]` returns a slice of rows (lesson 1.8). It is a borrowed view of rows that sit side by side, and nothing is copied.' },
        { name: '`#[derive(Debug, Clone, PartialEq)]`', what: 'This asks the compiler to write printing (`{:?}`), copying (`.clone()`) and comparing (`==`) for the struct.' },
      ],
      tests: { 'tests/table.rs': TABLE_TESTS },
      solution: { 'src/lib.rs': LIB_1, 'src/table.rs': TABLE_1 },
      why: [
        { name: 'A new module, `table.rs`',
          what: 'Rows and the table get their own file.',
          why: 'Storing rows is a separate job from parsing them. Parts 6 to 10 change how rows are stored, and those changes stay inside this module.' },
        { name: '`Row` has public fields',
          what: 'Any code can build a `Row` and read its fields.',
          why: 'A row is plain data with no rules of its own. Getters and a constructor would add code and protect nothing.' },
        { name: '`Table` keeps `rows` private',
          what: 'Code outside `table.rs` cannot touch the `Vec`.',
          why: 'With a public field, other code could push a row and skip the rules. Every row must go through `insert`, where step 3 puts the table\'s rules.' },
        { name: '`Clone` in the derive',
          what: '`.clone()` makes a full copy of a `Row`.',
          why: 'Nothing calls it yet, and the tests need only `Debug` and `PartialEq`. The next lesson copies rows into a query result, and adding `Clone` now avoids touching this line again.' },
        { name: 'Rows in a `Vec`',
          what: 'Rows sit in a `Vec<Row>` in the order they arrived.',
          why: 'A `HashMap` by id would find an id faster, but it would lose the insertion order that select shows. The `Vec` copies a Postgres heap, which keeps rows in no order of its own. Part 10 adds an index for fast lookups, as Postgres does.' },
        { name: '`Table::new()`',
          what: '`Table::new()` is a function on the type, with no `self`, that builds an empty table.',
          why: 'Rust has no constructors built into the language. A function called `new` is the usual convention.' },
        { name: '`insert` takes the row by value',
          what: '`insert(&mut self, row: Row)` moves the row into the table.',
          why: 'The table keeps the row, so it must own it. Taking `&Row` would force a copy inside `insert`.' },
        { name: '`insert` returns a `Result` already',
          what: '`insert` always returns `Ok(())` in this step.',
          why: 'Step 3 adds the rules, and then `insert` can fail. The code that calls `insert` already handles errors, so it does not change in step 3.' },
        { name: '`rows` returns a slice',
          what: '`rows(&self) -> &[Row]` lends all rows as a slice. `&self.rows` is a `&Vec<Row>`, and Rust turns it into a `&[Row]` because the return type asks for one.',
          why: 'A slice copies nothing and hides the `Vec` behind it, so callers can read the rows and cannot add any. Returning a cloned `Vec<Row>` would copy every row and every string.' },
      ],
      hints: [
        'Declare the module in `lib.rs` with `pub mod table;`, and bring the error type into `table.rs` with `use crate::error::DbError;`.',
        'The tests compare rows with `assert_eq!`, so `Row` needs `#[derive(Debug, PartialEq)]`. Add `Clone` too, because the next lesson needs it.',
        '`rows` lends the Vec\'s contents as a slice. `&self.rows` turns `&Vec<Row>` into `&[Row]` on its own.',
        { code: rs`
pub struct Table {
    rows: Vec<Row>,
}

impl Table {
    pub fn new() -> Table {
        Table { rows: Vec::new() }
    }

    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        // add it, then say it worked
    }

    // rows()
}` },
      ],
      after: [
        'The `rows` field is private, so code outside `table.rs` cannot push to the Vec directly. Every row must come in through `insert`, and step 3 puts the rules there.',
      ],
    },
    {
      type: 'read', id: 'executor', title: 'Executing a statement',
      blocks: [
        'The parser says what a statement means. Another part of minipg must **do** it, by putting the row in the table or reading the rows out. In Postgres that part is called the executor.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="The REPL reads a line, the parser makes a Statement, the executor runs it against the table and writes the answer, INSERT 0 1 or the rows">
  <rect x="10" y="50" width="110" height="44" rx="3" class="box"/><text x="65" y="77" text-anchor="middle" class="mono">line</text>
  <path class="arrow" d="M120 72 H158"/>
  <rect x="160" y="50" width="110" height="44" rx="3" class="box"/><text x="215" y="77" text-anchor="middle" class="mono">parser</text>
  <path class="arrow" d="M270 72 H308"/><text x="276" y="64" class="lbl">Statement</text>
  <rect x="310" y="50" width="120" height="44" rx="3" class="hot"/><text x="370" y="77" text-anchor="middle" class="mono">executor</text>
  <path class="arrow" d="M370 94 V118"/><rect x="310" y="118" width="120" height="28" rx="3" class="ok"/><text x="370" y="137" text-anchor="middle" class="mono">Table</text>
  <path class="arrow" d="M430 72 H478"/>
  <rect x="480" y="30" width="150" height="34" rx="3" class="box"/><text x="490" y="52" class="mono">INSERT 0 1</text>
  <rect x="480" y="80" width="150" height="34" rx="3" class="box"/><text x="490" y="102" class="mono">(1, alice, ...)</text>
</svg>`, caption: 'The new module, `executor.rs`, sits between the parser and the table.' },
        'The executor takes the `Statement` by value. For an insert, it moves the `String`s out of the statement and into a new `Row`, so the text is not copied again:',
        { code: rs`
#[derive(Debug)]
enum Statement { Insert { id: i32, name: String, email: String } }

#[derive(Debug)]
struct Row { id: i32, name: String, email: String }

fn main() {
    let statement = Statement::Insert { id: 1, name: "alice".to_string(), email: "a@example.com".to_string() };
    let row = match statement {
        Statement::Insert { id, name, email } => Row { id, name, email },
    };
    println!("{row:?}");
}`, run: true },
        { terms: [
          ['`Statement::Insert { id, name, email } =>`', 'This pattern takes the variant apart into three variables named after its fields.'],
          ['`Row { id, name, email }`', 'This builds a `Row` from variables with the same names as its fields (lesson 1.9).'],
          ['`let row = match ... { ... };`', 'A `match` gives back the value of the arm that ran, so you can store it.'],
        ] },
        { mem: 'Moving a String copies only its 24-byte header (pointer, length, capacity). The bytes `alice` stay where `.to_string()` put them in the parser, and the Row now owns them. Each value is allocated once, in the parser, and those same bytes end up in the table.' },
        'After an insert, Postgres answers with a **command tag**: `INSERT 0 1`. The `1` is the number of rows inserted. The `0` is an old field that once held the new row\'s object id. It is always 0 now, but psql still shows it.',
        { pg: 'A raw parse tree like ours goes through analysis and planning first. Then `ExecutorRun` in `src/backend/executor/execMain.c` runs the plan. For an insert, `ExecInsert` in `nodeModifyTable.c` calls `heap_insert` to put the tuple into a page. The command tag is built in `tcop/cmdtag.c`.' },
      ],
    },
    {
      type: 'task', id: 't-execute', kind: 'build', title: 'Execute insert and select',
      focus: 'src/executor.rs', tryInput: 'insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect\n\\q\n',
      blocks: [
        'Create `src/executor.rs` with `pub fn execute(statement: Statement, table: &mut Table, output: &mut impl Write) -> Result<(), DbError>`. An insert adds a Row and writes `INSERT 0 1`. A select writes each row as `(id, name, email)`, one per line. The output looks nothing like psql\'s table yet. The next lesson fixes that.',
        { terminal: 'minipg=> insert 1 alice alice@example.com\nINSERT 0 1\nminipg=> select\n(1, alice, alice@example.com)\nminipg=> ' },
        'In `repl.rs`, create one `Table` before the loop and pass it to the executor instead of printing the statement with `{:?}`.',
        { note: 'This step changes what minipg does. Statements now run instead of being printed. So `tests/repl_statements.rs` and `tests/repl_errors.rs` are replaced with updated versions under the same names.', title: 'Old tests, updated' },
      ],
      newHere: [
        { name: '`Statement::Insert { id, name, email } => ...`', what: 'This pattern takes the variant apart, as in the reading above. Because the `Statement` is owned, the `String`s move into the new variables.' },
        { name: '`for row in table.rows()`', what: 'This loops over a slice. Each `row` is a `&Row`, a reference to a row that stays in the table.' },
        { name: '`table: &mut Table`', what: '`&mut Table` is a mutable borrow (lesson 1.7). The function may change the table, and the caller keeps owning it.' },
        { name: 'Replaced test files', what: '`tests/repl_statements.rs` and `tests/repl_errors.rs` are new versions, each marked `Updated in p5-01` at the top. They expect `INSERT 0 1` and rows where the old ones expected debug output.' },
      ],
      tests: { 'tests/repl_statements.rs': REPL_STATEMENTS_5, 'tests/repl_errors.rs': REPL_ERRORS_5 },
      solution: { 'src/lib.rs': LIB_2, 'src/executor.rs': EXECUTOR, 'src/repl.rs': REPL },
      why: [
        { name: 'A new module, `executor.rs`',
          what: 'Running a statement gets its own module, between the parser and the table.',
          why: 'Postgres has the same split. The parser says what a statement means, and the executor does it. Part 12 grows this module into real executor nodes.' },
        { name: '`execute` takes the statement by value',
          what: 'The executor owns the statement and can take it apart.',
          why: 'With `&Statement`, the executor would have to clone `name` and `email`. Owning it lets the insert pattern move those `String`s straight into the new `Row`. The REPL does not need the statement afterwards.' },
        { name: '`table: &mut Table`',
          what: 'The executor borrows the table.',
          why: 'The REPL owns the one table for the whole session. Each statement borrows it only for the length of the call.' },
        { name: '`table.insert(...)?` before `writeln!`',
          what: 'The insert runs first, and the tag is written only if it worked.',
          why: 'From step 3, `insert` can refuse a row. `?` returns the error before `INSERT 0 1` is written, so minipg never reports a row it did not store.' },
        { name: '`INSERT 0 1` as fixed text',
          what: 'The tag never changes.',
          why: 'Each minipg insert adds exactly one row, and the middle `0` is always 0 in modern Postgres. A count would only be needed for multi-row inserts.' },
        { name: 'Select writes `({}, {}, {})`',
          what: 'Select writes one line per row, with the values in brackets.',
          why: 'It is a placeholder that is easy to test, and the next lesson replaces it with psql\'s aligned table. Writing text here also mixes running with formatting, which the next lesson splits too.' },
        { name: 'A `match` with no `_` arm',
          what: 'The `match` lists both variants by name.',
          why: 'When `Statement` gets a new variant, the compiler stops at this `match` until you handle it. A `_` arm would hide that.' },
        { name: '`let mut table = Table::new();` before the loop',
          what: 'The REPL makes one table when it starts.',
          why: 'Inside the loop, every line would get a fresh empty table, and select would never see a row. One table for the whole run is the database for that session.' },
        { name: '`run_statement` ends with `executor::execute(...)`',
          what: 'The last line has no `;` and no `?`.',
          why: '`execute(...)?; Ok(())` would do the same in two steps. `execute` already returns `Result<(), DbError>`, the same type as `run_statement`, so its result becomes the function\'s result.' },
      ],
      hints: [
        'Add `pub mod executor;` to `lib.rs`. In `executor.rs` you need `std::io::Write`, `DbError`, `Statement`, `Row` and `Table` in scope, through `use crate::...`.',
        '`match statement { Statement::Insert { id, name, email } => ..., Statement::Select => ... }`. The insert pattern moves the three values out, and `Row { id, name, email }` builds the row with them.',
        '`table.insert(...)?` passes an insert error up, so it never prints `INSERT 0 1` for a row it refused. For select, loop with `for row in table.rows()` and `writeln!` each one.',
        { code: rs`
// src/repl.rs
pub fn run(mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    let mut table = Table::new();
    loop {
        // ...
        if let Err(err) = run_statement(line, &mut table, &mut output) {
            writeln!(output, "ERROR:  {err}")?;
        }
    }
}

fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    // hand it to the executor
}` },
      ],
      after: [
        'minipg stores data now. If you insert the same id twice in the Run tab, minipg keeps both rows. The next step fixes that.',
      ],
    },
    {
      type: 'read', id: 'constraints', title: 'The table\'s rules',
      blocks: [
        'A schema also sets rules for the data. In Postgres, our table would be:',
        { code: rs`
CREATE TABLE users (
    id    integer PRIMARY KEY,
    name  varchar(32),
    email varchar(255)
);`, file: 'SQL' },
        'Two rules follow, and Postgres refuses any row that breaks them, with these exact messages:',
        { terminal: 'postgres=# insert into users values (1, \'alice\', \'alice@example.com\');\nINSERT 0 1\npostgres=# insert into users values (1, \'bob\', \'bob@example.com\');\nERROR:  duplicate key value violates unique constraint "users_pkey"\nDETAIL:  Key (id)=(1) already exists.\npostgres=# insert into users values (2, \'a-name-that-is-much-longer-than-32\', \'x@y.z\');\nERROR:  value too long for type character varying(32)' },
        { list: [
          '**Primary key:** no two rows share an id. Postgres enforces it with a unique index named `users_pkey` (table name plus `_pkey`).',
          '**Length limits:** `varchar(32)` holds at most 32 characters. minipg counts **bytes** instead, because in part 6 each row gets a fixed number of bytes on disk. For plain ASCII text the two counts are the same.',
        ] },
        'The checks go in `Table::insert`, because every row comes in through it. If any check fails, insert adds nothing, so the table never holds a row that breaks the rules.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="To check for a duplicate id, insert compares the new id with every existing row, one by one. With n rows that is n comparisons. An index finds it in a few steps">
  <rect x="10" y="20" width="110" height="40" rx="3" class="hot"/><text x="65" y="45" text-anchor="middle" class="mono">new id: 7</text>
  <rect x="160" y="20" width="60" height="40" class="box"/><text x="190" y="45" text-anchor="middle" class="mono">1</text>
  <rect x="220" y="20" width="60" height="40" class="box"/><text x="250" y="45" text-anchor="middle" class="mono">4</text>
  <rect x="280" y="20" width="60" height="40" class="box"/><text x="310" y="45" text-anchor="middle" class="mono">2</text>
  <rect x="340" y="20" width="60" height="40" class="box"/><text x="370" y="45" text-anchor="middle" class="mono">9</text>
  <rect x="400" y="20" width="60" height="40" class="box"/><text x="430" y="45" text-anchor="middle" class="mono">...</text>
  <rect x="460" y="20" width="60" height="40" class="box"/><text x="490" y="45" text-anchor="middle" class="mono">3</text>
  <path class="arrow-b" d="M190 64 V80 H490 V64"/>
  <text x="160" y="100" class="lbl blue">compare with every row: n steps</text>
  <text x="10" y="140" class="lbl">minipg today: rows.iter().any(|r| r.id == id). Fine for a few thousand rows.</text>
  <text x="10" y="160" class="lbl">Postgres: look the key up in the users_pkey B-tree, a few page reads. We build one in part 10.</text>
</svg>`, caption: 'Checking a unique key without an index means scanning the whole heap.' },
        { code: rs`
struct Row { id: i32 }

fn main() {
    let rows = vec![Row { id: 1 }, Row { id: 4 }, Row { id: 2 }];
    let new_id = 4;
    let taken = rows.iter().any(|existing| existing.id == new_id);
    println!("id {new_id} taken? {taken}");
    println!("bytes in \"caf\u{e9}\": {}, characters: {}", "caf\u{e9}".len(), "caf\u{e9}".chars().count());
}`, run: true },
        { terms: [
          ['`rows.iter().any(|existing| existing.id == new_id)`', '`iter()` walks the rows by reference. `any` runs the closure on each one and stops at the first `true` (lesson 1.12).'],
          ['`"caf\\u{e9}"`', '`\\u{e9}` is a Unicode escape for é, which takes 2 bytes in UTF-8.'],
          ['`.len()` and `.chars().count()`', '`len` counts bytes, and `chars().count()` counts characters.'],
        ] },
        { pg: 'Each error has its SQLSTATE: `23505` unique_violation for the duplicate, `22001` string_data_right_truncation for the long value. The `DETAIL:` line is a second, optional part of a Postgres error (`errdetail` in `ereport`). psql prints it on its own line, and minipg will too.' },
      ],
    },
    {
      type: 'task', id: 't-constraints', kind: 'build', title: 'Reject duplicate ids and long strings',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\ninsert 1 bob bob@example.com\ninsert 2 a-name-that-is-much-longer-than-32 x@y.z\nselect\n\\q\n',
      blocks: [
        'Make `Table::insert` enforce the rules, and add two `DbError` variants for them:',
        { code: rs`
DuplicateKey(i32),           // the id that already exists
ValueTooLong { max: usize }, // the column's limit, 32 or 255`, file: 'src/error.rs' },
        { table: { head: ['Variant', 'Display'], rows: [
          ['`DuplicateKey(1)`', '`duplicate key value violates unique constraint "users_pkey"` then a new line and `DETAIL:  Key (id)=(1) already exists.`'],
          ['`ValueTooLong { max: 32 }`', '`value too long for type character varying(32)`'],
        ] } },
        'Put the limits in `table.rs` as `pub const NAME_MAX: usize = 32;` and `pub const EMAIL_MAX: usize = 255;`. Check the lengths first, then the id, like Postgres does. Read `tests/constraints.rs`.',
      ],
      newHere: [
        { name: '`use minipg::table::{EMAIL_MAX, NAME_MAX, Row, Table};`', what: 'This imports two constants and two types from the `table` module. You create the constants in this step.' },
        { name: '`matches!(err, DbError::DuplicateKey(1))`', what: 'This matches only a `DuplicateKey` that carries exactly `1`. A pattern can hold a literal value.' },
        { name: '`ValueTooLong { max: 32 }` and `{{ }}`', what: '`ValueTooLong` is a variant with a named field, like `Insert` in lesson 4.1. In the test message, `{{` and `}}` print one `{` and one `}`, because single braces mark placeholders.' },
        { name: '`"a".repeat(32)` and `&"a".repeat(32)`', what: '`"a".repeat(32)` builds a new `String` of 32 `a`s. `&` borrows it, and Rust accepts a `&String` where a `&str` is expected.' },
        { name: '`"\\u{e9}"`', what: '`"\\u{e9}"` is é, the character with code point E9 in hex. In UTF-8 it takes 2 bytes (lesson 1.16).' },
        { name: '`.is_err()`', what: '`.is_err()` returns `true` when a `Result` is an `Err`.' },
        { name: '`usize`', what: '`usize` is an unsigned whole number as wide as a memory address, 64 bits on most machines. Lengths and indexes in Rust have this type.' },
        { name: '`.iter().any(|existing| ...)`', what: '`any` returns `true` as soon as the closure returns `true` for one item, as in the reading above (lesson 1.12).' },
      ],
      tests: { 'tests/constraints.rs': CONSTRAINT_TESTS },
      solution: { 'src/error.rs': ERROR_3, 'src/table.rs': TABLE_3 },
      why: [
        { name: '`NAME_MAX` and `EMAIL_MAX`',
          what: 'The column limits are named constants in `table.rs`, next to the table.',
          why: 'The limit appears in the check and in the error, so a name keeps the two in step. `pub` lets the tests read it. `usize` matches what `.len()` returns, so the comparison needs no conversion.' },
        { name: 'The checks live in `Table::insert`',
          what: 'The table refuses bad rows itself.',
          why: 'Every row enters through `insert`, and `rows` is private, so no code path can skip the rules. Checks in the executor would only cover the rows that the executor inserts.' },
        { name: '`return Err(...)` before the `push`',
          what: 'Each failed check leaves the function at once.',
          why: 'Nothing is added when a check fails. The tests check that the table is unchanged after a refused insert.' },
        { name: 'Lengths first, then the id',
          what: 'The order of the checks decides which error you see when a row breaks both rules.',
          why: 'Postgres checks the length when it converts each value to its column type, while it builds the row. It finds the duplicate later, when the row goes into the unique index. We copy that order.' },
        { name: '`.len()` counts bytes',
          what: '`String::len()` returns the number of bytes, and `.chars().count()` the number of characters.',
          why: 'Part 6 gives each row a fixed number of bytes, so the limit must be in bytes. Postgres counts characters, so minipg differs for text with accents, and plain ASCII agrees. This is a simplification for learning.' },
        { name: '`ValueTooLong { max: usize }`',
          what: 'The variant carries the limit that was broken.',
          why: 'The message needs only the limit, as in `character varying(32)`. A named field says what the number is, where `ValueTooLong(usize)` would leave the reader guessing.' },
        { name: '`DuplicateKey(i32)` carries the id',
          what: 'The DETAIL line quotes the id.',
          why: 'Postgres prints `Key (id)=(1) already exists.`, so the error must know which id clashed.' },
        { name: 'The DETAIL line inside `Display`',
          what: 'One message holds both lines, split by a `\\n`.',
          why: 'Postgres keeps the detail as a separate field. One string is simpler while every error has at most one detail, which is a simplification. The REPL prints `ERROR:  ` then the message, so the DETAIL line lands on its own line as in psql.' },
        { name: '`"users_pkey"` as fixed text',
          what: 'The constraint name is part of the message.',
          why: 'Postgres names a primary key `<table>_pkey`. minipg has one table, `users`, until part 11, so the name never changes.' },
        { name: '`iter().any(...)` scans every row',
          what: 'The duplicate check compares the new id with each existing row, so its time grows with the number of rows.',
          why: 'A `HashSet` of ids would be faster, but it would be a second copy of the data to keep in sync. Postgres uses a unique B-tree index, and part 10 builds one. Until then the scan is the simple, correct choice.' },
      ],
      hints: [
        'Add the two variants and their Display arms first. The compiler will point at the `match` in `fmt` until both are handled.',
        'The DETAIL line is part of the same message. Put `\\n` in the format string, then `DETAIL:  Key (id)=({id}) already exists.` The REPL already prints `ERROR:  ` in front.',
        '`String::len()` counts bytes, which is what minipg needs. `if row.name.len() > NAME_MAX { return Err(DbError::ValueTooLong { max: NAME_MAX }); }`.',
        { code: rs`
if self.rows.iter().any(|existing| existing.id == row.id) {
    return Err(/* ... */);
}
self.rows.push(row);
Ok(())` },
        'Return before the `push` in every failing case. The tests check that a refused row was not added.',
      ],
      after: [
        'minipg is now a tiny database. It stores rows, reads them back, and refuses bad data with Postgres\'s own messages. The select output does not look like psql yet, and the executor still formats text itself. The next lesson fixes both.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-vocab', q: 'Define tuple, attribute, schema and heap, as a database uses them.', a: 'Tuple: one row. Attribute: one column, with a name and a type. Schema: the list of attributes every tuple has. Heap: a table\'s rows stored in no particular order.' },
        { id: 'r-row-mem', q: 'Draw a `Vec<Row>` with two rows in memory. Where are the ids, and where is the text?', draw: true,
          a: 'The Vec (pointer, length, capacity) is on the stack and points to a heap buffer of 56-byte Rows. Each Row holds its `i32` id inline and two String headers, which point to separate heap buffers holding the name and email bytes.' },
        { id: 'r-pkey', q: 'How does Postgres enforce `PRIMARY KEY`, and how does minipg do it today?', a: 'Postgres keeps a unique B-tree index (`users_pkey`) and looks the key up in it. minipg scans every row with `iter().any(...)`, which takes time proportional to the number of rows.' },
        { id: 'r-tag', q: 'What does `INSERT 0 1` mean?', a: 'It is the command tag. `1` is the number of rows inserted. `0` is a leftover field for the new row\'s object id, always 0 today.' },
        { id: 'r-bytes', q: 'minipg limits `name` to 32 bytes; Postgres\'s `varchar(32)` limits it to 32 characters. When do they differ, and why does minipg count bytes?', a: 'They differ for non-ASCII text, where one character takes 2 to 4 bytes in UTF-8. minipg counts bytes because each row will get a fixed number of bytes on disk.' },
      ],
    },
  ],
};
