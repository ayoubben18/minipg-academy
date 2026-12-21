const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// DEF
const DEF = {
  'src/catalog.rs': rs`
//! The catalog: which tables exist and what their columns are.
//! Postgres keeps this in its system tables pg_class and pg_attribute.

use crate::sql::ast::{ColumnDef, DataType};

/// A table's description: its name, and its columns in order.
#[derive(Debug, Clone, PartialEq)]
pub struct TableDef {
    pub name: String,
    pub columns: Vec<ColumnDef>,
}

impl TableDef {
    /// How many bytes one row takes: the sizes of the columns added up.
    pub fn row_size(&self) -> usize {
        self.columns.iter().map(|column| column_size(column.data_type)).sum()
    }

    /// The position of the column with this name, if there is one.
    pub fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|column| column.name == name)
    }

    /// The position of the primary key column, if the table has one.
    pub fn primary_key(&self) -> Option<usize> {
        self.columns.iter().position(|column| column.primary_key)
    }
}

/// How many bytes a value of this type takes in a row.
pub fn column_size(data_type: DataType) -> usize {
    match data_type {
        DataType::Integer => 4,
        DataType::Varchar(max) => max,
    }
}

/// The users table every new database starts with.
pub fn users() -> TableDef {
    TableDef {
        name: "users".to_string(),
        columns: vec![
            ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: true },
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(32), primary_key: false },
            ColumnDef { name: "email".to_string(), data_type: DataType::Varchar(255), primary_key: false },
        ],
    }
}
`,
  'src/lib.rs': rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod access;
pub mod catalog;
pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod repl;
pub mod row;
pub mod sql;
pub mod storage;
pub mod table;
`,
};
const DEF_TESTS = {
  'tests/catalog_def.rs': rs`
// p11-02 step 1: a table definition says what a table's rows look like.
use minipg::catalog::{self, TableDef};
use minipg::sql::ast::{ColumnDef, DataType};

fn column(name: &str, data_type: DataType) -> ColumnDef {
    ColumnDef { name: name.to_string(), data_type, primary_key: false }
}

#[test]
fn users_is_described_by_its_columns() {
    let users = catalog::users();
    assert_eq!(users.name, "users", "the table's name");
    let names: Vec<&str> = users.columns.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, ["id", "name", "email"], "the columns, in order");
    assert_eq!(users.columns[1].data_type, DataType::Varchar(32), "name is varchar(32)");
    assert_eq!(users.columns[2].data_type, DataType::Varchar(255), "email is varchar(255)");
}

#[test]
fn the_row_size_adds_up_the_columns() {
    assert_eq!(catalog::users().row_size(), 291, "users: 4 (integer) + 32 + 255 = 291 bytes, as before");
    let pets = TableDef { name: "pets".to_string(), columns: vec![column("name", DataType::Varchar(10)), column("age", DataType::Integer)] };
    assert_eq!(pets.row_size(), 14, "pets: 10 + 4 = 14 bytes");
    assert_eq!(catalog::column_size(DataType::Integer), 4, "an integer is an i32: 4 bytes");
    assert_eq!(catalog::column_size(DataType::Varchar(7)), 7, "varchar(7) takes 7 bytes, padded with zeros");
}

#[test]
fn columns_are_found_by_name() {
    let users = catalog::users();
    assert_eq!(users.column("email"), Some(2), "email is the third column, position 2");
    assert_eq!(users.column("age"), None, "users has no column age");
}

#[test]
fn the_primary_key_is_the_column_marked_so() {
    assert_eq!(catalog::users().primary_key(), Some(0), "id is the primary key of users");
    let pets = TableDef { name: "pets".to_string(), columns: vec![column("name", DataType::Varchar(10))] };
    assert_eq!(pets.primary_key(), None, "pets has no primary key");
}
`,
};

// ENCODE
const ENCODE = {
  'src/row.rs': rs`
//! The bytes of a row. Every row of the users table takes exactly ROW_SIZE bytes:
//!
//!   offset 0    id     4 bytes, i32 little-endian
//!   offset 4    name   32 bytes, UTF-8, zero-padded
//!   offset 36   email  255 bytes, UTF-8, zero-padded
//!   total       291 bytes

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Value};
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

/// Packs the values of a row into bytes, column after column, with the layout the columns give:
/// an integer is 4 bytes little-endian, a varchar(n) is n bytes of UTF-8 padded with zeros.
pub fn encode(values: &[Value], columns: &[ColumnDef]) -> Result<Vec<u8>, DbError> {
    if values.len() != columns.len() {
        return Err(DbError::Corrupt(format!("{} values for {} columns", values.len(), columns.len())));
    }
    let mut bytes = Vec::new();
    for (value, column) in values.iter().zip(columns) {
        match (column.data_type, value) {
            (DataType::Integer, Value::Integer(n)) => {
                let n = i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string()))?;
                bytes.extend_from_slice(&n.to_le_bytes());
            }
            (DataType::Varchar(max), Value::Text(text)) => {
                if text.len() > max {
                    return Err(DbError::ValueTooLong { max });
                }
                bytes.extend_from_slice(text.as_bytes());
                bytes.resize(bytes.len() + max - text.len(), 0); // the zero padding
            }
            _ => return Err(DbError::Corrupt(format!("column \"{}\" got a value of the wrong type", column.name))),
        }
    }
    Ok(bytes)
}
`,
};
const ENCODE_TESTS = {
  'tests/row_encode.rs': rs`
// p11-02 step 2: the columns decide a row's bytes. Any table, not only users.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::row;
use minipg::sql::ast::{ColumnDef, DataType, Value};

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

fn pets() -> TableDef {
    TableDef {
        name: "pets".to_string(),
        columns: vec![
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(10), primary_key: false },
            ColumnDef { name: "age".to_string(), data_type: DataType::Integer, primary_key: false },
        ],
    }
}

#[test]
fn a_users_row_keeps_its_291_byte_layout() {
    let bytes = row::encode(&[Value::Integer(258), text("alice"), text("alice@example.com")], &catalog::users().columns).expect("this row fits");
    assert_eq!(bytes.len(), 291, "4 + 32 + 255 bytes");
    assert_eq!(bytes[0..4], [0x02, 0x01, 0x00, 0x00], "id 258 at offset 0, little-endian");
    assert_eq!(&bytes[4..9], b"alice", "name at offset 4");
    assert!(bytes[9..36].iter().all(|&b| b == 0), "the rest of name's 32 bytes are zeros");
    assert_eq!(&bytes[36..53], b"alice@example.com", "email at offset 36");
    assert!(bytes[53..].iter().all(|&b| b == 0), "the rest of email's 255 bytes are zeros");
}

#[test]
fn another_table_gets_its_own_layout() {
    let bytes = row::encode(&[text("rex"), Value::Integer(3)], &pets().columns).expect("this row fits");
    let mut expected = b"rex".to_vec();
    expected.extend_from_slice(&[0; 7]); // varchar(10): 3 bytes of text, 7 of padding
    expected.extend_from_slice(&3i32.to_le_bytes()); // then the integer
    assert_eq!(bytes, expected, "pets rows are 14 bytes: name (10) then age (4)");
}

#[test]
fn text_longer_than_its_column_is_refused() {
    let err = row::encode(&[text("a name that is too long"), Value::Integer(3)], &pets().columns).expect_err("23 bytes do not fit in varchar(10)");
    assert!(matches!(err, DbError::ValueTooLong { max: 10 }), "expected ValueTooLong {{ max: 10 }}, got {err:?}");
}

#[test]
fn an_integer_must_fit_in_4_bytes() {
    let err = row::encode(&[text("rex"), Value::Integer(3_000_000_000)], &pets().columns).expect_err("3000000000 is too big for an i32");
    assert!(matches!(err, DbError::InvalidInteger(_)), "expected InvalidInteger, got {err:?}");
}

#[test]
fn values_must_match_the_columns() {
    let err = row::encode(&[Value::Integer(3), text("rex")], &pets().columns).expect_err("the values are in the wrong order");
    assert!(matches!(err, DbError::Corrupt(_)), "a value of the wrong type is an error, got {err:?}");
    let err = row::encode(&[text("rex")], &pets().columns).expect_err("one value for two columns");
    assert!(matches!(err, DbError::Corrupt(_)), "the wrong number of values is an error, got {err:?}");
}
`,
};

// DECODE
const DECODE = {
  'src/row.rs': rs`
//! The bytes of a row. Every row of the users table takes exactly ROW_SIZE bytes:
//!
//!   offset 0    id     4 bytes, i32 little-endian
//!   offset 4    name   32 bytes, UTF-8, zero-padded
//!   offset 36   email  255 bytes, UTF-8, zero-padded
//!   total       291 bytes

use crate::catalog;
use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Value};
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

/// Packs the values of a row into bytes, column after column, with the layout the columns give:
/// an integer is 4 bytes little-endian, a varchar(n) is n bytes of UTF-8 padded with zeros.
pub fn encode(values: &[Value], columns: &[ColumnDef]) -> Result<Vec<u8>, DbError> {
    if values.len() != columns.len() {
        return Err(DbError::Corrupt(format!("{} values for {} columns", values.len(), columns.len())));
    }
    let mut bytes = Vec::new();
    for (value, column) in values.iter().zip(columns) {
        match (column.data_type, value) {
            (DataType::Integer, Value::Integer(n)) => {
                let n = i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string()))?;
                bytes.extend_from_slice(&n.to_le_bytes());
            }
            (DataType::Varchar(max), Value::Text(text)) => {
                if text.len() > max {
                    return Err(DbError::ValueTooLong { max });
                }
                bytes.extend_from_slice(text.as_bytes());
                bytes.resize(bytes.len() + max - text.len(), 0); // the zero padding
            }
            _ => return Err(DbError::Corrupt(format!("column \"{}\" got a value of the wrong type", column.name))),
        }
    }
    Ok(bytes)
}

/// Unpacks the bytes of one row into its values, column after column.
/// The bytes come from memory or disk, so they are checked: the length must be the
/// row size, and text must be valid UTF-8.
pub fn decode(bytes: &[u8], columns: &[ColumnDef]) -> Result<Vec<Value>, DbError> {
    let size: usize = columns.iter().map(|column| catalog::column_size(column.data_type)).sum();
    if bytes.len() != size {
        return Err(DbError::Corrupt(format!("row is {} bytes, expected {size}", bytes.len())));
    }
    let mut values = Vec::new();
    let mut offset = 0;
    for column in columns {
        let end = offset + catalog::column_size(column.data_type);
        let field = &bytes[offset..end];
        values.push(match column.data_type {
            DataType::Integer => Value::Integer(i32::from_le_bytes([field[0], field[1], field[2], field[3]]) as i64),
            DataType::Varchar(_) => Value::Text(read_text(field, &column.name)?),
        });
        offset = end;
    }
    Ok(values)
}
`,
};
const DECODE_TESTS = {
  'tests/row_decode.rs': rs`
// p11-02 step 3: bytes become values again, using the same columns.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::row;
use minipg::sql::ast::{ColumnDef, DataType, Value};

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

fn pets() -> TableDef {
    TableDef {
        name: "pets".to_string(),
        columns: vec![
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(10), primary_key: false },
            ColumnDef { name: "age".to_string(), data_type: DataType::Integer, primary_key: false },
        ],
    }
}

/// Encodes, then decodes, and returns what came back.
fn round_trip(values: &[Value], table: &TableDef) -> Vec<Value> {
    let bytes = row::encode(values, &table.columns).expect("the test row should fit");
    row::decode(&bytes, &table.columns).expect("bytes made by encode should decode")
}

#[test]
fn rows_survive_the_round_trip() {
    for values in [
        vec![Value::Integer(1), text("alice"), text("alice@example.com")],
        vec![Value::Integer(-2147483648), text(""), text("")],
        vec![Value::Integer(2147483647), text(&"n".repeat(32)), text(&"e".repeat(255))],
        vec![Value::Integer(7), text("chlo\u{eb}"), text("\u{e9}t\u{e9}@example.com")],
    ] {
        assert_eq!(round_trip(&values, &catalog::users()), values, "this users row should come back unchanged");
    }
    let rex = vec![text("rex"), Value::Integer(3)];
    assert_eq!(round_trip(&rex, &pets()), rex, "a pets row comes back too");
}

#[test]
fn the_wrong_number_of_bytes_is_corrupt() {
    let err = row::decode(&[0u8; 10], &catalog::users().columns).expect_err("10 bytes are not a users row");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    assert_eq!(err.to_string(), "row is 10 bytes, expected 291", "the message says what was wrong");
}

#[test]
fn bytes_that_are_not_utf8_are_corrupt() {
    let mut bytes = [0u8; 14];
    bytes[0] = 0xff; // 0xff can never appear in UTF-8
    let err = row::decode(&bytes, &pets().columns).expect_err("0xff in the name is not text");
    assert_eq!(err.to_string(), "column \"name\" is not valid UTF-8", "the message names the column");
}
`,
};

// PAGE
const PAGE = {
  'src/storage/page.rs': rs`
//! A heap page: how rows sit inside one page. All rows of a table have the same size,
//! so slot s starts at byte 2 + s * row_size.
//!
//!   bytes 0..2      row count, u16 little-endian
//!   then            slot 0, slot 1, ... as many as fit; the bytes left over are unused
//!
//! A users row is 291 bytes, so a users page holds 14 rows and 20 unused bytes.

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The page header: just the number of rows in the page.
pub const HEADER_SIZE: usize = 2;

/// Where one row lives in the table: its page and its slot in that page.
/// Postgres calls this a tuple id (TID) and shows it as the ctid column.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RowId {
    pub page: usize,
    pub slot: usize,
}

/// How many rows of this size fit in one page.
pub fn rows_per_page(row_size: usize) -> usize {
    (PAGE_SIZE - HEADER_SIZE) / row_size
}

/// Where a slot starts inside the page.
pub fn slot_offset(slot: usize, row_size: usize) -> usize {
    HEADER_SIZE + slot * row_size
}

/// How many rows the page holds, read from its header.
pub fn row_count(page: &Page) -> usize {
    u16::from_le_bytes([page[0], page[1]]) as usize
}

/// The bytes of the row in one slot.
pub fn row_bytes(page: &Page, slot: usize, row_size: usize) -> Result<&[u8], DbError> {
    let start = slot_offset(slot, row_size);
    match page.get(start..start + row_size) {
        Some(bytes) => Ok(bytes),
        None => Err(DbError::Corrupt(format!("slot {slot} is outside the page"))),
    }
}

/// Puts a row's bytes in the next free slot and counts it in the header.
/// The row size is the length of bytes. Returns false, and changes nothing, if the page is full.
pub fn push_row(page: &mut Page, bytes: &[u8]) -> bool {
    let count = row_count(page);
    if count >= rows_per_page(bytes.len()) {
        return false;
    }
    let start = slot_offset(count, bytes.len());
    page[start..start + bytes.len()].copy_from_slice(bytes);
    page[0..HEADER_SIZE].copy_from_slice(&((count + 1) as u16).to_le_bytes());
    true
}
`,
  'src/table.rs': rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.
//! A B-tree index on id, in its own file, says where each row is.

use crate::access::btree::BTree;
use crate::error::DbError;
use crate::row;
use crate::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES, Stats};
use crate::storage::page::{self, RowId};
use crate::storage::pager::{Page, Pager};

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

/// The file that holds the index of the table stored at path.
pub fn index_path(path: &str) -> String {
    format!("{path}.idx")
}

/// The users table: pages of rows, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own. The index keeps the ids in order.
pub struct Table {
    pool: BufferPool,
    index: BTree,
}

impl Table {
    /// An empty table in memory.
    pub fn new() -> Table {
        let index = BTree::new(BufferPool::new(Pager::memory(), DEFAULT_FRAMES));
        Table { pool: BufferPool::new(Pager::memory(), DEFAULT_FRAMES), index }
    }

    /// The table stored in the file at path, and its index in the file at index_path(path).
    /// The files are created if they do not exist.
    pub fn open(path: &str) -> Result<Table, DbError> {
        Table::with_index(Pager::open(path)?, Pager::open(&index_path(path))?, DEFAULT_FRAMES)
    }

    /// The table on this pager, with a buffer pool of frames frames. Its index is in memory.
    pub fn from_pager(pager: Pager, frames: usize) -> Result<Table, DbError> {
        Table::with_index(pager, Pager::memory(), frames)
    }

    /// The table on one pager and its index on another, each with its own buffer pool.
    /// An index with no pages next to a heap with rows is built from the heap.
    fn with_index(heap: Pager, index: Pager, frames: usize) -> Result<Table, DbError> {
        let needs_build = index.page_count() == 0 && heap.page_count() > 0;
        let index = BTree::new(BufferPool::new(index, DEFAULT_FRAMES));
        let mut table = Table { pool: BufferPool::new(heap, frames), index };
        if needs_build {
            let mut cursor = table.scan();
            while let Some((place, row)) = cursor.next_row(&mut table)? {
                table.index.insert(row.id, place)?;
            }
        }
        Ok(table)
    }

    /// Adds a row, if it obeys the table's rules: strings fit their columns,
    /// and no other row has the same id. The change is in the buffer pool;
    /// it reaches the disk when the page is flushed.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.index.get(row.id)?.is_some() {
            return Err(DbError::DuplicateKey(row.id));
        }
        let place = self.push(&bytes)?;
        self.index.insert(row.id, place)
    }

    /// Puts a row's bytes into the last page if it has room, or else into a new page,
    /// and returns where the row went.
    fn push(&mut self, bytes: &[u8; row::ROW_SIZE]) -> Result<RowId, DbError> {
        let page_count = self.pool.page_count();
        if page_count > 0 {
            let frame = self.pool.fetch_page(page_count - 1)?;
            let slot = page::row_count(self.pool.page(frame));
            if slot < page::rows_per_page(row::ROW_SIZE) {
                page::push_row(self.pool.page_mut(frame), bytes);
                self.pool.unpin(frame);
                return Ok(RowId { page: page_count - 1, slot });
            }
            self.pool.unpin(frame);
        }
        let frame = self.pool.new_page()?;
        page::push_row(self.pool.page_mut(frame), bytes);
        self.pool.unpin(frame);
        Ok(RowId { page: page_count, slot: 0 })
    }

    /// The row with this id, found through the index, or None.
    pub fn get(&mut self, id: i32) -> Result<Option<Row>, DbError> {
        match self.index.get(id)? {
            Some(place) => Ok(Some(self.fetch(place)?)),
            None => Ok(None),
        }
    }

    /// The row at one place in the heap: one page fetch.
    pub fn fetch(&mut self, place: RowId) -> Result<Row, DbError> {
        let frame = self.pool.fetch_page(place.page)?;
        let row = page::row_bytes(self.pool.page(frame), place.slot, row::ROW_SIZE).and_then(row::deserialize);
        self.pool.unpin(frame);
        row
    }

    /// Every row, page by page, in the order they were inserted.
    pub fn rows(&mut self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        let mut cursor = self.scan();
        while let Some((_, row)) = cursor.next_row(self)? {
            rows.push(row);
        }
        Ok(rows)
    }

    /// A cursor at the start of the table. Call next_row on it to walk the rows.
    pub fn scan(&self) -> Cursor {
        Cursor { page_no: 0, rows: Vec::new(), slot: 0 }
    }

    /// The rows of one page: fetch it, decode it, unpin it.
    fn page_rows(&mut self, page_no: usize) -> Result<Vec<Row>, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let rows = decode_page(self.pool.page(frame));
        self.pool.unpin(frame); // unpin before ? can return early
        rows
    }

    /// What the buffer pool has done so far.
    pub fn stats(&self) -> Stats {
        self.pool.stats()
    }

    /// Writes every changed page of the table and its index to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.pool.flush_all()?;
        self.index.flush()
    }
}

/// Every row in a page, in slot order.
fn decode_page(page: &Page) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for slot in 0..page::row_count(page) {
        rows.push(row::deserialize(page::row_bytes(page, slot, row::ROW_SIZE)?)?);
    }
    Ok(rows)
}

/// A position in a scan of the table. It reads one page at a time
/// and hands out that page's rows one by one.
pub struct Cursor {
    /// The next page to read.
    page_no: usize,
    /// The rows of the page read last.
    rows: Vec<Row>,
    /// The next slot to hand out from rows.
    slot: usize,
}

impl Cursor {
    /// The next row and where it lives, or None at the end of the table.
    pub fn next_row(&mut self, table: &mut Table) -> Result<Option<(RowId, Row)>, DbError> {
        while self.slot >= self.rows.len() {
            if self.page_no >= table.pool.page_count() {
                return Ok(None);
            }
            self.rows = table.page_rows(self.page_no)?;
            self.page_no += 1;
            self.slot = 0;
        }
        let id = RowId { page: self.page_no - 1, slot: self.slot };
        let row = self.rows[self.slot].clone();
        self.slot += 1;
        Ok(Some((id, row)))
    }
}
`,
};
const PAGE_TESTS = {
  'tests/page.rs': rs`
// p8 step 3: the layout inside a page. A 2-byte header counts the rows; the slots follow.
// Updated in the p8 refactor: the module now lives at minipg::storage.
// Updated in p11-02: a page holds rows of any size. The functions take the row size,
// and they work on bytes: turning bytes into values is the row module's job.
use minipg::error::DbError;
use minipg::storage::page::{self, HEADER_SIZE};
use minipg::storage::pager::{PAGE_SIZE, Page};

#[test]
fn the_row_size_decides_how_many_rows_fit() {
    assert_eq!(HEADER_SIZE, 2, "the header is one u16: the row count");
    assert_eq!(page::rows_per_page(291), 14, "users rows: (4096 - 2) / 291 = 14, with 20 bytes left over");
    assert_eq!(page::rows_per_page(14), 292, "14-byte rows: (4096 - 2) / 14 = 292");
    assert_eq!(page::rows_per_page(4094), 1, "a row of 4094 bytes fills the page alone");
}

#[test]
fn slots_start_after_the_header() {
    assert_eq!(page::slot_offset(0, 291), 2, "slot 0 starts right after the 2-byte header");
    assert_eq!(page::slot_offset(1, 291), 293, "slot 1 starts 291 bytes later");
    assert_eq!(page::slot_offset(3, 14), 2 + 3 * 14, "with 14-byte rows, slot 3 starts at 44");
}

#[test]
fn an_empty_page_has_no_rows() {
    let page: Page = [0u8; PAGE_SIZE];
    assert_eq!(page::row_count(&page), 0, "a page of zeros has a row count of 0");
}

#[test]
fn pushed_rows_go_into_the_next_slot_and_are_counted() {
    let mut page: Page = [0u8; PAGE_SIZE];
    assert!(page::push_row(&mut page, &[1u8; 14]), "an empty page has room");
    assert!(page::push_row(&mut page, &[2u8; 14]), "so does a page with one row");
    assert_eq!(page[0..2], [2, 0], "the header holds the count, 2, as a little-endian u16");
    assert_eq!(page[16..30], [2u8; 14], "the second row is in slot 1, bytes 16..30");
    assert_eq!(page::row_bytes(&page, 0, 14).expect("slot 0 is inside the page"), &[1u8; 14], "slot 0 holds the first row");
}

#[test]
fn a_full_page_refuses_another_row() {
    let mut page: Page = [0u8; PAGE_SIZE];
    for n in 0..14 {
        assert!(page::push_row(&mut page, &[n as u8; 291]), "row {n} should fit");
    }
    let before = page;
    assert!(!page::push_row(&mut page, &[99u8; 291]), "the 15th row of 291 bytes does not fit");
    assert_eq!(page, before, "a refused push must not change the page");
}

#[test]
fn a_slot_outside_the_page_is_corrupt() {
    let page: Page = [0u8; PAGE_SIZE];
    let err = page::row_bytes(&page, 14, 291).expect_err("slot 14 would run past byte 4096");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}
`,
};

// ROWVALUES
const ROWVALUES = {
  'src/executor.rs': rs`
//! The executor: runs a parsed statement against the table and returns what happened.
//! It never prints. Turning results into text is the format module's job.

use crate::error::DbError;
use crate::sql::ast::{CompareOp, Expr, Projection, Statement, Value};
use crate::table::{Row, Table};

/// What a statement produced.
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    /// One row was inserted. psql shows the command tag INSERT 0 1.
    Inserted,
    /// The rows a select found, in table order.
    Rows(Vec<Row>),
}

/// Runs one statement against the users table, the only table until the catalog.
pub fn execute(statement: Statement, table: &mut Table) -> Result<QueryResult, DbError> {
    match statement {
        Statement::CreateTable { .. } => Err(DbError::FeatureNotSupported("CREATE TABLE is not supported yet".to_string())),
        Statement::Insert { table: name, values } => {
            check_table(&name)?;
            table.insert(row_from_values(&values)?)?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            check_table(&name)?;
            if projection != Projection::All {
                return Err(DbError::FeatureNotSupported("only SELECT * is supported yet".to_string()));
            }
            match filter {
                None => Ok(QueryResult::Rows(table.rows()?)),
                Some(filter) => match id_equals(&filter) {
                    Some(id) => Ok(QueryResult::Rows(table.get(id)?.into_iter().collect())),
                    None => Err(DbError::FeatureNotSupported("only WHERE id = <number> is supported yet".to_string())),
                },
            }
        }
    }
}

/// minipg has one table, users. Any other name is an error, as in Postgres.
fn check_table(name: &str) -> Result<(), DbError> {
    if name == "users" { Ok(()) } else { Err(DbError::UndefinedTable(name.to_string())) }
}

/// The id in a filter of the form id = <number>: the one filter the index can answer.
fn id_equals(filter: &Expr) -> Option<i32> {
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == "id" => i32::try_from(*n).ok(),
        _ => None,
    }
}

/// The users row made from an INSERT's values: id, name, email, in that order.
/// Like Postgres, a quoted number can fill an integer column, and a number can fill a text column.
pub fn row_from_values(values: &[Value]) -> Result<Row, DbError> {
    match values {
        [id, name, email] => Ok(vec![Value::Integer(to_integer(id)? as i64), Value::Text(to_text(name)), Value::Text(to_text(email))]),
        [] => Err(DbError::NotNull("id".to_string())),
        [_] => Err(DbError::NotNull("name".to_string())),
        [_, _] => Err(DbError::NotNull("email".to_string())),
        _ => Err(DbError::TooManyValues),
    }
}

/// A value for an integer column: 5 or '5'.
fn to_integer(value: &Value) -> Result<i32, DbError> {
    match value {
        Value::Integer(n) => i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string())),
        Value::Text(text) => text.trim().parse().map_err(|_| DbError::InvalidInteger(text.clone())),
    }
}

/// A value for a text column: 'alice', or 5 as the text 5.
fn to_text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(text) => text.clone(),
    }
}
`,
  'src/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
use crate::executor::QueryResult;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::Stats;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows(rows) => format_rows(rows),
    }
}

/// The names of the users table's columns, until the next step takes them from the table.
const COLUMNS: [&str; 3] = ["id", "name", "email"];

/// Rows as a psql table: a centred header, a rule, aligned values, a row count, a blank line.
pub fn format_rows(rows: &[Row]) -> String {
    let columns = COLUMNS;
    // A column is as wide as its widest value, and never narrower than its name.
    let mut widths: Vec<usize> = columns.iter().map(|name| name.chars().count()).collect();
    for row in rows {
        for (width, value) in widths.iter_mut().zip(row) {
            *width = (*width).max(text(value).chars().count());
        }
    }

    let header: Vec<String> = columns.iter().zip(&widths).map(|(name, &width)| center(name, width)).collect();
    let rule: Vec<String> = widths.iter().map(|width| "-".repeat(width + 2)).collect();
    let mut out = format!(" {} \n{}\n", header.join(" | "), rule.join("+"));
    for row in rows {
        let mut cells = Vec::new();
        for (i, (value, &width)) in row.iter().zip(&widths).enumerate() {
            // Numbers line up on the right, text on the left. The last column gets no padding.
            cells.push(match value {
                Value::Integer(n) => format!("{n:>width$}"),
                Value::Text(t) if i + 1 == widths.len() => t.clone(),
                Value::Text(t) => format!("{t:<width$}"),
            });
        }
        out.push_str(&format!(" {}\n", cells.join(" | ")));
    }
    let noun = if rows.len() == 1 { "row" } else { "rows" };
    out.push_str(&format!("({} {noun})\n\n", rows.len()));
    out
}

/// A value as psql shows it: a number in digits, text as it is.
fn text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(t) => t.clone(),
    }
}

/// Centres text in a field of the given width, like psql's headers. An odd space goes on the right.
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}

/// The buffer pool's counters, one per line, for \stats.
pub fn format_stats(stats: &Stats) -> String {
    format!(
        "frames: {}\nhits: {}\nmisses: {}\nevictions: {}\n",
        stats.frames, stats.hits, stats.misses, stats.evictions
    )
}

/// An error the way psql shows it: ERROR:, two spaces, the message. A syntax error also
/// shows the line of the statement where it is, and a caret (^) under the spot.
pub fn format_error(err: &DbError, sql: &str) -> String {
    let mut out = format!("ERROR:  {err}\n");
    if let Some(position) = err.position() {
        let line_start = sql[..position].rfind('\n').map_or(0, |i| i + 1);
        let line_end = sql[position..].find('\n').map_or(sql.len(), |i| position + i);
        let prefix = format!("LINE {}: ", sql[..position].matches('\n').count() + 1);
        let column = sql[line_start..position].chars().count(); // characters, like the widths in format_rows
        out.push_str(&format!("{prefix}{}\n", &sql[line_start..line_end]));
        out.push_str(&format!("{}^\n", " ".repeat(prefix.len() + column)));
    }
    out
}
`,
  'src/main.rs': rs`
use std::env;
use std::io;
use std::process;

use minipg::catalog;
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
        Some(path) => Table::open(&path, catalog::users())?,
        None => Table::new(catalog::users()),
    };
    let stdin = io::stdin();
    repl::run_with(table, stdin.lock(), io::stdout())
}
`,
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::catalog;
use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::sql::{lexer, parser};
use crate::table::Table;

/// Runs the REPL on an empty table in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Table::new(catalog::users()), input, output)
}

/// Runs the REPL on the given table, until \q or the end of the input,
/// then writes the table's changed pages to disk.
/// A statement ends at a semicolon, so it can take several lines, and a line can hold several.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run_with(mut table: Table, mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    let mut buffer = String::new(); // the statement typed so far, waiting for its semicolon
    loop {
        let prompt = if buffer.is_empty() { "minipg=> " } else { "minipg-> " };
        write!(output, "{prompt}")?;
        output.flush()?;

        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            // End of input. Like psql reading a file, run a last statement that has no semicolon.
            if !buffer.is_empty() {
                run_and_report(buffer.trim(), &mut table, &mut output)?;
            }
            break;
        }

        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('\\') {
            match meta::parse(line) {
                MetaCommand::Quit => break,
                MetaCommand::Help => write!(output, "{}", meta::HELP)?,
                MetaCommand::Stats => write!(output, "{}", format::format_stats(&table.stats()))?,
                MetaCommand::Unknown(name) => {
                    writeln!(output, "invalid command {name}")?;
                    writeln!(output, "Try \\? for help.")?;
                }
            }
            continue;
        }
        buffer.push_str(line);
        buffer.push('\n');
        while let Some(end) = lexer::statement_end(&buffer) {
            let statement: String = buffer.drain(..=end).collect();
            let sql = statement.trim();
            if sql != ";" {
                run_and_report(sql, &mut table, &mut output)?;
            }
        }
        if buffer.trim().is_empty() {
            buffer.clear();
        }
    }
    table.flush()
}

/// Runs one statement and prints its result, or its error. Only a failed write is returned.
fn run_and_report(sql: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    if let Err(err) = run_statement(sql, table, output) {
        write!(output, "{}", format::format_error(&err, sql))?;
    }
    Ok(())
}

/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, table)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`,
  'src/row.rs': rs`
//! The bytes of a row. The table's columns decide the layout: each column takes a fixed
//! number of bytes, one after the other. A users row (id integer, name varchar(32),
//! email varchar(255)) looks like this:
//!
//!   offset 0    id     4 bytes, i32 little-endian
//!   offset 4    name   32 bytes, UTF-8, zero-padded
//!   offset 36   email  255 bytes, UTF-8, zero-padded
//!   total       291 bytes

use crate::catalog;
use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Value};

/// Packs the values of a row into bytes, column after column, with the layout the columns give:
/// an integer is 4 bytes little-endian, a varchar(n) is n bytes of UTF-8 padded with zeros.
pub fn encode(values: &[Value], columns: &[ColumnDef]) -> Result<Vec<u8>, DbError> {
    if values.len() != columns.len() {
        return Err(DbError::Corrupt(format!("{} values for {} columns", values.len(), columns.len())));
    }
    let mut bytes = Vec::new();
    for (value, column) in values.iter().zip(columns) {
        match (column.data_type, value) {
            (DataType::Integer, Value::Integer(n)) => {
                let n = i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string()))?;
                bytes.extend_from_slice(&n.to_le_bytes());
            }
            (DataType::Varchar(max), Value::Text(text)) => {
                if text.len() > max {
                    return Err(DbError::ValueTooLong { max });
                }
                bytes.extend_from_slice(text.as_bytes());
                bytes.resize(bytes.len() + max - text.len(), 0); // the zero padding
            }
            _ => return Err(DbError::Corrupt(format!("column \"{}\" got a value of the wrong type", column.name))),
        }
    }
    Ok(bytes)
}

/// Unpacks the bytes of one row into its values, column after column.
/// The bytes come from memory or disk, so they are checked: the length must be the
/// row size, and text must be valid UTF-8.
pub fn decode(bytes: &[u8], columns: &[ColumnDef]) -> Result<Vec<Value>, DbError> {
    let size: usize = columns.iter().map(|column| catalog::column_size(column.data_type)).sum();
    if bytes.len() != size {
        return Err(DbError::Corrupt(format!("row is {} bytes, expected {size}", bytes.len())));
    }
    let mut values = Vec::new();
    let mut offset = 0;
    for column in columns {
        let end = offset + catalog::column_size(column.data_type);
        let field = &bytes[offset..end];
        values.push(match column.data_type {
            DataType::Integer => Value::Integer(i32::from_le_bytes([field[0], field[1], field[2], field[3]]) as i64),
            DataType::Varchar(_) => Value::Text(read_text(field, &column.name)?),
        });
        offset = end;
    }
    Ok(values)
}

/// Reads a zero-padded text field: its UTF-8 text, without the zeros at the end.
fn read_text(field: &[u8], column: &str) -> Result<String, DbError> {
    let text = std::str::from_utf8(field)
        .map_err(|_| DbError::Corrupt(format!("column \"{column}\" is not valid UTF-8")))?;
    Ok(text.trim_end_matches('\0').to_string())
}
`,
  'src/table.rs': rs`
//! A table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.
//! A B-tree index on the primary key, in its own file, says where each row is.

use crate::access::btree::BTree;
use crate::catalog::TableDef;
use crate::error::DbError;
use crate::row;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES, Stats};
use crate::storage::page::{self, RowId};
use crate::storage::pager::{Page, Pager};

/// One row: a value for each column, in the table's column order.
/// Postgres calls a row a tuple.
pub type Row = Vec<Value>;

/// The file that holds the index of the table stored at path.
pub fn index_path(path: &str) -> String {
    format!("{path}.idx")
}

/// A table: its definition, its pages of rows in the order they arrived,
/// and an index on its primary key.
/// Like a Postgres heap, the pages keep no order of their own. The index keeps the keys in order.
pub struct Table {
    def: TableDef,
    pool: BufferPool,
    index: BTree,
}

impl Table {
    /// An empty table in memory.
    pub fn new(def: TableDef) -> Table {
        let index = BTree::new(BufferPool::new(Pager::memory(), DEFAULT_FRAMES));
        Table { def, pool: BufferPool::new(Pager::memory(), DEFAULT_FRAMES), index }
    }

    /// The table stored in the file at path, and its index in the file at index_path(path).
    /// The files are created if they do not exist.
    pub fn open(path: &str, def: TableDef) -> Result<Table, DbError> {
        Table::with_index(def, Pager::open(path)?, Pager::open(&index_path(path))?, DEFAULT_FRAMES)
    }

    /// The table on this pager, with a buffer pool of frames frames. Its index is in memory.
    pub fn from_pager(pager: Pager, def: TableDef, frames: usize) -> Result<Table, DbError> {
        Table::with_index(def, pager, Pager::memory(), frames)
    }

    /// The table on one pager and its index on another, each with its own buffer pool.
    /// An index with no pages next to a heap with rows is built from the heap.
    fn with_index(def: TableDef, heap: Pager, index: Pager, frames: usize) -> Result<Table, DbError> {
        let needs_build = index.page_count() == 0 && heap.page_count() > 0;
        let index = BTree::new(BufferPool::new(index, DEFAULT_FRAMES));
        let mut table = Table { def, pool: BufferPool::new(heap, frames), index };
        if needs_build {
            let mut cursor = table.scan();
            while let Some((place, row)) = cursor.next_row(&mut table)? {
                if let Some(key) = table.key(&row) {
                    table.index.insert(key, place)?;
                }
            }
        }
        Ok(table)
    }

    /// The table's name and columns.
    pub fn def(&self) -> &TableDef {
        &self.def
    }

    /// The primary key of a row, or None if the table has no primary key.
    fn key(&self, row: &Row) -> Option<i32> {
        match row.get(self.def.primary_key()?) {
            Some(Value::Integer(n)) => i32::try_from(*n).ok(),
            _ => None,
        }
    }

    /// Adds a row, if it obeys the table's rules: the values fit their columns,
    /// and no other row has the same primary key. The change is in the buffer pool;
    /// it reaches the disk when the page is flushed.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::encode(&row, &self.def.columns)?; // checks the types and lengths
        let key = self.key(&row);
        if let Some(key) = key {
            if self.index.get(key)?.is_some() {
                return Err(DbError::DuplicateKey(key));
            }
        }
        let place = self.push(&bytes)?;
        if let Some(key) = key {
            self.index.insert(key, place)?;
        }
        Ok(())
    }

    /// Puts a row's bytes into the last page if it has room, or else into a new page,
    /// and returns where the row went.
    fn push(&mut self, bytes: &[u8]) -> Result<RowId, DbError> {
        let page_count = self.pool.page_count();
        if page_count > 0 {
            let frame = self.pool.fetch_page(page_count - 1)?;
            let slot = page::row_count(self.pool.page(frame));
            if slot < page::rows_per_page(bytes.len()) {
                page::push_row(self.pool.page_mut(frame), bytes);
                self.pool.unpin(frame);
                return Ok(RowId { page: page_count - 1, slot });
            }
            self.pool.unpin(frame);
        }
        let frame = self.pool.new_page()?;
        page::push_row(self.pool.page_mut(frame), bytes);
        self.pool.unpin(frame);
        Ok(RowId { page: page_count, slot: 0 })
    }

    /// The row with this primary key, found through the index, or None.
    pub fn get(&mut self, key: i32) -> Result<Option<Row>, DbError> {
        match self.index.get(key)? {
            Some(place) => Ok(Some(self.fetch(place)?)),
            None => Ok(None),
        }
    }

    /// The row at one place in the heap: one page fetch.
    pub fn fetch(&mut self, place: RowId) -> Result<Row, DbError> {
        let frame = self.pool.fetch_page(place.page)?;
        let bytes = page::row_bytes(self.pool.page(frame), place.slot, self.def.row_size());
        let row = bytes.and_then(|bytes| row::decode(bytes, &self.def.columns));
        self.pool.unpin(frame);
        row
    }

    /// Every row, page by page, in the order they were inserted.
    pub fn rows(&mut self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        let mut cursor = self.scan();
        while let Some((_, row)) = cursor.next_row(self)? {
            rows.push(row);
        }
        Ok(rows)
    }

    /// A cursor at the start of the table. Call next_row on it to walk the rows.
    pub fn scan(&self) -> Cursor {
        Cursor { page_no: 0, rows: Vec::new(), slot: 0 }
    }

    /// The rows of one page: fetch it, decode it, unpin it.
    fn page_rows(&mut self, page_no: usize) -> Result<Vec<Row>, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let rows = decode_page(self.pool.page(frame), &self.def);
        self.pool.unpin(frame); // unpin before ? can return early
        rows
    }

    /// What the buffer pool has done so far.
    pub fn stats(&self) -> Stats {
        self.pool.stats()
    }

    /// Writes every changed page of the table and its index to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.pool.flush_all()?;
        self.index.flush()
    }
}

/// Every row in a page, in slot order.
fn decode_page(page: &Page, def: &TableDef) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for slot in 0..page::row_count(page) {
        rows.push(row::decode(page::row_bytes(page, slot, def.row_size())?, &def.columns)?);
    }
    Ok(rows)
}

/// A position in a scan of the table. It reads one page at a time
/// and hands out that page's rows one by one.
pub struct Cursor {
    /// The next page to read.
    page_no: usize,
    /// The rows of the page read last.
    rows: Vec<Row>,
    /// The next slot to hand out from rows.
    slot: usize,
}

impl Cursor {
    /// The next row and where it lives, or None at the end of the table.
    pub fn next_row(&mut self, table: &mut Table) -> Result<Option<(RowId, Row)>, DbError> {
        while self.slot >= self.rows.len() {
            if self.page_no >= table.pool.page_count() {
                return Ok(None);
            }
            self.rows = table.page_rows(self.page_no)?;
            self.page_no += 1;
            self.slot = 0;
        }
        let id = RowId { page: self.page_no - 1, slot: self.slot };
        let row = self.rows[self.slot].clone();
        self.slot += 1;
        Ok(Some((id, row)))
    }
}
`,
};
const ROWVALUES_TESTS = {
  'tests/buffer_evict.rs': rs`
// p9 step 4: when every frame is taken, the pool evicts the least recently used unpinned page.
// Updated in p10-02: from_pager may build the index from the heap, which can fail, so it returns a Result.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
mod common;

use minipg::catalog;
use minipg::error::DbError;
use minipg::sql::ast::Value;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};
use minipg::table::Table;

/// A memory pager with pages pages, where every byte of page n is n.
fn pager_with_pages(pages: usize) -> Pager {
    let mut pager = Pager::memory();
    for n in 0..pages {
        pager.write_page(n, &[n as u8; PAGE_SIZE]).expect("the test pages should be written");
    }
    pager
}

/// Fetches a page and unpins it at once, the way a quick read does.
fn touch(pool: &mut BufferPool, page_no: usize) -> usize {
    let frame = pool.fetch_page(page_no).expect("the page should be fetched");
    pool.unpin(frame);
    frame
}

#[test]
fn the_least_recently_used_page_is_evicted() {
    let mut pool = BufferPool::new(pager_with_pages(3), 2);
    let frame_of_0 = touch(&mut pool, 0);
    let frame_of_1 = touch(&mut pool, 1);
    touch(&mut pool, 0); // page 0 is used again: now page 1 is the least recently used
    let frame_of_2 = touch(&mut pool, 2);
    assert_eq!(frame_of_2, frame_of_1, "page 2 should take the frame of page 1, the least recently used");
    assert_eq!(pool.page(frame_of_2), &[2u8; PAGE_SIZE], "and that frame now holds page 2's bytes");
    assert_eq!(touch(&mut pool, 0), frame_of_0, "page 0 was not evicted: it is still in its frame");
}

#[test]
fn a_pinned_page_is_never_evicted() {
    let mut pool = BufferPool::new(pager_with_pages(3), 2);
    let pinned = pool.fetch_page(0).expect("page 0 is fetched and stays pinned");
    let frame_of_1 = touch(&mut pool, 1);
    let frame_of_2 = touch(&mut pool, 2);
    assert_eq!(frame_of_2, frame_of_1, "page 0 is older, but pinned: page 1 must go instead");
    assert_eq!(pool.page(pinned), &[0u8; PAGE_SIZE], "the pinned frame still holds page 0");
}

#[test]
fn when_every_frame_is_pinned_there_is_no_room() {
    let mut pool = BufferPool::new(pager_with_pages(3), 2);
    pool.fetch_page(0).expect("page 0, pinned");
    pool.fetch_page(1).expect("page 1, pinned");
    let err = pool.fetch_page(2).expect_err("both frames are pinned");
    assert!(matches!(err, DbError::NoFreeBuffer), "expected DbError::NoFreeBuffer, got {err:?}");
}

#[test]
fn an_evicted_dirty_page_is_written_first() {
    let db = common::temp_db("evict-dirty");
    let mut pager = Pager::open(&db).expect("the file should open");
    for n in 0..2 {
        pager.write_page(n, &[0u8; PAGE_SIZE]).expect("the test pages should be written");
    }
    let mut pool = BufferPool::new(pager, 1);
    let frame = pool.fetch_page(0).expect("page 0");
    pool.page_mut(frame)[10] = 99;
    pool.unpin(frame);
    touch(&mut pool, 1); // one frame only: page 0 must be evicted, and it is dirty
    let bytes = std::fs::read(&db).expect("the file exists");
    assert_eq!(bytes[10], 99, "the change to page 0 must be written to the file before its frame is reused");
    assert_eq!(touch(&mut pool, 0), 0, "page 0 can be fetched again");
    assert_eq!(pool.page(0)[10], 99, "and it comes back from the file with the change");
}

#[test]
fn a_table_bigger_than_the_pool_still_works() {
    let mut table = Table::from_pager(Pager::memory(), catalog::users(), 1).expect("the table should open");
    for id in 1..=40 {
        table
            .insert(vec![Value::Integer(id), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))])
            .expect("each insert should work, even with one frame");
    }
    let rows = table.rows().expect("the rows should decode");
    assert_eq!(rows.len(), 40, "3 pages through 1 frame: every row should still be there");
    assert_eq!(rows[39][0], Value::Integer(40), "in order: the last row has id 40");
}
`,
  'tests/constraints.rs': rs`
// The table's rules, checked on insert.
// Updated in p6-01: rows() returns a Result now, so the tests call .expect on it.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a row is a Vec<Value>, a table is made from its definition (which holds the
// column limits).
mod common;

use minipg::catalog;
use minipg::error::DbError;
use minipg::sql::ast::{DataType, Value};
use minipg::table::{Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn the_column_limits_come_from_the_definition() {
    let table = Table::new(catalog::users());
    assert_eq!(table.def().columns[1].data_type, DataType::Varchar(32), "name is varchar(32)");
    assert_eq!(table.def().columns[2].data_type, DataType::Varchar(255), "email is varchar(255)");
}

#[test]
fn a_duplicate_id_is_rejected_and_nothing_is_added() {
    let mut table = Table::new(catalog::users());
    table.insert(row(1, "alice", "alice@example.com")).expect("the first insert should work");
    let err = table.insert(row(1, "bob", "bob@example.com")).expect_err("a second row with id 1 should be refused");
    assert!(matches!(err, DbError::DuplicateKey(1)), "expected DbError::DuplicateKey(1), got {err:?}");
    assert_eq!(table.rows().expect("the rows should decode").len(), 1, "a refused insert must not add a row");
}

#[test]
fn a_name_of_exactly_32_bytes_fits() {
    let mut table = Table::new(catalog::users());
    table.insert(row(1, &"a".repeat(32), "a@example.com")).expect("a 32-byte name is allowed");
}

#[test]
fn a_name_of_33_bytes_is_too_long() {
    let mut table = Table::new(catalog::users());
    let err = table.insert(row(1, &"a".repeat(33), "a@example.com")).expect_err("a 33-byte name should be refused");
    assert!(matches!(err, DbError::ValueTooLong { max: 32 }), "expected ValueTooLong {{ max: 32 }}, got {err:?}");
    assert!(table.rows().expect("the rows should decode").is_empty(), "a refused insert must not add a row");
}

#[test]
fn an_email_of_256_bytes_is_too_long() {
    let mut table = Table::new(catalog::users());
    let err = table.insert(row(1, "alice", &"e".repeat(256))).expect_err("a 256-byte email should be refused");
    assert!(matches!(err, DbError::ValueTooLong { max: 255 }), "expected ValueTooLong {{ max: 255 }}, got {err:?}");
}

#[test]
fn the_limit_counts_bytes_not_characters() {
    let mut table = Table::new(catalog::users());
    let name = "\u{e9}".repeat(17); // 17 characters, but each is 2 bytes in UTF-8: 34 bytes
    assert!(table.insert(row(1, &name, "a@example.com")).is_err(), "a name of 17 two-byte characters is 34 bytes, over the limit");
}

#[test]
fn a_duplicate_prints_like_postgres() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (1, 'bob', 'bob@example.com');\n");
    assert_eq!(
        out.stdout,
        "minipg=> INSERT 0 1\nminipg=> ERROR:  duplicate key value violates unique constraint \"users_pkey\"\nDETAIL:  Key (id)=(1) already exists.\nminipg=> ",
        "a duplicate id should print Postgres's two lines: the ERROR and the DETAIL"
    );
}

#[test]
fn a_long_name_prints_like_postgres() {
    let input = format!("INSERT INTO users VALUES (1, '{}', 'a@example.com');\n", "n".repeat(40));
    let out = common::run(&input);
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  value too long for type character varying(32)\nminipg=> ",
        "a name over 32 bytes should print Postgres's message"
    );
}
`,
  'tests/cursor.rs': rs`
// p10 step 1: a cursor walks the table one row at a time, and says where each row lives.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::storage::page::RowId;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

#[test]
fn a_cursor_on_an_empty_table_ends_at_once() {
    let mut table = Table::new(catalog::users());
    let mut cursor = table.scan();
    assert!(cursor.next_row(&mut table).expect("the scan should work").is_none(), "an empty table has no rows to hand out");
}

#[test]
fn a_cursor_hands_out_every_row_with_its_place() {
    let mut table = Table::new(catalog::users());
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    let mut cursor = table.scan();
    let mut seen = Vec::new();
    while let Some((place, found)) = cursor.next_row(&mut table).expect("the scan should work") {
        seen.push((place, found));
    }
    assert_eq!(seen.len(), 20, "the cursor should hand out all 20 rows");
    assert_eq!(seen[0], (RowId { page: 0, slot: 0 }, row(1)), "row 1 is in page 0, slot 0");
    assert_eq!(seen[13], (RowId { page: 0, slot: 13 }, row(14)), "row 14 is the last slot of page 0");
    assert_eq!(seen[14], (RowId { page: 1, slot: 0 }, row(15)), "row 15 starts page 1");
}

#[test]
fn a_scan_fetches_each_page_once() {
    let mut table = Table::new(catalog::users());
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work"); // 3 pages
    }
    let before = table.stats();
    let mut cursor = table.scan();
    while cursor.next_row(&mut table).expect("the scan should work").is_some() {}
    let after = table.stats();
    let fetches = (after.hits + after.misses) - (before.hits + before.misses);
    assert_eq!(fetches, 3, "30 rows in 3 pages: the cursor should fetch each page once, not once per row");
}
`,
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
use minipg::catalog;
use minipg::error::DbError;
use minipg::executor::{self, QueryResult};
use minipg::sql::ast::Value;
use minipg::sql::parser;
use minipg::table::{Row, Table};

/// Parses and runs one statement against the table.
fn run(table: &mut Table, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    executor::execute(statement, table)
}

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn insert_returns_inserted() {
    let mut table = Table::new(catalog::users());
    let result = run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    assert_eq!(result, QueryResult::Inserted, "an insert should return QueryResult::Inserted");
}

#[test]
fn select_returns_the_rows_as_data() {
    let mut table = Table::new(catalog::users());
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut table, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    let result = run(&mut table, "SELECT * FROM users").expect("the select should work");
    assert_eq!(
        result,
        QueryResult::Rows(vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]),
        "select should return QueryResult::Rows with every row, in order"
    );
}

#[test]
fn select_where_id_uses_the_index() {
    let mut table = Table::new(catalog::users());
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut table, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    assert_eq!(run(&mut table, "SELECT * FROM users WHERE id = 2").expect("the select should work"), QueryResult::Rows(vec![row(2, "bob", "bob@example.com")]), "only row 2");
    assert_eq!(run(&mut table, "SELECT * FROM users WHERE id = 3").expect("the select should work"), QueryResult::Rows(vec![]), "no row 3");
}

#[test]
fn a_refused_insert_returns_the_error() {
    let mut table = Table::new(catalog::users());
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    let err = run(&mut table, "INSERT INTO users VALUES (1, 'bob', 'bob@example.com')").expect_err("a duplicate id should be refused");
    assert!(matches!(err, DbError::DuplicateKey(1)), "expected DbError::DuplicateKey(1), got {err:?}");
}

#[test]
fn other_tables_do_not_exist() {
    let mut table = Table::new(catalog::users());
    let err = run(&mut table, "SELECT * FROM orders").expect_err("there is no table orders");
    assert_eq!(err.to_string(), "relation \"orders\" does not exist", "Postgres's message for an unknown table");
    let err = run(&mut table, "INSERT INTO orders VALUES (1)").expect_err("there is no table orders");
    assert!(matches!(err, DbError::UndefinedTable(_)), "expected DbError::UndefinedTable, got {err:?}");
}

#[test]
fn what_minipg_cannot_run_yet_is_an_error() {
    let mut table = Table::new(catalog::users());
    for sql in ["CREATE TABLE t (id int)", "SELECT name FROM users", "SELECT * FROM users WHERE name = 'bob'"] {
        let err = run(&mut table, sql).expect_err("this parses, but minipg cannot run it yet");
        assert!(matches!(err, DbError::FeatureNotSupported(_)), "{sql} should give DbError::FeatureNotSupported, got {err:?}");
    }
}
`,
  'tests/format.rs': rs`
// Step 3: formatting is a pure function in its own module. No REPL, no output stream:
// a QueryResult goes in, a String comes out.
// Updated in p11-02: a row is a Vec<Value>. Numbers are right-aligned, text left-aligned.
use minipg::executor::QueryResult;
use minipg::format;
use minipg::sql::ast::Value;

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

#[test]
fn an_insert_formats_as_its_command_tag() {
    assert_eq!(format::format_result(&QueryResult::Inserted), "INSERT 0 1\n", "Inserted should format as the command tag and a newline");
}

#[test]
fn rows_format_as_a_psql_table() {
    let result = QueryResult::Rows(vec![vec![Value::Integer(1), text("alice"), text("alice@example.com")]]);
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
`,
  'tests/persist_format.rs': rs`
// The database file's format.
// Updated in p8-01: pages of 4096 bytes. Each page: a u16 row count, then up to 14 rows of 291 bytes.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: rows are turned into bytes by row::encode with the users columns.
mod common;

use minipg::catalog;
use minipg::row;
use minipg::sql::ast::Value;

/// Inserts rows with ids 1..=n into a new database file and returns the file's bytes.
fn file_after_inserts(name: &str, n: usize) -> Vec<u8> {
    let db = common::temp_db(name);
    let mut input = String::new();
    for id in 1..=n {
        input.push_str(&format!("INSERT INTO users VALUES ({id}, 'user{id}', 'user{id}@example.com');\n"));
    }
    common::run_with_args(&[&db], &input);
    std::fs::read(&db).expect("the database file should exist")
}

#[test]
fn one_row_makes_one_page() {
    let bytes = file_after_inserts("format-one", 1);
    assert_eq!(bytes.len(), 4096, "one row should make a file of exactly one page");
    assert_eq!(bytes[0..2], [1, 0], "the page header says 1 row (u16 little-endian)");
    let user1 = [Value::Integer(1), Value::Text("user1".to_string()), Value::Text("user1@example.com".to_string())];
    assert_eq!(bytes[2..293], row::encode(&user1, &catalog::users().columns).expect("fits"), "slot 0 (bytes 2..293) holds the row");
    assert!(bytes[293..].iter().all(|&b| b == 0), "the rest of the page is zeros");
}

#[test]
fn the_fifteenth_row_starts_a_second_page() {
    let bytes = file_after_inserts("format-fifteen", 15);
    assert_eq!(bytes.len(), 2 * 4096, "15 rows need 2 pages: 14 fit in the first");
    assert_eq!(bytes[0..2], [14, 0], "page 0 is full: 14 rows");
    assert_eq!(bytes[4096..4098], [1, 0], "page 1 holds the 15th row");
    assert_eq!(bytes[4098..4102], 15i32.to_le_bytes(), "page 1, slot 0 starts with id 15");
}

#[test]
fn fourteen_rows_fill_exactly_one_page() {
    let bytes = file_after_inserts("format-fourteen", 14);
    assert_eq!(bytes.len(), 4096, "14 rows still fit in one page");
}
`,
  'tests/persist_load.rs': rs`
// On start, minipg loads the rows already in the file.
// Updated in p8-01: the file is made of 4096-byte pages now. The tests build one page by hand:
// a 2-byte row count, then the rows, 291 bytes each, then zeros up to 4096.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a row is a Vec<Value>, turned into bytes by row::encode with the users columns.
mod common;

use minipg::catalog;
use minipg::row;
use minipg::sql::ast::Value;
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

/// Writes a database file of one page holding these rows, the way minipg stores them.
fn write_db(path: &str, rows: &[Row]) {
    let mut page = vec![0u8; 4096];
    page[0..2].copy_from_slice(&(rows.len() as u16).to_le_bytes());
    for (slot, r) in rows.iter().enumerate() {
        let start = 2 + slot * 291;
        page[start..start + 291].copy_from_slice(&row::encode(r, &catalog::users().columns).expect("the test row should fit"));
    }
    std::fs::write(path, page).expect("could not write the test database");
}

#[test]
fn rows_in_the_file_are_there_at_start() {
    let db = common::temp_db("load-rows");
    write_db(&db, &[row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]);
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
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
    let out = common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'bob', 'bob@example.com');\n");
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
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
    assert_eq!(out.stdout, "", "minipg should refuse to start on a damaged file, not show a prompt");
    assert!(out.stderr.starts_with("minipg: "), "the problem should be reported on stderr. Got {:?}", out.stderr);
}
`,
  'tests/persist_sync.rs': rs`
// When are rows on disk?
// Updated in p9-01: changed pages wait in the buffer pool. An insert reaches the file when the
// table is flushed, which the REPL does when it ends (\q or end of input). Part 13's WAL will
// make each insert durable again, the way Postgres does it.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
mod common;

use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn alice() -> Row {
    vec![Value::Integer(1), Value::Text("alice".to_string()), Value::Text("alice@example.com".to_string())]
}

#[test]
fn a_row_is_in_the_file_after_flush() {
    let db = common::temp_db("sync-flush");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    table.insert(alice()).expect("the insert should work");
    table.flush().expect("flush should work");

    // The first table is still alive. A second one reads only what is really in the file.
    let rows = Table::open(&db, catalog::users()).expect("the database should open a second time").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "after flush, the row should be in the file");
    drop(table);
}

#[test]
fn quitting_flushes() {
    let db = common::temp_db("sync-quit");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n\\q\n");
    let rows = Table::open(&db, catalog::users()).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "\\q should write the changed pages before minipg exits");
}

#[test]
fn the_end_of_input_flushes() {
    let db = common::temp_db("sync-eof");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    let rows = Table::open(&db, catalog::users()).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "the end of input should also write the changed pages");
}
`,
  'tests/sql_values.rs': rs`
// p11 step 10: the values of an INSERT become a users row, with Postgres's rules and messages.
// Updated in p11-02: a row is a Vec<Value>.
use minipg::executor;
use minipg::sql::ast::Value;

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

fn error_for(values: &[Value]) -> String {
    executor::row_from_values(values).expect_err("these values should be refused").to_string()
}

#[test]
fn three_values_make_a_row() {
    assert_eq!(
        executor::row_from_values(&[Value::Integer(1), text("alice"), text("alice@example.com")]).expect("these values fit"),
        vec![Value::Integer(1), text("alice"), text("alice@example.com")],
        "id, name and email, in that order"
    );
}

#[test]
fn values_are_converted_like_postgres() {
    assert_eq!(
        executor::row_from_values(&[text("7"), Value::Integer(42), text("x@y.z")]).expect("these values can be converted"),
        vec![Value::Integer(7), text("42"), text("x@y.z")],
        "'7' fills the integer column, and 42 fills a text column as \"42\""
    );
}

#[test]
fn a_value_that_is_not_an_integer_is_refused() {
    assert_eq!(error_for(&[text("seven"), text("a"), text("b")]), "invalid input syntax for type integer: \"seven\"", "'seven' is not an integer");
    assert_eq!(error_for(&[Value::Integer(3_000_000_000), text("a"), text("b")]), "invalid input syntax for type integer: \"3000000000\"", "3000000000 does not fit in an i32");
}

#[test]
fn too_many_or_too_few_values() {
    assert_eq!(error_for(&[Value::Integer(1), text("a"), text("b"), text("c")]), "INSERT has more expressions than target columns", "users has 3 columns, not 4");
    assert_eq!(
        error_for(&[Value::Integer(1), text("a")]),
        "null value in column \"email\" of relation \"users\" violates not-null constraint",
        "a missing email would be NULL, and minipg has no NULL"
    );
}
`,
  'tests/table.rs': rs`
// Row and Table, as a library. These tests do not start minipg; they use the table directly.
// Updated in p6-01: rows are decoded from bytes now, so rows() returns a Result.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn a_new_table_is_empty() {
    let rows = Table::new(catalog::users()).rows().expect("an empty table should decode");
    assert!(rows.is_empty(), "Table::new(catalog::users()) should have no rows");
}

#[test]
fn inserted_rows_come_back_in_order() {
    let mut table = Table::new(catalog::users());
    table.insert(row(1, "alice", "alice@example.com")).expect("the first insert should work");
    table.insert(row(2, "bob", "bob@example.com")).expect("the second insert should work");
    assert_eq!(
        table.rows().expect("the rows should decode"),
        vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")],
        "rows() should return every inserted row, in the order they were inserted"
    );
}
`,
  'tests/table_any.rs': rs`
// p11-02 step 5: a table is made from its definition, and its rows have that table's columns.
use minipg::catalog::TableDef;
use minipg::error::DbError;
use minipg::sql::ast::{ColumnDef, DataType, Value};
use minipg::table::Table;

fn column(name: &str, data_type: DataType, primary_key: bool) -> ColumnDef {
    ColumnDef { name: name.to_string(), data_type, primary_key }
}

/// pets (name varchar(10), age integer): no primary key.
fn pets() -> TableDef {
    TableDef { name: "pets".to_string(), columns: vec![column("name", DataType::Varchar(10), false), column("age", DataType::Integer, false)] }
}

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

#[test]
fn a_table_keeps_rows_of_its_own_shape() {
    let mut table = Table::new(pets());
    assert_eq!(table.def().name, "pets", "the table knows its definition");
    table.insert(vec![text("rex"), Value::Integer(3)]).expect("a pets row fits");
    table.insert(vec![text("rex"), Value::Integer(5)]).expect("pets has no primary key, so the same name twice is fine");
    assert_eq!(table.rows().expect("the rows decode"), vec![vec![text("rex"), Value::Integer(3)], vec![text("rex"), Value::Integer(5)]], "both rows, in order");
}

#[test]
fn a_row_must_fit_the_columns() {
    let mut table = Table::new(pets());
    let err = table.insert(vec![text("a very long name"), Value::Integer(3)]).expect_err("16 bytes do not fit in varchar(10)");
    assert!(matches!(err, DbError::ValueTooLong { max: 10 }), "expected ValueTooLong {{ max: 10 }}, got {err:?}");
    assert!(table.rows().expect("the rows decode").is_empty(), "a refused row is not added");
}
`,
  'tests/table_index.rs': rs`
// p10-02 step 6: the table keeps a B-tree index on id, in its own file, and finds rows through it.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
mod common;

use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::table::{self, Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

#[test]
fn get_finds_a_row_by_id() {
    let mut table = Table::new(catalog::users());
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work");
    }
    assert_eq!(table.get(17).expect("get should work"), Some(row(17)), "row 17 is found through the index");
    assert_eq!(table.get(99).expect("get should work"), None, "there is no row 99");
}

#[test]
fn get_reads_one_heap_page() {
    let mut table = Table::new(catalog::users());
    for id in 1..=100 {
        table.insert(row(id)).expect("each insert should work"); // 8 heap pages
    }
    let before = table.stats();
    table.get(50).expect("get should work");
    let after = table.stats();
    let fetches = (after.hits + after.misses) - (before.hits + before.misses);
    assert_eq!(fetches, 1, "the index says where row 50 is, so only its heap page is fetched, not all 8");
}

#[test]
fn the_index_has_its_own_file() {
    let db = common::temp_db("index-file");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    for id in [3, 1, 2] {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    let bytes = std::fs::read(table::index_path(&db)).expect("the index file should exist next to the table");
    assert_eq!(table::index_path("users.db"), "users.db.idx", "the index file is the table's path plus .idx");
    assert_eq!(bytes.len(), 4096, "3 keys fit in one leaf: one page");
    assert_eq!(bytes[0], 1, "page 0 is a leaf (type 1)");
    assert_eq!(bytes[1..3], [3, 0], "holding 3 keys");
    assert_eq!(bytes[3..7], 1i32.to_le_bytes(), "the first key is 1: the leaf is sorted");
}

#[test]
fn the_index_survives_a_restart() {
    let db = common::temp_db("index-restart");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    let mut table = Table::open(&db, catalog::users()).expect("the database should open again");
    assert_eq!(table.get(20).expect("get should work"), Some(row(20)), "the index file still knows where row 20 is");
}
`,
  'tests/table_pages.rs': rs`
// p8 step 5: the table keeps its rows in pages, through the pager.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

#[test]
fn rows_across_several_pages_come_back_in_order() {
    let mut table = Table::new(catalog::users());
    for id in 1..=40 {
        table.insert(row(id)).expect("each insert should work");
    }
    let rows = table.rows().expect("the rows should decode");
    assert_eq!(rows.len(), 40, "40 rows go in, spread over 3 pages (14 + 14 + 12)");
    assert_eq!(rows[0], row(1), "the first row comes first");
    assert_eq!(rows[14], row(15), "row 15 is the first row of page 1");
    assert_eq!(rows[39], row(40), "the last row comes last");
}

#[test]
fn duplicates_are_found_on_any_page() {
    let mut table = Table::new(catalog::users());
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    assert!(table.insert(row(3)).is_err(), "id 3 is on page 0: a duplicate");
    assert!(table.insert(row(17)).is_err(), "id 17 is on page 1: a duplicate");
    assert_eq!(table.rows().expect("the rows should decode").len(), 20, "refused rows are not added");
}
`,
  'tests/table_pool.rs': rs`
// p9 step 3: the table reads and changes its pages through the buffer pool.
// Updated in p10-02: from_pager may build the index from the heap, which can fail, so it returns a Result.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
mod common;

use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::storage::pager::Pager;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

#[test]
fn a_table_can_choose_its_pool_size() {
    let mut table = Table::from_pager(Pager::memory(), catalog::users(), 8).expect("the table should open");
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work");
    }
    let rows = table.rows().expect("the rows should decode");
    assert_eq!(rows.len(), 30, "30 rows in 3 pages, with room for 8 pages in the pool");
    assert_eq!(rows[29], row(30), "in insertion order");
}

#[test]
fn a_flushed_table_reopens_with_its_rows() {
    let path = common::temp_db("table-pool-reopen");
    let mut table = Table::from_pager(Pager::open(&path).expect("the file should open"), catalog::users(), 8).expect("the table should open");
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    let rows = Table::open(&path, catalog::users()).expect("the file should open again").rows().expect("the rows should decode");
    assert_eq!(rows.len(), 20, "every row should be in the file after flush");
}
`,
  'tests/table_unique.rs': rs`
// p10-02 step 7: the index checks for duplicate ids, and a missing index is built from the heap.
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition: Table::new(catalog::users()).
mod common;

use minipg::catalog;
use minipg::error::DbError;
use minipg::sql::ast::Value;
use minipg::storage::pager::Pager;
use minipg::table::{self, Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

#[test]
fn a_duplicate_check_reads_no_heap_pages() {
    let mut table = Table::new(catalog::users());
    for id in 1..=100 {
        table.insert(row(id)).expect("each insert should work"); // 8 heap pages
    }
    let before = table.stats();
    let err = table.insert(row(42)).expect_err("42 is already there");
    assert!(matches!(err, DbError::DuplicateKey(42)), "expected DbError::DuplicateKey(42), got {err:?}");
    let after = table.stats();
    assert_eq!(
        (after.hits + after.misses) - (before.hits + before.misses),
        0,
        "the index answers alone: the duplicate check should fetch no heap page (the old scan fetched all 8)"
    );
}

#[test]
fn a_missing_index_file_is_built_from_the_heap() {
    let db = common::temp_db("index-rebuild");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    std::fs::remove_file(table::index_path(&db)).expect("the index file should exist");

    let mut table = Table::open(&db, catalog::users()).expect("the database should open without its index");
    assert_eq!(table.get(25).expect("get should work"), Some(row(25)), "the new index knows row 25");
    assert!(table.insert(row(7)).is_err(), "the new index knows id 7 is taken");
}

#[test]
fn from_pager_indexes_the_rows_already_there() {
    let db = common::temp_db("index-from-pager");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    table.insert(row(1)).expect("the insert should work");
    table.flush().expect("flush should work");
    drop(table);

    let pager = Pager::open(&db).expect("the file should open");
    let mut table = Table::from_pager(pager, catalog::users(), 8).expect("the table should open");
    assert_eq!(table.get(1).expect("get should work"), Some(row(1)), "the memory index was built from the file's rows");
}
`,
};
const ROWVALUES_REMOVE_TESTS = ["tests/row_deserialize.rs","tests/row_serialize.rs"];

// ANYTABLE
const ANYTABLE = {
  'src/error.rs': rs`
//! DbError: the one error type for all of minipg.

use std::fmt;
use std::io;

/// Everything that can go wrong in minipg.
/// Display gives the message Postgres would print after "ERROR:  ".
#[derive(Debug)]
pub enum DbError {
    /// A token that does not fit the grammar, and the byte where it starts.
    SyntaxError { near: String, position: usize },
    /// The statement ended before it was complete. The position is the end of the statement.
    UnexpectedEnd { position: usize },
    /// A string literal with no closing quote: the text from the opening quote on, and where it starts.
    UnterminatedString { text: String, position: usize },
    /// A value that should be an integer is not one.
    InvalidInteger(String),
    /// Reading input or writing output failed.
    Io(io::Error),
    /// The B-tree already holds this key.
    DuplicateKey(i32),
    /// A row with this primary key already exists in the table.
    UniqueViolation { table: String, column: String, key: i32 },
    /// A text value is longer than its column allows.
    ValueTooLong { max: usize },
    /// Stored bytes that do not make sense: a row or a file that was damaged.
    Corrupt(String),
    /// Every frame of the buffer pool holds a pinned page: there is nowhere to put another.
    NoFreeBuffer,
    /// A table name that minipg does not know.
    UndefinedTable(String),
    /// Valid SQL that minipg cannot run yet. Holds the whole message.
    FeatureNotSupported(String),
    /// An INSERT gave more values than the table has columns.
    TooManyValues,
    /// An INSERT gave no value for this column, and the column cannot be empty.
    NotNull(String),
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError { near, .. } => write!(f, "syntax error at or near \"{near}\""),
            DbError::UnexpectedEnd { .. } => write!(f, "syntax error at end of input"),
            DbError::UnterminatedString { text, .. } => write!(f, "unterminated quoted string at or near \"{text}\""),
            DbError::InvalidInteger(text) => {
                write!(f, "invalid input syntax for type integer: \"{text}\"")
            }
            DbError::Io(err) => write!(f, "could not read or write: {err}"),
            DbError::DuplicateKey(key) => write!(f, "key {key} is already in the index"),
            DbError::UniqueViolation { table, column, key } => write!(
                f,
                "duplicate key value violates unique constraint \"{table}_pkey\"\nDETAIL:  Key ({column})=({key}) already exists."
            ),
            DbError::ValueTooLong { max } => {
                write!(f, "value too long for type character varying({max})")
            }
            DbError::Corrupt(message) => write!(f, "{message}"),
            DbError::NoFreeBuffer => write!(f, "no unpinned buffers available"),
            DbError::UndefinedTable(name) => write!(f, "relation \"{name}\" does not exist"),
            DbError::FeatureNotSupported(message) => write!(f, "{message}"),
            DbError::TooManyValues => write!(f, "INSERT has more expressions than target columns"),
            DbError::NotNull(column) => write!(
                f,
                "null value in column \"{column}\" of relation \"users\" violates not-null constraint"
            ),
        }
    }
}

impl DbError {
    /// Where in the statement the error is, as a byte offset, if it is a syntax error.
    pub fn position(&self) -> Option<usize> {
        match self {
            DbError::SyntaxError { position, .. }
            | DbError::UnexpectedEnd { position }
            | DbError::UnterminatedString { position, .. } => Some(*position),
            _ => None,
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
`,
  'src/executor.rs': rs`
//! The executor: runs a parsed statement against the table and returns what happened.
//! It never prints. Turning results into text is the format module's job.

use crate::error::DbError;
use crate::sql::ast::{CompareOp, Expr, Projection, Statement, Value};
use crate::table::{Row, Table};

/// What a statement produced.
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    /// One row was inserted. psql shows the command tag INSERT 0 1.
    Inserted,
    /// The rows a select found, in table order, and the names of their columns.
    Rows { columns: Vec<String>, rows: Vec<Row> },
}

/// Runs one statement against the table. It is the only table there is, for now.
pub fn execute(statement: Statement, table: &mut Table) -> Result<QueryResult, DbError> {
    match statement {
        Statement::CreateTable { .. } => Err(DbError::FeatureNotSupported("CREATE TABLE is not supported yet".to_string())),
        Statement::Insert { table: name, values } => {
            check_table(&name, table)?;
            table.insert(row_from_values(&values)?)?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            check_table(&name, table)?;
            if projection != Projection::All {
                return Err(DbError::FeatureNotSupported("only SELECT * is supported yet".to_string()));
            }
            let rows = match filter {
                None => table.rows()?,
                Some(filter) => match id_equals(&filter) {
                    Some(id) => table.get(id)?.into_iter().collect(),
                    None => return Err(DbError::FeatureNotSupported("only WHERE id = <number> is supported yet".to_string())),
                },
            };
            let columns = table.def().columns.iter().map(|column| column.name.clone()).collect();
            Ok(QueryResult::Rows { columns, rows })
        }
    }
}

/// minipg has one table. Any other name is an error, as in Postgres.
fn check_table(name: &str, table: &Table) -> Result<(), DbError> {
    if name == table.def().name { Ok(()) } else { Err(DbError::UndefinedTable(name.to_string())) }
}

/// The id in a filter of the form id = <number>: the one filter the index can answer.
fn id_equals(filter: &Expr) -> Option<i32> {
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == "id" => i32::try_from(*n).ok(),
        _ => None,
    }
}

/// The users row made from an INSERT's values: id, name, email, in that order.
/// Like Postgres, a quoted number can fill an integer column, and a number can fill a text column.
pub fn row_from_values(values: &[Value]) -> Result<Row, DbError> {
    match values {
        [id, name, email] => Ok(vec![Value::Integer(to_integer(id)? as i64), Value::Text(to_text(name)), Value::Text(to_text(email))]),
        [] => Err(DbError::NotNull("id".to_string())),
        [_] => Err(DbError::NotNull("name".to_string())),
        [_, _] => Err(DbError::NotNull("email".to_string())),
        _ => Err(DbError::TooManyValues),
    }
}

/// A value for an integer column: 5 or '5'.
fn to_integer(value: &Value) -> Result<i32, DbError> {
    match value {
        Value::Integer(n) => i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string())),
        Value::Text(text) => text.trim().parse().map_err(|_| DbError::InvalidInteger(text.clone())),
    }
}

/// A value for a text column: 'alice', or 5 as the text 5.
fn to_text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(text) => text.clone(),
    }
}
`,
  'src/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
use crate::executor::QueryResult;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::Stats;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows { columns, rows } => format_rows(columns, rows),
    }
}

/// Rows as a psql table: a centred header, a rule, aligned values, a row count, a blank line.
pub fn format_rows(columns: &[String], rows: &[Row]) -> String {
    // A column is as wide as its widest value, and never narrower than its name.
    let mut widths: Vec<usize> = columns.iter().map(|name| name.chars().count()).collect();
    for row in rows {
        for (width, value) in widths.iter_mut().zip(row) {
            *width = (*width).max(text(value).chars().count());
        }
    }

    let header: Vec<String> = columns.iter().zip(&widths).map(|(name, &width)| center(name, width)).collect();
    let rule: Vec<String> = widths.iter().map(|width| "-".repeat(width + 2)).collect();
    let mut out = format!(" {} \n{}\n", header.join(" | "), rule.join("+"));
    for row in rows {
        let mut cells = Vec::new();
        for (i, (value, &width)) in row.iter().zip(&widths).enumerate() {
            // Numbers line up on the right, text on the left. The last column gets no padding.
            cells.push(match value {
                Value::Integer(n) => format!("{n:>width$}"),
                Value::Text(t) if i + 1 == widths.len() => t.clone(),
                Value::Text(t) => format!("{t:<width$}"),
            });
        }
        out.push_str(&format!(" {}\n", cells.join(" | ")));
    }
    let noun = if rows.len() == 1 { "row" } else { "rows" };
    out.push_str(&format!("({} {noun})\n\n", rows.len()));
    out
}

/// A value as psql shows it: a number in digits, text as it is.
fn text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(t) => t.clone(),
    }
}

/// Centres text in a field of the given width, like psql's headers. An odd space goes on the right.
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}

/// The buffer pool's counters, one per line, for \stats.
pub fn format_stats(stats: &Stats) -> String {
    format!(
        "frames: {}\nhits: {}\nmisses: {}\nevictions: {}\n",
        stats.frames, stats.hits, stats.misses, stats.evictions
    )
}

/// An error the way psql shows it: ERROR:, two spaces, the message. A syntax error also
/// shows the line of the statement where it is, and a caret (^) under the spot.
pub fn format_error(err: &DbError, sql: &str) -> String {
    let mut out = format!("ERROR:  {err}\n");
    if let Some(position) = err.position() {
        let line_start = sql[..position].rfind('\n').map_or(0, |i| i + 1);
        let line_end = sql[position..].find('\n').map_or(sql.len(), |i| position + i);
        let prefix = format!("LINE {}: ", sql[..position].matches('\n').count() + 1);
        let column = sql[line_start..position].chars().count(); // characters, like the widths in format_rows
        out.push_str(&format!("{prefix}{}\n", &sql[line_start..line_end]));
        out.push_str(&format!("{}^\n", " ".repeat(prefix.len() + column)));
    }
    out
}
`,
  'src/table.rs': rs`
//! A table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.
//! A B-tree index on the primary key, in its own file, says where each row is.
//! A table without a primary key keeps its empty index in memory, so it has no index file.

use crate::access::btree::BTree;
use crate::catalog::TableDef;
use crate::error::DbError;
use crate::row;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES, Stats};
use crate::storage::page::{self, RowId};
use crate::storage::pager::{Page, Pager};

/// One row: a value for each column, in the table's column order.
/// Postgres calls a row a tuple.
pub type Row = Vec<Value>;

/// The file that holds the index of the table stored at path.
pub fn index_path(path: &str) -> String {
    format!("{path}.idx")
}

/// A table: its definition, its pages of rows in the order they arrived,
/// and an index on its primary key.
/// Like a Postgres heap, the pages keep no order of their own. The index keeps the keys in order.
pub struct Table {
    def: TableDef,
    pool: BufferPool,
    index: BTree,
}

impl Table {
    /// An empty table in memory.
    pub fn new(def: TableDef) -> Table {
        let index = BTree::new(BufferPool::new(Pager::memory(), DEFAULT_FRAMES));
        Table { def, pool: BufferPool::new(Pager::memory(), DEFAULT_FRAMES), index }
    }

    /// The table stored in the file at path, and its index in the file at index_path(path).
    /// The files are created if they do not exist.
    pub fn open(path: &str, def: TableDef) -> Result<Table, DbError> {
        let index = match def.primary_key() {
            Some(_) => Pager::open(&index_path(path))?,
            None => Pager::memory(), // never used, so it needs no file
        };
        Table::with_index(def, Pager::open(path)?, index, DEFAULT_FRAMES)
    }

    /// The table on this pager, with a buffer pool of frames frames. Its index is in memory.
    pub fn from_pager(pager: Pager, def: TableDef, frames: usize) -> Result<Table, DbError> {
        Table::with_index(def, pager, Pager::memory(), frames)
    }

    /// The table on one pager and its index on another, each with its own buffer pool.
    /// An index with no pages next to a heap with rows is built from the heap.
    fn with_index(def: TableDef, heap: Pager, index: Pager, frames: usize) -> Result<Table, DbError> {
        let needs_build = index.page_count() == 0 && heap.page_count() > 0;
        let index = BTree::new(BufferPool::new(index, DEFAULT_FRAMES));
        let mut table = Table { def, pool: BufferPool::new(heap, frames), index };
        if needs_build {
            let mut cursor = table.scan();
            while let Some((place, row)) = cursor.next_row(&mut table)? {
                if let Some(key) = table.key(&row) {
                    table.index.insert(key, place)?;
                }
            }
        }
        Ok(table)
    }

    /// The table's name and columns.
    pub fn def(&self) -> &TableDef {
        &self.def
    }

    /// The primary key of a row, or None if the table has no primary key.
    fn key(&self, row: &Row) -> Option<i32> {
        match row.get(self.def.primary_key()?) {
            Some(Value::Integer(n)) => i32::try_from(*n).ok(),
            _ => None,
        }
    }

    /// Adds a row, if it obeys the table's rules: the values fit their columns,
    /// and no other row has the same primary key. The change is in the buffer pool;
    /// it reaches the disk when the page is flushed.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::encode(&row, &self.def.columns)?; // checks the types and lengths
        let key = self.key(&row);
        if let Some(key) = key {
            if self.index.get(key)?.is_some() {
                return Err(self.unique_violation(key));
            }
        }
        let place = self.push(&bytes)?;
        if let Some(key) = key {
            self.index.insert(key, place)?;
        }
        Ok(())
    }

    /// The error for a second row with this key. Postgres names the constraint <table>_pkey.
    fn unique_violation(&self, key: i32) -> DbError {
        let column = match self.def.primary_key() {
            Some(i) => self.def.columns[i].name.clone(),
            None => String::new(),
        };
        DbError::UniqueViolation { table: self.def.name.clone(), column, key }
    }

    /// Puts a row's bytes into the last page if it has room, or else into a new page,
    /// and returns where the row went.
    fn push(&mut self, bytes: &[u8]) -> Result<RowId, DbError> {
        let page_count = self.pool.page_count();
        if page_count > 0 {
            let frame = self.pool.fetch_page(page_count - 1)?;
            let slot = page::row_count(self.pool.page(frame));
            if slot < page::rows_per_page(bytes.len()) {
                page::push_row(self.pool.page_mut(frame), bytes);
                self.pool.unpin(frame);
                return Ok(RowId { page: page_count - 1, slot });
            }
            self.pool.unpin(frame);
        }
        let frame = self.pool.new_page()?;
        page::push_row(self.pool.page_mut(frame), bytes);
        self.pool.unpin(frame);
        Ok(RowId { page: page_count, slot: 0 })
    }

    /// The row with this primary key, found through the index, or None.
    pub fn get(&mut self, key: i32) -> Result<Option<Row>, DbError> {
        match self.index.get(key)? {
            Some(place) => Ok(Some(self.fetch(place)?)),
            None => Ok(None),
        }
    }

    /// The row at one place in the heap: one page fetch.
    pub fn fetch(&mut self, place: RowId) -> Result<Row, DbError> {
        let frame = self.pool.fetch_page(place.page)?;
        let bytes = page::row_bytes(self.pool.page(frame), place.slot, self.def.row_size());
        let row = bytes.and_then(|bytes| row::decode(bytes, &self.def.columns));
        self.pool.unpin(frame);
        row
    }

    /// Every row, page by page, in the order they were inserted.
    pub fn rows(&mut self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        let mut cursor = self.scan();
        while let Some((_, row)) = cursor.next_row(self)? {
            rows.push(row);
        }
        Ok(rows)
    }

    /// A cursor at the start of the table. Call next_row on it to walk the rows.
    pub fn scan(&self) -> Cursor {
        Cursor { page_no: 0, rows: Vec::new(), slot: 0 }
    }

    /// The rows of one page: fetch it, decode it, unpin it.
    fn page_rows(&mut self, page_no: usize) -> Result<Vec<Row>, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let rows = decode_page(self.pool.page(frame), &self.def);
        self.pool.unpin(frame); // unpin before ? can return early
        rows
    }

    /// What the buffer pool has done so far.
    pub fn stats(&self) -> Stats {
        self.pool.stats()
    }

    /// Writes every changed page of the table and its index to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.pool.flush_all()?;
        self.index.flush()
    }
}

/// Every row in a page, in slot order.
fn decode_page(page: &Page, def: &TableDef) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for slot in 0..page::row_count(page) {
        rows.push(row::decode(page::row_bytes(page, slot, def.row_size())?, &def.columns)?);
    }
    Ok(rows)
}

/// A position in a scan of the table. It reads one page at a time
/// and hands out that page's rows one by one.
pub struct Cursor {
    /// The next page to read.
    page_no: usize,
    /// The rows of the page read last.
    rows: Vec<Row>,
    /// The next slot to hand out from rows.
    slot: usize,
}

impl Cursor {
    /// The next row and where it lives, or None at the end of the table.
    pub fn next_row(&mut self, table: &mut Table) -> Result<Option<(RowId, Row)>, DbError> {
        while self.slot >= self.rows.len() {
            if self.page_no >= table.pool.page_count() {
                return Ok(None);
            }
            self.rows = table.page_rows(self.page_no)?;
            self.page_no += 1;
            self.slot = 0;
        }
        let id = RowId { page: self.page_no - 1, slot: self.slot };
        let row = self.rows[self.slot].clone();
        self.slot += 1;
        Ok(Some((id, row)))
    }
}
`,
};
const ANYTABLE_TESTS = {
  'tests/constraints.rs': rs`
// The table's rules, checked on insert.
// Updated in p6-01: rows() returns a Result now, so the tests call .expect on it.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a row is a Vec<Value>, a table is made from its definition (which holds the
// column limits), and a duplicate key is DbError::UniqueViolation.
mod common;

use minipg::catalog;
use minipg::error::DbError;
use minipg::sql::ast::{DataType, Value};
use minipg::table::{Row, Table};

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn the_column_limits_come_from_the_definition() {
    let table = Table::new(catalog::users());
    assert_eq!(table.def().columns[1].data_type, DataType::Varchar(32), "name is varchar(32)");
    assert_eq!(table.def().columns[2].data_type, DataType::Varchar(255), "email is varchar(255)");
}

#[test]
fn a_duplicate_id_is_rejected_and_nothing_is_added() {
    let mut table = Table::new(catalog::users());
    table.insert(row(1, "alice", "alice@example.com")).expect("the first insert should work");
    let err = table.insert(row(1, "bob", "bob@example.com")).expect_err("a second row with id 1 should be refused");
    assert!(matches!(err, DbError::UniqueViolation { key: 1, .. }), "expected DbError::UniqueViolation for key 1, got {err:?}");
    assert_eq!(table.rows().expect("the rows should decode").len(), 1, "a refused insert must not add a row");
}

#[test]
fn a_name_of_exactly_32_bytes_fits() {
    let mut table = Table::new(catalog::users());
    table.insert(row(1, &"a".repeat(32), "a@example.com")).expect("a 32-byte name is allowed");
}

#[test]
fn a_name_of_33_bytes_is_too_long() {
    let mut table = Table::new(catalog::users());
    let err = table.insert(row(1, &"a".repeat(33), "a@example.com")).expect_err("a 33-byte name should be refused");
    assert!(matches!(err, DbError::ValueTooLong { max: 32 }), "expected ValueTooLong {{ max: 32 }}, got {err:?}");
    assert!(table.rows().expect("the rows should decode").is_empty(), "a refused insert must not add a row");
}

#[test]
fn an_email_of_256_bytes_is_too_long() {
    let mut table = Table::new(catalog::users());
    let err = table.insert(row(1, "alice", &"e".repeat(256))).expect_err("a 256-byte email should be refused");
    assert!(matches!(err, DbError::ValueTooLong { max: 255 }), "expected ValueTooLong {{ max: 255 }}, got {err:?}");
}

#[test]
fn the_limit_counts_bytes_not_characters() {
    let mut table = Table::new(catalog::users());
    let name = "\u{e9}".repeat(17); // 17 characters, but each is 2 bytes in UTF-8: 34 bytes
    assert!(table.insert(row(1, &name, "a@example.com")).is_err(), "a name of 17 two-byte characters is 34 bytes, over the limit");
}

#[test]
fn a_duplicate_prints_like_postgres() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (1, 'bob', 'bob@example.com');\n");
    assert_eq!(
        out.stdout,
        "minipg=> INSERT 0 1\nminipg=> ERROR:  duplicate key value violates unique constraint \"users_pkey\"\nDETAIL:  Key (id)=(1) already exists.\nminipg=> ",
        "a duplicate id should print Postgres's two lines: the ERROR and the DETAIL"
    );
}

#[test]
fn a_long_name_prints_like_postgres() {
    let input = format!("INSERT INTO users VALUES (1, '{}', 'a@example.com');\n", "n".repeat(40));
    let out = common::run(&input);
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  value too long for type character varying(32)\nminipg=> ",
        "a name over 32 bytes should print Postgres's message"
    );
}
`,
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
// Updated in p11-02: a row is a Vec<Value>, a table is made from its definition, Rows carries the
// column names, and a duplicate key is DbError::UniqueViolation.
use minipg::catalog;
use minipg::error::DbError;
use minipg::executor::{self, QueryResult};
use minipg::sql::ast::Value;
use minipg::sql::parser;
use minipg::table::{Row, Table};

/// Parses and runs one statement against the table.
fn run(table: &mut Table, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    executor::execute(statement, table)
}

/// What a select on users returns: the column names and the rows.
fn users_rows(rows: Vec<Row>) -> QueryResult {
    QueryResult::Rows { columns: vec!["id".to_string(), "name".to_string(), "email".to_string()], rows }
}

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn insert_returns_inserted() {
    let mut table = Table::new(catalog::users());
    let result = run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    assert_eq!(result, QueryResult::Inserted, "an insert should return QueryResult::Inserted");
}

#[test]
fn select_returns_the_rows_as_data() {
    let mut table = Table::new(catalog::users());
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut table, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    let result = run(&mut table, "SELECT * FROM users").expect("the select should work");
    assert_eq!(
        result,
        users_rows(vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]),
        "select should return QueryResult::Rows with the column names and every row, in order"
    );
}

#[test]
fn select_where_id_uses_the_index() {
    let mut table = Table::new(catalog::users());
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut table, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    assert_eq!(run(&mut table, "SELECT * FROM users WHERE id = 2").expect("the select should work"), users_rows(vec![row(2, "bob", "bob@example.com")]), "only row 2");
    assert_eq!(run(&mut table, "SELECT * FROM users WHERE id = 3").expect("the select should work"), users_rows(vec![]), "no row 3");
}

#[test]
fn a_refused_insert_returns_the_error() {
    let mut table = Table::new(catalog::users());
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    let err = run(&mut table, "INSERT INTO users VALUES (1, 'bob', 'bob@example.com')").expect_err("a duplicate id should be refused");
    assert!(matches!(err, DbError::UniqueViolation { key: 1, .. }), "expected DbError::UniqueViolation for key 1, got {err:?}");
}

#[test]
fn other_tables_do_not_exist() {
    let mut table = Table::new(catalog::users());
    let err = run(&mut table, "SELECT * FROM orders").expect_err("there is no table orders");
    assert_eq!(err.to_string(), "relation \"orders\" does not exist", "Postgres's message for an unknown table");
    let err = run(&mut table, "INSERT INTO orders VALUES (1)").expect_err("there is no table orders");
    assert!(matches!(err, DbError::UndefinedTable(_)), "expected DbError::UndefinedTable, got {err:?}");
}

#[test]
fn what_minipg_cannot_run_yet_is_an_error() {
    let mut table = Table::new(catalog::users());
    for sql in ["CREATE TABLE t (id int)", "SELECT name FROM users", "SELECT * FROM users WHERE name = 'bob'"] {
        let err = run(&mut table, sql).expect_err("this parses, but minipg cannot run it yet");
        assert!(matches!(err, DbError::FeatureNotSupported(_)), "{sql} should give DbError::FeatureNotSupported, got {err:?}");
    }
}
`,
  'tests/format.rs': rs`
// Step 3: formatting is a pure function in its own module. No REPL, no output stream:
// a QueryResult goes in, a String comes out.
// Updated in p11-02: rows are lists of values, and the column names come with them,
// so any table can be printed.
use minipg::executor::QueryResult;
use minipg::format;
use minipg::sql::ast::Value;

fn names(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| name.to_string()).collect()
}

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

#[test]
fn an_insert_formats_as_its_command_tag() {
    assert_eq!(format::format_result(&QueryResult::Inserted), "INSERT 0 1\n", "Inserted should format as the command tag and a newline");
}

#[test]
fn rows_format_as_a_psql_table() {
    let result = QueryResult::Rows { columns: names(&["id", "name", "email"]), rows: vec![vec![Value::Integer(1), text("alice"), text("alice@example.com")]] };
    assert_eq!(
        format::format_result(&result),
        " id | name  |       email       \n----+-------+-------------------\n  1 | alice | alice@example.com\n(1 row)\n\n",
        "one row: header, rule, the row, (1 row), and a blank line"
    );
}

#[test]
fn no_rows_still_show_the_header() {
    assert_eq!(
        format::format_rows(&names(&["id", "name", "email"]), &[]),
        " id | name | email \n----+------+-------\n(0 rows)\n\n",
        "format_rows with no rows gives the header, the rule and (0 rows)"
    );
}

#[test]
fn any_columns_can_be_printed() {
    let rows = vec![vec![text("rex"), Value::Integer(3)], vec![text("felix"), Value::Integer(12)]];
    assert_eq!(
        format::format_rows(&names(&["name", "age"]), &rows),
        " name  | age \n-------+-----\n rex   |   3\n felix |  12\n(2 rows)\n\n",
        "text is left-aligned and numbers right-aligned, wherever the column is"
    );
}
`,
  'tests/table_names.rs': rs`
// p11-02 step 6: any table works, and errors use its names: <table>_pkey and the key column.
// A table without a primary key has no index file.
mod common;

use minipg::catalog::TableDef;
use minipg::error::DbError;
use minipg::sql::ast::{ColumnDef, DataType, Value};
use minipg::table::{self, Table};

fn column(name: &str, data_type: DataType, primary_key: bool) -> ColumnDef {
    ColumnDef { name: name.to_string(), data_type, primary_key }
}

/// books (title varchar(20), isbn integer primary key): the key is the second column.
fn books() -> TableDef {
    TableDef { name: "books".to_string(), columns: vec![column("title", DataType::Varchar(20), false), column("isbn", DataType::Integer, true)] }
}

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

#[test]
fn the_primary_key_can_be_any_integer_column() {
    let mut table = Table::new(books());
    table.insert(vec![text("Dune"), Value::Integer(7)]).expect("the first book");
    let err = table.insert(vec![text("Emma"), Value::Integer(7)]).expect_err("isbn 7 is taken");
    assert!(matches!(err, DbError::UniqueViolation { key: 7, .. }), "expected UniqueViolation for key 7, got {err:?}");
    assert_eq!(
        err.to_string(),
        "duplicate key value violates unique constraint \"books_pkey\"\nDETAIL:  Key (isbn)=(7) already exists.",
        "Postgres names the constraint <table>_pkey and the key column in the DETAIL line"
    );
    assert_eq!(table.get(7).expect("get works"), Some(vec![text("Dune"), Value::Integer(7)]), "the index finds the book by its isbn");
}

#[test]
fn a_table_without_a_primary_key_has_no_index_file() {
    let pets = TableDef { name: "pets".to_string(), columns: vec![column("name", DataType::Varchar(10), false)] };
    let db = common::temp_db("names-no-index");
    let mut table = Table::open(&db, pets).expect("the table opens");
    table.insert(vec![text("rex")]).expect("a pets row fits");
    table.flush().expect("flush works");
    assert_eq!(std::fs::read(&db).expect("the heap file exists").len(), 4096, "one page of rows");
    assert!(!std::path::Path::new(&table::index_path(&db)).exists(), "no primary key, so no .idx file");
}
`,
  'tests/table_unique.rs': rs`
// p10-02 step 7: the index checks for duplicate ids, and a missing index is built from the heap.
// Updated in p11-02: a row is a Vec<Value>, a table is made from its definition, and a duplicate
// key is DbError::UniqueViolation.
mod common;

use minipg::catalog;
use minipg::error::DbError;
use minipg::sql::ast::Value;
use minipg::storage::pager::Pager;
use minipg::table::{self, Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

#[test]
fn a_duplicate_check_reads_no_heap_pages() {
    let mut table = Table::new(catalog::users());
    for id in 1..=100 {
        table.insert(row(id)).expect("each insert should work"); // 8 heap pages
    }
    let before = table.stats();
    let err = table.insert(row(42)).expect_err("42 is already there");
    assert!(matches!(err, DbError::UniqueViolation { key: 42, .. }), "expected DbError::UniqueViolation for key 42, got {err:?}");
    let after = table.stats();
    assert_eq!(
        (after.hits + after.misses) - (before.hits + before.misses),
        0,
        "the index answers alone: the duplicate check should fetch no heap page (the old scan fetched all 8)"
    );
}

#[test]
fn a_missing_index_file_is_built_from_the_heap() {
    let db = common::temp_db("index-rebuild");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    std::fs::remove_file(table::index_path(&db)).expect("the index file should exist");

    let mut table = Table::open(&db, catalog::users()).expect("the database should open without its index");
    assert_eq!(table.get(25).expect("get should work"), Some(row(25)), "the new index knows row 25");
    assert!(table.insert(row(7)).is_err(), "the new index knows id 7 is taken");
}

#[test]
fn from_pager_indexes_the_rows_already_there() {
    let db = common::temp_db("index-from-pager");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    table.insert(row(1)).expect("the insert should work");
    table.flush().expect("flush should work");
    drop(table);

    let pager = Pager::open(&db).expect("the file should open");
    let mut table = Table::from_pager(pager, catalog::users(), 8).expect("the table should open");
    assert_eq!(table.get(1).expect("get should work"), Some(row(1)), "the memory index was built from the file's rows");
}
`,
};

// VALUES
const VALUES = {
  'src/error.rs': rs`
//! DbError: the one error type for all of minipg.

use std::fmt;
use std::io;

/// Everything that can go wrong in minipg.
/// Display gives the message Postgres would print after "ERROR:  ".
#[derive(Debug)]
pub enum DbError {
    /// A token that does not fit the grammar, and the byte where it starts.
    SyntaxError { near: String, position: usize },
    /// The statement ended before it was complete. The position is the end of the statement.
    UnexpectedEnd { position: usize },
    /// A string literal with no closing quote: the text from the opening quote on, and where it starts.
    UnterminatedString { text: String, position: usize },
    /// A value that should be an integer is not one.
    InvalidInteger(String),
    /// Reading input or writing output failed.
    Io(io::Error),
    /// The B-tree already holds this key.
    DuplicateKey(i32),
    /// A row with this primary key already exists in the table.
    UniqueViolation { table: String, column: String, key: i32 },
    /// A text value is longer than its column allows.
    ValueTooLong { max: usize },
    /// Stored bytes that do not make sense: a row or a file that was damaged.
    Corrupt(String),
    /// Every frame of the buffer pool holds a pinned page: there is nowhere to put another.
    NoFreeBuffer,
    /// A table name that minipg does not know.
    UndefinedTable(String),
    /// Valid SQL that minipg cannot run yet. Holds the whole message.
    FeatureNotSupported(String),
    /// An INSERT gave more values than the table has columns.
    TooManyValues,
    /// An INSERT gave no value for this column of this table, and the column cannot be empty.
    NotNull { table: String, column: String },
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError { near, .. } => write!(f, "syntax error at or near \"{near}\""),
            DbError::UnexpectedEnd { .. } => write!(f, "syntax error at end of input"),
            DbError::UnterminatedString { text, .. } => write!(f, "unterminated quoted string at or near \"{text}\""),
            DbError::InvalidInteger(text) => {
                write!(f, "invalid input syntax for type integer: \"{text}\"")
            }
            DbError::Io(err) => write!(f, "could not read or write: {err}"),
            DbError::DuplicateKey(key) => write!(f, "key {key} is already in the index"),
            DbError::UniqueViolation { table, column, key } => write!(
                f,
                "duplicate key value violates unique constraint \"{table}_pkey\"\nDETAIL:  Key ({column})=({key}) already exists."
            ),
            DbError::ValueTooLong { max } => {
                write!(f, "value too long for type character varying({max})")
            }
            DbError::Corrupt(message) => write!(f, "{message}"),
            DbError::NoFreeBuffer => write!(f, "no unpinned buffers available"),
            DbError::UndefinedTable(name) => write!(f, "relation \"{name}\" does not exist"),
            DbError::FeatureNotSupported(message) => write!(f, "{message}"),
            DbError::TooManyValues => write!(f, "INSERT has more expressions than target columns"),
            DbError::NotNull { table, column } => write!(
                f,
                "null value in column \"{column}\" of relation \"{table}\" violates not-null constraint"
            ),
        }
    }
}

impl DbError {
    /// Where in the statement the error is, as a byte offset, if it is a syntax error.
    pub fn position(&self) -> Option<usize> {
        match self {
            DbError::SyntaxError { position, .. }
            | DbError::UnexpectedEnd { position }
            | DbError::UnterminatedString { position, .. } => Some(*position),
            _ => None,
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
`,
  'src/executor.rs': rs`
//! The executor: runs a parsed statement against the table and returns what happened.
//! It never prints. Turning results into text is the format module's job.

use crate::catalog::TableDef;
use crate::error::DbError;
use crate::sql::ast::{CompareOp, DataType, Expr, Projection, Statement, Value};
use crate::table::{Row, Table};

/// What a statement produced.
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    /// One row was inserted. psql shows the command tag INSERT 0 1.
    Inserted,
    /// The rows a select found, in table order, and the names of their columns.
    Rows { columns: Vec<String>, rows: Vec<Row> },
}

/// Runs one statement against the table. It is the only table there is, for now.
pub fn execute(statement: Statement, table: &mut Table) -> Result<QueryResult, DbError> {
    match statement {
        Statement::CreateTable { .. } => Err(DbError::FeatureNotSupported("CREATE TABLE is not supported yet".to_string())),
        Statement::Insert { table: name, values } => {
            check_table(&name, table)?;
            let row = row_from_values(&values, table.def())?;
            table.insert(row)?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            check_table(&name, table)?;
            if projection != Projection::All {
                return Err(DbError::FeatureNotSupported("only SELECT * is supported yet".to_string()));
            }
            let rows = match filter {
                None => table.rows()?,
                Some(filter) => match id_equals(&filter) {
                    Some(id) => table.get(id)?.into_iter().collect(),
                    None => return Err(DbError::FeatureNotSupported("only WHERE id = <number> is supported yet".to_string())),
                },
            };
            let columns = table.def().columns.iter().map(|column| column.name.clone()).collect();
            Ok(QueryResult::Rows { columns, rows })
        }
    }
}

/// minipg has one table. Any other name is an error, as in Postgres.
fn check_table(name: &str, table: &Table) -> Result<(), DbError> {
    if name == table.def().name { Ok(()) } else { Err(DbError::UndefinedTable(name.to_string())) }
}

/// The id in a filter of the form id = <number>: the one filter the index can answer.
fn id_equals(filter: &Expr) -> Option<i32> {
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == "id" => i32::try_from(*n).ok(),
        _ => None,
    }
}

/// The row made from an INSERT's values: one value per column, in the table's column order.
/// Like Postgres, a quoted number can fill an integer column, and a number can fill a text column.
pub fn row_from_values(values: &[Value], def: &TableDef) -> Result<Row, DbError> {
    if values.len() > def.columns.len() {
        return Err(DbError::TooManyValues);
    }
    if let Some(missing) = def.columns.get(values.len()) {
        return Err(DbError::NotNull { table: def.name.clone(), column: missing.name.clone() });
    }
    let mut row = Vec::new();
    for (value, column) in values.iter().zip(&def.columns) {
        row.push(match column.data_type {
            DataType::Integer => Value::Integer(to_integer(value)? as i64),
            DataType::Varchar(_) => Value::Text(to_text(value)),
        });
    }
    Ok(row)
}

/// A value for an integer column: 5 or '5'.
fn to_integer(value: &Value) -> Result<i32, DbError> {
    match value {
        Value::Integer(n) => i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string())),
        Value::Text(text) => text.trim().parse().map_err(|_| DbError::InvalidInteger(text.clone())),
    }
}

/// A value for a text column: 'alice', or 5 as the text 5.
fn to_text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(text) => text.clone(),
    }
}
`,
};
const VALUES_TESTS = {
  'tests/sql_values.rs': rs`
// p11 step 10: the values of an INSERT become a row, with Postgres's rules and messages.
// Updated in p11-02: the table's definition says how many values there are and what type each is,
// so any table works. NotNull names the table: DbError::NotNull { table, column }.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::executor;
use minipg::sql::ast::{ColumnDef, DataType, Value};

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

/// pets (name varchar(10), age integer)
fn pets() -> TableDef {
    TableDef {
        name: "pets".to_string(),
        columns: vec![
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(10), primary_key: false },
            ColumnDef { name: "age".to_string(), data_type: DataType::Integer, primary_key: false },
        ],
    }
}

fn error_for(values: &[Value], table: &TableDef) -> String {
    executor::row_from_values(values, table).expect_err("these values should be refused").to_string()
}

#[test]
fn one_value_per_column_makes_a_row() {
    assert_eq!(
        executor::row_from_values(&[Value::Integer(1), text("alice"), text("alice@example.com")], &catalog::users()).expect("these values fit"),
        vec![Value::Integer(1), text("alice"), text("alice@example.com")],
        "id, name and email, in that order"
    );
    assert_eq!(
        executor::row_from_values(&[text("rex"), Value::Integer(3)], &pets()).expect("these values fit"),
        vec![text("rex"), Value::Integer(3)],
        "a pets row is a name, then an age"
    );
}

#[test]
fn values_are_converted_to_the_column_type() {
    assert_eq!(
        executor::row_from_values(&[text("7"), Value::Integer(42), text("x@y.z")], &catalog::users()).expect("these values can be converted"),
        vec![Value::Integer(7), text("42"), text("x@y.z")],
        "'7' fills the integer column, and 42 fills a text column as \"42\""
    );
    assert_eq!(
        executor::row_from_values(&[Value::Integer(5), text(" 12 ")], &pets()).expect("these values can be converted"),
        vec![text("5"), Value::Integer(12)],
        "the column type decides, wherever the column is"
    );
}

#[test]
fn a_value_that_is_not_an_integer_is_refused() {
    assert_eq!(error_for(&[text("rex"), text("three")], &pets()), "invalid input syntax for type integer: \"three\"", "'three' is not an integer");
    assert_eq!(error_for(&[text("rex"), Value::Integer(3_000_000_000)], &pets()), "invalid input syntax for type integer: \"3000000000\"", "3000000000 does not fit in an i32");
}

#[test]
fn too_many_or_too_few_values() {
    assert_eq!(error_for(&[text("rex"), Value::Integer(3), text("dog")], &pets()), "INSERT has more expressions than target columns", "pets has 2 columns, not 3");
    let err = executor::row_from_values(&[text("rex")], &pets()).expect_err("age is missing");
    assert!(matches!(err, DbError::NotNull { .. }), "expected DbError::NotNull, got {err:?}");
    assert_eq!(
        err.to_string(),
        "null value in column \"age\" of relation \"pets\" violates not-null constraint",
        "the first missing column, and the table's name"
    );
    assert_eq!(
        error_for(&[Value::Integer(1), text("a")], &catalog::users()),
        "null value in column \"email\" of relation \"users\" violates not-null constraint",
        "a missing email would be NULL, and minipg has no NULL"
    );
}
`,
};

// DATABASE
const DATABASE = {
  'src/database.rs': rs`
//! The database: every table, found by its name.

use crate::catalog;
use crate::error::DbError;
use crate::storage::buffer_pool::Stats;
use crate::table::Table;

/// All the tables of one database.
pub struct Database {
    tables: Vec<Table>,
}

impl Database {
    /// A database in memory, with an empty users table.
    /// It returns a Result like open does: both will read the catalog soon, and that can fail.
    pub fn memory() -> Result<Database, DbError> {
        Ok(Database { tables: vec![Table::new(catalog::users())] })
    }

    /// The database whose users table is stored in the file at path.
    pub fn open(path: &str) -> Result<Database, DbError> {
        Ok(Database { tables: vec![Table::open(path, catalog::users())?] })
    }

    /// The table with this name. Any other name is an error, as in Postgres.
    pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError> {
        match self.tables.iter_mut().find(|table| table.def().name == name) {
            Some(table) => Ok(table),
            None => Err(DbError::UndefinedTable(name.to_string())),
        }
    }

    /// What the buffer pools of all the tables have done, added up.
    pub fn stats(&self) -> Stats {
        let mut total = Stats { frames: 0, hits: 0, misses: 0, evictions: 0 };
        for table in &self.tables {
            let stats = table.stats();
            total.frames += stats.frames;
            total.hits += stats.hits;
            total.misses += stats.misses;
            total.evictions += stats.evictions;
        }
        total
    }

    /// Writes every changed page of every table to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        for table in &mut self.tables {
            table.flush()?;
        }
        Ok(())
    }
}
`,
  'src/executor.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the format module's job.

use crate::catalog::TableDef;
use crate::database::Database;
use crate::error::DbError;
use crate::sql::ast::{CompareOp, DataType, Expr, Projection, Statement, Value};
use crate::table::Row;

/// What a statement produced.
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    /// One row was inserted. psql shows the command tag INSERT 0 1.
    Inserted,
    /// The rows a select found, in table order, and the names of their columns.
    Rows { columns: Vec<String>, rows: Vec<Row> },
}

/// Runs one statement against the database.
pub fn execute(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
    match statement {
        Statement::CreateTable { .. } => Err(DbError::FeatureNotSupported("CREATE TABLE is not supported yet".to_string())),
        Statement::Insert { table: name, values } => {
            let table = db.table_mut(&name)?;
            let row = row_from_values(&values, table.def())?;
            table.insert(row)?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            let table = db.table_mut(&name)?;
            if projection != Projection::All {
                return Err(DbError::FeatureNotSupported("only SELECT * is supported yet".to_string()));
            }
            let rows = match filter {
                None => table.rows()?,
                Some(filter) => match id_equals(&filter) {
                    Some(id) => table.get(id)?.into_iter().collect(),
                    None => return Err(DbError::FeatureNotSupported("only WHERE id = <number> is supported yet".to_string())),
                },
            };
            let columns = table.def().columns.iter().map(|column| column.name.clone()).collect();
            Ok(QueryResult::Rows { columns, rows })
        }
    }
}

/// The id in a filter of the form id = <number>: the one filter the index can answer.
fn id_equals(filter: &Expr) -> Option<i32> {
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == "id" => i32::try_from(*n).ok(),
        _ => None,
    }
}

/// The row made from an INSERT's values: one value per column, in the table's column order.
/// Like Postgres, a quoted number can fill an integer column, and a number can fill a text column.
pub fn row_from_values(values: &[Value], def: &TableDef) -> Result<Row, DbError> {
    if values.len() > def.columns.len() {
        return Err(DbError::TooManyValues);
    }
    if let Some(missing) = def.columns.get(values.len()) {
        return Err(DbError::NotNull { table: def.name.clone(), column: missing.name.clone() });
    }
    let mut row = Vec::new();
    for (value, column) in values.iter().zip(&def.columns) {
        row.push(match column.data_type {
            DataType::Integer => Value::Integer(to_integer(value)? as i64),
            DataType::Varchar(_) => Value::Text(to_text(value)),
        });
    }
    Ok(row)
}

/// A value for an integer column: 5 or '5'.
fn to_integer(value: &Value) -> Result<i32, DbError> {
    match value {
        Value::Integer(n) => i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string())),
        Value::Text(text) => text.trim().parse().map_err(|_| DbError::InvalidInteger(text.clone())),
    }
}

/// A value for a text column: 'alice', or 5 as the text 5.
fn to_text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(text) => text.clone(),
    }
}
`,
  'src/lib.rs': rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod access;
pub mod catalog;
pub mod database;
pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod repl;
pub mod row;
pub mod sql;
pub mod storage;
pub mod table;
`,
  'src/main.rs': rs`
use std::env;
use std::io;
use std::process;

use minipg::database::Database;
use minipg::error::DbError;
use minipg::repl;

fn main() {
    if let Err(err) = start() {
        eprintln!("minipg: {err}");
        process::exit(1);
    }
}

/// Opens the database named on the command line (or a new one in memory), then runs the REPL.
fn start() -> Result<(), DbError> {
    let db = match env::args().nth(1) {
        Some(path) => Database::open(&path)?,
        None => Database::memory()?,
    };
    let stdin = io::stdin();
    repl::run_with(db, stdin.lock(), io::stdout())
}
`,
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::database::Database;
use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::sql::{lexer, parser};

/// Runs the REPL on a new database in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Database::memory()?, input, output)
}

/// Runs the REPL on the given database, until \q or the end of the input,
/// then writes the changed pages of its tables to disk.
/// A statement ends at a semicolon, so it can take several lines, and a line can hold several.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run_with(mut db: Database, mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    let mut buffer = String::new(); // the statement typed so far, waiting for its semicolon
    loop {
        let prompt = if buffer.is_empty() { "minipg=> " } else { "minipg-> " };
        write!(output, "{prompt}")?;
        output.flush()?;

        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            // End of input. Like psql reading a file, run a last statement that has no semicolon.
            if !buffer.is_empty() {
                run_and_report(buffer.trim(), &mut db, &mut output)?;
            }
            break;
        }

        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('\\') {
            match meta::parse(line) {
                MetaCommand::Quit => break,
                MetaCommand::Help => write!(output, "{}", meta::HELP)?,
                MetaCommand::Stats => write!(output, "{}", format::format_stats(&db.stats()))?,
                MetaCommand::Unknown(name) => {
                    writeln!(output, "invalid command {name}")?;
                    writeln!(output, "Try \\? for help.")?;
                }
            }
            continue;
        }
        buffer.push_str(line);
        buffer.push('\n');
        while let Some(end) = lexer::statement_end(&buffer) {
            let statement: String = buffer.drain(..=end).collect();
            let sql = statement.trim();
            if sql != ";" {
                run_and_report(sql, &mut db, &mut output)?;
            }
        }
        if buffer.trim().is_empty() {
            buffer.clear();
        }
    }
    db.flush()
}

/// Runs one statement and prints its result, or its error. Only a failed write is returned.
fn run_and_report(sql: &str, db: &mut Database, output: &mut impl Write) -> Result<(), DbError> {
    if let Err(err) = run_statement(sql, db, output) {
        write!(output, "{}", format::format_error(&err, sql))?;
    }
    Ok(())
}

/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, db: &mut Database, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, db)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`,
};
const DATABASE_TESTS = {
  'tests/database.rs': rs`
// p11-02 step 8: a Database holds the tables and finds them by name.
use minipg::database::Database;
use minipg::error::DbError;
use minipg::sql::ast::Value;
use minipg::storage::buffer_pool::DEFAULT_FRAMES;

#[test]
fn a_new_database_has_the_users_table() {
    let mut db = Database::memory().expect("a database in memory should start");
    let users = db.table_mut("users").expect("users exists");
    assert_eq!(users.def().name, "users", "table_mut finds the table by its name");
    users.insert(vec![Value::Integer(1), Value::Text("a".to_string()), Value::Text("b".to_string())]).expect("the insert works");
    assert_eq!(db.table_mut("users").expect("users exists").rows().expect("the rows decode").len(), 1, "it is the same table the next time");
}

#[test]
fn an_unknown_table_is_an_error() {
    let mut db = Database::memory().expect("a database in memory should start");
    let err = db.table_mut("pets").err().expect("there is no table pets");
    assert!(matches!(err, DbError::UndefinedTable(_)), "expected DbError::UndefinedTable, got {err:?}");
}

#[test]
fn stats_add_up_the_tables() {
    let db = Database::memory().expect("a database in memory should start");
    let stats = db.stats();
    assert_eq!((stats.frames, stats.hits, stats.misses), (DEFAULT_FRAMES, 0, 0), "one table: one pool of frames, nothing fetched yet");
}
`,
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
// Updated in p11-02: a row is a Vec<Value>, Rows carries the column names, a duplicate key is
// DbError::UniqueViolation, and the executor runs against a Database, which finds tables by name.
use minipg::database::Database;
use minipg::error::DbError;
use minipg::executor::{self, QueryResult};
use minipg::sql::ast::Value;
use minipg::sql::parser;
use minipg::table::Row;

/// Parses and runs one statement against the database.
fn run(db: &mut Database, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    executor::execute(statement, db)
}

/// A new database in memory. It has the users table.
fn new_db() -> Database {
    Database::memory().expect("a database in memory should start")
}

/// What a select on users returns: the column names and the rows.
fn users_rows(rows: Vec<Row>) -> QueryResult {
    QueryResult::Rows { columns: vec!["id".to_string(), "name".to_string(), "email".to_string()], rows }
}

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn insert_returns_inserted() {
    let mut db = new_db();
    let result = run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    assert_eq!(result, QueryResult::Inserted, "an insert should return QueryResult::Inserted");
}

#[test]
fn select_returns_the_rows_as_data() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut db, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    let result = run(&mut db, "SELECT * FROM users").expect("the select should work");
    assert_eq!(
        result,
        users_rows(vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]),
        "select should return QueryResult::Rows with the column names and every row, in order"
    );
}

#[test]
fn select_where_id_uses_the_index() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut db, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    assert_eq!(run(&mut db, "SELECT * FROM users WHERE id = 2").expect("the select should work"), users_rows(vec![row(2, "bob", "bob@example.com")]), "only row 2");
    assert_eq!(run(&mut db, "SELECT * FROM users WHERE id = 3").expect("the select should work"), users_rows(vec![]), "no row 3");
}

#[test]
fn a_refused_insert_returns_the_error() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    let err = run(&mut db, "INSERT INTO users VALUES (1, 'bob', 'bob@example.com')").expect_err("a duplicate id should be refused");
    assert!(matches!(err, DbError::UniqueViolation { key: 1, .. }), "expected DbError::UniqueViolation for key 1, got {err:?}");
}

#[test]
fn other_tables_do_not_exist() {
    let mut db = new_db();
    let err = run(&mut db, "SELECT * FROM orders").expect_err("there is no table orders");
    assert_eq!(err.to_string(), "relation \"orders\" does not exist", "Postgres's message for an unknown table");
    let err = run(&mut db, "INSERT INTO orders VALUES (1)").expect_err("there is no table orders");
    assert!(matches!(err, DbError::UndefinedTable(_)), "expected DbError::UndefinedTable, got {err:?}");
}

#[test]
fn what_minipg_cannot_run_yet_is_an_error() {
    let mut db = new_db();
    for sql in ["CREATE TABLE t (id int)", "SELECT name FROM users", "SELECT * FROM users WHERE name = 'bob'"] {
        let err = run(&mut db, sql).expect_err("this parses, but minipg cannot run it yet");
        assert!(matches!(err, DbError::FeatureNotSupported(_)), "{sql} should give DbError::FeatureNotSupported, got {err:?}");
    }
}
`,
};

// CATTABLES
const CATTABLES = {
  'src/catalog.rs': rs`
//! The catalog: which tables exist and what their columns are.
//! Postgres keeps this in its system tables pg_class and pg_attribute.

use crate::sql::ast::{ColumnDef, DataType};

/// A table's description: its name, and its columns in order.
#[derive(Debug, Clone, PartialEq)]
pub struct TableDef {
    pub name: String,
    pub columns: Vec<ColumnDef>,
}

impl TableDef {
    /// How many bytes one row takes: the sizes of the columns added up.
    pub fn row_size(&self) -> usize {
        self.columns.iter().map(|column| column_size(column.data_type)).sum()
    }

    /// The position of the column with this name, if there is one.
    pub fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|column| column.name == name)
    }

    /// The position of the primary key column, if the table has one.
    pub fn primary_key(&self) -> Option<usize> {
        self.columns.iter().position(|column| column.primary_key)
    }
}

/// How many bytes a value of this type takes in a row.
pub fn column_size(data_type: DataType) -> usize {
    match data_type {
        DataType::Integer => 4,
        DataType::Varchar(max) => max,
    }
}

/// The users table every new database starts with.
pub fn users() -> TableDef {
    TableDef {
        name: "users".to_string(),
        columns: vec![
            ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: true },
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(32), primary_key: false },
            ColumnDef { name: "email".to_string(), data_type: DataType::Varchar(255), primary_key: false },
        ],
    }
}

/// The first oid of a table you create. Smaller oids are for the system, as in Postgres.
pub const FIRST_OID: u32 = 16384;
/// pg_class's own oid, which is also the name of its file.
pub const PG_CLASS_OID: u32 = 1259;
/// pg_attribute's own oid, which is also the name of its file.
pub const PG_ATTRIBUTE_OID: u32 = 1249;
/// Postgres's type oid for integer (int4).
pub const INT4_TYPE: i64 = 23;
/// Postgres's type oid for varchar.
pub const VARCHAR_TYPE: i64 = 1043;

/// pg_class: one row per table, with its oid and its name.
pub fn pg_class() -> TableDef {
    TableDef { name: "pg_class".to_string(), columns: vec![integer("oid"), name("relname")] }
}

/// pg_attribute: one row per column of every table.
pub fn pg_attribute() -> TableDef {
    TableDef {
        name: "pg_attribute".to_string(),
        columns: vec![
            integer("attrelid"),   // the oid of the table the column belongs to
            name("attname"),       // the column's name
            integer("atttypid"),   // its type: 23 integer, 1043 varchar
            integer("attlen"),     // the bytes it takes in a row
            integer("attnum"),     // its position: 1 for the first column
            integer("attprimary"), // 1 for the primary key, 0 for the others
        ],
    }
}

/// An integer column, for the catalog's own tables.
fn integer(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Integer, primary_key: false }
}

/// A name column: varchar(63), Postgres's longest name.
fn name(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Varchar(63), primary_key: false }
}
`,
};
const CATTABLES_TESTS = {
  'tests/catalog_tables.rs': rs`
// p11-02 step 9: the catalog is made of two tables, described like any other table.
use minipg::catalog;
use minipg::sql::ast::DataType;

fn names(def: &minipg::catalog::TableDef) -> Vec<&str> {
    def.columns.iter().map(|column| column.name.as_str()).collect()
}

#[test]
fn pg_class_has_a_row_per_table() {
    let class = catalog::pg_class();
    assert_eq!(class.name, "pg_class", "the table's name");
    assert_eq!(names(&class), ["oid", "relname"], "a table's oid and its name");
    assert_eq!(class.columns[1].data_type, DataType::Varchar(63), "a name holds up to 63 bytes, like Postgres's NAMEDATALEN - 1");
    assert_eq!(class.primary_key(), None, "the catalog tables have no primary key");
}

#[test]
fn pg_attribute_has_a_row_per_column() {
    let attribute = catalog::pg_attribute();
    assert_eq!(attribute.name, "pg_attribute", "the table's name");
    assert_eq!(names(&attribute), ["attrelid", "attname", "atttypid", "attlen", "attnum", "attprimary"], "the columns, in order");
    assert_eq!(attribute.row_size(), 4 + 63 + 4 + 4 + 4 + 4, "five integers and one name");
}

#[test]
fn oids_follow_postgres() {
    assert_eq!(catalog::PG_CLASS_OID, 1259, "pg_class is oid 1259 in Postgres too");
    assert_eq!(catalog::PG_ATTRIBUTE_OID, 1249, "pg_attribute is oid 1249");
    assert_eq!(catalog::FIRST_OID, 16384, "your first table gets oid 16384, Postgres's FirstNormalObjectId");
    assert_eq!((catalog::INT4_TYPE, catalog::VARCHAR_TYPE), (23, 1043), "the type oids of integer and varchar");
}
`,
};

// CATROWS
const CATROWS = {
  'src/catalog.rs': rs`
//! The catalog: which tables exist and what their columns are.
//! Postgres keeps this in its system tables pg_class and pg_attribute.

use crate::sql::ast::{ColumnDef, DataType, Value};
use crate::table::Row;

/// A table's description: its name, and its columns in order.
#[derive(Debug, Clone, PartialEq)]
pub struct TableDef {
    pub name: String,
    pub columns: Vec<ColumnDef>,
}

impl TableDef {
    /// How many bytes one row takes: the sizes of the columns added up.
    pub fn row_size(&self) -> usize {
        self.columns.iter().map(|column| column_size(column.data_type)).sum()
    }

    /// The position of the column with this name, if there is one.
    pub fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|column| column.name == name)
    }

    /// The position of the primary key column, if the table has one.
    pub fn primary_key(&self) -> Option<usize> {
        self.columns.iter().position(|column| column.primary_key)
    }
}

/// How many bytes a value of this type takes in a row.
pub fn column_size(data_type: DataType) -> usize {
    match data_type {
        DataType::Integer => 4,
        DataType::Varchar(max) => max,
    }
}

/// The users table every new database starts with.
pub fn users() -> TableDef {
    TableDef {
        name: "users".to_string(),
        columns: vec![
            ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: true },
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(32), primary_key: false },
            ColumnDef { name: "email".to_string(), data_type: DataType::Varchar(255), primary_key: false },
        ],
    }
}

/// The first oid of a table you create. Smaller oids are for the system, as in Postgres.
pub const FIRST_OID: u32 = 16384;
/// pg_class's own oid, which is also the name of its file.
pub const PG_CLASS_OID: u32 = 1259;
/// pg_attribute's own oid, which is also the name of its file.
pub const PG_ATTRIBUTE_OID: u32 = 1249;
/// Postgres's type oid for integer (int4).
pub const INT4_TYPE: i64 = 23;
/// Postgres's type oid for varchar.
pub const VARCHAR_TYPE: i64 = 1043;

/// pg_class: one row per table, with its oid and its name.
pub fn pg_class() -> TableDef {
    TableDef { name: "pg_class".to_string(), columns: vec![integer("oid"), name("relname")] }
}

/// pg_attribute: one row per column of every table.
pub fn pg_attribute() -> TableDef {
    TableDef {
        name: "pg_attribute".to_string(),
        columns: vec![
            integer("attrelid"),   // the oid of the table the column belongs to
            name("attname"),       // the column's name
            integer("atttypid"),   // its type: 23 integer, 1043 varchar
            integer("attlen"),     // the bytes it takes in a row
            integer("attnum"),     // its position: 1 for the first column
            integer("attprimary"), // 1 for the primary key, 0 for the others
        ],
    }
}

/// An integer column, for the catalog's own tables.
fn integer(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Integer, primary_key: false }
}

/// A name column: varchar(63), Postgres's longest name.
fn name(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Varchar(63), primary_key: false }
}

/// The pg_class row that describes a table.
pub fn class_row(oid: u32, def: &TableDef) -> Row {
    vec![Value::Integer(oid as i64), Value::Text(def.name.clone())]
}

/// The pg_attribute rows that describe a table's columns, in order.
pub fn attribute_rows(oid: u32, def: &TableDef) -> Vec<Row> {
    let mut rows = Vec::new();
    for (i, column) in def.columns.iter().enumerate() {
        let type_oid = match column.data_type {
            DataType::Integer => INT4_TYPE,
            DataType::Varchar(_) => VARCHAR_TYPE,
        };
        rows.push(vec![
            Value::Integer(oid as i64),
            Value::Text(column.name.clone()),
            Value::Integer(type_oid),
            Value::Integer(column_size(column.data_type) as i64),
            Value::Integer(i as i64 + 1),
            Value::Integer(column.primary_key as i64),
        ]);
    }
    rows
}
`,
};
const CATROWS_TESTS = {
  'tests/catalog_rows.rs': rs`
// p11-02 step 10: a table's definition becomes rows: one in pg_class, one per column in pg_attribute.
use minipg::catalog;
use minipg::sql::ast::Value;

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

#[test]
fn a_table_is_one_pg_class_row() {
    assert_eq!(catalog::class_row(16384, &catalog::users()), vec![Value::Integer(16384), text("users")], "the oid and the name");
}

#[test]
fn each_column_is_one_pg_attribute_row() {
    let rows = catalog::attribute_rows(16384, &catalog::users());
    assert_eq!(rows.len(), 3, "users has 3 columns");
    assert_eq!(
        rows[0],
        vec![Value::Integer(16384), text("id"), Value::Integer(23), Value::Integer(4), Value::Integer(1), Value::Integer(1)],
        "id: table 16384, type 23 (integer), 4 bytes, column 1, the primary key"
    );
    assert_eq!(
        rows[2],
        vec![Value::Integer(16384), text("email"), Value::Integer(1043), Value::Integer(255), Value::Integer(3), Value::Integer(0)],
        "email: type 1043 (varchar), 255 bytes, column 3, not the primary key"
    );
}

#[test]
fn the_rows_fit_the_catalog_tables() {
    let mut class = minipg::table::Table::new(catalog::pg_class());
    class.insert(catalog::class_row(16384, &catalog::users())).expect("a pg_class row fits pg_class");
    let mut attribute = minipg::table::Table::new(catalog::pg_attribute());
    for row in catalog::attribute_rows(16384, &catalog::users()) {
        attribute.insert(row).expect("a pg_attribute row fits pg_attribute");
    }
    assert_eq!(attribute.rows().expect("the rows decode").len(), 3, "three columns, three rows");
}
`,
};

// CATREAD
const CATREAD = {
  'src/catalog.rs': rs`
//! The catalog: which tables exist and what their columns are.
//! Postgres keeps this in its system tables pg_class and pg_attribute.

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Value};
use crate::table::Row;

/// A table's description: its name, and its columns in order.
#[derive(Debug, Clone, PartialEq)]
pub struct TableDef {
    pub name: String,
    pub columns: Vec<ColumnDef>,
}

impl TableDef {
    /// How many bytes one row takes: the sizes of the columns added up.
    pub fn row_size(&self) -> usize {
        self.columns.iter().map(|column| column_size(column.data_type)).sum()
    }

    /// The position of the column with this name, if there is one.
    pub fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|column| column.name == name)
    }

    /// The position of the primary key column, if the table has one.
    pub fn primary_key(&self) -> Option<usize> {
        self.columns.iter().position(|column| column.primary_key)
    }
}

/// How many bytes a value of this type takes in a row.
pub fn column_size(data_type: DataType) -> usize {
    match data_type {
        DataType::Integer => 4,
        DataType::Varchar(max) => max,
    }
}

/// The users table every new database starts with.
pub fn users() -> TableDef {
    TableDef {
        name: "users".to_string(),
        columns: vec![
            ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: true },
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(32), primary_key: false },
            ColumnDef { name: "email".to_string(), data_type: DataType::Varchar(255), primary_key: false },
        ],
    }
}

/// The first oid of a table you create. Smaller oids are for the system, as in Postgres.
pub const FIRST_OID: u32 = 16384;
/// pg_class's own oid, which is also the name of its file.
pub const PG_CLASS_OID: u32 = 1259;
/// pg_attribute's own oid, which is also the name of its file.
pub const PG_ATTRIBUTE_OID: u32 = 1249;
/// Postgres's type oid for integer (int4).
pub const INT4_TYPE: i64 = 23;
/// Postgres's type oid for varchar.
pub const VARCHAR_TYPE: i64 = 1043;

/// pg_class: one row per table, with its oid and its name.
pub fn pg_class() -> TableDef {
    TableDef { name: "pg_class".to_string(), columns: vec![integer("oid"), name("relname")] }
}

/// pg_attribute: one row per column of every table.
pub fn pg_attribute() -> TableDef {
    TableDef {
        name: "pg_attribute".to_string(),
        columns: vec![
            integer("attrelid"),   // the oid of the table the column belongs to
            name("attname"),       // the column's name
            integer("atttypid"),   // its type: 23 integer, 1043 varchar
            integer("attlen"),     // the bytes it takes in a row
            integer("attnum"),     // its position: 1 for the first column
            integer("attprimary"), // 1 for the primary key, 0 for the others
        ],
    }
}

/// An integer column, for the catalog's own tables.
fn integer(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Integer, primary_key: false }
}

/// A name column: varchar(63), Postgres's longest name.
fn name(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Varchar(63), primary_key: false }
}

/// The pg_class row that describes a table.
pub fn class_row(oid: u32, def: &TableDef) -> Row {
    vec![Value::Integer(oid as i64), Value::Text(def.name.clone())]
}

/// The pg_attribute rows that describe a table's columns, in order.
pub fn attribute_rows(oid: u32, def: &TableDef) -> Vec<Row> {
    let mut rows = Vec::new();
    for (i, column) in def.columns.iter().enumerate() {
        let type_oid = match column.data_type {
            DataType::Integer => INT4_TYPE,
            DataType::Varchar(_) => VARCHAR_TYPE,
        };
        rows.push(vec![
            Value::Integer(oid as i64),
            Value::Text(column.name.clone()),
            Value::Integer(type_oid),
            Value::Integer(column_size(column.data_type) as i64),
            Value::Integer(i as i64 + 1),
            Value::Integer(column.primary_key as i64),
        ]);
    }
    rows
}

/// The tables described by the rows of pg_class and pg_attribute, with their oids.
/// The columns of a table come back in the order their rows were stored.
pub fn read_defs(class: &[Row], attributes: &[Row]) -> Result<Vec<(u32, TableDef)>, DbError> {
    let mut defs = Vec::new();
    for class_row in class {
        let [Value::Integer(oid), Value::Text(table)] = class_row.as_slice() else {
            return Err(DbError::Corrupt("a pg_class row has the wrong shape".to_string()));
        };
        let mut columns = Vec::new();
        for attribute in attributes {
            let [Value::Integer(relid), Value::Text(column), Value::Integer(type_oid), Value::Integer(len), _, Value::Integer(primary)] =
                attribute.as_slice()
            else {
                return Err(DbError::Corrupt("a pg_attribute row has the wrong shape".to_string()));
            };
            if relid == oid {
                let data_type = match *type_oid {
                    INT4_TYPE => DataType::Integer,
                    VARCHAR_TYPE => DataType::Varchar(*len as usize),
                    other => return Err(DbError::Corrupt(format!("unknown type {other} in pg_attribute"))),
                };
                columns.push(ColumnDef { name: column.clone(), data_type, primary_key: *primary == 1 });
            }
        }
        defs.push((*oid as u32, TableDef { name: table.clone(), columns }));
    }
    Ok(defs)
}
`,
};
const CATREAD_TESTS = {
  'tests/catalog_read.rs': rs`
// p11-02 step 11: the rows of pg_class and pg_attribute become table definitions again.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::sql::ast::{ColumnDef, DataType, Value};

fn pets() -> TableDef {
    TableDef {
        name: "pets".to_string(),
        columns: vec![
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(10), primary_key: false },
            ColumnDef { name: "tag".to_string(), data_type: DataType::Integer, primary_key: true },
        ],
    }
}

#[test]
fn definitions_survive_the_round_trip() {
    let class = vec![catalog::class_row(16384, &catalog::users()), catalog::class_row(16385, &pets())];
    let mut attributes = catalog::attribute_rows(16384, &catalog::users());
    attributes.extend(catalog::attribute_rows(16385, &pets()));
    let defs = catalog::read_defs(&class, &attributes).expect("the catalog rows read back");
    assert_eq!(defs, vec![(16384, catalog::users()), (16385, pets())], "each table with its oid, in pg_class order");
}

#[test]
fn columns_are_matched_to_their_table_by_oid() {
    let class = vec![catalog::class_row(16385, &pets())];
    let mut attributes = catalog::attribute_rows(16384, &catalog::users()); // rows of another table
    attributes.extend(catalog::attribute_rows(16385, &pets()));
    let defs = catalog::read_defs(&class, &attributes).expect("the catalog rows read back");
    assert_eq!(defs[0].1.columns.len(), 2, "only the attrelid = 16385 rows belong to pets");
}

#[test]
fn an_unknown_type_is_corrupt() {
    let class = vec![catalog::class_row(16385, &pets())];
    let attributes = vec![vec![
        Value::Integer(16385),
        Value::Text("x".to_string()),
        Value::Integer(99),
        Value::Integer(4),
        Value::Integer(1),
        Value::Integer(0),
    ]];
    let err = catalog::read_defs(&class, &attributes).expect_err("type 99 does not exist");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    assert_eq!(err.to_string(), "unknown type 99 in pg_attribute", "the message names the type");
}
`,
};

// CATDISK
const CATDISK = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::Stats;
use crate::table::Table;

/// All the tables of one database, and the two catalog tables that describe them.
pub struct Database {
    /// The folder that holds the files, or None for a database in memory.
    dir: Option<String>,
    /// pg_class: one row per table.
    class: Table,
    /// pg_attribute: one row per column.
    attribute: Table,
    /// The tables pg_class describes, in the order they were created.
    tables: Vec<Table>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()))
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute)
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new() };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
        } else {
            for (oid, def) in catalog::read_defs(&class_rows, &db.attribute.rows()?)? {
                let table = db.open_table(oid, def)?;
                db.tables.push(table);
            }
        }
        Ok(db)
    }

    /// The table with this oid: its file in the folder, or a new table in memory.
    fn open_table(&self, oid: u32, def: TableDef) -> Result<Table, DbError> {
        match &self.dir {
            Some(dir) => Table::open(&format!("{dir}/{oid}"), def),
            None => Ok(Table::new(def)),
        }
    }

    /// Adds a table: its rows in the catalog, then its file.
    /// minipg cannot drop tables, so the next oid is FIRST_OID plus the number of tables.
    pub fn create_table(&mut self, def: TableDef) -> Result<(), DbError> {
        let oid = catalog::FIRST_OID + self.tables.len() as u32;
        self.class.insert(catalog::class_row(oid, &def))?;
        for row in catalog::attribute_rows(oid, &def) {
            self.attribute.insert(row)?;
        }
        let table = self.open_table(oid, def)?;
        self.tables.push(table);
        Ok(())
    }

    /// The table with this name. Any other name is an error, as in Postgres.
    pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError> {
        match self.tables.iter_mut().find(|table| table.def().name == name) {
            Some(table) => Ok(table),
            None => Err(DbError::UndefinedTable(name.to_string())),
        }
    }

    /// What the buffer pools of your tables have done, added up. The catalog is not counted.
    pub fn stats(&self) -> Stats {
        let mut total = Stats { frames: 0, hits: 0, misses: 0, evictions: 0 };
        for table in &self.tables {
            let stats = table.stats();
            total.frames += stats.frames;
            total.hits += stats.hits;
            total.misses += stats.misses;
            total.evictions += stats.evictions;
        }
        total
    }

    /// Writes every changed page of the catalog and of every table to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        Ok(())
    }
}
`,
};
const CATDISK_TESTS = {
  'tests/database_catalog.rs': rs`
// p11-02 step 12: the database keeps its catalog in pg_class and pg_attribute, so the tables
// it describes are there again after a restart.
mod common;

use minipg::catalog::TableDef;
use minipg::database::Database;
use minipg::sql::ast::{ColumnDef, DataType, Value};

fn pets() -> TableDef {
    TableDef {
        name: "pets".to_string(),
        columns: vec![
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(10), primary_key: false },
            ColumnDef { name: "age".to_string(), data_type: DataType::Integer, primary_key: false },
        ],
    }
}

#[test]
fn a_created_table_can_be_used_at_once() {
    let mut db = Database::memory().expect("a database in memory should start");
    db.create_table(pets()).expect("pets is created");
    let table = db.table_mut("pets").expect("pets exists now");
    table.insert(vec![Value::Text("rex".to_string()), Value::Integer(3)]).expect("a pets row fits");
    assert_eq!(table.rows().expect("the rows decode").len(), 1, "one row in pets");
}

#[test]
fn tables_and_rows_survive_a_restart() {
    let dir = common::temp_db("catalog-restart");
    let mut db = Database::open(&dir).expect("the database opens");
    db.create_table(pets()).expect("pets is created");
    db.table_mut("pets").expect("pets exists").insert(vec![Value::Text("rex".to_string()), Value::Integer(3)]).expect("a pets row fits");
    db.flush().expect("flush works");
    drop(db);

    assert!(std::path::Path::new(&format!("{dir}/16385")).exists(), "pets is the second table: oid 16385, and its file has that name");
    let mut db = Database::open(&dir).expect("the database opens again");
    let pets_table = db.table_mut("pets").expect("the catalog still knows pets");
    assert_eq!(pets_table.def(), &pets(), "with the same columns");
    assert_eq!(pets_table.rows().expect("the rows decode"), vec![vec![Value::Text("rex".to_string()), Value::Integer(3)]], "and its row");
    assert!(db.table_mut("users").is_ok(), "users is still there too");
}
`,
  'tests/persist_format.rs': rs`
// The database's format on disk.
// Updated in p8-01: pages of 4096 bytes. Each page: a u16 row count, then up to 14 rows of 291 bytes.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a database is a folder. Each table is a file named by its oid: 1259 is pg_class,
// 1249 is pg_attribute, and users (the first table, oid 16384) is the file 16384, with the same pages.
mod common;

use minipg::catalog;
use minipg::row;
use minipg::sql::ast::Value;

/// Inserts rows with ids 1..=n into a new database and returns the bytes of the users file.
fn file_after_inserts(name: &str, n: usize) -> Vec<u8> {
    let db = common::temp_db(name);
    let mut input = String::new();
    for id in 1..=n {
        input.push_str(&format!("INSERT INTO users VALUES ({id}, 'user{id}', 'user{id}@example.com');\n"));
    }
    common::run_with_args(&[&db], &input);
    std::fs::read(format!("{db}/16384")).expect("the users file should exist")
}

#[test]
fn a_database_is_a_folder_of_files() {
    let db = common::temp_db("format-folder");
    common::run_with_args(&[&db], "\\q\n");
    assert!(std::path::Path::new(&db).is_dir(), "minipg {db} makes a folder");
    let mut names: Vec<String> = std::fs::read_dir(&db)
        .expect("the folder can be listed")
        .map(|entry| entry.expect("an entry").file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["1249", "1259", "16384", "16384.idx"], "pg_attribute, pg_class, and users with the index on its primary key");
}

#[test]
fn pg_class_holds_a_row_for_users() {
    let db = common::temp_db("format-class");
    common::run_with_args(&[&db], "\\q\n");
    let bytes = std::fs::read(format!("{db}/1259")).expect("the pg_class file should exist");
    assert_eq!(bytes.len(), 4096, "one page");
    assert_eq!(bytes[0..2], [1, 0], "one row: one table so far");
    let users = [Value::Integer(16384), Value::Text("users".to_string())];
    assert_eq!(bytes[2..69], row::encode(&users, &catalog::pg_class().columns).expect("fits"), "the row (oid, relname) is 4 + 63 bytes");
}

#[test]
fn one_row_makes_one_page() {
    let bytes = file_after_inserts("format-one", 1);
    assert_eq!(bytes.len(), 4096, "one row should make a file of exactly one page");
    assert_eq!(bytes[0..2], [1, 0], "the page header says 1 row (u16 little-endian)");
    let user1 = [Value::Integer(1), Value::Text("user1".to_string()), Value::Text("user1@example.com".to_string())];
    assert_eq!(bytes[2..293], row::encode(&user1, &catalog::users().columns).expect("fits"), "slot 0 (bytes 2..293) holds the row");
    assert!(bytes[293..].iter().all(|&b| b == 0), "the rest of the page is zeros");
}

#[test]
fn the_fifteenth_row_starts_a_second_page() {
    let bytes = file_after_inserts("format-fifteen", 15);
    assert_eq!(bytes.len(), 2 * 4096, "15 rows need 2 pages: 14 fit in the first");
    assert_eq!(bytes[0..2], [14, 0], "page 0 is full: 14 rows");
    assert_eq!(bytes[4096..4098], [1, 0], "page 1 holds the 15th row");
    assert_eq!(bytes[4098..4102], 15i32.to_le_bytes(), "page 1, slot 0 starts with id 15");
}

#[test]
fn fourteen_rows_fill_exactly_one_page() {
    let bytes = file_after_inserts("format-fourteen", 14);
    assert_eq!(bytes.len(), 4096, "14 rows still fit in one page");
}
`,
  'tests/persist_load.rs': rs`
// On start, minipg loads the rows already in the file.
// Updated in p8-01: the file is made of 4096-byte pages now. The tests build one page by hand:
// a 2-byte row count, then the rows, 291 bytes each, then zeros up to 4096.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a row is a Vec<Value>, turned into bytes by row::encode with the users columns.
// A database is a folder: the tests let minipg make it, then write the users file, 16384, by hand.
mod common;

use minipg::catalog;
use minipg::row;
use minipg::sql::ast::Value;
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

/// Makes a new database, then writes its users file: one page holding these rows,
/// the way minipg stores them. The index file is removed, so minipg builds it again from the rows.
fn write_db(db: &str, rows: &[Row]) {
    common::run_with_args(&[db], "\\q\n");
    let mut page = vec![0u8; 4096];
    page[0..2].copy_from_slice(&(rows.len() as u16).to_le_bytes());
    for (slot, r) in rows.iter().enumerate() {
        let start = 2 + slot * 291;
        page[start..start + 291].copy_from_slice(&row::encode(r, &catalog::users().columns).expect("the test row should fit"));
    }
    std::fs::write(format!("{db}/16384"), page).expect("could not write the users file");
    std::fs::remove_file(format!("{db}/16384.idx")).expect("the index file should exist");
}

#[test]
fn rows_in_the_file_are_there_at_start() {
    let db = common::temp_db("load-rows");
    write_db(&db, &[row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]);
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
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
    let out = common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'bob', 'bob@example.com');\n");
    assert!(
        out.stdout.contains("ERROR:  duplicate key value violates unique constraint \"users_pkey\""),
        "id 1 is already in the file, so inserting it again should fail. Got {:?}",
        out.stdout
    );
}

#[test]
fn a_file_of_the_wrong_size_is_refused() {
    let db = common::temp_db("load-bad-size");
    common::run_with_args(&[&db], "\\q\n");
    std::fs::write(format!("{db}/16384"), [1u8; 10]).expect("could not write the test file");
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
    assert_eq!(out.stdout, "", "minipg should refuse to start on a damaged file, not show a prompt");
    assert!(out.stderr.starts_with("minipg: "), "the problem should be reported on stderr. Got {:?}", out.stderr);
}
`,
  'tests/persist_open.rs': rs`
// p7 step 1: minipg <file> opens a database file, creating it if it is missing.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: the argument names a folder, which minipg creates with every folder above it.
// It fails when a file is in the way.
mod common;

use std::path::Path;

#[test]
fn the_database_folder_is_created() {
    let db = common::temp_db("open-create");
    let path = format!("{db}/a/b");
    common::run_with_args(&[&path], "\\q\n");
    assert!(Path::new(&path).is_dir(), "minipg {path} should create the folder {path}, and the folders above it");
}

#[test]
fn minipg_works_as_before_with_a_folder() {
    let db = common::temp_db("open-works");
    let out = common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "with a database folder, the REPL behaves exactly as before");
}

#[test]
fn a_folder_that_cannot_be_made_stops_minipg_with_a_message() {
    let db = common::temp_db("open-file-in-the-way");
    std::fs::write(&db, "not a folder").expect("could not write the test file");
    let path = format!("{db}/users"); // a folder inside a file cannot exist
    let out = common::run_with_args(&[&path], "SELECT * FROM users;\n");
    assert_eq!(out.stdout, "", "minipg should not start the REPL when the folder cannot be made");
    assert!(out.stderr.starts_with("minipg: "), "the error should go to stderr, starting with \"minipg: \". Got {:?}", out.stderr);
}

#[test]
fn without_a_file_minipg_still_runs_in_memory() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "with no argument, minipg works in memory as before");
}
`,
  'tests/persist_sync.rs': rs`
// When are rows on disk?
// Updated in p9-01: changed pages wait in the buffer pool. An insert reaches the file when the
// table is flushed, which the REPL does when it ends (\q or end of input). Part 13's WAL will
// make each insert durable again, the way Postgres does it.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a row is a Vec<Value>, and a table is made from its definition. A database is a
// folder now, and users lives in its file 16384.
mod common;

use minipg::catalog;
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn alice() -> Row {
    vec![Value::Integer(1), Value::Text("alice".to_string()), Value::Text("alice@example.com".to_string())]
}

#[test]
fn a_row_is_in_the_file_after_flush() {
    let db = common::temp_db("sync-flush");
    let mut table = Table::open(&db, catalog::users()).expect("the database should open");
    table.insert(alice()).expect("the insert should work");
    table.flush().expect("flush should work");

    // The first table is still alive. A second one reads only what is really in the file.
    let rows = Table::open(&db, catalog::users()).expect("the database should open a second time").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "after flush, the row should be in the file");
    drop(table);
}

#[test]
fn quitting_flushes() {
    let db = common::temp_db("sync-quit");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n\\q\n");
    let rows = Table::open(&format!("{db}/16384"), catalog::users()).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "\\q should write the changed pages before minipg exits");
}

#[test]
fn the_end_of_input_flushes() {
    let db = common::temp_db("sync-eof");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    let rows = Table::open(&format!("{db}/16384"), catalog::users()).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "the end of input should also write the changed pages");
}
`,
};

// CREATE
const CREATE = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::Stats;
use crate::table::Table;

/// All the tables of one database, and the two catalog tables that describe them.
pub struct Database {
    /// The folder that holds the files, or None for a database in memory.
    dir: Option<String>,
    /// pg_class: one row per table.
    class: Table,
    /// pg_attribute: one row per column.
    attribute: Table,
    /// The tables pg_class describes, in the order they were created.
    tables: Vec<Table>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()))
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute)
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new() };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
        } else {
            for (oid, def) in catalog::read_defs(&class_rows, &db.attribute.rows()?)? {
                let table = db.open_table(oid, def)?;
                db.tables.push(table);
            }
        }
        Ok(db)
    }

    /// The table with this oid: its file in the folder, or a new table in memory.
    fn open_table(&self, oid: u32, def: TableDef) -> Result<Table, DbError> {
        match &self.dir {
            Some(dir) => Table::open(&format!("{dir}/{oid}"), def),
            None => Ok(Table::new(def)),
        }
    }

    /// Adds a table: its rows in the catalog, then its file. The name must be new.
    /// minipg cannot drop tables, so the next oid is FIRST_OID plus the number of tables.
    pub fn create_table(&mut self, def: TableDef) -> Result<(), DbError> {
        if self.table_mut(&def.name).is_ok() {
            return Err(DbError::DuplicateTable(def.name));
        }
        let oid = catalog::FIRST_OID + self.tables.len() as u32;
        self.class.insert(catalog::class_row(oid, &def))?;
        for row in catalog::attribute_rows(oid, &def) {
            self.attribute.insert(row)?;
        }
        let table = self.open_table(oid, def)?;
        self.tables.push(table);
        Ok(())
    }

    /// The table with this name. Any other name is an error, as in Postgres.
    pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError> {
        match self.tables.iter_mut().find(|table| table.def().name == name) {
            Some(table) => Ok(table),
            None => Err(DbError::UndefinedTable(name.to_string())),
        }
    }

    /// What the buffer pools of your tables have done, added up. The catalog is not counted.
    pub fn stats(&self) -> Stats {
        let mut total = Stats { frames: 0, hits: 0, misses: 0, evictions: 0 };
        for table in &self.tables {
            let stats = table.stats();
            total.frames += stats.frames;
            total.hits += stats.hits;
            total.misses += stats.misses;
            total.evictions += stats.evictions;
        }
        total
    }

    /// Writes every changed page of the catalog and of every table to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        Ok(())
    }
}
`,
  'src/error.rs': rs`
//! DbError: the one error type for all of minipg.

use std::fmt;
use std::io;

/// Everything that can go wrong in minipg.
/// Display gives the message Postgres would print after "ERROR:  ".
#[derive(Debug)]
pub enum DbError {
    /// A token that does not fit the grammar, and the byte where it starts.
    SyntaxError { near: String, position: usize },
    /// The statement ended before it was complete. The position is the end of the statement.
    UnexpectedEnd { position: usize },
    /// A string literal with no closing quote: the text from the opening quote on, and where it starts.
    UnterminatedString { text: String, position: usize },
    /// A value that should be an integer is not one.
    InvalidInteger(String),
    /// Reading input or writing output failed.
    Io(io::Error),
    /// The B-tree already holds this key.
    DuplicateKey(i32),
    /// A row with this primary key already exists in the table.
    UniqueViolation { table: String, column: String, key: i32 },
    /// A text value is longer than its column allows.
    ValueTooLong { max: usize },
    /// Stored bytes that do not make sense: a row or a file that was damaged.
    Corrupt(String),
    /// Every frame of the buffer pool holds a pinned page: there is nowhere to put another.
    NoFreeBuffer,
    /// A table name that minipg does not know.
    UndefinedTable(String),
    /// CREATE TABLE with the name of a table that exists.
    DuplicateTable(String),
    /// Valid SQL that minipg cannot run yet. Holds the whole message.
    FeatureNotSupported(String),
    /// An INSERT gave more values than the table has columns.
    TooManyValues,
    /// An INSERT gave no value for this column of this table, and the column cannot be empty.
    NotNull { table: String, column: String },
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError { near, .. } => write!(f, "syntax error at or near \"{near}\""),
            DbError::UnexpectedEnd { .. } => write!(f, "syntax error at end of input"),
            DbError::UnterminatedString { text, .. } => write!(f, "unterminated quoted string at or near \"{text}\""),
            DbError::InvalidInteger(text) => {
                write!(f, "invalid input syntax for type integer: \"{text}\"")
            }
            DbError::Io(err) => write!(f, "could not read or write: {err}"),
            DbError::DuplicateKey(key) => write!(f, "key {key} is already in the index"),
            DbError::UniqueViolation { table, column, key } => write!(
                f,
                "duplicate key value violates unique constraint \"{table}_pkey\"\nDETAIL:  Key ({column})=({key}) already exists."
            ),
            DbError::ValueTooLong { max } => {
                write!(f, "value too long for type character varying({max})")
            }
            DbError::Corrupt(message) => write!(f, "{message}"),
            DbError::NoFreeBuffer => write!(f, "no unpinned buffers available"),
            DbError::UndefinedTable(name) => write!(f, "relation \"{name}\" does not exist"),
            DbError::DuplicateTable(name) => write!(f, "relation \"{name}\" already exists"),
            DbError::FeatureNotSupported(message) => write!(f, "{message}"),
            DbError::TooManyValues => write!(f, "INSERT has more expressions than target columns"),
            DbError::NotNull { table, column } => write!(
                f,
                "null value in column \"{column}\" of relation \"{table}\" violates not-null constraint"
            ),
        }
    }
}

impl DbError {
    /// Where in the statement the error is, as a byte offset, if it is a syntax error.
    pub fn position(&self) -> Option<usize> {
        match self {
            DbError::SyntaxError { position, .. }
            | DbError::UnexpectedEnd { position }
            | DbError::UnterminatedString { position, .. } => Some(*position),
            _ => None,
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
`,
  'src/executor.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the format module's job.

use crate::catalog::TableDef;
use crate::database::Database;
use crate::error::DbError;
use crate::sql::ast::{CompareOp, DataType, Expr, Projection, Statement, Value};
use crate::table::Row;

/// What a statement produced.
#[derive(Debug, PartialEq)]
pub enum QueryResult {
    /// A table was created. psql shows the command tag CREATE TABLE.
    CreatedTable,
    /// One row was inserted. psql shows the command tag INSERT 0 1.
    Inserted,
    /// The rows a select found, in table order, and the names of their columns.
    Rows { columns: Vec<String>, rows: Vec<Row> },
}

/// Runs one statement against the database.
pub fn execute(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
    match statement {
        Statement::CreateTable { name, columns } => {
            db.create_table(TableDef { name, columns })?;
            Ok(QueryResult::CreatedTable)
        }
        Statement::Insert { table: name, values } => {
            let table = db.table_mut(&name)?;
            let row = row_from_values(&values, table.def())?;
            table.insert(row)?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            let table = db.table_mut(&name)?;
            if projection != Projection::All {
                return Err(DbError::FeatureNotSupported("only SELECT * is supported yet".to_string()));
            }
            let rows = match filter {
                None => table.rows()?,
                Some(filter) => match id_equals(&filter) {
                    Some(id) => table.get(id)?.into_iter().collect(),
                    None => return Err(DbError::FeatureNotSupported("only WHERE id = <number> is supported yet".to_string())),
                },
            };
            let columns = table.def().columns.iter().map(|column| column.name.clone()).collect();
            Ok(QueryResult::Rows { columns, rows })
        }
    }
}

/// The id in a filter of the form id = <number>: the one filter the index can answer.
fn id_equals(filter: &Expr) -> Option<i32> {
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == "id" => i32::try_from(*n).ok(),
        _ => None,
    }
}

/// The row made from an INSERT's values: one value per column, in the table's column order.
/// Like Postgres, a quoted number can fill an integer column, and a number can fill a text column.
pub fn row_from_values(values: &[Value], def: &TableDef) -> Result<Row, DbError> {
    if values.len() > def.columns.len() {
        return Err(DbError::TooManyValues);
    }
    if let Some(missing) = def.columns.get(values.len()) {
        return Err(DbError::NotNull { table: def.name.clone(), column: missing.name.clone() });
    }
    let mut row = Vec::new();
    for (value, column) in values.iter().zip(&def.columns) {
        row.push(match column.data_type {
            DataType::Integer => Value::Integer(to_integer(value)? as i64),
            DataType::Varchar(_) => Value::Text(to_text(value)),
        });
    }
    Ok(row)
}

/// A value for an integer column: 5 or '5'.
fn to_integer(value: &Value) -> Result<i32, DbError> {
    match value {
        Value::Integer(n) => i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string())),
        Value::Text(text) => text.trim().parse().map_err(|_| DbError::InvalidInteger(text.clone())),
    }
}

/// A value for a text column: 'alice', or 5 as the text 5.
fn to_text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(text) => text.clone(),
    }
}
`,
  'src/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
use crate::executor::QueryResult;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::Stats;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::CreatedTable => "CREATE TABLE\n".to_string(),
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows { columns, rows } => format_rows(columns, rows),
    }
}

/// Rows as a psql table: a centred header, a rule, aligned values, a row count, a blank line.
pub fn format_rows(columns: &[String], rows: &[Row]) -> String {
    // A column is as wide as its widest value, and never narrower than its name.
    let mut widths: Vec<usize> = columns.iter().map(|name| name.chars().count()).collect();
    for row in rows {
        for (width, value) in widths.iter_mut().zip(row) {
            *width = (*width).max(text(value).chars().count());
        }
    }

    let header: Vec<String> = columns.iter().zip(&widths).map(|(name, &width)| center(name, width)).collect();
    let rule: Vec<String> = widths.iter().map(|width| "-".repeat(width + 2)).collect();
    let mut out = format!(" {} \n{}\n", header.join(" | "), rule.join("+"));
    for row in rows {
        let mut cells = Vec::new();
        for (i, (value, &width)) in row.iter().zip(&widths).enumerate() {
            // Numbers line up on the right, text on the left. The last column gets no padding.
            cells.push(match value {
                Value::Integer(n) => format!("{n:>width$}"),
                Value::Text(t) if i + 1 == widths.len() => t.clone(),
                Value::Text(t) => format!("{t:<width$}"),
            });
        }
        out.push_str(&format!(" {}\n", cells.join(" | ")));
    }
    let noun = if rows.len() == 1 { "row" } else { "rows" };
    out.push_str(&format!("({} {noun})\n\n", rows.len()));
    out
}

/// A value as psql shows it: a number in digits, text as it is.
fn text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(t) => t.clone(),
    }
}

/// Centres text in a field of the given width, like psql's headers. An odd space goes on the right.
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}

/// The buffer pool's counters, one per line, for \stats.
pub fn format_stats(stats: &Stats) -> String {
    format!(
        "frames: {}\nhits: {}\nmisses: {}\nevictions: {}\n",
        stats.frames, stats.hits, stats.misses, stats.evictions
    )
}

/// An error the way psql shows it: ERROR:, two spaces, the message. A syntax error also
/// shows the line of the statement where it is, and a caret (^) under the spot.
pub fn format_error(err: &DbError, sql: &str) -> String {
    let mut out = format!("ERROR:  {err}\n");
    if let Some(position) = err.position() {
        let line_start = sql[..position].rfind('\n').map_or(0, |i| i + 1);
        let line_end = sql[position..].find('\n').map_or(sql.len(), |i| position + i);
        let prefix = format!("LINE {}: ", sql[..position].matches('\n').count() + 1);
        let column = sql[line_start..position].chars().count(); // characters, like the widths in format_rows
        out.push_str(&format!("{prefix}{}\n", &sql[line_start..line_end]));
        out.push_str(&format!("{}^\n", " ".repeat(prefix.len() + column)));
    }
    out
}
`,
};
const CREATE_TESTS = {
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
// Updated in p11-02: a row is a Vec<Value>, Rows carries the column names, a duplicate key is
// DbError::UniqueViolation, the executor runs against a Database, which finds tables by name,
// and CREATE TABLE works.
use minipg::database::Database;
use minipg::error::DbError;
use minipg::executor::{self, QueryResult};
use minipg::sql::ast::Value;
use minipg::sql::parser;
use minipg::table::Row;

/// Parses and runs one statement against the database.
fn run(db: &mut Database, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    executor::execute(statement, db)
}

/// A new database in memory. It has the users table.
fn new_db() -> Database {
    Database::memory().expect("a database in memory should start")
}

/// What a select on users returns: the column names and the rows.
fn users_rows(rows: Vec<Row>) -> QueryResult {
    QueryResult::Rows { columns: vec!["id".to_string(), "name".to_string(), "email".to_string()], rows }
}

fn row(id: i32, name: &str, email: &str) -> Row {
    vec![Value::Integer(id as i64), Value::Text(name.to_string()), Value::Text(email.to_string())]
}

#[test]
fn insert_returns_inserted() {
    let mut db = new_db();
    let result = run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    assert_eq!(result, QueryResult::Inserted, "an insert should return QueryResult::Inserted");
}

#[test]
fn select_returns_the_rows_as_data() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut db, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    let result = run(&mut db, "SELECT * FROM users").expect("the select should work");
    assert_eq!(
        result,
        users_rows(vec![row(1, "alice", "alice@example.com"), row(2, "bob", "bob@example.com")]),
        "select should return QueryResult::Rows with the column names and every row, in order"
    );
}

#[test]
fn select_where_id_uses_the_index() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut db, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    assert_eq!(run(&mut db, "SELECT * FROM users WHERE id = 2").expect("the select should work"), users_rows(vec![row(2, "bob", "bob@example.com")]), "only row 2");
    assert_eq!(run(&mut db, "SELECT * FROM users WHERE id = 3").expect("the select should work"), users_rows(vec![]), "no row 3");
}

#[test]
fn a_refused_insert_returns_the_error() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    let err = run(&mut db, "INSERT INTO users VALUES (1, 'bob', 'bob@example.com')").expect_err("a duplicate id should be refused");
    assert!(matches!(err, DbError::UniqueViolation { key: 1, .. }), "expected DbError::UniqueViolation for key 1, got {err:?}");
}

#[test]
fn other_tables_do_not_exist() {
    let mut db = new_db();
    let err = run(&mut db, "SELECT * FROM orders").expect_err("there is no table orders");
    assert_eq!(err.to_string(), "relation \"orders\" does not exist", "Postgres's message for an unknown table");
    let err = run(&mut db, "INSERT INTO orders VALUES (1)").expect_err("there is no table orders");
    assert!(matches!(err, DbError::UndefinedTable(_)), "expected DbError::UndefinedTable, got {err:?}");
}

#[test]
fn what_minipg_cannot_run_yet_is_an_error() {
    let mut db = new_db();
    for sql in ["SELECT name FROM users", "SELECT * FROM users WHERE name = 'bob'"] {
        let err = run(&mut db, sql).expect_err("this parses, but minipg cannot run it yet");
        assert!(matches!(err, DbError::FeatureNotSupported(_)), "{sql} should give DbError::FeatureNotSupported, got {err:?}");
    }
}

#[test]
fn create_table_makes_a_table_you_can_use() {
    let mut db = new_db();
    assert_eq!(run(&mut db, "CREATE TABLE pets (name varchar(10), age integer)").expect("the table is created"), QueryResult::CreatedTable, "CREATE TABLE returns CreatedTable");
    run(&mut db, "INSERT INTO pets VALUES ('rex', 3)").expect("pets takes rows now");
    assert_eq!(
        run(&mut db, "SELECT * FROM pets").expect("the select works"),
        QueryResult::Rows { columns: vec!["name".to_string(), "age".to_string()], rows: vec![vec![Value::Text("rex".to_string()), Value::Integer(3)]] },
        "the new table's columns and its row"
    );
}
`,
  'tests/sql_create_table.rs': rs`
// p11-02 step 13: CREATE TABLE makes a table, the way psql shows it, and the table stays.
mod common;

#[test]
fn create_table_answers_create_table() {
    let out = common::run("CREATE TABLE pets (name varchar(10), age integer);\nINSERT INTO pets VALUES ('rex', 3);\nSELECT * FROM pets;\n");
    assert_eq!(
        out.stdout,
        "minipg=> CREATE TABLE\nminipg=> INSERT 0 1\nminipg=>  name | age \n------+-----\n rex  |   3\n(1 row)\n\nminipg=> ",
        "the command tag CREATE TABLE, then the new table works like users"
    );
}

#[test]
fn a_table_name_can_be_used_once() {
    let out = common::run("CREATE TABLE pets (name varchar(10));\nCREATE TABLE pets (age integer);\nCREATE TABLE users (id integer);\n");
    assert_eq!(
        out.stdout,
        "minipg=> CREATE TABLE\nminipg=> ERROR:  relation \"pets\" already exists\nminipg=> ERROR:  relation \"users\" already exists\nminipg=> ",
        "Postgres's message for a name that is taken"
    );
}

#[test]
fn created_tables_are_there_after_a_restart() {
    let db = common::temp_db("create-restart");
    common::run_with_args(&[&db], "CREATE TABLE books (isbn integer primary key, title varchar(40));\nINSERT INTO books VALUES (7, 'Dune');\n");
    let out = common::run_with_args(&[&db], "INSERT INTO books VALUES (7, 'Emma');\nSELECT * FROM books;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  duplicate key value violates unique constraint \"books_pkey\"\nDETAIL:  Key (isbn)=(7) already exists.\nminipg=>  isbn | title \n------+-------\n    7 | Dune\n(1 row)\n\nminipg=> ",
        "the catalog brought books back, with its primary key and its index"
    );
}
`,
};

// CHECK
const CHECK = {
  'src/catalog.rs': rs`
//! The catalog: which tables exist and what their columns are.
//! Postgres keeps this in its system tables pg_class and pg_attribute.

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Value};
use crate::storage::page;
use crate::storage::pager::PAGE_SIZE;
use crate::table::Row;

/// A table's description: its name, and its columns in order.
#[derive(Debug, Clone, PartialEq)]
pub struct TableDef {
    pub name: String,
    pub columns: Vec<ColumnDef>,
}

impl TableDef {
    /// How many bytes one row takes: the sizes of the columns added up.
    pub fn row_size(&self) -> usize {
        self.columns.iter().map(|column| column_size(column.data_type)).sum()
    }

    /// The position of the column with this name, if there is one.
    pub fn column(&self, name: &str) -> Option<usize> {
        self.columns.iter().position(|column| column.name == name)
    }

    /// The position of the primary key column, if the table has one.
    pub fn primary_key(&self) -> Option<usize> {
        self.columns.iter().position(|column| column.primary_key)
    }

    /// Checks that minipg can store this table: column names are unique, there is at most one
    /// primary key and it is an integer, and a row fits in a page.
    pub fn check(&self) -> Result<(), DbError> {
        let mut keys = 0;
        for (i, column) in self.columns.iter().enumerate() {
            if self.columns[..i].iter().any(|earlier| earlier.name == column.name) {
                return Err(DbError::DuplicateColumn(column.name.clone()));
            }
            if column.primary_key {
                keys += 1;
                if column.data_type != DataType::Integer {
                    return Err(DbError::FeatureNotSupported("only an integer column can be a primary key".to_string()));
                }
            }
        }
        if keys > 1 {
            return Err(DbError::InvalidTableDefinition(format!("multiple primary keys for table \"{}\" are not allowed", self.name)));
        }
        let max = PAGE_SIZE - page::HEADER_SIZE;
        if self.row_size() > max {
            return Err(DbError::InvalidTableDefinition(format!("row is too big: size {}, maximum size {max}", self.row_size())));
        }
        Ok(())
    }
}

/// How many bytes a value of this type takes in a row.
pub fn column_size(data_type: DataType) -> usize {
    match data_type {
        DataType::Integer => 4,
        DataType::Varchar(max) => max,
    }
}

/// The users table every new database starts with.
pub fn users() -> TableDef {
    TableDef {
        name: "users".to_string(),
        columns: vec![
            ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: true },
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(32), primary_key: false },
            ColumnDef { name: "email".to_string(), data_type: DataType::Varchar(255), primary_key: false },
        ],
    }
}

/// The first oid of a table you create. Smaller oids are for the system, as in Postgres.
pub const FIRST_OID: u32 = 16384;
/// pg_class's own oid, which is also the name of its file.
pub const PG_CLASS_OID: u32 = 1259;
/// pg_attribute's own oid, which is also the name of its file.
pub const PG_ATTRIBUTE_OID: u32 = 1249;
/// Postgres's type oid for integer (int4).
pub const INT4_TYPE: i64 = 23;
/// Postgres's type oid for varchar.
pub const VARCHAR_TYPE: i64 = 1043;

/// pg_class: one row per table, with its oid and its name.
pub fn pg_class() -> TableDef {
    TableDef { name: "pg_class".to_string(), columns: vec![integer("oid"), name("relname")] }
}

/// pg_attribute: one row per column of every table.
pub fn pg_attribute() -> TableDef {
    TableDef {
        name: "pg_attribute".to_string(),
        columns: vec![
            integer("attrelid"),   // the oid of the table the column belongs to
            name("attname"),       // the column's name
            integer("atttypid"),   // its type: 23 integer, 1043 varchar
            integer("attlen"),     // the bytes it takes in a row
            integer("attnum"),     // its position: 1 for the first column
            integer("attprimary"), // 1 for the primary key, 0 for the others
        ],
    }
}

/// An integer column, for the catalog's own tables.
fn integer(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Integer, primary_key: false }
}

/// A name column: varchar(63), Postgres's longest name.
fn name(column: &str) -> ColumnDef {
    ColumnDef { name: column.to_string(), data_type: DataType::Varchar(63), primary_key: false }
}

/// The pg_class row that describes a table.
pub fn class_row(oid: u32, def: &TableDef) -> Row {
    vec![Value::Integer(oid as i64), Value::Text(def.name.clone())]
}

/// The pg_attribute rows that describe a table's columns, in order.
pub fn attribute_rows(oid: u32, def: &TableDef) -> Vec<Row> {
    let mut rows = Vec::new();
    for (i, column) in def.columns.iter().enumerate() {
        let type_oid = match column.data_type {
            DataType::Integer => INT4_TYPE,
            DataType::Varchar(_) => VARCHAR_TYPE,
        };
        rows.push(vec![
            Value::Integer(oid as i64),
            Value::Text(column.name.clone()),
            Value::Integer(type_oid),
            Value::Integer(column_size(column.data_type) as i64),
            Value::Integer(i as i64 + 1),
            Value::Integer(column.primary_key as i64),
        ]);
    }
    rows
}

/// The tables described by the rows of pg_class and pg_attribute, with their oids.
/// The columns of a table come back in the order their rows were stored.
pub fn read_defs(class: &[Row], attributes: &[Row]) -> Result<Vec<(u32, TableDef)>, DbError> {
    let mut defs = Vec::new();
    for class_row in class {
        let [Value::Integer(oid), Value::Text(table)] = class_row.as_slice() else {
            return Err(DbError::Corrupt("a pg_class row has the wrong shape".to_string()));
        };
        let mut columns = Vec::new();
        for attribute in attributes {
            let [Value::Integer(relid), Value::Text(column), Value::Integer(type_oid), Value::Integer(len), _, Value::Integer(primary)] =
                attribute.as_slice()
            else {
                return Err(DbError::Corrupt("a pg_attribute row has the wrong shape".to_string()));
            };
            if relid == oid {
                let data_type = match *type_oid {
                    INT4_TYPE => DataType::Integer,
                    VARCHAR_TYPE => DataType::Varchar(*len as usize),
                    other => return Err(DbError::Corrupt(format!("unknown type {other} in pg_attribute"))),
                };
                columns.push(ColumnDef { name: column.clone(), data_type, primary_key: *primary == 1 });
            }
        }
        defs.push((*oid as u32, TableDef { name: table.clone(), columns }));
    }
    Ok(defs)
}
`,
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::Stats;
use crate::table::Table;

/// All the tables of one database, and the two catalog tables that describe them.
pub struct Database {
    /// The folder that holds the files, or None for a database in memory.
    dir: Option<String>,
    /// pg_class: one row per table.
    class: Table,
    /// pg_attribute: one row per column.
    attribute: Table,
    /// The tables pg_class describes, in the order they were created.
    tables: Vec<Table>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()))
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute)
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new() };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
        } else {
            for (oid, def) in catalog::read_defs(&class_rows, &db.attribute.rows()?)? {
                let table = db.open_table(oid, def)?;
                db.tables.push(table);
            }
        }
        Ok(db)
    }

    /// The table with this oid: its file in the folder, or a new table in memory.
    fn open_table(&self, oid: u32, def: TableDef) -> Result<Table, DbError> {
        match &self.dir {
            Some(dir) => Table::open(&format!("{dir}/{oid}"), def),
            None => Ok(Table::new(def)),
        }
    }

    /// Adds a table: its rows in the catalog, then its file. The name must be new,
    /// and the definition must pass its checks.
    /// minipg cannot drop tables, so the next oid is FIRST_OID plus the number of tables.
    pub fn create_table(&mut self, def: TableDef) -> Result<(), DbError> {
        if self.table_mut(&def.name).is_ok() {
            return Err(DbError::DuplicateTable(def.name));
        }
        def.check()?;
        let oid = catalog::FIRST_OID + self.tables.len() as u32;
        self.class.insert(catalog::class_row(oid, &def))?;
        for row in catalog::attribute_rows(oid, &def) {
            self.attribute.insert(row)?;
        }
        let table = self.open_table(oid, def)?;
        self.tables.push(table);
        Ok(())
    }

    /// The table with this name. Any other name is an error, as in Postgres.
    pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError> {
        match self.tables.iter_mut().find(|table| table.def().name == name) {
            Some(table) => Ok(table),
            None => Err(DbError::UndefinedTable(name.to_string())),
        }
    }

    /// What the buffer pools of your tables have done, added up. The catalog is not counted.
    pub fn stats(&self) -> Stats {
        let mut total = Stats { frames: 0, hits: 0, misses: 0, evictions: 0 };
        for table in &self.tables {
            let stats = table.stats();
            total.frames += stats.frames;
            total.hits += stats.hits;
            total.misses += stats.misses;
            total.evictions += stats.evictions;
        }
        total
    }

    /// Writes every changed page of the catalog and of every table to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        Ok(())
    }
}
`,
  'src/error.rs': rs`
//! DbError: the one error type for all of minipg.

use std::fmt;
use std::io;

/// Everything that can go wrong in minipg.
/// Display gives the message Postgres would print after "ERROR:  ".
#[derive(Debug)]
pub enum DbError {
    /// A token that does not fit the grammar, and the byte where it starts.
    SyntaxError { near: String, position: usize },
    /// The statement ended before it was complete. The position is the end of the statement.
    UnexpectedEnd { position: usize },
    /// A string literal with no closing quote: the text from the opening quote on, and where it starts.
    UnterminatedString { text: String, position: usize },
    /// A value that should be an integer is not one.
    InvalidInteger(String),
    /// Reading input or writing output failed.
    Io(io::Error),
    /// The B-tree already holds this key.
    DuplicateKey(i32),
    /// A row with this primary key already exists in the table.
    UniqueViolation { table: String, column: String, key: i32 },
    /// A text value is longer than its column allows.
    ValueTooLong { max: usize },
    /// Stored bytes that do not make sense: a row or a file that was damaged.
    Corrupt(String),
    /// Every frame of the buffer pool holds a pinned page: there is nowhere to put another.
    NoFreeBuffer,
    /// A table name that minipg does not know.
    UndefinedTable(String),
    /// CREATE TABLE with the name of a table that exists.
    DuplicateTable(String),
    /// CREATE TABLE with two columns of the same name.
    DuplicateColumn(String),
    /// CREATE TABLE describing a table minipg cannot store. Holds the whole message.
    InvalidTableDefinition(String),
    /// Valid SQL that minipg cannot run yet. Holds the whole message.
    FeatureNotSupported(String),
    /// An INSERT gave more values than the table has columns.
    TooManyValues,
    /// An INSERT gave no value for this column of this table, and the column cannot be empty.
    NotNull { table: String, column: String },
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError { near, .. } => write!(f, "syntax error at or near \"{near}\""),
            DbError::UnexpectedEnd { .. } => write!(f, "syntax error at end of input"),
            DbError::UnterminatedString { text, .. } => write!(f, "unterminated quoted string at or near \"{text}\""),
            DbError::InvalidInteger(text) => {
                write!(f, "invalid input syntax for type integer: \"{text}\"")
            }
            DbError::Io(err) => write!(f, "could not read or write: {err}"),
            DbError::DuplicateKey(key) => write!(f, "key {key} is already in the index"),
            DbError::UniqueViolation { table, column, key } => write!(
                f,
                "duplicate key value violates unique constraint \"{table}_pkey\"\nDETAIL:  Key ({column})=({key}) already exists."
            ),
            DbError::ValueTooLong { max } => {
                write!(f, "value too long for type character varying({max})")
            }
            DbError::Corrupt(message) => write!(f, "{message}"),
            DbError::NoFreeBuffer => write!(f, "no unpinned buffers available"),
            DbError::UndefinedTable(name) => write!(f, "relation \"{name}\" does not exist"),
            DbError::DuplicateTable(name) => write!(f, "relation \"{name}\" already exists"),
            DbError::DuplicateColumn(name) => write!(f, "column \"{name}\" specified more than once"),
            DbError::InvalidTableDefinition(message) => write!(f, "{message}"),
            DbError::FeatureNotSupported(message) => write!(f, "{message}"),
            DbError::TooManyValues => write!(f, "INSERT has more expressions than target columns"),
            DbError::NotNull { table, column } => write!(
                f,
                "null value in column \"{column}\" of relation \"{table}\" violates not-null constraint"
            ),
        }
    }
}

impl DbError {
    /// Where in the statement the error is, as a byte offset, if it is a syntax error.
    pub fn position(&self) -> Option<usize> {
        match self {
            DbError::SyntaxError { position, .. }
            | DbError::UnexpectedEnd { position }
            | DbError::UnterminatedString { position, .. } => Some(*position),
            _ => None,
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
`,
};
const CHECK_TESTS = {
  'tests/catalog_check.rs': rs`
// p11-02 step 14: CREATE TABLE refuses a table minipg cannot store, with Postgres's messages.
mod common;

use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::sql::ast::{ColumnDef, DataType};

fn column(name: &str, data_type: DataType, primary_key: bool) -> ColumnDef {
    ColumnDef { name: name.to_string(), data_type, primary_key }
}

fn table(columns: Vec<ColumnDef>) -> TableDef {
    TableDef { name: "t".to_string(), columns }
}

#[test]
fn a_good_definition_passes() {
    assert!(catalog::users().check().is_ok(), "users is fine");
    assert!(table(vec![column("a", DataType::Varchar(4094), false)]).check().is_ok(), "a row of exactly 4094 bytes fills a page, and fits");
}

#[test]
fn column_names_must_differ() {
    let err = table(vec![column("a", DataType::Integer, false), column("a", DataType::Integer, false)]).check().expect_err("two columns named a");
    assert!(matches!(err, DbError::DuplicateColumn(_)), "expected DbError::DuplicateColumn, got {err:?}");
    assert_eq!(err.to_string(), "column \"a\" specified more than once", "Postgres's message");
}

#[test]
fn one_primary_key_at_most() {
    let err = table(vec![column("a", DataType::Integer, true), column("b", DataType::Integer, true)]).check().expect_err("two primary keys");
    assert_eq!(err.to_string(), "multiple primary keys for table \"t\" are not allowed", "Postgres's message");
}

#[test]
fn the_primary_key_must_be_an_integer() {
    let err = table(vec![column("a", DataType::Varchar(10), true)]).check().expect_err("the B-tree holds i32 keys only");
    assert!(matches!(err, DbError::FeatureNotSupported(_)), "Postgres can do this, minipg cannot: expected FeatureNotSupported, got {err:?}");
}

#[test]
fn a_row_must_fit_in_a_page() {
    let err = table(vec![column("a", DataType::Varchar(4000), false), column("b", DataType::Varchar(100), false)]).check().expect_err("4100 bytes do not fit");
    assert_eq!(err.to_string(), "row is too big: size 4100, maximum size 4094", "a page has 4096 bytes, minus the 2-byte header");
}

#[test]
fn create_table_runs_the_checks() {
    let out = common::run("CREATE TABLE t (a integer, a integer);\nINSERT INTO t VALUES (1, 2);\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  column \"a\" specified more than once\nminipg=> ERROR:  relation \"t\" does not exist\nminipg=> ",
        "a refused CREATE TABLE makes no table"
    );
}
`,
};

// DT
const DT = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::Stats;
use crate::table::Table;

/// All the tables of one database, and the two catalog tables that describe them.
pub struct Database {
    /// The folder that holds the files, or None for a database in memory.
    dir: Option<String>,
    /// pg_class: one row per table.
    class: Table,
    /// pg_attribute: one row per column.
    attribute: Table,
    /// The tables pg_class describes, in the order they were created.
    tables: Vec<Table>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()))
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute)
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new() };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
        } else {
            for (oid, def) in catalog::read_defs(&class_rows, &db.attribute.rows()?)? {
                let table = db.open_table(oid, def)?;
                db.tables.push(table);
            }
        }
        Ok(db)
    }

    /// The table with this oid: its file in the folder, or a new table in memory.
    fn open_table(&self, oid: u32, def: TableDef) -> Result<Table, DbError> {
        match &self.dir {
            Some(dir) => Table::open(&format!("{dir}/{oid}"), def),
            None => Ok(Table::new(def)),
        }
    }

    /// Adds a table: its rows in the catalog, then its file. The name must be new,
    /// and the definition must pass its checks.
    /// minipg cannot drop tables, so the next oid is FIRST_OID plus the number of tables.
    pub fn create_table(&mut self, def: TableDef) -> Result<(), DbError> {
        if self.table_mut(&def.name).is_ok() {
            return Err(DbError::DuplicateTable(def.name));
        }
        def.check()?;
        let oid = catalog::FIRST_OID + self.tables.len() as u32;
        self.class.insert(catalog::class_row(oid, &def))?;
        for row in catalog::attribute_rows(oid, &def) {
            self.attribute.insert(row)?;
        }
        let table = self.open_table(oid, def)?;
        self.tables.push(table);
        Ok(())
    }

    /// The table with this name. Any other name is an error, as in Postgres.
    pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError> {
        match self.tables.iter_mut().find(|table| table.def().name == name) {
            Some(table) => Ok(table),
            None => Err(DbError::UndefinedTable(name.to_string())),
        }
    }

    /// The names of the tables, sorted, as \dt lists them.
    pub fn table_names(&self) -> Vec<String> {
        let mut names: Vec<String> = self.tables.iter().map(|table| table.def().name.clone()).collect();
        names.sort();
        names
    }

    /// What the buffer pools of your tables have done, added up. The catalog is not counted.
    pub fn stats(&self) -> Stats {
        let mut total = Stats { frames: 0, hits: 0, misses: 0, evictions: 0 };
        for table in &self.tables {
            let stats = table.stats();
            total.frames += stats.frames;
            total.hits += stats.hits;
            total.misses += stats.misses;
            total.evictions += stats.evictions;
        }
        total
    }

    /// Writes every changed page of the catalog and of every table to disk.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        Ok(())
    }
}
`,
  'src/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
use crate::executor::QueryResult;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::Stats;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::CreatedTable => "CREATE TABLE\n".to_string(),
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows { columns, rows } => format_rows(columns, rows),
    }
}

/// Rows as a psql table: a centred header, a rule, aligned values, a row count, a blank line.
pub fn format_rows(columns: &[String], rows: &[Row]) -> String {
    // A column is as wide as its widest value, and never narrower than its name.
    let mut widths: Vec<usize> = columns.iter().map(|name| name.chars().count()).collect();
    for row in rows {
        for (width, value) in widths.iter_mut().zip(row) {
            *width = (*width).max(text(value).chars().count());
        }
    }

    let header: Vec<String> = columns.iter().zip(&widths).map(|(name, &width)| center(name, width)).collect();
    let rule: Vec<String> = widths.iter().map(|width| "-".repeat(width + 2)).collect();
    let mut out = format!(" {} \n{}\n", header.join(" | "), rule.join("+"));
    for row in rows {
        let mut cells = Vec::new();
        for (i, (value, &width)) in row.iter().zip(&widths).enumerate() {
            // Numbers line up on the right, text on the left. The last column gets no padding.
            cells.push(match value {
                Value::Integer(n) => format!("{n:>width$}"),
                Value::Text(t) if i + 1 == widths.len() => t.clone(),
                Value::Text(t) => format!("{t:<width$}"),
            });
        }
        out.push_str(&format!(" {}\n", cells.join(" | ")));
    }
    let noun = if rows.len() == 1 { "row" } else { "rows" };
    out.push_str(&format!("({} {noun})\n\n", rows.len()));
    out
}

/// The list of tables, as psql's \dt shows it: a title centred over a table of four columns.
/// minipg has one schema (public), and every table belongs to the user minipg.
pub fn format_tables(names: &[String]) -> String {
    let columns = vec!["Schema".to_string(), "Name".to_string(), "Type".to_string(), "Owner".to_string()];
    let mut rows = Vec::new();
    for name in names {
        rows.push(vec![Value::Text("public".to_string()), Value::Text(name.clone()), Value::Text("table".to_string()), Value::Text("minipg".to_string())]);
    }
    let table = format_rows(&columns, &rows);
    let width = table.lines().nth(1).map_or(0, |rule| rule.len()); // the rule is as wide as the table
    let title = "List of relations";
    format!("{}{title}\n{table}", " ".repeat(width.saturating_sub(title.len()) / 2))
}

/// A value as psql shows it: a number in digits, text as it is.
fn text(value: &Value) -> String {
    match value {
        Value::Integer(n) => n.to_string(),
        Value::Text(t) => t.clone(),
    }
}

/// Centres text in a field of the given width, like psql's headers. An odd space goes on the right.
fn center(text: &str, width: usize) -> String {
    let space = width - text.chars().count();
    format!("{}{text}{}", " ".repeat(space / 2), " ".repeat(space - space / 2))
}

/// The buffer pool's counters, one per line, for \stats.
pub fn format_stats(stats: &Stats) -> String {
    format!(
        "frames: {}\nhits: {}\nmisses: {}\nevictions: {}\n",
        stats.frames, stats.hits, stats.misses, stats.evictions
    )
}

/// An error the way psql shows it: ERROR:, two spaces, the message. A syntax error also
/// shows the line of the statement where it is, and a caret (^) under the spot.
pub fn format_error(err: &DbError, sql: &str) -> String {
    let mut out = format!("ERROR:  {err}\n");
    if let Some(position) = err.position() {
        let line_start = sql[..position].rfind('\n').map_or(0, |i| i + 1);
        let line_end = sql[position..].find('\n').map_or(sql.len(), |i| position + i);
        let prefix = format!("LINE {}: ", sql[..position].matches('\n').count() + 1);
        let column = sql[line_start..position].chars().count(); // characters, like the widths in format_rows
        out.push_str(&format!("{prefix}{}\n", &sql[line_start..line_end]));
        out.push_str(&format!("{}^\n", " ".repeat(prefix.len() + column)));
    }
    out
}
`,
  'src/meta.rs': rs`
//! Meta-commands: the backslash commands that psql handles itself, like \q.

/// A backslash command the REPL understands.
#[derive(Debug, PartialEq)]
pub enum MetaCommand {
    /// \q: leave minipg.
    Quit,
    /// \?: list the backslash commands.
    Help,
    /// \stats: show what the buffer pool has done.
    Stats,
    /// \dt: list the tables.
    ListTables,
    /// A command minipg does not know. Holds its name, like "\dx".
    Unknown(String),
}

/// What \? prints. Laid out like psql's own help.
pub const HELP: &str = "General
  \\q                     quit minipg
  \\stats                 show buffer pool hits, misses and evictions

Help
  \\?                     show help on backslash commands

Informational
  \\dt                    list tables
";

/// Reads a meta-command from a trimmed line that starts with a backslash.
/// Only the first word is the command: "\q now" is \q.
pub fn parse(line: &str) -> MetaCommand {
    let name = line.split_whitespace().next().unwrap_or(line);
    match name {
        "\\q" => MetaCommand::Quit,
        "\\?" => MetaCommand::Help,
        "\\stats" => MetaCommand::Stats,
        "\\dt" => MetaCommand::ListTables,
        _ => MetaCommand::Unknown(name.to_string()),
    }
}
`,
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::database::Database;
use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::sql::{lexer, parser};

/// Runs the REPL on a new database in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Database::memory()?, input, output)
}

/// Runs the REPL on the given database, until \q or the end of the input,
/// then writes the changed pages of its tables to disk.
/// A statement ends at a semicolon, so it can take several lines, and a line can hold several.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run_with(mut db: Database, mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    let mut buffer = String::new(); // the statement typed so far, waiting for its semicolon
    loop {
        let prompt = if buffer.is_empty() { "minipg=> " } else { "minipg-> " };
        write!(output, "{prompt}")?;
        output.flush()?;

        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            // End of input. Like psql reading a file, run a last statement that has no semicolon.
            if !buffer.is_empty() {
                run_and_report(buffer.trim(), &mut db, &mut output)?;
            }
            break;
        }

        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('\\') {
            match meta::parse(line) {
                MetaCommand::Quit => break,
                MetaCommand::Help => write!(output, "{}", meta::HELP)?,
                MetaCommand::Stats => write!(output, "{}", format::format_stats(&db.stats()))?,
                MetaCommand::ListTables => write!(output, "{}", format::format_tables(&db.table_names()))?,
                MetaCommand::Unknown(name) => {
                    writeln!(output, "invalid command {name}")?;
                    writeln!(output, "Try \\? for help.")?;
                }
            }
            continue;
        }
        buffer.push_str(line);
        buffer.push('\n');
        while let Some(end) = lexer::statement_end(&buffer) {
            let statement: String = buffer.drain(..=end).collect();
            let sql = statement.trim();
            if sql != ";" {
                run_and_report(sql, &mut db, &mut output)?;
            }
        }
        if buffer.trim().is_empty() {
            buffer.clear();
        }
    }
    db.flush()
}

/// Runs one statement and prints its result, or its error. Only a failed write is returned.
fn run_and_report(sql: &str, db: &mut Database, output: &mut impl Write) -> Result<(), DbError> {
    if let Err(err) = run_statement(sql, db, output) {
        write!(output, "{}", format::format_error(&err, sql))?;
    }
    Ok(())
}

/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, db: &mut Database, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, db)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`,
};
const DT_TESTS = {
  'tests/meta.rs': rs`
// Refactor step: the meta-commands now live in the library, in src/meta.rs.
// These tests call the library directly. No process, no terminal: just a function call.
// Updated in p11-02: \dt is a real command now, so the unknown command in these tests is \dx.
use minipg::meta::{self, MetaCommand};

#[test]
fn backslash_q_is_the_quit_command() {
    assert_eq!(meta::parse("\\q"), MetaCommand::Quit, "meta::parse(\"\\q\") should return MetaCommand::Quit");
}

#[test]
fn words_after_the_command_are_ignored() {
    assert_eq!(meta::parse("\\q now"), MetaCommand::Quit, "only the first word is the command, so \"\\q now\" is Quit");
}

#[test]
fn other_commands_are_unknown_and_keep_their_name() {
    assert_eq!(
        meta::parse("\\dx users"),
        MetaCommand::Unknown("\\dx".to_string()),
        "\"\\dx users\" is the unknown command \\dx: Unknown should hold just the name, \"\\dx\""
    );
}
`,
  'tests/meta_dt.rs': rs`
// p11-02 step 15: \dt lists the tables the way psql does.
mod common;

use minipg::format;
use minipg::meta::{self, MetaCommand};

#[test]
fn backslash_dt_is_a_meta_command() {
    assert_eq!(meta::parse("\\dt"), MetaCommand::ListTables, "meta::parse(\"\\dt\") should return MetaCommand::ListTables");
    assert!(meta::HELP.contains("\\dt"), "\\? should list \\dt");
}

#[test]
fn the_list_has_a_centred_title() {
    let expected = concat!(
        "        List of relations\n",
        " Schema | Name  | Type  | Owner  \n",
        "--------+-------+-------+--------\n",
        " public | users | table | minipg\n",
        "(1 row)\n",
        "\n",
    );
    assert_eq!(
        format::format_tables(&["users".to_string()]),
        expected,
        "the table is 33 characters wide and the title 17, so the title gets (33 - 17) / 2 = 8 spaces"
    );
}

#[test]
fn dt_lists_every_table_by_name() {
    let out = common::run("CREATE TABLE pets (name varchar(10));\nCREATE TABLE books (isbn integer);\n\\dt\n");
    let expected = concat!(
        "minipg=> CREATE TABLE\n",
        "minipg=> CREATE TABLE\n",
        "minipg=>         List of relations\n",
        " Schema | Name  | Type  | Owner  \n",
        "--------+-------+-------+--------\n",
        " public | books | table | minipg\n",
        " public | pets  | table | minipg\n",
        " public | users | table | minipg\n",
        "(3 rows)\n",
        "\n",
        "minipg=> ",
    );
    assert_eq!(out.stdout, expected, "the tables sorted by name, as psql sorts them");
}
`,
  'tests/repl_unknown.rs': rs`
// Step 4: unknown meta-commands answer like psql does.
// Updated in p11-02: \dt is a real command now, so the unknown command in these tests is \dx.
mod common;

#[test]
fn unknown_command_says_so() {
    let out = common::run("\\foo\n");
    assert_eq!(
        out.stdout, "minipg=> invalid command \\foo\nTry \\? for help.\nminipg=> ",
        "an unknown backslash command should print two lines, like psql, then prompt again"
    );
}

#[test]
fn only_the_first_word_is_the_command() {
    let out = common::run("\\dx users\n");
    assert!(
        out.stdout.contains("invalid command \\dx\n"),
        "the command is the first word only (\\dx), not the whole line. Got {:?}",
        out.stdout
    );
}

#[test]
fn backslash_q_followed_by_a_word_still_quits() {
    let out = common::run("\\q now\nb\n");
    assert_eq!(out.stdout, "minipg=> ", "\\q now is the \\q command, so minipg should quit");
}
`,
};

export default {
  goal: "Replace the hard-coded users table with a catalog: table definitions stored as rows in pg_class and pg_attribute, rows of any shape, a folder with one file per table, CREATE TABLE, and psql's \\dt.",
  sections: [
    {
      type: 'read', id: 'why', title: 'A table needs a description',
      blocks: [
        "Today minipg knows one table, and its shape is spread over the code. `row.rs` says a row is 291 bytes. `format.rs` writes the header `id | name | email`. The executor turns three values into a `Row` with fields `id`, `name` and `email`. A second table would need a copy of all of it.",
        "A database solves this with a **catalog**: a description of every table, kept as data. The code reads the description and works for any table. Here is the users table as a description:",
        { code: rs`
users
  id     integer       primary key
  name   varchar(32)
  email  varchar(255)` },
        "Each column has a name and a type, and the type says how many bytes the column takes in a row. Add the sizes in order and you have every offset:",
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="The users definition has three columns: id integer 4 bytes, name varchar(32) 32 bytes, email varchar(255) 255 bytes. Arrows go to a row of bytes: id at offset 0, name at offset 4, email at offset 36, ending at 291. A pets definition with name varchar(10) and age integer gives a 14-byte row: name at 0, age at 10">
  <text x="10" y="20" class="lbl">the definition (data)</text>
  <rect x="10" y="30" width="200" height="90" rx="3" class="hot"/>
  <text x="22" y="52" class="mono">id    integer</text>
  <text x="22" y="76" class="mono">name  varchar(32)</text>
  <text x="22" y="100" class="mono">email varchar(255)</text>
  <path class="arrow" d="M210 75 L260 75"/>
  <text x="270" y="20" class="lbl">one users row: 4 + 32 + 255 = 291 bytes</text>
  <rect x="270" y="50" width="40" height="40" class="box"/><text x="276" y="75" class="mono">id</text>
  <rect x="310" y="50" width="90" height="40" class="box"/><text x="318" y="75" class="mono">name</text>
  <rect x="400" y="50" width="230" height="40" class="box"/><text x="410" y="75" class="mono">email</text>
  <text x="270" y="108" class="lbl">0</text><text x="310" y="108" class="lbl">4</text><text x="400" y="108" class="lbl">36</text><text x="606" y="108" class="lbl">291</text>
  <rect x="10" y="150" width="200" height="56" rx="3" class="hot"/>
  <text x="22" y="172" class="mono">name  varchar(10)</text>
  <text x="22" y="196" class="mono">age   integer</text>
  <path class="arrow" d="M210 178 L260 178"/>
  <rect x="270" y="158" width="110" height="40" class="box"/><text x="280" y="183" class="mono">name</text>
  <rect x="380" y="158" width="44" height="40" class="box"/><text x="388" y="183" class="mono">age</text>
  <text x="270" y="216" class="lbl">0</text><text x="374" y="216" class="lbl">10</text><text x="418" y="216" class="lbl">14</text>
</svg>`, caption: 'The same code lays out any row once it has the list of columns.' },
        { code: rs`
fn main() {
    // (name, bytes) for each column of users
    let columns = [("id", 4), ("name", 32), ("email", 255)];
    let mut offset = 0;
    for (name, size) in columns {
        println!("{name:6} starts at byte {offset:3} and takes {size} bytes");
        offset += size;
    }
    println!("a row is {offset} bytes");
}`, run: true },
        "`columns` is an array of **tuples**. Each one, like `(\"id\", 4)`, groups a name and a size. `for (name, size) in columns` takes each tuple apart into two variables. In `{name:6}` and `{offset:3}`, the number after the colon is the minimum width, so the output lines up.",
        { mem: "A description costs almost nothing: users is three short strings and a few numbers, under 200 bytes in memory. The rows stay the same bytes on disk as before. Only the code that finds the offsets changes: it adds column sizes at run time instead of reading constants." },
        { pg: "Postgres keeps its catalog in ordinary tables. `pg_class` has one row per table (and per index, view and sequence), and `pg_attribute` has one row per column, with its type (`atttypid`), its size (`attlen`) and its position (`attnum`). Try `SELECT attname, atttypid, attlen, attnum FROM pg_attribute WHERE attrelid = 'users'::regclass AND attnum > 0;` in psql. You will build minipg's catalog the same way." },
        { terms: [
          ['catalog', 'The data that describes the database itself, like which tables exist and what their columns are.'],
          ['table definition', 'One table\'s description, with its name and its columns, each with a name, a type and a primary key flag.'],
        ] },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-size', q: 'A table has the columns `a integer`, `b varchar(20)`, `c integer`. How many bytes is one row, and where does `c` start?', choices: ['28 bytes, `c` at 24', '28 bytes, `c` at 20', '24 bytes, `c` at 24'], answer: 0,
          explain: '4 + 20 + 4 = 28. `c` comes after `a` (4 bytes) and `b` (20 bytes), so it starts at 24.' },
        { id: 'q-hard', q: 'Which of these does a catalog let minipg stop hard-coding?', choices: ['The column names in the printed header', 'The page size of 4096 bytes', 'The prompt `minipg=> `'], answer: 0,
          explain: 'The header comes from the table\'s columns. The page size and the prompt are the same for every table.' },
        { id: 'q-pg', q: 'In Postgres, where is the list of a table\'s columns stored?', choices: ['In the table `pg_attribute`, one row per column', 'In a header at the start of the table\'s file', 'Only in memory, rebuilt from the SQL on each start'], answer: 0,
          explain: 'The catalog is made of ordinary tables. `pg_attribute` has a row for every column of every table.' },
      ],
    },
    {
      type: 'task', id: 't-def', kind: 'build', title: 'Describe a table',
      focus: 'src/catalog.rs',
      blocks: [
        "Start `src/catalog.rs` (and `pub mod catalog;` in `lib.rs`). A table definition reuses the parser's `ColumnDef`, so a `CREATE TABLE` can turn into one later.",
        { code: rs`
pub struct TableDef {
    pub name: String,
    pub columns: Vec<ColumnDef>, // from sql::ast: name, data_type, primary_key
}`, file: 'src/catalog.rs' },
        { table: { head: ['Item', 'Does'], rows: [
          ['`column_size(DataType) -> usize`', 'integer: 4 bytes, varchar(n): n bytes'],
          ['`TableDef::row_size()`', 'the column sizes added up'],
          ['`TableDef::column(name) -> Option<usize>`', 'the position of the column with that name'],
          ['`TableDef::primary_key() -> Option<usize>`', 'the position of the column marked `primary_key`'],
          ['`users() -> TableDef`', 'the users table: `id integer primary key, name varchar(32), email varchar(255)`'],
        ] } },
        "Derive `Debug, Clone, PartialEq` on `TableDef`. Read `tests/catalog_def.rs`.",
      ],
      newHere: [
        { name: '`src/catalog.rs` and `pub mod catalog;`', what: '`src/catalog.rs` is a new module in its own file. `pub mod catalog;` in `lib.rs` adds it to the library, so other modules and tests can use `catalog::...` (lesson 1.13).' },
        { name: '`ColumnDef` and `DataType`', what: 'Both are the parser\'s types from lesson 11.1. A `ColumnDef` has a `name: String`, a `data_type: DataType` and a `primary_key: bool`. `DataType` is an enum, `Integer` or `Varchar(usize)`, whose number is the longest length in bytes.' },
        { name: '`pub columns: Vec<ColumnDef>`', what: '`columns` is a growable list of column descriptions, in the order the table declares them. `pub` lets code outside the module read the field.' },
        { name: '`Option<usize>` as a return type', what: 'It returns `Some(position)` for a found column, or `None` (lesson 1.10). A position is a `usize`, the type Rust uses for indexes and lengths.' },
        { name: '`use minipg::catalog::{self, TableDef};` in the tests', what: 'It imports two names at once. `self` is the module itself, so the test can write `catalog::users()`. `TableDef` imports the type, so the test can write `TableDef { ... }` without a path.' },
        { name: '`.map(|c| c.name.as_str()).collect()` in the tests', what: 'It turns each column into its name. `as_str()` borrows a `&str` from a `String` without copying. `collect()` gathers the names into the `Vec<&str>` the `let` asks for.' },
        { name: '`assert_eq!(names, ["id", "name", "email"])`', what: '`assert_eq!` compares a `Vec<&str>` with an array, element by element. A `Vec` and an array that hold the same values are equal.' },
      ],
      tests: DEF_TESTS,
      solution: DEF,
      why: [
        { name: '`TableDef` reuses the parser\'s `ColumnDef`',
          what: 'A `TableDef` holds the same `ColumnDef` values that `CREATE TABLE` produces.',
          why: 'A `CREATE TABLE` becomes a `TableDef` by moving its list of columns in. A separate catalog column type would need a function that copies each field across.' },
        { name: '`#[derive(Debug, Clone, PartialEq)]` on `TableDef`',
          what: '`derive` asks the compiler to write three traits for you. `Debug` prints with `{:?}`, `Clone` copies with `.clone()`, and `PartialEq` compares with `==`.',
          why: 'Tests need `PartialEq` for `assert_eq!`, and `Debug` to print the values when it fails. `Clone` lets later code keep its own copy of a definition. Rust adds none of these unless you ask, because each one has a cost or a meaning you might not want.' },
        { name: '`column_size(data_type: DataType) -> usize`',
          what: '`column_size` maps a type to its size: 4 for an integer, n for `varchar(n)`.',
          why: 'It takes `DataType` by value because the type is `Copy`, a small value that Rust copies bit for bit, like an integer. It lives outside `impl TableDef` because the row module needs one column\'s size and has no `TableDef`. It returns `usize` because sizes become ranges like `bytes[offset..end]`, and ranges need `usize`.' },
        { name: '`self.columns.iter().map(...).sum()`',
          what: '`iter()` walks the columns by reference, `map` turns each into its size, and `sum()` adds them.',
          why: 'It is one line, and it reads as the rule that the row size is the sum of the column sizes. A `for` loop with `let mut total = 0` does the same. `sum()` knows to make a `usize` from the function\'s return type.',
          blocks: [{ code: rs`
let mut total = 0;
for column in &self.columns {
    total += column_size(column.data_type);
}
total` }] },
        { name: 'The row size is computed each time',
          what: '`row_size()` walks the columns on every call. `TableDef` has no `row_size` field.',
          why: 'A stored size could disagree with the columns if one changed and the other did not. Adding up a handful of numbers is cheap, so we keep one source of truth.' },
        { name: '`.position(|column| column.name == name)`',
          what: '`position` returns `Some(index)` of the first item for which the closure gives `true`, or `None` if no item matches. Lesson 9.1 used it to find a free frame.',
          why: 'It does the whole search in one call. A `for` loop with `enumerate()` and an early `return Some(i)` is the longer version.' },
        { name: '`column` and `primary_key` return a position',
          what: '`column` and `primary_key` both give back a `usize` index into `columns`.',
          why: 'A row is about to become a list of values in column order, so code can take the value with `row[i]`. A `&ColumnDef` would give the name and type, but not where the value sits.' },
        { name: '`users()` is a function',
          what: 'Each call builds a fresh `TableDef` for the users table.',
          why: 'A `const` cannot hold it, because `String` and `Vec` allocate memory on the heap. A `const` is made while the program compiles, before any heap exists. A function makes the value at run time.' },
      ],
      hints: [
        "`ColumnDef` and `DataType` live in `crate::sql::ast`. `DataType` is `Copy`, so `column_size(column.data_type)` copies it out of the borrowed column.",
        "An iterator does `row_size` in one line: map each column to its size, then `.sum()`.",
        { code: rs`
pub fn column(&self, name: &str) -> Option<usize> {
    self.columns.iter().position(|column| column.name == name)
}` },
        "`primary_key` is the same shape as `column`, with `column.primary_key` as the test.",
      ],
    },
    {
      type: 'task', id: 't-encode', kind: 'build', title: 'Encode a row from its columns',
      focus: 'src/row.rs',
      blocks: [
        "Add a second way to make row bytes, next to the old `serialize`. It takes the values and the columns:",
        { code: rs`
pub fn encode(values: &[Value], columns: &[ColumnDef]) -> Result<Vec<u8>, DbError>`, file: 'src/row.rs' },
        { list: [
          'Walk values and columns together. An integer column takes a `Value::Integer` as 4 bytes little-endian. A value outside `i32` is `InvalidInteger`.',
          'A `varchar(n)` column takes a `Value::Text`: its UTF-8 bytes, then zeros up to n. Longer text is `ValueTooLong { max: n }`.',
          'Any other pair (text for an integer column, for example) is `Corrupt`, and so is a count of values that differs from the count of columns. The executor converts values before they get here, so these mean a bug.',
        ] },
        "For users this gives the same 291 bytes as `serialize`. The next steps switch the table over and remove `serialize`. Read `tests/row_encode.rs`.",
      ],
      newHere: [
        { name: '`Value`', what: '`Value` is the enum from lesson 11.1 for one SQL value: `Integer(i64)` or `Text(String)`.' },
        { name: '`&[Value]` and `&[ColumnDef]`', what: 'These are slices, borrowed views of a run of values or columns (lesson 1.8). A `&Vec<Value>` turns into a `&[Value]` when passed.' },
        { name: '`Result<Vec<u8>, DbError>`', what: '`encode` returns the row\'s bytes in a growable list, or an error. The old `serialize` returned a fixed-size array, `[u8; ROW_SIZE]`.' },
        { name: '`b"alice"` in the tests', what: 'This is a byte string literal, the text\'s bytes as a `&[u8; 5]`. It compares with a slice of a byte vector.' },
        { name: '`3i32.to_le_bytes()` and `&[0; 7]` in the tests', what: 'The `i32` in `3i32` is a suffix that gives the number its type. `[0; 7]` is an array of seven zeros. `expected.extend_from_slice(...)` appends those bytes to a `Vec<u8>`.' },
        { name: '`3_000_000_000` in the tests', what: '`3_000_000_000` is three billion, because Rust ignores underscores in numbers. That is bigger than the largest `i32`, 2147483647.' },
        { name: '`{{ max: 10 }}` in a test message', what: '`{{` and `}}` print one literal brace each. Inside a format string, `{` starts a placeholder.' },
      ],
      tests: ENCODE_TESTS,
      solution: ENCODE,
      why: [
        { name: 'The length check comes first',
          what: '`if values.len() != columns.len()` returns `Corrupt` before any byte is written.',
          why: 'The loop below uses `zip`, which stops quietly at the end of the shorter list. Without the check, a missing value would give a short row and no error.' },
        { name: '`values.iter().zip(columns)`',
          what: '`zip` walks two lists side by side and gives pairs: the first value with the first column, then the second with the second.',
          why: 'Each value needs its own column to know how to become bytes. A loop over `0..values.len()` with `values[i]` and `columns[i]` does the same, with an index to get wrong.' },
        { name: '`match (column.data_type, value)`',
          what: 'The match looks at a pair, a **tuple**, and each arm matches both halves at once. `_` catches every pair no other arm matched.',
          why: 'The right action depends on both the column type and the value kind. A tuple match lists the two good pairs and sends the rest to one error arm. Two nested `match`es would need an error arm inside each.' },
        { name: '`i32::try_from(*n).map_err(...)?`',
          what: '`try_from` converts an `i64` to an `i32`, and returns `Err` when the number does not fit. `map_err` swaps that error for `InvalidInteger`, and `?` returns it (lesson 11.1). `*n` reads the `i64` behind the pattern\'s reference.',
          why: 'An integer column stores 4 bytes, but a `Value::Integer` holds an `i64`. `n as i32` would also compile, but it cuts the number silently, so three billion becomes negative. `try_from` refuses instead.' },
        { name: '`bytes.extend_from_slice(&n.to_le_bytes())`',
          what: 'This line appends the 4 little-endian bytes of the `i32` to the end of the vector, as in lesson 6.1.',
          why: 'The row grows column by column, so nobody has to compute an offset.' },
        { name: '`bytes.resize(bytes.len() + max - text.len(), 0)`',
          what: '`resize(new_len, 0)` grows a `Vec` to `new_len` items and fills the new places with `0`.',
          why: 'It writes the zero padding after the text in one call. The new length is the bytes so far plus what is left of the column. The `if text.len() > max` check above keeps `max - text.len()` from going below zero.' },
        { name: '`Vec<u8>` for the row bytes',
          what: 'The row is a growable vector of bytes.',
          why: 'An array\'s length must be known when the program compiles. A row\'s size now depends on the table\'s columns, known only at run time. The cost is one heap allocation per row encoded.' },
        { name: 'A wrong pair is `Corrupt`',
          what: 'Text for an integer column, or the wrong number of values, returns `DbError::Corrupt`.',
          why: 'The executor converts values to their column types before `encode`, so a wrong pair here means minipg has a bug. `Corrupt` reports it, and the program keeps running.' },
        { name: '`serialize` stays for now',
          what: 'The old function and the new one live side by side for a few steps.',
          why: 'Each step changes one thing and keeps the tests green. The table uses `serialize` until step 5 switches it to `encode` and deletes the old code.' },
      ],
      hints: [
        "`values.iter().zip(columns)` gives pairs `(&Value, &ColumnDef)`, stopping at the shorter list. Check the two lengths first, so zip never hides a missing value.",
        "Match on a tuple of the column type and the value: `match (column.data_type, value) { (DataType::Integer, Value::Integer(n)) => ..., (DataType::Varchar(max), Value::Text(text)) => ..., _ => ... }`.",
        "`Vec::resize(new_len, 0)` grows a Vec by pushing zeros. After the text, call `bytes.resize(bytes.len() + max - text.len(), 0)`.",
        { code: rs`
(DataType::Integer, Value::Integer(n)) => {
    let n = i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string()))?;
    bytes.extend_from_slice(&n.to_le_bytes());
}` },
      ],
    },
    {
      type: 'task', id: 't-decode', kind: 'build', title: 'Decode it back',
      focus: 'src/row.rs',
      blocks: [
        "The other direction:",
        { code: rs`
pub fn decode(bytes: &[u8], columns: &[ColumnDef]) -> Result<Vec<Value>, DbError>`, file: 'src/row.rs' },
        { list: [
          'The length must be the row size, or it is `Corrupt` with the message `row is 10 bytes, expected 291`.',
          'Each column reads its bytes from the current offset: an integer becomes `Value::Integer`, a varchar becomes `Value::Text` through the existing `read_text` (which checks UTF-8 and trims the zeros).',
        ] },
        "Read `tests/row_decode.rs`.",
      ],
      newHere: [
        { name: '`use crate::catalog;`', what: 'It lets `row.rs` call `catalog::column_size`. `crate::` starts the path at your library\'s root.' },
        { name: '`"chlo\\u{eb}"` in the tests', what: '`\\u{eb}` is a Unicode escape for the code point EB in hex, which is `ë`. It takes 2 bytes in UTF-8, so the test checks text that is longer in bytes than in characters.' },
        { name: '`for values in [vec![...], vec![...]]` in the tests', what: 'The loop walks an array of rows. Each turn gets one whole row to round-trip.' },
        { name: '`0xff`', what: '`0xff` is 255 written in hexadecimal. That byte never appears in valid UTF-8, so the test uses it to make broken text.' },
      ],
      tests: DECODE_TESTS,
      solution: DECODE,
      why: [
        { name: 'The expected size is added up again',
          what: '`columns.iter().map(...).sum()` computes the row size from the columns.',
          why: '`decode` takes `&[ColumnDef]`, like `encode`, so it has no `TableDef` to call `row_size()` on. Each function takes only what it uses, and the one-line sum is the price.' },
        { name: 'The length check comes first',
          what: 'Wrong-sized bytes return `Corrupt` with both sizes in the message.',
          why: 'After this check every slice below is inside the bytes. `bytes[offset..end]` panics when the range is outside the slice, and library code must not panic on bad data from disk.' },
        { name: '`offset` and `end`',
          what: '`offset` is where the current column starts. `end` is where it stops. After each column, `offset = end` moves to the next one.',
          why: 'The columns sit one after another, so a running offset finds each one. `&bytes[offset..end]` borrows that part of the bytes without copying it.' },
        { name: '`values.push(match column.data_type { ... })`',
          what: 'A `match` is an expression: it produces the value of the arm that ran. That value goes straight into `push`.',
          why: 'Each arm makes one `Value`, and there is one `push`. Writing `push` inside each arm would repeat it.' },
        { name: '`i32::from_le_bytes([field[0], field[1], field[2], field[3]]) as i64`',
          what: '`from_le_bytes` needs an array of exactly 4 bytes, and the four indexes build one. `as i64` widens the `i32` into the `i64` that `Value::Integer` holds.',
          why: 'The length check already proved the field is 4 bytes, so the indexes cannot fail. `field.try_into()` also builds the array, but it returns a `Result` we would handle for nothing. Widening with `as` is always safe, since every `i32` fits in an `i64`.' },
        { name: 'No `_` arm in the match',
          what: 'The match lists `DataType::Integer` and `DataType::Varchar(_)`, every variant there is.',
          why: 'If a later lesson adds a new `DataType`, this match stops compiling and points at the place that must learn it. A `_` arm would hide that place.' },
      ],
      hints: [
        "Keep an `offset` that starts at 0. For each column, the field is `&bytes[offset..offset + catalog::column_size(column.data_type)]`, and then the offset moves to the end of the field.",
        "An `i32` read back becomes the tree's `i64`: `Value::Integer(i32::from_le_bytes([f[0], f[1], f[2], f[3]]) as i64)`.",
        { code: rs`
values.push(match column.data_type {
    DataType::Integer => // the 4 bytes as an i32, then as i64
    DataType::Varchar(_) => Value::Text(read_text(field, &column.name)?),
});` },
      ],
    },
    {
      type: 'read', id: 'pages', title: 'Pages for rows of any size',
      blocks: [
        "A heap page holds a row count and then slots of one fixed size. With 291-byte rows a page has 14 slots. With 14-byte rows it has 292. The slot size is the only thing that changes:",
        { svg: `<svg viewBox="0 0 640 180" role="img" aria-label="Two pages of 4096 bytes. The users page: a 2-byte count, then 14 slots of 291 bytes, then 20 unused bytes. The pets page: a 2-byte count, then 292 slots of 14 bytes, then 6 unused bytes. Slot s starts at 2 plus s times the row size">
  <text x="10" y="20" class="lbl">users page: row size 291</text>
  <rect x="10" y="30" width="20" height="40" class="hot"/>
  <rect x="30" y="30" width="80" height="40" class="box"/><text x="36" y="55" class="mono">slot 0</text>
  <rect x="110" y="30" width="80" height="40" class="box"/><text x="116" y="55" class="mono">slot 1</text>
  <text x="200" y="55" class="mono">...</text>
  <rect x="520" y="30" width="80" height="40" class="box"/><text x="526" y="55" class="mono">slot 13</text>
  <rect x="600" y="30" width="30" height="40" class="ghost"/>
  <text x="10" y="90" class="lbl">count</text><text x="600" y="90" class="lbl">20 free</text>
  <text x="10" y="120" class="lbl">pets page: row size 14</text>
  <rect x="10" y="130" width="20" height="40" class="hot"/>
  <rect x="30" y="130" width="16" height="40" class="box"/><rect x="46" y="130" width="16" height="40" class="box"/><rect x="62" y="130" width="16" height="40" class="box"/>
  <text x="90" y="155" class="mono">... 292 slots of 14 bytes ...</text>
  <rect x="612" y="130" width="18" height="40" class="ghost"/>
  <text x="330" y="120" class="lbl">slot s starts at 2 + s * row size</text>
</svg>`, caption: 'One layout rule with the row size as a parameter.' },
        "So `page.rs` stops knowing about rows. It hands out and stores **bytes**, and it takes the row size as a parameter. Turning bytes into values is `row.rs`'s job, and `table.rs` joins the two.",
        { philosophy: "Each module knows one thing. The page knows slots and a count, the row module knows columns and bytes, and the table knows which definition to use. When a second row shape arrives, only the table has to pass it along." },
        { pg: "Postgres heap pages (`bufpage.h`) hold rows of different lengths. Each page starts with an array of line pointers, one per row, giving its offset and length. The rows fill the page from the end. A row's TID is (page, line pointer number), which is why minipg calls its `RowId` slot a slot." },
      ],
    },
    {
      type: 'task', id: 't-page-bytes', kind: 'refactor', title: 'Refactor: pages hold bytes of any size',
      focus: 'src/storage/page.rs',
      blocks: [
        "Change `page.rs` to work on bytes, with the row size as a parameter:",
        { table: { head: ['Before', 'After'], rows: [
          ['`ROWS_PER_PAGE`', '`rows_per_page(row_size) -> usize`'],
          ['`slot_offset(slot)`', '`slot_offset(slot, row_size)`'],
          ['`read_row(page, slot) -> Result<Row>`', '`row_bytes(page, slot, row_size) -> Result<&[u8]>`'],
          ['`push_row(page, &[u8; ROW_SIZE]) -> bool`', '`push_row(page, &[u8]) -> bool`: the row size is the slice\'s length'],
          ['`rows(page)` and `location(n)`', 'removed'],
        ] } },
        "`table.rs` passes `row::ROW_SIZE` for now and decodes with `row::deserialize`. A small `fn decode_page(page: &Page) -> Result<Vec<Row>, DbError>` in `table.rs` replaces `page::rows`.",
        { note: "`tests/page.rs` is replaced. It checks the same layout with plain byte arrays and two row sizes, 291 and 14.", title: 'Old test, updated' },
      ],
      newHere: [
        { name: '`rows_per_page(row_size) -> usize`', what: 'It is a function where there was a constant. A `const` is fixed when the program compiles. A function computes its answer from the argument on each call.' },
        { name: '`Result<&[u8], DbError>`', what: 'It returns a borrowed slice of bytes or an error. The slice points into the given page, so nothing is copied.' },
        { name: '`page.get(start..start + row_size)`', what: '`get` with a range returns `Some(slice)` when the whole range is inside, and `None` when it is not. Indexing with `page[range]` would panic instead.' },
        { name: '`Page`', what: 'It is lesson 8.1\'s type alias for `[u8; PAGE_SIZE]`, a 4096-byte array.' },
        { name: '`[0u8; PAGE_SIZE]` and `&[1u8; 14]` in the tests', what: 'Both are arrays of one repeated byte. `[0u8; PAGE_SIZE]` is an empty page. `&[1u8; 14]` borrows 14 bytes set to 1 as a fake row.' },
        { name: '`n as u8` in the tests', what: 'It converts the loop counter to a byte, so each test row is filled with its number.' },
      ],
      tests: PAGE_TESTS,
      solution: PAGE,
      why: [
        { name: 'The page works on bytes',
          what: '`page.rs` no longer imports `row` or `Row`. It hands out and stores slices of bytes.',
          why: 'A page should not need to know what a row means. With bytes in and bytes out, one page module serves every table. Turning bytes into values stays in `row.rs`.' },
        { name: '`rows_per_page(row_size)` and `slot_offset(slot, row_size)`',
          what: 'Both take the row size as a parameter.',
          why: 'The row size now differs from table to table, and the program learns it only at run time. A parameter carries it in. A constant cannot.' },
        { name: '`row_bytes` returns `&[u8]`',
          what: 'The slice that `row_bytes` returns points into the page you passed in. As long as you hold the slice, the page stays borrowed.',
          why: 'Copying 291 bytes out of the page per row would cost time and memory. A borrowed slice costs two numbers, a pointer and a length. Rust knows it borrows from `page`, because `page` is the only reference the function takes.' },
        { name: '`page.get(range)` and `Corrupt`',
          what: 'A slot past the end gives `None`, and the function turns it into `DbError::Corrupt`.',
          why: 'A bad slot number comes from damaged data on disk. Returning an error keeps minipg running.' },
        { name: '`push_row(page, bytes: &[u8])`',
          what: 'The row size is `bytes.len()`. There is no separate size parameter.',
          why: 'A separate `row_size` argument could differ from the slice length, and then the slot math would be wrong. One value cannot disagree with itself.' },
        { name: '`rows(page)` and `location(n)` are gone',
          what: 'Both functions are removed from `page.rs`.',
          why: '`rows` returned `Row` values, and the page no longer knows rows. `location` used the fixed rows-per-page constant and nothing calls it any more.' },
        { name: '`.and_then(row::deserialize)`',
          what: '`and_then` on a `Result` runs the function only on `Ok`, and passes an `Err` through unchanged. A function name can stand where a closure goes.',
          why: 'Two steps that can each fail become one expression with one result. The `unpin` on the next line runs either way, so the frame is never left pinned.' },
        { name: '`decode_page` lives in `table.rs`',
          what: '`decode_page` is a private helper that turns every slot of a page into a row. `rows.push(row::deserialize(page::row_bytes(...)?)?)` uses `?` twice, once for each step that can fail.',
          why: 'The table is the module that knows both the page layout and how to decode a row. In step 5 it also passes the table\'s columns.' },
      ],
      hints: [
        "`row_bytes` returns a slice that borrows the page: `&page[start..start + row_size]`. Use `page.get(range)` so a slot past the end becomes `Corrupt` instead of a panic.",
        "`fetch` in `table.rs` can chain the two steps: `page::row_bytes(...).and_then(row::deserialize)`. `and_then` runs the function only on `Ok`, and the unpin after it still happens.",
        { code: rs`
fn decode_page(page: &Page) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for slot in 0..page::row_count(page) {
        rows.push(row::deserialize(page::row_bytes(page, slot, row::ROW_SIZE)?)?);
    }
    Ok(rows)
}` },
        "In `push`, keep the room check: `slot < page::rows_per_page(row::ROW_SIZE)`. Calling `page_mut` on a full page would mark it dirty for nothing.",
      ],
    },
    {
      type: 'task', id: 't-row-values', kind: 'refactor', title: 'Refactor: a row is a list of values',
      focus: 'src/table.rs',
      blocks: [
        "Now switch the table to its definition. `Row` stops being a struct with three fields. It becomes a list of values in column order:",
        { code: rs`
pub type Row = Vec<Value>;   // in table.rs: [Integer(1), Text("alice"), Text("alice@example.com")]

pub struct Table {
    def: TableDef,
    pool: BufferPool,
    index: BTree,
}`, file: 'src/table.rs' },
        "This change touches several files, and the compiler lists every place. Work through it in this order:",
        { steps: [
          '`table.rs`: the `Row` alias, the `def` field, `pub fn def(&self) -> &TableDef`. `new(def)`, `open(path, def)` and `from_pager(pager, def, frames)` take the definition. Remove `NAME_MAX` and `EMAIL_MAX`.',
          '`table.rs`: a private `fn key(&self, row: &Row) -> Option<i32>`, the integer in the primary key column. `insert` and the index rebuild use it instead of `row.id`.',
          '`table.rs`: encode and decode with `self.def.columns`, and use `self.def.row_size()` where `row::ROW_SIZE` was.',
          '`row.rs`: delete the users constants, `serialize` and `deserialize`.',
          '`executor.rs`: `row_from_values` returns `vec![Value::Integer(..), Value::Text(..), Value::Text(..)]`.',
          '`format.rs`: `format_rows` loops over the values of each row. Keep the names in a constant `COLUMNS: [&str; 3]` for one more step.',
          '`main.rs` and `repl.rs`: `Table::new(catalog::users())` and `Table::open(&path, catalog::users())`.',
        ] },
        { note: "Every test that built `Row { id, name, email }` or called `Table::new()` is replaced: `buffer_evict`, `constraints`, `cursor`, `executor`, `format`, `persist_format`, `persist_load`, `persist_sync`, `sql_values`, `table`, `table_index`, `table_pages`, `table_pool` and `table_unique`. Each changes only how rows and tables are made, and says \"Updated in p11-02\" at the top. `row_serialize` and `row_deserialize` are removed: `row_encode` and `row_decode` cover the same bytes.", title: 'Old tests, updated' },
        "The new `tests/table_any.rs` stores a pets table with no primary key.",
      ],
      newHere: [
        { name: '`pub type Row = Vec<Value>;`', what: 'It is a **type alias**, a second name for an existing type, like `Page` in lesson 8.1. The two are the same type, so every `Vec` method works on a `Row`.' },
        { name: '`fn def(&self) -> &TableDef`', what: '`def` lends out the table\'s definition. The caller gets a reference it can read, but cannot change or keep.' },
        { name: '`Option` with `?`', what: '`?` also works on an `Option` inside a function that returns an `Option`. On `None` it returns `None` at once.' },
        { name: '`row.get(i)`', what: 'It returns `Some(&value)` when the row has an item at index `i`, and `None` otherwise.' },
        { name: '`.ok()`', what: 'It turns a `Result` into an `Option`. `Ok(x)` becomes `Some(x)` and `Err` becomes `None` (lesson 10.1).' },
        { name: '`widths.iter_mut().zip(row)`', what: '`iter_mut()` gives a `&mut` to each item of a `Vec`, so you can change it in place (lesson 1.14). `zip` pairs each item with the matching item of another list.' },
        { name: '`*width = ...`', what: '`width` is a `&mut usize`. The `*` writes through the reference into the `Vec`.' },
        { name: '`const COLUMNS: [&str; 3]`', what: 'It is a constant array of three string slices. String literals can live in a `const` because they live in the program file and need no heap.' },
        { name: '`vec![Value::Integer(id as i64), ...]` in the tests', what: '`id as i64` widens an `i32` into the `i64` that `Value::Integer` holds.' },
        { name: '`removeTests`', what: 'This step deletes two old test files, `row_serialize` and `row_deserialize`. `row_encode` and `row_decode` check the same bytes.' },
      ],
      tests: ROWVALUES_TESTS,
      solution: ROWVALUES,
      why: [
        { name: '`type Row = Vec<Value>`',
          what: 'A row is now a list of values in column order, and `Row` is a second name for that list.',
          why: 'The old struct had one field per users column, so it fit one table only, and a list fits any number of columns. A wrapper like `struct Row(Vec<Value>)` would stop rows being mixed up with other vectors, at the cost of more code. The alias lets tests write `vec![...]` and keeps every `Vec` method.' },
        { name: 'What a `Value` costs in memory',
          what: 'Each `Value` takes 24 bytes in the `Vec`, and each text value has its own heap block too.',
          why: 'This is the price of rows of any shape. The old struct held one `i32` and two `String`s in fixed fields. A users row now has a `Vec` of three values, with the integer inside an enum.' },
        { name: 'The table owns its `def`',
          what: '`Table` has a `def: TableDef` field, and `new(def)` and `open(path, def)` take the definition by value.',
          why: 'The table needs its definition for every insert and every read, for as long as it lives. Owning it means nothing outside can change it or drop it. `def(&self)` lends it out without copying.' },
        { name: '`fn key(&self, row: &Row) -> Option<i32>`',
          what: '`key` finds the primary key column with `primary_key()?`, which returns `None` for a table without one. It takes the value with `row.get(i)` and converts it with `i32::try_from(*n).ok()`.',
          why: 'Every place that used `row.id` now asks this one method. `row.get` avoids a panic on a short row. `.ok()` is safe because `insert` runs `encode` first, which already refuses integers that do not fit an `i32`.' },
        { name: '`if let Some(key) = key` in `insert`',
          what: 'The duplicate check and the index insert run only when the table has a primary key.',
          why: 'A table without a primary key has no index to check or update. `encode` still runs first, so a bad row stops before anything is written. The chain\'s rule "nothing is added on error" needs this.' },
        { name: '`bytes.and_then(|bytes| row::decode(bytes, &self.def.columns))`',
          what: 'It is the same `and_then` as in step 4, now with a closure.',
          why: '`decode` takes two arguments, so the bare function name no longer fits. The closure passes the columns too.' },
        { name: '`decode_page(page, def)` takes the definition',
          what: 'The helper gets `&TableDef` as a second argument.',
          why: 'It is a free function, so it cannot see `self`. It takes the two things it uses, the page and the definition.' },
        { name: '`to_integer(id)? as i64` in `row_from_values`',
          what: '`to_integer` returns an `i32`, and `as i64` widens it for `Value::Integer`.',
          why: 'The integer is checked once as an `i32`, so it already fits 4 bytes. Widening it back to `i64` cannot lose anything.' },
        { name: 'Column widths in a `Vec<usize>`',
          what: '`format_rows` keeps one width per column in a vector. `(*width).max(...)` grows each one to fit the widest value.',
          why: 'Three named variables worked for three columns, and a vector works for any number. The header and rule lines use `map`, `collect` and `join(" | ")`, which put separators between items only.' },
        { name: 'The match guard `Value::Text(t) if i + 1 == widths.len()`',
          what: 'A guard is an extra `if` on a match arm. The arm runs only when its pattern matches and the condition is true.',
          why: 'psql pads every column except the last one. The guard picks out the last text column. Arms run top to bottom, so the plain `Value::Text(t)` arm below handles all the others.' },
        { name: '`fn text(value: &Value) -> String`',
          what: 'This private helper shows a value as psql does: a number in digits, text as it is.',
          why: 'The width loop needs the shown length of each value. One helper keeps that rule in one place.' },
        { name: '`const COLUMNS` for one step',
          what: 'The header names stay hard-coded in `format.rs` until step 6.',
          why: 'This step already touches many files. Taking the names from the table is a separate change with its own tests.' },
      ],
      removeTests: ROWVALUES_REMOVE_TESTS,
      hints: [
        "Change the types first (`Row`, the struct, the constructors) and run `cargo build`. Each error points at one line to fix.",
        { code: rs`
fn key(&self, row: &Row) -> Option<i32> {
    match row.get(self.def.primary_key()?) {
        Some(Value::Integer(n)) => i32::try_from(*n).ok(),
        _ => None,
    }
}` },
        "`?` works on an `Option` inside a function that returns an `Option`: a table without a primary key returns `None` at once. `insert` then skips the index with `if let Some(key) = key { ... }`.",
        { code: rs`
let mut widths: Vec<usize> = columns.iter().map(|name| name.chars().count()).collect();
for row in rows {
    for (width, value) in widths.iter_mut().zip(row) {
        *width = (*width).max(text(value).chars().count());
    }
}
// header: center each name, join with " | "; rule: "-" * (width + 2), joined with "+"` },
        "In a row line, `Value::Integer(n)` is `format!(\"{n:>width$}\")`, and text is `{t:<width$}` except in the last column, which gets no padding. `enumerate()` tells you which column is last.",
      ],
    },
    {
      type: 'task', id: 't-any-table', kind: 'build', title: 'Use the table\'s own names',
      focus: 'src/table.rs',
      blocks: [
        "Two places still say `users`. Take the names from the definition:",
        { list: [
          '`QueryResult::Rows` becomes `Rows { columns: Vec<String>, rows: Vec<Row> }`, and `format_rows(columns, rows)` prints those names. Delete `COLUMNS`.',
          'The executor checks the table name against `table.def().name`.',
          'A duplicate key in any table is a new error, `DbError::UniqueViolation { table, column, key }`. Postgres names the constraint `<table>_pkey`: `duplicate key value violates unique constraint "books_pkey"` and `DETAIL:  Key (isbn)=(7) already exists.`',
          '`DuplicateKey(i32)` stays as the B-tree\'s own error. Its message becomes `key 7 is already in the index`, since the tree knows no names.',
          '`Table::open` gives a table without a primary key a memory pager for its index, so no empty `.idx` file appears.',
        ] },
        { note: "`constraints`, `executor`, `format` and `table_unique` are replaced again: they expect `UniqueViolation` and `Rows { columns, rows }`.", title: 'Old tests, updated' },
        "Read `tests/table_names.rs`.",
      ],
      newHere: [
        { name: '`Rows { columns: Vec<String>, rows: Vec<Row> }`', what: 'It is an enum variant with named fields, like a small struct inside the enum (lesson 1.10). You build and match it as `QueryResult::Rows { columns, rows }`.' },
        { name: '`UniqueViolation { table, column, key }`', what: 'It is a new `DbError` variant with named fields. Its `Display` builds Postgres\'s message from them.' },
        { name: '`DbError::UniqueViolation { key: 7, .. }` in `matches!`', what: 'This pattern checks one field and ignores the rest. `..` means "any other fields".' },
        { name: '`Pager::memory()`', what: 'It makes a pager with its pages in memory and no file (lesson 8.1).' },
        { name: '`std::path::Path::new(...).exists()` in the tests', what: 'It asks the file system whether a file is there. The test checks that no `.idx` file was made.' },
      ],
      tests: ANYTABLE_TESTS,
      solution: ANYTABLE,
      why: [
        { name: '`Rows { columns, rows }` with named fields',
          what: 'A select result carries its column names along with its rows.',
          why: 'Named fields say which list is which. A tuple variant, `Rows(Vec<String>, Vec<Row>)`, would leave you to remember that the names come first.' },
        { name: 'The names are owned `String`s',
          what: '`table.def().columns.iter().map(|column| column.name.clone()).collect()` copies each name. `collect()` knows to build a `Vec<String>` from the field type of `Rows`.',
          why: 'The result leaves the executor after the borrow of the table has ended. Holding `&str` names would need a lifetime tying the result to the table. Copying a few short names per query costs very little.' },
        { name: '`return Err(...)` inside `let rows = match ...`',
          what: '`return` leaves the whole function, even from inside a `match` that is building a value.',
          why: 'The match produces the rows in two arms and gives up in the third. Both paths stay in one place.' },
        { name: 'A new error, `UniqueViolation`',
          what: 'The table returns `UniqueViolation` with its name, the key column and the key. `DuplicateKey` stays as the B-tree\'s own error.',
          why: 'The B-tree stores numbers and knows no table or column names. The table knows them, so the table builds the message Postgres prints.' },
        { name: '`fn unique_violation(&self, key: i32) -> DbError`',
          what: 'This helper looks up the key column\'s name and builds the error.',
          why: 'It keeps `insert` short. The `None => String::new()` arm cannot happen, because a key exists only when there is a primary key. Library code in this course never uses `unwrap`, so the arm returns an empty name instead of panicking.' },
        { name: 'No `.idx` file without a primary key',
          what: '`Table::open` uses `Pager::memory()` for the index when `def.primary_key()` is `None`.',
          why: 'That index is never used, so it needs no file. A memory pager keeps the code path the same, since every table still has an index, here empty.' },
        { name: '`format_rows(columns: &[String], rows: &[Row])`',
          what: 'The names come in as a slice of `String`s, in place of `COLUMNS`.',
          why: 'A slice accepts any run of names, and a `&Vec<String>` turns into `&[String]`.' },
      ],
      hints: [
        "Build the column list in the executor: `table.def().columns.iter().map(|column| column.name.clone()).collect()`.",
        "A small method keeps `insert` short: `fn unique_violation(&self, key: i32) -> DbError`. It finds the key column's name with `self.def.primary_key()`.",
        { code: rs`
if let Some(key) = key {
    if self.index.get(key)?.is_some() {
        return Err(self.unique_violation(key));
    }
}` },
        { code: rs`
let index = match def.primary_key() {
    Some(_) => Pager::open(&index_path(path))?,
    None => Pager::memory(), // never used, so it needs no file
};` },
      ],
    },
    {
      type: 'task', id: 't-values', kind: 'build', title: 'Values for any table',
      focus: 'src/executor.rs',
      blocks: [
        "`row_from_values` still has three slice patterns for users. Make it walk the definition:",
        { code: rs`
pub fn row_from_values(values: &[Value], def: &TableDef) -> Result<Row, DbError>`, file: 'src/executor.rs' },
        { list: [
          'More values than columns: `TooManyValues`.',
          'Fewer: `NotNull` for the first column without a value. It names the table now: `NotNull { table, column }` prints `null value in column "age" of relation "pets" violates not-null constraint`.',
          'Each value is converted to its column\'s type with the existing `to_integer` and `to_text`.',
        ] },
        "The executor's insert arm passes `table.def()`. Read `tests/sql_values.rs`, which replaces the old one.",
      ],
      newHere: [
        { name: '`NotNull { table, column }`', what: '`NotNull` now has two named fields. Its message names both the column and the table.' },
        { name: '`def.columns.get(values.len())`', what: '`get(i)` returns `Some(&column)` when there is a column at index `i`, and `None` when there is not.' },
        { name: '`DataType` in the executor\'s `use` line', what: 'The executor now matches on column types, so it imports `DataType` from `sql::ast`.' },
      ],
      tests: VALUES_TESTS,
      solution: VALUES,
      why: [
        { name: 'Too many values are checked first',
          what: 'More values than columns returns `TooManyValues` before anything else.',
          why: 'Postgres checks the same thing first. After it, the only problem left is a missing value.' },
        { name: '`if let Some(missing) = def.columns.get(values.len())`',
          what: 'With 2 values, index 2 is the first column without a value. If that column exists, it is missing.',
          why: 'One lookup finds the first missing column, which is the one Postgres names in its message. When every column has a value, `get` gives `None` and the code goes on.' },
        { name: 'A loop over `values.iter().zip(&def.columns)`',
          what: 'The loop converts each value to its column\'s type and pushes it onto the row.',
          why: 'The checks above make the two lists the same length, so `zip` pairs them all. A match on `column.data_type` picks `to_integer` or `to_text`, which already hold Postgres\'s conversion rules.' },
        { name: 'A `for` loop with `?` inside',
          what: '`to_integer(value)?` returns the first conversion error from the whole function.',
          why: 'Collecting an iterator of `Result`s into `Result<Vec<_>, _>` also stops at the first error. The loop does the same and is easier to read at this point in the course.' },
        { name: 'The row is bound before `insert`',
          what: 'It runs `let row = row_from_values(&values, table.def())?;` then `table.insert(row)?;`.',
          why: 'Two lines show the two steps: make the row, then store it.' },
      ],
      hints: [
        "`def.columns.get(values.len())` is the first column without a value, or `None` when every column has one.",
        { code: rs`
let mut row = Vec::new();
for (value, column) in values.iter().zip(&def.columns) {
    row.push(match column.data_type {
        DataType::Integer => Value::Integer(to_integer(value)? as i64),
        DataType::Varchar(_) => // to_text
    });
}` },
        "Bind the row before inserting: `let row = row_from_values(&values, table.def())?; table.insert(row)?;`. Two lines keep each step easy to read.",
      ],
    },
    {
      type: 'read', id: 'database', title: 'One database, many tables',
      blocks: [
        "The REPL holds one `Table`. With many tables it needs something that holds them all and finds one by name. That is a `Database`:",
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="The REPL owns a Database. The Database holds a Vec of Tables: users and pets. The executor asks the database for table_mut of a name. Each Table holds its TableDef, its buffer pool over its heap file, and its index">
  <rect x="10" y="20" width="120" height="40" rx="3" class="box"/><text x="22" y="45" class="mono">repl</text>
  <path class="arrow" d="M130 40 L180 40"/>
  <rect x="180" y="10" width="440" height="180" rx="3" class="frame"/>
  <text x="192" y="32" class="mono">Database { tables: Vec&lt;Table&gt; }</text>
  <rect x="200" y="50" width="190" height="120" rx="3" class="hot"/>
  <text x="212" y="72" class="mono">Table "users"</text>
  <text x="212" y="96" class="lbl">def: TableDef</text>
  <text x="212" y="118" class="lbl">pool: pages of rows</text>
  <text x="212" y="140" class="lbl">index: B-tree on id</text>
  <rect x="410" y="50" width="190" height="120" rx="3" class="box"/>
  <text x="422" y="72" class="mono">Table "pets"</text>
  <text x="422" y="96" class="lbl">def: TableDef</text>
  <text x="422" y="118" class="lbl">pool: pages of rows</text>
  <text x="422" y="140" class="lbl">index: unused, in memory</text>
  <text x="10" y="100" class="lbl">executor:</text>
  <text x="10" y="120" class="mono">db.table_mut("users")</text>
  <path class="arrow-o" d="M120 128 L198 128"/>
</svg>`, caption: 'Each table keeps its own buffer pool. The database finds tables by name.' },
        "`table_mut(name)` returns `Result<&mut Table, DbError>`: the table, or `relation \"x\" does not exist`. Returning a `&mut` into the `Vec` is fine: the database stays borrowed while the executor uses the table.",
        { mem: "Each table has its own `BufferPool` of 64 frames, 256 KiB. Ten tables reserve 2.5 MiB, even when most are idle. `\\stats` adds the pools up." },
        { pg: "Postgres has one shared buffer pool for every table of every database (`shared_buffers`, 128 MB by default). A buffer is tagged with the file and the block number, so pages of all tables compete for the same frames. minipg's pool knows page numbers only, so each table gets its own." },
      ],
    },
    {
      type: 'task', id: 't-database', kind: 'refactor', title: 'Refactor: a database of tables',
      focus: 'src/database.rs',
      blocks: [
        "Write `src/database.rs`. It still holds only users, so nothing changes for the person typing:",
        { code: rs`
pub struct Database {
    tables: Vec<Table>,
}

impl Database {
    pub fn memory() -> Result<Database, DbError>      // users in memory
    pub fn open(path: &str) -> Result<Database, DbError> // users in the file at path
    pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError>
    pub fn stats(&self) -> Stats                      // every table's pool, added up
    pub fn flush(&mut self) -> Result<(), DbError>   // every table
}`, file: 'src/database.rs' },
        "`memory` returns a `Result` although it cannot fail yet. Soon it reads the catalog, and then it can.",
        { list: [
          '`executor::execute(statement, db: &mut Database)` gets each table with `db.table_mut(&name)?`. Delete `check_table`.',
          '`repl::run_with(db: Database, ...)`, `repl::run` uses `Database::memory()?`, and `main.rs` picks `open` or `memory`.',
        ] },
        { note: "`tests/executor.rs` is replaced: it runs statements against `Database::memory()`.", title: 'Old test, updated' },
        "Read `tests/database.rs`.",
      ],
      newHere: [
        { name: '`src/database.rs`', what: 'It is a new module for `Database`. Add `pub mod database;` to `lib.rs`.' },
        { name: '`Result<&mut Table, DbError>`', what: 'It is a mutable borrow of one table in the database, or an error. The caller can change the table through it.' },
        { name: '`self.tables.iter_mut().find(...)`', what: '`iter_mut()` gives `&mut` to each table. `find` returns the first one for which the closure is true, as an `Option`. Lesson 1.14 used the same pair.' },
        { name: '`for table in &mut self.tables`', what: 'This loop borrows each table mutably in turn, so `table.flush()` can change it.' },
        { name: '`.err()` in the tests', what: 'It turns a `Result` into an `Option` of its error: `Err(e)` gives `Some(e)`, `Ok` gives `None`. The test uses it because `expect_err` needs `Debug`, which `&mut Table` lacks.' },
      ],
      tests: DATABASE_TESTS,
      solution: DATABASE,
      why: [
        { name: 'A `Vec<Table>` searched by name',
          what: '`table_mut` walks the list and compares names.',
          why: 'A database has a handful of tables, so a linear search is fast. A `Vec` also keeps the tables in the order they were made, which the next steps use for oids. A `HashMap<String, Table>` would find a name faster, but it would forget the order.' },
        { name: '`table_mut` returns `&mut Table`',
          what: '`table_mut` lends out one table from inside the database.',
          why: 'The executor needs `&mut` to insert into and read from that table. While it holds the borrow, the database stays borrowed, and Rust stops any other use of `db`.' },
        { name: '`memory()` returns a `Result`',
          what: 'It always returns `Ok` today.',
          why: 'In step 12 it reads the catalog, and that can fail. Returning a `Result` now means its callers will not change then.' },
        { name: 'Adding up `Stats` field by field',
          what: '`stats()` starts from zeros and adds each table\'s numbers.',
          why: 'It is four lines. Implementing the `Add` trait would let `Stats` use `+`, but that is more code than the four additions it would replace.' },
        { name: '`flush` with `?` in a loop',
          what: 'Each table writes its changed pages. The first error stops the loop and returns.',
          why: 'An I/O error is serious, so minipg reports it at once and does not go on writing other files.' },
        { name: '`let table = db.table_mut(&name)?;` in the executor',
          what: 'Each arm finds its table by name, or returns `relation "x" does not exist`.',
          why: 'The lookup itself now gives the error, so it replaces `check_table`. `&name` turns the `String` into the `&str` that `table_mut` takes.' },
        { name: 'Renaming `table` to `db` in `repl.rs`',
          what: 'The REPL owns a `Database` and passes `&mut db` down.',
          why: 'The REPL still owns everything for the whole run, as in the chain\'s design. Only the type of what it owns changes.' },
      ],
      hints: [
        { code: rs`
pub fn table_mut(&mut self, name: &str) -> Result<&mut Table, DbError> {
    match self.tables.iter_mut().find(|table| table.def().name == name) {
        Some(table) => Ok(table),
        None => Err(DbError::UndefinedTable(name.to_string())),
    }
}` },
        "`Stats` has public fields. Start from `Stats { frames: 0, hits: 0, misses: 0, evictions: 0 }` and add each table's numbers.",
        "In `repl.rs`, rename the parameter and let the compiler find the rest: `table` becomes `db` in `run_with`, `run_and_report` and `run_statement`.",
      ],
    },
    {
      type: 'read', id: 'catalog', title: 'The catalog is made of tables',
      blocks: [
        "minipg already stores rows well, so it stores table definitions as rows too, like Postgres. Two tables describe all the others:",
        { svg: `<svg viewBox="0 0 640 270" role="img" aria-label="pg_class has rows (16384, users) and (16385, pets). pg_attribute has one row per column: (16384, id, 23, 4, 1, 1), (16384, name, 1043, 32, 2, 0), (16384, email, 1043, 255, 3, 0), (16385, name, 1043, 10, 1, 0), (16385, age, 23, 4, 2, 0). attrelid matches the oid in pg_class">
  <text x="10" y="20" class="t">pg_class</text>
  <text x="10" y="40" class="lbl">oid | relname</text>
  <rect x="10" y="48" width="190" height="28" class="hot"/><text x="20" y="67" class="mono">16384 | users</text>
  <rect x="10" y="76" width="190" height="28" class="box"/><text x="20" y="95" class="mono">16385 | pets</text>
  <text x="250" y="20" class="t">pg_attribute</text>
  <text x="250" y="40" class="lbl">attrelid | attname | atttypid | attlen | attnum | attprimary</text>
  <rect x="250" y="48" width="380" height="28" class="hot"/><text x="260" y="67" class="mono">16384 | id    |   23 |   4 | 1 | 1</text>
  <rect x="250" y="76" width="380" height="28" class="hot"/><text x="260" y="95" class="mono">16384 | name  | 1043 |  32 | 2 | 0</text>
  <rect x="250" y="104" width="380" height="28" class="hot"/><text x="260" y="123" class="mono">16384 | email | 1043 | 255 | 3 | 0</text>
  <rect x="250" y="132" width="380" height="28" class="box"/><text x="260" y="151" class="mono">16385 | name  | 1043 |  10 | 1 | 0</text>
  <rect x="250" y="160" width="380" height="28" class="box"/><text x="260" y="179" class="mono">16385 | age   |   23 |   4 | 2 | 0</text>
  <path class="arrow-o" d="M200 62 L248 62"/>
  <text x="10" y="220" class="lbl">23 is Postgres's type oid for integer, 1043 for varchar.</text>
  <text x="10" y="240" class="lbl">attrelid points at the table's oid; attnum is the column's position, from 1.</text>
  <text x="10" y="260" class="lbl">attlen is the bytes the column takes; attprimary is 1 for the primary key.</text>
</svg>`, caption: 'A table is one row in pg_class and one row per column in pg_attribute.' },
        "Every table gets a number, its **oid** (object identifier). User tables start at 16384, the number where Postgres starts too. The oid is also the table's file name. A database becomes a folder:",
        { terminal: "$ minipg mydb\nminipg=> CREATE TABLE pets (name varchar(10), age integer);\nCREATE TABLE\nminipg=> \\q\n$ ls mydb\n1249  1259  16384  16384.idx  16385" },
        { table: { head: ['File', 'Holds'], rows: [
          ['`1259`', 'pg_class: heap pages of (oid, relname) rows, 67 bytes each'],
          ['`1249`', 'pg_attribute: heap pages of 83-byte rows'],
          ['`16384`, `16384.idx`', 'users and its index on id'],
          ['`16385`', 'pets: no primary key, so no index file'],
        ] } },
        "There is a chicken-and-egg problem. To read pg_class you need pg_class's definition, which lives in pg_class. minipg breaks the loop like Postgres does: the definitions of the two catalog tables are written in the code (`catalog::pg_class()` and `catalog::pg_attribute()`), and only the other tables are described by rows.",
        { steps: [
          'Open the files 1259 and 1249 with the hard-coded definitions.',
          'If pg_class has no rows, the database is new: create users (two kinds of rows: one in pg_class, three in pg_attribute).',
          'Otherwise read the rows and turn them back into `TableDef`s with their oids.',
          'Open each table from the file named by its oid.',
        ] },
        "A `let ... else` with a slice pattern checks a catalog row's shape and pulls its values out in one step:",
        { code: rs`
#[derive(Debug)]
enum Value {
    Integer(i64),
    Text(String),
}

fn describe(row: &[Value]) -> String {
    let [Value::Integer(oid), Value::Text(name)] = row else {
        return format!("not a pg_class row: {row:?}");
    };
    format!("table {name} has oid {oid}")
}

fn main() {
    println!("{}", describe(&[Value::Integer(16384), Value::Text("users".to_string())]));
    println!("{}", describe(&[Value::Text("users".to_string())]));
}`, run: true },
        "`[Value::Integer(oid), Value::Text(name)]` is a **slice pattern**. It matches only a slice of exactly two items, the first an integer and the second text, and it names both. Any other row runs the `else` block, which must leave the function. `{row:?}` prints the row with its `Debug` format.",
        { mem: "The catalog is read once, when minipg starts, and kept in memory as `TableDef`s inside the tables. A statement never reads pg_class pages, so `\\stats` stays the same as before. The catalog's own pools are left out of `\\stats`." },
        { pg: "Postgres stores a database in `base/<database oid>/`, one file per table named by its **relfilenode**. The relfilenode starts equal to the oid but changes when `TRUNCATE` or `VACUUM FULL` rewrites the table into a new file. `SELECT pg_relation_filepath('users');` shows the path. pg_class is oid 1259 and pg_attribute 1249 in every Postgres database. At `initdb`, a bootstrap mode creates them from hard-coded descriptions (the `.bki` file) before any SQL can run. While running, the relcache keeps the definitions in memory." },
        { deep: [
          "Postgres has many more catalog tables: `pg_type` for types, `pg_index` and `pg_constraint` for indexes and keys, `pg_namespace` for schemas. minipg keeps the primary key as a flag in pg_attribute (`attprimary`), and its `attlen` is the column's size in the row. Postgres uses `attlen = -1` for variable-length types like varchar and keeps the length limit in `atttypmod`, as n + 4.",
          "Postgres also has an oid counter shared by all objects. minipg cannot drop tables, so the next oid is 16384 plus the number of tables.",
        ], title: 'What minipg leaves out' },
      ],
    },
    {
      type: 'task', id: 't-catalog-tables', kind: 'build', title: 'Describe the catalog tables',
      focus: 'src/catalog.rs',
      blocks: [
        "Add the two hard-coded definitions and the numbers that go with them to `catalog.rs`:",
        { table: { head: ['Item', 'Value'], rows: [
          ['`FIRST_OID: u32`', '16384'],
          ['`PG_CLASS_OID`, `PG_ATTRIBUTE_OID: u32`', '1259 and 1249'],
          ['`INT4_TYPE`, `VARCHAR_TYPE: i64`', '23 and 1043'],
          ['`pg_class()`', '`oid integer, relname varchar(63)`'],
          ['`pg_attribute()`', '`attrelid integer, attname varchar(63), atttypid integer, attlen integer, attnum integer, attprimary integer`'],
        ] } },
        "No column of either is a primary key. Read `tests/catalog_tables.rs`.",
      ],
      newHere: [
        { name: '`pub const FIRST_OID: u32 = 16384;`', what: 'A `const` states its type. `u32` is an unsigned 32-bit integer: 0 up to about 4.29 billion.' },
        { name: 'oid', what: 'An oid (object identifier) is a table\'s number in Postgres. minipg also uses it as the file name.' },
        { name: 'type oid', what: 'A type oid is a type\'s number in Postgres: 23 for integer, 1043 for varchar. The catalog stores it in place of the name.' },
        { name: '`(catalog::INT4_TYPE, catalog::VARCHAR_TYPE)` in the tests', what: '`assert_eq!` compares this tuple of two values with `(23, 1043)` in one check.' },
      ],
      tests: CATTABLES_TESTS,
      solution: CATTABLES,
      why: [
        { name: '`u32` for oids',
          what: 'The table oids are `u32` constants.',
          why: 'A Postgres oid is an unsigned 32-bit number, so the same type keeps minipg\'s numbers the same as Postgres\'s.' },
        { name: '`i64` for the type oids',
          what: '`INT4_TYPE` and `VARCHAR_TYPE` are `i64`.',
          why: 'They go into `Value::Integer`, which holds an `i64`, and step 11 matches them against those values. The same type means no casts.' },
        { name: 'Named constants',
          what: 'Every special number gets a name with a doc comment.',
          why: '`1259` in the middle of code tells you nothing. `PG_CLASS_OID` says what it is, and the comment says why it has that value.' },
        { name: 'Private helpers `integer` and `name`',
          what: '`integer` and `name` are two small functions that build a `ColumnDef`. They have no `pub`, so only `catalog.rs` can call them.',
          why: 'Without them, eight columns would each repeat `ColumnDef { name: ..., data_type: ..., primary_key: false }`. They are private because they are a detail of how the catalog is written.' },
        { name: '`varchar(63)` for names',
          what: 'Table and column names hold up to 63 bytes.',
          why: 'We copy Postgres\'s longest name. `NAMEDATALEN` is 64, and the last byte ends the C string.' },
        { name: 'No primary key on the catalog tables',
          what: 'Neither definition marks a column as the primary key.',
          why: 'minipg reads the whole catalog once at start-up, so an index would never be used. A primary key would also add an `.idx` file for each catalog table.' },
      ],
      hints: [
        "Two private helpers keep the definitions short: `fn integer(column: &str) -> ColumnDef` and `fn name(column: &str) -> ColumnDef` (a varchar(63)).",
        { code: rs`
pub fn pg_class() -> TableDef {
    TableDef { name: "pg_class".to_string(), columns: vec![integer("oid"), name("relname")] }
}` },
        "63 bytes is Postgres's longest name: `NAMEDATALEN` is 64, and one byte ends the C string.",
      ],
    },
    {
      type: 'task', id: 't-catalog-rows', kind: 'build', title: 'A definition becomes rows',
      focus: 'src/catalog.rs',
      blocks: [
        { code: rs`
pub fn class_row(oid: u32, def: &TableDef) -> Row             // [oid, name]
pub fn attribute_rows(oid: u32, def: &TableDef) -> Vec<Row>   // one row per column`, file: 'src/catalog.rs' },
        "An attribute row is `[oid, column name, type oid, size, position from 1, 1 or 0]`, matching the diagram above. Read `tests/catalog_rows.rs`.",
      ],
      newHere: [
        { name: '`oid as i64`', what: '`as` converts a number to another number type (lesson 1.2). Every `u32` fits in an `i64`, so nothing is lost.' },
        { name: '`column.primary_key as i64`', what: '`as` also turns a `bool` into a number: `true` gives 1 and `false` gives 0.' },
        { name: '`for (i, column) in def.columns.iter().enumerate()`', what: '`enumerate` pairs each item with its index, starting at 0 (lesson 1.12).' },
      ],
      tests: CATROWS_TESTS,
      solution: CATROWS,
      why: [
        { name: 'Every number becomes `Value::Integer(... as i64)`',
          what: 'Oids are `u32`, sizes and positions are `usize`, and the flag is a `bool`. Each becomes an `i64` with `as`.',
          why: 'A catalog row is an ordinary `Row`, and its integer columns hold `Value::Integer(i64)`. `encode` later checks that each one fits in 4 bytes.' },
        { name: '`i as i64 + 1`',
          what: '`as` binds tighter than `+`, so this is `(i as i64) + 1`. The position counts from 1.',
          why: 'Postgres numbers columns from 1 in `attnum`, and `enumerate` counts from 0.' },
        { name: 'A `match` for the type oid',
          what: '`Integer` gives `INT4_TYPE` and `Varchar(_)` gives `VARCHAR_TYPE`.',
          why: 'A varchar\'s size is stored in `attlen`, so the type oid needs only the kind of type. The match has no `_` arm, so a new `DataType` would stop it compiling.' },
        { name: '`def.name.clone()` and `column.name.clone()`',
          what: 'The rows get their own copies of the names.',
          why: 'The function borrows `def`, so it cannot move the names out. A row owns its values, so it needs copies.' },
        { name: '`use crate::table::Row;` in `catalog.rs`',
          what: '`catalog.rs` builds rows, so it uses the table\'s `Row` type.',
          why: 'Catalog rows are ordinary rows, stored by ordinary tables. With the same type, a `Table` can insert them with no conversion.' },
      ],
      hints: [
        "Oids and sizes go into `Value::Integer`, which holds an `i64`: `Value::Integer(oid as i64)`.",
        "`enumerate()` gives each column's index. The position is `i as i64 + 1`.",
        "A `bool` casts to a number: `column.primary_key as i64` is 1 or 0.",
        { code: rs`
let type_oid = match column.data_type {
    DataType::Integer => INT4_TYPE,
    DataType::Varchar(_) => VARCHAR_TYPE,
};` },
      ],
    },
    {
      type: 'task', id: 't-catalog-read', kind: 'build', title: 'Rows become definitions',
      focus: 'src/catalog.rs',
      blocks: [
        { code: rs`
pub fn read_defs(class: &[Row], attributes: &[Row]) -> Result<Vec<(u32, TableDef)>, DbError>`, file: 'src/catalog.rs' },
        { list: [
          'One `TableDef` per pg_class row, in pg_class order, with its oid.',
          'Its columns are the pg_attribute rows whose `attrelid` is that oid, in the order they are stored.',
          'Type 23 is integer, type 1043 is varchar(attlen), and any other type is `Corrupt` with `unknown type 99 in pg_attribute`.',
          'A row with the wrong shape is `Corrupt` too.',
        ] },
        "Read `tests/catalog_read.rs`.",
      ],
      newHere: [
        { name: '`let [a, b] = slice else { ... };`', what: '`[a, b]` is a **slice pattern** inside a `let ... else` (lesson 11.1). It matches only a slice of exactly two items, and names them. Any other length, or an item that does not match, runs the `else` block, which must leave the function.' },
        { name: '`row.as_slice()`', what: 'It gives a `&[Value]` that views the whole `Vec`. Slice patterns match slices, so this makes the vector something they can match.' },
        { name: 'Constants as patterns', what: 'A `const` can stand in a `match` arm. `INT4_TYPE => ...` matches when the value equals 23.' },
        { name: '`Vec<(u32, TableDef)>`', what: 'This is a list of pairs, each a tuple of an oid and a definition.' },
        { name: '`defs[0].1` in the tests', what: '`.1` reads the second item of a tuple. `defs[0].1` is the `TableDef` of the first pair.' },
        { name: '`attributes.extend(...)` in the tests', what: 'It appends every item of another list onto a `Vec`.' },
      ],
      tests: CATREAD_TESTS,
      solution: CATREAD,
      why: [
        { name: 'A slice pattern for each catalog row',
          what: '`let [Value::Integer(oid), Value::Text(table)] = class_row.as_slice() else { ... }` checks the length and the kind of every value, and names them.',
          why: 'Without it you need a length check and two `match`es with indexes, as below. Any row with the wrong shape goes to one error.',
          blocks: [{ code: rs`
// the same check without a slice pattern
if class_row.len() != 2 { return Err(...); }
let Value::Integer(oid) = &class_row[0] else { return Err(...); };
let Value::Text(table) = &class_row[1] else { return Err(...); };` }] },
        { name: 'The names it binds are references',
          what: 'The pattern matches a borrowed slice, so `oid` is a `&i64` and `table` is a `&String`.',
          why: 'Matching through a reference borrows the parts instead of moving them out. So the code reads numbers with `*type_oid`, `*len as usize`, `*primary == 1` and `*oid as u32`, and copies a name with `table.clone()`. `relid == oid` compares two references, which compares the numbers behind them.' },
        { name: '`_` for `attnum`',
          what: 'The position column is matched but never read.',
          why: 'minipg stores the attribute rows in column order and reads them back in that order, so the position adds nothing. Postgres sorts by `attnum`, because its rows can be stored in any order.' },
        { name: '`match *type_oid { INT4_TYPE => ..., other => ... }`',
          what: 'It has two constants and a catch-all that names the value.',
          why: 'The constants say which number means which type. `other` binds the unknown number, so the error can show it.' },
        { name: '`*oid as u32`',
          what: 'It narrows the stored `i64` back to a `u32`.',
          why: 'minipg wrote these oids, so they fit, but a damaged file could hold one that does not, and `as` would cut it silently. `u32::try_from` would catch that. We accept the risk to keep the function short.' },
        { name: 'A nested loop',
          what: 'For each table, the code walks every attribute row and keeps the ones whose `attrelid` matches.',
          why: 'That is tables times attributes comparisons, a few dozen steps once at start-up for a handful of tables. A map from oid to columns would be faster for thousands of tables.' },
        { name: 'Returning `(u32, TableDef)` pairs',
          what: 'Each definition comes back with its oid.',
          why: 'The database needs the oid to find the table\'s file, but `TableDef` has no oid field. A tuple carries the two together for this one caller.' },
      ],
      hints: [
        "Use `let ... else` with a slice pattern, as in the reading. `row.as_slice()` turns the `Vec` into a slice the pattern can match.",
        { code: rs`
let [Value::Integer(relid), Value::Text(column), Value::Integer(type_oid), Value::Integer(len), _, Value::Integer(primary)] =
    attribute.as_slice()
else {
    return Err(DbError::Corrupt("a pg_attribute row has the wrong shape".to_string()));
};` },
        "Constants work as patterns: `match *type_oid { INT4_TYPE => ..., VARCHAR_TYPE => ..., other => ... }`.",
        "A nested loop is fine here: for each table, walk all attribute rows. A database has a handful of tables.",
      ],
    },
    {
      type: 'task', id: 't-catalog-disk', kind: 'build', title: 'Store the catalog in a folder',
      focus: 'src/database.rs',
      blocks: [
        "Now the database keeps its catalog. The command-line argument names a folder.",
        { code: rs`
pub struct Database {
    dir: Option<String>,   // None for a database in memory
    class: Table,          // pg_class
    attribute: Table,      // pg_attribute
    tables: Vec<Table>,
}`, file: 'src/database.rs' },
        { table: { head: ['Function', 'Does'], rows: [
          ['`memory()`', 'the two catalog tables in memory, then `start`'],
          ['`open(dir)`', '`fs::create_dir_all(dir)`, opens `dir/1259` and `dir/1249` with the hard-coded definitions, then `start`'],
          ['`start(dir, class, attribute)`', 'empty pg_class: `create_table(users())`. Otherwise `read_defs` and open each table'],
          ['`open_table(oid, def)`', '`Table::open(\"{dir}/{oid}\", def)`, or `Table::new(def)` in memory'],
          ['`create_table(def)`', 'oid = FIRST_OID + number of tables, the catalog rows, then `open_table`'],
          ['`flush()`', 'the two catalog tables too'],
        ] } },
        "`stats` keeps adding up `tables` only, so `\\stats` ignores the catalog.",
        { note: "A database is a folder now, so the tests that read or wrote the database file are replaced. `persist_format` lists the folder and reads `16384` and `1259`. `persist_load` lets minipg make the folder, then writes `16384`. `persist_open` checks that the folder is created, and that a file in the way stops minipg. `persist_sync` opens `{db}/16384`.", title: 'Old tests, updated' },
        "Read `tests/database_catalog.rs`.",
      ],
      newHere: [
        { name: '`use std::fs;` and `fs::create_dir_all(dir)`', what: '`create_dir_all` makes a folder and any missing parent folders, and returns an `io::Result<()>`. If the folder is already there, it does nothing and returns `Ok`.' },
        { name: '`dir: Option<String>`', what: '`dir` holds `Some(path)` for a database in a folder, or `None` for one in memory.' },
        { name: '`format!("{dir}/{}", catalog::PG_CLASS_OID)`', what: 'A format string can mix a named placeholder, `{dir}`, with a plain `{}` filled by the next argument. Only a plain variable name fits inside the braces, so the constant goes after the string.' },
        { name: '`match &self.dir { Some(dir) => ... }`', what: 'This matches a reference to the field. `dir` becomes a `&String` that borrows the path. The field stays put.' },
        { name: '`drop(db)` in the tests', what: 'It ends the life of `db` at that line (lesson 1.6). The test drops the database before opening the folder again, like quitting minipg and starting it again.' },
        { name: '`common::temp_db(...)` in the tests', what: 'This helper from `tests/common/mod.rs` gives a fresh path for a test database.' },
      ],
      tests: CATDISK_TESTS,
      solution: CATDISK,
      why: [
        { name: '`dir: Option<String>`',
          what: 'One `Database` type serves both a folder and memory.',
          why: 'The two differ only in where a table lives, and `open_table` handles that in one `match`. Two separate database types would repeat everything else.' },
        { name: 'The catalog tables are their own fields',
          what: '`class` and `attribute` sit next to `tables`, outside the list.',
          why: '`table_mut` and `stats` look only at `tables`, so the catalog stays out of name lookups and out of `\\stats`. As a result, `SELECT * FROM pg_class` gives "does not exist" in minipg. Postgres lets you query it.' },
        { name: 'One `start` for `memory` and `open`',
          what: 'Both build the two catalog tables their own way, then call `start`.',
          why: 'The rule "an empty catalog means a new database" lives in one place. Each constructor only decides where the catalog tables come from.' },
        { name: '`fs::create_dir_all(dir)?`',
          what: 'It creates the folder, or does nothing if it exists. Your `From<io::Error>` lets `?` make its error a `DbError::Io`.',
          why: 'A new database and an old one take the same path through `open`. If a file is in the way of the folder, the error reaches `main` and prints as `minipg: ...`.' },
        { name: '`let table = db.open_table(oid, def)?;` then `db.tables.push(table);`',
          what: 'Each table is opened, then added to the list.',
          why: 'Opening can fail, and `?` returns the error before anything is pushed. Two lines keep the two steps apart: open, then keep.' },
        { name: '`fn open_table(&self, ...)` with `match &self.dir`',
          what: 'It reads `dir` through a shared borrow and returns a new `Table`.',
          why: 'It only reads the folder name, so `&self` is enough. `match self.dir` would try to move the `String` out of the database, which Rust refuses through a borrow. `match &self.dir` borrows the path.' },
        { name: 'The oid is `FIRST_OID + self.tables.len() as u32`',
          what: 'The first table gets 16384, the second 16385, and so on.',
          why: 'minipg cannot drop tables, so the count never goes down and no oid is used twice. It is computed before `push`, while the count still excludes the new table. `as u32` narrows the `usize`, which is safe for any number of tables minipg will see.' },
        { name: 'Catalog rows first, then the file',
          what: '`create_table` inserts into pg_class and pg_attribute before it opens the table\'s file.',
          why: 'If a catalog row is refused, for example a name longer than 63 bytes, the function stops before any file exists.' },
        { name: '`create_table` is `pub`',
          what: 'Code outside the module can call it.',
          why: 'The tests call it now, and the executor calls it in the next step for `CREATE TABLE`.' },
        { name: '`flush` writes the catalog too',
          what: 'The two catalog tables flush before the user tables.',
          why: 'A table whose catalog rows were never written would be lost after a restart, because nothing would describe its file.' },
      ],
      hints: [
        "`fs::create_dir_all` returns `io::Result<()>`. Your `From<io::Error>` makes `?` turn it into `DbError::Io`, and a file in the way of the folder becomes the `minipg: ...` message.",
        { code: rs`
fn start(dir: Option<String>, class: Table, attribute: Table) -> Result<Database, DbError> {
    let mut db = Database { dir, class, attribute, tables: Vec::new() };
    let class_rows = db.class.rows()?;
    if class_rows.is_empty() {
        db.create_table(catalog::users())?; // a new database
    } else {
        // read_defs, then open_table for each and push it
    }
    Ok(db)
}` },
        "`create_table` must compute the oid before pushing the table: `catalog::FIRST_OID + self.tables.len() as u32`.",
        "Insert the catalog rows before opening the file, so `create_table` stops at the first error without a file left behind.",
        { code: rs`
fn open_table(&self, oid: u32, def: TableDef) -> Result<Table, DbError> {
    match &self.dir {
        Some(dir) => Table::open(&format!("{dir}/{oid}"), def),
        None => Ok(Table::new(def)),
    }
}` },
      ],
    },
    {
      type: 'task', id: 't-create', kind: 'build', title: 'Run CREATE TABLE',
      focus: 'src/executor.rs',
      tryInput: "CREATE TABLE pets (name varchar(10), age integer);\nINSERT INTO pets VALUES ('rex', 3);\nSELECT * FROM pets;\nCREATE TABLE pets (x integer);\n\\q\n",
      blocks: [
        "The parser has made `Statement::CreateTable { name, columns }` since lesson 11.1. Run it:",
        { list: [
          'The executor builds `TableDef { name, columns }` and calls `db.create_table`.',
          'A new `QueryResult::CreatedTable` prints `CREATE TABLE`.',
          'A name that is taken is `DbError::DuplicateTable(name)`: `relation "pets" already exists`.',
        ] },
        { note: "`tests/executor.rs` is replaced: CREATE TABLE leaves the list of statements minipg cannot run.", title: 'Old test, updated' },
        "Read `tests/sql_create_table.rs`, then try it in the Run tab.",
      ],
      newHere: [
        { name: '`Statement::CreateTable { name, columns }`', what: 'The parser has made it for `CREATE TABLE` since lesson 11.1. `name` is a `String` and `columns` a `Vec<ColumnDef>`.' },
        { name: '`QueryResult::CreatedTable`', what: 'This new variant holds no data. It says "a table was created".' },
        { name: '`DbError::DuplicateTable(String)`', what: 'It is a new error for a name that is taken. It prints Postgres\'s `relation "pets" already exists`.' },
      ],
      tests: CREATE_TESTS,
      solution: CREATE,
      why: [
        { name: '`TableDef { name, columns }`',
          what: 'Field init shorthand lets you write a name once when a variable and a field share it.',
          why: 'The parser\'s fields have the same names as `TableDef`\'s, so the shorthand fits. The `String` and the `Vec` move into the definition with no copying.' },
        { name: 'The name check lives in `create_table`',
          what: '`Database::create_table` refuses a taken name. The executor does not check.',
          why: 'Every caller gets the rule: the executor, the tests, and the start-up code. A check in the executor would leave the others unprotected.' },
        { name: '`self.table_mut(&def.name).is_ok()`',
          what: '`create_table` reuses the existing lookup and only asks whether it found a table.',
          why: 'It borrows `self` mutably for a moment, and the borrow ends on the same line. A separate `&self` lookup would read a little better, but it would be a second copy of the search.' },
        { name: '`Err(DbError::DuplicateTable(def.name))`',
          what: 'The name moves out of `def` into the error.',
          why: 'The function returns right after, so `def` is not used again. Rust allows moving one field out of a value you own, so no copy is needed.' },
        { name: 'A unit variant for the result',
          what: '`CreatedTable` carries no data, and `format_result` prints `CREATE TABLE`.',
          why: 'psql prints only the command tag for `CREATE TABLE`. There is nothing else to carry.' },
      ],
      hints: [
        "The parser's field names match `TableDef`'s, so the shorthand works: `TableDef { name, columns }`.",
        "In `create_table`, `self.table_mut(&def.name).is_ok()` says whether the name is taken.",
        "`format_result` needs an arm for `QueryResult::CreatedTable` that returns `\"CREATE TABLE\\n\"`.",
      ],
    },
    {
      type: 'task', id: 't-check', kind: 'build', title: 'Refuse a table minipg cannot store',
      focus: 'src/catalog.rs',
      blocks: [
        "`TableDef::check(&self) -> Result<(), DbError>`, called by `create_table` before it writes anything:",
        { table: { head: ['Problem', 'Error'], rows: [
          ['two columns with one name', '`DuplicateColumn(name)`: `column "a" specified more than once`'],
          ['a varchar primary key', '`FeatureNotSupported`: `only an integer column can be a primary key` (the B-tree holds i32 keys)'],
          ['two primary keys', '`InvalidTableDefinition(message)`: `multiple primary keys for table "t" are not allowed`'],
          ['a row bigger than a page can hold', '`InvalidTableDefinition`: `row is too big: size 4100, maximum size 4094`'],
        ] } },
        "Read `tests/catalog_check.rs`.",
      ],
      newHere: [
        { name: '`self.columns[..i]`', what: 'It slices every column before index `i`. `..i` is a range with no start, meaning "from 0".' },
        { name: '`.any(|earlier| earlier.name == column.name)`', what: '`any` returns `true` as soon as the closure is true for one item, and `false` if it never is.' },
        { name: '`column.data_type != DataType::Integer`', what: '`!=` compares two values. It works because `DataType` derives `PartialEq`.' },
        { name: '`PAGE_SIZE` and `page::HEADER_SIZE`', what: 'One page is 4096 bytes, and each heap page starts with a 2-byte header (lesson 8.1).' },
        { name: '`DuplicateColumn` and `InvalidTableDefinition`', what: 'Both are new `DbError` variants. The second holds its message as a `String`, like `FeatureNotSupported`.' },
      ],
      tests: CHECK_TESTS,
      solution: CHECK,
      why: [
        { name: '`check` is a method on `TableDef`',
          what: 'The rules about a definition sit next to the definition.',
          why: '`create_table` calls it before it writes anything, so a refused table leaves no catalog rows and no file. Tests can call it on a `TableDef` with no database.' },
        { name: 'Repeats found with `self.columns[..i].iter().any(...)`',
          what: 'Each column is compared with every column before it.',
          why: 'For 5 columns that is 10 comparisons. A `HashSet` of names would be faster for hundreds of columns, but it needs more code and allocates.' },
        { name: 'One loop for names and keys',
          what: 'The loop checks the name, counts the primary keys and checks each key\'s type as it meets it.',
          why: 'One pass over the columns finds every per-column problem. When a definition has several problems, the first one found is the one reported.' },
        { name: '`FeatureNotSupported` for a text key',
          what: 'A `varchar` primary key is refused with `FeatureNotSupported`, and two keys with `InvalidTableDefinition`.',
          why: 'Postgres accepts a text key, so the SQL is valid, and only minipg\'s B-tree of `i32` keys refuses it. Two primary keys are wrong in Postgres too.' },
        { name: '`let max = PAGE_SIZE - page::HEADER_SIZE;`',
          what: 'The largest row fills one page after the header: 4094 bytes.',
          why: 'A heap page needs room for at least one slot, or `push` could never store a row. Postgres moves large values to a side table (TOAST), so its limit is different. The name `max` also lets the format string write `{max}`.' },
        { name: '`format!("... \\"{}\\" ...", self.name)`',
          what: 'The table name goes in through `{}` and an argument after the string.',
          why: 'A placeholder can name a plain variable, like `{max}`, but not a field. `{self.name}` does not compile.' },
      ],
      hints: [
        "`self.columns[..i]` is every column before position i. `.iter().any(|earlier| earlier.name == column.name)` finds a repeat.",
        "Count primary keys in the same loop, and check the type of each one as you meet it.",
        "The largest row is `PAGE_SIZE - page::HEADER_SIZE` bytes: one slot fills the page.",
        "`DataType` derives `PartialEq`, so `column.data_type != DataType::Integer` works.",
      ],
    },
    {
      type: 'read', id: 'dt', title: 'Listing tables with \\dt',
      blocks: [
        "psql's `\\dt` lists the tables. It sends a query on pg_class to the server and prints the answer as a table with a title:",
        { terminal: "minipg=> \\dt\n        List of relations\n Schema | Name  | Type  | Owner  \n--------+-------+-------+--------\n public | pets  | table | minipg\n public | users | table | minipg\n(2 rows)\n" },
        "The title is centred over the table. psql takes the table's total width, which is the length of the rule line, subtracts the title's length, and halves it:",
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="The rule line is 33 characters: 8 + 7 + 7 + 8 dashes and 3 plus signs. The title List of relations is 17 characters. (33 - 17) / 2 = 8 spaces before the title">
  <text x="10" y="30" class="mono">        List of relations</text>
  <rect x="10" y="38" width="80" height="10" class="window"/><text x="96" y="47" class="lbl">8 spaces</text>
  <text x="10" y="80" class="mono">--------+-------+-------+--------</text>
  <path class="arrow-b" d="M10 96 L340 96"/>
  <text x="10" y="116" class="lbl">rule: (6+2) + (5+2) + (5+2) + (6+2) dashes + 3 plus signs = 33</text>
  <text x="10" y="138" class="lbl">title: 17 characters, so (33 - 17) / 2 = 8 spaces</text>
</svg>`, caption: 'Integer division: an odd leftover space is dropped.' },
        { code: rs`
fn main() {
    let rule = "--------+-------+-------+--------";
    let title = "List of relations";
    let indent = (rule.len() - title.len()) / 2;
    println!("{}{title}", " ".repeat(indent));
    println!("{rule}");
}`, run: true },
        "`rule.len()` counts bytes, which equals characters for this ASCII text. `/` on two `usize` values is integer division, so 16 / 2 and 17 / 2 are both 8. `\" \".repeat(indent)` makes a string of that many spaces.",
        "Tables come sorted by name. minipg has one schema, `public`, and every table belongs to the user `minipg`.",
        { pg: "psql builds `\\dt` in `describe.c` as a SQL query: `SELECT n.nspname as \"Schema\", c.relname as \"Name\", ... FROM pg_catalog.pg_class c LEFT JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','') ... ORDER BY 1,2;`. Run `psql -E` to see the queries behind every backslash command. The title comes from psql's printing code (`print.c`)." },
      ],
    },
    {
      type: 'task', id: 't-dt', kind: 'build', title: 'List tables with \\dt',
      focus: 'src/format.rs',
      tryInput: "CREATE TABLE pets (name varchar(10), age integer);\n\\dt\n\\q\n",
      blocks: [
        { list: [
          '`MetaCommand::ListTables` for `\\dt`, and a section in `HELP`: `Informational` with the line `  \\dt                    list tables`.',
          '`Database::table_names() -> Vec<String>`, sorted.',
          '`format::format_tables(names: &[String]) -> String`: the centred title, then `format_rows` with the four columns.',
          'The REPL prints it for `\\dt`.',
        ] },
        { note: "`tests/meta.rs` and `tests/repl_unknown.rs` used `\\dt` as an example of an unknown command. They are replaced with `\\dx`.", title: 'Old tests, updated' },
        "Read `tests/meta_dt.rs`.",
      ],
      newHere: [
        { name: '`MetaCommand::ListTables`', what: 'It is a new meta-command variant for `\\dt`. Adding one means a `HELP` line, a `parse` arm and a `match` arm in `repl.rs`, as the chain describes.' },
        { name: '`"\\\\dt"` in Rust source', what: 'In a normal string, `\\\\` is one backslash, so `"\\\\dt"` is the text `\\dt`.' },
        { name: '`names.sort()`', what: 'It sorts a `Vec` in place, smallest first (lesson 1.12). For `String`s that is byte order.' },
        { name: '`.lines().nth(1)`', what: '`lines()` walks a string one line at a time. `nth(1)` gives the second line as an `Option<&str>`, counting from 0.' },
        { name: '`map_or(0, |rule| rule.len())`', what: 'On an `Option`, it gives the closure\'s answer for `Some`, or `0` for `None` (lesson 11.1).' },
        { name: '`width.saturating_sub(title.len())`', what: '`3.saturating_sub(5)` gives 0, where `3 - 5` on a `usize` would panic in a debug build. The subtraction stops at 0.' },
        { name: '`concat!(...)` in the tests', what: '`concat!` joins string literals into one when the program compiles. The tests use it to write one line of expected output per source line.' },
      ],
      tests: DT_TESTS,
      solution: DT,
      why: [
        { name: '`table_names` sorts in `Database`',
          what: 'It collects the names into a `Vec<String>`, sorts it, and returns it.',
          why: 'psql lists tables by name. The database knows its tables, so it hands them out in that order. `let mut names` is needed because `sort` changes the vector in place.' },
        { name: 'Owned names',
          what: 'Each name is cloned out of its table\'s definition.',
          why: 'The format code gets plain `String`s and does not borrow the database. A few short names per `\\dt` cost very little.' },
        { name: '`format_tables` reuses `format_rows`',
          what: 'It builds four text values per table and calls the same function a `SELECT` uses.',
          why: 'The table drawing, widths and row count already match psql. Only the title is new.' },
        { name: 'The width comes from the rule line',
          what: '`table.lines().nth(1)` is the `---+---` line, and its length is the table\'s width.',
          why: 'The rule is exactly as wide as the table, so the width needs no second computation. It is plain ASCII, so `len()` in bytes equals the number of characters.' },
        { name: '`saturating_sub` for the indent',
          what: 'A table narrower than its title gets no indent and no panic.',
          why: 'Both lengths are `usize`, which cannot go below 0. Plain `-` would crash on a narrow table.' },
        { name: '`vec!["Schema".to_string(), ...]`',
          what: 'The four column names are built as `String`s.',
          why: '`format_rows` takes `&[String]`, the same type a select result carries. Four small allocations per `\\dt` are cheap.' },
      ],
      hints: [
        "Build each row as four `Value::Text`s: `public`, the name, `table`, `minipg`. Then reuse `format_rows`.",
        "The rule is the second line of what `format_rows` returns: `table.lines().nth(1)` gives an `Option<&str>`. `map_or(0, |rule| rule.len())` turns it into a width.",
        { code: rs`
let title = "List of relations";
format!("{}{title}\n{table}", " ".repeat(width.saturating_sub(title.len()) / 2))` },
        "`saturating_sub` stops at 0 instead of overflowing, for a table narrower than its title.",
      ],
      after: [
        "minipg has a catalog. Tables of any shape are created with SQL, live in their own files, and come back after a restart. The executor still runs only `SELECT *` and `WHERE id = n`. Part 12 replaces it with plans of small nodes that run any `WHERE` and any list of columns.",
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-catalog', q: 'What are pg_class and pg_attribute, and what does each row hold in minipg?', a: 'The catalog tables. pg_class has one row per table: its oid and its name. pg_attribute has one row per column: the table\'s oid (attrelid), the name, the type oid (23 integer, 1043 varchar), the size in bytes, the position from 1, and whether it is the primary key.' },
        { id: 'r-layout', q: 'How does minipg find the bytes of column 3 in a row?', a: 'It adds the sizes of the columns before it (integer 4, varchar(n) n) to get the offset, and reads that column\'s size from there. The row size is the sum of all sizes, and the page has (4096 - 2) / row size slots.' },
        { id: 'r-boot', q: 'How does minipg read pg_class when pg_class\'s own definition would be in pg_class?', a: 'The definitions of pg_class and pg_attribute are written in the code. Their files have fixed names (1259 and 1249). Only the other tables are described by rows. Postgres does the same with its bootstrap (.bki) descriptions.' },
        { id: 'r-folder', q: 'Draw the files of a database with users and a pets table that has no primary key.', draw: true, a: 'A folder holding 1249 (pg_attribute), 1259 (pg_class), 16384 (users heap), 16384.idx (users index on id), and 16385 (pets heap, no index file).' },
        { id: 'r-relfilenode', q: 'In Postgres, why can a table\'s file name differ from its oid?', a: 'Some commands (TRUNCATE, VACUUM FULL, some ALTER TABLE) write the table into a new file. The oid stays, and pg_class.relfilenode points at the new file.' },
      ],
    },
  ],
};
