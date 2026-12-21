const rs = String.raw;

// ---------- the code at each step ----------

const LIB_1 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod pager;
pub mod parser;
pub mod repl;
pub mod row;
pub mod table;
`;

const PAGER_1 = rs`
//! The pager: the database file seen as a row of fixed-size pages.
//! Page n is the PAGE_SIZE bytes at offset n * PAGE_SIZE. The pager reads and writes
//! whole pages only; what is inside a page is someone else's business.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom};

use crate::error::DbError;

/// Bytes in a page. Postgres uses 8192 (BLCKSZ); 4096 matches the OS's own page size.
pub const PAGE_SIZE: usize = 4096;

/// One page of the database, as raw bytes.
pub type Page = [u8; PAGE_SIZE];

/// Reads and writes the pages of one database file.
pub struct Pager {
    file: File,
    page_count: usize,
}

impl Pager {
    /// Opens the database file at path, creating it if it does not exist.
    pub fn open(path: &str) -> Result<Pager, DbError> {
        let file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let size = file.metadata()?.len() as usize;
        if size % PAGE_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {size} bytes, not a whole number of {PAGE_SIZE}-byte pages"
            )));
        }
        Ok(Pager { file, page_count: size / PAGE_SIZE })
    }

    /// How many pages the file has.
    pub fn page_count(&self) -> usize {
        self.page_count
    }

    /// Reads page page_no from the file.
    pub fn read_page(&mut self, page_no: usize) -> Result<Page, DbError> {
        if page_no >= self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not read page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        let mut page = [0u8; PAGE_SIZE];
        self.file.seek(SeekFrom::Start((page_no * PAGE_SIZE) as u64))?;
        self.file.read_exact(&mut page)?;
        Ok(page)
    }
}
`;

const PAGER_2 = rs`
//! The pager: the database file seen as a row of fixed-size pages.
//! Page n is the PAGE_SIZE bytes at offset n * PAGE_SIZE. The pager reads and writes
//! whole pages only; what is inside a page is someone else's business.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

use crate::error::DbError;

/// Bytes in a page. Postgres uses 8192 (BLCKSZ); 4096 matches the OS's own page size.
pub const PAGE_SIZE: usize = 4096;

/// One page of the database, as raw bytes.
pub type Page = [u8; PAGE_SIZE];

/// Reads and writes the pages of one database file.
pub struct Pager {
    file: File,
    page_count: usize,
}

impl Pager {
    /// Opens the database file at path, creating it if it does not exist.
    pub fn open(path: &str) -> Result<Pager, DbError> {
        let file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let size = file.metadata()?.len() as usize;
        if size % PAGE_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {size} bytes, not a whole number of {PAGE_SIZE}-byte pages"
            )));
        }
        Ok(Pager { file, page_count: size / PAGE_SIZE })
    }

    /// How many pages the file has.
    pub fn page_count(&self) -> usize {
        self.page_count
    }

    /// Reads page page_no from the file.
    pub fn read_page(&mut self, page_no: usize) -> Result<Page, DbError> {
        if page_no >= self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not read page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        let mut page = [0u8; PAGE_SIZE];
        self.file.seek(SeekFrom::Start((page_no * PAGE_SIZE) as u64))?;
        self.file.read_exact(&mut page)?;
        Ok(page)
    }

    /// Writes page page_no. Writing page page_count() adds a page at the end;
    /// pages further out are refused, so the file never has holes.
    pub fn write_page(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        if page_no > self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not write page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        self.file.seek(SeekFrom::Start((page_no * PAGE_SIZE) as u64))?;
        self.file.write_all(page)?;
        if page_no == self.page_count {
            self.page_count += 1;
        }
        Ok(())
    }

    /// Waits until every page written so far is on the disk (fsync).
    pub fn sync(&mut self) -> Result<(), DbError> {
        self.file.sync_all()?;
        Ok(())
    }
}
`;

const LIB_3 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod page;
pub mod pager;
pub mod parser;
pub mod repl;
pub mod row;
pub mod table;
`;

const PAGE_3 = rs`
//! A heap page: how rows sit inside one page.
//!
//!   bytes 0..2      row count, u16 little-endian
//!   bytes 2..293    slot 0
//!   bytes 293..584  slot 1
//!   ...             14 slots in all, then 20 unused bytes

use crate::error::DbError;
use crate::pager::{PAGE_SIZE, Page};
use crate::row::{self, ROW_SIZE};
use crate::table::Row;

/// The page header: just the number of rows in the page.
pub const HEADER_SIZE: usize = 2;
/// How many rows fit in one page.
pub const ROWS_PER_PAGE: usize = (PAGE_SIZE - HEADER_SIZE) / ROW_SIZE;

/// Where the n-th row of the table lives: (page number, slot in that page).
pub fn location(row_number: usize) -> (usize, usize) {
    (row_number / ROWS_PER_PAGE, row_number % ROWS_PER_PAGE)
}

/// Where a slot starts inside the page.
pub fn slot_offset(slot: usize) -> usize {
    HEADER_SIZE + slot * ROW_SIZE
}

/// How many rows the page holds, read from its header.
pub fn row_count(page: &Page) -> usize {
    u16::from_le_bytes([page[0], page[1]]) as usize
}

/// Reads the row in one slot.
pub fn read_row(page: &Page, slot: usize) -> Result<Row, DbError> {
    let start = slot_offset(slot);
    match page.get(start..start + ROW_SIZE) {
        Some(bytes) => row::deserialize(bytes),
        None => Err(DbError::Corrupt(format!("slot {slot} is outside the page"))),
    }
}

/// Every row in the page, in slot order.
pub fn rows(page: &Page) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for slot in 0..row_count(page) {
        rows.push(read_row(page, slot)?);
    }
    Ok(rows)
}

/// Puts a row in the next free slot and counts it in the header.
/// Returns false, and changes nothing, if the page is full.
pub fn push_row(page: &mut Page, bytes: &[u8; ROW_SIZE]) -> bool {
    let count = row_count(page);
    if count >= ROWS_PER_PAGE {
        return false;
    }
    let start = slot_offset(count);
    page[start..start + ROW_SIZE].copy_from_slice(bytes);
    page[0..HEADER_SIZE].copy_from_slice(&((count + 1) as u16).to_le_bytes());
    true
}
`;

const PAGER_4 = rs`
//! The pager: the database file seen as a row of fixed-size pages.
//! Page n is the PAGE_SIZE bytes at offset n * PAGE_SIZE. The pager reads and writes
//! whole pages only; what is inside a page is someone else's business.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

use crate::error::DbError;

/// Bytes in a page. Postgres uses 8192 (BLCKSZ); 4096 matches the OS's own page size.
pub const PAGE_SIZE: usize = 4096;

/// One page of the database, as raw bytes.
pub type Page = [u8; PAGE_SIZE];

/// Where the pages live: a real file, or a buffer in memory laid out exactly like one.
enum Disk {
    Memory(Vec<u8>),
    File(File),
}

/// Reads and writes the pages of one database.
pub struct Pager {
    disk: Disk,
    page_count: usize,
}

impl Pager {
    /// A database with no file: its pages live in memory and vanish on exit.
    pub fn memory() -> Pager {
        Pager { disk: Disk::Memory(Vec::new()), page_count: 0 }
    }

    /// Opens the database file at path, creating it if it does not exist.
    pub fn open(path: &str) -> Result<Pager, DbError> {
        let file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let size = file.metadata()?.len() as usize;
        if size % PAGE_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {size} bytes, not a whole number of {PAGE_SIZE}-byte pages"
            )));
        }
        Ok(Pager { disk: Disk::File(file), page_count: size / PAGE_SIZE })
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.page_count
    }

    /// Reads page page_no.
    pub fn read_page(&mut self, page_no: usize) -> Result<Page, DbError> {
        if page_no >= self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not read page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        let offset = page_no * PAGE_SIZE;
        let mut page = [0u8; PAGE_SIZE];
        match &mut self.disk {
            Disk::Memory(bytes) => page.copy_from_slice(&bytes[offset..offset + PAGE_SIZE]),
            Disk::File(file) => {
                file.seek(SeekFrom::Start(offset as u64))?;
                file.read_exact(&mut page)?;
            }
        }
        Ok(page)
    }

    /// Writes page page_no. Writing page page_count() adds a page at the end;
    /// pages further out are refused, so there are never holes.
    pub fn write_page(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        if page_no > self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not write page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        let offset = page_no * PAGE_SIZE;
        match &mut self.disk {
            Disk::Memory(bytes) if page_no == self.page_count => bytes.extend_from_slice(page),
            Disk::Memory(bytes) => bytes[offset..offset + PAGE_SIZE].copy_from_slice(page),
            Disk::File(file) => {
                file.seek(SeekFrom::Start(offset as u64))?;
                file.write_all(page)?;
            }
        }
        if page_no == self.page_count {
            self.page_count += 1;
        }
        Ok(())
    }

    /// Waits until every page written so far is on the disk (fsync). Nothing to do in memory.
    pub fn sync(&mut self) -> Result<(), DbError> {
        if let Disk::File(file) = &mut self.disk {
            file.sync_all()?;
        }
        Ok(())
    }
}
`;

const TABLE_5 = rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one.

use crate::error::DbError;
use crate::page;
use crate::pager::{PAGE_SIZE, Page, Pager};
use crate::row;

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

/// The users table: pages of rows, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    pager: Pager,
}

impl Table {
    /// An empty table in memory.
    pub fn new() -> Table {
        Table { pager: Pager::memory() }
    }

    /// The table stored in the file at path. The file is created if it does not exist.
    pub fn open(path: &str) -> Result<Table, DbError> {
        Ok(Table { pager: Pager::open(path)? })
    }

    /// Adds a row, if it obeys the table's rules: strings fit their columns,
    /// and no other row has the same id. The changed page is on disk when this returns.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }

        // The last page, if there is one and it has room.
        let page_count = self.pager.page_count();
        if page_count > 0 {
            let mut last = self.pager.read_page(page_count - 1)?;
            if page::push_row(&mut last, &bytes) {
                return self.save(page_count - 1, &last);
            }
        }
        // Otherwise a new page at the end.
        let mut page = [0u8; PAGE_SIZE];
        page::push_row(&mut page, &bytes);
        self.save(page_count, &page)
    }

    /// Every row, page by page, in the order they were inserted.
    pub fn rows(&mut self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        for page_no in 0..self.pager.page_count() {
            let page = self.pager.read_page(page_no)?;
            rows.extend(page::rows(&page)?);
        }
        Ok(rows)
    }

    /// Writes a page and waits until it is on the disk.
    fn save(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        self.pager.write_page(page_no, page)?;
        self.pager.sync()
    }
}
`;

const LIB_6 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod parser;
pub mod repl;
pub mod row;
pub mod storage;
pub mod table;
`;

const STORAGE_MOD_6 = rs`
//! Storage: how the table's bytes are laid out in pages, and how pages get to and from the disk.

pub mod page;
pub mod pager;
`;

const PAGE_6 = rs`
//! A heap page: how rows sit inside one page.
//!
//!   bytes 0..2      row count, u16 little-endian
//!   bytes 2..293    slot 0
//!   bytes 293..584  slot 1
//!   ...             14 slots in all, then 20 unused bytes

use crate::error::DbError;
use crate::row::{self, ROW_SIZE};
use crate::storage::pager::{PAGE_SIZE, Page};
use crate::table::Row;

/// The page header: just the number of rows in the page.
pub const HEADER_SIZE: usize = 2;
/// How many rows fit in one page.
pub const ROWS_PER_PAGE: usize = (PAGE_SIZE - HEADER_SIZE) / ROW_SIZE;

/// Where the n-th row of the table lives: (page number, slot in that page).
pub fn location(row_number: usize) -> (usize, usize) {
    (row_number / ROWS_PER_PAGE, row_number % ROWS_PER_PAGE)
}

/// Where a slot starts inside the page.
pub fn slot_offset(slot: usize) -> usize {
    HEADER_SIZE + slot * ROW_SIZE
}

/// How many rows the page holds, read from its header.
pub fn row_count(page: &Page) -> usize {
    u16::from_le_bytes([page[0], page[1]]) as usize
}

/// Reads the row in one slot.
pub fn read_row(page: &Page, slot: usize) -> Result<Row, DbError> {
    let start = slot_offset(slot);
    match page.get(start..start + ROW_SIZE) {
        Some(bytes) => row::deserialize(bytes),
        None => Err(DbError::Corrupt(format!("slot {slot} is outside the page"))),
    }
}

/// Every row in the page, in slot order.
pub fn rows(page: &Page) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    for slot in 0..row_count(page) {
        rows.push(read_row(page, slot)?);
    }
    Ok(rows)
}

/// Puts a row in the next free slot and counts it in the header.
/// Returns false, and changes nothing, if the page is full.
pub fn push_row(page: &mut Page, bytes: &[u8; ROW_SIZE]) -> bool {
    let count = row_count(page);
    if count >= ROWS_PER_PAGE {
        return false;
    }
    let start = slot_offset(count);
    page[start..start + ROW_SIZE].copy_from_slice(bytes);
    page[0..HEADER_SIZE].copy_from_slice(&((count + 1) as u16).to_le_bytes());
    true
}
`;

const PAGER_6 = rs`
//! The pager: the database file seen as a row of fixed-size pages.
//! Page n is the PAGE_SIZE bytes at offset n * PAGE_SIZE. The pager reads and writes
//! whole pages only; what is inside a page is someone else's business.

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

use crate::error::DbError;

/// Bytes in a page. Postgres uses 8192 (BLCKSZ); 4096 matches the OS's own page size.
pub const PAGE_SIZE: usize = 4096;

/// One page of the database, as raw bytes.
pub type Page = [u8; PAGE_SIZE];

/// Where the pages live: a real file, or a buffer in memory laid out exactly like one.
enum Disk {
    Memory(Vec<u8>),
    File(File),
}

/// Reads and writes the pages of one database.
pub struct Pager {
    disk: Disk,
    page_count: usize,
}

impl Pager {
    /// A database with no file: its pages live in memory and vanish on exit.
    pub fn memory() -> Pager {
        Pager { disk: Disk::Memory(Vec::new()), page_count: 0 }
    }

    /// Opens the database file at path, creating it if it does not exist.
    pub fn open(path: &str) -> Result<Pager, DbError> {
        let file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let size = file.metadata()?.len() as usize;
        if size % PAGE_SIZE != 0 {
            return Err(DbError::Corrupt(format!(
                "file \"{path}\" is {size} bytes, not a whole number of {PAGE_SIZE}-byte pages"
            )));
        }
        Ok(Pager { disk: Disk::File(file), page_count: size / PAGE_SIZE })
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.page_count
    }

    /// Reads page page_no.
    pub fn read_page(&mut self, page_no: usize) -> Result<Page, DbError> {
        if page_no >= self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not read page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        let offset = page_no * PAGE_SIZE;
        let mut page = [0u8; PAGE_SIZE];
        match &mut self.disk {
            Disk::Memory(bytes) => page.copy_from_slice(&bytes[offset..offset + PAGE_SIZE]),
            Disk::File(file) => {
                file.seek(SeekFrom::Start(offset as u64))?;
                file.read_exact(&mut page)?;
            }
        }
        Ok(page)
    }

    /// Writes page page_no. Writing page page_count() adds a page at the end;
    /// pages further out are refused, so there are never holes.
    pub fn write_page(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        if page_no > self.page_count {
            return Err(DbError::Corrupt(format!(
                "could not write page {page_no}: there are only {} pages",
                self.page_count
            )));
        }
        let offset = page_no * PAGE_SIZE;
        match &mut self.disk {
            Disk::Memory(bytes) if page_no == self.page_count => bytes.extend_from_slice(page),
            Disk::Memory(bytes) => bytes[offset..offset + PAGE_SIZE].copy_from_slice(page),
            Disk::File(file) => {
                file.seek(SeekFrom::Start(offset as u64))?;
                file.write_all(page)?;
            }
        }
        if page_no == self.page_count {
            self.page_count += 1;
        }
        Ok(())
    }

    /// Waits until every page written so far is on the disk (fsync). Nothing to do in memory.
    pub fn sync(&mut self) -> Result<(), DbError> {
        if let Disk::File(file) = &mut self.disk {
            file.sync_all()?;
        }
        Ok(())
    }
}
`;

const TABLE_6 = rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one.

use crate::error::DbError;
use crate::row;
use crate::storage::page;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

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

/// The users table: pages of rows, in the order they arrived.
/// Like a Postgres heap, it keeps no order of its own.
pub struct Table {
    pager: Pager,
}

impl Table {
    /// An empty table in memory.
    pub fn new() -> Table {
        Table { pager: Pager::memory() }
    }

    /// The table stored in the file at path. The file is created if it does not exist.
    pub fn open(path: &str) -> Result<Table, DbError> {
        Ok(Table { pager: Pager::open(path)? })
    }

    /// Adds a row, if it obeys the table's rules: strings fit their columns,
    /// and no other row has the same id. The changed page is on disk when this returns.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }

        // The last page, if there is one and it has room.
        let page_count = self.pager.page_count();
        if page_count > 0 {
            let mut last = self.pager.read_page(page_count - 1)?;
            if page::push_row(&mut last, &bytes) {
                return self.save(page_count - 1, &last);
            }
        }
        // Otherwise a new page at the end.
        let mut page = [0u8; PAGE_SIZE];
        page::push_row(&mut page, &bytes);
        self.save(page_count, &page)
    }

    /// Every row, page by page, in the order they were inserted.
    pub fn rows(&mut self) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        for page_no in 0..self.pager.page_count() {
            let page = self.pager.read_page(page_no)?;
            rows.extend(page::rows(&page)?);
        }
        Ok(rows)
    }

    /// Writes a page and waits until it is on the disk.
    fn save(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        self.pager.write_page(page_no, page)?;
        self.pager.sync()
    }
}
`;

// ---------- tests ----------

const PAGER_READ_TESTS = rs`
// p8 step 1: the pager sees the database file as pages of 4096 bytes and reads one at a time.
mod common;

use minipg::error::DbError;
use minipg::pager::{PAGE_SIZE, Pager};

/// A file of pages pages where every byte of page n has the value n.
fn write_numbered_pages(path: &str, pages: usize) {
    let mut bytes = Vec::new();
    for n in 0..pages {
        bytes.extend_from_slice(&[n as u8; PAGE_SIZE]);
    }
    std::fs::write(path, bytes).expect("could not write the test file");
}

#[test]
fn a_page_is_4096_bytes() {
    assert_eq!(PAGE_SIZE, 4096, "minipg's pages are 4 KiB");
}

#[test]
fn a_new_file_has_no_pages() {
    let db = common::temp_db("pager-new");
    let pager = Pager::open(&db).expect("a missing file should be created");
    assert_eq!(pager.page_count(), 0, "a new, empty file has 0 pages");
    assert!(std::path::Path::new(&db).exists(), "Pager::open should create the file");
}

#[test]
fn the_page_count_comes_from_the_file_size() {
    let db = common::temp_db("pager-count");
    write_numbered_pages(&db, 3);
    let pager = Pager::open(&db).expect("the file should open");
    assert_eq!(pager.page_count(), 3, "a file of 3 x 4096 bytes has 3 pages");
}

#[test]
fn read_page_returns_the_bytes_at_page_no_times_4096() {
    let db = common::temp_db("pager-read");
    write_numbered_pages(&db, 3);
    let mut pager = Pager::open(&db).expect("the file should open");
    let page = pager.read_page(2).expect("page 2 exists");
    assert!(page.iter().all(|&b| b == 2), "page 2 is bytes 8192..12288, which the test filled with 2s");
    let page = pager.read_page(0).expect("page 0 exists");
    assert!(page.iter().all(|&b| b == 0), "page 0 is bytes 0..4096, filled with 0s");
}

#[test]
fn a_page_past_the_end_is_an_error() {
    let db = common::temp_db("pager-past-end");
    write_numbered_pages(&db, 2);
    let mut pager = Pager::open(&db).expect("the file should open");
    let err = pager.read_page(2).expect_err("pages 0 and 1 exist, page 2 does not");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}

#[test]
fn a_file_that_is_not_whole_pages_is_refused() {
    let db = common::temp_db("pager-torn");
    std::fs::write(&db, vec![0u8; PAGE_SIZE + 100]).expect("could not write the test file");
    match Pager::open(&db) {
        Err(DbError::Corrupt(_)) => {}
        Err(err) => panic!("expected DbError::Corrupt, got {err:?}"),
        Ok(_) => panic!("a file of 4196 bytes is not a whole number of pages; Pager::open should refuse it"),
    }
}
`;

const PAGER_WRITE_TESTS = rs`
// p8 step 2: the pager writes whole pages at their offset, and adds pages at the end.
mod common;

use minipg::error::DbError;
use minipg::pager::{PAGE_SIZE, Pager};

#[test]
fn writing_the_next_page_grows_the_file_by_one_page() {
    let db = common::temp_db("pager-grow");
    let mut pager = Pager::open(&db).expect("the file should open");
    pager.write_page(0, &[7u8; PAGE_SIZE]).expect("page 0 can be added to an empty file");
    pager.write_page(1, &[8u8; PAGE_SIZE]).expect("page 1 can be added after page 0");
    pager.sync().expect("sync should work");
    assert_eq!(pager.page_count(), 2, "two pages were added");
    assert_eq!(std::fs::metadata(&db).expect("the file exists").len(), 2 * 4096, "the file should be exactly 2 pages long");
}

#[test]
fn a_written_page_reads_back_the_same() {
    let db = common::temp_db("pager-roundtrip");
    let mut pager = Pager::open(&db).expect("the file should open");
    let mut page = [0u8; PAGE_SIZE];
    page[0] = 1;
    page[4095] = 255;
    pager.write_page(0, &page).expect("page 0 can be added");
    assert_eq!(pager.read_page(0).expect("page 0 exists"), page, "reading page 0 should give back what was written");
}

#[test]
fn overwriting_a_page_changes_only_that_page() {
    let db = common::temp_db("pager-overwrite");
    let mut pager = Pager::open(&db).expect("the file should open");
    for n in 0..3 {
        pager.write_page(n, &[n as u8; PAGE_SIZE]).expect("adding pages 0, 1, 2");
    }
    pager.write_page(1, &[9u8; PAGE_SIZE]).expect("page 1 can be overwritten");
    assert_eq!(pager.page_count(), 3, "overwriting does not add a page");
    let bytes = std::fs::read(&db).expect("the file exists");
    assert!(bytes[0..4096].iter().all(|&b| b == 0), "page 0 is untouched");
    assert!(bytes[4096..8192].iter().all(|&b| b == 9), "page 1 (bytes 4096..8192) was overwritten with 9s");
    assert!(bytes[8192..12288].iter().all(|&b| b == 2), "page 2 is untouched");
}

#[test]
fn pages_survive_closing_and_reopening() {
    let db = common::temp_db("pager-reopen");
    let mut pager = Pager::open(&db).expect("the file should open");
    pager.write_page(0, &[42u8; PAGE_SIZE]).expect("page 0 can be added");
    pager.sync().expect("sync should work");
    drop(pager);
    let mut pager = Pager::open(&db).expect("the file should open again");
    assert_eq!(pager.page_count(), 1, "the reopened file has the page");
    assert_eq!(pager.read_page(0).expect("page 0 exists"), [42u8; PAGE_SIZE], "with the same bytes");
}

#[test]
fn a_page_beyond_the_end_cannot_be_written() {
    let db = common::temp_db("pager-hole");
    let mut pager = Pager::open(&db).expect("the file should open");
    let err = pager.write_page(1, &[0u8; PAGE_SIZE]).expect_err("page 1 would leave a hole where page 0 should be");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    assert_eq!(pager.page_count(), 0, "nothing was written");
}
`;

const PAGE_TESTS = rs`
// p8 step 3: the layout inside a page. A 2-byte header counts the rows; 14 slots of 291 bytes follow.
use minipg::error::DbError;
use minipg::page::{self, HEADER_SIZE, ROWS_PER_PAGE};
use minipg::pager::{PAGE_SIZE, Page};
use minipg::row::{self, ROW_SIZE};
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

fn bytes_of(r: &Row) -> [u8; ROW_SIZE] {
    row::serialize(r).expect("the test row should fit")
}

#[test]
fn fourteen_rows_fit_in_a_page() {
    assert_eq!(HEADER_SIZE, 2, "the header is one u16: the row count");
    assert_eq!(ROWS_PER_PAGE, 14, "(4096 - 2) / 291 = 14 rows, with 20 bytes left over");
}

#[test]
fn slots_start_after_the_header() {
    assert_eq!(page::slot_offset(0), 2, "slot 0 starts right after the 2-byte header");
    assert_eq!(page::slot_offset(1), 293, "slot 1 starts 291 bytes later");
    assert_eq!(page::slot_offset(13), 2 + 13 * 291, "the last slot starts at 3785");
}

#[test]
fn a_row_number_becomes_a_page_and_a_slot() {
    assert_eq!(page::location(0), (0, 0), "row 0 is page 0, slot 0");
    assert_eq!(page::location(13), (0, 13), "row 13 is the last slot of page 0");
    assert_eq!(page::location(14), (1, 0), "row 14 starts page 1");
    assert_eq!(page::location(100), (7, 2), "row 100: 100 / 14 = 7, remainder 2");
}

#[test]
fn an_empty_page_has_no_rows() {
    let page: Page = [0u8; PAGE_SIZE];
    assert_eq!(page::row_count(&page), 0, "a page of zeros has a row count of 0");
    assert!(page::rows(&page).expect("an empty page decodes").is_empty(), "and no rows");
}

#[test]
fn pushed_rows_go_into_the_next_slot_and_are_counted() {
    let mut page: Page = [0u8; PAGE_SIZE];
    let alice = row(1, "alice", "alice@example.com");
    let bob = row(2, "bob", "bob@example.com");
    assert!(page::push_row(&mut page, &bytes_of(&alice)), "an empty page has room");
    assert!(page::push_row(&mut page, &bytes_of(&bob)), "so does a page with one row");
    assert_eq!(page[0..2], [2, 0], "the header holds the count, 2, as a little-endian u16");
    assert_eq!(page[293..584], bytes_of(&bob), "bob's bytes are in slot 1, bytes 293..584");
    assert_eq!(page::read_row(&page, 0).expect("slot 0 decodes"), alice, "slot 0 holds alice");
    assert_eq!(page::rows(&page).expect("the page decodes"), vec![alice, bob], "rows() reads every slot in order");
}

#[test]
fn a_full_page_refuses_another_row() {
    let mut page: Page = [0u8; PAGE_SIZE];
    for id in 0..14 {
        assert!(page::push_row(&mut page, &bytes_of(&row(id, "n", "e"))), "row {id} should fit");
    }
    let before = page;
    assert!(!page::push_row(&mut page, &bytes_of(&row(99, "n", "e"))), "the 15th row does not fit");
    assert_eq!(page, before, "a refused push must not change the page");
}

#[test]
fn a_slot_outside_the_page_is_corrupt() {
    let page: Page = [0u8; PAGE_SIZE];
    let err = page::read_row(&page, 14).expect_err("slot 14 would run past byte 4096");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}
`;

const PAGER_MEMORY_TESTS = rs`
// p8 step 4: a pager with no file. Its "disk" is a Vec<u8> laid out exactly like the file,
// so minipg without a file argument keeps working when the table moves into pages.
use minipg::error::DbError;
use minipg::pager::{PAGE_SIZE, Pager};

#[test]
fn a_memory_pager_starts_empty() {
    assert_eq!(Pager::memory().page_count(), 0, "Pager::memory() has no pages yet");
}

#[test]
fn a_memory_pager_reads_back_what_it_wrote() {
    let mut pager = Pager::memory();
    pager.write_page(0, &[1u8; PAGE_SIZE]).expect("page 0 can be added");
    pager.write_page(1, &[2u8; PAGE_SIZE]).expect("page 1 can be added");
    pager.write_page(0, &[3u8; PAGE_SIZE]).expect("page 0 can be overwritten");
    pager.sync().expect("sync does nothing in memory, and works");
    assert_eq!(pager.page_count(), 2, "two pages were added");
    assert_eq!(pager.read_page(0).expect("page 0 exists"), [3u8; PAGE_SIZE], "page 0 holds the last bytes written to it");
    assert_eq!(pager.read_page(1).expect("page 1 exists"), [2u8; PAGE_SIZE], "page 1 is unchanged");
}

#[test]
fn a_memory_pager_has_the_same_rules_as_a_file() {
    let mut pager = Pager::memory();
    let err = pager.read_page(0).expect_err("there is no page 0 yet");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    let err = pager.write_page(1, &[0u8; PAGE_SIZE]).expect_err("page 1 would leave a hole");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}
`;

const PERSIST_LOAD_TESTS_8 = rs`
// On start, minipg loads the rows already in the file.
// Updated in p8-01: the file is made of 4096-byte pages now. The tests build one page by hand:
// a 2-byte row count, then the rows, 291 bytes each, then zeros up to 4096.
mod common;

use minipg::row;
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

/// Writes a database file of one page holding these rows, the way minipg stores them.
fn write_db(path: &str, rows: &[Row]) {
    let mut page = vec![0u8; 4096];
    page[0..2].copy_from_slice(&(rows.len() as u16).to_le_bytes());
    for (slot, r) in rows.iter().enumerate() {
        let start = 2 + slot * 291;
        page[start..start + 291].copy_from_slice(&row::serialize(r).expect("the test row should fit"));
    }
    std::fs::write(path, page).expect("could not write the test database");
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

const PERSIST_FORMAT_TESTS_8 = rs`
// The database file's format.
// Updated in p8-01: pages of 4096 bytes. Each page: a u16 row count, then up to 14 rows of 291 bytes.
mod common;

use minipg::row;
use minipg::table::Row;

/// Inserts rows with ids 1..=n into a new database file and returns the file's bytes.
fn file_after_inserts(name: &str, n: usize) -> Vec<u8> {
    let db = common::temp_db(name);
    let mut input = String::new();
    for id in 1..=n {
        input.push_str(&format!("insert {id} user{id} user{id}@example.com\n"));
    }
    common::run_with_args(&[&db], &input);
    std::fs::read(&db).expect("the database file should exist")
}

#[test]
fn one_row_makes_one_page() {
    let bytes = file_after_inserts("format-one", 1);
    assert_eq!(bytes.len(), 4096, "one row should make a file of exactly one page");
    assert_eq!(bytes[0..2], [1, 0], "the page header says 1 row (u16 little-endian)");
    let user1 = Row { id: 1, name: "user1".to_string(), email: "user1@example.com".to_string() };
    assert_eq!(bytes[2..293], row::serialize(&user1).expect("fits"), "slot 0 (bytes 2..293) holds the row");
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
`;

const TABLE_PAGES_TESTS = rs`
// p8 step 5: the table keeps its rows in pages, through the pager.
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") }
}

#[test]
fn rows_across_several_pages_come_back_in_order() {
    let mut table = Table::new();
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
    let mut table = Table::new();
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    assert!(table.insert(row(3)).is_err(), "id 3 is on page 0: a duplicate");
    assert!(table.insert(row(17)).is_err(), "id 17 is on page 1: a duplicate");
    assert_eq!(table.rows().expect("the rows should decode").len(), 20, "refused rows are not added");
}
`;

const PAGER_READ_TESTS_6 = rs`
// p8 step 1: the pager sees the database file as pages of 4096 bytes and reads one at a time.
// Updated in the p8 refactor: the module now lives at minipg::storage.
mod common;

use minipg::error::DbError;
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// A file of pages pages where every byte of page n has the value n.
fn write_numbered_pages(path: &str, pages: usize) {
    let mut bytes = Vec::new();
    for n in 0..pages {
        bytes.extend_from_slice(&[n as u8; PAGE_SIZE]);
    }
    std::fs::write(path, bytes).expect("could not write the test file");
}

#[test]
fn a_page_is_4096_bytes() {
    assert_eq!(PAGE_SIZE, 4096, "minipg's pages are 4 KiB");
}

#[test]
fn a_new_file_has_no_pages() {
    let db = common::temp_db("pager-new");
    let pager = Pager::open(&db).expect("a missing file should be created");
    assert_eq!(pager.page_count(), 0, "a new, empty file has 0 pages");
    assert!(std::path::Path::new(&db).exists(), "Pager::open should create the file");
}

#[test]
fn the_page_count_comes_from_the_file_size() {
    let db = common::temp_db("pager-count");
    write_numbered_pages(&db, 3);
    let pager = Pager::open(&db).expect("the file should open");
    assert_eq!(pager.page_count(), 3, "a file of 3 x 4096 bytes has 3 pages");
}

#[test]
fn read_page_returns_the_bytes_at_page_no_times_4096() {
    let db = common::temp_db("pager-read");
    write_numbered_pages(&db, 3);
    let mut pager = Pager::open(&db).expect("the file should open");
    let page = pager.read_page(2).expect("page 2 exists");
    assert!(page.iter().all(|&b| b == 2), "page 2 is bytes 8192..12288, which the test filled with 2s");
    let page = pager.read_page(0).expect("page 0 exists");
    assert!(page.iter().all(|&b| b == 0), "page 0 is bytes 0..4096, filled with 0s");
}

#[test]
fn a_page_past_the_end_is_an_error() {
    let db = common::temp_db("pager-past-end");
    write_numbered_pages(&db, 2);
    let mut pager = Pager::open(&db).expect("the file should open");
    let err = pager.read_page(2).expect_err("pages 0 and 1 exist, page 2 does not");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}

#[test]
fn a_file_that_is_not_whole_pages_is_refused() {
    let db = common::temp_db("pager-torn");
    std::fs::write(&db, vec![0u8; PAGE_SIZE + 100]).expect("could not write the test file");
    match Pager::open(&db) {
        Err(DbError::Corrupt(_)) => {}
        Err(err) => panic!("expected DbError::Corrupt, got {err:?}"),
        Ok(_) => panic!("a file of 4196 bytes is not a whole number of pages; Pager::open should refuse it"),
    }
}
`;

const PAGER_WRITE_TESTS_6 = rs`
// p8 step 2: the pager writes whole pages at their offset, and adds pages at the end.
// Updated in the p8 refactor: the module now lives at minipg::storage.
mod common;

use minipg::error::DbError;
use minipg::storage::pager::{PAGE_SIZE, Pager};

#[test]
fn writing_the_next_page_grows_the_file_by_one_page() {
    let db = common::temp_db("pager-grow");
    let mut pager = Pager::open(&db).expect("the file should open");
    pager.write_page(0, &[7u8; PAGE_SIZE]).expect("page 0 can be added to an empty file");
    pager.write_page(1, &[8u8; PAGE_SIZE]).expect("page 1 can be added after page 0");
    pager.sync().expect("sync should work");
    assert_eq!(pager.page_count(), 2, "two pages were added");
    assert_eq!(std::fs::metadata(&db).expect("the file exists").len(), 2 * 4096, "the file should be exactly 2 pages long");
}

#[test]
fn a_written_page_reads_back_the_same() {
    let db = common::temp_db("pager-roundtrip");
    let mut pager = Pager::open(&db).expect("the file should open");
    let mut page = [0u8; PAGE_SIZE];
    page[0] = 1;
    page[4095] = 255;
    pager.write_page(0, &page).expect("page 0 can be added");
    assert_eq!(pager.read_page(0).expect("page 0 exists"), page, "reading page 0 should give back what was written");
}

#[test]
fn overwriting_a_page_changes_only_that_page() {
    let db = common::temp_db("pager-overwrite");
    let mut pager = Pager::open(&db).expect("the file should open");
    for n in 0..3 {
        pager.write_page(n, &[n as u8; PAGE_SIZE]).expect("adding pages 0, 1, 2");
    }
    pager.write_page(1, &[9u8; PAGE_SIZE]).expect("page 1 can be overwritten");
    assert_eq!(pager.page_count(), 3, "overwriting does not add a page");
    let bytes = std::fs::read(&db).expect("the file exists");
    assert!(bytes[0..4096].iter().all(|&b| b == 0), "page 0 is untouched");
    assert!(bytes[4096..8192].iter().all(|&b| b == 9), "page 1 (bytes 4096..8192) was overwritten with 9s");
    assert!(bytes[8192..12288].iter().all(|&b| b == 2), "page 2 is untouched");
}

#[test]
fn pages_survive_closing_and_reopening() {
    let db = common::temp_db("pager-reopen");
    let mut pager = Pager::open(&db).expect("the file should open");
    pager.write_page(0, &[42u8; PAGE_SIZE]).expect("page 0 can be added");
    pager.sync().expect("sync should work");
    drop(pager);
    let mut pager = Pager::open(&db).expect("the file should open again");
    assert_eq!(pager.page_count(), 1, "the reopened file has the page");
    assert_eq!(pager.read_page(0).expect("page 0 exists"), [42u8; PAGE_SIZE], "with the same bytes");
}

#[test]
fn a_page_beyond_the_end_cannot_be_written() {
    let db = common::temp_db("pager-hole");
    let mut pager = Pager::open(&db).expect("the file should open");
    let err = pager.write_page(1, &[0u8; PAGE_SIZE]).expect_err("page 1 would leave a hole where page 0 should be");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    assert_eq!(pager.page_count(), 0, "nothing was written");
}
`;

const PAGE_TESTS_6 = rs`
// p8 step 3: the layout inside a page. A 2-byte header counts the rows; 14 slots of 291 bytes follow.
// Updated in the p8 refactor: the module now lives at minipg::storage.
use minipg::error::DbError;
use minipg::storage::page::{self, HEADER_SIZE, ROWS_PER_PAGE};
use minipg::storage::pager::{PAGE_SIZE, Page};
use minipg::row::{self, ROW_SIZE};
use minipg::table::Row;

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

fn bytes_of(r: &Row) -> [u8; ROW_SIZE] {
    row::serialize(r).expect("the test row should fit")
}

#[test]
fn fourteen_rows_fit_in_a_page() {
    assert_eq!(HEADER_SIZE, 2, "the header is one u16: the row count");
    assert_eq!(ROWS_PER_PAGE, 14, "(4096 - 2) / 291 = 14 rows, with 20 bytes left over");
}

#[test]
fn slots_start_after_the_header() {
    assert_eq!(page::slot_offset(0), 2, "slot 0 starts right after the 2-byte header");
    assert_eq!(page::slot_offset(1), 293, "slot 1 starts 291 bytes later");
    assert_eq!(page::slot_offset(13), 2 + 13 * 291, "the last slot starts at 3785");
}

#[test]
fn a_row_number_becomes_a_page_and_a_slot() {
    assert_eq!(page::location(0), (0, 0), "row 0 is page 0, slot 0");
    assert_eq!(page::location(13), (0, 13), "row 13 is the last slot of page 0");
    assert_eq!(page::location(14), (1, 0), "row 14 starts page 1");
    assert_eq!(page::location(100), (7, 2), "row 100: 100 / 14 = 7, remainder 2");
}

#[test]
fn an_empty_page_has_no_rows() {
    let page: Page = [0u8; PAGE_SIZE];
    assert_eq!(page::row_count(&page), 0, "a page of zeros has a row count of 0");
    assert!(page::rows(&page).expect("an empty page decodes").is_empty(), "and no rows");
}

#[test]
fn pushed_rows_go_into_the_next_slot_and_are_counted() {
    let mut page: Page = [0u8; PAGE_SIZE];
    let alice = row(1, "alice", "alice@example.com");
    let bob = row(2, "bob", "bob@example.com");
    assert!(page::push_row(&mut page, &bytes_of(&alice)), "an empty page has room");
    assert!(page::push_row(&mut page, &bytes_of(&bob)), "so does a page with one row");
    assert_eq!(page[0..2], [2, 0], "the header holds the count, 2, as a little-endian u16");
    assert_eq!(page[293..584], bytes_of(&bob), "bob's bytes are in slot 1, bytes 293..584");
    assert_eq!(page::read_row(&page, 0).expect("slot 0 decodes"), alice, "slot 0 holds alice");
    assert_eq!(page::rows(&page).expect("the page decodes"), vec![alice, bob], "rows() reads every slot in order");
}

#[test]
fn a_full_page_refuses_another_row() {
    let mut page: Page = [0u8; PAGE_SIZE];
    for id in 0..14 {
        assert!(page::push_row(&mut page, &bytes_of(&row(id, "n", "e"))), "row {id} should fit");
    }
    let before = page;
    assert!(!page::push_row(&mut page, &bytes_of(&row(99, "n", "e"))), "the 15th row does not fit");
    assert_eq!(page, before, "a refused push must not change the page");
}

#[test]
fn a_slot_outside_the_page_is_corrupt() {
    let page: Page = [0u8; PAGE_SIZE];
    let err = page::read_row(&page, 14).expect_err("slot 14 would run past byte 4096");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}
`;

const PAGER_MEMORY_TESTS_6 = rs`
// p8 step 4: a pager with no file. Its "disk" is a Vec<u8> laid out exactly like the file,
// Updated in the p8 refactor: the module now lives at minipg::storage.
// so minipg without a file argument keeps working when the table moves into pages.
use minipg::error::DbError;
use minipg::storage::pager::{PAGE_SIZE, Pager};

#[test]
fn a_memory_pager_starts_empty() {
    assert_eq!(Pager::memory().page_count(), 0, "Pager::memory() has no pages yet");
}

#[test]
fn a_memory_pager_reads_back_what_it_wrote() {
    let mut pager = Pager::memory();
    pager.write_page(0, &[1u8; PAGE_SIZE]).expect("page 0 can be added");
    pager.write_page(1, &[2u8; PAGE_SIZE]).expect("page 1 can be added");
    pager.write_page(0, &[3u8; PAGE_SIZE]).expect("page 0 can be overwritten");
    pager.sync().expect("sync does nothing in memory, and works");
    assert_eq!(pager.page_count(), 2, "two pages were added");
    assert_eq!(pager.read_page(0).expect("page 0 exists"), [3u8; PAGE_SIZE], "page 0 holds the last bytes written to it");
    assert_eq!(pager.read_page(1).expect("page 1 exists"), [2u8; PAGE_SIZE], "page 1 is unchanged");
}

#[test]
fn a_memory_pager_has_the_same_rules_as_a_file() {
    let mut pager = Pager::memory();
    let err = pager.read_page(0).expect_err("there is no page 0 yet");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
    let err = pager.write_page(1, &[0u8; PAGE_SIZE]).expect_err("page 1 would leave a hole");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}
`;

export default {
  goal: 'Learn why databases read and write whole fixed-size pages, then build a pager that moves 4096-byte pages between disk and memory, lay rows out inside a page, store the users table in pages, and move it all into a storage module.',
  sections: [
    {
      type: 'read', id: 'why-pages', title: 'Why databases read whole pages',
      blocks: [
        'A disk never hands over a single byte. An SSD reads and writes in blocks of 4 KiB or more, and the OS caches files in 4 KiB pages of its own. When you ask for 291 bytes, the hardware moves at least 4096.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="The database file as a row of 4096-byte pages: page 0 at offset 0, page 1 at 4096, page 2 at 8192, page 3 at 12288. Reading page 2 means one seek to 8192 and one read of 4096 bytes">
  <text x="10" y="18" class="lbl">users.db, seen by the pager</text>
  <rect x="10" y="28" width="150" height="50" class="box"/><text x="85" y="58" text-anchor="middle" class="mono">page 0</text>
  <rect x="160" y="28" width="150" height="50" class="box"/><text x="235" y="58" text-anchor="middle" class="mono">page 1</text>
  <rect x="310" y="28" width="150" height="50" class="hot"/><text x="385" y="58" text-anchor="middle" class="mono">page 2</text>
  <rect x="460" y="28" width="150" height="50" class="box"/><text x="535" y="58" text-anchor="middle" class="mono">page 3</text>
  <text x="10" y="96" class="lbl">0</text><text x="160" y="96" class="lbl">4096</text><text x="310" y="96" class="lbl">8192</text><text x="460" y="96" class="lbl">12288</text><text x="590" y="96" class="lbl">16384</text>
  <path class="arrow-b" d="M385 112 V80"/>
  <text x="250" y="132" class="lbl blue">read page 2: seek to 2 x 4096 = 8192, read 4096 bytes</text>
  <rect x="310" y="150" width="150" height="50" class="ok"/><text x="385" y="172" text-anchor="middle" class="mono">[u8; 4096]</text><text x="385" y="190" text-anchor="middle" class="lbl">in memory</text>
  <path class="arrow" d="M385 132 V148"/>
</svg>`, caption: 'Page n starts at byte n x 4096. Finding a page is a multiplication.' },
        'So databases work in **pages**: fixed-size blocks of the file that are always read and written whole. Rows live inside pages. When minipg needs a row, it reads the page that holds it.',
        { terms: [
          ['page', 'A page is a fixed-size block of the database file, read and written as one unit. Postgres calls it a block.'],
          ['page number', 'It is the page\'s position in the file, from 0. Page n starts at byte `n * PAGE_SIZE`.'],
          ['pager', 'The pager moves whole pages between the file and memory. It knows nothing about rows.'],
        ] },
        'Pages also fix the problem from the last lesson. minipg loaded the whole file at start. With pages it can read only the pages it needs, so a table can grow far bigger than RAM.',
        { mem: 'minipg uses 4096-byte pages, the same size as the OS\'s memory pages and the usual SSD block. A 4096-byte read at an offset that is a multiple of 4096 lines up with one OS page cache page, so the kernel copies one page and touches nothing around it.', title: 'Why 4096' },
        { pg: 'Postgres pages are 8192 bytes, set by `BLCKSZ` when Postgres is compiled. You cannot change it on a running server. Bigger pages hold more rows per read and make B-trees shallower, and smaller pages waste less when you need one row. Most databases pick 4, 8 or 16 KiB (MySQL\'s InnoDB uses 16 KiB).' },
      ],
    },
    {
      type: 'read', id: 'seek', title: 'Reading at an offset',
      blocks: [
        'Reading page 2 takes two steps. You move the file\'s position to byte 8192 with `seek`, then read exactly 4096 bytes with `read_exact`:',
        { code: rs`
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};

fn main() -> std::io::Result<()> {
    let path = std::env::temp_dir().join("minipg-seek-demo.db");
    let mut bytes = Vec::new();
    for page in 0..3u8 {
        bytes.extend_from_slice(&[page; 8]); // 3 tiny "pages" of 8 bytes
    }
    fs::write(&path, &bytes)?;

    let mut file = File::open(&path)?;
    let mut page = [0u8; 8];
    file.seek(SeekFrom::Start(2 * 8))?;
    file.read_exact(&mut page)?;
    println!("page 2: {page:?}");
    println!("file size {} = {} pages", file.metadata()?.len(), file.metadata()?.len() / 8);
    Ok(())
}`, run: true },
        { terms: [
          ['`use std::io::{Read, Seek, SeekFrom}`', '`Read` and `Seek` are traits, so their methods work on a `File` once they are in scope. `SeekFrom` is an enum that says where to measure a position from.'],
          ['`for page in 0..3u8`', 'The loop counts 0, 1, 2. The `u8` suffix makes `page` a byte, so it can fill a byte array.'],
          ['`[page; 8]` and `[0u8; 8]`', 'Each is an array of 8 bytes, all equal to the value before the `;`.'],
          ['`File::open(&path)`', 'It opens an existing file for reading only, as in lesson 1.15.'],
          ['`seek(SeekFrom::Start(n))`', '`seek` moves the file position to byte n. The next read or write starts there.'],
          ['`read_exact(&mut buf)`', '`read_exact` fills the whole buffer, or fails if the file ends first.'],
          ['`file.metadata()?.len()`', 'This gives the file\'s size in bytes, as a `u64`.'],
        ] },
        'The pager also needs to know how many pages exist. It divides the file size by 4096. A size that does not divide evenly means a damaged file, so the pager refuses it, like `Table::open` did with rows.',
        { mem: 'Each `seek` plus `read_exact` is two system calls, and the kernel copies 4096 bytes from its page cache into your array. If the page is not in the page cache yet, the kernel also waits for the drive. That wait is the slow part, and the buffer pool in part 9 exists to avoid it.', title: 'What one page read costs' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-offset', q: 'With 4096-byte pages, at which byte does page 3 start?', choices: ['3', '12288', '16384'], answer: 1,
          explain: 'Page n starts at n x 4096, and 3 x 4096 = 12288. Page 4 would start at 16384.' },
        { id: 'q-count', q: 'A database file is 20480 bytes. How many pages does it have?', choices: ['4', '5', '20'], answer: 1,
          explain: '20480 / 4096 = 5, with nothing left over.' },
        { id: 'q-blcksz', q: 'How big is a page in Postgres?', choices: ['4096 bytes, like the OS page', '8192 bytes, set by BLCKSZ at compile time', 'It grows with the table'], answer: 1,
          explain: 'Postgres uses 8 KiB pages. BLCKSZ is fixed when Postgres is built and cannot change on a running server.' },
        { id: 'q-seek', q: 'What does this print?', wrap: true, code: rs`
let page_no: u64 = 5;
let page_size: u64 = 4096;
println!("{}", page_no * page_size + 100);`,
          choices: ['`20580`', '`4196`', '`500`'], answer: 0,
          explain: 'Page 5 starts at 5 x 4096 = 20480, and byte 100 inside it is 20480 + 100 = 20580.' },
      ],
    },
    {
      type: 'task', id: 't-pager-read', kind: 'build', title: 'Read one page',
      focus: 'src/pager.rs',
      blocks: [
        'Create `src/pager.rs`. It holds the page size, a type for a page, and a `Pager` that opens a file and reads pages from it:',
        { code: rs`
pub const PAGE_SIZE: usize = 4096;
pub type Page = [u8; PAGE_SIZE];

pub struct Pager {
    file: File,
    page_count: usize,
}`, file: 'src/pager.rs' },
        { table: { head: ['Method', 'Does'], rows: [
          ['`Pager::open(path: &str) -> Result<Pager, DbError>`', 'opens or creates the file (read and write), counts its pages, and refuses a size that is not whole pages with `DbError::Corrupt`'],
          ['`page_count(&self) -> usize`', 'how many pages the file has'],
          ['`read_page(&mut self, page_no: usize) -> Result<Page, DbError>`', 'seeks to `page_no * PAGE_SIZE` and reads 4096 bytes. A page past the end is `DbError::Corrupt`.'],
        ] } },
        'The table does not use the pager yet. Read `tests/pager_read.rs`: the tests write files of numbered pages and read them back.',
        { note: '`pub type Page = [u8; PAGE_SIZE];` is a **type alias**, a second name for an existing type. `Page` and `[u8; 4096]` are the same type, and the short name says what the bytes mean.', title: 'Type aliases' },
      ],
      newHere: [
        { name: '`pub type Page = [u8; PAGE_SIZE];`', what: 'A type alias gives an existing type a second name. `Page` and `[u8; 4096]` are the same type, so you can pass one where the other is expected.' },
        { name: '`[n as u8; PAGE_SIZE]` in the tests', what: 'This is an array of 4096 bytes, each one `n`. `n as u8` converts the `usize` counter to a byte, because the array holds `u8`.' },
        { name: '`page.iter().all(|&b| b == 2)`', what: '`all` returns `true` if the closure returns `true` for every item. `|&b|` takes each `&u8` the iterator hands out and binds the byte itself to `b`, as in lesson 6.1.' },
        { name: '`match Pager::open(&db) { Err(DbError::Corrupt(_)) => {} ... }`', what: 'The test matches the whole `Result`. `{}` is an empty block, so the expected case does nothing. `panic!("...")` stops the test with a message, which fails it.' },
        { name: '`vec![0u8; PAGE_SIZE + 100]`', what: 'This is a `Vec` of 4196 zero bytes. `vec!` takes the same `[value; count]` form as an array, and the count may be any expression.' },
        { name: '`Seek`, `SeekFrom::Start(n)` and `read_exact`', what: '`seek` moves the file position to byte `n`, and `read_exact` fills a buffer or fails, as the section above shows.' },
        { name: '`file.metadata()?.len()`', what: 'It returns the file\'s size in bytes as a `u64` (lesson 1.15).' },
        { name: '`value as usize` and `value as u64`', what: '`as` converts a number to another number type. `usize` is the size of a memory address, 64 bits on your machine. File offsets in `std` are `u64`.' },
      ],
      tests: { 'tests/pager_read.rs': PAGER_READ_TESTS },
      solution: { 'src/lib.rs': LIB_1, 'src/pager.rs': PAGER_1 },
      why: [
        { name: '`PAGE_SIZE: usize = 4096`',
          what: 'One constant fixes the size of every page.',
          why: '4096 matches the OS memory page and the usual SSD block, as the first section says. Postgres uses 8192, so the number is a choice, and a constant writes it in one place. `usize` is the type Rust uses for lengths and indexes, so `[u8; PAGE_SIZE]` and slicing need no casts.' },
        { name: '`Page` is a type alias',
          what: 'A page is a plain array of 4096 bytes with a short name.',
          why: 'An alias keeps every array tool working: indexing, slicing, `copy_from_slice`, `==`. A `struct Page([u8; PAGE_SIZE])` would hide them behind `.0` and add nothing yet. The name still tells readers what the bytes are.' },
        { name: '`read_page` returns an array',
          what: '`read_page` returns `[u8; 4096]` by value.',
          why: 'The size is part of the type, so the compiler stops anyone from passing 4000 bytes as a page. An array needs no heap allocation, which a `Vec<u8>` does. The cost is a 4 KiB copy each time a page is returned or moved.' },
        { name: 'The pager opens with `write(true)`',
          what: 'The file opens for reading and writing at any position.',
          why: 'The pager will overwrite pages in the middle of the file. Append mode would send every write to the end, whatever `seek` said.' },
        { name: '`page_count` stored in the struct',
          what: 'The pager counts the pages once, at open, and keeps the number.',
          why: 'Asking the OS for the file size on every call would cost a syscall. Only the pager writes the file, so it can keep the count right itself.' },
        { name: '`read_page(&mut self, ...)` takes `&mut self`',
          what: 'Reading changes the `Pager`.',
          why: '`seek` and `read_exact` move the file position, which is state inside the `File`. Rust only allows that through `&mut`. A file has one position, so two readers at once would get in each other\'s way.' },
        { name: 'A page past the end is `Corrupt`',
          what: '`read_page` checks `page_no >= self.page_count` before it touches the file.',
          why: 'Without the check, `read_exact` would fail with an `UnexpectedEof` I/O error that says nothing about pages. Asking for a page that does not exist means the caller has a bug or the data is damaged. A message naming the page number helps find which.' },
        { name: '`Ok(Pager { file, page_count: size / PAGE_SIZE })`',
          what: '`file` uses the field shorthand, and `page_count` is computed in place.',
          why: 'The size check above has already proved the division leaves nothing over.' },
        { name: 'The tests fill page n with the byte n',
          what: '`write_numbered_pages` makes every byte of page 2 equal 2, and so on.',
          why: 'If `read_page` seeks to the wrong offset, it returns bytes from another page, and the test sees the wrong number. Each page is easy to recognise.' },
      ],
      hints: [
        'Add `pub mod pager;` to `lib.rs`. In `pager.rs` you need `std::fs::{File, OpenOptions}`, `std::io::{Read, Seek, SeekFrom}` and `crate::error::DbError`.',
        'Open with `OpenOptions::new().read(true).write(true).create(true).open(path)?`. The size is `file.metadata()?.len() as usize`.',
        { code: rs`
if size % PAGE_SIZE != 0 {
    return Err(DbError::Corrupt(format!(
        "file \"{path}\" is {size} bytes, not a whole number of {PAGE_SIZE}-byte pages"
    )));
}
Ok(Pager { file, page_count: size / PAGE_SIZE })` },
        { code: rs`
pub fn read_page(&mut self, page_no: usize) -> Result<Page, DbError> {
    // a page_no >= self.page_count is DbError::Corrupt
    let mut page = [0u8; PAGE_SIZE];
    self.file.seek(SeekFrom::Start((page_no * PAGE_SIZE) as u64))?;
    // fill page with read_exact
    Ok(page)
}` },
      ],
    },
    {
      type: 'task', id: 't-pager-write', kind: 'build', title: 'Write one page',
      focus: 'src/pager.rs',
      blocks: [
        'Add two methods. `write_page(&mut self, page_no: usize, page: &Page)` seeks to the page and writes all 4096 bytes. `sync(&mut self)` calls `sync_all` on the file, so a caller can choose when to wait for the disk.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="A file of 2 pages. Writing page 1 overwrites it in place. Writing page 2 adds a page at the end. Writing page 4 is refused, because page 3 would be a hole">
  <rect x="10" y="30" width="110" height="44" class="box"/><text x="65" y="57" text-anchor="middle" class="mono">page 0</text>
  <rect x="120" y="30" width="110" height="44" class="hot"/><text x="175" y="57" text-anchor="middle" class="mono">page 1</text>
  <rect x="230" y="30" width="110" height="44" class="ok"/><text x="285" y="57" text-anchor="middle" class="mono">page 2</text>
  <rect x="340" y="30" width="110" height="44" class="ghost"/><text x="395" y="57" text-anchor="middle" class="mono">page 3</text>
  <rect x="450" y="30" width="110" height="44" class="err"/><text x="505" y="57" text-anchor="middle" class="mono">page 4</text>
  <text x="120" y="96" class="lbl">overwrite in place</text>
  <text x="230" y="116" class="lbl">page_no == page_count: adds a page</text>
  <text x="340" y="136" class="lbl">page_no &gt; page_count: refused, it would leave a hole</text>
</svg>`, caption: 'The file only ever grows by one page at a time.' },
        'Writing page `page_count()` adds a page at the end and increments the count. A higher number would leave a hole in the file, so `write_page` refuses it with `DbError::Corrupt`. Read `tests/pager_write.rs`.',
      ],
      newHere: [
        { name: '`page: &Page`', what: '`page` is a reference. The caller lends the 4096 bytes and keeps them.' },
        { name: '`self.page_count += 1`', what: '`a += b` is short for `a = a + b`. This line adds 1 to the field in place.' },
        { name: '`std::fs::metadata(&db)` in the tests', what: '`fs::metadata` reads a file\'s details by path, without opening it. `.len()` on the result is the size in bytes.' },
        { name: '`page[0] = 1;` and `page[4095] = 255;`', what: 'These lines set single bytes of a `mut` array by index. 4095 is the last index of a 4096-byte page.' },
        { name: '`bytes[4096..8192]`', what: 'This range of the `Vec` is page 1. It runs from byte 4096 up to, but not including, 8192.' },
      ],
      tests: { 'tests/pager_write.rs': PAGER_WRITE_TESTS },
      solution: { 'src/pager.rs': PAGER_2 },
      why: [
        { name: '`write_page` borrows the page',
          what: '`write_page` takes `&Page`.',
          why: 'Writing only reads the bytes. Taking `Page` by value would copy 4 KiB into the call, and callers that want to keep the page would need another copy.' },
        { name: '`page_no > self.page_count` is refused',
          what: 'You may overwrite any existing page or add the next one. Anything further is an error.',
          why: 'Seeking past the end and writing would make the OS fill the gap with zeros. A page of zeros looks like an empty page, so a bug would hide as missing rows. Refusing it keeps the file a list of pages with no holes.' },
        { name: 'The count grows only for the next page',
          what: '`if page_no == self.page_count { self.page_count += 1; }` runs after the write succeeds.',
          why: 'Overwriting page 1 of 3 leaves 3 pages. If `write_all` fails, `?` returns first, and the count still matches the file.' },
        { name: 'Syncing is a separate method',
          what: '`write_page` leaves syncing to `sync`.',
          why: 'An fsync costs up to milliseconds. A caller that writes several pages can sync once at the end. The pager moves pages, and the caller decides when to wait for the disk.' },
        { name: '`sync` ends with `Ok(())`',
          what: '`self.file.sync_all()?;` returns an `io::Result<()>`, and the function returns `Result<(), DbError>`.',
          why: '`?` converts the `io::Error` into a `DbError` with the `From` impl from lesson 4.2. Returning `self.file.sync_all()` directly would not compile, since the error types differ.' },
        { name: 'The tests read the file with `std::fs`',
          what: '`overwriting_a_page_changes_only_that_page` reads the raw file and checks byte ranges.',
          why: 'Reading back through the pager could hide a bug where reads and writes use the same wrong offset. The raw bytes show where each page landed.' },
      ],
      hints: [
        'Writing needs the `Write` trait: `use std::io::{Read, Seek, SeekFrom, Write};`.',
        'Check `page_no > self.page_count` first and return the error. After that, seek to `page_no * PAGE_SIZE` the same way `read_page` does, and `write_all(page)`.',
        { code: rs`
if page_no == self.page_count {
    self.page_count += 1;
}
Ok(())` },
        '`sync` is two lines: `self.file.sync_all()?;` then `Ok(())`. The `?` turns the `io::Error` into a `DbError`.',
      ],
    },
    {
      type: 'read', id: 'inside-page', title: 'Rows inside a page',
      blocks: [
        'A page is 4096 bytes and a row is 291, so 14 rows fit, with room to spare for a small header. The header holds one number, how many rows the page has:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Layout of one minipg heap page: bytes 0 to 2 hold the row count as a u16, then slot 0 from 2 to 293, slot 1 from 293 to 584, and so on up to slot 13 ending at 4076, then 20 unused bytes up to 4096">
  <rect x="10" y="30" width="40" height="50" class="hot"/><text x="30" y="60" text-anchor="middle" class="mono">2</text>
  <rect x="50" y="30" width="110" height="50" class="box"/><text x="105" y="52" text-anchor="middle" class="mono">slot 0</text><text x="105" y="70" text-anchor="middle" class="lbl">291 bytes</text>
  <rect x="160" y="30" width="110" height="50" class="box"/><text x="215" y="52" text-anchor="middle" class="mono">slot 1</text><text x="215" y="70" text-anchor="middle" class="lbl">291 bytes</text>
  <rect x="270" y="30" width="200" height="50" class="ghost"/><text x="370" y="60" text-anchor="middle" class="mono">slots 2 to 13, empty</text>
  <rect x="470" y="30" width="110" height="50" class="ghost"/><text x="525" y="60" text-anchor="middle" class="mono">slot 13</text>
  <rect x="580" y="30" width="50" height="50" class="box"/><text x="605" y="60" text-anchor="middle" class="lbl">20</text>
  <text x="10" y="98" class="lbl">0</text><text x="46" y="98" class="lbl">2</text><text x="156" y="98" class="lbl">293</text><text x="266" y="98" class="lbl">584</text><text x="466" y="98" class="lbl">3785</text><text x="570" y="98" class="lbl">4076</text>
  <text x="10" y="20" class="lbl">header: row count, u16</text>
  <text x="580" y="20" class="lbl">unused</text>
  <text x="10" y="135" class="lbl">ROWS_PER_PAGE = (4096 - 2) / 291 = 14</text>
  <text x="10" y="155" class="lbl">slot_offset(s) = 2 + s x 291</text>
  <text x="10" y="175" class="lbl">location(n) = (n / 14, n % 14): row 100 is page 7, slot 2</text>
  <text x="10" y="205" class="lbl">a new page is all zeros, so its header already says 0 rows</text>
</svg>`, caption: 'A page that holds 2 rows. The header says how many slots are in use.' },
        { table: { head: ['Row number', 'Page', 'Slot', 'Byte in the file'], rows: [
          ['0', '0', '0', '2'],
          ['13', '0', '13', '3785'],
          ['14', '1', '0', '4096 + 2 = 4098'],
          ['100', '7', '2', '7 x 4096 + 2 + 2 x 291 = 29256'],
        ] } },
        'A (page, slot) pair is the address of a row. Postgres calls it a **TID** or **ctid**, and you met it in part 2 as `(0,1)`.',
        { pg: 'A Postgres heap page is a **slotted page**. A 24-byte header comes first, then an array of 4-byte line pointers growing forward, and tuples growing backward from the end. Each line pointer gives its tuple\'s offset and length, so tuples can have any size and can move inside the page while their ctid stays the same. minipg\'s rows are all 291 bytes, so slot s is always at the same offset and it needs no line pointers. Postgres numbers line pointers from 1; minipg numbers slots from 0.' },
        { mem: '20 bytes of every page stay unused, because a 15th row would need 291. That is 0.5% of the file. The zero padding inside each row costs far more.', title: 'Leftover space' },
      ],
    },
    {
      type: 'task', id: 't-page', kind: 'build', title: 'Find a row by page and slot',
      focus: 'src/page.rs',
      blocks: [
        'Create `src/page.rs` for the layout inside a page. It works on a `Page` in memory and never touches the file.',
        { table: { head: ['Item', 'Does'], rows: [
          ['`HEADER_SIZE` (2), `ROWS_PER_PAGE` (14)', 'the layout, as constants computed from `PAGE_SIZE` and `ROW_SIZE`'],
          ['`location(row_number) -> (usize, usize)`', 'the page and slot of the n-th row'],
          ['`slot_offset(slot) -> usize`', 'where a slot starts inside the page'],
          ['`row_count(&Page) -> usize`', 'the u16 in bytes 0 and 1'],
          ['`read_row(&Page, slot) -> Result<Row, DbError>`', 'deserializes one slot. A slot that runs past byte 4096 is `Corrupt`.'],
          ['`rows(&Page) -> Result<Vec<Row>, DbError>`', 'every row in the page, slot 0 first'],
          ['`push_row(&mut Page, &[u8; ROW_SIZE]) -> bool`', 'copies the row into the next free slot and adds 1 to the count. A full page returns `false` and stays unchanged.'],
        ] } },
        'Read `tests/page.rs`. The tests build pages in memory and check single bytes in them.',
      ],
      newHere: [
        { name: '`(usize, usize)` and `(0, 0)`', what: 'A tuple groups two values into one, as in lesson 1.10. `location` returns the page and the slot together, and the tests compare the pair with `assert_eq!`.' },
        { name: '`pub const ROWS_PER_PAGE: usize = (PAGE_SIZE - HEADER_SIZE) / ROW_SIZE;`', what: 'The compiler works out this constant from the others when it builds the program, and gets 14. Division between integers drops the remainder.' },
        { name: '`u16::from_le_bytes([page[0], page[1]])`', what: '`from_le_bytes` builds a `u16` from two bytes, low byte first (lesson 1.16). `.to_le_bytes()` goes the other way.' },
        { name: '`page.get(start..start + ROW_SIZE)`', what: '`get` asks for a range of the array and returns an `Option`. It is `Some(slice)` if the whole range is inside, `None` if it runs past the end. `page[range]` would panic instead.' },
        { name: '`dst.copy_from_slice(src)`', what: '`copy_from_slice` copies the bytes of `src` into `dst` (lesson 6.1). Both must have the same length, or it panics.' },
        { name: '`let before = page;`', what: 'This line copies the whole array. Arrays of bytes are `Copy`, so `page` stays usable and `before` is a separate snapshot.' },
        { name: '`assert!(!page::push_row(...))`', what: '`!` turns `true` into `false` and back. The test asserts that the push returned `false`.' },
      ],
      tests: { 'tests/page.rs': PAGE_TESTS },
      solution: { 'src/lib.rs': LIB_3, 'src/page.rs': PAGE_3 },
      why: [
        { name: 'A separate `page.rs` module',
          what: 'The pager moves pages, and `page.rs` knows what is inside one. Neither touches the other\'s job.',
          why: 'Each can be tested alone: `tests/page.rs` builds pages in memory without any file. Part 10 adds a second page layout for the B-tree, and it will sit beside this one.' },
        { name: '`page.rs` uses free functions',
          what: '`page::row_count(&page)` is a plain function that takes the page.',
          why: '`Page` is an alias for an array, and Rust does not let you add methods to a type from another crate. A wrapper struct would allow methods, at the cost of `.0` everywhere. Functions in a module keep the plain array.' },
        { name: 'A 2-byte header holding a `u16` count',
          what: 'Bytes 0 and 1 say how many slots are in use.',
          why: 'One byte would hold 14, and a `u16` holds up to 65535. The header then does not depend on today\'s row size, and the B-tree pages in part 10 use the same count. Both bytes come from space a 15th row could not use anyway.' },
        { name: '`location` uses `/` and `%`',
          what: '`row_number / 14` is the page, and the remainder is the slot.',
          why: 'Every page holds exactly 14 rows until the last one. Division then finds any row with no search.' },
        { name: '`read_row` uses `page.get(...)`',
          what: '`get` returns `None` for a range past byte 4096.',
          why: 'A bad slot number would make `page[...]` panic and crash minipg. `get` turns it into a `Corrupt` error the REPL can print.' },
        { name: '`rows` loops over `0..row_count(page)`',
          what: 'It reads only the slots the header counts.',
          why: 'Slots after the count hold zeros or old bytes. Decoding them would invent rows.' },
        { name: '`push_row` returns `bool`',
          what: '`false` means the page is full.',
          why: 'A full page is a normal event, and the table then starts a new page. A `Result` would suggest something went wrong. Every caller would have to match an error that is not one.' },
        { name: '`bytes: &[u8; ROW_SIZE]`',
          what: 'The row arrives as exactly 291 serialized bytes.',
          why: 'The type proves the length, so the `copy_from_slice` into a 291-byte slot cannot panic. A `&[u8]` would accept any length.' },
        { name: 'The test `a_full_page_refuses_another_row`',
          what: 'It saves a copy of the full page and compares after the failed push.',
          why: 'It proves a refused push changes nothing. A bug that wrote the row before checking the count would fail it.' },
      ],
      hints: [
        'Add `pub mod page;` to `lib.rs`. `page.rs` uses `crate::pager::{PAGE_SIZE, Page}`, `crate::row::{self, ROW_SIZE}`, `crate::table::Row` and `crate::error::DbError`.',
        'Constants can be computed from other constants: `pub const ROWS_PER_PAGE: usize = (PAGE_SIZE - HEADER_SIZE) / ROW_SIZE;`. Integer division drops the remainder, which gives 14.',
        'The count is a little-endian u16: `u16::from_le_bytes([page[0], page[1]]) as usize`. Writing it back is `page[0..HEADER_SIZE].copy_from_slice(&(count as u16).to_le_bytes())`.',
        { code: rs`
pub fn read_row(page: &Page, slot: usize) -> Result<Row, DbError> {
    let start = slot_offset(slot);
    match page.get(start..start + ROW_SIZE) {
        Some(bytes) => row::deserialize(bytes),
        None => Err(DbError::Corrupt(format!("slot {slot} is outside the page"))),
    }
}` },
        { code: rs`
pub fn push_row(page: &mut Page, bytes: &[u8; ROW_SIZE]) -> bool {
    let count = row_count(page);
    if count >= ROWS_PER_PAGE {
        return false;
    }
    // copy bytes into slot number count, then store count + 1 in the header
    true
}` },
      ],
    },
    {
      type: 'task', id: 't-memory', kind: 'build', title: 'Keep pages in memory too',
      focus: 'src/pager.rs',
      blocks: [
        'Started without a file, minipg still needs somewhere to put its pages. Give the pager a second kind of "disk", a `Vec<u8>` laid out exactly like the file, so page n is `bytes[n * 4096..(n + 1) * 4096]`:',
        { code: rs`
enum Disk {
    Memory(Vec<u8>),
    File(File),
}

pub struct Pager {
    disk: Disk,
    page_count: usize,
}`, file: 'src/pager.rs' },
        'Add `Pager::memory()`, and make `read_page`, `write_page` and `sync` `match` on the disk. `sync` has nothing to do for memory. The rest of minipg will not know which kind of disk it has. Read `tests/pager_memory.rs`.',
        { philosophy: 'The memory disk uses the same offsets as the file, so one set of rules covers both. Tests that run minipg in memory still check the page arithmetic.', title: 'One layout for both' },
      ],
      newHere: [
        { name: '`enum Disk { Memory(Vec<u8>), File(File) }`', what: '`Disk` is an enum whose variants carry data (lesson 1.10). A `Disk` is either a `Vec<u8>` of bytes or an open `File`, never both.' },
        { name: 'An enum without `pub`', what: 'Items are private to their module unless marked `pub`. Code outside `pager.rs` cannot name `Disk` at all.' },
        { name: '`match &mut self.disk { Disk::Memory(bytes) => ..., Disk::File(file) => ... }`', what: 'Matching on a `&mut` reference borrows the data inside each variant. `bytes` becomes a `&mut Vec<u8>` and `file` a `&mut File`, and both stay in the pager.' },
        { name: 'A match guard: `Disk::Memory(bytes) if page_no == self.page_count => ...`', what: 'An `if` after a pattern adds a condition, as in lesson 4.1. The arm runs only when the pattern matches and the condition is true. Otherwise Rust tries the next arm.' },
        { name: '`bytes.extend_from_slice(page)`', what: '`extend_from_slice` appends a copy of the 4096 bytes to the end of the `Vec`, which grows to make room.' },
        { name: '`if let Disk::File(file) = &mut self.disk { ... }`', what: 'The block runs only for the `File` variant. For `Memory` nothing happens.' },
      ],
      tests: { 'tests/pager_memory.rs': PAGER_MEMORY_TESTS },
      solution: { 'src/pager.rs': PAGER_4 },
      why: [
        { name: 'The pager holds a `Disk` enum',
          what: 'One `Pager` holds a `Disk`, and only three methods `match` on it.',
          why: 'The table and every caller use one type and never ask which disk it is. A trait with two implementations would also work, but it needs generics or `Box<dyn ...>` in every type that holds a pager. The enum is less code for two cases.' },
        { name: '`Disk` stays private',
          what: 'Only `Pager::memory()` and `Pager::open()` create a `Disk`.',
          why: 'Callers cannot build a pager in a half-valid state, such as a `Memory` disk with the wrong `page_count`. The pager can also change how it stores pages without touching other modules.' },
        { name: 'The memory disk uses the file\'s layout',
          what: 'Page n is `bytes[n * 4096..(n + 1) * 4096]`, the same offset as in the file.',
          why: 'One set of rules covers both disks. In-memory tests still exercise the offset arithmetic, so a bug there shows up without a file.' },
        { name: 'The memory disk is a `Vec<u8>`',
          what: 'The memory disk is one flat buffer of bytes.',
          why: 'A `Vec<Page>` would be simpler to index. A flat buffer matches the file byte for byte, which is the point of this step. Either would pass the tests.' },
        { name: '`let offset = page_no * PAGE_SIZE;` computed once',
          what: 'Both arms of the `match` use the same offset.',
          why: 'It is written once, and the two disks cannot drift apart.' },
        { name: 'Two `Disk::Memory` arms in `write_page`',
          what: 'The guarded arm handles a new page with `extend_from_slice`. The next arm overwrites an existing page with `copy_from_slice`.',
          why: 'A `Vec` must grow before you can index its end, while a file grows by itself when you write past its end. Rust tries arms from top to bottom, so the guarded arm must come first.' },
        { name: '`sync` uses `if let`',
          what: 'Only a file needs an fsync.',
          why: 'The memory disk has no lower layer to wait for. `if let` handles the one interesting case without an empty `Disk::Memory(_) => {}` arm.' },
        { name: 'The bounds checks stay above the `match`',
          what: '`read_page` and `write_page` check `page_no` before they look at the disk.',
          why: 'Both disks then refuse the same page numbers with the same error. `tests/pager_memory.rs` checks that.' },
      ],
      hints: [
        'The enum stays private (no `pub`): nothing outside the pager needs to know about it. `Pager::open` now builds `Pager { disk: Disk::File(file), page_count: size / PAGE_SIZE }`.',
        'Match on `&mut self.disk` so you can use the Vec or the File inside without moving it out of the pager.',
        { code: rs`
match &mut self.disk {
    Disk::Memory(bytes) => page.copy_from_slice(&bytes[offset..offset + PAGE_SIZE]),
    Disk::File(file) => {
        file.seek(SeekFrom::Start(offset as u64))?;
        file.read_exact(&mut page)?;
    }
}` },
        'In `write_page`, a new page in memory is `bytes.extend_from_slice(page)` and an existing one is `bytes[offset..offset + PAGE_SIZE].copy_from_slice(page)`. A **match guard** picks between them: `Disk::Memory(bytes) if page_no == self.page_count => ...`.',
        '`sync`: `if let Disk::File(file) = &mut self.disk { file.sync_all()?; }` then `Ok(())`.',
      ],
    },
    {
      type: 'read', id: 'heap', title: 'A table made of pages',
      blocks: [
        'Now the table can drop its byte buffer and keep everything in the pager. An insert goes into the last page if it has room, and into a new page if it does not:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Insert: read the last page. If push_row succeeds, write that page back and sync. If the page is full, make a new zeroed page, push the row into it, and write it as page page_count. Select reads every page in order and collects its rows">
  <rect x="10" y="20" width="130" height="44" rx="3" class="box"/><text x="75" y="47" text-anchor="middle" class="mono">insert(row)</text>
  <path class="arrow" d="M140 42 H178"/>
  <rect x="180" y="20" width="160" height="44" rx="3" class="box"/><text x="260" y="40" text-anchor="middle" class="mono">read last page</text><text x="260" y="56" text-anchor="middle" class="lbl">page_count - 1</text>
  <path class="arrow" d="M340 42 H378"/>
  <rect x="380" y="20" width="110" height="44" rx="3" class="hot"/><text x="435" y="47" text-anchor="middle" class="mono">push_row</text>
  <path class="arrow" d="M490 42 H518"/><text x="494" y="34" class="lbl">true</text>
  <rect x="520" y="20" width="110" height="44" rx="3" class="ok"/><text x="575" y="40" text-anchor="middle" class="mono">write page</text><text x="575" y="56" text-anchor="middle" class="lbl">+ sync</text>
  <path class="arrow" d="M435 64 V100"/><text x="445" y="86" class="lbl">false: full</text>
  <rect x="380" y="102" width="110" height="44" rx="3" class="box"/><text x="435" y="122" text-anchor="middle" class="mono">new page</text><text x="435" y="138" text-anchor="middle" class="lbl">zeros</text>
  <path class="arrow" d="M490 124 H575 V66"/>
  <text x="10" y="190" class="lbl">select: for page 0 .. page_count, read the page, collect page::rows</text>
  <text x="10" y="210" class="lbl">no file loaded at start: the pager reads a page only when the table asks for it</text>
</svg>`, caption: 'This is a heap: rows go wherever there is room, which here is always the end.' },
        'Each insert still syncs before it returns, so `INSERT 0 1` keeps its promise from the last lesson. It now writes a whole 4096-byte page to save one 291-byte row. That extra writing is called **write amplification**, and the buffer pool in part 9 deals with it.',
        { mem: 'minipg no longer reads the whole file at start. `Pager::open` only checks the size. A select reads every page, one at a time, into a 4 KiB array on the stack, decodes the rows, and drops the array. Memory use no longer grows with the table, apart from the rows a select returns.', title: 'Only the pages you touch' },
        'The file format changes in this step. A file written by the last lesson is a list of rows without page headers. minipg now expects whole 4096-byte pages and will refuse it. Delete old `.db` files you made by hand.',
        { pg: 'Postgres does the same "last page with room" search, with a helper. Its **free space map** (the `_fsm` file next to each table) records roughly how much room every page has, so an insert can also fill gaps that deletes left in older pages. minipg has no deletes yet, so the last page is the only one with room.' },
      ],
    },
    {
      type: 'task', id: 't-table-pages', kind: 'build', title: 'Keep the table in pages',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect\n\\q\n',
      blocks: [
        'Replace the table\'s fields with one, `pager: Pager`. `Table::new()` uses `Pager::memory()` and `Table::open(path)` uses `Pager::open(path)`.',
        { table: { head: ['Method', 'Now'], rows: [
          ['`insert`', 'serialize, check for a duplicate, then push the row into the last page or a new one. Write that page and sync.'],
          ['`rows(&mut self)`', 'read every page and collect its rows. It takes `&mut self` now, because reading a page moves the file position.'],
          ['`as_bytes`', 'removed: the table has no single buffer any more'],
        ] } },
        { note: 'The file format changed, so three test files change. `tests/persist_load.rs` now builds a page by hand. `tests/persist_format.rs` now checks the page layout in the file. `tests/table_storage.rs` checked `as_bytes` and is removed. The behaviour tests from earlier lessons still pass unchanged.', title: 'Old tests, updated' },
      ],
      tests: { 'tests/persist_load.rs': PERSIST_LOAD_TESTS_8, 'tests/persist_format.rs': PERSIST_FORMAT_TESTS_8, 'tests/table_pages.rs': TABLE_PAGES_TESTS },
      removeTests: ['tests/table_storage.rs'],
      newHere: [
        { name: '`for id in 1..=n`', what: '`1..=3` counts 1, 2, 3, and `1..3` stops at 2. `..=` makes a range include its end.' },
        { name: '`input.push_str(&format!(...))`', what: '`push_str` appends text to the end of a `String`. The test builds many `insert` lines into one input this way.' },
        { name: '`for (slot, r) in rows.iter().enumerate()`', what: '`enumerate` pairs each item with its position, counting from 0. The loop takes the pair apart into `slot` and `r`.' },
        { name: '`15i32.to_le_bytes()`', what: 'This turns the `i32` 15 into its 4 little-endian bytes. The test compares them with the id at the start of a slot.' },
        { name: '`rows.extend(...)`', what: '`extend` appends every item of another collection to a `Vec`. `push` adds one item, `extend` adds many.' },
        { name: 'A private method: `fn save(&mut self, ...)` with no `pub`', what: 'Only code inside `table.rs` can call this method. It is a helper for `insert`.' },
      ],
      solution: { 'src/table.rs': TABLE_5 },
      why: [
        { name: '`Table { pager: Pager }`',
          what: 'The byte buffer and the `BufWriter` are gone. The table keeps one pager and asks it for pages.',
          why: 'The table no longer holds its rows in memory, so it can grow past RAM. Memory and file tables differ only inside the pager, so `Table` has no `Option` any more.' },
        { name: '`Table::open` is one line',
          what: '`open` now returns `Ok(Table { pager: Pager::open(path)? })`.',
          why: 'Opening, creating and checking the size are the pager\'s job now. Nothing is read at start.' },
        { name: 'Insert tries the last page, then a new one',
          what: 'It reads the last page and calls `push_row`. If that returns `false`, it builds a zeroed page and pushes into it.',
          why: 'minipg has no deletes, so only the last page can have room. A new page always has room, so the second `push_row` cannot fail and its `bool` is ignored.' },
        { name: '`return self.save(...)` inside the `if`',
          what: 'The early return ends `insert` with the result of saving.',
          why: 'The function has two endings, "fits in the last page" and "needs a new page". The early return keeps the second one unindented.' },
        { name: 'A private `save` helper',
          what: '`save` writes one page and then syncs.',
          why: 'Both endings of `insert` need the same two calls. A helper keeps them together, so neither path can forget the sync. It stays private because only `insert` needs it.' },
        { name: 'Write, then sync, on every insert',
          what: 'Each insert writes a whole 4096-byte page and waits for the disk.',
          why: 'It keeps the promise from part 7: `INSERT 0 1` means the row is on disk. The cost is write amplification, 4096 bytes written for 291. Part 9 changes this.' },
        { name: '`rows` takes `&mut self`',
          what: 'Listing rows now needs a mutable table.',
          why: '`read_page` moves the file position, so it needs `&mut` on the pager, and so on the table. Callers already held `&mut Table`, so nothing else changed.' },
        { name: 'The duplicate check still scans every row',
          what: '`self.rows()?.iter().any(...)` reads every page on each insert.',
          why: 'It is slow, and it is correct. The B-tree index in part 10 replaces this scan with a lookup.' },
        { name: 'Three test files change, and the behaviour tests do not',
          what: '`persist_load.rs` builds a page by hand, `persist_format.rs` checks the page layout, and `table_storage.rs` is removed with `as_bytes`.',
          why: 'Those three describe the file format, which changed. The tests from parts 3 to 7 describe what minipg does, and still pass. That shows the change kept the behaviour.' },
      ],
      hints: [
        '`table.rs` no longer needs `std::fs` or `std::io`. It uses `crate::page`, `crate::pager::{PAGE_SIZE, Page, Pager}` and `crate::row`.',
        '`rows` is a loop over page numbers: `for page_no in 0..self.pager.page_count()`, then `let page = self.pager.read_page(page_no)?;` and `rows.extend(page::rows(&page)?);`.',
        { code: rs`
let page_count = self.pager.page_count();
if page_count > 0 {
    let mut last = self.pager.read_page(page_count - 1)?;
    if page::push_row(&mut last, &bytes) {
        return self.save(page_count - 1, &last);
    }
}
let mut page = [0u8; PAGE_SIZE];
page::push_row(&mut page, &bytes); // a new page always has room
self.save(page_count, &page)` },
        'Write a small private helper, `fn save(&mut self, page_no: usize, page: &Page) -> Result<(), DbError>`, that calls `write_page` and then `sync`.',
      ],
      after: [
        'Insert 15 rows in the Run tab and look at the file size: 8192 bytes, two pages. The 15th row went into page 1, slot 0.',
      ],
    },
    {
      type: 'task', id: 't-storage', kind: 'refactor', title: 'Refactor: a storage module',
      focus: 'src/storage/mod.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        '`lib.rs` now lists `page` and `pager` next to `parser` and `repl`, though they belong to a different layer. Move them into a folder module, `storage`, where the buffer pool will also go:',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="File tree after the refactor: src contains main.rs, lib.rs, repl.rs, meta.rs, parser.rs, error.rs, executor.rs, format.rs, row.rs, table.rs, and a storage folder with mod.rs, page.rs and pager.rs">
  <rect x="10" y="10" width="620" height="180" rx="3" class="box"/>
  <text x="24" y="34" class="mono">src/</text>
  <text x="44" y="58" class="mono">main.rs, lib.rs, repl.rs, meta.rs</text>
  <text x="44" y="80" class="mono">parser.rs, executor.rs, format.rs</text>
  <text x="44" y="102" class="mono">error.rs, row.rs, table.rs</text>
  <rect x="330" y="40" width="290" height="110" rx="3" class="hot"/>
  <text x="344" y="62" class="mono">storage/</text>
  <text x="364" y="86" class="mono">mod.rs</text><text x="450" y="86" class="lbl">pub mod page; pub mod pager;</text>
  <text x="364" y="108" class="mono">page.rs</text><text x="450" y="108" class="lbl">rows inside a page</text>
  <text x="364" y="130" class="mono">pager.rs</text><text x="450" y="130" class="lbl">pages to and from disk</text>
  <text x="24" y="176" class="lbl">part 9 adds storage/buffer_pool.rs</text>
</svg>`, caption: 'Everything that knows about pages lives under storage/.' },
        { steps: [
          'Create `src/storage/mod.rs` with `pub mod page;` and `pub mod pager;`.',
          'Move `src/page.rs` and `src/pager.rs` into `src/storage/`.',
          'In `lib.rs`, replace the two lines with `pub mod storage;`.',
          'Fix the `use` paths: `crate::pager` becomes `crate::storage::pager`, and `crate::page` becomes `crate::storage::page`.',
        ] },
        { note: 'The four pager and page test files are replaced with copies that import from `minipg::storage`. Their tests are the same, so they prove that nothing changed except the paths.', title: 'Old tests, new paths' },
      ],
      tests: { 'tests/pager_read.rs': PAGER_READ_TESTS_6, 'tests/pager_write.rs': PAGER_WRITE_TESTS_6, 'tests/page.rs': PAGE_TESTS_6, 'tests/pager_memory.rs': PAGER_MEMORY_TESTS_6 },
      solution: { 'src/lib.rs': LIB_6, 'src/storage/mod.rs': STORAGE_MOD_6, 'src/storage/page.rs': PAGE_6, 'src/storage/pager.rs': PAGER_6, 'src/table.rs': TABLE_6 },
      remove: ['src/page.rs', 'src/pager.rs'],
      newHere: [
        { name: 'A folder module: `src/storage/mod.rs`', what: 'A module can be a folder, as in lesson 1.13. `pub mod storage;` in `lib.rs` loads `src/storage/mod.rs`, and the `pub mod` lines in that file load the other files in the folder.' },
        { name: '`crate::storage::pager`', what: 'This path starts at the crate root and names the `pager` module inside `storage`. Outside the crate, tests write it as `minipg::storage::pager`.' },
      ],
      why: [
        { name: 'A `storage` folder for page code',
          what: '`page.rs` and `pager.rs` move under `src/storage/`.',
          why: 'They form the lowest layer of minipg, the one that knows about bytes on disk. The buffer pool in part 9 joins them. Grouping them shows the layers in the file tree.' },
        { name: 'The folder module uses `storage/mod.rs`',
          what: 'Rust accepts either `storage/mod.rs` or `src/storage.rs` for a folder module.',
          why: 'This is a course convention. With `mod.rs`, everything about storage sits inside one folder.' },
        { name: 'Full paths in `use` lines',
          what: '`use crate::storage::pager::{PAGE_SIZE, Page, Pager};` names each item from the crate root.',
          why: 'A full path reads the same in every file. Inside `storage/page.rs`, `super::pager` would also work. `super` means the parent module, here `storage`, so the path breaks if the file moves to another folder.' },
        { name: 'The tests are copied with new paths',
          what: 'The four test files keep every test and change only their `use` lines.',
          why: 'In a refactor the behaviour must stay the same. Unchanged tests that still pass are the proof.' },
      ],
      hints: [
        'Part 1 showed both ways to write a folder module. This course uses `storage/mod.rs`.',
        'Two files have `use` lines to fix: `storage/page.rs` (it uses the pager) and `table.rs` (it uses both).',
        { code: rs`
// src/table.rs
use crate::storage::page;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};` },
        'If the compiler says it cannot find `pager` in the crate root, a `use crate::pager` line is still left somewhere.',
      ],
      after: [
        'Trace a select now. The executor asks the table for rows. The table asks the pager for each page, and `page::rows` decodes each one. Every page read goes to the OS, even for a page read a moment ago. Part 9 puts a cache in front of the pager.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-why', q: 'Why do databases read and write whole fixed-size pages?', a: 'The disk and the OS move data in blocks of 4 KiB or more anyway, so a page read costs about the same as reading one row. Fixed size makes page n a multiplication (n x PAGE_SIZE), and a database can read only the pages it needs, so tables can be bigger than RAM.' },
        { id: 'r-layout', q: 'Draw a minipg heap page with its header, slots and offsets.', draw: true,
          a: 'Bytes 0 to 2: the row count, a little-endian u16. Then 14 slots of 291 bytes: slot s starts at 2 + s x 291 (slot 0 at 2, slot 1 at 293, slot 13 at 3785). Bytes 4076 to 4096 are unused.' },
        { id: 'r-location', q: 'Where is row number 30 of the table: which page, which slot, which byte of the file?', a: 'Page 30 / 14 = 2, slot 30 % 14 = 2. Byte 2 x 4096 + 2 + 2 x 291 = 8776.' },
        { id: 'r-pg-page', q: 'How does a Postgres heap page differ from minipg\'s?', a: 'Postgres pages are 8192 bytes (BLCKSZ) and slotted. A 24-byte header comes first, then 4-byte line pointers that give each tuple\'s offset and length, with tuples stored from the end of the page backward. Tuples can vary in size and move within the page while their ctid stays the same. minipg\'s rows are fixed-size, so slot s has a fixed offset.' },
        { id: 'r-amplification', q: 'What is write amplification, and where does minipg have it?', a: 'Writing more bytes to disk than the change needs. Each minipg insert writes and syncs a whole 4096-byte page to save one 291-byte row.' },
      ],
    },
  ],
};
