const rs = String.raw;

// ---------- the code at each step ----------

const LIB_1 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod parser;
pub mod repl;
pub mod row;
pub mod table;
`;

const ROW_1 = rs`
//! The bytes of a row. Every row of the users table takes exactly ROW_SIZE bytes:
//!
//!   offset 0    id     4 bytes, i32 little-endian
//!   offset 4    name   32 bytes, UTF-8, zero-padded
//!   offset 36   email  255 bytes, UTF-8, zero-padded
//!   total       291 bytes

use crate::error::DbError;
use crate::table::{EMAIL_MAX, NAME_MAX, Row};

pub const ID_SIZE: usize = 4;
pub const NAME_SIZE: usize = NAME_MAX;
pub const EMAIL_SIZE: usize = EMAIL_MAX;

pub const ID_OFFSET: usize = 0;
pub const NAME_OFFSET: usize = ID_OFFSET + ID_SIZE;
pub const EMAIL_OFFSET: usize = NAME_OFFSET + NAME_SIZE;
pub const ROW_SIZE: usize = EMAIL_OFFSET + EMAIL_SIZE;

/// Packs a row into its fixed-size bytes. Text that does not fit its field is refused.
pub fn serialize(row: &Row) -> Result<[u8; ROW_SIZE], DbError> {
    let name = row.name.as_bytes();
    let email = row.email.as_bytes();
    if name.len() > NAME_SIZE {
        return Err(DbError::ValueTooLong { max: NAME_MAX });
    }
    if email.len() > EMAIL_SIZE {
        return Err(DbError::ValueTooLong { max: EMAIL_MAX });
    }

    let mut bytes = [0u8; ROW_SIZE]; // every byte starts as zero: that is the padding
    bytes[ID_OFFSET..NAME_OFFSET].copy_from_slice(&row.id.to_le_bytes());
    bytes[NAME_OFFSET..NAME_OFFSET + name.len()].copy_from_slice(name);
    bytes[EMAIL_OFFSET..EMAIL_OFFSET + email.len()].copy_from_slice(email);
    Ok(bytes)
}
`;

const ERROR_2 = rs`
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
    /// Stored bytes that do not make sense: a row or a file that was damaged.
    Corrupt(String),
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
            DbError::Corrupt(message) => write!(f, "{message}"),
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

const ROW_2 = rs`
//! The bytes of a row. Every row of the users table takes exactly ROW_SIZE bytes:
//!
//!   offset 0    id     4 bytes, i32 little-endian
//!   offset 4    name   32 bytes, UTF-8, zero-padded
//!   offset 36   email  255 bytes, UTF-8, zero-padded
//!   total       291 bytes

use crate::error::DbError;
use crate::table::{EMAIL_MAX, NAME_MAX, Row};

pub const ID_SIZE: usize = 4;
pub const NAME_SIZE: usize = NAME_MAX;
pub const EMAIL_SIZE: usize = EMAIL_MAX;

pub const ID_OFFSET: usize = 0;
pub const NAME_OFFSET: usize = ID_OFFSET + ID_SIZE;
pub const EMAIL_OFFSET: usize = NAME_OFFSET + NAME_SIZE;
pub const ROW_SIZE: usize = EMAIL_OFFSET + EMAIL_SIZE;

/// Packs a row into its fixed-size bytes. Text that does not fit its field is refused.
pub fn serialize(row: &Row) -> Result<[u8; ROW_SIZE], DbError> {
    let name = row.name.as_bytes();
    let email = row.email.as_bytes();
    if name.len() > NAME_SIZE {
        return Err(DbError::ValueTooLong { max: NAME_MAX });
    }
    if email.len() > EMAIL_SIZE {
        return Err(DbError::ValueTooLong { max: EMAIL_MAX });
    }

    let mut bytes = [0u8; ROW_SIZE]; // every byte starts as zero: that is the padding
    bytes[ID_OFFSET..NAME_OFFSET].copy_from_slice(&row.id.to_le_bytes());
    bytes[NAME_OFFSET..NAME_OFFSET + name.len()].copy_from_slice(name);
    bytes[EMAIL_OFFSET..EMAIL_OFFSET + email.len()].copy_from_slice(email);
    Ok(bytes)
}

/// Unpacks the bytes of one row. The bytes come from memory or disk, so they are checked:
/// the length must be right and the text must be valid UTF-8.
pub fn deserialize(bytes: &[u8]) -> Result<Row, DbError> {
    if bytes.len() != ROW_SIZE {
        return Err(DbError::Corrupt(format!("row is {} bytes, expected {ROW_SIZE}", bytes.len())));
    }
    let id = i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let name = read_text(&bytes[NAME_OFFSET..EMAIL_OFFSET], "name")?;
    let email = read_text(&bytes[EMAIL_OFFSET..ROW_SIZE], "email")?;
    Ok(Row { id, name, email })
}

/// Reads a zero-padded text field: its UTF-8 text, without the zeros at the end.
fn read_text(field: &[u8], column: &str) -> Result<String, DbError> {
    let text = std::str::from_utf8(field)
        .map_err(|_| DbError::Corrupt(format!("column \"{column}\" is not valid UTF-8")))?;
    Ok(text.trim_end_matches('\0').to_string())
}
`;

const TABLE_3 = rs`
//! The users table, kept in memory as one buffer of fixed-size rows.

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

const EXECUTOR_3 = rs`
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
        Statement::Select => Ok(QueryResult::Rows(table.rows()?)),
    }
}
`;

// ---------- tests ----------

const ROW_SERIALIZE_TESTS = rs`
// p6 step 1: a row becomes 291 bytes. These tests look at the bytes one field at a time.
use minipg::error::DbError;
use minipg::row::{self, EMAIL_OFFSET, NAME_OFFSET, ROW_SIZE};
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn the_layout_is_4_plus_32_plus_255_bytes() {
    assert_eq!(NAME_OFFSET, 4, "name starts right after the 4-byte id");
    assert_eq!(EMAIL_OFFSET, 36, "email starts after id (4) and name (32)");
    assert_eq!(ROW_SIZE, 291, "a row is 4 + 32 + 255 = 291 bytes");
}

#[test]
fn the_id_is_4_little_endian_bytes_at_offset_0() {
    let bytes = row::serialize(&row(258, "a", "b")).expect("this row fits");
    assert_eq!(bytes[0..4], [0x02, 0x01, 0x00, 0x00], "258 is 0x0102: little-endian puts the low byte (0x02) first");
    let bytes = row::serialize(&row(-1, "a", "b")).expect("this row fits");
    assert_eq!(bytes[0..4], [0xff, 0xff, 0xff, 0xff], "-1 is all ones in two's complement");
}

#[test]
fn text_is_copied_then_padded_with_zeros() {
    let bytes = row::serialize(&row(1, "alice", "alice@example.com")).expect("this row fits");
    assert_eq!(&bytes[4..9], b"alice", "the name's bytes start at offset 4");
    assert!(bytes[9..36].iter().all(|&b| b == 0), "the rest of the 32-byte name field should be zeros");
    assert_eq!(&bytes[36..53], b"alice@example.com", "the email's bytes start at offset 36");
    assert!(bytes[53..291].iter().all(|&b| b == 0), "the rest of the email field should be zeros");
}

#[test]
fn a_32_byte_name_fills_its_field_exactly() {
    let name = "n".repeat(32);
    let bytes = row::serialize(&row(1, &name, "e")).expect("a 32-byte name fits");
    assert_eq!(&bytes[4..36], name.as_bytes(), "all 32 bytes of the field hold the name, with no padding left");
    assert_eq!(bytes[36], b'e', "the email still starts at offset 36");
}

#[test]
fn text_that_does_not_fit_is_refused() {
    let err = row::serialize(&row(1, &"n".repeat(33), "e")).expect_err("33 bytes do not fit in 32");
    assert!(matches!(err, DbError::ValueTooLong { max: 32 }), "expected ValueTooLong {{ max: 32 }}, got {err:?}");
    let err = row::serialize(&row(1, "n", &"e".repeat(256))).expect_err("256 bytes do not fit in 255");
    assert!(matches!(err, DbError::ValueTooLong { max: 255 }), "expected ValueTooLong {{ max: 255 }}, got {err:?}");
}
`;

const ROW_DESERIALIZE_TESTS = rs`
// p6 step 2: bytes become a row again. What goes in must come out unchanged.
use minipg::error::DbError;
use minipg::row::{self, ROW_SIZE};
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

/// Serializes, then deserializes, and returns what came back.
fn round_trip(original: &Row) -> Row {
    let bytes = row::serialize(original).expect("the test row should fit");
    row::deserialize(&bytes).expect("bytes made by serialize should deserialize")
}

#[test]
fn a_row_survives_the_round_trip() {
    let original = row(1, "alice", "alice@example.com");
    assert_eq!(round_trip(&original), original, "deserialize(serialize(row)) should give the same row back");
}

#[test]
fn edge_cases_survive_the_round_trip() {
    for original in [
        row(-2147483648, "a", "b"),
        row(2147483647, &"n".repeat(32), &"e".repeat(255)),
        row(7, "chlo\u{eb}", "\u{e9}t\u{e9}@example.com"),
        row(0, "", ""),
    ] {
        assert_eq!(round_trip(&original), original, "this row should come back unchanged: {original:?}");
    }
}

#[test]
fn the_wrong_number_of_bytes_is_corrupt() {
    let err = row::deserialize(&[0u8; 10]).expect_err("10 bytes are not a row");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    assert_eq!(err.to_string(), "row is 10 bytes, expected 291", "the message should say what was wrong");
}

#[test]
fn bytes_that_are_not_utf8_are_corrupt() {
    let mut bytes = [0u8; ROW_SIZE];
    bytes[4] = 0xff; // 0xff can never appear in UTF-8
    let err = row::deserialize(&bytes).expect_err("0xff in the name is not text");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    assert_eq!(err.to_string(), "column \"name\" is not valid UTF-8", "the message should name the column");
}

#[test]
fn deserialize_reads_any_slice_of_the_right_length() {
    let mut buffer = Vec::new();
    buffer.extend_from_slice(&row::serialize(&row(1, "alice", "a@x.io")).expect("fits"));
    buffer.extend_from_slice(&row::serialize(&row(2, "bob", "b@x.io")).expect("fits"));
    let second = row::deserialize(&buffer[ROW_SIZE..2 * ROW_SIZE]).expect("the second row's bytes");
    assert_eq!(second, row(2, "bob", "b@x.io"), "the second 291 bytes of the buffer are bob's row");
}
`;

const TABLE_TESTS_6 = rs`
// Row and Table, as a library. These tests do not start minipg; they use the table directly.
// Updated in p6-01: rows are decoded from bytes now, so rows() returns a Result.
use minipg::table::{Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn a_new_table_is_empty() {
    let rows = Table::new().rows().expect("an empty table should decode");
    assert!(rows.is_empty(), "Table::new() should have no rows");
}

#[test]
fn inserted_rows_come_back_in_order() {
    let mut table = Table::new();
    table.insert(row(1, "alice", "alice@example.com")).expect("the first insert should work");
    table.insert(row(2, "bob", "bob@example.com")).expect("the second insert should work");
    assert_eq!(
        table.rows().expect("the rows should decode"),
        vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")],
        "rows() should return every inserted row, in the order they were inserted"
    );
}
`;

const CONSTRAINT_TESTS_6 = rs`
// The table's rules, checked on insert.
// Updated in p6-01: rows() returns a Result now, so the tests call .expect on it.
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
    assert_eq!(table.rows().expect("the rows should decode").len(), 1, "a refused insert must not add a row");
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
    assert!(table.rows().expect("the rows should decode").is_empty(), "a refused insert must not add a row");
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

const TABLE_STORAGE_TESTS = rs`
// p6 step 3: the table keeps its rows as bytes, one fixed-size slot after another.
use minipg::row::{self, ROW_SIZE};
use minipg::table::{Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn a_new_table_holds_no_bytes() {
    assert!(Table::new().as_bytes().is_empty(), "an empty table should have an empty buffer");
}

#[test]
fn each_row_takes_exactly_291_bytes() {
    let mut table = Table::new();
    table.insert(row(1, "alice", "alice@example.com")).expect("the insert should work");
    assert_eq!(table.as_bytes().len(), ROW_SIZE, "one row: one slot of 291 bytes");
    table.insert(row(2, "bob", "bob@example.com")).expect("the insert should work");
    assert_eq!(table.as_bytes().len(), 2 * ROW_SIZE, "two rows: two slots, back to back");
}

#[test]
fn the_slots_hold_the_serialized_rows_in_order() {
    let alice = row(1, "alice", "alice@example.com");
    let bob = row(2, "bob", "bob@example.com");
    let mut table = Table::new();
    table.insert(alice.clone()).expect("the insert should work");
    table.insert(bob.clone()).expect("the insert should work");
    let bytes = table.as_bytes();
    assert_eq!(bytes[..ROW_SIZE], row::serialize(&alice).expect("fits"), "slot 0 (bytes 0..291) should be alice's row");
    assert_eq!(bytes[ROW_SIZE..], row::serialize(&bob).expect("fits"), "slot 1 (bytes 291..582) should be bob's row");
}

#[test]
fn a_refused_insert_adds_no_bytes() {
    let mut table = Table::new();
    table.insert(row(1, "alice", "alice@example.com")).expect("the insert should work");
    assert!(table.insert(row(1, "bob", "bob@example.com")).is_err(), "a duplicate id is refused");
    assert!(table.insert(row(2, &"n".repeat(40), "b@x.io")).is_err(), "a long name is refused");
    assert_eq!(table.as_bytes().len(), ROW_SIZE, "refused rows must not leave bytes behind");
}
`;

export default {
  goal: 'Understand why a database turns rows into flat bytes, design a fixed-size layout for the users table, and make minipg keep its whole table as one buffer of 291-byte rows that round-trip exactly.',
  sections: [
    {
      type: 'read', id: 'why-bytes', title: 'A row with pointers cannot leave memory',
      blocks: [
        'Here is one row of minipg\'s table as it sits in memory today, next to the same row as a database would store it:',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Left: a Row in memory holds the id and two String headers whose pointers lead to separate heap buffers for alice and alice@example.com. Right: the same row as 291 flat bytes: 4 bytes of id, 32 bytes of name, 255 bytes of email, no pointers">
  <text x="10" y="18" class="lbl">in memory: Row, 56 bytes plus two heap buffers</text>
  <rect x="10" y="28" width="150" height="34" class="box"/><text x="20" y="50" class="mono">name: ptr|len|cap</text>
  <rect x="10" y="62" width="150" height="34" class="box"/><text x="20" y="84" class="mono">email: ptr|len|cap</text>
  <rect x="10" y="96" width="150" height="34" class="box"/><text x="20" y="118" class="mono">id: 1</text>
  <path class="arrow" d="M160 45 H200 V160"/><rect x="170" y="162" width="70" height="26" class="lend"/><text x="178" y="180" class="mono">alice</text>
  <path class="arrow" d="M160 79 H250 V200"/><rect x="200" y="202" width="150" height="26" class="lend"/><text x="208" y="220" class="mono">alice@example.com</text>
  <text x="10" y="150" class="lbl">0x7f3a..., an address</text>
  <text x="10" y="166" class="lbl">in this process only</text>
  <text x="400" y="18" class="lbl">on disk: 291 bytes in a row</text>
  <rect x="400" y="28" width="30" height="40" class="hot"/><text x="415" y="53" text-anchor="middle" class="mono">id</text>
  <rect x="430" y="28" width="70" height="40" class="ok"/><text x="465" y="53" text-anchor="middle" class="mono">name</text>
  <rect x="500" y="28" width="130" height="40" class="lend"/><text x="565" y="53" text-anchor="middle" class="mono">email</text>
  <text x="400" y="86" class="lbl">0</text><text x="428" y="86" class="lbl">4</text><text x="496" y="86" class="lbl">36</text><text x="608" y="86" class="lbl">291</text>
  <text x="400" y="116" class="lbl">no pointers: the text is inside</text>
  <text x="400" y="134" class="lbl">every row is exactly 291 bytes</text>
  <text x="400" y="152" class="lbl">row n starts at n x 291</text>
  <path class="arrow-o" d="M300 110 H390"/><text x="300" y="102" class="lbl">serialize</text>
  <path class="arrow-o" d="M390 130 H300"/><text x="300" y="146" class="lbl">deserialize</text>
</svg>`, caption: 'Serializing replaces each pointer with the bytes it points to.' },
        'You cannot write the in-memory `Row` to a file. Its Strings hold **addresses**, and an address means nothing in another process, or in this one after a restart. A file needs the text bytes themselves.',
        { terms: [
          ['serialize', 'To serialize is to turn a value into a flat sequence of bytes that holds everything, with no pointers.'],
          ['deserialize', 'To deserialize is the reverse: read those bytes and build the value again.'],
          ['round trip', 'A round trip serializes, then deserializes. A correct pair gives back exactly the value you started with.'],
          ['layout', 'The layout says which bytes hold which field, with the offset and size of each one.'],
        ] },
        'In part 1 you encoded a record with a length prefix. This lesson uses a different layout: every row gets the **same number of bytes**. With that rule, the files, pages and buffer pool of the next three parts are all plain arithmetic.',
        { mem: 'The in-memory table is a `Vec<Row>`: one buffer of 56-byte Row headers, plus two more heap allocations per row for the text. A select today touches all of them, jumping around memory. After this lesson the table is **one** `Vec<u8>`: every row\'s bytes, back to back, in a single allocation. Reading it means walking forward through memory, which is what CPU caches are best at.', title: 'From scattered to contiguous' },
      ],
    },
    {
      type: 'read', id: 'layout', title: 'A fixed-size layout',
      blocks: [
        'The column limits from part 5 give the sizes: `name` is at most 32 bytes and `email` at most 255. The id is an `i32`, 4 bytes. So every row fits in 4 + 32 + 255 = **291 bytes**. Here is alice:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Byte grid of one row. Bytes 0 to 3 hold the id 1 as 01 00 00 00. Bytes 4 to 8 hold a l i c e, then 27 zero bytes up to offset 36. Bytes 36 to 52 hold alice@example.com, then 238 zero bytes up to 291">
  <text x="10" y="18" class="lbl">id: i32, little-endian, 4 bytes</text>
  <rect x="10" y="26" width="34" height="34" class="hot"/><text x="27" y="48" text-anchor="middle" class="mono">01</text>
  <rect x="44" y="26" width="34" height="34" class="hot"/><text x="61" y="48" text-anchor="middle" class="mono">00</text>
  <rect x="78" y="26" width="34" height="34" class="hot"/><text x="95" y="48" text-anchor="middle" class="mono">00</text>
  <rect x="112" y="26" width="34" height="34" class="hot"/><text x="129" y="48" text-anchor="middle" class="mono">00</text>
  <text x="160" y="18" class="lbl">name: 32 bytes, UTF-8, then zeros</text>
  <rect x="160" y="26" width="34" height="34" class="ok"/><text x="177" y="48" text-anchor="middle" class="mono">a</text>
  <rect x="194" y="26" width="34" height="34" class="ok"/><text x="211" y="48" text-anchor="middle" class="mono">l</text>
  <rect x="228" y="26" width="34" height="34" class="ok"/><text x="245" y="48" text-anchor="middle" class="mono">i</text>
  <rect x="262" y="26" width="34" height="34" class="ok"/><text x="279" y="48" text-anchor="middle" class="mono">c</text>
  <rect x="296" y="26" width="34" height="34" class="ok"/><text x="313" y="48" text-anchor="middle" class="mono">e</text>
  <rect x="330" y="26" width="300" height="34" class="ghost"/><text x="480" y="48" text-anchor="middle" class="mono">00 00 00 ... 27 zero bytes</text>
  <text x="10" y="78" class="lbl">0</text><text x="160" y="78" class="lbl">4</text><text x="330" y="78" class="lbl">9</text><text x="612" y="78" class="lbl">36</text>
  <text x="10" y="110" class="lbl">email: 255 bytes, UTF-8, then zeros</text>
  <rect x="10" y="118" width="300" height="34" class="lend"/><text x="160" y="140" text-anchor="middle" class="mono">alice@example.com (17 bytes)</text>
  <rect x="310" y="118" width="320" height="34" class="ghost"/><text x="470" y="140" text-anchor="middle" class="mono">00 00 00 ... 238 zero bytes</text>
  <text x="10" y="170" class="lbl">36</text><text x="310" y="170" class="lbl">53</text><text x="604" y="170" class="lbl">291</text>
  <text x="10" y="205" class="lbl">every field starts at the same offset in every row: id at 0, name at 4, email at 36</text>
  <text x="10" y="223" class="lbl">the zeros are padding: they fill each field to its fixed size</text>
</svg>`, caption: 'One row, byte by byte. The orange bytes are the id, then each text field is its bytes followed by zeros.' },
        { table: { head: ['Field', 'Offset', 'Size', 'Encoding'], rows: [
          ['`id`', '0', '4', '`i32`, little-endian (`to_le_bytes`)'],
          ['`name`', '4', '32', 'UTF-8 bytes, then zeros to fill the field'],
          ['`email`', '36', '255', 'UTF-8 bytes, then zeros to fill the field'],
          ['the row', '', '291', ''],
        ] } },
        'Building those bytes takes three copies into an array of zeros. `copy_from_slice` copies one slice into another of the **same length**:',
        { code: rs`
fn main() {
    let id: i32 = 1;
    let name = "alice";

    let mut bytes = [0u8; 4 + 32]; // id and name only, to keep the output short
    bytes[0..4].copy_from_slice(&id.to_le_bytes());
    bytes[4..4 + name.len()].copy_from_slice(name.as_bytes());

    println!("{:02x?}", &bytes[..12]);
    println!("{} bytes, {} of them padding", bytes.len(), bytes.len() - 4 - name.len());
}`, run: true },
        { terms: [
          ['`[0u8; 4 + 32]`', '`[0u8; 4 + 32]` is an array of 36 bytes, all 0. The length is part of the array\'s type.'],
          ['`bytes[0..4]`', '`bytes[0..4]` is the bytes from index 0 up to, but not including, 4. `..12` starts at 0.'],
          ['`copy_from_slice(...)`', '`copy_from_slice` copies a slice of the same length into this one.'],
          ['`{:02x?}`', '`{:02x?}` prints the debug form with each number in hex, at least 2 digits wide.'],
        ] },
        'If the lengths differ, `copy_from_slice` panics. That is why the length check comes first. A 33-byte name has nowhere to go.',
        { code: rs`
let mut field = [0u8; 4];
field.copy_from_slice(b"alice"); // 5 bytes into a 4-byte field: panics`, run: true, wrap: true, expect: 'panic' },
        '`b"alice"` is a **byte string**: the bytes of the text as an array of `u8`, here 5 of them.',
        { mem: 'Fixed size costs space. A row for `bob` with `b@x.io` is still 291 bytes, and 280 of them are zeros. In exchange, row `n` always starts at byte `n * 291`, so minipg can find it without reading anything else first. Postgres stores its fixed-size columns, such as `integer` and `bigint`, the same way.', title: 'What fixed size costs' },
        { h: 'How Postgres stores a row' },
        'Postgres stores rows with variable length. Padding every `varchar(255)` to 255 bytes would waste most of a table. Here is the same row as a Postgres heap tuple:',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="A Postgres heap tuple: a 23-byte header padded to 24, then the 4-byte integer, then each text value as a 1-byte varlena header followed by its bytes. 24 + 4 + 6 + 18 = 52 bytes for alice">
  <rect x="10" y="30" width="200" height="40" class="box"/><text x="110" y="55" text-anchor="middle" class="mono">HeapTupleHeader 23+1</text>
  <rect x="210" y="30" width="60" height="40" class="hot"/><text x="240" y="55" text-anchor="middle" class="mono">id 4</text>
  <rect x="270" y="30" width="24" height="40" class="ok"/><text x="282" y="55" text-anchor="middle" class="mono">h</text>
  <rect x="294" y="30" width="80" height="40" class="ok"/><text x="334" y="55" text-anchor="middle" class="mono">alice</text>
  <rect x="374" y="30" width="24" height="40" class="lend"/><text x="386" y="55" text-anchor="middle" class="mono">h</text>
  <rect x="398" y="30" width="200" height="40" class="lend"/><text x="498" y="55" text-anchor="middle" class="mono">alice@example.com</text>
  <text x="10" y="20" class="lbl">xmin, xmax, ctid, flags...</text>
  <text x="270" y="90" class="lbl">h = 1-byte varlena header: the length of what follows</text>
  <text x="10" y="120" class="lbl">52 bytes for alice instead of 291. But to find email you must read name's length first,</text>
  <text x="10" y="138" class="lbl">and row n cannot be found by arithmetic: each page keeps a list of where its tuples start.</text>
</svg>`, caption: 'Each text value takes only its own length plus a small header. The offset of every later field depends on the lengths before it.' },
        { pg: 'The tuple header is `HeapTupleHeaderData` (23 bytes, padded to 24) in `src/include/access/htup_details.h`: the inserting and deleting transaction ids (`xmin`, `xmax`), the tuple\'s own address (`t_ctid`), flags and a null bitmap. Fixed-size columns such as `integer` follow at aligned offsets. Text is a **varlena** (`src/include/varatt.h`), with a 1-byte header for values up to 126 bytes and a 4-byte header for longer ones. Values over about 2 KB get compressed or moved out to a separate TOAST table. Postgres also stores integers in the machine\'s **native** byte order, so its data files cannot move between little- and big-endian machines. minipg always writes little-endian.' },
        { philosophy: 'With a fixed layout, rows per page and slot offsets are a multiplication. Variable-length rows need slotted pages and free-space tracking, which you saw in the Postgres page diagram in part 2. minipg starts with the fixed layout and can move to variable length if it ever needs to.', title: 'Why minipg chooses fixed size' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-offset', q: 'In minipg\'s 291-byte row, at which offset does `email` start?', choices: ['4', '32', '36'], answer: 2,
          explain: 'The id takes bytes 0 to 3 and the name the next 32 (4 to 35), so the email starts at 4 + 32 = 36.' },
        { id: 'q-le', q: 'What does this print?', wrap: true, code: rs`
let id: i32 = 258;
println!("{:?}", id.to_le_bytes());`,
          choices: ['`[0, 0, 1, 2]`', '`[2, 1, 0, 0]`', '`[1, 2, 0, 0]`'], answer: 1,
          explain: '258 is 0x0102. Little-endian puts the lowest byte (0x02) first, then 0x01, then the zero bytes.' },
        { id: 'q-pointer', q: 'Why can minipg not write a `Row` struct\'s own bytes to a file?', choices: ['Files cannot hold structs', 'Its Strings hold pointers, addresses that mean nothing after the program exits', 'Rust forbids reading a struct as bytes for speed reasons'], answer: 1,
          explain: 'A String is a pointer, a length and a capacity. The text lives elsewhere on the heap. A file needs the text bytes themselves.' },
        { id: 'q-third', q: 'The table is one buffer of 291-byte rows. Where does the third row (slot 2) start?', choices: ['291', '582', '873'], answer: 1,
          explain: 'Slot n starts at n x 291. Slot 0 at 0, slot 1 at 291, slot 2 at 582.' },
        { id: 'q-varlena', q: 'In a Postgres tuple, how does the reader know where a text value ends?', choices: ['It is padded with zeros to the column limit', 'A varlena header in front of it holds its length', 'It ends at the first zero byte'], answer: 1,
          explain: 'Postgres stores variable-length values as varlena: a 1- or 4-byte length header, then the bytes. Without padding, each row is only as long as its values.' },
      ],
    },
    {
      type: 'task', id: 't-serialize', kind: 'build', title: 'Serialize a row',
      focus: 'src/row.rs',
      blocks: [
        'Create `src/row.rs`, the module that knows the bytes of a row. Start with the layout as constants, so no other code ever writes the number 36:',
        { code: rs`
pub const ID_SIZE: usize = 4;
pub const NAME_SIZE: usize = NAME_MAX;   // 32, from table.rs
pub const EMAIL_SIZE: usize = EMAIL_MAX; // 255

pub const ID_OFFSET: usize = 0;
pub const NAME_OFFSET: usize = ID_OFFSET + ID_SIZE;       // 4
pub const EMAIL_OFFSET: usize = NAME_OFFSET + NAME_SIZE;  // 36
pub const ROW_SIZE: usize = EMAIL_OFFSET + EMAIL_SIZE;    // 291`, file: 'src/row.rs' },
        'Then write `pub fn serialize(row: &Row) -> Result<[u8; ROW_SIZE], DbError>`. Text longer than its field is refused with the same `ValueTooLong` error the table uses. The table does not call it yet. Read `tests/row_serialize.rs`.',
        { note: 'The return type `[u8; ROW_SIZE]` is an array. Its size is part of the type, so the compiler knows every row is 291 bytes. It is returned by value, as a cheap 291-byte copy.', title: 'Why an array' },
      ],
      newHere: [
        { name: '`[u8; ROW_SIZE]`', what: '`[u8; ROW_SIZE]` is an **array** of exactly `ROW_SIZE` bytes stored side by side. The length is part of the type, so `[u8; 291]` and `[u8; 4]` are different types. A `u8` is one byte, a number from 0 to 255.' },
        { name: '`[0u8; ROW_SIZE]`', what: '`[0u8; ROW_SIZE]` is an array of `ROW_SIZE` bytes, all set to 0. `0u8` is the number 0 with the type `u8` written after it.' },
        { name: '`bytes[0..4]`', what: '`bytes[0..4]` is the part of `bytes` from index 0 up to, but not including, index 4 (lesson 1.8). With `&` in front it is a borrowed slice.' },
        { name: '`copy_from_slice(&other)`', what: '`copy_from_slice` copies every byte of `other` into the slice on the left. Both must have the same length, or the program panics.' },
        { name: '`row.id.to_le_bytes()`', what: '`to_le_bytes()` gives the 4 bytes of the `i32` in little-endian order, lowest byte first (lesson 1.16).' },
        { name: '`as_bytes()`', what: '`as_bytes()` gives the UTF-8 bytes of a text as a `&[u8]`. Nothing is copied.' },
        { name: '`0x02`, `b"alice"`, `b\'e\'` in the tests', what: '`0x02` is a number written in hex (lesson 1.2). `b"alice"` is a byte string, the bytes of the text with the type `&[u8; 5]`. `b\'e\'` is one byte, the ASCII code of `e`.' },
        { name: '`.iter().all(|&b| b == 0)`', what: '`all` returns `true` when the closure returns `true` for every item. `|&b|` takes each `&u8` and names the byte inside it `b`.' },
      ],
      tests: { 'tests/row_serialize.rs': ROW_SERIALIZE_TESTS },
      solution: { 'src/lib.rs': LIB_1, 'src/row.rs': ROW_1 },
      why: [
        { name: 'A new module, `row.rs`',
          what: '`row.rs` is the one module that knows the byte layout of a row.',
          why: 'Only `row.rs` needs to know that the email starts at byte 36. The table, and later the pages and files, ask this module instead of doing their own arithmetic.' },
        { name: 'Offsets built from sizes',
          what: '`NAME_OFFSET = ID_OFFSET + ID_SIZE`, and so on down to `ROW_SIZE`.',
          why: 'A `36` written by hand would break silently when a size changes, and built offsets follow the change. `NAME_SIZE = NAME_MAX` ties the field to the column limit from lesson 5.1, so the two can never disagree.' },
        { name: '`serialize` borrows the row',
          what: '`serialize(row: &Row)` only reads the row.',
          why: 'The caller keeps the row. The table still needs the row\'s id after serializing it, for the duplicate check.' },
        { name: '`serialize` returns an array',
          what: 'The result is `[u8; ROW_SIZE]`.',
          why: 'A `Vec<u8>` would allocate and could hold any length. An array needs no heap allocation, and the compiler knows that every row is 291 bytes. Returning it copies 291 bytes, which is cheap.' },
        { name: 'The length checks come first',
          what: 'Text longer than its field returns `ValueTooLong` before any byte is written.',
          why: '`copy_from_slice` panics when the lengths differ, and a 33-byte name has no room. Checking first turns that into an error value. Reusing `ValueTooLong` keeps Postgres\'s message, so the user sees no change.' },
        { name: 'Zero padding comes free',
          what: 'The array starts as all zeros, and only the values are copied in.',
          why: 'The bytes after each text are already 0, so there is no padding loop to write.' },
        { name: 'Little-endian with `to_le_bytes`',
          what: 'The id is always stored lowest byte first.',
          why: 'A fixed byte order means a minipg file reads the same on any machine. Most CPUs today are little-endian, so this order needs no byte swapping. Postgres uses the machine\'s own order, so its files cannot move between machine types.' },
        { name: 'A target slice as long as the text',
          what: '`bytes[NAME_OFFSET..NAME_OFFSET + name.len()]` is exactly as long as the text.',
          why: '`copy_from_slice` needs equal lengths. Copying into the whole 32-byte field would panic for any shorter name.' },
        { name: '`serialize` stands alone for now',
          what: '`serialize` is written and tested on its own.',
          why: 'Small steps keep failures easy to find. The length checks now exist in two places, `Table::insert` and `serialize`, and step 3 removes the ones in the table.' },
      ],
      hints: [
        'Add `pub mod row;` to `lib.rs`. In `row.rs` you need `use crate::error::DbError;` and `use crate::table::{EMAIL_MAX, NAME_MAX, Row};`.',
        'Check both lengths before touching any bytes: `row.name.as_bytes().len() > NAME_SIZE` means `return Err(DbError::ValueTooLong { max: NAME_MAX });`. Same for the email with 255.',
        'Start from `let mut bytes = [0u8; ROW_SIZE];`. Every byte is zero already, so the padding is free: you only copy the values in.',
        { code: rs`
let mut bytes = [0u8; ROW_SIZE];
bytes[ID_OFFSET..NAME_OFFSET].copy_from_slice(&row.id.to_le_bytes());
bytes[NAME_OFFSET..NAME_OFFSET + name.len()].copy_from_slice(name);
// the email goes at EMAIL_OFFSET, the same way
Ok(bytes)` },
      ],
      after: [
        'Look at what a short row costs now: `serialize` of `bob` is still 291 bytes. That is the price of being able to find any row by multiplying.',
      ],
    },
    {
      type: 'read', id: 'decoding', title: 'Reading the bytes back',
      blocks: [
        'Deserializing walks the same layout in reverse: take a slice for each field, turn it back into a value.',
        { svg: `<svg viewBox="0 0 640 180" role="img" aria-label="The bytes from offset 4 to 36 are sliced out, checked as UTF-8 to give alice followed by 27 NUL characters, then the trailing zeros are trimmed to give alice">
  <rect x="10" y="20" width="40" height="34" class="hot"/><text x="30" y="42" text-anchor="middle" class="mono">id</text>
  <rect x="50" y="20" width="200" height="34" class="ok"/><text x="150" y="42" text-anchor="middle" class="mono">a l i c e 00 00 ...</text>
  <rect x="250" y="20" width="380" height="34" class="lend"/><text x="440" y="42" text-anchor="middle" class="mono">email ...</text>
  <rect x="48" y="16" width="204" height="42" class="window"/>
  <path class="arrow-b" d="M150 58 V86"/><text x="160" y="78" class="lbl blue">&amp;bytes[4..36]: a 32-byte slice, no copy</text>
  <rect x="50" y="88" width="300" height="30" class="box"/><text x="60" y="108" class="mono">from_utf8: "alice" + 27 NULs</text>
  <path class="arrow" d="M200 118 V140"/>
  <rect x="50" y="142" width="300" height="30" class="ok"/><text x="60" y="162" class="mono">trim_end_matches: "alice"</text>
  <text x="380" y="108" class="lbl">fails if the bytes are not UTF-8</text>
  <text x="380" y="162" class="lbl">to_string(): the only copy</text>
</svg>`, caption: 'The slice and the `&str` borrow the row\'s bytes. Only the final String allocates.' },
        { code: rs`
fn main() {
    let field = [b'b', b'o', b'b', 0, 0, 0, 0, 0];
    let text = std::str::from_utf8(&field).unwrap();
    println!("{:?}", text);
    println!("{:?}", text.trim_end_matches('\0'));

    let broken = [0xff, 0x00];
    println!("0xff is UTF-8? {}", std::str::from_utf8(&broken).is_ok());

    let bytes = [0x02, 0x01, 0x00, 0x00, 9, 9];
    let id = i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    println!("id {id}");
}`, run: true },
        { terms: [
          ['`std::str::from_utf8(&[u8])`', '`from_utf8` checks that bytes are valid UTF-8 and gives a `&str` that borrows them, or an error. Nothing is copied.'],
          ['`trim_end_matches(\'\\0\')`', 'This gives a view of the text without the zero characters at its end.'],
          ['`\'\\0\'`', '`\'\\0\'` is the character with code 0, NUL. A zero byte is valid UTF-8 and decodes to it.'],
        ] },
        'Two things can be wrong with bytes that come from memory or a file. There can be the wrong number of them, or a text field can hold bytes that are not UTF-8. Files get damaged, so `deserialize` returns `Result`, with a new error variant, `DbError::Corrupt(String)`, whose message says what was wrong.',
        { philosophy: 'Errors are values. A database expects to meet corrupt bytes sometimes, and it reports them as an error. `deserialize` measures the slice before it indexes into it, so bad input can never make it panic.', title: 'Check stored bytes before using them' },
        { note: 'Zero padding has one small hole: a value that ends in a zero byte would lose it. Postgres refuses zero bytes in text altogether (`invalid byte sequence for encoding "UTF8": 0x00`), and nothing you type into minipg\'s prompt can contain one, so minipg accepts the hole.', title: 'The zero byte' },
      ],
    },
    {
      type: 'task', id: 't-deserialize', kind: 'build', title: 'Deserialize it back',
      focus: 'src/row.rs',
      blocks: [
        'Add `pub fn deserialize(bytes: &[u8]) -> Result<Row, DbError>` to `row.rs`, and the new error variant to `error.rs`:',
        { code: rs`
/// Stored bytes that do not make sense: a row or a file that was damaged.
Corrupt(String),`, file: 'src/error.rs' },
        { table: { head: ['Problem', 'Error, as Display shows it'], rows: [
          ['`bytes.len()` is not 291', '`row is 10 bytes, expected 291`'],
          ['the name is not UTF-8', '`column "name" is not valid UTF-8` (and `"email"` for the email)'],
        ] } },
        'Display for `Corrupt` shows only its message. Read `tests/row_deserialize.rs`: the main test is the round trip, `deserialize(serialize(row)) == row`, for normal rows and for edge cases.',
      ],
      newHere: [
        { name: '`fn round_trip(...)` in the tests', what: '`round_trip` serializes a row and deserializes the bytes. A correct pair gives back an equal row.' },
        { name: '`for original in [row(...), row(...)]`', what: 'This `for` loop runs over an array of values written in place. Each round takes one row.' },
        { name: '`-2147483648` and `2147483647`', what: 'These are the smallest and largest `i32` values. Edge cases like these find mistakes in byte handling.' },
        { name: '`bytes[4] = 0xff;`', what: 'This sets one byte of a mutable array. `0xff` can never appear in UTF-8, so the test uses it to make broken text.' },
        { name: '`buffer.extend_from_slice(...)`', what: '`extend_from_slice` appends a copy of every byte of a slice to the end of a `Vec`.' },
        { name: '`i32::from_le_bytes([b0, b1, b2, b3])`', what: '`from_le_bytes` builds an `i32` from an array of exactly 4 little-endian bytes (lesson 1.16).' },
        { name: '`from_utf8` and `trim_end_matches`', what: 'Both come from the reading above. `from_utf8` checks bytes and gives a `&str` or an error, and `trim_end_matches` drops a character repeated at the end.' },
      ],
      tests: { 'tests/row_deserialize.rs': ROW_DESERIALIZE_TESTS },
      solution: { 'src/error.rs': ERROR_2, 'src/row.rs': ROW_2 },
      why: [
        { name: '`deserialize` takes a slice',
          what: '`deserialize(bytes: &[u8])` accepts a slice of any length.',
          why: 'Bytes arrive as slices of a bigger buffer, and later of a file, so their length is only known at run time. A `&[u8; ROW_SIZE]` would need it at compile time. The function checks the length itself, and the test passes 10 bytes to make sure.' },
        { name: 'The length check first',
          what: 'A wrong length returns `Corrupt` before any indexing.',
          why: 'After the check, `bytes[0]` to `bytes[3]` and every field slice are in range, so nothing can panic. The message gives both numbers, which helps when a file is damaged.' },
        { name: 'One `Corrupt(String)` variant',
          what: 'Every kind of damaged data uses `Corrupt`, and Display shows its message alone.',
          why: 'Corruption is rare, and code can do little about it except report it. One variant with a clear message, in our own wording, is enough. Later parts use the same variant for bad files and pages.' },
        { name: '`from_le_bytes` with four indexes',
          what: '`[bytes[0], bytes[1], bytes[2], bytes[3]]` builds the 4-byte array by hand.',
          why: '`from_le_bytes` needs an array, and `bytes[0..4]` is a slice. `bytes[0..4].try_into().unwrap()` converts it too, but library code has no `unwrap`. After the length check, four indexes are safe and short.' },
        { name: 'A private `read_text` helper',
          what: '`read_text` checks UTF-8 and removes the padding, for both text fields.',
          why: 'The two fields need the same steps. The `column` argument puts the field\'s name in the error message.' },
        { name: '`from_utf8` refuses bad bytes',
          what: 'Invalid bytes give an error.',
          why: '`from_utf8_lossy` would replace bad bytes with a placeholder character and carry on, which hides damage. A database should report it.' },
        { name: '`trim_end_matches(\'\\0\')` then `.to_string()`',
          what: 'This drops the zero padding, then copies the text into an owned `String`.',
          why: 'The padding is not part of the value. The `Row` must own its text, because the bytes it came from belong to the table.' },
        { name: 'The round trip is the main test',
          what: '`deserialize(serialize(row))` must equal `row`.',
          why: 'It checks both functions against each other for any row, without spelling out every byte. The edge cases cover the largest values, full fields, multi-byte characters and empty text.' },
      ],
      hints: [
        'Add the variant and its Display arm first: `DbError::Corrupt(message) => write!(f, "{message}"),`. The compiler shows you the `match` that needs it.',
        'Check the length first and return early. After that check, indexing `bytes[0]` to `bytes[3]` cannot go out of bounds.',
        'Write a small private helper for the two text fields, so the UTF-8 check and the trimming are written once: `fn read_text(field: &[u8], column: &str) -> Result<String, DbError>`.',
        { code: rs`
fn read_text(field: &[u8], column: &str) -> Result<String, DbError> {
    let text = std::str::from_utf8(field)
        .map_err(|_| DbError::Corrupt(format!("column \"{column}\" is not valid UTF-8")))?;
    // drop the trailing zeros and make an owned String
}` },
        { code: rs`
let id = i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
let name = read_text(&bytes[NAME_OFFSET..EMAIL_OFFSET], "name")?;
// email: from EMAIL_OFFSET to ROW_SIZE` },
      ],
    },
    {
      type: 'read', id: 'buffer', title: 'The table as one buffer',
      blocks: [
        'With fixed-size rows, a whole table is one `Vec<u8>` with the rows stored back to back. A row\'s slot number is enough to find it.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="The Table struct on the stack holds a Vec of bytes pointing to one heap buffer. The buffer is divided into slots of 291 bytes: slot 0 alice from 0 to 291, slot 1 bob from 291 to 582. The next insert appends slot 2 at 582">
  <text x="10" y="18" class="lbl">stack</text>
  <rect x="10" y="28" width="160" height="54" rx="3" class="hot"/><text x="20" y="50" class="mono">table.data: Vec&lt;u8&gt;</text><text x="20" y="70" class="mono">ptr | len 582</text>
  <path class="arrow" d="M170 55 H198"/>
  <text x="200" y="18" class="lbl">heap: one buffer, 291 bytes per slot</text>
  <rect x="200" y="28" width="140" height="54" class="box"/><text x="210" y="50" class="mono">slot 0</text><text x="210" y="70" class="lbl">1 alice ...</text>
  <rect x="340" y="28" width="140" height="54" class="box"/><text x="350" y="50" class="mono">slot 1</text><text x="350" y="70" class="lbl">2 bob ...</text>
  <rect x="480" y="28" width="140" height="54" class="ghost"/><text x="490" y="50" class="mono">slot 2</text><text x="490" y="70" class="lbl">next insert</text>
  <text x="200" y="100" class="lbl">0</text><text x="332" y="100" class="lbl">291</text><text x="472" y="100" class="lbl">582</text><text x="606" y="100" class="lbl">873</text>
  <text x="10" y="140" class="lbl">insert: serialize, then extend_from_slice: 291 bytes appended</text>
  <text x="10" y="160" class="lbl">select: chunks_exact(291), deserialize each chunk</text>
  <text x="10" y="180" class="lbl">slot n is bytes n x 291 .. (n + 1) x 291</text>
</svg>`, caption: 'Next lesson, these exact bytes go into a file.' },
        '`chunks_exact(n)` walks a slice in pieces of exactly `n` bytes. Each piece is a `&[u8]` borrowed from the buffer: no copying until `deserialize` builds the Strings.',
        { code: rs`
fn main() {
    let data: Vec<u8> = (1..=9).collect();
    for chunk in data.chunks_exact(3) {
        println!("{chunk:?}");
    }
    let uneven: Vec<u8> = (1..=10).collect();
    println!("left over: {:?}", uneven.chunks_exact(3).remainder());
}`, run: true },
        { terms: [
          ['`(1..=9).collect()`', '`1..=9` counts from 1 to 9, both ends included. `collect` gathers the numbers into the `Vec<u8>`.'],
          ['`.remainder()`', '`.remainder()` gives the bytes at the end that did not fill a whole chunk.'],
        ] },
        '`chunks_exact` skips a partial chunk at the end without a word. Inside minipg that cannot happen, since only whole rows are ever appended. When the bytes come from a file in the next lesson, you will check the length yourself.',
        { mem: 'A select now **decodes**: every row\'s Strings are built fresh from the buffer, and the duplicate check decodes the whole table on every insert. That is more work than before, and it is what a real database does too: Postgres reads tuples out of pages every time, then turns them into values for the executor. Two things make it cheap in Postgres: the B-tree index, which avoids most scans (part 10), and comparing raw key bytes without building values.', title: 'Decoding has a cost' },
        { pg: 'Postgres\'s in-memory form of a tuple is also flat bytes: `heap_form_tuple` builds them from values and `heap_deform_tuple` takes them apart (`src/backend/access/common/heaptuple.c`). The executor carries tuples around in **slots** (`TupleTableSlot`) that decode columns lazily, only when a column is asked for.' },
      ],
    },
    {
      type: 'task', id: 't-buffer', kind: 'build', title: 'Store the table as one byte buffer',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\ninsert 1 carol c@x.io\nselect\n\\q\n',
      blocks: [
        'Replace the table\'s `Vec<Row>` with `data: Vec<u8>`, and change its methods:',
        { table: { head: ['Method', 'Now'], rows: [
          ['`insert(&mut self, row: Row) -> Result<(), DbError>`', '`row::serialize` (which checks the lengths), then the duplicate check, then append the bytes'],
          ['`rows(&self) -> Result<Vec<Row>, DbError>`', 'deserialize every 291-byte chunk into a Vec of new Rows, or return the first error'],
          ['`as_bytes(&self) -> &[u8]`', 'new: lends out the raw buffer, so tests (and the next lesson) can see the bytes'],
        ] } },
        'The executor needs a one-line change: `rows()` returns owned rows now, so `Rows(table.rows()?)` replaces the old `.to_vec()`.',
        { note: '`rows()` returns a `Result` now, so `tests/table.rs` and `tests/constraints.rs` are replaced with versions that call `.expect(...)` on it. They check the same behaviour as before.', title: 'Old tests, updated' },
      ],
      newHere: [
        { name: '`table.as_bytes()` in the tests', what: '`as_bytes` is a new method you write in this step. It lends the table\'s raw bytes.' },
        { name: '`bytes[..ROW_SIZE]` and `bytes[ROW_SIZE..]`', what: '`..ROW_SIZE` starts at 0, and `ROW_SIZE..` runs to the end. A range can leave out either end.' },
        { name: '`alice.clone()`', what: '`alice.clone()` makes a full copy of the row, from the derived `Clone`. The test keeps `alice` to compare with later.' },
        { name: '`use crate::row::{self, ROW_SIZE};`', what: 'This imports the module `row` and its constant `ROW_SIZE`, so you can write both `row::serialize` and `ROW_SIZE`.' },
        { name: '`chunks_exact(ROW_SIZE)`', what: '`chunks_exact(ROW_SIZE)` walks a slice in pieces of exactly `ROW_SIZE` bytes, as in the reading above.' },
        { name: 'Replaced test files', what: '`tests/table.rs` and `tests/constraints.rs` are new versions. They call `.expect(...)` on `rows()`, because it now returns a `Result`.' },
      ],
      tests: { 'tests/table.rs': TABLE_TESTS_6, 'tests/constraints.rs': CONSTRAINT_TESTS_6, 'tests/table_storage.rs': TABLE_STORAGE_TESTS },
      solution: { 'src/table.rs': TABLE_3, 'src/executor.rs': EXECUTOR_3 },
      why: [
        { name: 'The table stores bytes',
          what: '`data: Vec<u8>` keeps every row as its 291 bytes, back to back.',
          why: 'These are the bytes that will go into a file. With the table already in that form, the next lesson only writes the buffer out. One allocation also replaces three per row of the old `Vec<Row>`.' },
        { name: 'The order inside `insert`',
          what: '`insert` runs `serialize` first, then the duplicate check, then the append.',
          why: '`serialize` does the length checks and also produces the bytes, so the old checks in `insert` are gone. Checking lengths before the duplicate id keeps the order from lesson 5.1.' },
        { name: '`extend_from_slice` comes last',
          what: 'Bytes are added only after every check passed.',
          why: 'A refused row leaves no bytes behind. The test `a_refused_insert_adds_no_bytes` checks that.' },
        { name: 'The duplicate check decodes the whole table',
          what: '`self.rows()?` builds every row again on each insert.',
          why: 'It reuses code that already works. It is slow, because each insert decodes every row and allocates their strings. Part 10 replaces the scan with a B-tree index.' },
        { name: '`rows()` returns `Result<Vec<Row>, DbError>`',
          what: '`rows()` builds new rows from the bytes, and it can fail.',
          why: 'No `Row` values are stored any more, so there is nothing to lend as `&[Row]`. Decoding can meet corrupt bytes, so it returns a `Result`.' },
        { name: '`for bytes in self.data.chunks_exact(ROW_SIZE)`',
          what: 'The loop walks the buffer one slot at a time.',
          why: 'Each chunk is a borrowed slice, so nothing is copied until `deserialize` builds the strings. A partial chunk cannot occur, because only whole rows are appended.' },
        { name: '`?` inside the loop',
          what: 'The first corrupt row stops `rows()` and returns its error.',
          why: 'A half-decoded table is of no use to the caller. Stopping at the first error is the simple, honest answer.' },
        { name: '`as_bytes(&self) -> &[u8]`',
          what: '`as_bytes` lends the buffer without copying.',
          why: 'The tests check the slots byte by byte with it. The next lesson writes these bytes to a file.' },
        { name: '`Rows(table.rows()?)` in the executor',
          what: 'The rows are already owned, so `.to_vec()` is gone. `?` passes a decoding error up.',
          why: '`rows()` builds fresh rows for each call, so there is nothing to clone. The copy that `to_vec` made now happens inside the decoding.' },
        { name: '`Row` stays in `table.rs`',
          what: '`row.rs` imports `Row` from `table`, and `table` imports `row`.',
          why: 'Two modules in one crate can use each other. Keeping `Row` where it was means every earlier `use minipg::table::Row` still works.' },
      ],
      hints: [
        'In `table.rs`, `use crate::row::{self, ROW_SIZE};`. The `self` lets you write `row::serialize` while also importing the constant.',
        'The length checks now live in `row::serialize`, so `insert` starts with `let bytes = row::serialize(&row)?;`. Keep the same order as before: lengths first, then the duplicate id.',
        'The duplicate check can use your own `rows()`: `self.rows()?.iter().any(|existing| existing.id == row.id)`. Appending is `self.data.extend_from_slice(&bytes);`.',
        { code: rs`
pub fn rows(&self) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for bytes in self.data.chunks_exact(ROW_SIZE) {
        // deserialize, push, and pass any error up with ?
    }
    Ok(rows)
}` },
        'In `executor.rs`: `Statement::Select => Ok(QueryResult::Rows(table.rows()?)),`.',
      ],
      after: [
        'In the Run tab, minipg prints the same output as before. Underneath, the table is now one run of bytes that could be written to a file as is, which the next lesson does.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-layout', q: 'Draw minipg\'s row layout: each field with its offset and size.', draw: true,
          a: 'id at offset 0, 4 bytes, i32 little-endian. name at 4, 32 bytes, UTF-8 then zero padding. email at 36, 255 bytes, UTF-8 then zero padding. 291 bytes in all.' },
        { id: 'r-fixed', q: 'What does a fixed row size buy, and what does it cost?', a: 'Row n starts at n x 291, so finding it is arithmetic, and the next parts (pages, slots) stay simple. The cost is space: every row takes 291 bytes even when most of it is zero padding.' },
        { id: 'r-pg-tuple', q: 'How does Postgres store a row with a text column?', a: 'A heap tuple: a 23-byte header (xmin, xmax, ctid, flags, null bitmap) padded for alignment, then the columns. Fixed-size ones like integer are stored as their bytes. Text is a varlena, a 1- or 4-byte length header followed by the bytes. No padding to the column limit, so tuples vary in size.' },
        { id: 'r-corrupt', q: 'Why does `deserialize` return a `Result`, and what can go wrong?', a: 'The bytes may come from a damaged file, and a database must expect that. The slice can have the wrong length, or a text field can hold bytes that are not valid UTF-8. Both give `DbError::Corrupt` with a message.' },
      ],
    },
  ],
};
