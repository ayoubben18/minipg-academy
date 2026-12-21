const rs = String.raw;

// ---------- the code at each step ----------

const MAIN_1 = rs`
use std::env;
use std::io;
use std::process;

use minipg::error::DbError;
use minipg::repl;
use minipg::table::Table;

fn main() {
    if let Err(err) = start() {
        eprintln!("minipg: {err}");
        process::exit(1);
    }
}

/// Opens the database file named on the command line (or an empty table in memory), then runs the REPL.
fn start() -> Result<(), DbError> {
    let table = match env::args().nth(1) {
        Some(path) => Table::open(&path)?,
        None => Table::new(),
    };
    let stdin = io::stdin();
    repl::run_with(table, stdin.lock(), io::stdout())
}
`;

const REPL_1 = rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::parser;
use crate::table::Table;

/// Runs the REPL on an empty table in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Table::new(), input, output)
}

/// Runs the REPL on the given table, until \q or the end of the input.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run_with(mut table: Table, mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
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

/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, table)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`;

const TABLE_1 = rs`
//! The users table, kept in memory as one buffer of fixed-size rows.

use std::fs::OpenOptions;

use crate::error::DbError;
use crate::row::{self, ROW_SIZE};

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

/// The users table: rows packed back to back, ROW_SIZE bytes each, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    data: Vec<u8>,
}

impl Table {
    /// An empty table.
    pub fn new() -> Table {
        Table { data: Vec::new() }
    }

    /// The table stored in the file at path. The file is created if it does not exist.
    pub fn open(path: &str) -> Result<Table, DbError> {
        OpenOptions::new().read(true).append(true).create(true).open(path)?;
        Ok(Table::new())
    }

    /// Adds a row at the end, if it obeys the table's rules:
    /// strings fit their columns, and no other row has the same id.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }
        self.data.extend_from_slice(&bytes);
        Ok(())
    }

    /// Every row, decoded from the buffer, in the order they were inserted.
    pub fn rows(&self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        for bytes in self.data.chunks_exact(ROW_SIZE) {
            rows.push(row::deserialize(bytes)?);
        }
        Ok(rows)
    }

    /// The table's bytes, exactly as they are stored.
    pub fn as_bytes(&self) -> &[u8] {
        &self.data
    }
}
`;

const TABLE_2 = rs`
//! The users table, kept in memory as one buffer of fixed-size rows.

use std::fs::OpenOptions;
use std::io::Read;

use crate::error::DbError;
use crate::row::{self, ROW_SIZE};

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

/// The users table: rows packed back to back, ROW_SIZE bytes each, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    data: Vec<u8>,
}

impl Table {
    /// An empty table.
    pub fn new() -> Table {
        Table { data: Vec::new() }
    }

    /// The table stored in the file at path. The file is created if it does not exist,
    /// and every byte in it is read into memory.
    pub fn open(path: &str) -> Result<Table, DbError> {
        let mut file = OpenOptions::new().read(true).append(true).create(true).open(path)?;
        let mut data = Vec::new();
        file.read_to_end(&mut data)?;
        if data.len() % ROW_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {} bytes, not a whole number of {ROW_SIZE}-byte rows",
                data.len()
            )));
        }
        Ok(Table { data })
    }

    /// Adds a row at the end, if it obeys the table's rules:
    /// strings fit their columns, and no other row has the same id.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }
        self.data.extend_from_slice(&bytes);
        Ok(())
    }

    /// Every row, decoded from the buffer, in the order they were inserted.
    pub fn rows(&self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        for bytes in self.data.chunks_exact(ROW_SIZE) {
            rows.push(row::deserialize(bytes)?);
        }
        Ok(rows)
    }

    /// The table's bytes, exactly as they are stored.
    pub fn as_bytes(&self) -> &[u8] {
        &self.data
    }
}
`;

const TABLE_3 = rs`
//! The users table: one buffer of fixed-size rows in memory, and a copy in a file if it has one.

use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Read, Write};

use crate::error::DbError;
use crate::row::{self, ROW_SIZE};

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

/// The users table: rows packed back to back, ROW_SIZE bytes each, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    data: Vec<u8>,
    /// Where new rows are written, if the table lives in a file.
    file: Option<BufWriter<File>>,
}

impl Table {
    /// An empty table.
    pub fn new() -> Table {
        Table { data: Vec::new(), file: None }
    }

    /// The table stored in the file at path. The file is created if it does not exist,
    /// and every byte in it is read into memory.
    pub fn open(path: &str) -> Result<Table, DbError> {
        let mut file = OpenOptions::new().read(true).append(true).create(true).open(path)?;
        let mut data = Vec::new();
        file.read_to_end(&mut data)?;
        if data.len() % ROW_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {} bytes, not a whole number of {ROW_SIZE}-byte rows",
                data.len()
            )));
        }
        Ok(Table { data, file: Some(BufWriter::new(file)) })
    }

    /// Adds a row at the end, if it obeys the table's rules:
    /// strings fit their columns, and no other row has the same id.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }
        if let Some(file) = &mut self.file {
            file.write_all(&bytes)?; // append mode: it lands at the end of the file
        }
        self.data.extend_from_slice(&bytes);
        Ok(())
    }

    /// Every row, decoded from the buffer, in the order they were inserted.
    pub fn rows(&self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        for bytes in self.data.chunks_exact(ROW_SIZE) {
            rows.push(row::deserialize(bytes)?);
        }
        Ok(rows)
    }

    /// The table's bytes, exactly as they are stored.
    pub fn as_bytes(&self) -> &[u8] {
        &self.data
    }
}
`;

const TABLE_4 = rs`
//! The users table: one buffer of fixed-size rows in memory, and a copy in a file if it has one.

use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Read, Write};

use crate::error::DbError;
use crate::row::{self, ROW_SIZE};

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

/// The users table: rows packed back to back, ROW_SIZE bytes each, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    data: Vec<u8>,
    /// Where new rows are written, if the table lives in a file.
    file: Option<BufWriter<File>>,
}

impl Table {
    /// An empty table.
    pub fn new() -> Table {
        Table { data: Vec::new(), file: None }
    }

    /// The table stored in the file at path. The file is created if it does not exist,
    /// and every byte in it is read into memory.
    pub fn open(path: &str) -> Result<Table, DbError> {
        let mut file = OpenOptions::new().read(true).append(true).create(true).open(path)?;
        let mut data = Vec::new();
        file.read_to_end(&mut data)?;
        if data.len() % ROW_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {} bytes, not a whole number of {ROW_SIZE}-byte rows",
                data.len()
            )));
        }
        Ok(Table { data, file: Some(BufWriter::new(file)) })
    }

    /// Adds a row at the end, if it obeys the table's rules:
    /// strings fit their columns, and no other row has the same id.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }
        if let Some(file) = &mut self.file {
            file.write_all(&bytes)?; // append mode: it lands at the end of the file
            file.flush()?; // from our buffer to the OS page cache
            file.get_ref().sync_all()?; // from the page cache to the disk: now it survives a power cut
        }
        self.data.extend_from_slice(&bytes);
        Ok(())
    }

    /// Every row, decoded from the buffer, in the order they were inserted.
    pub fn rows(&self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        for bytes in self.data.chunks_exact(ROW_SIZE) {
            rows.push(row::deserialize(bytes)?);
        }
        Ok(rows)
    }

    /// The table's bytes, exactly as they are stored.
    pub fn as_bytes(&self) -> &[u8] {
        &self.data
    }
}
`;

// ---------- tests ----------

const PERSIST_OPEN_TESTS = rs`
// p7 step 1: minipg <file> opens a database file, creating it if it is missing.
mod common;

use std::path::Path;

#[test]
fn the_database_file_is_created() {
    let db = common::temp_db("open-create");
    common::run_with_args(&[&db], "\\q\n");
    assert!(Path::new(&db).exists(), "minipg {db} should create the file {db}");
}

#[test]
fn minipg_works_as_before_with_a_file() {
    let db = common::temp_db("open-works");
    let out = common::run_with_args(&[&db], "insert 1 alice alice@example.com\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "with a file, the REPL should behave exactly as before");
}

#[test]
fn a_file_that_cannot_be_opened_stops_minipg_with_a_message() {
    let db = common::temp_db("open-missing-dir");
    let path = format!("{db}/no/such/folder/users.db"); // a folder that does not exist
    let out = common::run_with_args(&[&path], "select\n");
    assert_eq!(out.stdout, "", "minipg should not start the REPL when the file cannot be opened");
    assert!(out.stderr.starts_with("minipg: "), "the error should go to stderr, starting with \"minipg: \". Got {:?}", out.stderr);
}

#[test]
fn without_a_file_minipg_still_runs_in_memory() {
    let out = common::run("insert 1 alice alice@example.com\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "with no argument, minipg works in memory as before");
}
`;

const PERSIST_LOAD_TESTS = rs`
// p7 step 2: on start, minipg loads the rows already in the file.
// The tests write the file themselves, in the format of p6: rows of 291 bytes, back to back.
mod common;

use minipg::row;
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

/// Writes a database file holding these rows, the way minipg stores them.
fn write_db(path: &str, rows: &[Row]) {
    let mut bytes = Vec::new();
    for r in rows {
        bytes.extend_from_slice(&row::serialize(r).expect("the test row should fit"));
    }
    std::fs::write(path, bytes).expect("could not write the test database");
}

#[test]
fn rows_in_the_file_are_there_at_start() {
    let db = common::temp_db("load-rows");
    write_db(&db, &[row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]);
    let out = common::run_with_args(&[&db], "select\n");
    assert!(
        out.stdout.contains("  1 | alice | alice@example.com\n  2 | bob   | bob@example.com\n(2 rows)\n"),
        "select should show the two rows that were in the file. Got {:?}",
        out.stdout
    );
}

#[test]
fn loaded_ids_still_count_as_taken() {
    let db = common::temp_db("load-duplicate");
    write_db(&db, &[row(1, "alice", "alice@example.com")]);
    let out = common::run_with_args(&[&db], "insert 1 bob bob@example.com\n");
    assert!(
        out.stdout.contains("ERROR:  duplicate key value violates unique constraint \"users_pkey\""),
        "id 1 is already in the file, so inserting it again should fail. Got {:?}",
        out.stdout
    );
}

#[test]
fn a_file_of_the_wrong_size_is_refused() {
    let db = common::temp_db("load-bad-size");
    std::fs::write(&db, [1u8; 10]).expect("could not write the test file");
    let out = common::run_with_args(&[&db], "select\n");
    assert_eq!(out.stdout, "", "minipg should refuse to start on a damaged file, not show a prompt");
    assert!(out.stderr.starts_with("minipg: "), "the problem should be reported on stderr. Got {:?}", out.stderr);
}
`;

const PERSIST_INSERT_TESTS = rs`
// p7 step 3: every insert is written to the file, so the rows are still there next time.
mod common;

#[test]
fn inserted_rows_are_there_after_a_restart() {
    let db = common::temp_db("insert-restart");
    common::run_with_args(&[&db], "insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\n");
    let out = common::run_with_args(&[&db], "select\n");
    assert!(
        out.stdout.contains("  1 | alice | alice@example.com\n  2 | bob   | bob@example.com\n(2 rows)\n"),
        "a second minipg on the same file should see both rows. Got {:?}",
        out.stdout
    );
}

#[test]
fn rows_from_several_runs_add_up() {
    let db = common::temp_db("insert-runs");
    common::run_with_args(&[&db], "insert 1 alice alice@example.com\n");
    common::run_with_args(&[&db], "insert 2 bob bob@example.com\n\\q\n");
    let out = common::run_with_args(&[&db], "select\n");
    assert!(out.stdout.contains("(2 rows)"), "one row from each of two runs makes 2 rows. Got {:?}", out.stdout);
}

#[test]
fn a_refused_insert_is_not_saved() {
    let db = common::temp_db("insert-refused");
    common::run_with_args(&[&db], "insert 1 alice alice@example.com\ninsert 1 bob bob@example.com\n");
    let out = common::run_with_args(&[&db], "select\n");
    assert!(
        out.stdout.contains("  1 | alice | alice@example.com\n(1 row)\n"),
        "only alice was inserted; the duplicate must not reach the file. Got {:?}",
        out.stdout
    );
}

#[test]
fn two_files_are_two_databases() {
    let a = common::temp_db("insert-a");
    let b = common::temp_db("insert-b");
    common::run_with_args(&[&a], "insert 1 alice alice@example.com\n");
    let out = common::run_with_args(&[&b], "select\n");
    assert!(out.stdout.contains("(0 rows)"), "a different file is a different, empty database. Got {:?}", out.stdout);
}
`;

const PERSIST_FORMAT_TESTS = rs`
// The database file's format. In p7: the rows of p6, 291 bytes each, back to back, nothing else.
mod common;

use minipg::row::{self, ROW_SIZE};
use minipg::table::Row;

#[test]
fn the_file_is_the_rows_back_to_back() {
    let db = common::temp_db("format-rows");
    common::run_with_args(&[&db], "insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\n");
    let bytes = std::fs::read(&db).expect("the database file should exist");
    assert_eq!(bytes.len(), 2 * ROW_SIZE, "two rows should make a file of 2 x 291 = 582 bytes");
    let alice = Row { id: 1, name: "alice".to_string(), email: "alice@example.com".to_string() };
    assert_eq!(bytes[..ROW_SIZE], row::serialize(&alice).expect("fits"), "the first 291 bytes should be alice's row");
}
`;

const PERSIST_SYNC_TESTS = rs`
// p7 step 4: when insert returns, the row is already in the file, not waiting in a buffer.
// So INSERT 0 1 is only printed for a row that is saved.
mod common;

use minipg::table::{Row, Table};

#[test]
fn a_row_is_in_the_file_as_soon_as_insert_returns() {
    let db = common::temp_db("sync-now");
    let mut table = Table::open(&db).expect("the database should open");
    table
        .insert(Row { id: 1, name: "alice".to_string(), email: "alice@example.com".to_string() })
        .expect("the insert should work");

    // The first table is still alive: nothing has been dropped or closed yet.
    // A second table opened on the same file reads only what is really in the file.
    let rows = Table::open(&db).expect("the database should open a second time").rows().expect("the rows should decode");
    assert_eq!(rows.len(), 1, "the row should be in the file before insert returns, not sitting in a BufWriter");
    drop(table);
}
`;

export default {
  goal: 'Understand where data sits between your program and the disk, and what survives a crash at each layer, then make minipg open a database file, load it on start, and save every insert durably with fsync.',
  sections: [
    {
      type: 'read', id: 'layers', title: 'What survives when minipg stops',
      blocks: [
        'Today minipg\'s table is a `Vec<u8>` in the process\'s memory. When the process ends, for any reason, the operating system takes that memory back and the rows are gone. **Durability**, the D in ACID, means a saved row survives that.',
        'From part 1 you know that a write does not go straight to the disk. Here are the layers a row passes through, and what each kind of failure destroys:',
        { svg: `<svg viewBox="0 0 640 320" role="img" aria-label="Four layers from top to bottom: the table buffer and a BufWriter in minipg's memory; the OS page cache in kernel memory; the drive's cache; the platter or flash. write and flush move bytes from the process to the page cache. sync_all moves them to the platter. A process crash loses only the top layer. A power cut loses the top three">
  <rect x="20" y="20" width="330" height="56" rx="3" class="hot"/><text x="35" y="42" class="t">minipg's memory</text><text x="35" y="62" class="lbl">table.data, and a BufWriter's buffer</text>
  <rect x="20" y="100" width="330" height="56" rx="3" class="box"/><text x="35" y="122" class="t">OS page cache</text><text x="35" y="142" class="lbl">kernel memory, shared by every process</text>
  <rect x="20" y="180" width="330" height="56" rx="3" class="box"/><text x="35" y="202" class="t">drive cache</text><text x="35" y="222" class="lbl">a little RAM inside the SSD or disk</text>
  <rect x="20" y="260" width="330" height="50" rx="3" class="ok"/><text x="35" y="282" class="t">flash cells or platter</text><text x="35" y="300" class="lbl">survives power loss</text>
  <path class="arrow" d="M185 76 V98"/><text x="195" y="92" class="lbl">write / flush (a syscall)</text>
  <path class="arrow-b" d="M360 128 C410 128 410 285 360 285"/><text x="420" y="196" class="lbl blue">sync_all = fsync</text><text x="420" y="212" class="lbl blue">pushes it down, waits</text>
  <rect x="470" y="20" width="160" height="56" rx="3" class="err"/><text x="480" y="42" class="t">process crash</text><text x="480" y="62" class="lbl">loses this layer only</text>
  <path class="arrow-o" d="M470 48 H352"/>
  <rect x="470" y="100" width="160" height="56" rx="3" class="err"/><text x="480" y="122" class="t">power cut</text><text x="480" y="142" class="lbl">loses every RAM layer</text>
  <path class="arrow-o" d="M470 128 H440 V208 H352"/>
</svg>`, caption: 'Every layer above the bottom one is RAM. fsync is the call that moves bytes below all of them.' },
        { table: { head: ['Where the row is', 'minipg crashes (kill -9, a panic)', 'The machine loses power'], rows: [
          ['only in `table.data` or a BufWriter', 'lost', 'lost'],
          ['written (`write`/`flush`), in the page cache', 'safe: the kernel still has it', 'lost'],
          ['after `sync_all`', 'safe', 'safe'],
        ] } },
        { terms: [
          ['durable', 'A durable change survives the program and the machine stopping. Once a database says a change is done, the change is never lost.'],
          ['crash', 'The program stops without cleaning up: a panic, `kill -9`, a bug. The OS keeps running.'],
          ['power loss', 'Everything in RAM disappears, including the kernel\'s page cache.'],
        ] },
        { mem: 'The page cache is why `write` is fast: it only copies your bytes into kernel memory and returns. The kernel writes them to the drive later, in the background, usually within about 30 seconds on Linux. If you never call fsync, your data is on disk "probably, eventually". A database promises more than that.', title: 'Write returns before the disk is touched' },
      ],
    },
    {
      type: 'read', id: 'args', title: 'Naming the database on the command line',
      blocks: [
        'Real Postgres keeps its data in a directory you choose. minipg keeps its one table in one file, named when you start it:',
        { terminal: '$ minipg users.db\nminipg=> insert 1 alice alice@example.com\nINSERT 0 1\nminipg=> \\q\n$ minipg users.db\nminipg=> select\n id | name  |       email\n----+-------+-------------------\n  1 | alice | alice@example.com\n(1 row)\n\nminipg=> ' },
        'With no file name, minipg works in memory exactly as before. That keeps every earlier test working, and it is handy for experiments.',
        'A program gets its command-line words from the OS as a list of strings, the **arguments**. In Rust, `std::env::args()` is an iterator over them. The first one is the program\'s own path.',
        { code: rs`
fn main() {
    let args: Vec<String> = std::env::args().collect();
    println!("{} argument(s)", args.len());
    println!("the program: {}", args[0]);
    match std::env::args().nth(1) {
        Some(path) => println!("database file: {path}"),
        None => println!("no file: work in memory"),
    }
}`, run: true },
        { terms: [
          ['`std::env::args()`', 'It returns the command-line words as an iterator of `String`s. `std::env` is the standard library module for the program\'s environment.'],
          ['`.collect()`', 'It pulls every item out of an iterator into a collection. The type on the left, `Vec<String>`, says which collection to build.'],
          ['`args[0]`', '`args[0]` is the first item, since counting starts at 0. Indexing past the end panics, so the demo only uses item 0, which always exists.'],
          ['`.nth(1)`', 'It moves the iterator forward and returns item 1 as an `Option<String>`. That is `Some(word)` if it exists, `None` if the list is shorter.'],
        ] },
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="main reads the arguments. With a path it calls Table::open, which opens or creates the file. Without one it calls Table::new for a table in memory. Either way the table is handed to repl::run_with">
  <rect x="10" y="60" width="120" height="44" rx="3" class="box"/><text x="70" y="87" text-anchor="middle" class="mono">env::args()</text>
  <path class="arrow" d="M130 82 H170 V40 H208"/><text x="140" y="32" class="lbl">Some(path)</text>
  <path class="arrow" d="M170 82 V124 H208"/><text x="140" y="140" class="lbl">None</text>
  <rect x="210" y="18" width="170" height="44" rx="3" class="hot"/><text x="295" y="45" text-anchor="middle" class="mono">Table::open(&amp;path)?</text>
  <rect x="210" y="102" width="170" height="44" rx="3" class="box"/><text x="295" y="129" text-anchor="middle" class="mono">Table::new()</text>
  <path class="arrow" d="M380 40 H420 V82 H458"/><path class="arrow" d="M380 124 H420 V82"/>
  <rect x="460" y="60" width="170" height="44" rx="3" class="ok"/><text x="545" y="87" text-anchor="middle" class="mono">repl::run_with(table, ..)</text>
  <text x="210" y="166" class="lbl">an error opening the file: "minipg: ..." on stderr, exit code 1, no prompt</text>
</svg>`, caption: 'main picks the table and hands it to the REPL.' },
        { philosophy: 'The REPL works the same whatever table it gets. `repl::run_with(table, input, output)` takes a ready-made `Table`, and the old `repl::run(input, output)` becomes one line that passes `Table::new()`. Tests that run the REPL in memory keep working unchanged.', title: 'main picks the table' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-crash', q: 'minipg writes a row with `write_all` on a `File` (no BufWriter, no sync_all) and is then killed with `kill -9`. Is the row in the file?', choices: ['Yes: it is in the kernel\'s page cache, and the kernel will write it', 'No: it was only in minipg\'s memory', 'Only if the file was closed properly'], answer: 0,
          explain: '`write_all` on a `File` is a `write` syscall: the bytes are already in kernel memory when it returns. Killing the process does not touch the page cache. A power cut would.' },
        { id: 'q-power', q: 'Which call is needed for a row to survive a power cut?', choices: ['`flush()`', '`sync_all()`', '`drop(file)`'], answer: 1,
          explain: '`sync_all` is fsync: it waits until the kernel and the drive have put the bytes on stable storage. `flush` only empties your own buffer into the page cache, and dropping a file does not sync it.' },
        { id: 'q-args', q: 'You run `minipg users.db`. What is `std::env::args().nth(1)`?', choices: ['`Some("users.db")`', '`Some("minipg")`', '`None`'], answer: 0,
          explain: 'Argument 0 is the program itself. Argument 1 is the first word after it.' },
        { id: 'q-nth', q: 'What does this print?', wrap: true, code: rs`
let words = vec!["minipg", "users.db"];
println!("{:?} {:?}", words.iter().nth(1), words.iter().nth(2));`,
          choices: ['`Some("users.db") None`', '`"users.db" ""`', 'It panics: there is no third word'], answer: 0,
          explain: '`nth(n)` returns `Option`: `Some` of the n-th item counting from 0, or `None` past the end. No panic.' },
      ],
    },
    {
      type: 'task', id: 't-open', kind: 'build', title: 'Open a database file from the command line',
      focus: 'src/main.rs',
      blocks: [
        'Three small changes. Nothing is read or written yet. This step only gets the file name from the command line to a `Table`.',
        { steps: [
          '`table.rs`: add `pub fn open(path: &str) -> Result<Table, DbError>`. It opens the file with `OpenOptions` (read, append, create), so a missing file is created, and returns an empty table for now.',
          '`repl.rs`: add `pub fn run_with(table: Table, input, output)` holding the loop, and make `run(input, output)` call it with `Table::new()`.',
          '`main.rs`: if there is an argument, `Table::open` it, else `Table::new()`, then `repl::run_with`. An error prints `minipg: <error>` on stderr and exits with code 1, before any prompt.',
        ] },
        'Read `tests/persist_open.rs`. They run minipg with a file argument through `common::run_with_args`, each test with its own fresh `common::temp_db(...)` path.',
      ],
      newHere: [
        { name: '`common::run_with_args(&[&db], input)`', what: '`run_with_args` is a test helper in `tests/common/mod.rs`. It starts the minipg binary with these words, types `input` into it, and returns its output as `out.stdout` and `out.stderr`. `common::run(input)` does the same with no words.' },
        { name: '`&[&db]`', what: '`&[&db]` is a slice holding one item, a reference to the `String` `db`. The helper takes a list of words, `&[&str]`, and Rust turns `&String` into `&str` for you.' },
        { name: '`common::temp_db("open-create")`', what: '`temp_db` is another course helper. It returns a fresh file path in the system temp folder, as a `String`. The name you pass, the process id and the current time make the path unique, so no two tests share a file.' },
        { name: '`Path::new(&db).exists()`', what: '`Path` is the standard library\'s type for a file path. `Path::new` views a string as a path, and `.exists()` asks the OS whether a file is there. It returns `true` or `false`.' },
        { name: '`format!("{db}/no/such/folder/users.db")`', what: '`format!` builds a new `String`, with `{db}` replaced by the value of the variable `db`. The test uses it to make a path inside a folder that does not exist, so opening it must fail.' },
        { name: '`out.stderr.starts_with("minipg: ")`', what: '`starts_with` returns `true` if the text begins with the given text.' },
        { name: '`OpenOptions::new().read(true).append(true).create(true).open(path)`', what: '`OpenOptions` opens a file with the options you turn on, as in lesson 1.15. `read` allows reading, `append` sends every write to the end, and `create` makes the file if it is missing. It returns `io::Result<File>`.' },
        { name: '`env::args().nth(1)`', what: 'It returns the first word after the program name as an `Option<String>`, as the section above shows.' },
        { name: '`mut table: Table` as a parameter', what: 'A parameter can be `mut` like a `let` binding. The function then owns a value it may change. The caller does not see the difference: it hands the `Table` over either way.' },
        { name: '`eprintln!` and `process::exit(1)`', what: '`eprintln!` prints a line on stderr, the error stream (lesson 4.2). `process::exit(1)` ends the program at once with exit code 1, which means "failed".' },
      ],
      tests: { 'tests/persist_open.rs': PERSIST_OPEN_TESTS },
      solution: { 'src/main.rs': MAIN_1, 'src/repl.rs': REPL_1, 'src/table.rs': TABLE_1 },
      why: [
        { name: '`fn start() -> Result<(), DbError>`',
          what: '`start` does the real work of `main` and returns a `Result`. `main` calls it and handles an `Err` in one place.',
          why: '`?` only works inside a function that returns a `Result`, and `start` needs it twice. If `main` returned `Result` (lesson 1.11), Rust would print `Error: ` and the `Debug` form of the error. We want exactly `minipg: ` and the `Display` text, so `main` prints it itself.',
          blocks: [{ code: rs`
fn main() -> Result<(), DbError> { ... }
// on an error, Rust prints:   Error: Corrupt("file \"x\" is 10 bytes, ...")
// our main prints instead:    minipg: file "x" is 10 bytes, ...` }] },
        { name: '`match env::args().nth(1) { Some(path) => ..., None => ... }`',
          what: 'The `match` picks the table. A word after the program name opens that file, and no word gives a table in memory.',
          why: '`nth(1)` returns an `Option`, so the missing case is a normal `None`. Collecting into a `Vec` and writing `args[1]` would panic when you start minipg with no file. A `match` makes both cases visible side by side.' },
        { name: '`Table::open(&path)?` inside the match arm',
          what: '`?` works inside a `match` arm. On an error it returns from `start` at once, before the REPL prints a prompt.',
          why: 'A file that cannot be opened should stop minipg before any prompt. The test `a_file_that_cannot_be_opened_stops_minipg_with_a_message` checks that stdout stays empty.' },
        { name: '`pub fn open(path: &str)` takes `&str`',
          what: 'The function borrows the path text. `main` has a `String` and passes `&path`, which Rust turns into a `&str`.',
          why: '`open` only reads the path, so it does not need to own it. A `&str` parameter also accepts a literal like `"users.db"` in a test. Taking `String` would force every caller to build or give up a `String`.' },
        { name: '`open` uses `OpenOptions`',
          what: '`OpenOptions` turns on each mode you ask for. `read(true)` is for the next step, which loads the rows.',
          why: '`File::open` reads only and fails when the file is missing. `File::create` makes the file but erases what was in it. minipg must create a missing file and keep an existing one, which only `create(true)` without truncate does.' },
        { name: '`append(true)`',
          what: 'Append mode makes the OS put every write at the current end of the file.',
          why: 'In this part minipg only adds rows at the end. Append mode does that with no seeking. Part 8 writes pages in the middle of the file and drops append mode.' },
        { name: 'The `File` is thrown away',
          what: '`OpenOptions::new()...open(path)?;` ends with `;`, so the `File` it returns is dropped at once, and the file closes.',
          why: 'This step only checks that the file can be opened and creates it. Keeping the `File` comes in the next steps, when there is something to read and write. It is a step-by-step simplification.' },
        { name: '`run_with(mut table: Table, ...)` takes the table by value',
          what: 'The REPL receives the `Table` and owns it for the whole run. The caller gives it up.',
          why: 'We chose ownership because `main` has no use for the table after the REPL ends. A `&mut Table` parameter would also work, and `main` would then keep a variable it never uses again.' },
        { name: '`run` stays, as a one-line wrapper',
          what: '`run(input, output)` now calls `run_with(Table::new(), input, output)`.',
          why: 'Earlier tests, such as `repl_lib.rs`, call `repl::run` with an in-memory REPL. Keeping the old function means none of them change.' },
        { name: '`use minipg::error::DbError` and the other `use` lines in `main.rs`',
          what: '`main.rs` is compiled apart from the library, so it names library items through the crate name `minipg`, as in lesson 1.13.',
          why: '`start` mentions `DbError`, `repl` and `Table`. Importing them keeps each line short.' },
        { name: 'Each test has its own `temp_db` file',
          what: 'Every test asks for a fresh path with its own name.',
          why: 'Cargo runs tests in parallel. Two tests writing the same file would see each other\'s rows and fail at random.' },
      ],
      hints: [
        '`OpenOptions::new().read(true).append(true).create(true).open(path)?;` creates the file if needed. You can drop the `File` it returns for now: the statement can end with `;` and nothing else.',
        'In `repl.rs`, rename `run` to `run_with`, give it a first parameter `mut table: Table`, and delete the `let mut table = Table::new();` line. Then write a new three-line `run` that calls `run_with(Table::new(), input, output)`.',
        'In `main.rs`, put the work in a helper `fn start() -> Result<(), DbError>` so you can use `?`, and let `main` only print the error and exit.',
        { code: rs`
fn start() -> Result<(), DbError> {
    let table = match env::args().nth(1) {
        Some(path) => Table::open(&path)?,
        None => Table::new(),
    };
    let stdin = io::stdin();
    // run the REPL on this table
}` },
      ],
    },
    {
      type: 'read', id: 'loading', title: 'Loading the file',
      blocks: [
        'Because the table is one buffer of rows, its file can be **exactly that buffer**: the same bytes, in the same order. Loading is then one read of the whole file into `data`.',
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="The file users.db holds 582 bytes: row 0 and row 1. read_to_end copies them into table.data. A file of 590 bytes would have 8 bytes left over, so it is refused as corrupt">
  <text x="10" y="18" class="lbl">users.db on disk, 582 bytes</text>
  <rect x="10" y="26" width="200" height="40" class="box"/><text x="110" y="51" text-anchor="middle" class="mono">row 0: 291 bytes</text>
  <rect x="210" y="26" width="200" height="40" class="box"/><text x="310" y="51" text-anchor="middle" class="mono">row 1: 291 bytes</text>
  <path class="arrow-b" d="M210 66 V100"/><text x="220" y="88" class="lbl blue">read_to_end: one copy into memory</text>
  <rect x="10" y="102" width="400" height="40" class="hot"/><text x="210" y="127" text-anchor="middle" class="mono">table.data: the same 582 bytes</text>
  <text x="440" y="40" class="lbl">582 % 291 == 0: fine</text>
  <text x="440" y="60" class="lbl">590 % 291 == 8: corrupt</text>
  <text x="10" y="172" class="lbl">a file that is not a whole number of rows was cut off or damaged: refuse it instead of guessing</text>
</svg>`, caption: 'The file holds the same bytes as the buffer in memory, so loading needs no conversion.' },
        { code: rs`
use std::fs::{self, OpenOptions};
use std::io::Read;

fn main() -> std::io::Result<()> {
    let path = std::env::temp_dir().join("minipg-loading-demo.db");
    fs::write(&path, [1u8, 2, 3, 4, 5])?;

    let mut file = OpenOptions::new().read(true).append(true).create(true).open(&path)?;
    let mut data = Vec::new();
    let n = file.read_to_end(&mut data)?;
    println!("read {n} bytes: {data:?}");
    println!("whole rows of 2 bytes? {}", data.len() % 2 == 0);
    Ok(())
}`, run: true },
        '`read_to_end` (from the `Read` trait) reads until the end of the file, growing the `Vec` as needed, and returns how many bytes it read.',
        { terms: [
          ['`use std::fs::{self, OpenOptions}`', 'This line brings in two names at once. `self` means the module `fs` itself, so you can write `fs::write`. `OpenOptions` is a type inside it.'],
          ['`std::env::temp_dir().join("...")`', '`temp_dir()` returns the system temp folder as a path. `.join` adds a file name to it, giving a new path.'],
          ['`fs::write(&path, [1u8, 2, 3, 4, 5])`', '`fs::write` creates or replaces the file and writes these bytes into it. `1u8` is the number 1 with its type written on, so the array holds `u8` bytes.'],
          ['`{data:?}`', '`{data:?}` prints `data` with its `Debug` format, which shows a `Vec` as `[1, 2, 3, 4, 5]`.'],
          ['`data.len() % 2`', '`%` gives the remainder of a division. A remainder of 0 means the length divides into whole 2-byte rows.'],
        ] },
        { mem: 'Loading copies the whole file into memory at start. For a few thousand rows that is instant. A 10 GB table would not fit in memory at all. That is the problem pages and the buffer pool solve in the next two parts: read only the parts you need, when you need them.', title: 'The whole table, in RAM' },
        { pg: 'Postgres never loads a table on start. It opens the file when a query first touches it and reads single 8 KB blocks on demand. A database far bigger than RAM works fine, because only the hot pages stay in memory.' },
      ],
    },
    {
      type: 'task', id: 't-load', kind: 'build', title: 'Load rows on start',
      focus: 'src/table.rs', tryInput: 'select\n\\q\n',
      blocks: [
        'Make `Table::open` read the whole file into the table\'s buffer. If the file\'s length is not a multiple of `ROW_SIZE`, return `DbError::Corrupt` with a message like:',
        { terminal: 'minipg: file "users.db" is 10 bytes, not a whole number of 291-byte rows' },
        'Read `tests/persist_load.rs`: the tests write a file of serialized rows themselves (with `row::serialize`), then start minipg on it.',
      ],
      newHere: [
        { name: '`fn write_db(path: &str, rows: &[Row])` in the tests', what: '`write_db` is a helper inside the test file. `rows: &[Row]` borrows any list of rows as a slice, such as `&[row(1, ...), row(2, ...)]`.' },
        { name: '`row::serialize(r).expect("...")`', what: '`row::serialize` turns a `Row` into its 291 bytes, as you wrote it in part 6. `.expect` takes the value out of the `Ok`, or panics with the message on an `Err`. Tests may panic, since a panic fails the test.' },
        { name: '`std::fs::write(path, bytes)`', what: '`fs::write` creates or replaces the file at `path` and writes all the bytes into it, in one call.' },
        { name: '`[1u8; 10]`', what: '`[1u8; 10]` is an array of 10 bytes, each one `1`. The form `[value; count]` repeats one value `count` times. `1u8` is the number 1 typed as a `u8`.' },
        { name: '`use std::io::Read;`', what: '`Read` is the standard trait for things you can read bytes from, such as a `File`. A trait\'s methods only work when the trait is in scope, so `read_to_end` needs this line.' },
        { name: '`file.read_to_end(&mut data)`', what: '`read_to_end` reads every byte from the current position to the end of the file and appends them to the `Vec`. It returns `io::Result<usize>`, the number of bytes read.' },
        { name: '`a % b`', what: '`582 % 291` is 0 and `10 % 291` is 10. `a % b` is the remainder of dividing `a` by `b`.' },
        { name: '`DbError::Corrupt(String)`', what: '`Corrupt` is the error variant from part 6 for data that does not have the shape minipg expects. Its message is the `String` inside.' },
      ],
      tests: { 'tests/persist_load.rs': PERSIST_LOAD_TESTS },
      solution: { 'src/table.rs': TABLE_2 },
      why: [
        { name: '`let mut file = ...`',
          what: 'The `File` is kept in a variable this time, and the variable is `mut`.',
          why: 'Reading moves the file\'s position forward, so `read_to_end` takes `&mut self`. Rust only lends `&mut` from a `mut` variable.' },
        { name: 'The whole file goes into memory',
          what: '`read_to_end` copies every byte of the file into `data`, the table\'s buffer.',
          why: 'The file holds the same bytes as the buffer, so loading needs no conversion. The cost is that the whole table must fit in RAM. Parts 8 and 9 fix that with pages and a buffer pool.' },
        { name: '`open` reads through its own `File`',
          what: '`file.read_to_end` reads the bytes through the `File` that `open` already holds.',
          why: '`fs::read(path)` would also return the bytes as a `Vec<u8>`, but it opens the file a second time. The next step keeps our `File` for writing, so one open file serves both.' },
        { name: '`if data.len() % ROW_SIZE != 0`',
          what: 'The `if` checks that the file is a whole number of 291-byte rows.',
          why: 'A file with bytes left over was cut off or damaged. Loading it anyway would turn the last row into garbage. Refusing it at start tells the user something is wrong while the rest is still intact.' },
        { name: 'A bad size is `DbError::Corrupt`',
          what: 'The file opened and read without any OS error, so the problem is in its contents.',
          why: '`Io` wraps an error from the operating system. Here the OS did its job, and minipg is the one that rejects the bytes. A separate variant keeps the two causes apart.' },
        { name: '`return Err(...)` inside the `if`',
          what: '`return` leaves the function early with the error. The code after the `if` runs only for a good file.',
          why: 'An early return keeps the normal path at the left edge, with no `else`. This is a common Rust habit and a matter of style.' },
        { name: 'The message names the file and the sizes',
          what: '`format!("file \\"{path}\\" is {} bytes, ...", data.len())` builds the text. `\\"` is a double quote inside the string, `{path}` and `{ROW_SIZE}` name variables, and `{}` takes the next argument.',
          why: 'The user needs to know which file is bad and why. Inline names such as `{path}` only work for plain variables and constants. `data.len()` is a method call, so it goes in as an argument after the text.' },
        { name: '`Ok(Table { data })`',
          what: 'When a variable has the same name as the field, `data` means `data: data`. This is called field init shorthand.',
          why: 'It saves repeating the name. Rust code uses it whenever the names match.' },
        { name: 'The tests write the file themselves',
          what: '`write_db` builds the file from `row::serialize`, without running minipg to insert anything.',
          why: 'This step tests loading alone. Writing rows from minipg comes in the next step. If a test used both, a bug in one could hide a bug in the other.' },
      ],
      hints: [
        'Keep the `File` that `open` returns this time: `let mut file = OpenOptions::new()...open(path)?;`. Reading needs `use std::io::Read;`.',
        '`let mut data = Vec::new(); file.read_to_end(&mut data)?;` fills the buffer.',
        { code: rs`
if data.len() % ROW_SIZE != 0 {
    return Err(DbError::Corrupt(format!(
        "file \"{path}\" is {} bytes, not a whole number of {ROW_SIZE}-byte rows",
        data.len()
    )));
}
Ok(Table { data })` },
      ],
    },
    {
      type: 'read', id: 'appending', title: 'Writing each insert',
      blocks: [
        'An insert adds 291 bytes at the end of `data`. The file must get the same 291 bytes at its end. The file was opened in **append mode**, so every write lands at the end, wherever the file position was.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="insert serializes the row, checks it, writes the 291 bytes into a BufWriter that sits in front of the file, then appends them to table.data. The BufWriter sends them to the file later">
  <rect x="10" y="20" width="120" height="44" rx="3" class="box"/><text x="70" y="47" text-anchor="middle" class="mono">insert(row)</text>
  <path class="arrow" d="M130 42 H168"/>
  <rect x="170" y="20" width="140" height="44" rx="3" class="box"/><text x="240" y="40" text-anchor="middle" class="mono">serialize</text><text x="240" y="56" text-anchor="middle" class="lbl">+ duplicate check</text>
  <path class="arrow" d="M310 42 H348"/><text x="318" y="34" class="lbl">1</text>
  <rect x="350" y="20" width="130" height="44" rx="3" class="hot"/><text x="415" y="47" text-anchor="middle" class="mono">BufWriter</text>
  <path class="arrow-b" d="M480 42 H518"/><text x="482" y="34" class="lbl blue">later</text>
  <rect x="520" y="20" width="110" height="44" rx="3" class="ghost"/><text x="575" y="47" text-anchor="middle" class="mono">users.db</text>
  <path class="arrow" d="M240 64 V110 H348"/><text x="250" y="100" class="lbl">2</text>
  <rect x="350" y="90" width="130" height="44" rx="3" class="box"/><text x="415" y="117" text-anchor="middle" class="mono">table.data</text>
  <text x="10" y="160" class="lbl">file first, memory second: if the write fails, neither has the row</text>
</svg>`, caption: 'Step 3 writes through a BufWriter, the fast way you learned in part 1.' },
        'Write to the file first, and add the row to memory only if that worked. Then a full disk makes the insert fail with an error, and the table in memory still matches the file.',
        { pg: 'Postgres opens data files without `O_APPEND`: it writes 8 KB blocks at exact offsets, because a page in the middle of a table changes too. minipg only ever adds rows at the end, so append mode is all it needs for now. Part 8 switches to writing at offsets.' },
      ],
    },
    {
      type: 'task', id: 't-write', kind: 'build', title: 'Write each insert to disk',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        'Give `Table` a second field, `file: Option<BufWriter<File>>`: `None` for a table in memory, `Some` for one opened from a file. In `insert`, after the checks, write the row\'s bytes into it, then add them to `data`.',
        'Read `tests/persist_insert.rs` (rows survive a restart) and `tests/persist_format.rs` (the file is exactly the rows, back to back). Both run minipg twice on the same file.',
        { note: 'Each test runs minipg until its input ends. When minipg exits, the `BufWriter` is dropped, and dropping it flushes, so the rows reach the file. The next step looks at what happens when minipg does not exit cleanly.', title: 'Why the tests pass' },
      ],
      newHere: [
        { name: '`Option<BufWriter<File>>`', what: 'The field nests three types. `File` is an open file, and `BufWriter<File>` puts an 8 KiB write buffer in front of it (lesson 1.15). `Option<...>` means there may be none.' },
        { name: '`use std::io::{BufWriter, Read, Write}`', what: 'This line brings in three names from `std::io`. `Write` is the trait for things you can write bytes to. Its methods, such as `write_all`, need it in scope.' },
        { name: '`if let Some(file) = &mut self.file`', what: '`if let` runs the block only when the pattern matches, as in lesson 1.10. Matching on `&mut self.file` borrows the `Option`, so `file` is a `&mut BufWriter<File>` inside the block.' },
        { name: '`file.write_all(&bytes)`', what: '`write_all` writes every byte of the slice, as in lesson 1.15. With a `BufWriter`, the bytes go into its buffer first.' },
        { name: '`std::fs::read(&db)` in the tests', what: '`fs::read` opens the file, reads all of it into a `Vec<u8>` and closes it.' },
        { name: '`bytes[..ROW_SIZE]`', what: '`bytes[..ROW_SIZE]` is the first row\'s bytes. `..ROW_SIZE` is a range from the start up to, but not including, byte 291.' },
      ],
      tests: { 'tests/persist_insert.rs': PERSIST_INSERT_TESTS, 'tests/persist_format.rs': PERSIST_FORMAT_TESTS },
      solution: { 'src/table.rs': TABLE_3 },
      why: [
        { name: '`file: Option<BufWriter<File>>` on the one `Table` type',
          what: 'A table in memory has `None`, a table from a file has `Some(writer)`. Everything else in `Table` stays the same.',
          why: 'One type keeps the REPL, the executor and every old test unchanged. Two table types would need a trait or an enum so the REPL could take either. That is more code for one difference.' },
        { name: 'The file sits behind a `BufWriter`',
          what: 'Writes collect in the buffer and go to the OS in large pieces.',
          why: 'This is the fast way to write from lesson 1.15, and it shows the crash problem the next step fixes. Once that step flushes after every row, the buffer no longer saves any syscalls. We keep it because part 8 replaces this code with pages anyway.' },
        { name: 'The same `File` for reading and writing',
          what: '`open` reads with the file, then wraps the same file in the `BufWriter`.',
          why: 'After `read_to_end` the file\'s position sits at the end. Append mode sends every write to the end anyway, so the position does not matter. One open file is enough.' },
        { name: '`&mut self.file` in the `if let`',
          what: 'The pattern borrows the `BufWriter` inside the `Option` and leaves it in the table.',
          why: 'Without the `&mut`, the `if let` tries to move the `BufWriter` out of `self.file`. `self` is only borrowed, so the compiler refuses.',
          blocks: [{ code: rs`
if let Some(file) = self.file {        // error: cannot move out of self.file
    file.write_all(&bytes)?;
}
if let Some(file) = &mut self.file {   // borrows it: the writer stays in the table
    file.write_all(&bytes)?;
}` }] },
        { name: '`insert` uses `write_all`',
          what: '`write_all` keeps calling `write` until every byte is written.',
          why: 'A row must reach the file whole. `write` alone may write only some of the bytes and returns how many, so you would check the count and loop yourself.' },
        { name: 'File first, memory second',
          what: '`insert` writes to the file, and only then calls `extend_from_slice` on `data`.',
          why: 'If the write fails, `?` returns before the row reaches `data`. The table in memory then still matches the file, and the user sees an error for a row that was not saved.' },
        { name: 'The tests run minipg twice',
          what: 'The first run inserts, and a second run on the same file selects.',
          why: 'This step exists so that a row survives a restart. Only a second process proves that the bytes reached the file.' },
        { name: '`persist_format.rs` pins the file format',
          what: 'It checks that two rows make exactly 582 bytes and that the first 291 are alice\'s serialized row.',
          why: 'The format is a promise to every file already saved. A test that states it makes any change to it a deliberate one. Part 8 changes the format and replaces this file.' },
      ],
      hints: [
        'Imports: `use std::fs::{File, OpenOptions};` and `use std::io::{BufWriter, Read, Write};`.',
        '`Table::new()` gets `file: None`. In `open`, after reading, wrap the same file: `file: Some(BufWriter::new(file))`. Reading first and writing later is fine: append mode sends every write to the end.',
        { code: rs`
if let Some(file) = &mut self.file {
    file.write_all(&bytes)?;
}
self.data.extend_from_slice(&bytes);
Ok(())` },
        'The `&mut self.file` matters: you need a mutable reference to the `BufWriter` inside the `Option`, without moving it out of the table.',
      ],
      after: [
        'If minipg prints `INSERT 0 1` and is killed a second later, the row\'s 291 bytes may still be in the BufWriter. The next section shows why that breaks the promise of `INSERT 0 1`.',
      ],
    },
    {
      type: 'read', id: 'fsync', title: 'INSERT 0 1 should mean the row is saved',
      blocks: [
        'Right now an inserted row waits in the `BufWriter`, in minipg\'s memory. Up to 8 KiB of inserts (about 28 rows) stay there until the buffer fills or minipg exits cleanly. A crash loses all of them, after minipg has printed `INSERT 0 1` for each one.',
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="Timeline. Without sync: INSERT 0 1 is printed while the row sits in the BufWriter; a crash then loses it. With flush and sync_all inside insert: the row reaches the disk first, then INSERT 0 1 is printed; a crash after that loses nothing">
  <text x="10" y="20" class="lbl">step 3: buffered</text>
  <rect x="10" y="30" width="130" height="36" rx="3" class="box"/><text x="20" y="53" class="mono">row in BufWriter</text>
  <path class="arrow" d="M140 48 H178"/>
  <rect x="180" y="30" width="110" height="36" rx="3" class="ok"/><text x="190" y="53" class="mono">INSERT 0 1</text>
  <path class="arrow" d="M290 48 H328"/>
  <rect x="330" y="30" width="80" height="36" rx="3" class="err"/><text x="340" y="53" class="mono">crash</text>
  <text x="420" y="53" class="lbl">the row is lost after INSERT 0 1</text>
  <text x="10" y="110" class="lbl">step 4: flush + sync_all before returning</text>
  <rect x="10" y="120" width="90" height="36" rx="3" class="box"/><text x="20" y="143" class="mono">write</text>
  <path class="arrow" d="M100 138 H118"/>
  <rect x="120" y="120" width="70" height="36" rx="3" class="box"/><text x="130" y="143" class="mono">flush</text>
  <path class="arrow" d="M190 138 H208"/>
  <rect x="210" y="120" width="100" height="36" rx="3" class="hot"/><text x="220" y="143" class="mono">sync_all</text>
  <path class="arrow" d="M310 138 H328"/>
  <rect x="330" y="120" width="110" height="36" rx="3" class="ok"/><text x="340" y="143" class="mono">INSERT 0 1</text>
  <path class="arrow" d="M440 138 H458"/>
  <rect x="460" y="120" width="80" height="36" rx="3" class="err"/><text x="470" y="143" class="mono">crash</text>
  <text x="10" y="190" class="lbl">the answer goes out only after the disk has the row: nothing promised is ever lost</text>
</svg>`, caption: 'minipg prints the answer only after the row is on the disk.' },
        'So `insert` must push the row all the way down before it returns: `flush()` to empty the BufWriter into the page cache, then `sync_all()` on the file underneath to wait for the drive. `get_ref()` gives you that `File`.',
        { mem: 'An fsync on a laptop SSD takes roughly 0.1 to 2 ms. On a spinning disk it takes around 10 ms, because the platter must rotate to the right place. So with one sync per insert, minipg can do a few hundred to a few thousand inserts per second, however fast its code is.', title: 'What one fsync per insert costs' },
        { pg: 'Postgres also syncs at every commit. What it syncs is the **write-ahead log** (WAL): a small record appended to one file, which is quick to flush. The changed table pages are written later, in bulk. The setting `synchronous_commit = off` skips the wait (fast, may lose the last few commits on a crash), and `fsync = off` skips syncing altogether, which can corrupt the database after a power cut. Many commits arriving together share one WAL flush: **group commit**. minipg gets its own WAL in part 13.' },
        { deep: [
          'A power cut can also stop a write halfway. If only the first 100 bytes of a 291-byte row reached the disk, the file is no longer a whole number of rows, and `Table::open` refuses it. A real database goes further and repairs the file. Postgres replays its WAL, which holds a full copy of a page the first time it changes after a checkpoint (`full_page_writes`), so a torn page can be rebuilt.',
          'And fsync can fail. In 2018 Postgres developers found that on Linux a failed fsync could drop the dirty pages and report success the next time ("fsyncgate"). Since then Postgres treats a failed fsync as fatal and recovers from its WAL instead of retrying. minipg returns the error and does not add the row to memory.',
        ], title: 'Deeper: torn writes and failing fsync' },
      ],
    },
    {
      type: 'task', id: 't-sync', kind: 'build', title: 'Flush and fsync',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        'After writing the row into the BufWriter, flush it and sync the file, before `insert` returns. Two lines.',
        'Read `tests/persist_sync.rs`. It opens the table **in the test**, inserts, and, while that table is still alive, opens the same file a second time. The second table sees only what is in the file.',
      ],
      newHere: [
        { name: '`file.flush()`', what: '`flush` sends everything in the `BufWriter`\'s buffer to the OS with a `write` syscall, as in lesson 1.15. The bytes then sit in the page cache.' },
        { name: '`file.get_ref()`', what: '`get_ref` returns a `&File`, a shared reference to the file inside the `BufWriter`. You can call `File` methods on it.' },
        { name: '`sync_all()`', what: '`sync_all` calls `fsync` on the file, as in lesson 1.15. It waits until the drive has the file\'s bytes on stable storage.' },
        { name: '`Table::open(&db).expect(...)` in a test', what: 'The test calls the library directly instead of starting the binary. It keeps the `Table` in a variable while it opens the same file a second time.' },
        { name: '`drop(table)`', what: '`drop(table)` drops the value at this exact line, as in lesson 1.6. A `BufWriter` flushes what is left when it is dropped.' },
      ],
      tests: { 'tests/persist_sync.rs': PERSIST_SYNC_TESTS },
      solution: { 'src/table.rs': TABLE_4 },
      why: [
        { name: '`flush()` before `sync_all()`',
          what: '`flush` moves the bytes from minipg\'s buffer into the page cache. `sync_all` moves the page cache down to the drive.',
          why: '`sync_all` only sees bytes the kernel already has. Bytes still in the `BufWriter` stay in minipg\'s memory, so the order matters.',
          blocks: [{ code: rs`
file.write_all(&bytes)?;      // into minipg's buffer
file.get_ref().sync_all()?;   // syncs the file, but the row is still in the buffer
file.flush()?;                // too late: a power cut before this line loses the row` }] },
        { name: 'The sync goes through `get_ref()`',
          what: 'The sync uses the shared `&File` from `get_ref()`.',
          why: '`sync_all` takes `&self`, so `get_mut()` and its `&mut File` would ask for more than needed. Asking for less access is the usual Rust habit.' },
        { name: '`insert` calls `sync_all`',
          what: '`sync_data` is the other choice. It skips file details that reading does not need, such as the modification time, and still syncs a changed size.',
          why: '`sync_data` would also keep the row safe here and can be a little faster. We use `sync_all`, the call from lesson 1.15, because it is the safe default and the difference is small.' },
        { name: '`?` on both calls',
          what: 'A failed flush or sync returns the error from `insert`.',
          why: 'The REPL prints `INSERT 0 1` only for an `Ok`. A row that might not be on the disk must not get that answer.' },
        { name: 'One fsync per insert',
          what: 'Every insert waits for the drive before it returns.',
          why: 'It makes `INSERT 0 1` a true promise. The cost is speed, a few hundred to a few thousand inserts per second. Part 9 gives up this promise for speed, and part 13 wins it back with a WAL.' },
        { name: 'The test opens the file twice and calls `drop(table)` last',
          what: 'The first `Table` stays alive while the second one reads the file.',
          why: 'A `BufWriter` flushes when it is dropped, which would hide a missing flush. With the first table alive, the second sees only what `insert` itself wrote. Rust would drop `table` at the end anyway, and the `drop` line makes that order visible.' },
      ],
      hints: [
        'Both calls return a `Result`; pass errors up with `?`. An insert whose row could not be saved must fail.',
        '`file.flush()?` moves the bytes from the BufWriter into the page cache. That alone makes the test pass, since the second table reads through the same page cache. It is not enough for a power cut.',
        { code: rs`
file.write_all(&bytes)?;
file.flush()?;
// sync the File inside the BufWriter: file.get_ref() gives a &File` },
      ],
      after: [
        'When minipg prints `INSERT 0 1` now, the row is on the disk. It pays for that with one fsync per insert, and it still keeps the whole file in RAM. The next part starts on the RAM problem with pages.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-layers', q: 'Draw the layers a row passes through from minipg to the disk, and mark what a process crash and a power cut each lose.', draw: true,
          a: 'minipg\'s memory (table buffer, BufWriter), the OS page cache, the drive cache, stable storage. A process crash loses only minipg\'s memory, and the page cache survives. A power cut loses every RAM layer. Only after `sync_all` (fsync) is the row safe from both.' },
        { id: 'r-order', q: 'In what order must `insert` do its work for `INSERT 0 1` to be a true promise?', a: 'Check the row, write it to the file, flush, fsync, then add it to memory and return Ok. Only then does the REPL print `INSERT 0 1`. Saying "done" before the fsync can lose an acknowledged row.' },
        { id: 'r-load', q: 'How does minipg load its file, and why does it check the file size?', a: 'It reads the whole file into the table\'s byte buffer with `read_to_end`, since the file format is the in-memory format. A size that is not a multiple of 291 means a damaged or cut-off file, so it returns `DbError::Corrupt` instead of guessing.' },
        { id: 'r-pg-commit', q: 'What does Postgres fsync at commit, and why not the table file?', a: 'The write-ahead log: small records appended to one file, cheap to flush. Table pages are scattered and big, so the checkpointer writes them later. Many commits can share one WAL flush (group commit).' },
      ],
    },
  ],
};
