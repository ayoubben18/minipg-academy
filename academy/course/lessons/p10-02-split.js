const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// t-split
const SPLIT = {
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

/// Splits a node in two. The upper half of left's cells moves into right, which becomes
/// a node of the same type; left keeps the lower half. Returns right's first key,
/// the separator: every key in left is smaller, every key in right is the same or bigger.
pub fn split(left: &mut Page, right: &mut Page) -> i32 {
    let count = key_count(left);
    let mid = count / 2;
    right.fill(0);
    right[0] = left[0];
    let moved = cell_offset(mid)..cell_offset(count);
    right[HEADER_SIZE..HEADER_SIZE + moved.len()].copy_from_slice(&left[moved.clone()]);
    set_key_count(right, count - mid);
    left[moved].fill(0);
    set_key_count(left, mid);
    key(right, 0)
}
`,
};
const SPLIT_TESTS = {
  'tests/btree_split.rs': rs`
// p10-02 step 1: a full node splits in two, and the first key of the new node separates them.
use minipg::access::node;
use minipg::storage::page::RowId;
use minipg::storage::pager::PAGE_SIZE;

/// A leaf holding these keys; key k points at page 0, slot k.
fn leaf(keys: &[i32]) -> [u8; PAGE_SIZE] {
    let mut page = [0u8; PAGE_SIZE];
    node::init_leaf(&mut page);
    for (i, &key) in keys.iter().enumerate() {
        node::insert_cell(&mut page, i, key, RowId { page: 0, slot: key as usize });
    }
    page
}

#[test]
fn the_upper_half_moves_to_the_new_node() {
    let mut left = leaf(&[10, 20, 30, 40, 50]);
    let mut right = [0xAAu8; PAGE_SIZE]; // old bytes that must go
    let separator = node::split(&mut left, &mut right);
    assert_eq!(node::keys(&left), vec![10, 20], "5 keys: the left node keeps the first 5 / 2 = 2");
    assert_eq!(node::keys(&right), vec![30, 40, 50], "the right node gets the other 3");
    assert_eq!(separator, 30, "the separator is the first key of the right node");
}

#[test]
fn values_move_with_their_keys() {
    let mut left = leaf(&[1, 2, 3, 4]);
    let mut right = [0u8; PAGE_SIZE];
    node::split(&mut left, &mut right);
    assert_eq!(node::value(&right, 0), RowId { page: 0, slot: 3 }, "key 3 still points at slot 3 after the move");
    assert_eq!(node::value(&left, 1), RowId { page: 0, slot: 2 }, "key 2 stayed where it was");
}

#[test]
fn the_new_node_has_the_same_type() {
    let mut left = leaf(&[1, 2, 3, 4]);
    let mut right = [0xAAu8; PAGE_SIZE];
    node::split(&mut left, &mut right);
    assert_eq!(right[0], node::LEAF, "splitting a leaf makes another leaf");
    assert!(right[node::cell_offset(2)..].iter().all(|&b| b == 0), "after its 2 cells, the new node is all zeros");
}

#[test]
fn the_old_node_forgets_the_moved_cells() {
    let mut left = leaf(&[1, 2, 3, 4]);
    let mut right = [0u8; PAGE_SIZE];
    node::split(&mut left, &mut right);
    assert!(left[node::cell_offset(2)..].iter().all(|&b| b == 0), "the bytes of the moved cells are zeroed in the old node");
}
`,
};

// t-internal
const INTERNAL = {
  'src/access/node.rs': rs`
//! A B-tree node: how keys sit inside one page of the index.
//!
//!   byte 0         node type: 1 = leaf, 2 = internal
//!   bytes 1..3     key count, u16 little-endian
//!   bytes 3..13    cell 0
//!   bytes 13..23   cell 1
//!   ...            409 cells in all, then 3 unused bytes
//!
//! A cell is 10 bytes: the key (i32), then where its row lives in the heap:
//! the page (u32) and the slot (u16), all little-endian.
//! An internal node uses the same cells: the page is a child node and the slot is 0.

use crate::error::DbError;
use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The type byte of a leaf node.
pub const LEAF: u8 = 1;
/// The type byte of an internal node.
pub const INTERNAL: u8 = 2;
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

/// Turns the page into an empty internal node.
pub fn init_internal(page: &mut Page) {
    page.fill(0);
    page[0] = INTERNAL;
}

/// The two kinds of node.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum NodeKind {
    Leaf,
    Internal,
}

/// What kind of node the page holds. Any other type byte means the page is damaged.
pub fn kind(page: &Page) -> Result<NodeKind, DbError> {
    match page[0] {
        LEAF => Ok(NodeKind::Leaf),
        INTERNAL => Ok(NodeKind::Internal),
        other => Err(DbError::Corrupt(format!("index page has unknown node type {other}"))),
    }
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

/// Splits a node in two. The upper half of left's cells moves into right, which becomes
/// a node of the same type; left keeps the lower half. Returns right's first key,
/// the separator: every key in left is smaller, every key in right is the same or bigger.
pub fn split(left: &mut Page, right: &mut Page) -> i32 {
    let count = key_count(left);
    let mid = count / 2;
    right.fill(0);
    right[0] = left[0];
    let moved = cell_offset(mid)..cell_offset(count);
    right[HEADER_SIZE..HEADER_SIZE + moved.len()].copy_from_slice(&left[moved.clone()]);
    set_key_count(right, count - mid);
    left[moved].fill(0);
    set_key_count(left, mid);
    key(right, 0)
}

/// The child page in cell i of an internal node.
pub fn child(page: &Page, i: usize) -> usize {
    value(page, i).page
}

/// Puts a key and a child page at position i of an internal node.
/// Returns false, and changes nothing, if the node is full.
pub fn insert_child(page: &mut Page, i: usize, key: i32, child: usize) -> bool {
    insert_cell(page, i, key, RowId { page: child, slot: 0 })
}

/// The cell of an internal node whose child may hold the target: the last cell
/// whose key is not bigger than the target. Keys smaller than every key go to cell 0.
pub fn find_child(page: &Page, target: i32) -> usize {
    match search(page, target) {
        Ok(i) => i,
        Err(0) => 0,
        Err(i) => i - 1,
    }
}
`,
};
const INTERNAL_TESTS = {
  'tests/btree_internal.rs': rs`
// p10-02 step 2: an internal node holds keys and child page numbers, and says which child to follow.
use minipg::access::node::{self, NodeKind};
use minipg::error::DbError;
use minipg::storage::pager::PAGE_SIZE;

/// An internal node with cells (0, page 1), (20, page 2), (40, page 3).
fn internal() -> [u8; PAGE_SIZE] {
    let mut page = [0u8; PAGE_SIZE];
    node::init_internal(&mut page);
    node::insert_child(&mut page, 0, 0, 1);
    node::insert_child(&mut page, 1, 20, 2);
    node::insert_child(&mut page, 2, 40, 3);
    page
}

#[test]
fn an_internal_node_has_type_2() {
    let page = internal();
    assert_eq!(node::INTERNAL, 2, "the type byte of an internal node is 2");
    assert_eq!(page[0], 2, "init_internal writes type 2 into byte 0");
    assert_eq!(node::kind(&page).expect("type 2 is known"), NodeKind::Internal, "kind reads type 2 as Internal");
}

#[test]
fn a_child_page_is_stored_like_a_heap_page() {
    let page = internal();
    assert_eq!(node::keys(&page), vec![0, 20, 40], "the keys, in order");
    assert_eq!(node::child(&page, 1), 2, "cell 1 points at page 2");
    assert_eq!(page[17..21], 2u32.to_le_bytes(), "the child is a u32 in bytes 4..8 of the cell, where a leaf keeps the heap page");
}

#[test]
fn find_child_picks_the_last_key_not_bigger_than_the_target() {
    let page = internal();
    assert_eq!(node::find_child(&page, 5), 0, "5 is under 20: cell 0");
    assert_eq!(node::find_child(&page, 20), 1, "20 itself goes right, to cell 1");
    assert_eq!(node::find_child(&page, 39), 1, "39 is in 20..40: cell 1");
    assert_eq!(node::find_child(&page, 40), 2, "40 goes to cell 2");
    assert_eq!(node::find_child(&page, 1000), 2, "everything from 40 up: cell 2");
}

#[test]
fn keys_below_the_first_key_go_to_the_first_child() {
    let page = internal();
    assert_eq!(node::find_child(&page, -50), 0, "cell 0 takes every key smaller than cell 1's, even below its own key");
}

#[test]
fn an_unknown_type_byte_is_corrupt() {
    let page = [0u8; PAGE_SIZE];
    let err = node::kind(&page).expect_err("type 0 is not a node");
    assert!(matches!(err, DbError::Corrupt(_)), "expected DbError::Corrupt, got {err:?}");
}
`,
};

// t-descend
const DESCEND = {
  'src/access/btree.rs': rs`
//! The B-tree index: keys in sorted order, each with the place of its row in the heap.
//! The root is always page 0. Internal nodes point down to children; leaves hold the keys.

use crate::access::node::{self, NodeKind};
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
        let (page_no, mut page) = self.find_leaf(key)?;
        let Err(i) = node::search(&page, key) else {
            return Err(DbError::DuplicateKey(key));
        };
        if !node::insert_cell(&mut page, i, key, row) {
            return Err(DbError::Corrupt("index page is full".to_string()));
        }
        self.write(page_no, &page)
    }

    /// The place of the row with this key, if the key is in the tree.
    pub fn get(&mut self, key: i32) -> Result<Option<RowId>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(None);
        }
        let (_, leaf) = self.find_leaf(key)?;
        Ok(node::search(&leaf, key).ok().map(|i| node::value(&leaf, i)))
    }

    /// The leaf that may hold the key, and its page number: start at the root
    /// and follow the right child down until you reach a leaf.
    fn find_leaf(&mut self, key: i32) -> Result<(usize, Page), DbError> {
        let mut page_no = ROOT;
        let mut page = self.read(page_no)?;
        while node::kind(&page)? == NodeKind::Internal {
            page_no = node::child(&page, node::find_child(&page, key));
            page = self.read(page_no)?;
        }
        Ok((page_no, page))
    }

    /// Every key in the tree, in order.
    pub fn keys(&mut self) -> Result<Vec<i32>, DbError> {
        let mut keys = Vec::new();
        if self.pool.page_count() > 0 {
            self.collect_keys(ROOT, &mut keys)?;
        }
        Ok(keys)
    }

    /// Adds the keys under one node to keys, children from left to right.
    fn collect_keys(&mut self, page_no: usize, keys: &mut Vec<i32>) -> Result<(), DbError> {
        let page = self.read(page_no)?;
        match node::kind(&page)? {
            NodeKind::Leaf => keys.extend(node::keys(&page)),
            NodeKind::Internal => {
                for i in 0..node::key_count(&page) {
                    self.collect_keys(node::child(&page, i), keys)?;
                }
            }
        }
        Ok(())
    }

    /// How many levels the tree has: 0 when empty, 1 for a lone leaf.
    pub fn height(&mut self) -> Result<usize, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(0);
        }
        let mut height = 1;
        let mut page = self.read(ROOT)?;
        while node::kind(&page)? == NodeKind::Internal {
            page = self.read(node::child(&page, 0))?;
            height += 1;
        }
        Ok(height)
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
};
const DESCEND_TESTS = {
  'tests/btree_descend.rs': rs`
// p10-02 step 3: search walks down from the root through internal nodes to a leaf.
use minipg::access::btree::BTree;
use minipg::access::node;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::page::RowId;
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// Key k points at heap page 0, slot k.
fn at(key: i32) -> RowId {
    RowId { page: 0, slot: key as usize }
}

/// A tree of height 2, built by hand:
///   page 0, the root:  (5, page 1) (20, page 2)
///   page 1, a leaf:    5 10
///   page 2, a leaf:    20 30
fn two_level_tree() -> BTree {
    let mut root = [0u8; PAGE_SIZE];
    node::init_internal(&mut root);
    node::insert_child(&mut root, 0, 5, 1);
    node::insert_child(&mut root, 1, 20, 2);
    let mut pager = Pager::memory();
    pager.write_page(0, &root).expect("page 0 should be written");
    for (page_no, keys) in [(1, [5, 10]), (2, [20, 30])] {
        let mut leaf = [0u8; PAGE_SIZE];
        node::init_leaf(&mut leaf);
        for (i, key) in keys.into_iter().enumerate() {
            node::insert_cell(&mut leaf, i, key, at(key));
        }
        pager.write_page(page_no, &leaf).expect("a leaf page should be written");
    }
    BTree::new(BufferPool::new(pager, 8))
}

#[test]
fn get_follows_the_root_to_the_right_leaf() {
    let mut tree = two_level_tree();
    assert_eq!(tree.get(10).expect("get should work"), Some(at(10)), "10 is in the left leaf, page 1");
    assert_eq!(tree.get(30).expect("get should work"), Some(at(30)), "30 is in the right leaf, page 2");
    assert_eq!(tree.get(15).expect("get should work"), None, "15 would be in page 1, but it is not there");
}

#[test]
fn keys_visits_the_leaves_from_left_to_right() {
    let mut tree = two_level_tree();
    assert_eq!(tree.keys().expect("keys should work"), vec![5, 10, 20, 30], "the left leaf's keys, then the right leaf's");
}

#[test]
fn height_counts_the_levels() {
    assert_eq!(two_level_tree().height().expect("height should work"), 2, "a root and one level of leaves");
    let mut empty = BTree::new(BufferPool::new(Pager::memory(), 8));
    assert_eq!(empty.height().expect("height should work"), 0, "an empty tree has no levels");
    empty.insert(1, at(1)).expect("the insert should work");
    assert_eq!(empty.height().expect("height should work"), 1, "a single leaf is one level");
}

#[test]
fn insert_goes_down_to_the_right_leaf() {
    let mut tree = two_level_tree();
    tree.insert(15, at(15)).expect("15 should go into the left leaf");
    tree.insert(25, at(25)).expect("25 should go into the right leaf");
    assert_eq!(tree.keys().expect("keys should work"), vec![5, 10, 15, 20, 25, 30], "both keys landed in order");
    assert_eq!(tree.get(25).expect("get should work"), Some(at(25)), "and get finds them");
}
`,
};

// t-grow-root
const GROW_ROOT = {
  'src/access/btree.rs': rs`
//! The B-tree index: keys in sorted order, each with the place of its row in the heap.
//! The root is always page 0. Internal nodes point down to children; leaves hold the keys.

use crate::access::node::{self, NodeKind};
use crate::error::DbError;
use crate::storage::buffer_pool::BufferPool;
use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The root node always lives in page 0.
pub const ROOT: usize = 0;

/// A B-tree over its own pages. An empty tree has no pages at all.
pub struct BTree {
    pool: BufferPool,
    /// A node holding this many keys is full: the next insert splits it.
    max_keys: usize,
}

impl BTree {
    /// The tree stored in this pool's pages, with nodes as big as a page allows.
    pub fn new(pool: BufferPool) -> BTree {
        BTree::with_max_keys(pool, node::MAX_KEYS)
    }

    /// A tree whose nodes are full at max_keys keys (4 to node::MAX_KEYS).
    /// Tests use small numbers to make the tree grow after a few inserts.
    pub fn with_max_keys(pool: BufferPool, max_keys: usize) -> BTree {
        BTree { pool, max_keys: max_keys.clamp(4, node::MAX_KEYS) }
    }

    /// Adds a key and the place of its row. A key that is already there is refused.
    pub fn insert(&mut self, key: i32, row: RowId) -> Result<(), DbError> {
        if self.pool.page_count() == 0 {
            let mut leaf = [0u8; PAGE_SIZE];
            node::init_leaf(&mut leaf);
            self.append(&leaf)?;
        }
        let (page_no, mut page) = self.find_leaf(key)?;
        if node::search(&page, key).is_ok() {
            return Err(DbError::DuplicateKey(key));
        }
        if node::key_count(&page) < self.max_keys {
            put(&mut page, key, row);
            return self.write(page_no, &page);
        }
        if page_no != ROOT {
            return Err(DbError::Corrupt("index page is full".to_string()));
        }
        // The root leaf is full: split it, put the key in its half, and grow a new root.
        let mut right = [0u8; PAGE_SIZE];
        let separator = node::split(&mut page, &mut right);
        if key < separator {
            put(&mut page, key, row);
        } else {
            put(&mut right, key, row);
        }
        let right_no = self.append(&right)?;
        self.write(ROOT, &page)?;
        self.grow_root(separator, right_no)
    }

    /// The root split into itself (left) and right_no. Its left half moves to a new page,
    /// and page 0 becomes an internal node over both halves: the tree is one level taller.
    fn grow_root(&mut self, separator: i32, right_no: usize) -> Result<(), DbError> {
        let left = self.read(ROOT)?;
        let left_no = self.append(&left)?;
        let mut root = [0u8; PAGE_SIZE];
        node::init_internal(&mut root);
        node::insert_child(&mut root, 0, i32::MIN, left_no); // minus infinity: every key smaller than separator
        node::insert_child(&mut root, 1, separator, right_no);
        self.write(ROOT, &root)
    }

    /// The place of the row with this key, if the key is in the tree.
    pub fn get(&mut self, key: i32) -> Result<Option<RowId>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(None);
        }
        let (_, leaf) = self.find_leaf(key)?;
        Ok(node::search(&leaf, key).ok().map(|i| node::value(&leaf, i)))
    }

    /// The leaf that may hold the key, and its page number: start at the root
    /// and follow the right child down until you reach a leaf.
    fn find_leaf(&mut self, key: i32) -> Result<(usize, Page), DbError> {
        let mut page_no = ROOT;
        let mut page = self.read(page_no)?;
        while node::kind(&page)? == NodeKind::Internal {
            page_no = node::child(&page, node::find_child(&page, key));
            page = self.read(page_no)?;
        }
        Ok((page_no, page))
    }

    /// Every key in the tree, in order.
    pub fn keys(&mut self) -> Result<Vec<i32>, DbError> {
        let mut keys = Vec::new();
        if self.pool.page_count() > 0 {
            self.collect_keys(ROOT, &mut keys)?;
        }
        Ok(keys)
    }

    /// Adds the keys under one node to keys, children from left to right.
    fn collect_keys(&mut self, page_no: usize, keys: &mut Vec<i32>) -> Result<(), DbError> {
        let page = self.read(page_no)?;
        match node::kind(&page)? {
            NodeKind::Leaf => keys.extend(node::keys(&page)),
            NodeKind::Internal => {
                for i in 0..node::key_count(&page) {
                    self.collect_keys(node::child(&page, i), keys)?;
                }
            }
        }
        Ok(())
    }

    /// How many levels the tree has: 0 when empty, 1 for a lone leaf.
    pub fn height(&mut self) -> Result<usize, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(0);
        }
        let mut height = 1;
        let mut page = self.read(ROOT)?;
        while node::kind(&page)? == NodeKind::Internal {
            page = self.read(node::child(&page, 0))?;
            height += 1;
        }
        Ok(height)
    }

    /// A copy of a page: fetch it, copy its bytes, unpin it.
    fn read(&mut self, page_no: usize) -> Result<Page, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let page = *self.pool.page(frame);
        self.pool.unpin(frame);
        Ok(page)
    }

    /// Adds a page with these bytes at the end of the index, and returns its number.
    fn append(&mut self, page: &Page) -> Result<usize, DbError> {
        let page_no = self.pool.page_count();
        let frame = self.pool.new_page()?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(page_no)
    }

    /// Replaces a page's bytes in the pool. The pool marks it dirty.
    fn write(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(())
    }
}

/// Puts a cell into a node that has room, at the place that keeps the keys sorted.
fn put(page: &mut Page, key: i32, row: RowId) {
    let i = match node::search(page, key) {
        Ok(i) | Err(i) => i,
    };
    node::insert_cell(page, i, key, row);
}
`,
};
const GROW_ROOT_TESTS = {
  'tests/btree_grow.rs': rs`
// p10-02 step 4: when the root leaf is full, it splits and a new root grows above it.
use minipg::access::btree::BTree;
use minipg::access::node;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::page::RowId;
use minipg::storage::pager::Pager;

fn at(key: i32) -> RowId {
    RowId { page: 0, slot: key as usize }
}

/// A tree whose nodes are full at 4 keys.
fn small_tree() -> BTree {
    BTree::with_max_keys(BufferPool::new(Pager::memory(), 8), 4)
}

#[test]
fn four_keys_fit_in_the_root_leaf() {
    let mut tree = small_tree();
    for key in [1, 2, 3, 4] {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    assert_eq!(tree.height().expect("height should work"), 1, "4 keys fit in one leaf");
}

#[test]
fn the_fifth_key_splits_the_root() {
    let mut tree = small_tree();
    for key in [1, 2, 3, 4, 5] {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    assert_eq!(tree.height().expect("height should work"), 2, "the full root split: a new root above two leaves");
    assert_eq!(tree.keys().expect("keys should work"), vec![1, 2, 3, 4, 5], "no key was lost in the split");
    for key in 1..=5 {
        assert_eq!(tree.get(key).expect("get should work"), Some(at(key)), "key {key} is found through the new root");
    }
}

#[test]
fn a_key_smaller_than_the_separator_goes_left() {
    let mut tree = small_tree();
    for key in [10, 20, 30, 40, 5] {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    assert_eq!(tree.keys().expect("keys should work"), vec![5, 10, 20, 30, 40], "5 went into the left half");
    assert_eq!(tree.get(5).expect("get should work"), Some(at(5)), "and get finds it there");
}

#[test]
fn a_real_leaf_splits_at_410_keys() {
    let mut tree = BTree::new(BufferPool::new(Pager::memory(), 8));
    for key in 0..node::MAX_KEYS as i32 {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    assert_eq!(tree.height().expect("height should work"), 1, "409 keys fill one page");
    tree.insert(409, at(409)).expect("the 410th key should go in");
    assert_eq!(tree.height().expect("height should work"), 2, "the 410th key splits the root");
    assert_eq!(tree.get(200).expect("get should work"), Some(at(200)), "keys are still found");
}
`,
};

// t-grow-all
const GROW_ALL = {
  'src/access/btree.rs': rs`
//! The B-tree index: keys in sorted order, each with the place of its row in the heap.
//! The root is always page 0. Internal nodes point down to children; leaves hold the keys.

use crate::access::node::{self, NodeKind};
use crate::error::DbError;
use crate::storage::buffer_pool::BufferPool;
use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The root node always lives in page 0.
pub const ROOT: usize = 0;

/// A B-tree over its own pages. An empty tree has no pages at all.
pub struct BTree {
    pool: BufferPool,
    /// A node holding this many keys is full: the next insert splits it.
    max_keys: usize,
}

impl BTree {
    /// The tree stored in this pool's pages, with nodes as big as a page allows.
    pub fn new(pool: BufferPool) -> BTree {
        BTree::with_max_keys(pool, node::MAX_KEYS)
    }

    /// A tree whose nodes are full at max_keys keys (4 to node::MAX_KEYS).
    /// Tests use small numbers to make the tree grow after a few inserts.
    pub fn with_max_keys(pool: BufferPool, max_keys: usize) -> BTree {
        BTree { pool, max_keys: max_keys.clamp(4, node::MAX_KEYS) }
    }

    /// Adds a key and the place of its row. A key that is already there is refused.
    pub fn insert(&mut self, key: i32, row: RowId) -> Result<(), DbError> {
        if self.pool.page_count() == 0 {
            let mut leaf = [0u8; PAGE_SIZE];
            node::init_leaf(&mut leaf);
            self.append(&leaf)?;
        }
        if let Some((separator, right_no)) = self.insert_into(ROOT, key, row)? {
            self.grow_root(separator, right_no)?;
        }
        Ok(())
    }

    /// Inserts into the subtree under page_no. If its top node had to split,
    /// returns the separator and the new right node, for the parent to add.
    fn insert_into(&mut self, page_no: usize, key: i32, row: RowId) -> Result<Option<(i32, usize)>, DbError> {
        let page = self.read(page_no)?;
        match node::kind(&page)? {
            NodeKind::Leaf => {
                if node::search(&page, key).is_ok() {
                    return Err(DbError::DuplicateKey(key));
                }
                self.add_cell(page_no, page, key, row)
            }
            NodeKind::Internal => {
                let child = node::child(&page, node::find_child(&page, key));
                match self.insert_into(child, key, row)? {
                    None => Ok(None),
                    // The child split: this node gets a cell for the new right child.
                    Some((separator, right_no)) => {
                        self.add_cell(page_no, page, separator, RowId { page: right_no, slot: 0 })
                    }
                }
            }
        }
    }

    /// Adds a cell to the node in page_no (page holds its bytes). A full node splits first;
    /// then the separator and the new right node are returned for the parent.
    fn add_cell(&mut self, page_no: usize, mut page: Page, key: i32, row: RowId) -> Result<Option<(i32, usize)>, DbError> {
        if node::key_count(&page) < self.max_keys {
            put(&mut page, key, row);
            self.write(page_no, &page)?;
            return Ok(None);
        }
        let mut right = [0u8; PAGE_SIZE];
        let separator = node::split(&mut page, &mut right);
        if key < separator {
            put(&mut page, key, row);
        } else {
            put(&mut right, key, row);
        }
        let right_no = self.append(&right)?;
        self.write(page_no, &page)?;
        Ok(Some((separator, right_no)))
    }

    /// The root split into itself (left) and right_no. Its left half moves to a new page,
    /// and page 0 becomes an internal node over both halves: the tree is one level taller.
    fn grow_root(&mut self, separator: i32, right_no: usize) -> Result<(), DbError> {
        let left = self.read(ROOT)?;
        let left_no = self.append(&left)?;
        let mut root = [0u8; PAGE_SIZE];
        node::init_internal(&mut root);
        node::insert_child(&mut root, 0, i32::MIN, left_no); // minus infinity: every key smaller than separator
        node::insert_child(&mut root, 1, separator, right_no);
        self.write(ROOT, &root)
    }

    /// The place of the row with this key, if the key is in the tree.
    pub fn get(&mut self, key: i32) -> Result<Option<RowId>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(None);
        }
        let (_, leaf) = self.find_leaf(key)?;
        Ok(node::search(&leaf, key).ok().map(|i| node::value(&leaf, i)))
    }

    /// The leaf that may hold the key, and its page number: start at the root
    /// and follow the right child down until you reach a leaf.
    fn find_leaf(&mut self, key: i32) -> Result<(usize, Page), DbError> {
        let mut page_no = ROOT;
        let mut page = self.read(page_no)?;
        while node::kind(&page)? == NodeKind::Internal {
            page_no = node::child(&page, node::find_child(&page, key));
            page = self.read(page_no)?;
        }
        Ok((page_no, page))
    }

    /// Every key in the tree, in order.
    pub fn keys(&mut self) -> Result<Vec<i32>, DbError> {
        let mut keys = Vec::new();
        if self.pool.page_count() > 0 {
            self.collect_keys(ROOT, &mut keys)?;
        }
        Ok(keys)
    }

    /// Adds the keys under one node to keys, children from left to right.
    fn collect_keys(&mut self, page_no: usize, keys: &mut Vec<i32>) -> Result<(), DbError> {
        let page = self.read(page_no)?;
        match node::kind(&page)? {
            NodeKind::Leaf => keys.extend(node::keys(&page)),
            NodeKind::Internal => {
                for i in 0..node::key_count(&page) {
                    self.collect_keys(node::child(&page, i), keys)?;
                }
            }
        }
        Ok(())
    }

    /// How many levels the tree has: 0 when empty, 1 for a lone leaf.
    pub fn height(&mut self) -> Result<usize, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(0);
        }
        let mut height = 1;
        let mut page = self.read(ROOT)?;
        while node::kind(&page)? == NodeKind::Internal {
            page = self.read(node::child(&page, 0))?;
            height += 1;
        }
        Ok(height)
    }

    /// A copy of a page: fetch it, copy its bytes, unpin it.
    fn read(&mut self, page_no: usize) -> Result<Page, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let page = *self.pool.page(frame);
        self.pool.unpin(frame);
        Ok(page)
    }

    /// Adds a page with these bytes at the end of the index, and returns its number.
    fn append(&mut self, page: &Page) -> Result<usize, DbError> {
        let page_no = self.pool.page_count();
        let frame = self.pool.new_page()?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(page_no)
    }

    /// Replaces a page's bytes in the pool. The pool marks it dirty.
    fn write(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(())
    }
}

/// Puts a cell into a node that has room, at the place that keeps the keys sorted.
fn put(page: &mut Page, key: i32, row: RowId) {
    let i = match node::search(page, key) {
        Ok(i) | Err(i) => i,
    };
    node::insert_cell(page, i, key, row);
}
`,
};
const GROW_ALL_TESTS = {
  'tests/btree_split_any.rs': rs`
// p10-02 step 5: any full node splits, internal nodes too, and the tree keeps growing.
use minipg::access::btree::BTree;
use minipg::error::DbError;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::page::RowId;
use minipg::storage::pager::Pager;

fn at(key: i32) -> RowId {
    RowId { page: (key / 14) as usize, slot: (key % 14) as usize }
}

/// The numbers 1..=n in a mixed-up but fixed order: 37 and 101 share no factor,
/// so k * 37 % 101 visits every number from 1 to 100 once.
fn mixed(n: i32) -> Vec<i32> {
    (1..=n).map(|k| k * 37 % 101).collect()
}

#[test]
fn a_full_leaf_under_the_root_splits() {
    let mut tree = BTree::with_max_keys(BufferPool::new(Pager::memory(), 8), 4);
    for key in 1..=7 {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    // 5 split the root: [1 2] [3 4 5]. 6 filled the right leaf, 7 split it: [3 4] [5 6 7].
    assert_eq!(tree.height().expect("height should work"), 2, "the right leaf split, and the root took its separator");
    assert_eq!(tree.keys().expect("keys should work"), (1..=7).collect::<Vec<i32>>(), "every key is still there, in order");
}

#[test]
fn a_hundred_keys_make_a_tall_tree() {
    let mut tree = BTree::with_max_keys(BufferPool::new(Pager::memory(), 8), 4);
    for key in mixed(100) {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    assert!(tree.height().expect("height should work") >= 3, "with at most 4 keys per node, 100 keys need at least 3 levels");
    assert_eq!(tree.keys().expect("keys should work"), (1..=100).collect::<Vec<i32>>(), "the keys come back sorted");
    for key in 1..=100 {
        assert_eq!(tree.get(key).expect("get should work"), Some(at(key)), "key {key} should be found");
    }
    assert_eq!(tree.get(0).expect("get should work"), None, "0 was never inserted");
}

#[test]
fn duplicates_are_found_in_any_leaf() {
    let mut tree = BTree::with_max_keys(BufferPool::new(Pager::memory(), 8), 4);
    for key in mixed(100) {
        tree.insert(key, at(key)).expect("each insert should work");
    }
    let err = tree.insert(58, at(1)).expect_err("58 is already in the tree");
    assert!(matches!(err, DbError::DuplicateKey(58)), "expected DbError::DuplicateKey(58), got {err:?}");
    assert_eq!(tree.keys().expect("keys should work").len(), 100, "the refused key was not added");
}

#[test]
fn a_tree_works_through_a_small_pool() {
    let mut tree = BTree::with_max_keys(BufferPool::new(Pager::memory(), 2), 4);
    for key in mixed(100) {
        tree.insert(key, at(key)).expect("each insert should work, even with 2 frames");
    }
    assert_eq!(tree.get(77).expect("get should work"), Some(at(77)), "pages evicted and read back still hold the keys");
}
`,
};

// t-index
const INDEX = {
  'src/access/btree.rs': rs`
//! The B-tree index: keys in sorted order, each with the place of its row in the heap.
//! The root is always page 0. Internal nodes point down to children; leaves hold the keys.

use crate::access::node::{self, NodeKind};
use crate::error::DbError;
use crate::storage::buffer_pool::BufferPool;
use crate::storage::page::RowId;
use crate::storage::pager::{PAGE_SIZE, Page};

/// The root node always lives in page 0.
pub const ROOT: usize = 0;

/// A B-tree over its own pages. An empty tree has no pages at all.
pub struct BTree {
    pool: BufferPool,
    /// A node holding this many keys is full: the next insert splits it.
    max_keys: usize,
}

impl BTree {
    /// The tree stored in this pool's pages, with nodes as big as a page allows.
    pub fn new(pool: BufferPool) -> BTree {
        BTree::with_max_keys(pool, node::MAX_KEYS)
    }

    /// A tree whose nodes are full at max_keys keys (4 to node::MAX_KEYS).
    /// Tests use small numbers to make the tree grow after a few inserts.
    pub fn with_max_keys(pool: BufferPool, max_keys: usize) -> BTree {
        BTree { pool, max_keys: max_keys.clamp(4, node::MAX_KEYS) }
    }

    /// Adds a key and the place of its row. A key that is already there is refused.
    pub fn insert(&mut self, key: i32, row: RowId) -> Result<(), DbError> {
        if self.pool.page_count() == 0 {
            let mut leaf = [0u8; PAGE_SIZE];
            node::init_leaf(&mut leaf);
            self.append(&leaf)?;
        }
        if let Some((separator, right_no)) = self.insert_into(ROOT, key, row)? {
            self.grow_root(separator, right_no)?;
        }
        Ok(())
    }

    /// Inserts into the subtree under page_no. If its top node had to split,
    /// returns the separator and the new right node, for the parent to add.
    fn insert_into(&mut self, page_no: usize, key: i32, row: RowId) -> Result<Option<(i32, usize)>, DbError> {
        let page = self.read(page_no)?;
        match node::kind(&page)? {
            NodeKind::Leaf => {
                if node::search(&page, key).is_ok() {
                    return Err(DbError::DuplicateKey(key));
                }
                self.add_cell(page_no, page, key, row)
            }
            NodeKind::Internal => {
                let child = node::child(&page, node::find_child(&page, key));
                match self.insert_into(child, key, row)? {
                    None => Ok(None),
                    // The child split: this node gets a cell for the new right child.
                    Some((separator, right_no)) => {
                        self.add_cell(page_no, page, separator, RowId { page: right_no, slot: 0 })
                    }
                }
            }
        }
    }

    /// Adds a cell to the node in page_no (page holds its bytes). A full node splits first;
    /// then the separator and the new right node are returned for the parent.
    fn add_cell(&mut self, page_no: usize, mut page: Page, key: i32, row: RowId) -> Result<Option<(i32, usize)>, DbError> {
        if node::key_count(&page) < self.max_keys {
            put(&mut page, key, row);
            self.write(page_no, &page)?;
            return Ok(None);
        }
        let mut right = [0u8; PAGE_SIZE];
        let separator = node::split(&mut page, &mut right);
        if key < separator {
            put(&mut page, key, row);
        } else {
            put(&mut right, key, row);
        }
        let right_no = self.append(&right)?;
        self.write(page_no, &page)?;
        Ok(Some((separator, right_no)))
    }

    /// The root split into itself (left) and right_no. Its left half moves to a new page,
    /// and page 0 becomes an internal node over both halves: the tree is one level taller.
    fn grow_root(&mut self, separator: i32, right_no: usize) -> Result<(), DbError> {
        let left = self.read(ROOT)?;
        let left_no = self.append(&left)?;
        let mut root = [0u8; PAGE_SIZE];
        node::init_internal(&mut root);
        node::insert_child(&mut root, 0, i32::MIN, left_no); // minus infinity: every key smaller than separator
        node::insert_child(&mut root, 1, separator, right_no);
        self.write(ROOT, &root)
    }

    /// The place of the row with this key, if the key is in the tree.
    pub fn get(&mut self, key: i32) -> Result<Option<RowId>, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(None);
        }
        let (_, leaf) = self.find_leaf(key)?;
        Ok(node::search(&leaf, key).ok().map(|i| node::value(&leaf, i)))
    }

    /// The leaf that may hold the key, and its page number: start at the root
    /// and follow the right child down until you reach a leaf.
    fn find_leaf(&mut self, key: i32) -> Result<(usize, Page), DbError> {
        let mut page_no = ROOT;
        let mut page = self.read(page_no)?;
        while node::kind(&page)? == NodeKind::Internal {
            page_no = node::child(&page, node::find_child(&page, key));
            page = self.read(page_no)?;
        }
        Ok((page_no, page))
    }

    /// Every key in the tree, in order.
    pub fn keys(&mut self) -> Result<Vec<i32>, DbError> {
        let mut keys = Vec::new();
        if self.pool.page_count() > 0 {
            self.collect_keys(ROOT, &mut keys)?;
        }
        Ok(keys)
    }

    /// Adds the keys under one node to keys, children from left to right.
    fn collect_keys(&mut self, page_no: usize, keys: &mut Vec<i32>) -> Result<(), DbError> {
        let page = self.read(page_no)?;
        match node::kind(&page)? {
            NodeKind::Leaf => keys.extend(node::keys(&page)),
            NodeKind::Internal => {
                for i in 0..node::key_count(&page) {
                    self.collect_keys(node::child(&page, i), keys)?;
                }
            }
        }
        Ok(())
    }

    /// How many levels the tree has: 0 when empty, 1 for a lone leaf.
    pub fn height(&mut self) -> Result<usize, DbError> {
        if self.pool.page_count() == 0 {
            return Ok(0);
        }
        let mut height = 1;
        let mut page = self.read(ROOT)?;
        while node::kind(&page)? == NodeKind::Internal {
            page = self.read(node::child(&page, 0))?;
            height += 1;
        }
        Ok(height)
    }

    /// Writes the index's changed pages to disk and waits until they are there.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.pool.flush_all()
    }

    /// A copy of a page: fetch it, copy its bytes, unpin it.
    fn read(&mut self, page_no: usize) -> Result<Page, DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        let page = *self.pool.page(frame);
        self.pool.unpin(frame);
        Ok(page)
    }

    /// Adds a page with these bytes at the end of the index, and returns its number.
    fn append(&mut self, page: &Page) -> Result<usize, DbError> {
        let page_no = self.pool.page_count();
        let frame = self.pool.new_page()?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(page_no)
    }

    /// Replaces a page's bytes in the pool. The pool marks it dirty.
    fn write(&mut self, page_no: usize, page: &Page) -> Result<(), DbError> {
        let frame = self.pool.fetch_page(page_no)?;
        *self.pool.page_mut(frame) = *page;
        self.pool.unpin(frame);
        Ok(())
    }
}

/// Puts a cell into a node that has room, at the place that keeps the keys sorted.
fn put(page: &mut Page, key: i32, row: RowId) {
    let i = match node::search(page, key) {
        Ok(i) | Err(i) => i,
    };
    node::insert_cell(page, i, key, row);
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
        Table::from_pager(Pager::memory(), DEFAULT_FRAMES)
    }

    /// The table stored in the file at path, and its index in the file at index_path(path).
    /// The files are created if they do not exist.
    pub fn open(path: &str) -> Result<Table, DbError> {
        Ok(Table::with_index(Pager::open(path)?, Pager::open(&index_path(path))?, DEFAULT_FRAMES))
    }

    /// The table on this pager, with a buffer pool of frames frames. Its index is in memory.
    pub fn from_pager(pager: Pager, frames: usize) -> Table {
        Table::with_index(pager, Pager::memory(), frames)
    }

    /// The table on one pager and its index on another, each with its own buffer pool.
    fn with_index(heap: Pager, index: Pager, frames: usize) -> Table {
        let index = BTree::new(BufferPool::new(index, DEFAULT_FRAMES));
        Table { pool: BufferPool::new(heap, frames), index }
    }

    /// Adds a row, if it obeys the table's rules: strings fit their columns,
    /// and no other row has the same id. The change is in the buffer pool;
    /// it reaches the disk when the page is flushed.
    pub fn insert(&mut self, row: Row) -> Result<(), DbError> {
        let bytes = row::serialize(&row)?; // checks the lengths
        if self.rows()?.iter().any(|existing| existing.id == row.id) {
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
            if slot < ROWS_PER_PAGE {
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
        let row = page::read_row(self.pool.page(frame), place.slot);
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
        let rows = page::rows(self.pool.page(frame));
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
const INDEX_TESTS = {
  'tests/table_index.rs': rs`
// p10-02 step 6: the table keeps a B-tree index on id, in its own file, and finds rows through it.
mod common;

use minipg::table::{self, Row, Table};

fn row(id: i32) -> Row {
    Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") }
}

#[test]
fn get_finds_a_row_by_id() {
    let mut table = Table::new();
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work");
    }
    assert_eq!(table.get(17).expect("get should work"), Some(row(17)), "row 17 is found through the index");
    assert_eq!(table.get(99).expect("get should work"), None, "there is no row 99");
}

#[test]
fn get_reads_one_heap_page() {
    let mut table = Table::new();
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
    let mut table = Table::open(&db).expect("the database should open");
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
    let mut table = Table::open(&db).expect("the database should open");
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    let mut table = Table::open(&db).expect("the database should open again");
    assert_eq!(table.get(20).expect("get should work"), Some(row(20)), "the index file still knows where row 20 is");
}
`,
};

// t-unique
const UNIQUE = {
  'src/table.rs': rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.
//! A B-tree index on id, in its own file, says where each row is.

use crate::access::btree::BTree;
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
            if slot < ROWS_PER_PAGE {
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
        let row = page::read_row(self.pool.page(frame), place.slot);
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
        let rows = page::rows(self.pool.page(frame));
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
const UNIQUE_TESTS = {
  'tests/buffer_evict.rs': rs`
// p9 step 4: when every frame is taken, the pool evicts the least recently used unpinned page.
// Updated in p10-02: from_pager may build the index from the heap, which can fail, so it returns a Result.
mod common;

use minipg::error::DbError;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};
use minipg::table::{Row, Table};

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
    let mut table = Table::from_pager(Pager::memory(), 1).expect("the table should open");
    for id in 1..=40 {
        table
            .insert(Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") })
            .expect("each insert should work, even with one frame");
    }
    let rows = table.rows().expect("the rows should decode");
    assert_eq!(rows.len(), 40, "3 pages through 1 frame: every row should still be there");
    assert_eq!(rows[39].id, 40, "in order");
}
`,
  'tests/table_pool.rs': rs`
// p9 step 3: the table reads and changes its pages through the buffer pool.
// Updated in p10-02: from_pager may build the index from the heap, which can fail, so it returns a Result.
mod common;

use minipg::storage::pager::Pager;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") }
}

#[test]
fn a_table_can_choose_its_pool_size() {
    let mut table = Table::from_pager(Pager::memory(), 8).expect("the table should open");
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
    let mut table = Table::from_pager(Pager::open(&path).expect("the file should open"), 8).expect("the table should open");
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    let rows = Table::open(&path).expect("the file should open again").rows().expect("the rows should decode");
    assert_eq!(rows.len(), 20, "every row should be in the file after flush");
}
`,
  'tests/table_unique.rs': rs`
// p10-02 step 7: the index checks for duplicate ids, and a missing index is built from the heap.
mod common;

use minipg::error::DbError;
use minipg::storage::pager::Pager;
use minipg::table::{self, Row, Table};

fn row(id: i32) -> Row {
    Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") }
}

#[test]
fn a_duplicate_check_reads_no_heap_pages() {
    let mut table = Table::new();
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
    let mut table = Table::open(&db).expect("the database should open");
    for id in 1..=30 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    std::fs::remove_file(table::index_path(&db)).expect("the index file should exist");

    let mut table = Table::open(&db).expect("the database should open without its index");
    assert_eq!(table.get(25).expect("get should work"), Some(row(25)), "the new index knows row 25");
    assert!(table.insert(row(7)).is_err(), "the new index knows id 7 is taken");
}

#[test]
fn from_pager_indexes_the_rows_already_there() {
    let db = common::temp_db("index-from-pager");
    let mut table = Table::open(&db).expect("the database should open");
    table.insert(row(1)).expect("the insert should work");
    table.flush().expect("flush should work");
    drop(table);

    let pager = Pager::open(&db).expect("the file should open");
    let mut table = Table::from_pager(pager, 8).expect("the table should open");
    assert_eq!(table.get(1).expect("get should work"), Some(row(1)), "the memory index was built from the file's rows");
}
`,
};

// t-where
const WHERE = {
  'src/executor.rs': rs`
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
        Statement::SelectWhere { id } => Ok(QueryResult::Rows(table.get(id)?.into_iter().collect())),
    }
}
`,
  'src/parser.rs': rs`
//! The parser: turns the text of a statement into a value minipg can work with.

use crate::error::DbError;

/// A statement minipg understands. This is our syntax tree; it is tiny for now.
#[derive(Debug, PartialEq)]
pub enum Statement {
    /// select: show every row of the users table.
    Select,
    /// select where id = <n>: show the row with this id, found through the index.
    SelectWhere { id: i32 },
    /// insert <id> <name> <email>: add one row to the users table.
    Insert { id: i32, name: String, email: String },
}

/// Splits a statement into words. Any run of spaces or tabs separates two words.
/// The words are slices of the input: nothing is copied.
pub fn words(input: &str) -> Vec<&str> {
    input.split_whitespace().collect()
}

/// Parses one statement.
pub fn parse(input: &str) -> Result<Statement, DbError> {
    let words = words(input);
    let Some((keyword, rest)) = words.split_first() else {
        return Err(DbError::UnexpectedEnd);
    };
    if keyword.eq_ignore_ascii_case("select") {
        parse_select(rest)
    } else if keyword.eq_ignore_ascii_case("insert") {
        parse_insert(rest)
    } else {
        Err(DbError::SyntaxError(keyword.to_string()))
    }
}

/// select takes nothing after the keyword, or where id = <n>.
fn parse_select(rest: &[&str]) -> Result<Statement, DbError> {
    let Some((first, condition)) = rest.split_first() else {
        return Ok(Statement::Select);
    };
    if !first.eq_ignore_ascii_case("where") {
        return Err(DbError::SyntaxError(first.to_string()));
    }
    match condition {
        [column, ..] if !column.eq_ignore_ascii_case("id") => Err(DbError::SyntaxError(column.to_string())),
        [_, equals, ..] if *equals != "=" => Err(DbError::SyntaxError(equals.to_string())),
        [_, _, value] => Ok(Statement::SelectWhere { id: parse_integer(value)? }),
        [_, _, _, extra, ..] => Err(DbError::SyntaxError(extra.to_string())),
        _ => Err(DbError::UnexpectedEnd),
    }
}

/// insert takes exactly three values: id, name, email.
fn parse_insert(rest: &[&str]) -> Result<Statement, DbError> {
    match rest {
        [id, name, email] => Ok(Statement::Insert {
            id: parse_integer(id)?,
            name: name.to_string(),
            email: email.to_string(),
        }),
        [_, _, _, extra, ..] => Err(DbError::SyntaxError(extra.to_string())),
        _ => Err(DbError::UnexpectedEnd),
    }
}

fn parse_integer(word: &str) -> Result<i32, DbError> {
    word.parse()
        .map_err(|_| DbError::InvalidInteger(word.to_string()))
}
`,
};
const WHERE_TESTS = {
  'tests/select_where.rs': rs`
// p10-02 step 8: select where id = n finds one row through the index.
mod common;

use minipg::parser::{self, Statement};
use minipg::storage::buffer_pool::DEFAULT_FRAMES;

fn error_for(input: &str) -> String {
    parser::parse(input).expect_err("this input should be an error").to_string()
}

#[test]
fn select_where_id_parses() {
    assert_eq!(parser::parse("select where id = 5").expect("this should parse"), Statement::SelectWhere { id: 5 }, "select where id = 5 gives SelectWhere {{ id: 5 }}");
    assert_eq!(parser::parse("SELECT WHERE ID = -2").expect("this should parse"), Statement::SelectWhere { id: -2 }, "keywords and the column name ignore case");
}

#[test]
fn a_bad_condition_is_a_syntax_error() {
    assert_eq!(error_for("select where"), "syntax error at end of input", "the condition is missing");
    assert_eq!(error_for("select where name = bob"), "syntax error at or near \"name\"", "only id can be searched");
    assert_eq!(error_for("select where id 5"), "syntax error at or near \"5\"", "the = is missing");
    assert_eq!(error_for("select where id = 5 6"), "syntax error at or near \"6\"", "one value only");
    assert_eq!(error_for("select where id = five"), "invalid input syntax for type integer: \"five\"", "the id must be an integer");
}

#[test]
fn select_where_prints_one_row() {
    let out = common::run("insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect where id = 2\n");
    assert!(
        out.stdout.ends_with("minipg=>  id | name |      email      \n----+------+-----------------\n  2 | bob  | bob@example.com\n(1 row)\n\nminipg=> "),
        "only bob's row is shown, with columns sized to it. Got {:?}",
        out.stdout
    );
}

#[test]
fn a_missing_id_prints_no_rows() {
    let out = common::run("insert 1 alice alice@example.com\nselect where id = 9\n");
    assert!(out.stdout.ends_with("(0 rows)\n\nminipg=> "), "no row has id 9. Got {:?}", out.stdout);
}

#[test]
fn select_where_reads_one_heap_page() {
    let db = common::temp_db("where-stats");
    let mut input = String::new();
    for id in 1..=15 {
        input.push_str(&format!("insert {id} user{id} user{id}@example.com\n"));
    }
    common::run_with_args(&[&db], &input); // 2 heap pages, and an index file

    let out = common::run_with_args(&[&db], "select where id = 15\n\\stats\n");
    assert!(
        out.stdout.ends_with(&format!("minipg=> frames: {DEFAULT_FRAMES}\nhits: 0\nmisses: 1\nevictions: 0\nminipg=> ")),
        "the index points at page 1, so the heap pool reads 1 page, where select reads 2. Got {:?}",
        out.stdout
    );
}
`,
};

export default {
  goal: 'Make the B-tree grow by splitting full nodes and adding internal nodes. Then give the users table an index file, so duplicate checks and select where id = n read a few pages instead of the whole table.',
  sections: [
    {
      type: 'read', id: 'split', title: 'Splitting a full leaf',
      blocks: [
        'A leaf holds 409 keys. When key 410 arrives, the leaf **splits**: a new page takes the upper half of the cells, and the new key goes into whichever half it belongs to. Here is the same thing with a leaf that is full at 4 keys:',
        { svg: `<svg viewBox="0 0 640 270" role="img" aria-label="Before: leaf page 1 is full with keys 10 20 30 40, and key 25 arrives. Split: page 1 keeps 10 and 20, a new page 7 gets 30 and 40. The separator is 30, the first key of the new page. 25 is smaller than 30, so it goes into page 1, which now holds 10 20 25. The parent gets a new cell: 30 pointing at page 7">
  <text x="10" y="18" class="lbl">before: page 1 is full, and 25 arrives</text>
  <rect x="10" y="28" width="260" height="40" class="err"/><text x="22" y="53" class="mono">page 1: 10 20 30 40</text>
  <path class="arrow" d="M140 70 L140 110"/>
  <text x="150" y="96" class="lbl">split: the upper half moves to a new page</text>
  <rect x="10" y="112" width="200" height="40" class="box"/><text x="22" y="137" class="mono">page 1: 10 20 25</text>
  <rect x="260" y="112" width="200" height="40" class="ok"/><text x="272" y="137" class="mono">page 7: 30 40</text>
  <text x="10" y="172" class="lbl">25 &lt; 30, so 25 goes left</text>
  <text x="260" y="172" class="lbl">separator = first key of page 7 = 30</text>
  <rect x="10" y="196" width="450" height="40" rx="3" class="hot"/><text x="22" y="221" class="mono">parent: ... | 30 -&gt; page 7 | ...</text>
  <path class="arrow-o" d="M360 154 L300 194"/>
  <text x="10" y="258" class="lbl">every key in page 1 is smaller than 30, every key in page 7 is 30 or more</text>
</svg>`, caption: 'A split turns one full node into two half-full ones and hands a separator to the parent.' },
        { terms: [
          ['split', 'It moves the top half of a full node\'s cells to a new page.'],
          ['separator', 'The first key of the new right node. The parent uses it to send each search left or right.'],
        ] },
        'The split happens before the insert, because a page has no room for cell 410. After the split both halves have room, so the new key always fits.',
        'Here is the same split on a `Vec`. `split_off(mid)` moves the upper half out into a new vector:',
        { code: rs`
fn main() {
    let mut left = vec![10, 20, 30, 40];
    let mid = left.len() / 2;
    let mut right = left.split_off(mid);
    let separator = right[0];

    let key = 25;
    let half = if key < separator { &mut left } else { &mut right };
    match half.binary_search(&key) {
        Ok(_) => println!("{key} is already there"),
        Err(i) => half.insert(i, key),
    }
    println!("left {left:?}, right {right:?}, separator {separator}");
}`, run: true },
        { terms: [
          ['`left.split_off(mid)`', 'It cuts a `Vec` in two. `left` keeps the items before position `mid`. The rest move into a new `Vec`, which it returns.'],
          ['`if key < separator { &mut left } else { &mut right }`', 'This `if` gives back a value, a mutable borrow of one of the two vectors. `half` then changes the one it picked.'],
          ['`half.binary_search(&key)`', 'It searches a sorted list (lesson 10.1). `Ok(i)` means the key is at position `i`. `Err(i)` means it is missing and belongs at `i`.'],
          ['`half.insert(i, key)`', 'It puts `key` at position `i` and shifts later items one place right.'],
        ] },
        { mem: 'A split writes three pages: the old node, the new node and the parent. It is the most expensive kind of insert, and it is rare: after a split, about 200 more keys fit in each half before the next one.' },
        { pg: 'The split is `_bt_split` in `src/backend/access/nbtree/nbtinsert.c`. Postgres picks the split point with `_bt_findsplitloc` to balance free space. On the rightmost leaf, where ascending ids like a serial key always land, it splits unevenly. The left page stays 90% full, because it will never get another key.' },
      ],
    },
    {
      type: 'task', id: 't-split', kind: 'build', title: 'Split a full leaf',
      focus: 'src/access/node.rs',
      blocks: [
        'Add `node::split(left: &mut Page, right: &mut Page) -> i32`. With `count` cells in `left` and `mid = count / 2`:',
        { steps: [
          '`right` becomes an empty node of the same type as `left` (copy byte 0).',
          'Cells `mid..count` of `left` move to the start of `right`, and `right` counts `count - mid` keys.',
          'In `left`, the moved bytes become zeros, and the count becomes `mid`.',
          'Return the first key of `right`: the separator.',
        ] },
        'The function works on any node, so the next step can use it for internal nodes too. Read `tests/btree_split.rs`.',
      ],
      newHere: [
        { name: '`split(left: &mut Page, right: &mut Page)`', what: '`split` borrows two pages mutably at the same time (`&mut`, lesson 1.7). Rust allows this because they are two different values.' },
        { name: '`count / 2`', what: '`5 / 2` is `2`, and `4 / 2` is `2`. Division of two whole numbers drops the remainder.' },
        { name: '`a..b` as a value', what: '`cell_offset(mid)..cell_offset(count)` is a value of type `Range<usize>`. You can keep it in a variable and index a slice with it later. `moved.len()` gives `b - a`, its number of bytes.' },
        { name: '`right.fill(0)` and `copy_from_slice`', what: '`fill(0)` sets every byte to 0 (lesson 10.1). `dest.copy_from_slice(src)` copies `src` into `dest` (lesson 8.1). Both sides must have the same length, or the program panics.' },
        { name: '`[0xAAu8; PAGE_SIZE]` in the tests', what: 'This is a page whose 4096 bytes are all `0xAA` (170). The tests fill `right` with it to check that `split` clears old bytes.' },
        { name: '`.iter().all(|&b| b == 0)` in the tests', what: '`all` is `true` when the closure is `true` for every item. Here it checks that every byte from that position on is 0.' },
      ],
      tests: SPLIT_TESTS,
      solution: SPLIT,
      why: [
        { name: 'The caller hands in both pages',
          what: '`split` changes `left` in place, fills the `right` page that the caller passes, and returns only the separator.',
          why: 'Returning a new `Page` would work too. We kept the shape of the other functions in `node.rs`, which change pages through `&mut` and know nothing about page numbers. The B-tree picks the new page\'s number later, when it appends the page.' },
        { name: '`let mid = count / 2`',
          what: 'The left node keeps the first `mid` cells. With an odd count, the right node gets one more.',
          why: 'Any split point keeps the keys sorted. The middle leaves room for the next inserts in both halves. Postgres picks a smarter point (see the note above), and the middle is the simple choice for learning.' },
        { name: '`right.fill(0)` first',
          what: '`split` clears the right page before it copies anything in.',
          why: 'The caller may pass a page with old bytes, as the test does with `0xAA`. With zeros after the last cell, the page always has the same bytes for the same keys. Tests and the file on disk then show exactly what the node holds.' },
        { name: '`right[0] = left[0]`',
          what: 'This copies the type byte, so both nodes are the same kind.',
          why: 'Calling `init_leaf(right)` would make the function work for leaves only. Copying the byte lets the next steps split internal nodes with the same function.' },
        { name: 'One `copy_from_slice` for all moved cells',
          what: 'The cells sit one after another in the page, so cells `mid..count` are one block of bytes. One copy moves them all.',
          why: 'A loop that calls `insert_cell` once per cell would give the same result with more code and more work.' },
        { name: '`moved.clone()` the first time',
          what: 'A `Range` is moved when you use it to index (lesson 1.6 on moves). `.clone()` makes a copy for the first use, so `moved` is still there for `left[moved].fill(0)`.',
          why: 'A range is two numbers, so the clone costs nothing. Writing `cell_offset(mid)..cell_offset(count)` out twice would also work. A named range says that both lines touch the same bytes.',
          blocks: [{ code: rs`
let moved = 3..13;
let a = &page[moved];   // moved is used up here
let b = &page[moved];   // error: use of moved value: moved` }] },
        { name: '`left[moved].fill(0)`',
          what: 'This zeros the bytes of the cells that moved out.',
          why: '`key_count` already ignores bytes after the last cell. Zeroing them keeps old keys out of the file, where a person reading the bytes would take them for live cells.' },
        { name: 'Returning `key(right, 0)`',
          what: 'The separator is the first key of the right node.',
          why: 'Every key on the left is smaller and every key on the right is the same or bigger. The parent needs exactly that key to send searches left or right.' },
      ],
      hints: [
        'The moved cells are one block of bytes: `cell_offset(mid)..cell_offset(count)`. They land at `HEADER_SIZE` in `right`.',
        'A range like `a..b` is used up when you pass it by value. Keep it in a variable and call `.clone()` the first time you use it: `let moved = cell_offset(mid)..cell_offset(count);`.',
        { code: rs`
right.fill(0);
right[0] = left[0];
right[HEADER_SIZE..HEADER_SIZE + moved.len()].copy_from_slice(&left[moved.clone()]);
set_key_count(right, count - mid);` },
        'Then `left[moved].fill(0);`, `set_key_count(left, mid);` and `key(right, 0)`.',
      ],
    },
    {
      type: 'read', id: 'internal', title: 'Internal nodes steer the search',
      blocks: [
        'An internal node uses the same 10-byte cells as a leaf, with type byte 2. Its cells hold a key and a child page number, in the bytes where a leaf keeps the heap page. Each cell\'s key is the smallest key that can be in its child:',
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="Internal node page 0 with three cells: minus infinity to page 1, 30 to page 7, 60 to page 4. Page 1 holds keys below 30, page 7 keys from 30 to 59, page 4 keys from 60 up. Looking for 45: the last cell whose key is not bigger than 45 is cell 1, so the search goes to page 7">
  <text x="10" y="18" class="lbl">page 0, internal (type 2)</text>
  <rect x="10" y="28" width="200" height="44" class="box"/><text x="22" y="48" class="mono">cell 0: -inf</text><text x="22" y="64" class="lbl">child page 1</text>
  <rect x="215" y="28" width="200" height="44" class="hot"/><text x="227" y="48" class="mono">cell 1: 30</text><text x="227" y="64" class="lbl">child page 7</text>
  <rect x="420" y="28" width="210" height="44" class="box"/><text x="432" y="48" class="mono">cell 2: 60</text><text x="432" y="64" class="lbl">child page 4</text>
  <path class="arrow" d="M110 72 L110 130"/><path class="arrow-o" d="M315 72 L315 130"/><path class="arrow" d="M525 72 L525 130"/>
  <rect x="10" y="132" width="200" height="44" class="box"/><text x="22" y="152" class="mono">page 1</text><text x="22" y="168" class="lbl">keys below 30</text>
  <rect x="215" y="132" width="200" height="44" class="hot"/><text x="227" y="152" class="mono">page 7</text><text x="227" y="168" class="lbl">keys 30 to 59</text>
  <rect x="420" y="132" width="210" height="44" class="box"/><text x="432" y="152" class="mono">page 4</text><text x="432" y="168" class="lbl">keys 60 and up</text>
  <text x="10" y="210" class="lbl">find_child(45): the last cell whose key is not bigger than 45 is cell 1, so go to page 7</text>
  <text x="10" y="232" class="lbl">cell 0's key is i32::MIN, "minus infinity": any key smaller than 30 goes there</text>
</svg>`, caption: 'An internal node with n cells has n children. Search picks one child per level.' },
        '`find_child` reuses `search`. `Ok(i)` means the target equals cell i\'s key: go to child i. `Err(i)` means it would go before cell i, so its child is cell `i - 1`. `Err(0)` cannot happen when cell 0 is minus infinity, and the code sends it to child 0 anyway.',
        'A search starts at the root and calls `find_child` until it reaches a leaf. A tree of height 3 costs three page reads: root, internal node, leaf.',
        { pg: 'nbtree calls these cells pivot tuples. A pivot tuple uses the same `IndexTuple` format as a leaf tuple, and keeps its child\'s block number in `t_tid`, where a leaf tuple keeps the heap TID. The first item on an internal page is "minus infinity" too: its key is cut away, and every search key counts as bigger than it.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-sep', q: 'A full leaf holds 3, 6, 9, 12 and 15. It splits with `mid = count / 2`. What is the separator, and where do the keys go?', choices: ['Separator 9: the left keeps 3 6, the right gets 9 12 15', 'Separator 6: the left keeps 3, the right gets 6 9 12 15', 'Separator 9: the left keeps 3 6 9, the right gets 12 15'], answer: 0,
          explain: '5 / 2 = 2 cells stay on the left. The other 3 move right, and the separator is the right node\'s first key, 9.' },
        { id: 'q-child', q: 'An internal node has cells (minus infinity, page 1), (30, page 7), (60, page 4). Which page does a search for 60 go to?', choices: ['Page 7', 'Page 4', 'Page 1'], answer: 1,
          explain: '60 equals the key of cell 2, so search returns Ok(2) and the child is page 4. A cell\'s key is the smallest key its child may hold.' },
        { id: 'q-reads', q: 'A tree has height 3. How many index pages does `get` read?', choices: ['1', '3', 'All of them'], answer: 1,
          explain: 'One node per level: the root, one internal node and one leaf.' },
        { id: 'q-min', q: 'What does this print?', wrap: true, code: rs`
let keys = [i32::MIN, 30, 60];
let target = -5;
let child = match keys.binary_search(&target) {
    Ok(i) => i,
    Err(0) => 0,
    Err(i) => i - 1,
};
println!("{child}");`, choices: ['`0`', '`1`', 'It panics'], answer: 0,
          explain: '-5 would go between i32::MIN and 30, so binary_search returns Err(1), and the child is cell 0. That is the find_child rule.' },
      ],
    },
    {
      type: 'task', id: 't-internal', kind: 'build', title: 'Create an internal node',
      focus: 'src/access/node.rs',
      blocks: [
        'Teach `node.rs` the second kind of node:',
        { table: { head: ['Item', 'Does'], rows: [
          ['`INTERNAL: u8 = 2`, `init_internal(page)`', 'like `init_leaf`, with type 2'],
          ['`enum NodeKind { Leaf, Internal }`', 'derive `Debug, Clone, Copy, PartialEq`'],
          ['`kind(page) -> Result<NodeKind, DbError>`', 'reads byte 0. Any value other than 1 or 2 is `DbError::Corrupt`.'],
          ['`child(page, i) -> usize`', 'the child page in cell i: the page part of `value`'],
          ['`insert_child(page, i, key, child) -> bool`', '`insert_cell` with `RowId { page: child, slot: 0 }`'],
          ['`find_child(page, target) -> usize`', 'the cell whose child may hold the target'],
        ] } },
        'Update the comment at the top of `node.rs`: byte 0 is now `1 = leaf, 2 = internal`. Read `tests/btree_internal.rs`.',
      ],
      newHere: [
        { name: '`enum NodeKind { Leaf, Internal }`', what: '`NodeKind` is an enum with two variants with no data (lesson 1.10). A value is either `NodeKind::Leaf` or `NodeKind::Internal`.' },
        { name: '`#[derive(Debug, Clone, Copy, PartialEq)]`', what: '`derive` asks the compiler to write these traits for you (lesson 1.14). `Copy` makes assignment copy the value instead of moving it (lesson 1.6). `PartialEq` lets you compare two values with `==`.' },
        { name: 'A constant as a pattern', what: 'In `match page[0] { LEAF => ... }`, `LEAF` is a constant, so the arm matches when the byte equals 1. A lowercase name such as `other` is a new variable instead. It matches any value and holds it.' },
        { name: '`Err(0)` as a pattern', what: 'A pattern can hold a literal value. `Err(0)` matches only an `Err` whose number is 0. `Err(i)` matches any `Err` and puts its number in `i`.' },
        { name: '`DbError::Corrupt(String)`', what: 'It is the error for damaged bytes (lesson 6.1). `node.rs` now returns it and needs `use crate::error::DbError;`.' },
        { name: '`use minipg::access::node::{self, NodeKind}` in the tests', what: 'This line imports two names. `self` is the module `node` itself, so `node::kind` works. `NodeKind` then needs no `node::` in front.' },
        { name: '`page[17..21] == 2u32.to_le_bytes()` in the tests', what: 'This compares four bytes of the page with the four little-endian bytes of 2 (lesson 1.16). A slice and an array compare item by item.' },
      ],
      tests: INTERNAL_TESTS,
      solution: INTERNAL,
      why: [
        { name: '`NodeKind` and `kind()`',
          what: '`kind` reads byte 0 in one place and turns it into an enum value.',
          why: 'Callers could compare `page[0] == INTERNAL` everywhere. The enum lets a `match` list both kinds, and the compiler warns when an arm is missing. The check for an unknown byte then lives in one function.' },
        { name: '`kind` returns a `Result`',
          what: 'Any byte other than 1 or 2 gives `DbError::Corrupt`.',
          why: 'Byte 0 comes from a file, and a damaged file can hold anything. A function returning `bool` (`is_leaf`) would treat a broken page as an internal node and follow garbage page numbers. The error stops the search at the first wrong byte.' },
        { name: 'Deriving `Copy` and `PartialEq`',
          what: '`NodeKind` is a single small value with nothing on the heap.',
          why: '`Copy` costs nothing for such a type and saves you from moves. `PartialEq` lets the next step write `while node::kind(&page)? == NodeKind::Internal`. `Debug` lets `assert_eq!` print the value when a test fails.' },
        { name: 'A child page stored as a `RowId` with slot 0',
          what: '`insert_child` calls `insert_cell` with `RowId { page: child, slot: 0 }`, and `child` reads `value(page, i).page`.',
          why: 'A separate cell format would save 2 always-zero bytes per cell and need a second copy of every function. With the same 10-byte cell, `search`, `insert_cell` and `split` work unchanged. Postgres makes the same choice (see the note above).' },
        { name: '`child` returns `usize`',
          what: 'The page number comes back as a `usize`.',
          why: 'The pager and the buffer pool take page numbers as `usize`, so the result goes straight into `self.read(...)`.' },
        { name: 'The `Err(0) => 0` arm in `find_child`',
          what: 'A target smaller than every key goes to child 0.',
          why: 'With `i32::MIN` in cell 0 this never happens, but the tests search for -50 in a node whose first key is 0. Without this arm, `0 - 1` would go below zero, which a `usize` cannot hold. Rust then stops with "attempt to subtract with overflow".' },
        { name: 'The order of the arms',
          what: '`Err(0)` comes before `Err(i)`.',
          why: 'A `match` tries arms from top to bottom and takes the first that fits. `Err(i)` also fits `Err(0)`, so it must come after.' },
      ],
      hints: [
        '`kind` can match on the byte with the constants as patterns: `LEAF => Ok(NodeKind::Leaf)`. A constant in a pattern compares by value.',
        { code: rs`
other => Err(DbError::Corrupt(format!("index page has unknown node type {other}"))),` },
        '`child` is one line: `value(page, i).page`.',
        { code: rs`
pub fn find_child(page: &Page, target: i32) -> usize {
    match search(page, target) {
        Ok(i) => i,
        // two more arms: Err(0), and Err(i) for any other i
    }
}` },
      ],
    },
    {
      type: 'task', id: 't-descend', kind: 'build', title: 'Search through internal nodes',
      focus: 'src/access/btree.rs',
      blocks: [
        'Make the tree walk down from the root. The test builds a tree of height 2 by hand, the way the next step will build it with splits:',
        { code: rs`
page 0, the root:  (5, page 1) (20, page 2)
page 1, a leaf:    5 10
page 2, a leaf:    20 30`, file: 'tests/btree_descend.rs' },
        { table: { head: ['Method', 'Does'], rows: [
          ['`find_leaf(&mut self, key) -> Result<(usize, Page), DbError>` (private)', 'start at `ROOT`, follow `find_child` while the node is internal, return the leaf\'s page number and a copy of it'],
          ['`get` and `insert`', 'use `find_leaf` instead of reading the root. `insert` writes the leaf back to its own page number.'],
          ['`keys`', 'visits every leaf from left to right. A private `collect_keys(page_no, &mut Vec<i32>)` calls itself on each child of an internal node.'],
          ['`height(&mut self) -> Result<usize, DbError>`', '0 for an empty tree, 1 for a lone leaf, one more per internal level (follow child 0 down)'],
        ] } },
        'Inserting into a full leaf is still an error after this step.',
      ],
      newHere: [
        { name: '`Result<(usize, Page), DbError>`', what: 'The success value is a **tuple**, two values in one: a page number and a page. `let (page_no, page) = ...?;` splits it into two variables. `let (_, leaf) = ...` keeps only the second, because `_` ignores a value.' },
        { name: '`while condition { ... }`', what: '`while` runs its body again and again while the condition is `true` (lesson 1.3). It checks the condition before each round.' },
        { name: 'A method that calls itself', what: 'This is **recursion**, from lesson 1.4. Each call gets its own stack frame with its own variables, and the calls stop at a leaf, which calls nothing.' },
        { name: '`keys: &mut Vec<i32>`', what: '`keys` borrows the caller\'s vector mutably. The function adds to it, and the caller sees the new items when the call returns.' },
        { name: '`keys.extend(other)`', what: '`extend` adds every item of `other` to the end of `keys`.' },
        { name: '`keys.into_iter().enumerate()` in the tests', what: '`into_iter()` on an array hands out the items themselves, here `i32` values. `.iter()` would hand out references to them. `enumerate` pairs each item with its position.' },
      ],
      tests: DESCEND_TESTS,
      solution: DESCEND,
      why: [
        { name: 'One private `find_leaf` for `get` and `insert`',
          what: 'Both methods need the same walk from the root to a leaf, so it lives in one helper.',
          why: 'Two copies of the walk would have to change together. It is private (no `pub`) because callers outside `btree.rs` only need keys and rows.' },
        { name: '`find_leaf` returns the page number too',
          what: 'It gives back `(page_no, page)`, the leaf\'s number and a copy of its bytes.',
          why: '`insert` changes the copy and must write it back to the same page. Before this step the leaf was always page 0. Now only `find_leaf` knows which page it is.' },
        { name: 'A `while` loop for the walk down',
          what: '`find_leaf` keeps one page at a time and replaces it with the child until it reaches a leaf.',
          why: 'The walk only goes down and never comes back, so a loop is enough. `self.read` copies each page and unpins it, so no frame stays pinned during the walk. The cost is one 4 KiB copy per level.' },
        { name: 'Recursion for `collect_keys`',
          what: '`collect_keys` calls itself for each child, from left to right.',
          why: 'The walk must come back to the parent after each child. A loop would need its own list of pages still to visit, and recursion keeps each node in its call\'s stack frame. The depth is the tree\'s height, 3 or 4 calls.' },
        { name: 'One shared `&mut Vec<i32>`',
          what: 'Every call adds its keys to the same vector.',
          why: 'Each call could return its own `Vec` for the parent to join. That makes a new vector per node and copies the keys once per level. One vector is filled once.' },
        { name: '`height` follows child 0',
          what: 'It walks the leftmost path and counts the levels.',
          why: 'In a B-tree every leaf is at the same depth, so any path gives the height. Cell 0 always exists in an internal node, so child 0 is always there.' },
        { name: 'The `page_count() > 0` checks',
          what: '`keys` and `height` return early for a tree with no pages.',
          why: 'An empty tree has no page 0, and reading it would fail. The empty case answers without reading anything.' },
      ],
      hints: [
        '`node::kind(&page)?` returns a `NodeKind`, and `NodeKind` derives `PartialEq`, so `while node::kind(&page)? == NodeKind::Internal { ... }` works.',
        { code: rs`
let mut page_no = ROOT;
let mut page = self.read(page_no)?;
while node::kind(&page)? == NodeKind::Internal {
    page_no = node::child(&page, node::find_child(&page, key));
    page = self.read(page_no)?;
}
Ok((page_no, page))` },
        'A function that calls itself is fine here: the recursion is only as deep as the tree is tall, 3 or 4 calls.',
        { code: rs`
match node::kind(&page)? {
    NodeKind::Leaf => keys.extend(node::keys(&page)),
    NodeKind::Internal => {
        for i in 0..node::key_count(&page) {
            // recurse into node::child(&page, i)
        }
    }
}` },
      ],
    },
    {
      type: 'read', id: 'grow', title: 'The tree grows at the top',
      blocks: [
        'When the root splits there is no parent to take the separator. The tree makes one: a new root above the two halves. That is the only way a B-tree gets taller, so every leaf is always at the same depth.',
        'minipg keeps the root in page 0, so a search always knows where to start. When the root splits, its left half moves to a new page, and page 0 becomes an internal node over both halves:',
        { svg: `<svg viewBox="0 0 640 290" role="img" aria-label="Before: page 0 is a full root leaf with 1 2 3 4, and 5 arrives. Step 1: split; page 0 keeps 1 2, new page 1 gets 3 4 5, separator 3. Step 2: copy page 0 to a new page 2. Step 3: page 0 becomes an internal node with cells minus infinity to page 2 and 3 to page 1. The tree has height 2">
  <text x="10" y="18" class="lbl">before: the root leaf is full (max 4 keys), and 5 arrives</text>
  <rect x="10" y="28" width="220" height="36" class="err"/><text x="22" y="51" class="mono">page 0: 1 2 3 4</text>
  <text x="10" y="92" class="lbl">1. split: page 0 keeps 1 2, a new page 1 gets 3 4 5, separator 3</text>
  <text x="10" y="114" class="lbl">2. copy page 0 to a new page 2</text>
  <text x="10" y="136" class="lbl">3. turn page 0 into an internal node over pages 2 and 1</text>
  <rect x="190" y="160" width="270" height="44" class="hot"/><text x="202" y="180" class="mono">page 0, root, internal</text><text x="202" y="196" class="mono">-inf -&gt; 2 | 3 -&gt; 1</text>
  <path class="arrow" d="M250 204 L150 240"/><path class="arrow" d="M400 204 L490 240"/>
  <rect x="60" y="242" width="180" height="36" class="box"/><text x="72" y="265" class="mono">page 2: 1 2</text>
  <rect x="400" y="242" width="180" height="36" class="ok"/><text x="412" y="265" class="mono">page 1: 3 4 5</text>
</svg>`, caption: 'The root stays at page 0. The tree is one level taller.' },
        'A split anywhere else hands its separator to the parent, and the parent adds a cell. If the parent is full, it splits too and hands its own separator up. In the worst case the splits climb to the root and the tree grows by one level.',
        'The insert is a function that calls itself, one call per level. Each call returns `None` when nothing more needs to happen, or `Some((separator, new_page))` when its node split:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Call stack of an insert into a tree of height 3. insert_into page 0 calls insert_into page 5, which calls insert_into page 12, a leaf. The leaf is full and splits into page 12 and new page 40, returning separator 812 and page 40. Page 5 adds the cell 812 to page 40. It was full too, so it splits and returns separator 700 and page 41. The root adds 700 to page 41 and returns None">
  <rect x="10" y="20" width="300" height="40" class="box"/><text x="22" y="45" class="mono">insert_into(page 0, root)</text>
  <rect x="40" y="80" width="300" height="40" class="box"/><text x="52" y="105" class="mono">insert_into(page 5, internal)</text>
  <rect x="70" y="140" width="300" height="40" class="err"/><text x="82" y="165" class="mono">insert_into(page 12, leaf)</text>
  <path class="arrow" d="M30 60 L50 78"/><path class="arrow" d="M60 120 L80 138"/>
  <path class="arrow-o" d="M372 160 C420 150 420 110 342 100"/><text x="430" y="140" class="lbl">full: split, return</text><text x="430" y="156" class="mono">Some((812, page 40))</text>
  <path class="arrow-o" d="M342 100 C400 90 400 50 312 40"/><text x="420" y="80" class="lbl">add the cell, full too: return</text><text x="420" y="96" class="mono">Some((700, page 41))</text>
  <text x="330" y="36" class="lbl">add the cell, room left: None</text>
  <text x="10" y="214" class="lbl">if the root itself returns Some, insert grows a new root, as in the picture above</text>
</svg>`, caption: 'The answer of each call travels back up the call stack to the parent that made the call.' },
        { mem: 'Each call keeps its node\'s 4 KiB copy on the stack, and a splitting call holds a second 4 KiB for the right half. A tree of height 4 uses about 40 KiB of stack for an insert. The main thread has 8 MiB, and Rust\'s test threads have 2 MiB.', title: 'The stack' },
        { philosophy: 'Tests need splits after a handful of keys, so `BTree::with_max_keys(pool, 4)` makes a tree whose nodes are full at 4 keys. The real tree uses 409. The value is kept at 4 or more: a split of a full node then leaves at least 2 keys on each side, and every internal node has at least 2 children. With 3, a split could leave a node with one child, and the tree would grow tall instead of wide.', title: 'Small nodes for tests' },
        { pg: 'Postgres\'s root can be any page. Block 0 of every B-tree index is a metapage that records where the root is (`btm_root`). A root split writes a new root page and updates the metapage, in `_bt_newroot`. minipg keeps the root at page 0 and moves the old root\'s contents instead, which saves the metapage and costs one extra page copy per root split.' },
      ],
    },
    {
      type: 'task', id: 't-grow-root', kind: 'build', title: 'Grow a new root',
      focus: 'src/access/btree.rs',
      blocks: [
        'Let a full root leaf split. Non-root leaves come in the next step.',
        { table: { head: ['Item', 'Does'], rows: [
          ['field `max_keys: usize`', 'a node holding this many keys is full'],
          ['`with_max_keys(pool, max_keys) -> BTree`', 'keeps `max_keys` between 4 and `node::MAX_KEYS` with `clamp`. `new(pool)` uses `node::MAX_KEYS`.'],
          ['`append(&mut self, &Page) -> Result<usize, DbError>` (private)', '`new_page`, copy the bytes in, unpin, return the new page number. Use it to create the root leaf too.'],
          ['`put(page, key, row)` (a free function)', 'insert the cell where `search` says, in a node known to have room'],
          ['`grow_root(&mut self, separator, right_no)` (private)', 'copy page 0 to a new page, then rewrite page 0 as an internal node: `(i32::MIN, left copy)` and `(separator, right_no)`'],
          ['`insert`', 'if the leaf has fewer than `max_keys` keys, `put` and write. A full leaf that is not the root: the old "index page is full" error. A full root: split, `put` into the half where the key belongs, append the right page, write the left, `grow_root`.'],
        ] } },
        'Read `tests/btree_grow.rs`: with 4 keys per node, the fifth insert splits the root.',
      ],
      newHere: [
        { name: '`max_keys.clamp(4, node::MAX_KEYS)`', what: '`clamp(low, high)` returns the number limited to that range. A value below `low` becomes `low`, a value above `high` becomes `high`, and anything between stays as it is.' },
        { name: '`[0u8; PAGE_SIZE]`', what: 'It makes a page of 4096 zero bytes on the stack (lesson 8.1).' },
        { name: '`*self.pool.page_mut(frame) = *page;`', what: '`page_mut` returns a `&mut Page`. The `*` on the left writes through that reference (lesson 1.7), and `*page` on the right is the whole array. The line copies all 4096 bytes into the frame.' },
        { name: 'A free function', what: 'A free function is a `fn` outside any `impl` block. It has no `self`, and you call it by name: `put(&mut page, key, row)`.' },
        { name: '`Ok(i) | Err(i) => i`', what: 'The `|` joins two patterns in one arm, as in lesson 1.10. When both patterns name the same variable with the same type, the arm can use it whichever one matched.' },
        { name: '`i32::MIN`', what: 'It is the smallest `i32`, -2147483648 (lesson 1.2). The tree uses it as "minus infinity", smaller than any real key.' },
        { name: '`.is_ok()`', what: 'It gives `true` for `Ok` and `false` for `Err`, without taking the value out.' },
        { name: '`0..node::MAX_KEYS as i32` in the tests', what: '`as` converts a number to another type (lesson 1.2). It binds tighter than `..`, so this is the range from 0 to 409 as `i32` values.' },
      ],
      tests: GROW_ROOT_TESTS,
      solution: GROW_ROOT,
      why: [
        { name: 'A `max_keys` field',
          what: 'The tree decides when a node is full by comparing with `self.max_keys`.',
          why: 'Tests need splits after a few keys. A constant of 409 would need 410 inserts for the first split and tens of thousands for a third level. `new` calls `with_max_keys` with `node::MAX_KEYS`, so all the setup lives in one constructor.' },
        { name: 'Clamping to `4..=node::MAX_KEYS`',
          what: 'Any number you pass ends up between 4 and 409.',
          why: 'Above 409 the cells do not fit in a page. Below 4 a split can leave a node with one child (see "Small nodes for tests"). Returning an error would be stricter, but the only callers are tests, so clamping fixes a bad value quietly.' },
        { name: 'An `append` helper',
          what: '`append` adds a page at the end of the index and returns its number.',
          why: 'The tree now adds pages in three places: the first leaf, the right half of a split and the root\'s left copy. One helper keeps the pin and unpin in one place.' },
        { name: 'Building pages in local arrays',
          what: '`right` and `root` are `[0u8; PAGE_SIZE]` arrays on the stack, and `append` or `write` puts them into the pool afterwards.',
          why: '`page_mut` borrows the pool mutably while you hold the reference, so you cannot call `append` or another method on `self`. Local arrays avoid that conflict and keep no frame pinned. The cost is a 4 KiB copy per page written.' },
        { name: '`is_ok()` for the duplicate check',
          what: 'The old code kept the position from `let Err(i) = ...`. The new code only asks whether the key is there.',
          why: 'After a split the position in the old page is wrong, because half the cells moved. `put` searches again in the half where the key goes, so the first search only needs a yes or no.' },
        { name: '`key_count(&page) < self.max_keys`',
          what: 'The tree checks for room itself before it calls `put`.',
          why: '`insert_cell` refuses only when the page is physically full at 409. With `max_keys` of 4, the tree must decide "full" on its own.' },
        { name: '`put` as a free function',
          what: '`put` finds the position and calls `insert_cell`. It needs a page and nothing from the tree. Its `Ok(i) | Err(i)` arm covers both results of `search`, though the key is always new, so it is `Err`.',
          why: 'Outside the `impl`, the function shows that it never touches the pool. It ignores `insert_cell`\'s `bool`, because every caller has checked that the node has room.' },
        { name: 'Keeping the "index page is full" error for other leaves',
          what: 'A full leaf below the root still fails in this step.',
          why: 'Splitting it needs its parent, and the parent needs the next step\'s recursive insert. Leaving it for later keeps this step\'s tests small.' },
        { name: 'The order: split, put, append, write, grow',
          what: '`insert` appends the right half before it writes the left one, then calls `grow_root`.',
          why: 'The root\'s cells must point at the right half, so its page number must exist first. `grow_root` reads page 0 to copy the left half, so page 0 must already hold that half.' },
        { name: 'The root stays at page 0',
          what: '`grow_root` copies page 0 to a new page and rewrites page 0 as an internal node over both halves. Its first key is `i32::MIN`.',
          why: 'A search then always starts at page 0 and needs no metapage. The cost is one extra page copy per root split, as the Postgres note in the reading says. The `i32::MIN` key makes cell 0 take every key smaller than the separator.' },
      ],
      hints: [
        '`max_keys.clamp(4, node::MAX_KEYS)` returns `max_keys` limited to that range: 2 becomes 4, and 9000 becomes 409.',
        { code: rs`
fn put(page: &mut Page, key: i32, row: RowId) {
    let i = match node::search(page, key) {
        Ok(i) | Err(i) => i, // the key is new here, so this is always Err
    };
    node::insert_cell(page, i, key, row);
}` },
        'The new key belongs in the right half if it is not smaller than the separator: `if key < separator { put(&mut page, ..) } else { put(&mut right, ..) }`.',
        { code: rs`
fn grow_root(&mut self, separator: i32, right_no: usize) -> Result<(), DbError> {
    let left = self.read(ROOT)?;
    let left_no = self.append(&left)?;
    let mut root = [0u8; PAGE_SIZE];
    node::init_internal(&mut root);
    // two insert_child calls: i32::MIN -> left_no, separator -> right_no
    self.write(ROOT, &root)
}` },
      ],
    },
    {
      type: 'task', id: 't-grow-all', kind: 'build', title: 'Split at any level',
      focus: 'src/access/btree.rs',
      blocks: [
        'Replace the root-only code with the recursive insert from the picture:',
        { code: rs`
/// Inserts into the subtree under page_no. If its top node had to split,
/// returns the separator and the new right node, for the parent to add.
fn insert_into(&mut self, page_no: usize, key: i32, row: RowId) -> Result<Option<(i32, usize)>, DbError>

/// Adds a cell to the node in page_no (page holds its bytes). A full node splits first;
/// then the separator and the new right node are returned for the parent.
fn add_cell(&mut self, page_no: usize, mut page: Page, key: i32, row: RowId) -> Result<Option<(i32, usize)>, DbError>`, file: 'src/access/btree.rs' },
        { steps: [
          '`insert_into` reads the node. A leaf: refuse a duplicate, then `add_cell`. An internal node: recurse into the right child. If the child split, add a cell for it: the separator, with `RowId { page: right_no, slot: 0 }`.',
          '`add_cell` is the split code you wrote for the root, for any page.',
          '`insert` creates the root if needed, calls `insert_into(ROOT, ..)`, and calls `grow_root` if that returns a split.',
        ] },
        'Read `tests/btree_split_any.rs`. It inserts 100 keys in a mixed order into a tree with 4 keys per node, and runs a tree through a pool of 2 frames.',
      ],
      newHere: [
        { name: '`Result<Option<(i32, usize)>, DbError>`', what: 'Three types inside each other. The `Result` says whether the insert worked. Inside it, the `Option` is `None` when nothing more needs to happen, or `Some((separator, right_no))`, a tuple of two values, when the node split.' },
        { name: '`if let Some((separator, right_no)) = ... { }`', what: '`if let` runs the block only when the value matches the pattern, and names its parts (lesson 1.10). `None` skips it.' },
        { name: '`mut page: Page` as a parameter', what: 'The function receives its own copy of the page, and `mut` lets it change that copy. The caller\'s variable is not affected.' },
        { name: '`(1..=n).map(|k| k * 37 % 101).collect()` in the tests', what: '`%` gives the remainder of a division: `74 % 101` is 74, `111 % 101` is 10. The chain turns each `k` into a number in a mixed order and collects them into a `Vec` (lesson 1.12).' },
        { name: '`collect::<Vec<i32>>()` in the tests', what: '`::<...>` after a method name gives the type it should produce. `collect` can build many kinds of collection, and inside `assert_eq!` nothing else says which one.' },
      ],
      tests: GROW_ALL_TESTS,
      solution: GROW_ALL,
      why: [
        { name: 'A recursive `insert_into`',
          what: 'Each call handles one level. It calls itself for the child, then deals with the child\'s split when that call returns.',
          why: 'A split must reach the parent, which is the call waiting for the answer, with its node still in its stack frame. A loop would need a list of the pages it passed on the way down. Postgres keeps such a stack, called `BTStack`, and recursion gives the same with less code.' },
        { name: 'Returning `Option<(i32, usize)>`',
          what: '`None` means "done". `Some((separator, right_no))` means "I split, add this cell".',
          why: 'The parent needs exactly these two values, and only after a split, so a `bool` is too little. A named struct would work too. A tuple is shorter, and it is used in three places only.' },
        { name: '`add_cell` takes the page by value',
          what: 'The caller already read the node, so it passes that copy in, and `add_cell` changes it.',
          why: 'Reading the page a second time inside `add_cell` would cost another fetch. Passing a `Page` copies 4 KiB, which is cheap next to a page read.' },
        { name: 'The duplicate check runs at the leaf',
          what: 'Only the leaf branch calls `search(...).is_ok()`.',
          why: 'Every key lives in a leaf, and the insert must reach that leaf anyway to add the key. Checking there costs no extra page read. Internal nodes hold only separators, so they cannot answer for every key.' },
        { name: 'The new child as `RowId { page: right_no, slot: 0 }`',
          what: 'The internal node adds its cell through the same `add_cell` as a leaf.',
          why: 'Both kinds of node have the same cells, so one function splits both. This is why `split` copies the type byte instead of calling `init_leaf`.' },
        { name: 'The parent\'s copy is still correct after the call',
          what: '`insert_into` reads its node before the recursive call and uses that copy after it.',
          why: 'The call below writes only child pages and new pages, never this node. So the copy cannot be out of date, and a second read is not needed.' },
        { name: '`insert` only starts and finishes',
          what: '`insert` creates the root leaf if needed, calls `insert_into(ROOT, ..)`, and calls `grow_root` when the root split.',
          why: 'The root is the only node without a parent, so its split is the only one `insert_into` cannot finish. `grow_root` from the last step does that unchanged. `find_leaf` is still used by `get`.' },
      ],
      hints: [
        'The internal node\'s copy, read before the recursive call, is still correct after it: the call below only writes child pages and new pages, never this one.',
        { code: rs`
NodeKind::Internal => {
    let child = node::child(&page, node::find_child(&page, key));
    match self.insert_into(child, key, row)? {
        None => Ok(None),
        Some((separator, right_no)) => {
            // add_cell for this node, with the separator and the new child
        }
    }
}` },
        { code: rs`
if node::key_count(&page) < self.max_keys {
    put(&mut page, key, row);
    self.write(page_no, &page)?;
    return Ok(None);
}
// split, put into the right half, append the right page,
// write the left one, and return Ok(Some((separator, right_no)))` },
        'In `insert`, `if let Some((separator, right_no)) = self.insert_into(ROOT, key, row)? { self.grow_root(separator, right_no)?; }`.',
      ],
      after: [
        'Every insert now costs one node per level, plus the rare splits. The tree stays balanced on its own, whatever order the keys arrive in.',
      ],
    },
    {
      type: 'read', id: 'table-index', title: 'The table gets an index',
      blocks: [
        'The users table now keeps a B-tree on `id`, in a second file next to the table\'s file. `minipg users.db` uses `users.db` for the heap and `users.db.idx` for the index, each with its own pager and buffer pool:',
        { svg: `<svg viewBox="0 0 640 270" role="img" aria-label="Table holds a heap buffer pool over the file users.db and a BTree with its own pool over users.db.idx. get(25): the B-tree walks root to leaf in users.db.idx and finds RowId page 1 slot 11. Then the table fetches heap page 1 and reads slot 11">
  <rect x="10" y="10" width="620" height="120" rx="3" class="frame"/><text x="22" y="30" class="t">Table</text>
  <rect x="30" y="44" width="260" height="70" rx="3" class="box"/><text x="42" y="66" class="mono">pool: BufferPool</text><text x="42" y="86" class="lbl">the heap: rows in arrival order</text><text x="42" y="104" class="lbl">\\stats counts this pool</text>
  <rect x="340" y="44" width="270" height="70" rx="3" class="hot"/><text x="352" y="66" class="mono">index: BTree</text><text x="352" y="86" class="lbl">its own BufferPool</text><text x="352" y="104" class="lbl">ids sorted, each with a RowId</text>
  <path class="arrow" d="M160 116 L160 170"/><path class="arrow" d="M475 116 L475 170"/>
  <rect x="30" y="172" width="260" height="40" rx="3" class="box"/><text x="42" y="197" class="mono">users.db</text>
  <rect x="340" y="172" width="270" height="40" rx="3" class="box"/><text x="352" y="197" class="mono">users.db.idx</text>
  <text x="10" y="240" class="lbl">get(25): 1. the index walks root to leaf and finds RowId { page: 1, slot: 11 }</text>
  <text x="10" y="260" class="lbl">2. the table fetches heap page 1 and reads slot 11. One heap page, however big the table is.</text>
</svg>`, caption: 'An insert goes into the heap first, which says where the row landed, then into the index.' },
        { code: rs`
pub fn get(&mut self, id: i32) -> Result<Option<Row>, DbError> {
    match self.index.get(id)? {
        Some(place) => Ok(Some(self.fetch(place)?)),
        None => Ok(None),
    }
}`, file: 'src/table.rs' },
        'A separate file keeps the heap\'s format unchanged: every heap test from parts 7 to 9 still describes `users.db` byte for byte. The index pages carry a type byte; the heap pages need none, because the heap file holds only heap pages.',
        'An index file can be missing: a database made in part 9, or a deleted `.idx` file. Then minipg builds the index from the heap when it opens the table, with the cursor from the last lesson: every row\'s id goes into the tree with its `RowId`.',
        { mem: 'Both pools start empty. Opening a table with its index file reads no pages at all. Building a missing index reads every heap page once, then writes about one index page per 400 rows.' },
        { pg: 'Postgres stores every table and every index in its own file, named by a number (the relfilenode) under `base/<database oid>/`. `SELECT pg_relation_filepath(\'users_pkey\');` shows the index\'s file. An INSERT first writes the heap tuple, then inserts into each index (`ExecInsertIndexTuples`); the unique check happens inside the B-tree insert (`_bt_check_unique`). A duplicate leaves a heap tuple behind, which no one ever sees because its transaction aborts. minipg has no transactions yet, so it asks the index before touching the heap. `CREATE INDEX` builds an index by scanning the heap and sorting all the keys first, which is faster than one insert per row.' },
      ],
    },
    {
      type: 'task', id: 't-index', kind: 'build', title: 'Keep an index next to the table',
      focus: 'src/table.rs',
      blocks: [
        'Give the table its index. The duplicate check stays the old scan in this step.',
        { table: { head: ['Item', 'Does'], rows: [
          ['`BTree::flush(&mut self)`', '`flush_all` on the tree\'s pool'],
          ['`table::index_path(path) -> String`', '`path` with `.idx` added'],
          ['field `index: BTree`', 'its pool always has `DEFAULT_FRAMES` frames'],
          ['`open(path)`', 'opens both files'],
          ['`from_pager(pager, frames)`', 'a table on that pager, with its index in memory'],
          ['`fn push(&mut self, bytes) -> Result<RowId, DbError>` (private)', 'the old page code from `insert`, returning where the row went'],
          ['`insert`', 'checks, `push`, then `self.index.insert(row.id, place)`'],
          ['`fetch(&mut self, place: RowId) -> Result<Row, DbError>`', 'one heap page fetch, `page::read_row`, unpin'],
          ['`get(&mut self, id) -> Result<Option<Row>, DbError>`', 'through the index'],
          ['`flush`', 'flushes the heap pool, then the index'],
        ] } },
        'Read `tests/table_index.rs`. One test reads the index file\'s bytes after a flush.',
      ],
      newHere: [
        { name: '`format!("{path}.idx")`', what: '`"users.db"` becomes `"users.db.idx"`. `format!` builds a `String` the way `println!` prints, with `path` filled in (lesson 1.5).' },
        { name: 'A struct field that holds another struct', what: '`index: BTree` puts a whole B-tree, with its own buffer pool, inside each `Table`. The table owns it, and it is dropped with the table.' },
        { name: '`bytes: &[u8; row::ROW_SIZE]`', what: '`bytes` borrows an array of exactly `ROW_SIZE` bytes. The size is part of the type, so the compiler refuses any other length.' },
        { name: '`RowId { page, slot }`', what: 'It is the place of one row in the heap (lesson 10.1). `push` now builds one for each row it stores.' },
        { name: '`drop(table)` and `std::fs::read` in the tests', what: '`drop` ends a value\'s life at that line (lesson 1.6), which closes its files. `std::fs::read(path)` reads a whole file into a `Vec<u8>` of bytes.' },
      ],
      tests: INDEX_TESTS,
      solution: INDEX,
      why: [
        { name: 'The index in its own `.idx` file',
          what: 'The heap stays in `users.db`, and the B-tree gets `users.db.idx` with its own pager and pool.',
          why: 'The heap\'s format stays the same, so every heap test from parts 7 to 9 still passes. One file with both kinds of page would need a type byte on every heap page. Postgres also keeps each index in its own file.' },
        { name: '`index_path` as a public free function',
          what: 'One function says how the index file is named.',
          why: '`open` needs the name to open the file, and the tests need it to read or delete that file. With one function, the name cannot differ between the two.' },
        { name: 'The index pool always has `DEFAULT_FRAMES`',
          what: '`frames` sizes the heap pool only.',
          why: 'Tests from part 9 pass `frames` to control the heap pool and count its fetches. Keeping that meaning leaves those tests correct. `\\stats` also counts only the heap pool.' },
        { name: '`from_pager` keeps its index in memory',
          what: 'It gets one pager from the caller and puts the index on `Pager::memory()`.',
          why: 'Its callers, the part 9 tests, pass one pager and know nothing about index files. A memory index is the smallest change that keeps them working. The next step fills it from the heap.' },
        { name: 'A private `with_index` constructor',
          what: '`open` and `from_pager` both call it with two pagers.',
          why: 'Both build a table the same way and differ only in where the index lives. One constructor holds the shared code.' },
        { name: '`push` returns a `RowId`',
          what: 'The old page code from `insert` moved into `push`, which now says where the row went. The slot is the page\'s row count before the push.',
          why: 'The index stores that place next to the id. Moving the code into its own method keeps `insert` short: checks, `push`, index.' },
        { name: 'Heap first, then the index',
          what: '`insert` calls `push`, then `self.index.insert(row.id, place)`.',
          why: 'The index needs the `RowId`, and only `push` knows it. If the index insert failed with an I/O error, the heap would keep a row the index does not know. minipg accepts that until part 13 adds a write-ahead log for crashes.' },
        { name: 'The duplicate check still scans',
          what: 'This step leaves `self.rows()?.iter().any(...)` in place.',
          why: 'We change one thing per step. The next step switches the check to the index, after these tests show that the index holds every row.' },
        { name: '`fetch` unpins before it returns the result',
          what: '`let row = page::read_row(...)` keeps the `Result`, then `unpin` runs, then `row` is returned.',
          why: 'Writing `page::read_row(...)?` would return early on an error and skip the `unpin`. The frame would stay pinned forever. Keeping the result in a variable makes `unpin` run on both paths.' },
        { name: '`get` matches on the index\'s answer',
          what: '`Some(place)` fetches that one heap page. `None` returns `Ok(None)` without touching the heap.',
          why: 'The index turns a lookup into one heap page fetch, however big the table is. Without it, finding one row meant reading every page.' },
        { name: '`flush` writes the heap, then the index',
          what: 'Both pools write their dirty pages.',
          why: 'The order is a choice. A crash between the two flushes leaves the files out of step either way. Part 13 deals with crashes.' },
      ],
      hints: [
        'A private constructor saves repeating yourself: `fn with_index(heap: Pager, index: Pager, frames: usize) -> Table`. `open` and `from_pager` both call it; `new` calls `from_pager`.',
        'In `push`, the slot of a row that goes into the last page is the page\'s row count before the push: read it with `page::row_count` before you call `push_row`. A new page puts the row in slot 0 of page `page_count`.',
        { code: rs`
let page_count = self.pool.page_count();
if page_count > 0 {
    let frame = self.pool.fetch_page(page_count - 1)?;
    let slot = page::row_count(self.pool.page(frame));
    if slot < ROWS_PER_PAGE {
        page::push_row(self.pool.page_mut(frame), bytes);
        self.pool.unpin(frame);
        return Ok(RowId { page: page_count - 1, slot });
    }
    self.pool.unpin(frame);
}
// a new page: RowId { page: page_count, slot: 0 }` },
        { code: rs`
pub fn fetch(&mut self, place: RowId) -> Result<Row, DbError> {
    let frame = self.pool.fetch_page(place.page)?;
    let row = page::read_row(self.pool.page(frame), place.slot);
    self.pool.unpin(frame);
    row
}` },
      ],
    },
    {
      type: 'task', id: 't-unique', kind: 'build', title: 'Check duplicates with the index',
      focus: 'src/table.rs',
      blocks: [
        'Now the index answers "is this id taken?": `self.index.get(row.id)?.is_some()` replaces the scan of every heap page.',
        'That is only true if the index knows every row. So when the index has no pages and the heap has some, `with_index` builds the index: walk the heap with a cursor and insert each row\'s id with its place.',
        'Building can fail, so `with_index` and `from_pager` return `Result<Table, DbError>`. `Table::new()` cannot fail (both pagers are empty), so it builds its `Table` directly.',
        { note: '`tests/table_pool.rs` and `tests/buffer_evict.rs` call `Table::from_pager`, which returns a `Result` now. Both files are replaced by versions that add `.expect("the table should open")`, and nothing else changes.', title: 'Old tests, updated' },
        'Read `tests/table_unique.rs`. The first test counts heap fetches during a duplicate check: zero.',
      ],
      newHere: [
        { name: '`.is_some()`', what: 'It gives `true` for `Some(...)` and `false` for `None`, like `.is_ok()`.' },
        { name: '`let needs_build = a && b;`', what: '`&&` is "and": the result is `true` only when both sides are `true`. The `bool` is kept in a variable to use later.' },
        { name: '`while let Some((place, row)) = cursor.next_row(&mut table)? { ... }`', what: '`while let` loops as long as the value matches the pattern. Each round calls `next_row`, the cursor from lesson 10.1, and names the two parts of the tuple. The first `None` ends the loop.' },
        { name: 'A constructor that returns `Result<Table, DbError>`', what: 'Building the table can now fail, so `with_index` and `from_pager` return `Ok(table)` or an error. Callers use `?` or `.expect(...)` on the result.' },
        { name: '`std::fs::remove_file` and `.is_err()` in the tests', what: '`remove_file(path)` deletes a file (lesson 1.15). `.is_err()` is `true` for an `Err`.' },
      ],
      tests: UNIQUE_TESTS,
      solution: UNIQUE,
      why: [
        { name: '`self.index.get(row.id)?.is_some()`',
          what: 'The index answers "is this id taken?" by walking root to leaf.',
          why: 'The old scan fetched every heap page. The index reads two or three index pages and no heap page, which the first test checks.' },
        { name: '`needs_build` before the pagers move',
          what: 'The code asks both pagers for their page counts before it builds the pools.',
          why: '`BufferPool::new(heap, frames)` takes ownership of `heap` (lesson 1.6). After that line, `heap.page_count()` does not compile, because `heap` has moved into the pool.' },
        { name: 'Build only when the index is empty and the heap is not',
          what: 'An index file with pages is trusted as it is.',
          why: 'Building reads every heap page, so it runs only when it must. The cost is that an out-of-date index file, for example after a crash between the two flushes, goes unnoticed. Part 13 deals with crashes.' },
        { name: 'Building with the cursor and `index.insert`',
          what: 'Each heap row goes into the tree with its `RowId`, one insert at a time.',
          why: 'It reuses code that already works and is tested. Postgres\'s `CREATE INDEX` sorts all keys first and writes full pages, which is faster for big tables and needs more code.' },
        { name: 'The table exists before the build',
          what: '`with_index` makes `let mut table = Table { .. }` first, then runs the cursor over it.',
          why: '`next_row` takes a `&mut Table`, so there must be a table to borrow. The build then fills `table.index` through the same value.' },
        { name: '`from_pager` returns a `Result` now',
          what: 'A pager that already holds rows makes `from_pager` build the index, and reading those rows can fail.',
          why: 'The other choice is to hide the error with `expect`. The course rule is no `unwrap` or `expect` in library code, because a library should let its caller decide what to do with an error.' },
        { name: '`Table::new()` builds its `Table` directly',
          what: '`new` makes both pools on memory pagers itself.',
          why: 'Both pagers are empty, so no build can run and nothing can fail. Calling `from_pager` would hand back a `Result` that `new` would have to unwrap, against the rule above. A `Result` from `new` would change every caller for an error that cannot happen.' },
        { name: 'The two old test files change',
          what: '`tests/table_pool.rs` and `tests/buffer_evict.rs` add `.expect("the table should open")` after `from_pager`.',
          why: 'Tests may use `expect`, since a failure should stop the test with a clear message. Nothing else in those tests changes, so they still check what they checked in part 9.' },
      ],
      hints: [
        'Check whether a build is needed before you move the pagers into their pools: `let needs_build = index.page_count() == 0 && heap.page_count() > 0;`.',
        { code: rs`
let mut table = Table { pool: BufferPool::new(heap, frames), index };
if needs_build {
    let mut cursor = table.scan();
    while let Some((place, row)) = cursor.next_row(&mut table)? {
        // insert row.id and place into table.index
    }
}
Ok(table)` },
        '`new` becomes two lines: a `BTree` over a memory pager, and a `Table` with a memory heap pool and that index.',
        '`open` returns `with_index(..)` directly now, without `Ok(..)` around it, because `with_index` already returns a `Result`.',
      ],
    },
    {
      type: 'task', id: 't-where', kind: 'build', title: 'Use the index for select where id = n',
      focus: 'src/parser.rs', tryInput: 'insert 1 alice alice@example.com\ninsert 2 bob bob@example.com\nselect where id = 2\n\\stats\n\\q\n',
      blocks: [
        'Give users a way to look up one row. With the word-splitting parser, the syntax is `select where id = <n>`, with spaces around `=`:',
        { terminal: 'minipg=> select where id = 2\n id | name |      email      \n----+------+-----------------\n  2 | bob  | bob@example.com\n(1 row)\n\nminipg=> ' },
        { list: [
          '`Statement::SelectWhere { id: i32 }`, a new variant.',
          '`parse_select` accepts nothing after `select` (as before) or exactly `where id = <n>`. `where` and `id` ignore case. The errors follow the same rule as insert: point at the first word that does not fit, or say the statement ended too early.',
          'The executor runs it with `table.get(id)`: `Rows` with one row, or none.',
        ] },
        'Read `tests/select_where.rs`. Its last test checks with `\\stats` that the lookup reads one heap page. Part 11 replaces this syntax with real SQL: `SELECT * FROM users WHERE id = 2;`.',
      ],
      newHere: [
        { name: '`SelectWhere { id: i32 }`', what: 'It is an enum variant with a named field, like `Insert { id, name, email }` (lesson 1.10). It carries the id.' },
        { name: '`rest.split_first()` with `let ... else`', what: '`split_first` gives the first word and a slice of the others, or `None` for an empty slice. `let ... else` runs the `else` block when the pattern does not match. Both come from lesson 4.1.' },
        { name: 'Slice patterns: `[column, ..]`, `[_, equals, ..]`, `[_, _, value]`', what: 'A pattern in square brackets matches a slice by its items (lesson 4.1). `..` stands for any number of further items. `_` matches one item without naming it.' },
        { name: 'A guard: `[column, ..] if !column.eq_ignore_ascii_case("id")`', what: 'The arm matches only when the pattern fits and the condition after `if` is `true` (lesson 4.1). `!` turns `true` into `false` and back.' },
        { name: '`*equals != "="`', what: 'In this pattern, `equals` is a `&&str`, a reference to an item of the slice. `*` follows that reference once (lesson 1.7), so you compare a `&str` with `"="`.' },
        { name: '`.into_iter().collect()` on an `Option`', what: 'An `Option` can be walked like a list. `Some(row)` gives one item and `None` gives none. `collect` puts them into a `Vec`.' },
        { name: '`{{` in the tests', what: 'Inside a format string, `{{` prints one `{` and `}}` prints one `}`. A single brace would start a placeholder.' },
      ],
      tests: WHERE_TESTS,
      solution: WHERE,
      why: [
        { name: 'A new variant, `SelectWhere`',
          what: 'Each kind of statement gets its own variant.',
          why: '`Select { id: Option<i32> }` would also work. A separate variant makes the executor\'s `match` show each case on its own line, and the compiler points at every `match` that needs a new arm.' },
        { name: 'Only `id` can be searched',
          what: 'Any other column name is a syntax error at that word.',
          why: 'Only `id` has an index. A search on `name` would need a scan, and part 11 adds that with real SQL `WHERE` clauses.' },
        { name: 'The order of the arms',
          what: 'Wrong column first, then a wrong `=`, then the right shape, then extra words, then "ended too early".',
          why: 'Each error points at the first word that does not fit, the same rule as `parse_insert`. A `match` takes the first arm that fits, and `[column, ..]` fits any non-empty slice, so its guard must come first. `_` comes last and catches every slice that is too short.' },
        { name: '`parse_integer(value)?`',
          what: 'The helper from lesson 4.1 turns the word into an `i32` or returns the Postgres integer error.',
          why: 'Insert already uses it, so `five` gives the same message in both statements.' },
        { name: 'The executor reuses `QueryResult::Rows`',
          what: '`table.get(id)?.into_iter().collect()` turns zero or one row into a `Vec<Row>`.',
          why: 'The formatter already prints a `Vec<Row>` as a table with `(1 row)` or `(0 rows)`. No new output code is needed.' },
        { name: 'A temporary syntax',
          what: '`select where id = <n>` needs spaces around `=`.',
          why: 'The word-splitting parser cuts at spaces, so `id=2` would be one word. Part 11 replaces this parser with a real SQL one, so we keep this syntax small.' },
      ],
      hints: [
        'Split off the first word after `select`: `let Some((first, condition)) = rest.split_first() else { return Ok(Statement::Select); };`. Then `first` must be `where`.',
        'Slice patterns with guards check the words one by one, like `parse_insert` does: `[column, ..] if !column.eq_ignore_ascii_case("id") => Err(DbError::SyntaxError(column.to_string())),`.',
        { code: rs`
match condition {
    [column, ..] if !column.eq_ignore_ascii_case("id") => Err(DbError::SyntaxError(column.to_string())),
    [_, equals, ..] if *equals != "=" => Err(DbError::SyntaxError(equals.to_string())),
    [_, _, value] => Ok(Statement::SelectWhere { id: parse_integer(value)? }),
    // two more arms: a fourth word is an error at that word; anything else ended too early
}` },
        '`table.get(id)?` is an `Option<Row>`. `.into_iter().collect()` turns it into a `Vec<Row>` with zero or one row.',
      ],
      after: [
        'Try it in the Run tab and compare `\\stats` after `select` and after `select where id = 2`. Inserts no longer scan the table either: the hits from part 9\'s duplicate scan are gone.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-split', q: 'What happens when a leaf with 409 keys gets one more?', a: 'It splits before the insert: the upper half of its cells moves to a new page, and the first key of that page is the separator. The new key goes into the half it belongs to. The parent gets a cell (separator, new page); if the parent is full, it splits too and passes its own separator up.' },
        { id: 'r-internal', q: 'What is in an internal node\'s cell, and how does find_child pick a child?', a: 'A key and a child page number, in the same 10-byte cell as a leaf (the page number sits where a leaf keeps the heap page). The key is the smallest key that child may hold; cell 0 is minus infinity (i32::MIN). find_child takes the last cell whose key is not bigger than the target.' },
        { id: 'r-root', q: 'Draw what happens when the root (page 0) splits.', draw: true, a: 'The root splits like any node: page 0 keeps the left half, a new page gets the right half. Then page 0\'s left half is copied to another new page. Page 0 is rewritten as an internal node with (minus infinity -> left copy) and (separator -> right page). The tree is one level taller and the root stays at page 0.' },
        { id: 'r-files', q: 'Where does minipg keep the index, and what happens if that file is missing?', a: 'In its own file, the table\'s path plus .idx, with its own pager and buffer pool. If the index has no pages but the heap has rows, opening the table builds the index from the heap with a cursor, inserting every id with its RowId.' },
        { id: 'r-cost', q: 'How many heap pages do these read: a duplicate check, select where id = n, and select?', a: 'A duplicate check reads none (the index answers). select where id = n reads one heap page (plus the index pages, root to leaf). select reads every heap page.' },
      ],
    },
  ],
};
