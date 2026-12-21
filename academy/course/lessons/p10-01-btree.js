const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// t-cursor
const CURSOR = {
  'src/storage/page.rs': rs`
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

/// Where one row lives in the table: its page and its slot in that page.
/// Postgres calls this a tuple id (TID) and shows it as the ctid column.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RowId {
    pub page: usize,
    pub slot: usize,
}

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
`,
  'src/table.rs': rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.

use crate::error::DbError;
use crate::row;
use crate::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES, Stats};
use crate::storage::page::{self, ROWS_PER_PAGE, RowId};
use crate::storage::pager::Pager;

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
    pool: BufferPool,
}

impl Table {
    /// An empty table in memory.
    pub fn new() -> Table {
        Table::from_pager(Pager::memory(), DEFAULT_FRAMES)
    }

    /// The table stored in the file at path. The file is created if it does not exist.
    pub fn open(path: &str) -> Result<Table, DbError> {
        Ok(Table::from_pager(Pager::open(path)?, DEFAULT_FRAMES))
    }

    /// The table on this pager, with a buffer pool of frames frames.
    pub fn from_pager(pager: Pager, frames: usize) -> Table {
        Table { pool: BufferPool::new(pager, frames) }
    }

    /// Adds a row, if it obeys the table's rules: strings fit their columns,
    /// and no other row has the same id. The change is in the buffer pool;
    /// it reaches the disk when the page is flushed.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
            return Err(DbError::DuplicateKey(row.id));
        }

        // The last page, if there is one and it has room.
        let page_count = self.pool.page_count();
        if page_count > 0 {
            let frame = self.pool.fetch_page(page_count - 1)?;
            if page::row_count(self.pool.page(frame)) < ROWS_PER_PAGE {
                page::push_row(self.pool.page_mut(frame), &bytes);
                self.pool.unpin(frame);
                return Ok(());
            }
            self.pool.unpin(frame);
        }
        // Otherwise a new page at the end.
        let frame = self.pool.new_page()?;
        page::push_row(self.pool.page_mut(frame), &bytes);
        self.pool.unpin(frame);
        Ok(())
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
        let rows = page::rows(self.pool.page(frame));
        self.pool.unpin(frame); // unpin before ? can return early
        rows
    }

    /// What the buffer pool has done so far.
    pub fn stats(&self) -> Stats {
        self.pool.stats()
    }

    /// Writes every changed page to disk and waits until it is there.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.pool.flush_all()
    }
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
const CURSOR_TESTS = {
  'tests/cursor.rs': rs`
// p10 step 1: a cursor walks the table one row at a time, and says where each row lives.
use minipg::storage::page::RowId;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") }
}

#[test]
fn a_cursor_on_an_empty_table_ends_at_once() {
    let mut table = Table::new();
    let mut cursor = table.scan();
    assert!(cursor.next_row(&mut table).expect("the scan should work").is_none(), "an empty table has no rows to hand out");
}

#[test]
fn a_cursor_hands_out_every_row_with_its_place() {
    let mut table = Table::new();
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
    let mut table = Table::new();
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
};

// t-leaf
const LEAF = {
  'src/access/mod.rs': rs`
//! Access methods: the structures that find rows. For now, the B-tree index.

pub mod node;
`,
  'src/access/node.rs': rs`
//! A B-tree node: how keys sit inside one page of the index.
//!
//!   byte 0         node type: 1 = leaf
//!   bytes 1..3     key count, u16 little-endian
//!   bytes 3..13    cell 0
//!   bytes 13..23   cell 1
//!   ...            409 cells in all, then 3 unused bytes
//!
//! A cell is 10 bytes: the key (i32), then where its row lives in the heap:
//! the page (u32) and the slot (u16), all little-endian.

use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The type byte of a leaf node.
pub const LEAF: u8 = 1;
/// The node header: the type byte and the key count.
pub const HEADER_SIZE: usize = 3;
/// One cell: key (4 bytes), heap page (4 bytes), heap slot (2 bytes).
pub const CELL_SIZE: usize = 10;
/// How many cells fit in one page.
pub const MAX_KEYS: usize = (PAGE_SIZE - HEADER_SIZE) / CELL_SIZE;

/// Turns the page into an empty leaf.
pub fn init_leaf(page: &mut Page) {
    page.fill(0);
    page[0] = LEAF;
}

/// How many keys the node holds, read from its header.
pub fn key_count(page: &Page) -> usize {
    u16::from_le_bytes([page[1], page[2]]) as usize
}

/// Writes the key count into the header.
pub fn set_key_count(page: &mut Page, count: usize) {
    page[1..3].copy_from_slice(&(count as u16).to_le_bytes());
}

/// Where cell i starts inside the page.
pub fn cell_offset(i: usize) -> usize {
    HEADER_SIZE + i * CELL_SIZE
}

/// Writes cell i: a key and the place of its row.
pub fn set_cell(page: &mut Page, i: usize, key: i32, row: RowId) {
    let start = cell_offset(i);
    page[start..start + 4].copy_from_slice(&key.to_le_bytes());
    page[start + 4..start + 8].copy_from_slice(&(row.page as u32).to_le_bytes());
    page[start + 8..start + 10].copy_from_slice(&(row.slot as u16).to_le_bytes());
}

/// The key in cell i.
pub fn key(page: &Page, i: usize) -> i32 {
    let start = cell_offset(i);
    i32::from_le_bytes([page[start], page[start + 1], page[start + 2], page[start + 3]])
}

/// The place of the row in cell i.
pub fn value(page: &Page, i: usize) -> RowId {
    let start = cell_offset(i) + 4;
    let heap_page = u32::from_le_bytes([page[start], page[start + 1], page[start + 2], page[start + 3]]);
    let slot = u16::from_le_bytes([page[start + 4], page[start + 5]]);
    RowId { page: heap_page as usize, slot: slot as usize }
}
`,
  'src/lib.rs': rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod access;
pub mod error;
pub mod executor;
pub mod format;
pub mod meta;
pub mod parser;
pub mod repl;
pub mod row;
pub mod storage;
pub mod table;
`,
};
const LEAF_TESTS = {
  'tests/btree_leaf.rs': rs`
// p10 step 2: a leaf node of the B-tree, laid out in one page.
use minipg::access::node::{self, CELL_SIZE, HEADER_SIZE, LEAF, MAX_KEYS};
use minipg::storage::page::RowId;
use minipg::storage::pager::PAGE_SIZE;

#[test]
fn the_layout_sizes() {
    assert_eq!(LEAF, 1, "the type byte of a leaf is 1");
    assert_eq!(HEADER_SIZE, 3, "the header is a type byte and a u16 key count");
    assert_eq!(CELL_SIZE, 10, "a cell is a 4-byte key, a 4-byte heap page and a 2-byte slot");
    assert_eq!(MAX_KEYS, 409, "(4096 - 3) / 10 = 409 cells fit in a page");
}

#[test]
fn a_new_leaf_has_type_1_and_no_keys() {
    let mut page = [0xAAu8; PAGE_SIZE]; // old bytes that must go
    node::init_leaf(&mut page);
    assert_eq!(page[0], 1, "byte 0 is the type: 1 for a leaf");
    assert_eq!(node::key_count(&page), 0, "a new leaf holds no keys");
    assert!(page[1..].iter().all(|&b| b == 0), "everything after the type byte is zero");
}

#[test]
fn the_key_count_is_a_u16_at_byte_1() {
    let mut page = [0u8; PAGE_SIZE];
    node::set_key_count(&mut page, 300);
    assert_eq!(page[1..3], [44, 1], "300 = 1 * 256 + 44, little-endian: bytes 44, 1");
    assert_eq!(node::key_count(&page), 300, "key_count reads it back");
}

#[test]
fn cell_i_starts_at_3_plus_10_times_i() {
    assert_eq!(node::cell_offset(0), 3, "cell 0 starts right after the header");
    assert_eq!(node::cell_offset(1), 13, "cell 1 starts 10 bytes later");
    assert_eq!(node::cell_offset(408), 4083, "the last cell, 408, ends at byte 4093");
}

#[test]
fn a_cell_holds_the_key_page_and_slot_little_endian() {
    let mut page = [0u8; PAGE_SIZE];
    node::init_leaf(&mut page);
    node::set_cell(&mut page, 1, 300, RowId { page: 2, slot: 5 });
    assert_eq!(page[13..17], 300i32.to_le_bytes(), "bytes 13..17: the key");
    assert_eq!(page[17..21], 2u32.to_le_bytes(), "bytes 17..21: the heap page, as a u32");
    assert_eq!(page[21..23], 5u16.to_le_bytes(), "bytes 21..23: the heap slot, as a u16");
    assert_eq!(node::key(&page, 1), 300, "key reads the key back");
    assert_eq!(node::value(&page, 1), RowId { page: 2, slot: 5 }, "value reads the row's place back");
}

#[test]
fn negative_keys_survive() {
    let mut page = [0u8; PAGE_SIZE];
    node::set_cell(&mut page, 0, -7, RowId { page: 0, slot: 0 });
    assert_eq!(node::key(&page, 0), -7, "keys are i32, so -7 must come back as -7");
}
`,
};

// t-insert
const INSERT = {
  'src/access/btree.rs': rs`
//! The B-tree index: keys in sorted order, each with the place of its row in the heap.
//! For now the tree is a single leaf, the root, in page 0.

use crate::access::node;
use crate::error::DbError;
use crate::storage::buffer_pool::BufferPool;
use crate::storage::page::RowId;
use crate::storage::pager::Page;

/// The root node always lives in page 0.
pub const ROOT: usize = 0;

/// A B-tree over its own pages. An empty tree has no pages at all.
pub struct BTree {
    pool: BufferPool,
}

impl BTree {
    /// The tree stored in this pool's pages.
    pub fn new(pool: BufferPool) -> BTree {
        BTree { pool }
    }

    /// Adds a key and the place of its row. A key that is already there is refused.
    pub fn insert(&mut self, key: i32, row: RowId) -> Result<(), DbError> {
        if self.pool.page_count() == 0 {
            let frame = self.pool.new_page()?;
            node::init_leaf(self.pool.page_mut(frame));
            self.pool.unpin(frame);
        }
        let mut page = self.read(ROOT)?;
        let count = node::key_count(&page);
        // The first key that is not smaller than the new one: the new key goes there.
        let i = (0..count).find(|&i| node::key(&page, i) >= key).unwrap_or(count);
        if i < count && node::key(&page, i) == key {
            return Err(DbError::DuplicateKey(key));
        }
        if !node::insert_cell(&mut page, i, key, row) {
            return Err(DbError::Corrupt("index page is full".to_string()));
        }
        self.write(ROOT, &page)
    }

    /// Every key in the tree, in order.
    pub fn keys(&mut self) -> Result<Vec<i32>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(Vec::new());
        }
        Ok(node::keys(&self.read(ROOT)?))
    }

    /// A copy of a page: fetch it, copy its bytes, unpin it.
    fn read(&mut self, page_no: usize) -> Result<Page, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let page = *self.pool.page(frame);
        self.pool.unpin(frame);
        Ok(page)
    }

    /// Replaces a page's bytes in the pool. The pool marks it dirty.
    fn write(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(())
    }
}
`,
  'src/access/mod.rs': rs`
//! Access methods: the structures that find rows. For now, the B-tree index.

pub mod btree;
pub mod node;
`,
  'src/access/node.rs': rs`
//! A B-tree node: how keys sit inside one page of the index.
//!
//!   byte 0         node type: 1 = leaf
//!   bytes 1..3     key count, u16 little-endian
//!   bytes 3..13    cell 0
//!   bytes 13..23   cell 1
//!   ...            409 cells in all, then 3 unused bytes
//!
//! A cell is 10 bytes: the key (i32), then where its row lives in the heap:
//! the page (u32) and the slot (u16), all little-endian.

use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The type byte of a leaf node.
pub const LEAF: u8 = 1;
/// The node header: the type byte and the key count.
pub const HEADER_SIZE: usize = 3;
/// One cell: key (4 bytes), heap page (4 bytes), heap slot (2 bytes).
pub const CELL_SIZE: usize = 10;
/// How many cells fit in one page.
pub const MAX_KEYS: usize = (PAGE_SIZE - HEADER_SIZE) / CELL_SIZE;

/// Turns the page into an empty leaf.
pub fn init_leaf(page: &mut Page) {
    page.fill(0);
    page[0] = LEAF;
}

/// How many keys the node holds, read from its header.
pub fn key_count(page: &Page) -> usize {
    u16::from_le_bytes([page[1], page[2]]) as usize
}

/// Writes the key count into the header.
pub fn set_key_count(page: &mut Page, count: usize) {
    page[1..3].copy_from_slice(&(count as u16).to_le_bytes());
}

/// Where cell i starts inside the page.
pub fn cell_offset(i: usize) -> usize {
    HEADER_SIZE + i * CELL_SIZE
}

/// Writes cell i: a key and the place of its row.
pub fn set_cell(page: &mut Page, i: usize, key: i32, row: RowId) {
    let start = cell_offset(i);
    page[start..start + 4].copy_from_slice(&key.to_le_bytes());
    page[start + 4..start + 8].copy_from_slice(&(row.page as u32).to_le_bytes());
    page[start + 8..start + 10].copy_from_slice(&(row.slot as u16).to_le_bytes());
}

/// The key in cell i.
pub fn key(page: &Page, i: usize) -> i32 {
    let start = cell_offset(i);
    i32::from_le_bytes([page[start], page[start + 1], page[start + 2], page[start + 3]])
}

/// The place of the row in cell i.
pub fn value(page: &Page, i: usize) -> RowId {
    let start = cell_offset(i) + 4;
    let heap_page = u32::from_le_bytes([page[start], page[start + 1], page[start + 2], page[start + 3]]);
    let slot = u16::from_le_bytes([page[start + 4], page[start + 5]]);
    RowId { page: heap_page as usize, slot: slot as usize }
}

/// Every key in the node, in cell order.
pub fn keys(page: &Page) -> Vec<i32> {
    (0..key_count(page)).map(|i| key(page, i)).collect()
}

/// Puts a new cell at position i. The cells from i on move one cell to the right.
/// Returns false, and changes nothing, if the node is full.
pub fn insert_cell(page: &mut Page, i: usize, key: i32, row: RowId) -> bool {
    let count = key_count(page);
    if count >= MAX_KEYS {
        return false;
    }
    page.copy_within(cell_offset(i)..cell_offset(count), cell_offset(i + 1));
    set_cell(page, i, key, row);
    set_key_count(page, count + 1);
    true
}
`,
};
const INSERT_TESTS = {
  'tests/btree_insert.rs': rs`
// p10 step 3: keys go into the leaf in sorted order.
use minipg::access::btree::BTree;
use minipg::access::node::{self, MAX_KEYS};
use minipg::error::DbError;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::page::RowId;
use minipg::storage::pager::{PAGE_SIZE, Pager};

fn at(page: usize, slot: usize) -> RowId {
    RowId { page, slot }
}

fn empty_tree() -> BTree {
    BTree::new(BufferPool::new(Pager::memory(), 8))
}

#[test]
fn insert_cell_moves_later_cells_to_the_right() {
    let mut page = [0u8; PAGE_SIZE];
    node::init_leaf(&mut page);
    assert!(node::insert_cell(&mut page, 0, 10, at(0, 0)), "an empty leaf has room");
    assert!(node::insert_cell(&mut page, 1, 30, at(0, 2)), "30 goes after 10");
    assert!(node::insert_cell(&mut page, 1, 20, at(0, 1)), "20 goes between 10 and 30");
    assert_eq!(node::keys(&page), vec![10, 20, 30], "30 moved one cell to the right to make room for 20");
    assert_eq!(node::value(&page, 2), at(0, 2), "30 kept its row's place when it moved");
    assert_eq!(node::key_count(&page), 3, "the header counts 3 keys");
}

#[test]
fn a_full_leaf_takes_no_more_cells() {
    let mut page = [0u8; PAGE_SIZE];
    node::init_leaf(&mut page);
    for i in 0..MAX_KEYS {
        assert!(node::insert_cell(&mut page, i, i as i32, at(0, 0)), "cell {i} should fit");
    }
    assert!(!node::insert_cell(&mut page, 0, -1, at(0, 0)), "cell 410 does not fit: insert_cell returns false");
    assert_eq!(node::key_count(&page), MAX_KEYS, "and the leaf is unchanged");
}

#[test]
fn an_empty_tree_has_no_pages_and_no_keys() {
    let mut tree = empty_tree();
    assert_eq!(tree.keys().expect("keys should work"), Vec::<i32>::new(), "a new tree has no keys");
}

#[test]
fn keys_come_back_sorted_whatever_the_insert_order() {
    let mut tree = empty_tree();
    for key in [5, 1, 4, -2, 3] {
        tree.insert(key, at(0, 0)).expect("each insert should work");
    }
    assert_eq!(tree.keys().expect("keys should work"), vec![-2, 1, 3, 4, 5], "the leaf keeps its keys in order");
}

#[test]
fn a_key_that_is_already_there_is_refused() {
    let mut tree = empty_tree();
    tree.insert(3, at(0, 0)).expect("the first 3 goes in");
    let err = tree.insert(3, at(0, 1)).expect_err("a second 3 should be refused");
    assert!(matches!(err, DbError::DuplicateKey(3)), "expected DbError::DuplicateKey(3), got {err:?}");
    assert_eq!(tree.keys().expect("keys should work"), vec![3], "the refused key was not added");
}
`,
};

// t-search
const SEARCH = {
  'src/access/btree.rs': rs`
//! The B-tree index: keys in sorted order, each with the place of its row in the heap.
//! For now the tree is a single leaf, the root, in page 0.

use crate::access::node;
use crate::error::DbError;
use crate::storage::buffer_pool::BufferPool;
use crate::storage::page::RowId;
use crate::storage::pager::Page;

/// The root node always lives in page 0.
pub const ROOT: usize = 0;

/// A B-tree over its own pages. An empty tree has no pages at all.
pub struct BTree {
    pool: BufferPool,
}

impl BTree {
    /// The tree stored in this pool's pages.
    pub fn new(pool: BufferPool) -> BTree {
        BTree { pool }
    }

    /// Adds a key and the place of its row. A key that is already there is refused.
    pub fn insert(&mut self, key: i32, row: RowId) -> Result<(), DbError> {
        if self.pool.page_count() == 0 {
            let frame = self.pool.new_page()?;
            node::init_leaf(self.pool.page_mut(frame));
            self.pool.unpin(frame);
        }
        let mut page = self.read(ROOT)?;
        let Err(i) = node::search(&page, key) else {
            return Err(DbError::DuplicateKey(key));
        };
        if !node::insert_cell(&mut page, i, key, row) {
            return Err(DbError::Corrupt("index page is full".to_string()));
        }
        self.write(ROOT, &page)
    }

    /// The place of the row with this key, if the key is in the tree.
    pub fn get(&mut self, key: i32) -> Result<Option<RowId>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(None);
        }
        let page = self.read(ROOT)?;
        Ok(node::search(&page, key).ok().map(|i| node::value(&page, i)))
    }

    /// Every key in the tree, in order.
    pub fn keys(&mut self) -> Result<Vec<i32>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(Vec::new());
        }
        Ok(node::keys(&self.read(ROOT)?))
    }

    /// A copy of a page: fetch it, copy its bytes, unpin it.
    fn read(&mut self, page_no: usize) -> Result<Page, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let page = *self.pool.page(frame);
        self.pool.unpin(frame);
        Ok(page)
    }

    /// Replaces a page's bytes in the pool. The pool marks it dirty.
    fn write(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(())
    }
}
`,
  'src/access/node.rs': rs`
//! A B-tree node: how keys sit inside one page of the index.
//!
//!   byte 0         node type: 1 = leaf
//!   bytes 1..3     key count, u16 little-endian
//!   bytes 3..13    cell 0
//!   bytes 13..23   cell 1
//!   ...            409 cells in all, then 3 unused bytes
//!
//! A cell is 10 bytes: the key (i32), then where its row lives in the heap:
//! the page (u32) and the slot (u16), all little-endian.

use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The type byte of a leaf node.
pub const LEAF: u8 = 1;
/// The node header: the type byte and the key count.
pub const HEADER_SIZE: usize = 3;
/// One cell: key (4 bytes), heap page (4 bytes), heap slot (2 bytes).
pub const CELL_SIZE: usize = 10;
/// How many cells fit in one page.
pub const MAX_KEYS: usize = (PAGE_SIZE - HEADER_SIZE) / CELL_SIZE;

/// Turns the page into an empty leaf.
pub fn init_leaf(page: &mut Page) {
    page.fill(0);
    page[0] = LEAF;
}

/// How many keys the node holds, read from its header.
pub fn key_count(page: &Page) -> usize {
    u16::from_le_bytes([page[1], page[2]]) as usize
}

/// Writes the key count into the header.
pub fn set_key_count(page: &mut Page, count: usize) {
    page[1..3].copy_from_slice(&(count as u16).to_le_bytes());
}

/// Where cell i starts inside the page.
pub fn cell_offset(i: usize) -> usize {
    HEADER_SIZE + i * CELL_SIZE
}

/// Writes cell i: a key and the place of its row.
pub fn set_cell(page: &mut Page, i: usize, key: i32, row: RowId) {
    let start = cell_offset(i);
    page[start..start + 4].copy_from_slice(&key.to_le_bytes());
    page[start + 4..start + 8].copy_from_slice(&(row.page as u32).to_le_bytes());
    page[start + 8..start + 10].copy_from_slice(&(row.slot as u16).to_le_bytes());
}

/// The key in cell i.
pub fn key(page: &Page, i: usize) -> i32 {
    let start = cell_offset(i);
    i32::from_le_bytes([page[start], page[start + 1], page[start + 2], page[start + 3]])
}

/// The place of the row in cell i.
pub fn value(page: &Page, i: usize) -> RowId {
    let start = cell_offset(i) + 4;
    let heap_page = u32::from_le_bytes([page[start], page[start + 1], page[start + 2], page[start + 3]]);
    let slot = u16::from_le_bytes([page[start + 4], page[start + 5]]);
    RowId { page: heap_page as usize, slot: slot as usize }
}

/// Every key in the node, in cell order.
pub fn keys(page: &Page) -> Vec<i32> {
    (0..key_count(page)).map(|i| key(page, i)).collect()
}

/// Puts a new cell at position i. The cells from i on move one cell to the right.
/// Returns false, and changes nothing, if the node is full.
pub fn insert_cell(page: &mut Page, i: usize, key: i32, row: RowId) -> bool {
    let count = key_count(page);
    if count >= MAX_KEYS {
        return false;
    }
    page.copy_within(cell_offset(i)..cell_offset(count), cell_offset(i + 1));
    set_cell(page, i, key, row);
    set_key_count(page, count + 1);
    true
}

/// Binary search for a key. Ok(i) if cell i holds it; Err(i) if it is not there,
/// where i is the cell it would go in to keep the keys sorted.
pub fn search(page: &Page, target: i32) -> Result<usize, usize> {
    let mut low = 0;
    let mut high = key_count(page); // if target is here, it is in cells low..high
    while low < high {
        let mid = (low + high) / 2;
        let found = key(page, mid);
        if found == target {
            return Ok(mid);
        } else if found < target {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    Err(low)
}
`,
};
const SEARCH_TESTS = {
  'tests/btree_search.rs': rs`
// p10 step 4: binary search finds a key, or the cell where it would go.
use minipg::access::btree::BTree;
use minipg::access::node;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::page::RowId;
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// A leaf holding these keys, in this order.
fn leaf(keys: &[i32]) -> [u8; PAGE_SIZE] {
    let mut page = [0u8; PAGE_SIZE];
    node::init_leaf(&mut page);
    for (i, &key) in keys.iter().enumerate() {
        node::insert_cell(&mut page, i, key, RowId { page: 0, slot: i });
    }
    page
}

#[test]
fn search_finds_a_key_that_is_there() {
    let page = leaf(&[10, 20, 30, 40]);
    assert_eq!(node::search(&page, 10), Ok(0), "10 is in cell 0");
    assert_eq!(node::search(&page, 30), Ok(2), "30 is in cell 2");
    assert_eq!(node::search(&page, 40), Ok(3), "40 is in the last cell, 3");
}

#[test]
fn search_says_where_a_missing_key_would_go() {
    let page = leaf(&[10, 20, 30, 40]);
    assert_eq!(node::search(&page, 5), Err(0), "5 is smaller than every key: it would go in cell 0");
    assert_eq!(node::search(&page, 25), Err(2), "25 would go between 20 and 30, in cell 2");
    assert_eq!(node::search(&page, 99), Err(4), "99 is bigger than every key: it would go after the last cell");
    assert_eq!(node::search(&leaf(&[]), 7), Err(0), "in an empty leaf, every key would go in cell 0");
}

#[test]
fn search_works_on_a_full_leaf() {
    let keys: Vec<i32> = (0..node::MAX_KEYS as i32).map(|k| k * 2).collect(); // 0, 2, 4, ... 816
    let page = leaf(&keys);
    assert_eq!(node::search(&page, 400), Ok(200), "400 is the 201st even number: cell 200");
    assert_eq!(node::search(&page, 401), Err(201), "401 would go right after 400");
    assert_eq!(node::search(&page, 816), Ok(408), "816 is in the last cell");
}

#[test]
fn get_finds_the_place_of_a_row() {
    let mut tree = BTree::new(BufferPool::new(Pager::memory(), 8));
    for id in [7, 3, 9, 1] {
        tree.insert(id, RowId { page: 1, slot: id as usize }).expect("each insert should work");
    }
    assert_eq!(tree.get(9).expect("get should work"), Some(RowId { page: 1, slot: 9 }), "key 9 points at page 1, slot 9");
    assert_eq!(tree.get(4).expect("get should work"), None, "4 was never inserted");
}

#[test]
fn get_on_an_empty_tree_finds_nothing() {
    let mut tree = BTree::new(BufferPool::new(Pager::memory(), 8));
    assert_eq!(tree.get(1).expect("get should work"), None, "an empty tree has no keys");
}
`,
};

export default {
  goal: 'Understand why databases find rows with B-trees, walk the table with a cursor that knows where each row lives, and build the first B-tree node: a sorted leaf in one page, searched with binary search.',
  sections: [
    {
      type: 'read', id: 'why', title: 'Why B-trees suit disks',
      blocks: [
        'Every insert in minipg today reads the whole table to check that its id is new. With a million rows that is 71,429 pages for one insert. A B-tree index finds an id in 3 page reads instead.',
        { svg: `<svg viewBox="0 0 640 290" role="img" aria-label="A B-tree of height 2. The root, page 0, holds the keys minus infinity, 200 and 400, each with a child page. The leaves are pages 1, 2 and 3, holding keys 1 to 199, 200 to 399 and 400 to 600. Each leaf key points at a row in the heap. Finding id 250 reads page 0, then page 2">
  <text x="10" y="18" class="lbl">the index on id (its own pages)</text>
  <rect x="200" y="28" width="240" height="44" rx="3" class="hot"/>
  <text x="212" y="48" class="mono">page 0, root</text>
  <text x="212" y="64" class="mono">-inf | 200 | 400</text>
  <path class="arrow" d="M240 72 L95 118"/>
  <path class="arrow-o" d="M320 72 L320 118"/>
  <path class="arrow" d="M400 72 L545 118"/>
  <rect x="10" y="120" width="170" height="44" rx="3" class="box"/>
  <text x="22" y="140" class="mono">page 1, leaf</text><text x="22" y="156" class="mono">1 2 3 ... 199</text>
  <rect x="235" y="120" width="170" height="44" rx="3" class="hot"/>
  <text x="247" y="140" class="mono">page 2, leaf</text><text x="247" y="156" class="mono">200 ... 250 ... 399</text>
  <rect x="460" y="120" width="170" height="44" rx="3" class="box"/>
  <text x="472" y="140" class="mono">page 3, leaf</text><text x="472" y="156" class="mono">400 401 ... 600</text>
  <path class="arrow-b" d="M330 164 L330 214"/>
  <text x="340" y="196" class="lbl blue">250 -&gt; heap page 17, slot 9</text>
  <rect x="10" y="216" width="620" height="40" rx="3" class="frame"/>
  <text x="22" y="241" class="lbl">the heap: the table's own pages, rows in the order they arrived</text>
  <text x="10" y="280" class="lbl">find id 250: read page 0, follow the arrow to page 2, then read one heap page. 3 reads in all.</text>
</svg>`, caption: 'The index keeps the ids sorted. Each leaf key says where its row lives in the heap.' },
        { terms: [
          ['node', 'A node is one box of the tree. In minipg, and in Postgres, one node is exactly one page.'],
          ['leaf', 'A leaf is a node at the bottom. It holds keys, each with the place of its row.'],
          ['internal node', 'An internal node sits above the leaves. It holds keys and child page numbers to steer a search down.'],
          ['root', 'The root is the node at the top, where every search starts.'],
          ['fan-out', 'Fan-out is how many children an internal node has. A page full of small keys gives a fan-out of hundreds.'],
          ['height', 'Height is how many levels the tree has, root to leaf. A lookup reads one node per level.'],
        ] },
        'A binary search tree also keeps keys sorted, but each node holds one key and two children. A million keys need about 20 levels, and on disk each level can be a different page: 20 reads. A B-tree node is a whole page with hundreds of keys, so the tree is short and wide.',
        { table: { head: ['Height', 'Keys a B-tree can hold (409 per node)', 'Page reads per lookup'], rows: [
          ['1', '409', '1'],
          ['2', '409 x 409 = 167,281', '2'],
          ['3', '68 million', '3'],
          ['4', '28 billion', '4'],
        ] } },
        'Real nodes are between half full and full, so the numbers are a bit lower. The shape stays the same: each extra level multiplies the capacity by hundreds and costs one more read.',
        { mem: 'The top of the tree is small. A 3-level index on a million ids has about 3,000 leaves but only a handful of internal pages above them. Those few pages are used by every lookup, so they stay in the buffer pool. In practice a lookup reads one leaf from disk, if that.', title: 'Hot pages at the top' },
        { pg: 'Postgres\'s default index is a B-tree, in `src/backend/access/nbtree/`. Its `README` says it follows Lehman and Yao\'s 1981 design: every page also stores a link to its right neighbour and a "high key", the largest key the page may hold. A search that lands on a page while another process splits it can then move right instead of starting over, so readers never lock the whole tree. minipg has one user at a time and skips both. Postgres keys sit in 8 KiB pages, a few hundred per page for an integer column.' },
        { note: 'Databases say "B-tree" for what textbooks call a B+ tree: every key lives in a leaf, and the internal nodes only hold copies that steer the search. minipg builds that kind.' },
      ],
    },
    {
      type: 'read', id: 'cursor', title: 'A cursor remembers where a scan is',
      blocks: [
        'The index must store where each row lives. Today `Table::rows()` decodes every page into one `Vec<Row>` and forgets which page and slot each row came from. A **cursor** walks the table one row at a time and hands out each row with its place:',
        { code: rs`
let mut cursor = table.scan();
while let Some((place, row)) = cursor.next_row(&mut table)? {
    println!("{place:?} {}", row.id); // RowId { page: 0, slot: 0 } 1
}`, file: 'a caller' },
        { terms: [
          ['`while let Some(x) = expr { ... }`', 'This loop runs while the pattern matches. Each turn evaluates `expr` again. The loop stops the first time it gives `None`.'],
          ['`(place, row)`', 'This is a tuple pattern. `next_row` returns a pair inside the `Some`, and the pattern names its two parts.'],
          ['`{place:?}`', '`{place:?}` prints `place` with its `Debug` format, which shows the struct\'s name and fields.'],
        ] },
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="Three heap pages of 14 slots. The cursor has read page 0 and page 1. It holds page 1's decoded rows and its slot is 3, so the next row it hands out is RowId page 1 slot 3. Its page_no is already 2, the next page to read">
  <rect x="10" y="30" width="190" height="56" class="box"/><text x="20" y="52" class="mono">heap page 0</text><text x="20" y="72" class="lbl">14 rows, done</text>
  <rect x="225" y="30" width="190" height="56" class="hot"/><text x="235" y="52" class="mono">heap page 1</text><text x="235" y="72" class="lbl">slots 0 1 2 done, 3 is next</text>
  <rect x="440" y="30" width="190" height="56" class="ghost"/><text x="450" y="52" class="mono">heap page 2</text><text x="450" y="72" class="lbl">not read yet</text>
  <rect x="140" y="130" width="360" height="70" rx="3" class="frame"/>
  <text x="152" y="152" class="mono">Cursor { page_no: 2, slot: 3,</text>
  <text x="152" y="172" class="mono">         rows: page 1's 14 rows }</text>
  <text x="152" y="192" class="lbl">next_row gives RowId { page: 1, slot: 3 } and row 18</text>
  <path class="arrow-o" d="M320 130 L320 88"/>
</svg>`, caption: 'The cursor reads a page once, keeps its rows, and hands them out one by one.' },
        '`RowId { page, slot }` is the place of one row. The B-tree will store a `RowId` next to every key, and later the executor in part 12 will build its table scan on this cursor.',
        'The cursor holds no reference to the table. Each `next_row` call borrows the table for that call only. A struct that held `&mut Table` would need a lifetime and would keep the table borrowed for the whole scan.',
        { mem: 'The cursor keeps one page\'s rows in memory, at most 14, so a scan of any size uses the same small amount of memory. It still fetches each page once: the `\\stats` counts from part 9 do not change.' },
        { pg: 'Postgres calls a row\'s place a tuple id (TID), written `(block, offset)`. Try `SELECT ctid, * FROM users;` in psql: the first row shows `(0,1)`, because Postgres counts offsets from 1. Its heap scan keeps the current block in `HeapScanDescData.rs_cblock` and returns one tuple per call to `heap_getnext`, in `src/backend/access/heap/heapam.c`.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-height', q: 'B-tree nodes hold about 400 keys each. How many node reads does it take to find one id among 50 million?', choices: ['About 3, because 400 x 400 x 400 is 64 million', 'About 26, one per halving', '50 million / 400 = 125,000'], answer: 0,
          explain: 'Each level multiplies the capacity by about 400. Three levels hold 64 million keys, so a lookup reads the root, one internal node and one leaf.' },
        { id: 'q-binary-tree', q: 'Why do databases not store a binary search tree in pages?', choices: ['Binary trees cannot be kept sorted', 'Each node holds one key, so a lookup visits about 20 nodes for a million keys, which can be 20 page reads', 'Binary trees need unsafe Rust'], answer: 1,
          explain: 'A B-tree puts hundreds of keys in each node, so the same lookup visits 3 nodes. Page reads are what cost time.' },
        { id: 'q-scan', q: 'In part 9, an insert into a table of 100 pages checks for a duplicate id. How many pages does that check fetch?', choices: ['1', '100', 'None'], answer: 1,
          explain: '`insert` calls `rows()`, which fetches every page. The B-tree in this part and the next replaces that scan with a few node reads.' },
        { id: 'q-le', q: 'What does this print?', wrap: true, code: rs`
let bytes = 300u16.to_le_bytes();
println!("{:?}", bytes);`, choices: ['`[44, 1]`', '`[1, 44]`', '`[3, 0, 0]`'], answer: 0,
          explain: '300 = 1 x 256 + 44. Little-endian puts the low byte first: 44, then 1. The leaf header stores its key count this way.' },
      ],
    },
    {
      type: 'task', id: 't-cursor', kind: 'refactor', title: 'Refactor: scan through a cursor',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        'The table should hand out rows one at a time, each with its place. Add `RowId` to `src/storage/page.rs`:',
        { code: rs`
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RowId {
    pub page: usize,
    pub slot: usize,
}`, file: 'src/storage/page.rs' },
        'Then, in `src/table.rs`:',
        { table: { head: ['Item', 'Does'], rows: [
          ['`pub struct Cursor { page_no, rows: Vec<Row>, slot }`', '`page_no` is the next page to read, `rows` the rows of the page read last, `slot` the next one to hand out'],
          ['`Table::scan(&self) -> Cursor`', 'a cursor at the start: page 0, no rows, slot 0'],
          ['`Cursor::next_row(&mut self, table: &mut Table) -> Result<Option<(RowId, Row)>, DbError>`', 'the next row and its place, or `None` after the last row'],
          ['`fn page_rows(&mut self, page_no) -> Result<Vec<Row>, DbError>` (private)', 'fetch one page, decode its rows, unpin it'],
          ['`rows`', 'now a loop over a cursor'],
        ] } },
        'Read `tests/cursor.rs`. Its last test checks that a scan of 3 pages fetches 3 pages, so the cursor must keep a page\'s rows and not fetch the page again for each row. Every earlier test must still pass: the behaviour stays the same.',
      ],
      newHere: [
        { name: '`#[derive(Debug, Clone, Copy, PartialEq)]` on `RowId`', what: 'These are the same derives as `Stats` in lesson 9.1. `Copy` lets a `RowId` be passed around by value with no `.clone()`, and the original stays usable.' },
        { name: '`Result<Option<(RowId, Row)>, DbError>`', what: 'The `Result` says whether reading worked, and the `Option` says whether there was another row. The tuple holds the row\'s place and the row itself.' },
        { name: '`while let Some(...) = cursor.next_row(&mut table)? { ... }`', what: 'The loop calls `next_row` on each turn and runs the body while it returns `Some`, as the section above shows.' },
        { name: '`while ... .is_some() {}`', what: 'This loop has an empty body. All the work happens in the condition, so the test walks the cursor to the end and ignores the rows.' },
        { name: 'A `while` loop', what: '`while condition { ... }` repeats its body as long as the condition is true. It checks the condition before every turn, as in lesson 1.3.' },
      ],
      tests: CURSOR_TESTS,
      solution: CURSOR,
      why: [
        { name: '`RowId` lives in `storage/page.rs`',
          what: 'The place of a row is a heap page and a slot in it.',
          why: 'The heap page layout defines what a slot is, so the type sits beside it. The B-tree imports it from there.' },
        { name: '`RowId` derives `Copy`',
          what: 'A `RowId` is two `usize` numbers, copied whenever it is passed.',
          why: 'Copying 16 bytes is as cheap as passing a reference. The B-tree and the executor can hand it around freely.' },
        { name: '`RowId` has named fields',
          what: '`RowId { page: 1, slot: 3 }` reads as what it is.',
          why: '`location` in part 8 returned a bare `(usize, usize)`, and nothing stops you from swapping the two numbers. Named fields make that mistake visible. A tuple is fine for one return value, while a type used across modules deserves a name.' },
        { name: 'The cursor holds no reference to the table',
          what: '`next_row(&mut self, table: &mut Table)` takes the table on each call.',
          why: 'A `Cursor<\'a> { table: &\'a mut Table }` would keep the table borrowed for the whole scan. It also needs a lifetime annotation, the `\'a` mark that says how long a reference stays valid (lesson 1.13). Passing the table in keeps each borrow to one call.' },
        { name: 'The cursor keeps one page\'s rows',
          what: '`rows: Vec<Row>` holds the decoded rows of the page read last.',
          why: 'Fetching the page again for each row would multiply fetches by 14. `a_scan_fetches_each_page_once` checks that, and keeps the `\\stats` counts from part 9 the same.' },
        { name: '`next_row` loads pages in a `while` loop',
          what: 'The loop keeps loading pages until it finds a row or runs out of pages.',
          why: 'A page could hold no rows. An `if` would load one page and then index past the end of an empty `Vec`. Today every page has a row, but the loop costs nothing and stays correct when deletes arrive.' },
        { name: '`self.page_no - 1` for the row\'s page',
          what: '`page_no` is moved on right after a page is loaded.',
          why: 'It always means "the next page to read". The page the current rows came from is therefore one less.' },
        { name: '`self.rows[self.slot].clone()`',
          what: 'The cursor hands out a copy of the row and keeps its own.',
          why: 'Rust does not let you move a value out of a `Vec` by index, because that would leave a hole in it. A row is an `i32` and two short strings, so the clone is cheap.' },
        { name: '`page_rows` is a private helper on `Table`',
          what: 'It fetches, decodes and unpins one page, the old loop body.',
          why: 'The cursor needs exactly this, and it keeps the unpin-before-`?` rule from part 9 in one place. It stays private because callers outside should use the cursor.' },
        { name: '`rows()` is built on the cursor',
          what: 'It walks a cursor and pushes each row.',
          why: 'One scan path means one place to get right. Every earlier test of `rows()` now tests the cursor too.' },
      ],
      hints: [
        '`page_rows` is the body of the old loop in `rows()`: fetch the page, `page::rows(self.pool.page(frame))`, unpin, then return the result.',
        'In `next_row`, refill when the cursor has handed out every row it holds: `while self.slot >= self.rows.len()`. Inside, stop with `Ok(None)` if `self.page_no` has reached `table.pool.page_count()`. Otherwise load page `page_no`, move `page_no` on and set `slot` to 0. It is a `while` because a page could hold no rows.',
        'After loading, `page_no` already points at the next page, so the row\'s page is `self.page_no - 1`.',
        { code: rs`
let place = RowId { page: self.page_no - 1, slot: self.slot };
let row = self.rows[self.slot].clone();
self.slot += 1;
Ok(Some((place, row)))` },
        { code: rs`
pub fn rows(&mut self) -> Result<Vec<Row>, DbError> {
    let mut rows = Vec::new();
    let mut cursor = self.scan();
    // loop: while let Some((_, row)) = ... { rows.push(row); }
    Ok(rows)
}` },
      ],
      after: [
        '`cursor.next_row(self)` inside `rows` works because `scan` returned an owned `Cursor` that borrows nothing. Each call borrows `self` again, for that call only.',
      ],
    },
    {
      type: 'read', id: 'leaf', title: 'A leaf node in a page',
      blocks: [
        'A leaf is one 4096-byte page: a 3-byte header, then **cells** of 10 bytes, sorted by key. A cell is a key and the `RowId` of its row:',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="A leaf page of 4096 bytes. Byte 0 is the type, 1 for a leaf. Bytes 1 to 3 are the key count as a u16. Cell 0 is bytes 3 to 13, cell 1 bytes 13 to 23, and so on up to cell 408 at bytes 4083 to 4093. Bytes 4093 to 4096 are unused. Cell 1 in detail: key 300 in bytes 13 to 17, heap page 2 in bytes 17 to 21, slot 5 in bytes 21 to 23">
  <rect x="10" y="30" width="40" height="40" class="hot"/><text x="30" y="55" text-anchor="middle" class="mono">1</text>
  <rect x="50" y="30" width="70" height="40" class="hot"/><text x="85" y="55" text-anchor="middle" class="mono">count</text>
  <rect x="120" y="30" width="110" height="40" class="box"/><text x="175" y="55" text-anchor="middle" class="mono">cell 0</text>
  <rect x="230" y="30" width="110" height="40" class="lend"/><text x="285" y="55" text-anchor="middle" class="mono">cell 1</text>
  <rect x="340" y="30" width="90" height="40" class="ghost"/><text x="385" y="55" text-anchor="middle" class="lbl">...</text>
  <rect x="430" y="30" width="140" height="40" class="box"/><text x="500" y="55" text-anchor="middle" class="mono">cell 408</text>
  <rect x="570" y="30" width="60" height="40" class="ghost"/><text x="600" y="55" text-anchor="middle" class="lbl">free</text>
  <text x="10" y="88" class="lbl">0</text><text x="50" y="88" class="lbl">1</text><text x="120" y="88" class="lbl">3</text><text x="230" y="88" class="lbl">13</text><text x="340" y="88" class="lbl">23</text><text x="430" y="88" class="lbl">4083</text><text x="570" y="88" class="lbl">4093</text><text x="612" y="88" class="lbl">4096</text>
  <path class="arrow-b" d="M285 72 L285 130"/>
  <rect x="140" y="132" width="160" height="44" class="lend"/><text x="150" y="152" class="mono">key: i32</text><text x="150" y="168" class="mono">2c 01 00 00</text>
  <rect x="300" y="132" width="160" height="44" class="lend"/><text x="310" y="152" class="mono">heap page: u32</text><text x="310" y="168" class="mono">02 00 00 00</text>
  <rect x="460" y="132" width="110" height="44" class="lend"/><text x="470" y="152" class="mono">slot: u16</text><text x="470" y="168" class="mono">05 00</text>
  <text x="140" y="194" class="lbl">13</text><text x="300" y="194" class="lbl">17</text><text x="460" y="194" class="lbl">21</text><text x="556" y="194" class="lbl">23</text>
  <text x="10" y="232" class="lbl">cell 1 says: key 300 (0x012c) lives in heap page 2, slot 5. Every number is little-endian.</text>
</svg>`, caption: 'Cell i starts at byte 3 + 10 x i. (4096 - 3) / 10 = 409 cells fit.' },
        { table: { head: ['Bytes', 'Holds', 'Type'], rows: [
          ['0', 'node type: 1 for a leaf (2 for an internal node, next lesson)', 'u8'],
          ['1..3', 'how many cells are used', 'u16 LE'],
          ['3 + 10i .. 3 + 10i + 4', 'key of cell i', 'i32 LE'],
          ['+4 .. +8', 'heap page of the row', 'u32 LE'],
          ['+8 .. +10', 'slot of the row in that page', 'u16 LE'],
        ] } },
        'In memory a page number is a `usize`, 8 bytes on your machine. On disk 4 bytes are enough: a u32 counts 4 billion pages, which is 16 TiB of 4 KiB pages. A slot is at most 13, so 2 bytes are plenty. Smaller cells mean more keys per page and a shorter tree.',
        'The tree gets its own pages through its own `BufferPool`. Its root is page 0. An empty tree has no pages at all, and the first insert creates the root leaf. In the next lesson the index moves into a file of its own, next to the table\'s file.',
        { mem: 'A leaf holds 409 keys in 4090 bytes, and 3 bytes stay unused. The heap stores 14 rows of 291 bytes in the same 4096 bytes. That ratio is why an index is so much smaller than its table: here about 29 times.', title: 'Small cells' },
        { pg: 'An nbtree leaf page starts with a 24-byte page header and an array of 4-byte line pointers. The index tuples are packed from the back, and a "special space" at the end holds the sibling links. Each index tuple starts with `t_tid`, the 6-byte TID of its heap row (block 4 bytes, offset 2 bytes), then 2 bytes of flags and size, then the key. minipg\'s cell has the same parts: a key and a 6-byte place.' },
      ],
    },
    {
      type: 'task', id: 't-leaf', kind: 'build', title: 'Lay out a leaf node in a page',
      focus: 'src/access/node.rs',
      blocks: [
        'Create the folder module `src/access/` (Postgres calls indexes and heaps "access methods"), with `mod.rs` holding `pub mod node;`. Add `pub mod access;` to `lib.rs`. In `src/access/node.rs`:',
        { table: { head: ['Item', 'Does'], rows: [
          ['`LEAF: u8 = 1`, `HEADER_SIZE = 3`, `CELL_SIZE = 10`', 'the layout'],
          ['`MAX_KEYS = (PAGE_SIZE - HEADER_SIZE) / CELL_SIZE`', '409'],
          ['`init_leaf(page: &mut Page)`', 'zeros the page, then sets byte 0 to `LEAF`'],
          ['`key_count(page) -> usize`, `set_key_count(page, n)`', 'the u16 in bytes 1..3'],
          ['`cell_offset(i) -> usize`', '`HEADER_SIZE + i * CELL_SIZE`'],
          ['`set_cell(page, i, key: i32, row: RowId)`', 'writes the 10 bytes of cell i'],
          ['`key(page, i) -> i32`, `value(page, i) -> RowId`', 'read them back'],
        ] } },
        'These are plain functions on a `Page`, the same style as `storage/page.rs` for heap pages. Read `tests/btree_leaf.rs`. One test checks the raw bytes of a cell.',
      ],
      newHere: [
        { name: '`page.fill(0)`', what: '`fill` sets every item of an array or slice to the given value.' },
        { name: '`[0xAAu8; PAGE_SIZE]` in the tests', what: 'This is a page where every byte is `0xAA`, the hexadecimal number 170 (lesson 1.16). The test fills a page with junk to prove `init_leaf` clears it.' },
        { name: '`row.page as u32` and `slot as usize`', what: '`as` converts between number types. Going to a smaller type, such as `usize` to `u32`, keeps only the low bits if the value is too big.' },
        { name: '`i32::from_le_bytes([...])` and `u32::from_le_bytes([...])`', what: 'Each builds a number from 4 bytes, low byte first, as in lesson 1.16. It takes an array of exactly 4 bytes.' },
        { name: '`300i32`, `2u32`, `5u16`', what: 'These literals have their type written on, so `to_le_bytes` knows how many bytes to give.' },
      ],
      tests: LEAF_TESTS,
      solution: LEAF,
      why: [
        { name: 'A new `access` module',
          what: '`src/access/` holds the code that finds rows. For now that is the B-tree.',
          why: 'Postgres groups heaps and indexes under "access methods", in `src/backend/access/`. The B-tree sits above `storage` and uses its pages, so it gets its own layer.' },
        { name: 'A type byte at byte 0',
          what: '`LEAF` is 1. The next lesson adds `INTERNAL` = 2.',
          why: 'One tree holds two kinds of node in pages that look alike. Reading byte 0 tells the code which layout to use. 0 is left unused, so a page of zeros is not mistaken for a node.' },
        { name: 'Plain functions on `&Page`, like `storage/page.rs`',
          what: '`node::key(&page, i)` and friends take the raw page.',
          why: 'It is the heap page\'s style, for the same reason. `Page` is an array, and functions keep it plain. A node can be read from any copy of a page, which the tree uses in the next step.' },
        { name: '`init_leaf` zeros the whole page',
          what: '`page.fill(0)` runs before the type byte is set.',
          why: 'A page can come from anywhere, including an old node. Leftover bytes after the count would never be read, but zeros make the file easy to inspect and the tests exact.' },
        { name: 'A 10-byte cell: i32, u32, u16',
          what: 'A cell holds the key, then the heap page as 4 bytes and the slot as 2 bytes.',
          why: 'Smaller cells mean more keys per page and a shorter tree. A `usize` would take 8 bytes and change size between machines. A u32 counts 4 billion pages and a u16 covers the 14 slots with room to spare.' },
        { name: '`as u32` when writing a page number',
          what: '`row.page` is a `usize` in memory and becomes 4 bytes on disk.',
          why: 'The conversion would silently drop high bits for a page past 4 billion. A 16 TiB heap is far beyond minipg, so we accept that. A stricter version would use `u32::try_from` and return an error.' },
        { name: 'Fields are copied byte by byte',
          what: 'Each field is copied in and out with `to_le_bytes` and `from_le_bytes`.',
          why: 'It works on any machine and needs no `unsafe` code. Byte order is fixed as little-endian, as for rows in part 6.' },
        { name: 'The test `negative_keys_survive`',
          what: 'It stores -7 and reads it back.',
          why: 'A bug that read the key as a `u32` would turn -7 into 4294967289. Only a negative key shows it.' },
      ],
      hints: [
        '`page.fill(0)` sets every byte of an array to 0. Then `page[0] = LEAF;`.',
        'The key count works like the heap page\'s row count: `u16::from_le_bytes([page[1], page[2]]) as usize`, and `copy_from_slice(&(count as u16).to_le_bytes())` into `page[1..3]`.',
        { code: rs`
pub fn set_cell(page: &mut Page, i: usize, key: i32, row: RowId) {
    let start = cell_offset(i);
    page[start..start + 4].copy_from_slice(&key.to_le_bytes());
    // bytes start + 4 .. start + 8: (row.page as u32).to_le_bytes()
    // bytes start + 8 .. start + 10: (row.slot as u16).to_le_bytes()
}` },
        '`value` reads the u32 at `cell_offset(i) + 4` and the u16 at `cell_offset(i) + 8`, and turns both back into `usize` with `as usize`.',
      ],
    },
    {
      type: 'read', id: 'sorted', title: 'Keeping keys in order',
      blocks: [
        'Keys arrive in any order, and the leaf keeps them sorted. To put 20 between 10 and 30, every cell from 30 on moves one cell to the right, and 20 goes in the gap:',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="Before: cells 10, 30, 40 and a free cell. Insert 20 at position 1: cells 30 and 40 move one cell to the right with copy_within, then 20 is written into cell 1. After: 10, 20, 30, 40">
  <text x="10" y="20" class="lbl">before: 3 keys</text>
  <rect x="10" y="30" width="90" height="40" class="box"/><text x="55" y="55" text-anchor="middle" class="mono">10</text>
  <rect x="100" y="30" width="90" height="40" class="hot"/><text x="145" y="55" text-anchor="middle" class="mono">30</text>
  <rect x="190" y="30" width="90" height="40" class="hot"/><text x="235" y="55" text-anchor="middle" class="mono">40</text>
  <rect x="280" y="30" width="90" height="40" class="ghost"/><text x="325" y="55" text-anchor="middle" class="lbl">free</text>
  <path class="arrow-o" d="M145 72 C160 95 175 95 190 112"/><path class="arrow-o" d="M235 72 C250 95 265 95 280 112"/>
  <text x="390" y="95" class="lbl">copy_within: cells 1..3 move to 2..4</text>
  <text x="10" y="128" class="lbl">after: 4 keys</text>
  <rect x="10" y="114" width="90" height="40" class="box"/><text x="55" y="139" text-anchor="middle" class="mono">10</text>
  <rect x="100" y="114" width="90" height="40" class="ok"/><text x="145" y="139" text-anchor="middle" class="mono">20</text>
  <rect x="190" y="114" width="90" height="40" class="hot"/><text x="235" y="139" text-anchor="middle" class="mono">30</text>
  <rect x="280" y="114" width="90" height="40" class="hot"/><text x="325" y="139" text-anchor="middle" class="mono">40</text>
  <text x="10" y="186" class="lbl">then the key count in the header goes from 3 to 4</text>
</svg>`, caption: 'Inserting at position i shifts the cells from i to the end by one cell (10 bytes).' },
        '`copy_within` copies a range of a slice to another place in the same slice. It handles ranges that overlap, which is the case here:',
        { code: rs`
fn main() {
    let mut cells = [10, 30, 40, 0];
    cells.copy_within(1..3, 2); // move cells 1 and 2 one place right
    cells[1] = 20;
    println!("{cells:?}");
}`, run: true },
        'The first argument, `1..3`, is the range to copy. The second, `2`, is the index where the copy starts.',
        'The new key goes before the first key bigger than it. If that spot already holds the same key, the id is taken: `DbError::DuplicateKey`, the same error the table gives today.',
        { mem: 'An insert moves on average half the used cells, at most 4 KiB. That copy takes around 100 nanoseconds, while reading a page from an SSD takes around 100 microseconds, a thousand times more. Shifting inside a page is cheap. Touching another page is what costs.', title: 'Shifting is cheap' },
        'The tree, `BTree`, owns its buffer pool. Its private helpers `read(page_no) -> Page` and `write(page_no, &Page)` fetch a page, copy its 4096 bytes in or out, and unpin it at once. Working on a copy means no page stays pinned while the tree decides what to do. The cost is a 4 KiB copy per node visited.',
      ],
    },
    {
      type: 'task', id: 't-insert', kind: 'build', title: 'Insert keys in order',
      focus: 'src/access/btree.rs',
      blocks: [
        'Two more functions in `node.rs`:',
        { table: { head: ['Function', 'Does'], rows: [
          ['`keys(page) -> Vec<i32>`', 'every key, in cell order'],
          ['`insert_cell(page, i, key, row) -> bool`', 'moves cells `i..count` one cell right, writes the new cell at `i`, adds 1 to the count. Returns false and changes nothing if the node holds `MAX_KEYS` already.'],
        ] } },
        'Then `src/access/btree.rs` (and `pub mod btree;` in `access/mod.rs`):',
        { code: rs`
pub const ROOT: usize = 0;

pub struct BTree {
    pool: BufferPool,
}`, file: 'src/access/btree.rs' },
        { table: { head: ['Method', 'Does'], rows: [
          ['`new(pool) -> BTree`', 'a tree over the pool\'s pages'],
          ['`insert(&mut self, key, row: RowId) -> Result<(), DbError>`', 'creates the root leaf if the pool has no pages. Finds the first key that is not smaller than the new one, by looking at each key in turn. Equal: `DuplicateKey(key)`. Otherwise `insert_cell` there and write the page back. If the leaf is full, return `DbError::Corrupt("index page is full")` for now.'],
          ['`keys(&mut self) -> Result<Vec<i32>, DbError>`', 'the root\'s keys; none for an empty tree'],
          ['`read` and `write` (private)', 'copy a page out of the pool and back in'],
        ] } },
        'Read `tests/btree_insert.rs`. The tree is not part of the table yet: the tests drive it directly on a memory pager.',
      ],
      newHere: [
        { name: '`page.copy_within(src_range, dest)`', what: '`copy_within` copies the bytes in `src_range` to start at index `dest`, inside the same array. Overlapping ranges are fine, as the section above shows.' },
        { name: '`(0..count).map(|i| key(page, i)).collect()`', what: 'This turns each index into its key and collects the keys into a `Vec<i32>` (lesson 1.12).' },
        { name: '`*self.pool.page(frame)`', what: '`*` follows a reference to the value behind it, as in lesson 1.7. `page` returns `&Page`, and `*` gives the `Page`. Since a byte array is `Copy`, this copies all 4096 bytes.' },
        { name: '`*self.pool.page_mut(frame) = *page;`', what: 'On the left of `=`, `*` writes through the `&mut Page`. All 4096 bytes in the frame become a copy of `page`.' },
        { name: '`(0..count).find(|&i| ...).unwrap_or(count)`', what: '`find` returns the first item for which the closure returns `true`, as an `Option`. `unwrap_or(count)` uses `count` when there is none.' },
        { name: '`Vec::<i32>::new()` in the tests', what: 'This is an empty `Vec` with its item type written out. The `::<i32>` tells the compiler the type when nothing else does.' },
        { name: '`DbError::DuplicateKey(3)` inside `matches!`', what: 'A pattern can hold a literal. It matches only a `DuplicateKey` that carries exactly 3.' },
      ],
      tests: INSERT_TESTS,
      solution: INSERT,
      why: [
        { name: '`insert_cell` returns `bool`, like `push_row`',
          what: '`false` means the node is full and nothing changed.',
          why: 'A full node is normal for a B-tree, and the next lesson splits it. For now the tree turns `false` into an error.' },
        { name: 'One `copy_within` moves the cells',
          what: 'It moves all the later cells in one call.',
          why: 'Cells are back to back, so the cells from i to the end are one byte range. A loop of `key` and `set_cell` calls would take more lines. It must also run from the end backwards, or it overwrites cells before moving them.' },
        { name: 'Check the count before moving anything',
          what: '`insert_cell` returns `false` first if the node is full.',
          why: 'In a full node the shift would run past byte 4096. Checking first also keeps the promise that a refused insert changes nothing.' },
        { name: '`BTree { pool: BufferPool }`',
          what: 'The tree owns its own pool, with its own pager.',
          why: 'The tree\'s pages hold nodes, and the table\'s pages hold rows. Separate pools keep the two layouts apart. The next lesson puts the tree in a file of its own.' },
        { name: 'The root is always page 0',
          what: '`ROOT` is a constant.',
          why: 'Every search starts at the root, so it must be easy to find. With a fixed page number, the tree needs no extra page to record where the root is. The next lesson keeps the root at page 0 when it splits.' },
        { name: 'An empty tree has no pages',
          what: 'The first `insert` creates the root leaf with `new_page`.',
          why: 'A new tree then costs nothing on disk. `keys` and later `get` check `page_count() == 0` before reading.' },
        { name: 'Read a copy, change it, write it back',
          what: 'The private `read` and `write` copy whole pages out of and into the pool.',
          why: 'No page stays pinned while the tree works, so no unpin can be forgotten. The next lesson needs this when a split holds several nodes at once. The cost is two 4 KiB copies per insert, which is tiny next to a disk read.' },
        { name: 'A linear `find` for the position',
          what: 'It checks each key from the left until one is not smaller.',
          why: 'This is the simplest correct search, and it gives the insert a first version to test. The next step replaces it with binary search.' },
        { name: '`Corrupt("index page is full")` for now',
          what: 'A full root leaf is an error in this step.',
          why: 'Splitting comes in the next lesson. Until then the tree holds at most 409 keys. An error is honest about that limit.' },
      ],
      hints: [
        'The cells to move are bytes `cell_offset(i)..cell_offset(count)`, and they go to `cell_offset(i + 1)`: `page.copy_within(cell_offset(i)..cell_offset(count), cell_offset(i + 1));`. When `i == count` the range is empty and nothing moves.',
        'Create the root the same way the table adds a page: `let frame = self.pool.new_page()?;`, then `node::init_leaf(self.pool.page_mut(frame));` and unpin.',
        { code: rs`
fn read(&mut self, page_no: usize) -> Result<Page, DbError> {
    let frame = self.pool.fetch_page(page_no)?;
    let page = *self.pool.page(frame); // copies the 4096 bytes
    self.pool.unpin(frame);
    Ok(page)
}` },
        { code: rs`
let mut page = self.read(ROOT)?;
let count = node::key_count(&page);
let i = (0..count).find(|&i| node::key(&page, i) >= key).unwrap_or(count);
if i < count && node::key(&page, i) == key {
    return Err(DbError::DuplicateKey(key));
}
// insert_cell at i (an error if it returns false), then self.write(ROOT, &page)` },
      ],
    },
    {
      type: 'read', id: 'binary', title: 'Binary search',
      blocks: [
        'Your insert looks at keys one by one: up to 409 comparisons in a full leaf. The keys are sorted, so you can look in the middle first and throw away the half that cannot hold the key:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Searching 70 in the sorted keys 10 20 30 40 50 60 70 80 90. Step 1: low 0, high 9, mid 4 holds 50, smaller, so low becomes 5. Step 2: low 5, high 9, mid 7 holds 80, bigger, so high becomes 7. Step 3: low 5, high 7, mid 6 holds 70: found at 6">
  <text x="10" y="18" class="lbl">find 70 in 9 sorted keys</text>
  <g class="mono">
  <text x="120" y="48">10  20  30  40  50  60  70  80  90</text>
  </g>
  <text x="10" y="48" class="lbl">cells 0..9</text>
  <text x="10" y="90" class="lbl">step 1</text><text x="120" y="90" class="mono">low 0, high 9, mid 4: 50 &lt; 70, so low = 5</text>
  <text x="10" y="130" class="lbl">step 2</text><text x="120" y="130" class="mono">low 5, high 9, mid 7: 80 &gt; 70, so high = 7</text>
  <text x="10" y="170" class="lbl">step 3</text><text x="120" y="170" class="mono">low 5, high 7, mid 6: 70 = 70, found: Ok(6)</text>
  <text x="10" y="214" class="lbl">each step halves the cells left to search: 409 keys need at most 9 steps</text>
</svg>`, caption: 'The key, if it is there, is always in cells low..high. Each step shrinks that range by half.' },
        'When `low` meets `high` without a match, the key is missing, and `low` is the cell where it would go to keep the order. Rust\'s `binary_search` on slices answers the same way, with a `Result`:',
        { code: rs`
fn main() {
    let keys = [10, 20, 30, 40];
    println!("{:?}", keys.binary_search(&30)); // Ok(2): found in cell 2
    println!("{:?}", keys.binary_search(&25)); // Err(2): missing, would go in cell 2
    println!("{:?}", keys.binary_search(&99)); // Err(4): would go after the last cell
}`, run: true },
        '`binary_search` does not work on a page, because the keys sit inside 10-byte cells, mixed with the row places. So you write the loop yourself, reading each key with `node::key(page, mid)`. One `search` then serves both. For insert, the `Err` tells where the new key goes, and for lookup, the `Ok` tells where the key is.',
        { pg: 'nbtree\'s binary search is `_bt_binsrch` in `src/backend/access/nbtree/nbtsearch.c`. It works on the line pointer array, which is sorted by key, and also returns the place where a missing key would go, for inserts.' },
      ],
    },
    {
      type: 'task', id: 't-search', kind: 'build', title: 'Find a key with binary search',
      focus: 'src/access/node.rs',
      blocks: [
        'Add `node::search(page, target: i32) -> Result<usize, usize>`: `Ok(i)` if cell i holds the target, `Err(i)` with the cell it would go in if it is missing. The same answers as `slice::binary_search`.',
        'Then use it in the tree:',
        { list: [
          '`BTree::insert` finds its position with `search`. `Ok` means a duplicate, `Err(i)` is the place to insert.',
          'New: `BTree::get(&mut self, key) -> Result<Option<RowId>, DbError>`, the place of the row with this key. An empty tree has no keys.',
        ] },
        'Read `tests/btree_search.rs`. One test fills a leaf with 409 keys.',
      ],
      newHere: [
        { name: '`Result<usize, usize>`', what: 'This `Result` holds a number in both `Ok` and `Err`. `Err` is no failure here and means "not found, and this is where it would go". `slice::binary_search` uses the same shape.' },
        { name: '`let Err(i) = node::search(&page, key) else { ... };`', what: 'This is `let ... else` with the `Err` pattern, as in lesson 4.1. If the search returns `Ok`, the `else` block runs and must leave the function.' },
        { name: '`.ok()` on a `Result`', what: '`.ok()` turns `Ok(x)` into `Some(x)` and `Err(_)` into `None`, dropping the error value.' },
        { name: '`for (i, &key) in keys.iter().enumerate()` in the tests', what: '`enumerate` pairs each key with its index. `&key` takes the `i32` out of the reference the iterator hands out.' },
        { name: '`(0..node::MAX_KEYS as i32).map(|k| k * 2)`', what: '`as` binds tighter than `..`, so the range is 0 up to 409 as `i32`. Each number is doubled: 0, 2, 4, up to 816.' },
      ],
      tests: SEARCH_TESTS,
      solution: SEARCH,
      why: [
        { name: 'Binary search over the cells',
          what: 'Each step looks at the middle cell and keeps the half that can hold the target.',
          why: '409 keys need at most 9 comparisons instead of up to 409. Every lookup and insert visits one node per level, so this runs on each of them.' },
        { name: '`search` returns `Result<usize, usize>`',
          what: 'Both answers carry a cell number.',
          why: 'An `Option` would lose the insert position when the key is missing. Insert needs that position, and lookup needs the found cell, so one function serves both. It matches the shape of `slice::binary_search`.' },
        { name: '`low..high` as a half-open range',
          what: '`high` starts at `key_count`, one past the last cell, and the loop runs `while low < high`.',
          why: 'With the end excluded, an empty range is `low == high`, and `low` is the insert position when the loop ends. `high = mid` and `low = mid + 1` always shrink the range, so the loop cannot run forever.' },
        { name: '`(low + high) / 2`',
          what: 'This is the middle of the range, rounded down.',
          why: 'The sum can overflow when both numbers are close to the largest `usize`. Here both are at most 409, so the plain form is safe and easy to read.' },
        { name: 'The parameter is named `target`',
          what: 'Inside `search`, `key(page, mid)` calls the function `key`.',
          why: 'A parameter named `key` would shadow the function, and `key(page, mid)` would then try to call an `i32`.' },
        { name: '`let Err(i) = ... else` in `insert`',
          what: '`Ok` means the key exists, so the `else` returns `DuplicateKey`.',
          why: 'The normal path, a missing key, binds `i` and continues at the left edge. A `match` with two arms would indent the rest of the function.' },
        { name: '`get` returns `Result<Option<RowId>, DbError>`',
          what: 'It gives an error if reading the page fails, `None` if the key is missing, and `Some(place)` if found.',
          why: 'A missing key is a normal answer, so it is an `Option` and not an error. Reading can still fail, so the whole is a `Result`.' },
        { name: '`.ok().map(|i| node::value(&page, i))`',
          what: 'It turns the search result into the row\'s place, or `None`.',
          why: 'It reads as one line, where found becomes a place and missing becomes `None`. A `match` with `Ok(i) => Some(...)` and `Err(_) => None` would say the same in four lines.' },
      ],
      hints: [
        'Keep the target inside `low..high`. Start with `low = 0` and `high = key_count(page)`, and loop `while low < high`.',
        'Name the argument `target`. A parameter called `key` would hide the function `key(page, i)` inside `search`.',
        { code: rs`
let mid = (low + high) / 2;
let found = key(page, mid);
if found == target {
    return Ok(mid);
} else if found < target {
    low = mid + 1; // the target is to the right of mid
} else {
    high = mid; // the target is to the left of mid
}` },
        { code: rs`
let mut page = self.read(ROOT)?;
let Err(i) = node::search(&page, key) else {
    return Err(DbError::DuplicateKey(key));
};` },
        '`get` reads the root and turns the search into an `Option`: `node::search(&page, key).ok().map(|i| node::value(&page, i))`. `ok()` turns `Ok(i)` into `Some(i)` and `Err(_)` into `None`.',
      ],
      after: [
        'You have a sorted leaf that finds any of 409 keys in at most 9 comparisons. The 410th key has nowhere to go yet. In the next lesson a full leaf splits in two, a root grows above the halves, and the table starts using the tree.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-why', q: 'Why does a B-tree need fewer page reads than a binary search tree?', a: 'A B-tree node is a whole page holding hundreds of keys, so each level multiplies the capacity by hundreds: 3 levels hold tens of millions of keys. A binary tree node holds one key, so a million keys need about 20 levels, and each level can be a separate page read.' },
        { id: 'r-layout', q: 'Draw minipg\'s leaf page: what is at byte 0, bytes 1..3, and in each cell?', draw: true, a: 'Byte 0: the node type (1 = leaf). Bytes 1..3: the key count, u16 little-endian. Then 10-byte cells from byte 3, sorted by key: key i32, heap page u32, slot u16. Cell i starts at 3 + 10i. 409 cells fit, 3 bytes are unused.' },
        { id: 'r-cursor', q: 'What does a cursor hold, and why does the B-tree need it?', a: 'Its position in the scan: the next page to read, the rows of the page read last, and the next slot. next_row hands out each row with its RowId (page, slot). The B-tree stores that RowId next to each key, so it needs to know where every row lives.' },
        { id: 'r-binary', q: 'What does node::search return for a key that is missing, and what is that used for?', a: 'Err(i), where i is the cell the key would go in to keep the keys sorted. Insert puts the new cell there. Ok(i) means cell i holds the key: a duplicate for insert, the answer for get.' },
      ],
    },
  ],
};
