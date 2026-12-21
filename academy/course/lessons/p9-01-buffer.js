const rs = String.raw;

// ---------- the code at each step ----------

const ERROR_1 = rs`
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
    /// Every frame of the buffer pool holds a pinned page: there is nowhere to put another.
    NoFreeBuffer,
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
            DbError::NoFreeBuffer => write!(f, "no unpinned buffers available"),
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

const STORAGE_MOD_1 = rs`
//! Storage: how the table's bytes are laid out in pages, and how pages get to and from the disk.

pub mod buffer_pool;
pub mod page;
pub mod pager;
`;

const POOL_1 = rs`
//! The buffer pool: a fixed number of frames in memory, each able to hold one page.
//! Everyone asks the pool for pages; only the pool talks to the pager.

use std::collections::HashMap;

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// The index of a frame in the pool.
pub type FrameId = usize;

/// One slot of the pool.
#[derive(Clone)]
struct Frame {
    /// The page this frame holds, or None if the frame is free.
    page_no: Option<usize>,
    data: Page,
    /// How many users are working with this page right now. A pinned page must stay.
    pin_count: u32,
}

/// A fixed number of frames, and a page table saying which page is in which frame.
pub struct BufferPool {
    pager: Pager,
    frames: Vec<Frame>,
    page_table: HashMap<usize, FrameId>,
}

impl BufferPool {
    /// A pool of frame_count empty frames in front of the pager.
    pub fn new(pager: Pager, frame_count: usize) -> BufferPool {
        let empty = Frame { page_no: None, data: [0u8; PAGE_SIZE], pin_count: 0 };
        BufferPool { pager, frames: vec![empty; frame_count], page_table: HashMap::new() }
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.pager.page_count()
    }

    /// Finds page page_no in the pool, reading it from the pager if it is not there yet,
    /// and pins it. Call unpin when you are done with it.
    pub fn fetch_page(&mut self, page_no: usize) -> Result<FrameId, DbError> {
        if let Some(&frame) = self.page_table.get(&page_no) {
            self.frames[frame].pin_count += 1;
            return Ok(frame);
        }
        let Some(frame) = self.frames.iter().position(|f| f.page_no.is_none()) else {
            return Err(DbError::NoFreeBuffer);
        };
        let data = self.pager.read_page(page_no)?;
        self.frames[frame] = Frame { page_no: Some(page_no), data, pin_count: 1 };
        self.page_table.insert(page_no, frame);
        Ok(frame)
    }

    /// The page in a frame, to read.
    pub fn page(&self, frame: FrameId) -> &Page {
        &self.frames[frame].data
    }

    /// Says you are done with the page in this frame.
    pub fn unpin(&mut self, frame: FrameId) {
        self.frames[frame].pin_count -= 1;
    }

    /// How many users have pinned this frame.
    pub fn pin_count(&self, frame: FrameId) -> u32 {
        self.frames[frame].pin_count
    }
}
`;

const POOL_2 = rs`
//! The buffer pool: a fixed number of frames in memory, each able to hold one page.
//! Everyone asks the pool for pages; only the pool talks to the pager.

use std::collections::HashMap;

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// The index of a frame in the pool.
pub type FrameId = usize;

/// One slot of the pool.
#[derive(Clone)]
struct Frame {
    /// The page this frame holds, or None if the frame is free.
    page_no: Option<usize>,
    data: Page,
    /// How many users are working with this page right now. A pinned page must stay.
    pin_count: u32,
    /// True if the page was changed in memory and the disk has not seen the change yet.
    dirty: bool,
}

/// A fixed number of frames, and a page table saying which page is in which frame.
pub struct BufferPool {
    pager: Pager,
    frames: Vec<Frame>,
    page_table: HashMap<usize, FrameId>,
}

impl BufferPool {
    /// A pool of frame_count empty frames in front of the pager.
    pub fn new(pager: Pager, frame_count: usize) -> BufferPool {
        let empty = Frame { page_no: None, data: [0u8; PAGE_SIZE], pin_count: 0, dirty: false };
        BufferPool { pager, frames: vec![empty; frame_count], page_table: HashMap::new() }
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.pager.page_count()
    }

    /// Finds page page_no in the pool, reading it from the pager if it is not there yet,
    /// and pins it. Call unpin when you are done with it.
    pub fn fetch_page(&mut self, page_no: usize) -> Result<FrameId, DbError> {
        if let Some(&frame) = self.page_table.get(&page_no) {
            self.frames[frame].pin_count += 1;
            return Ok(frame);
        }
        let Some(frame) = self.frames.iter().position(|f| f.page_no.is_none()) else {
            return Err(DbError::NoFreeBuffer);
        };
        let data = self.pager.read_page(page_no)?;
        self.frames[frame] = Frame { page_no: Some(page_no), data, pin_count: 1, dirty: false };
        self.page_table.insert(page_no, frame);
        Ok(frame)
    }

    /// The page in a frame, to read.
    pub fn page(&self, frame: FrameId) -> &Page {
        &self.frames[frame].data
    }

    /// The page in a frame, to change. The frame is marked dirty: it must be written back.
    pub fn page_mut(&mut self, frame: FrameId) -> &mut Page {
        self.frames[frame].dirty = true;
        &mut self.frames[frame].data
    }

    /// Adds a new, empty page at the end of the database and fetches it (pinned).
    pub fn new_page(&mut self) -> Result<FrameId, DbError> {
        let page_no = self.pager.page_count();
        self.pager.write_page(page_no, &[0u8; PAGE_SIZE])?; // like Postgres: extend with zeros
        self.fetch_page(page_no)
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        self.pager.sync()
    }

    /// Says you are done with the page in this frame.
    pub fn unpin(&mut self, frame: FrameId) {
        self.frames[frame].pin_count -= 1;
    }

    /// How many users have pinned this frame.
    pub fn pin_count(&self, frame: FrameId) -> u32 {
        self.frames[frame].pin_count
    }
}
`;

const POOL_3 = rs`
//! The buffer pool: a fixed number of frames in memory, each able to hold one page.
//! Everyone asks the pool for pages; only the pool talks to the pager.

use std::collections::HashMap;

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// Frames in a pool unless you ask for another number: 64 x 4 KiB = 256 KiB.
pub const DEFAULT_FRAMES: usize = 64;

/// The index of a frame in the pool.
pub type FrameId = usize;

/// One slot of the pool.
#[derive(Clone)]
struct Frame {
    /// The page this frame holds, or None if the frame is free.
    page_no: Option<usize>,
    data: Page,
    /// How many users are working with this page right now. A pinned page must stay.
    pin_count: u32,
    /// True if the page was changed in memory and the disk has not seen the change yet.
    dirty: bool,
}

/// A fixed number of frames, and a page table saying which page is in which frame.
pub struct BufferPool {
    pager: Pager,
    frames: Vec<Frame>,
    page_table: HashMap<usize, FrameId>,
}

impl BufferPool {
    /// A pool of frame_count empty frames in front of the pager.
    pub fn new(pager: Pager, frame_count: usize) -> BufferPool {
        let empty = Frame { page_no: None, data: [0u8; PAGE_SIZE], pin_count: 0, dirty: false };
        BufferPool { pager, frames: vec![empty; frame_count], page_table: HashMap::new() }
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.pager.page_count()
    }

    /// Finds page page_no in the pool, reading it from the pager if it is not there yet,
    /// and pins it. Call unpin when you are done with it.
    pub fn fetch_page(&mut self, page_no: usize) -> Result<FrameId, DbError> {
        if let Some(&frame) = self.page_table.get(&page_no) {
            self.frames[frame].pin_count += 1;
            return Ok(frame);
        }
        let Some(frame) = self.frames.iter().position(|f| f.page_no.is_none()) else {
            return Err(DbError::NoFreeBuffer);
        };
        let data = self.pager.read_page(page_no)?;
        self.frames[frame] = Frame { page_no: Some(page_no), data, pin_count: 1, dirty: false };
        self.page_table.insert(page_no, frame);
        Ok(frame)
    }

    /// The page in a frame, to read.
    pub fn page(&self, frame: FrameId) -> &Page {
        &self.frames[frame].data
    }

    /// The page in a frame, to change. The frame is marked dirty: it must be written back.
    pub fn page_mut(&mut self, frame: FrameId) -> &mut Page {
        self.frames[frame].dirty = true;
        &mut self.frames[frame].data
    }

    /// Adds a new, empty page at the end of the database and fetches it (pinned).
    pub fn new_page(&mut self) -> Result<FrameId, DbError> {
        let page_no = self.pager.page_count();
        self.pager.write_page(page_no, &[0u8; PAGE_SIZE])?; // like Postgres: extend with zeros
        self.fetch_page(page_no)
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        self.pager.sync()
    }

    /// Says you are done with the page in this frame.
    pub fn unpin(&mut self, frame: FrameId) {
        self.frames[frame].pin_count -= 1;
    }

    /// How many users have pinned this frame.
    pub fn pin_count(&self, frame: FrameId) -> u32 {
        self.frames[frame].pin_count
    }
}
`;

const TABLE_3 = rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.

use crate::error::DbError;
use crate::row;
use crate::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES};
use crate::storage::page::{self, ROWS_PER_PAGE};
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
        for page_no in 0..self.pool.page_count() {
            let frame = self.pool.fetch_page(page_no)?;
            let page_rows = page::rows(self.pool.page(frame));
            self.pool.unpin(frame); // unpin before ? can return early
            rows.extend(page_rows?);
        }
        Ok(rows)
    }

    /// Writes every changed page to disk and waits until it is there.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.pool.flush_all()
    }
}
`;

const REPL_3 = rs`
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

/// Runs the REPL on the given table, until \q or the end of the input,
/// then writes the table's changed pages to disk.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run_with(mut table: Table, mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    loop {
        write!(output, "minipg=> ")?;
        output.flush()?;

        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            break; // end of input: Ctrl+D, or the end of a piped file
        }

        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('\\') {
            match meta::parse(line) {
                MetaCommand::Quit => break,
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
    table.flush()
}

/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, table)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`;

const POOL_4 = rs`
//! The buffer pool: a fixed number of frames in memory, each able to hold one page.
//! Everyone asks the pool for pages; only the pool talks to the pager.

use std::collections::HashMap;

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// Frames in a pool unless you ask for another number: 64 x 4 KiB = 256 KiB.
pub const DEFAULT_FRAMES: usize = 64;

/// The index of a frame in the pool.
pub type FrameId = usize;

/// One slot of the pool.
#[derive(Clone)]
struct Frame {
    /// The page this frame holds, or None if the frame is free.
    page_no: Option<usize>,
    data: Page,
    /// How many users are working with this page right now. A pinned page must stay.
    pin_count: u32,
    /// True if the page was changed in memory and the disk has not seen the change yet.
    dirty: bool,
    /// When the page was last fetched, as a tick of the pool's clock.
    last_used: u64,
}

/// A fixed number of frames, and a page table saying which page is in which frame.
pub struct BufferPool {
    pager: Pager,
    frames: Vec<Frame>,
    page_table: HashMap<usize, FrameId>,
    /// Counts fetches; each fetch stamps its frame with the new value.
    clock: u64,
}

impl BufferPool {
    /// A pool of frame_count empty frames in front of the pager.
    pub fn new(pager: Pager, frame_count: usize) -> BufferPool {
        let empty = Frame { page_no: None, data: [0u8; PAGE_SIZE], pin_count: 0, dirty: false, last_used: 0 };
        BufferPool { pager, frames: vec![empty; frame_count], page_table: HashMap::new(), clock: 0 }
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.pager.page_count()
    }

    /// Finds page page_no in the pool, reading it from the pager if it is not there yet,
    /// and pins it. Call unpin when you are done with it.
    pub fn fetch_page(&mut self, page_no: usize) -> Result<FrameId, DbError> {
        self.clock += 1;
        if let Some(&frame) = self.page_table.get(&page_no) {
            self.frames[frame].pin_count += 1;
            self.frames[frame].last_used = self.clock;
            return Ok(frame);
        }
        let frame = self.free_frame()?;
        let data = self.pager.read_page(page_no)?;
        self.frames[frame] =
            Frame { page_no: Some(page_no), data, pin_count: 1, dirty: false, last_used: self.clock };
        self.page_table.insert(page_no, frame);
        Ok(frame)
    }

    /// A frame to put a page in: an empty one if there is one, or else the least recently
    /// used unpinned frame, after writing its page back if it is dirty.
    fn free_frame(&mut self) -> Result<FrameId, DbError> {
        if let Some(frame) = self.frames.iter().position(|f| f.page_no.is_none()) {
            return Ok(frame);
        }
        let victim = self
            .frames
            .iter()
            .enumerate()
            .filter(|(_, f)| f.pin_count == 0)
            .min_by_key(|(_, f)| f.last_used)
            .map(|(frame, _)| frame)
            .ok_or(DbError::NoFreeBuffer)?;

        let old = &mut self.frames[victim];
        if let Some(old_page) = old.page_no {
            if old.dirty {
                self.pager.write_page(old_page, &old.data)?;
            }
            self.page_table.remove(&old_page);
        }
        old.page_no = None;
        old.dirty = false;
        Ok(victim)
    }

    /// The page in a frame, to read.
    pub fn page(&self, frame: FrameId) -> &Page {
        &self.frames[frame].data
    }

    /// The page in a frame, to change. The frame is marked dirty: it must be written back.
    pub fn page_mut(&mut self, frame: FrameId) -> &mut Page {
        self.frames[frame].dirty = true;
        &mut self.frames[frame].data
    }

    /// Adds a new, empty page at the end of the database and fetches it (pinned).
    pub fn new_page(&mut self) -> Result<FrameId, DbError> {
        let page_no = self.pager.page_count();
        self.pager.write_page(page_no, &[0u8; PAGE_SIZE])?; // like Postgres: extend with zeros
        self.fetch_page(page_no)
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        self.pager.sync()
    }

    /// Says you are done with the page in this frame.
    pub fn unpin(&mut self, frame: FrameId) {
        self.frames[frame].pin_count -= 1;
    }

    /// How many users have pinned this frame.
    pub fn pin_count(&self, frame: FrameId) -> u32 {
        self.frames[frame].pin_count
    }
}
`;

const POOL_5 = rs`
//! The buffer pool: a fixed number of frames in memory, each able to hold one page.
//! Everyone asks the pool for pages; only the pool talks to the pager.

use std::collections::HashMap;

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// Frames in a pool unless you ask for another number: 64 x 4 KiB = 256 KiB.
pub const DEFAULT_FRAMES: usize = 64;

/// The index of a frame in the pool.
pub type FrameId = usize;

/// What the pool has done since it started. \stats shows these.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stats {
    /// How many frames the pool has.
    pub frames: usize,
    /// Fetches that found the page already in a frame.
    pub hits: u64,
    /// Fetches that had to read the page from the pager.
    pub misses: u64,
    /// Pages pushed out of their frame to make room for another.
    pub evictions: u64,
}

/// One slot of the pool.
#[derive(Clone)]
struct Frame {
    /// The page this frame holds, or None if the frame is free.
    page_no: Option<usize>,
    data: Page,
    /// How many users are working with this page right now. A pinned page must stay.
    pin_count: u32,
    /// True if the page was changed in memory and the disk has not seen the change yet.
    dirty: bool,
    /// When the page was last fetched, as a tick of the pool's clock.
    last_used: u64,
}

/// A fixed number of frames, and a page table saying which page is in which frame.
pub struct BufferPool {
    pager: Pager,
    frames: Vec<Frame>,
    page_table: HashMap<usize, FrameId>,
    /// Counts fetches; each fetch stamps its frame with the new value.
    clock: u64,
    stats: Stats,
}

impl BufferPool {
    /// A pool of frame_count empty frames in front of the pager.
    pub fn new(pager: Pager, frame_count: usize) -> BufferPool {
        let stats = Stats { frames: frame_count, hits: 0, misses: 0, evictions: 0 };
        let empty = Frame { page_no: None, data: [0u8; PAGE_SIZE], pin_count: 0, dirty: false, last_used: 0 };
        BufferPool { pager, frames: vec![empty; frame_count], page_table: HashMap::new(), clock: 0, stats }
    }

    /// How many pages the database has.
    pub fn page_count(&self) -> usize {
        self.pager.page_count()
    }

    /// Finds page page_no in the pool, reading it from the pager if it is not there yet,
    /// and pins it. Call unpin when you are done with it.
    pub fn fetch_page(&mut self, page_no: usize) -> Result<FrameId, DbError> {
        self.clock += 1;
        if let Some(&frame) = self.page_table.get(&page_no) {
            self.frames[frame].pin_count += 1;
            self.frames[frame].last_used = self.clock;
            self.stats.hits += 1;
            return Ok(frame);
        }
        let frame = self.free_frame()?;
        self.stats.misses += 1;
        let data = self.pager.read_page(page_no)?;
        self.frames[frame] =
            Frame { page_no: Some(page_no), data, pin_count: 1, dirty: false, last_used: self.clock };
        self.page_table.insert(page_no, frame);
        Ok(frame)
    }

    /// A frame to put a page in: an empty one if there is one, or else the least recently
    /// used unpinned frame, after writing its page back if it is dirty.
    fn free_frame(&mut self) -> Result<FrameId, DbError> {
        if let Some(frame) = self.frames.iter().position(|f| f.page_no.is_none()) {
            return Ok(frame);
        }
        let victim = self
            .frames
            .iter()
            .enumerate()
            .filter(|(_, f)| f.pin_count == 0)
            .min_by_key(|(_, f)| f.last_used)
            .map(|(frame, _)| frame)
            .ok_or(DbError::NoFreeBuffer)?;

        let old = &mut self.frames[victim];
        if let Some(old_page) = old.page_no {
            if old.dirty {
                self.pager.write_page(old_page, &old.data)?;
            }
            self.page_table.remove(&old_page);
            self.stats.evictions += 1;
        }
        old.page_no = None;
        old.dirty = false;
        Ok(victim)
    }

    /// The page in a frame, to read.
    pub fn page(&self, frame: FrameId) -> &Page {
        &self.frames[frame].data
    }

    /// The page in a frame, to change. The frame is marked dirty: it must be written back.
    pub fn page_mut(&mut self, frame: FrameId) -> &mut Page {
        self.frames[frame].dirty = true;
        &mut self.frames[frame].data
    }

    /// Adds a new, empty page at the end of the database and fetches it (pinned).
    pub fn new_page(&mut self) -> Result<FrameId, DbError> {
        let page_no = self.pager.page_count();
        self.pager.write_page(page_no, &[0u8; PAGE_SIZE])?; // like Postgres: extend with zeros
        self.fetch_page(page_no)
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        self.pager.sync()
    }

    /// Says you are done with the page in this frame.
    pub fn unpin(&mut self, frame: FrameId) {
        self.frames[frame].pin_count -= 1;
    }

    /// Hits, misses and evictions so far.
    pub fn stats(&self) -> Stats {
        self.stats
    }

    /// How many users have pinned this frame.
    pub fn pin_count(&self, frame: FrameId) -> u32 {
        self.frames[frame].pin_count
    }
}
`;

const TABLE_5 = rs`
//! The users table, stored as a heap of pages: rows go into the last page until it is full,
//! then into a new one. Every page goes through the buffer pool.

use crate::error::DbError;
use crate::row;
use crate::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES, Stats};
use crate::storage::page::{self, ROWS_PER_PAGE};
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
        for page_no in 0..self.pool.page_count() {
            let frame = self.pool.fetch_page(page_no)?;
            let page_rows = page::rows(self.pool.page(frame));
            self.pool.unpin(frame); // unpin before ? can return early
            rows.extend(page_rows?);
        }
        Ok(rows)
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
`;

const META_5 = rs`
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
    /// A command minipg does not know. Holds its name, like "\dt".
    Unknown(String),
}

/// What \? prints. Laid out like psql's own help.
pub const HELP: &str = "General
  \\q                     quit minipg
  \\stats                 show buffer pool hits, misses and evictions

Help
  \\?                     show help on backslash commands
";

/// Reads a meta-command from a trimmed line that starts with a backslash.
/// Only the first word is the command: "\q now" is \q.
pub fn parse(line: &str) -> MetaCommand {
    let name = line.split_whitespace().next().unwrap_or(line);
    match name {
        "\\q" => MetaCommand::Quit,
        "\\?" => MetaCommand::Help,
        "\\stats" => MetaCommand::Stats,
        _ => MetaCommand::Unknown(name.to_string()),
    }
}
`;

const REPL_5 = rs`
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

/// Runs the REPL on the given table, until \q or the end of the input,
/// then writes the table's changed pages to disk.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run_with(mut table: Table, mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
    loop {
        write!(output, "minipg=> ")?;
        output.flush()?;

        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            break; // end of input: Ctrl+D, or the end of a piped file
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
        if let Err(err) = run_statement(line, &mut table, &mut output) {
            writeln!(output, "ERROR:  {err}")?;
        }
    }
    table.flush()
}

/// Parses one statement, runs it, and prints the result.
fn run_statement(line: &str, table: &mut Table, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    let result = executor::execute(statement, table)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`;

const FORMAT_5 = rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::executor::QueryResult;
use crate::storage::buffer_pool::Stats;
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

/// The buffer pool's counters, one per line, for \stats.
pub fn format_stats(stats: &Stats) -> String {
    format!(
        "frames: {}\nhits: {}\nmisses: {}\nevictions: {}\n",
        stats.frames, stats.hits, stats.misses, stats.evictions
    )
}
`;

// ---------- tests ----------

const BUFFER_POOL_TESTS = rs`
// p9 step 1: the buffer pool keeps pages in a fixed number of frames.
// A page that is already in a frame is not read again.
use minipg::error::DbError;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// A memory pager with pages pages, where every byte of page n is n.
fn pager_with_pages(pages: usize) -> Pager {
    let mut pager = Pager::memory();
    for n in 0..pages {
        pager.write_page(n, &[n as u8; PAGE_SIZE]).expect("the test pages should be written");
    }
    pager
}

#[test]
fn a_fetched_page_has_the_bytes_from_the_pager() {
    let mut pool = BufferPool::new(pager_with_pages(3), 4);
    let frame = pool.fetch_page(2).expect("page 2 exists and there are free frames");
    assert_eq!(pool.page(frame), &[2u8; PAGE_SIZE], "the frame should hold page 2's bytes");
    assert_eq!(pool.page_count(), 3, "the pool knows how many pages the pager has");
}

#[test]
fn fetching_the_same_page_twice_gives_the_same_frame() {
    let mut pool = BufferPool::new(pager_with_pages(3), 4);
    let first = pool.fetch_page(1).expect("page 1 exists");
    let second = pool.fetch_page(1).expect("page 1 exists");
    assert_eq!(first, second, "page 1 is already in a frame: the page table should find it there");
}

#[test]
fn different_pages_go_into_different_frames() {
    let mut pool = BufferPool::new(pager_with_pages(3), 4);
    let a = pool.fetch_page(0).expect("page 0 exists");
    let b = pool.fetch_page(1).expect("page 1 exists");
    assert_ne!(a, b, "two pages cannot share a frame");
    assert_eq!(pool.page(a), &[0u8; PAGE_SIZE], "frame a holds page 0");
    assert_eq!(pool.page(b), &[1u8; PAGE_SIZE], "frame b holds page 1");
}

#[test]
fn fetch_pins_and_unpin_unpins() {
    let mut pool = BufferPool::new(pager_with_pages(1), 2);
    let frame = pool.fetch_page(0).expect("page 0 exists");
    assert_eq!(pool.pin_count(frame), 1, "a fetched page is pinned once");
    pool.fetch_page(0).expect("page 0 exists");
    assert_eq!(pool.pin_count(frame), 2, "fetching it again pins it again");
    pool.unpin(frame);
    pool.unpin(frame);
    assert_eq!(pool.pin_count(frame), 0, "two unpins undo two fetches");
}

#[test]
fn with_every_frame_pinned_there_is_no_room() {
    let mut pool = BufferPool::new(pager_with_pages(3), 2);
    pool.fetch_page(0).expect("frame 1 of 2");
    pool.fetch_page(1).expect("frame 2 of 2");
    let err = pool.fetch_page(2).expect_err("both frames hold pinned pages: there is no room for a third");
    assert!(matches!(err, DbError::NoFreeBuffer), "expected DbError::NoFreeBuffer, got {err:?}");
    assert_eq!(err.to_string(), "no unpinned buffers available", "the message Postgres uses");
}

#[test]
fn a_page_that_does_not_exist_is_an_error() {
    let mut pool = BufferPool::new(pager_with_pages(1), 2);
    assert!(pool.fetch_page(5).is_err(), "page 5 is not in the pager");
}
`;

const BUFFER_DIRTY_TESTS = rs`
// p9 step 2: pages are changed in their frame and marked dirty.
// The disk sees the change only when the pool writes it back.
mod common;

use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// The bytes of page page_no as they are in the file right now.
fn page_on_disk(path: &str, page_no: usize) -> Vec<u8> {
    let bytes = std::fs::read(path).expect("the database file should exist");
    bytes[page_no * PAGE_SIZE..(page_no + 1) * PAGE_SIZE].to_vec()
}

#[test]
fn a_new_page_is_added_to_the_file_as_zeros() {
    let db = common::temp_db("dirty-new");
    let mut pool = BufferPool::new(Pager::open(&db).expect("the file should open"), 4);
    let frame = pool.new_page().expect("a page can be added");
    assert_eq!(pool.page_count(), 1, "the database has one page now");
    assert_eq!(pool.page(frame), &[0u8; PAGE_SIZE], "a new page starts as zeros");
    assert_eq!(pool.pin_count(frame), 1, "new_page returns the page pinned, like fetch_page");
    assert_eq!(std::fs::metadata(&db).expect("the file exists").len(), 4096, "the file already has room for the page");
}

#[test]
fn a_change_stays_in_memory_until_flush() {
    let db = common::temp_db("dirty-flush");
    let mut pool = BufferPool::new(Pager::open(&db).expect("the file should open"), 4);
    let frame = pool.new_page().expect("a page can be added");
    pool.page_mut(frame)[0] = 42;
    pool.unpin(frame);
    assert_eq!(pool.page(frame)[0], 42, "the frame has the change at once");
    assert_eq!(page_on_disk(&db, 0)[0], 0, "but the file does not: the page is dirty, not written");

    pool.flush_all().expect("flush should work");
    assert_eq!(page_on_disk(&db, 0)[0], 42, "after flush_all, the file has the change");
}

#[test]
fn flush_writes_every_dirty_page_and_only_those() {
    let db = common::temp_db("dirty-many");
    let mut pager = Pager::open(&db).expect("the file should open");
    for n in 0..3 {
        pager.write_page(n, &[0u8; PAGE_SIZE]).expect("the test pages should be written");
    }
    let mut pool = BufferPool::new(pager, 4);
    for n in [0, 2] {
        let frame = pool.fetch_page(n).expect("the page exists");
        pool.page_mut(frame)[100] = 7;
        pool.unpin(frame);
    }
    let frame = pool.fetch_page(1).expect("page 1 exists");
    pool.unpin(frame); // read, not changed: not dirty
    pool.flush_all().expect("flush should work");
    assert_eq!(page_on_disk(&db, 0)[100], 7, "page 0 was changed and flushed");
    assert_eq!(page_on_disk(&db, 1)[100], 0, "page 1 was only read");
    assert_eq!(page_on_disk(&db, 2)[100], 7, "page 2 was changed and flushed");
}
`;

const PERSIST_SYNC_TESTS_9 = rs`
// When are rows on disk?
// Updated in p9-01: changed pages wait in the buffer pool. An insert reaches the file when the
// table is flushed, which the REPL does when it ends (\q or end of input). Part 13's WAL will
// make each insert durable again, the way Postgres does it.
mod common;

use minipg::table::{Row, Table};

fn alice() -> Row {
    Row { id: 1, name: "alice".to_string(), email: "alice@example.com".to_string() }
}

#[test]
fn a_row_is_in_the_file_after_flush() {
    let db = common::temp_db("sync-flush");
    let mut table = Table::open(&db).expect("the database should open");
    table.insert(alice()).expect("the insert should work");
    table.flush().expect("flush should work");

    // The first table is still alive. A second one reads only what is really in the file.
    let rows = Table::open(&db).expect("the database should open a second time").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "after flush, the row should be in the file");
    drop(table);
}

#[test]
fn quitting_flushes() {
    let db = common::temp_db("sync-quit");
    common::run_with_args(&[&db], "insert 1 alice alice@example.com\n\\q\n");
    let rows = Table::open(&db).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "\\q should write the changed pages before minipg exits");
}

#[test]
fn the_end_of_input_flushes() {
    let db = common::temp_db("sync-eof");
    common::run_with_args(&[&db], "insert 1 alice alice@example.com\n");
    let rows = Table::open(&db).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "the end of input should also write the changed pages");
}
`;

const TABLE_POOL_TESTS = rs`
// p9 step 3: the table reads and changes its pages through the buffer pool.
mod common;

use minipg::storage::pager::Pager;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") }
}

#[test]
fn a_table_can_choose_its_pool_size() {
    let mut table = Table::from_pager(Pager::memory(), 8);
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
    let mut table = Table::from_pager(Pager::open(&path).expect("the file should open"), 8);
    for id in 1..=20 {
        table.insert(row(id)).expect("each insert should work");
    }
    table.flush().expect("flush should work");
    drop(table);
    let rows = Table::open(&path).expect("the file should open again").rows().expect("the rows should decode");
    assert_eq!(rows.len(), 20, "every row should be in the file after flush");
}
`;

const BUFFER_EVICT_TESTS = rs`
// p9 step 4: when every frame is taken, the pool evicts the least recently used unpinned page.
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
    let mut table = Table::from_pager(Pager::memory(), 1);
    for id in 1..=40 {
        table
            .insert(Row { id, name: format!("user{id}"), email: format!("user{id}@example.com") })
            .expect("each insert should work, even with one frame");
    }
    let rows = table.rows().expect("the rows should decode");
    assert_eq!(rows.len(), 40, "3 pages through 1 frame: every row should still be there");
    assert_eq!(rows[39].id, 40, "in order");
}
`;

const STATS_TESTS = rs`
// p9 step 5: the pool counts hits, misses and evictions, and \stats prints them.
mod common;

use minipg::meta::{self, MetaCommand};
use minipg::storage::buffer_pool::{BufferPool, DEFAULT_FRAMES, Stats};
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// A memory pager with pages pages of zeros.
fn pager_with_pages(pages: usize) -> Pager {
    let mut pager = Pager::memory();
    for n in 0..pages {
        pager.write_page(n, &[0u8; PAGE_SIZE]).expect("the test pages should be written");
    }
    pager
}

fn touch(pool: &mut BufferPool, page_no: usize) {
    let frame = pool.fetch_page(page_no).expect("the page should be fetched");
    pool.unpin(frame);
}

#[test]
fn a_new_pool_has_done_nothing() {
    let pool = BufferPool::new(pager_with_pages(1), 3);
    assert_eq!(pool.stats(), Stats { frames: 3, hits: 0, misses: 0, evictions: 0 }, "a new pool: 3 frames, all counters 0");
}

#[test]
fn hits_misses_and_evictions_are_counted() {
    let mut pool = BufferPool::new(pager_with_pages(3), 2);
    touch(&mut pool, 0); // miss: read page 0
    touch(&mut pool, 0); // hit
    touch(&mut pool, 1); // miss: read page 1, a free frame is left
    touch(&mut pool, 2); // miss: no free frame, evict page 0 (least recently used)
    touch(&mut pool, 1); // hit
    touch(&mut pool, 0); // miss: page 0 was evicted, evict page 2
    assert_eq!(
        pool.stats(),
        Stats { frames: 2, hits: 2, misses: 4, evictions: 2 },
        "follow the comments in the test: 2 hits, 4 misses, 2 evictions"
    );
}

#[test]
fn backslash_stats_is_a_meta_command() {
    assert_eq!(meta::parse("\\stats"), MetaCommand::Stats, "meta::parse(\"\\stats\") should return MetaCommand::Stats");
    assert!(meta::HELP.contains("\\stats"), "\\? should list \\stats");
}

#[test]
fn stats_starts_at_zero() {
    let out = common::run("\\stats\n");
    assert_eq!(
        out.stdout,
        format!("minipg=> frames: {DEFAULT_FRAMES}\nhits: 0\nmisses: 0\nevictions: 0\nminipg=> "),
        "\\stats prints four lines: frames, hits, misses, evictions"
    );
}

#[test]
fn the_second_select_is_served_from_the_pool() {
    let db = common::temp_db("stats-select");
    let mut input = String::new();
    for id in 1..=15 {
        input.push_str(&format!("insert {id} user{id} user{id}@example.com\n"));
    }
    common::run_with_args(&[&db], &input); // 15 rows: 2 pages in the file

    let out = common::run_with_args(&[&db], "select\nselect\n\\stats\n");
    assert!(
        out.stdout.ends_with(&format!("minipg=> frames: {DEFAULT_FRAMES}\nhits: 2\nmisses: 2\nevictions: 0\nminipg=> ")),
        "the first select reads pages 0 and 1 from disk (2 misses); the second finds both in the pool (2 hits). Got {:?}",
        out.stdout
    );
}
`;

export default {
  goal: 'Understand the buffer pool as a cache of pages in a fixed number of frames, then build one for minipg with pins, dirty pages, least-recently-used eviction and a \\stats command, and see why Postgres evicts with a clock sweep instead.',
  sections: [
    {
      type: 'read', id: 'cache', title: 'The buffer pool is a cache of pages',
      blocks: [
        'Run `select` twice in minipg today and the pager reads every page from the OS twice. The buffer pool keeps recently used pages in memory, so the second select finds them there.',
        { svg: `<svg viewBox="0 0 640 290" role="img" aria-label="The table asks the buffer pool for page 2. The pool looks in its page table, which maps page numbers to frames. Page 2 is in frame 0: a hit, no disk access. Page 5 is not in the table: a miss, so the pool picks a frame, asks the pager to read page 5 into it, and records it in the page table">
  <rect x="10" y="20" width="120" height="44" rx="3" class="box"/><text x="70" y="47" text-anchor="middle" class="mono">table</text>
  <path class="arrow" d="M130 42 H178"/><text x="134" y="34" class="lbl">page 2?</text>
  <rect x="180" y="10" width="450" height="190" rx="3" class="frame"/><text x="190" y="28" class="lbl">buffer pool: 4 frames of 4096 bytes</text>
  <rect x="190" y="40" width="130" height="110" rx="3" class="box"/><text x="200" y="60" class="t">page table</text>
  <text x="200" y="84" class="mono">2 -&gt; frame 0</text><text x="200" y="104" class="mono">7 -&gt; frame 1</text><text x="200" y="124" class="mono">0 -&gt; frame 3</text>
  <rect x="340" y="40" width="65" height="60" class="hot"/><text x="372" y="66" text-anchor="middle" class="mono">pg 2</text><text x="372" y="86" text-anchor="middle" class="lbl">frame 0</text>
  <rect x="410" y="40" width="65" height="60" class="box"/><text x="442" y="66" text-anchor="middle" class="mono">pg 7</text><text x="442" y="86" text-anchor="middle" class="lbl">frame 1</text>
  <rect x="480" y="40" width="65" height="60" class="ghost"/><text x="512" y="66" text-anchor="middle" class="lbl">free</text><text x="512" y="86" text-anchor="middle" class="lbl">frame 2</text>
  <rect x="550" y="40" width="65" height="60" class="box"/><text x="582" y="66" text-anchor="middle" class="mono">pg 0</text><text x="582" y="86" text-anchor="middle" class="lbl">frame 3</text>
  <text x="340" y="126" class="lbl">hit: page 2 is in frame 0, no disk access</text>
  <text x="340" y="146" class="lbl">miss: page 5 goes into a free frame</text>
  <path class="arrow-b" d="M512 160 V100"/>
  <rect x="440" y="220" width="190" height="44" rx="3" class="box"/><text x="535" y="247" text-anchor="middle" class="mono">pager: read page 5</text>
  <path class="arrow-b" d="M535 218 V170 H514"/>
  <text x="10" y="284" class="lbl">only the pool talks to the pager. Everyone else asks the pool.</text>
</svg>`, caption: 'A frame is a slot that holds one page. The page table says which page is in which frame.' },
        { terms: [
          ['frame', 'A frame is one slot in the pool, 4096 bytes, that can hold any page. The pool has a fixed number of them.'],
          ['page table', 'The page table is a `HashMap` from page number to frame. It answers "is page n in memory, and where?" in one step.'],
          ['hit', 'On a hit the page is already in a frame, so the pager reads nothing.'],
          ['miss', 'On a miss the page is not in the pool. The pool reads it from the pager into a free frame.'],
          ['eviction', 'Eviction removes a page from its frame to make room for another one.'],
        ] },
        'The frame count is fixed when the pool is made. This caps how much memory minipg uses for pages, however big the table grows. When every frame is full, the pool must evict a page before it can read a new one.',
        { mem: 'minipg\'s default is 64 frames, 64 x 4 KiB = 256 KiB, allocated once at start as a `Vec` of frames. Each page now exists in up to two caches in RAM: minipg\'s frame and the OS page cache. A miss in the pool is often still a hit in the OS page cache, a memory copy that takes about a microsecond. A miss in both costs a real disk read, about 100 microseconds on an SSD.', title: 'Two caches' },
        { pg: 'Postgres\'s pool is `shared_buffers`, 128 MB by default (16384 buffers of 8 KiB), in shared memory so every backend process sees the same pages. Its page table is a shared hash table keyed by a `BufferTag` (which file, which fork, which block). The code is `ReadBuffer` in `src/backend/storage/buffer/bufmgr.c`.' },
      ],
    },
    {
      type: 'read', id: 'pins', title: 'Pins: using a page safely',
      blocks: [
        'While the table reads rows from a frame, that page must stay in its frame. If the pool evicted it halfway, the table would read another page\'s bytes. So you **pin** a page while you use it and **unpin** it when you are done:',
        { code: rs`
let frame = pool.fetch_page(3)?;           // pin: page 3 cannot leave its frame
let rows = page::rows(pool.page(frame));   // read the bytes in the frame
pool.unpin(frame);                         // done: the pool may evict it later
let rows = rows?;`, file: 'src/table.rs' },
        'Each frame keeps a **pin count**. `fetch_page` adds 1 and `unpin` takes 1 away. The pool only evicts frames whose count is 0. If every frame is pinned, it has nowhere to put a new page, and `fetch_page` fails with Postgres\'s own message, `no unpinned buffers available`.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="Three frames with pin counts. Frame 0 holds page 2 with pin count 1, in use. Frame 1 holds page 7 with pin count 0, may be evicted. Frame 2 holds page 0 with pin count 2, in use by two callers">
  <rect x="10" y="30" width="190" height="60" class="hot"/><text x="20" y="54" class="mono">frame 0: page 2</text><text x="20" y="76" class="lbl">pins 1: in use, stays</text>
  <rect x="220" y="30" width="190" height="60" class="box"/><text x="230" y="54" class="mono">frame 1: page 7</text><text x="230" y="76" class="lbl">pins 0: may be evicted</text>
  <rect x="430" y="30" width="200" height="60" class="hot"/><text x="440" y="54" class="mono">frame 2: page 0</text><text x="440" y="76" class="lbl">pins 2: two users, stays</text>
  <text x="10" y="120" class="lbl">fetch_page adds a pin, unpin removes one. A forgotten unpin keeps the page in memory for good.</text>
</svg>`, caption: 'Only frames with zero pins are candidates for eviction.' },
        'The pool hands out a `FrameId`, a plain `usize`, and gives access through `page(frame)` and later `page_mut(frame)`. It cannot hand out a reference that lives until `unpin`. A `&Page` into the pool would borrow the whole pool, and the next `fetch_page` needs `&mut self`. With ids, the borrow lasts only as long as each call.',
        { pg: 'Postgres works the same way. `ReadBuffer` returns a `Buffer` (an integer id) with a pin on it. `BufferGetPage` gives the page\'s address, and `ReleaseBuffer` unpins. The pin count lives in each buffer\'s header (`BufferDesc`). At the end of a transaction, Postgres checks for leftover pins and reports them as a bug.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-hit', q: 'A pool has 4 frames holding pages 0, 1, 2 and 3. The table fetches page 2. What happens?', choices: ['A hit: the page table finds page 2 in its frame, with no read', 'A miss: every fetch reads from the pager', 'An eviction: the pool is full'], answer: 0,
          explain: 'Page 2 is already in the pool. The page table lookup finds its frame, and the pager is not involved.' },
        { id: 'q-pinned', q: 'A pool has 2 frames. The table fetches page 0 and page 1 and has unpinned neither. Then it fetches page 2. What happens?', choices: ['Page 0 is evicted', 'The fetch fails: no unpinned buffers available', 'The pool grows to 3 frames'], answer: 1,
          explain: 'Both frames are pinned, so neither can be evicted, and the pool never grows. The fetch returns DbError::NoFreeBuffer.' },
        { id: 'q-why-id', q: 'Why does minipg\'s `fetch_page` return a `FrameId` (a usize) instead of a `&Page`?', choices: ['A usize is faster to copy', 'A reference into the pool would keep the whole pool borrowed until unpin, so no other fetch could run', 'References cannot point into a Vec'], answer: 1,
          explain: 'With an id, the pool is borrowed only during each `page(frame)` call. The id itself borrows nothing.' },
        { id: 'q-map', q: 'What does this print?', code: rs`
use std::collections::HashMap;

fn main() {
    let mut page_table: HashMap<usize, usize> = HashMap::new();
    page_table.insert(7, 0);
    page_table.insert(3, 1);
    page_table.remove(&7);
    println!("{:?} {:?}", page_table.get(&7), page_table.get(&3));
}`, choices: ['`None Some(1)`', '`Some(0) Some(1)`', '`0 1`'], answer: 0,
          explain: 'Page 7 was removed, as an eviction does, so `get` returns None. Page 3 is still in frame 1.' },
      ],
    },
    {
      type: 'task', id: 't-frames', kind: 'build', title: 'A buffer pool with fixed frames',
      focus: 'src/storage/buffer_pool.rs',
      blocks: [
        'Create `src/storage/buffer_pool.rs`. Make all frames at the start, each empty:',
        { code: rs`
pub type FrameId = usize;

#[derive(Clone)]
struct Frame {
    page_no: Option<usize>, // None: the frame is free
    data: Page,
    pin_count: u32,
}

pub struct BufferPool {
    pager: Pager,
    frames: Vec<Frame>,
    page_table: HashMap<usize, FrameId>,
}`, file: 'src/storage/buffer_pool.rs' },
        { table: { head: ['Method', 'Does'], rows: [
          ['`new(pager, frame_count) -> BufferPool`', '`frame_count` empty frames and an empty page table'],
          ['`page_count(&self) -> usize`', 'the pager\'s page count'],
          ['`fetch_page(&mut self, page_no) -> Result<FrameId, DbError>`', 'in the page table: pin it and return its frame. Otherwise read it into a free frame, pinned once. No free frame: `DbError::NoFreeBuffer`.'],
          ['`page(&self, frame) -> &Page`', 'the bytes in a frame'],
          ['`unpin(&mut self, frame)`', 'one pin fewer'],
          ['`pin_count(&self, frame) -> u32`', 'for the tests'],
        ] } },
        'Add `NoFreeBuffer` to `DbError`, displayed as `no unpinned buffers available`. The pool does not evict yet, so a full pool is an error for now. The table does not use the pool in this step. Read `tests/buffer_pool.rs`.',
      ],
      newHere: [
        { name: '`pub type FrameId = usize;`', what: '`FrameId` is a type alias, like `Page` in lesson 8.1. It is a plain `usize`, the index of a frame in the pool\'s `Vec`.' },
        { name: '`#[derive(Clone)]` on `Frame`', what: '`#[derive(Clone)]` asks the compiler to write `.clone()` for you (lesson 1.9). Cloning a `Frame` copies every field, including the 4096 bytes.' },
        { name: '`HashMap<usize, FrameId>`', what: 'A `HashMap` maps keys to values (lesson 1.12). `get(&key)` returns `Option<&value>`, and `insert(key, value)` adds or replaces an entry.' },
        { name: '`vec![empty; frame_count]`', what: 'This makes a `Vec` of `frame_count` copies of `empty`. It clones the value, so the item type must be `Clone`.' },
        { name: '`if let Some(&frame) = self.page_table.get(&page_no)`', what: '`get` returns `Option<&usize>`. The pattern `&frame` takes the number out of the reference, so `frame` is a plain `usize`.' },
        { name: '`.position(|f| f.page_no.is_none())`', what: '`position` returns the index of the first item for which the closure returns `true`, as an `Option<usize>`. `is_none()` is `true` for a `None`.' },
        { name: '`let Some(frame) = ... else { return ...; };`', what: '`let ... else` is a `let` that must match (lesson 4.1). If the value is `None`, the `else` block runs, and it must leave the function.' },
        { name: '`assert_ne!(a, b, "...")`', what: '`assert_ne!` is the opposite of `assert_eq!`. The test fails if the two values are equal.' },
        { name: '`err.to_string()`', what: '`to_string` turns a value that has `Display` into a `String`. The test compares it with Postgres\'s message.' },
      ],
      tests: { 'tests/buffer_pool.rs': BUFFER_POOL_TESTS },
      solution: { 'src/error.rs': ERROR_1, 'src/storage/mod.rs': STORAGE_MOD_1, 'src/storage/buffer_pool.rs': POOL_1 },
      why: [
        { name: 'Every frame is made in `new`',
          what: '`vec![empty; frame_count]` allocates all the frames once, at the start.',
          why: 'The pool\'s memory is then fixed: `frame_count` x 4 KiB, however big the table grows. Postgres allocates `shared_buffers` once at start in the same way.' },
        { name: '`page_no: Option<usize>`',
          what: '`None` marks a free frame, `Some(n)` a frame holding page n.',
          why: 'An `Option` makes "free" a state the compiler knows about. A magic number such as `usize::MAX` for "free" would be easy to forget to check.' },
        { name: '`fetch_page` returns a `FrameId`',
          what: '`fetch_page` gives back the frame\'s index. You read the bytes with `page(frame)`.',
          why: 'Returning a `&Page` would keep the whole pool borrowed while you hold it. Every other `fetch_page` call needs `&mut self`, so none could run. An index borrows nothing.' },
        { name: 'A `HashMap` page table',
          what: 'It maps a page number to the frame that holds it.',
          why: 'A hit must be found without looking at every frame. With 64 frames a linear scan would also be fast. The map shows the design Postgres uses, where a pool can have thousands of buffers.' },
        { name: 'The pager lives inside the pool',
          what: '`BufferPool { pager, ... }` owns its `Pager`.',
          why: 'Only the pool talks to the pager. If the table kept the pager too, it could read a page past the cache and see an old copy.' },
        { name: '`pin_count: u32`',
          what: '`pin_count` counts the current users of the page.',
          why: 'A page can have several users at once, as the test `fetch_pins_and_unpin_unpins` shows. A `bool` could not count them. `u32` is far more than enough.' },
        { name: 'A full pool is an error for now',
          what: 'With no free frame, `fetch_page` returns `NoFreeBuffer`.',
          why: 'Eviction comes in step 4. Until then, a full pool has nowhere to put a page. The same error stays for later, for the case where every frame is pinned.' },
        { name: 'The page table is updated after the read succeeds',
          what: '`read_page(page_no)?` runs before the frame and the map change.',
          why: 'If the read fails, `?` returns with the pool unchanged. Recording the page first would leave a map entry pointing at a frame without the page.' },
        { name: '`DbError::NoFreeBuffer` with Postgres\'s text',
          what: 'The new variant displays as `no unpinned buffers available`.',
          why: 'It is the error Postgres raises in the same case. The course matches Postgres\'s messages wherever minipg has the same failure.' },
        { name: 'The tests use `Pager::memory()`',
          what: '`pager_with_pages` builds pages in memory, with no file.',
          why: 'The pool does not care where pages come from. Memory pagers make these tests fast and leave no files behind.' },
      ],
      hints: [
        'Add `pub mod buffer_pool;` to `storage/mod.rs`. The pool needs `std::collections::HashMap`, `crate::error::DbError` and `crate::storage::pager::{PAGE_SIZE, Page, Pager}`.',
        '`vec![empty; frame_count]` makes `frame_count` copies of one empty frame. It needs `Frame` to be `Clone`, which the derive gives it.',
        { code: rs`
if let Some(&frame) = self.page_table.get(&page_no) {
    self.frames[frame].pin_count += 1;
    return Ok(frame);
}` },
        'A free frame is one whose `page_no` is `None`: `self.frames.iter().position(|f| f.page_no.is_none())` gives its index, or `None` when the pool is full.',
        { code: rs`
let Some(frame) = self.frames.iter().position(|f| f.page_no.is_none()) else {
    return Err(DbError::NoFreeBuffer);
};
let data = self.pager.read_page(page_no)?;
self.frames[frame] = Frame { page_no: Some(page_no), data, pin_count: 1 };
// record the page in the page table, then return the frame` },
      ],
    },
    {
      type: 'read', id: 'dirty', title: 'Dirty pages wait in memory',
      blocks: [
        'When an insert changes a page in its frame, the copy on disk is now old. The pool marks the frame **dirty** and writes it back later: when the page is evicted, or when minipg flushes at exit.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="Timeline of one page. insert changes page 1 in frame 3 and marks it dirty. Two more inserts change it again, still in memory. At flush, the pool writes page 1 to the pager once and syncs. The disk copy is old until then">
  <text x="10" y="18" class="lbl">frame 3, holding page 1</text>
  <rect x="10" y="28" width="120" height="44" rx="3" class="hot"/><text x="20" y="48" class="mono">insert 15</text><text x="20" y="64" class="lbl">dirty</text>
  <path class="arrow" d="M130 50 H158"/>
  <rect x="160" y="28" width="120" height="44" rx="3" class="hot"/><text x="170" y="48" class="mono">insert 16</text><text x="170" y="64" class="lbl">still dirty</text>
  <path class="arrow" d="M280 50 H308"/>
  <rect x="310" y="28" width="120" height="44" rx="3" class="hot"/><text x="320" y="48" class="mono">insert 17</text><text x="320" y="64" class="lbl">still dirty</text>
  <path class="arrow" d="M430 50 H458"/>
  <rect x="460" y="28" width="170" height="44" rx="3" class="ok"/><text x="470" y="48" class="mono">flush_all</text><text x="470" y="64" class="lbl">1 write, 1 sync, clean</text>
  <path class="arrow-b" d="M545 72 V120"/>
  <rect x="10" y="122" width="620" height="40" rx="3" class="box"/><text x="20" y="147" class="mono">page 1 on disk: old until the flush</text>
  <text x="10" y="190" class="lbl">three inserts cost one page write and one fsync, instead of three of each</text>
  <text x="10" y="210" class="lbl">a crash before the flush loses all three</text>
</svg>`, caption: 'This is called write-back caching. The pool delays writes so it can combine them.' },
        'This saves a lot of writing. Part 8 wrote and synced a 4 KiB page for every 291-byte row. Now many inserts into the same page cost one write at the end.',
        'It also gives up something. Until the flush, an insert lives only in minipg\'s memory. If minipg crashes, every insert since start is lost, although each one printed `INSERT 0 1`. A clean exit (`\\q` or the end of input) flushes, so normal use loses nothing.',
        { pg: 'Postgres has the same gap and closes it with the write-ahead log. At commit it writes and fsyncs a small WAL record describing the change, then leaves the dirty page in `shared_buffers`. The checkpointer and background writer write dirty pages later. After a crash, Postgres replays the WAL to redo changes that never reached the table files. minipg builds this in part 13, and its inserts become durable again.' },
        'Adding a page now also goes through the pool. `new_page` writes a page of zeros at the end of the file through the pager, so the file has room for it, then fetches it like any other page. Postgres extends a table the same way, with a zero-filled block.',
      ],
    },
    {
      type: 'task', id: 't-dirty', kind: 'build', title: 'Track dirty pages',
      focus: 'src/storage/buffer_pool.rs',
      blocks: [
        'Give `Frame` a `dirty: bool` field, false when a page is read. Then add three methods:',
        { table: { head: ['Method', 'Does'], rows: [
          ['`page_mut(&mut self, frame) -> &mut Page`', 'the bytes in a frame, to change. Marks the frame dirty.'],
          ['`new_page(&mut self) -> Result<FrameId, DbError>`', 'writes a zero page at `page_count()` through the pager, then fetches it (pinned)'],
          ['`flush_all(&mut self) -> Result<(), DbError>`', 'writes every dirty page with `pager.write_page`, marks it clean, then calls `pager.sync()` once'],
        ] } },
        'Read `tests/buffer_dirty.rs`. One test checks the file before and after `flush_all`, to show that a change waits in memory until the flush.',
      ],
      newHere: [
        { name: '`-> &mut Page`', what: 'A method can return a mutable reference into its own data. The caller may change the page through it, and the pool stays borrowed until the caller is done with it.' },
        { name: '`pool.page_mut(frame)[0] = 42;`', what: 'This calls `page_mut`, then sets byte 0 of the returned page. The borrow ends at the `;`.' },
        { name: '`for frame in &mut self.frames`', what: 'The loop gets a mutable reference to each item of the `Vec`, so the body can change the frames in place.' },
        { name: '`bytes[a..b].to_vec()` in the tests', what: '`to_vec` copies a range of bytes into a new `Vec<u8>` that the caller owns.' },
        { name: '`for n in [0, 2]`', what: 'The loop runs over the items of an array, here the two numbers 0 and 2.' },
      ],
      tests: { 'tests/buffer_dirty.rs': BUFFER_DIRTY_TESTS },
      solution: { 'src/storage/buffer_pool.rs': POOL_2 },
      why: [
        { name: '`dirty: bool` on each frame',
          what: 'It records that the page in memory differs from the disk.',
          why: 'Only dirty pages need writing back. A page that was only read can be dropped from its frame for free.' },
        { name: '`page_mut` marks the frame dirty',
          what: 'Asking for mutable access sets `dirty = true`, whether or not the caller then changes a byte.',
          why: 'The pool cannot see what the caller does with the `&mut Page`. Assuming a change is safe, since the worst case is one extra write. That is why the table checks for room with `page` before it calls `page_mut`.' },
        { name: '`new_page` writes zeros through the pager first',
          what: 'The file grows by one page of zeros, then the pool fetches that page.',
          why: 'The pager only reads pages that exist, so the page must be in the file before `fetch_page` can load it. Postgres extends a table with a zero-filled block in the same way. A page of zeros already reads as "0 rows".' },
        { name: '`flush_all` syncs once at the end',
          what: 'It writes every dirty page, then calls `sync` one time.',
          why: 'An fsync is the slow part. One sync after all the writes makes them durable together.' },
        { name: 'Two borrows of `self` at once in `flush_all`',
          what: 'The loop holds `&mut self.frames` while the body calls `self.pager.write_page`.',
          why: 'Rust tracks borrows per field. `self.frames` and `self.pager` are different fields, so both borrows are allowed. Calling a method on `self` itself, such as `self.page_count()`, would borrow all of `self` and fail here.' },
        { name: 'Mark clean only after the write succeeds',
          what: '`frame.dirty = false` comes after `write_page(...)?`.',
          why: 'If the write fails, `?` returns and the frame stays dirty. A later flush tries again, and the change is not forgotten.' },
        { name: 'The test reads the file before and after `flush_all`',
          what: '`a_change_stays_in_memory_until_flush` checks the raw file at both moments.',
          why: 'It shows write-back caching directly. The change is in the frame, absent from the file, then present after the flush.' },
      ],
      hints: [
        'Every place that builds a `Frame` needs the new field: the empty frame in `new` and the loaded frame in `fetch_page`. The compiler lists them.',
        { code: rs`
pub fn page_mut(&mut self, frame: FrameId) -> &mut Page {
    self.frames[frame].dirty = true;
    &mut self.frames[frame].data
}` },
        '`new_page` is three lines: `let page_no = self.pager.page_count();`, write `&[0u8; PAGE_SIZE]` there, then `self.fetch_page(page_no)`.',
        { code: rs`
for frame in &mut self.frames {
    if let Some(page_no) = frame.page_no {
        if frame.dirty {
            // write it through self.pager, then mark it clean
        }
    }
}
self.pager.sync()` },
        'Inside the loop, `frame` borrows `self.frames` while you call `self.pager.write_page`. Rust allows this because the two borrows are of different fields of `self`.',
      ],
    },
    {
      type: 'task', id: 't-table-pool', kind: 'build', title: 'Run the table through the pool',
      focus: 'src/table.rs', tryInput: 'insert 1 alice alice@example.com\nselect\n\\q\n',
      blocks: [
        'Switch the table from `pager: Pager` to `pool: BufferPool`. Every page access now goes through `fetch_page`, `page` or `page_mut`, and `unpin`.',
        { table: { head: ['Item', 'Does'], rows: [
          ['`DEFAULT_FRAMES` in `buffer_pool.rs`', '64, used by `Table::new()` and `Table::open(path)`'],
          ['`Table::from_pager(pager, frames) -> Table`', 'a table with a pool of any size, for tests'],
          ['`insert`', 'if the last page has room, push the row into it with `page_mut`. Otherwise use `new_page`. No sync.'],
          ['`rows`', 'fetch each page, read its rows, unpin it'],
          ['`flush(&mut self)`', 'calls `flush_all`'],
          ['`repl::run_with`', 'calls `table.flush()` when the loop ends, at `\\q` or the end of input'],
        ] } },
        { note: '`tests/persist_sync.rs` checked that a row was in the file the moment `insert` returned. That is no longer true, so it is replaced. The new version checks that the row is in the file after `flush`, after `\\q` and after the end of input.', title: 'Old tests, updated' },
      ],
      newHere: [
        { name: '`Table::from_pager(pager, frames)`', what: '`from_pager` is a new constructor that takes a ready `Pager` and a frame count. Tests use it to pick a small pool.' },
        { name: '`break` in the REPL loop', what: '`break` leaves the `loop` and carries on with the code after it (lesson 1.3). `return` would leave the whole function.' },
        { name: '`assert_eq!(rows, vec![alice()], ...)`', what: 'This compares two `Vec<Row>` item by item. It works because `Row` derives `PartialEq`.' },
      ],
      tests: { 'tests/persist_sync.rs': PERSIST_SYNC_TESTS_9, 'tests/table_pool.rs': TABLE_POOL_TESTS },
      solution: { 'src/storage/buffer_pool.rs': POOL_3, 'src/table.rs': TABLE_3, 'src/repl.rs': REPL_3 },
      why: [
        { name: '`Table { pool: BufferPool }`',
          what: 'The table swaps its pager for a pool. The pool owns the pager.',
          why: 'Every page access now goes through the cache. The table cannot reach the pager by mistake and read an old copy of a page.' },
        { name: '`DEFAULT_FRAMES` = 64',
          what: 'Tables made with `new` and `open` get 64 frames, 256 KiB.',
          why: 'It is a small, round number we chose for learning. It holds about 900 rows, so most of your experiments never evict. Postgres defaults to 16384 buffers.' },
        { name: 'Tests pick the frame count with `from_pager`',
          what: '`new` and `open` both call `from_pager` with the default.',
          why: 'Normal callers never think about frames, so `open` takes no count. Tests that need a tiny pool, or a memory pager, call `from_pager` directly. All three constructors share one line of real code.' },
        { name: 'In `rows`, unpin before `?`',
          what: '`page::rows(...)` is stored as a `Result`, the frame is unpinned, and only then does `?` check it.',
          why: 'If `?` came first, a corrupt page would return early and leave its frame pinned forever. After enough of those, every frame is pinned and the pool stops working.',
          blocks: [{ code: rs`
let page_rows = page::rows(self.pool.page(frame))?;  // an error returns here...
self.pool.unpin(frame);                               // ...and this never runs
` }] },
        { name: 'Check for room with `page`, then change with `page_mut`',
          what: '`insert` reads the row count through `page(frame)` first.',
          why: '`page_mut` marks the frame dirty. Calling it on a full page would cause a pointless write of a page that did not change.' },
        { name: 'Unpin on both paths of `insert`',
          what: 'The page that had room is unpinned before `return Ok(())`, and a full page is unpinned before moving on to `new_page`.',
          why: 'Every `fetch_page` and `new_page` needs exactly one `unpin`. Each early exit is a place where it is easy to forget one.' },
        { name: 'No sync in `insert`',
          what: 'An insert changes a page in its frame and returns.',
          why: 'This is write-back caching, where many inserts into one page cost one write at flush. The cost is that a crash loses every insert since the last flush, although each printed `INSERT 0 1`. Part 13 adds a WAL that makes inserts durable again.' },
        { name: '`break` and one `table.flush()` at the end of `run_with`',
          what: 'Both `\\q` and the end of input leave the loop, and the function ends by flushing.',
          why: 'With two `return Ok(())` lines, each exit would need its own flush. One exit point means no path can skip it. The flush\'s `Result` becomes the function\'s result, so a failed write is reported.' },
        { name: '`persist_sync.rs` is replaced',
          what: 'The old test said a row is in the file as soon as `insert` returns. The new one checks after `flush`, `\\q` and the end of input.',
          why: 'That promise is no longer true, so the test that stated it must change. The file now records the new rule.' },
      ],
      hints: [
        'Unpin on every path. Read what you need from the page, unpin, and only then use `?` on the result. An early return between fetch and unpin leaves the page pinned forever.',
        { code: rs`
for page_no in 0..self.pool.page_count() {
    let frame = self.pool.fetch_page(page_no)?;
    let page_rows = page::rows(self.pool.page(frame));
    self.pool.unpin(frame);
    rows.extend(page_rows?);
}` },
        'In `insert`, check for room before you call `page_mut`, so a full page is not marked dirty: `page::row_count(self.pool.page(frame)) < ROWS_PER_PAGE`.',
        { code: rs`
let frame = self.pool.new_page()?;
page::push_row(self.pool.page_mut(frame), &bytes);
self.pool.unpin(frame);
Ok(())` },
        'In `repl.rs`, change both `return Ok(())` lines in the loop to `break`, and end `run_with` with `table.flush()`. Its `Result` becomes the function\'s result.',
      ],
    },
    {
      type: 'read', id: 'eviction', title: 'Which page to evict',
      blocks: [
        'When every frame is full, the pool must evict one unpinned page. A good choice is the page that will not be needed for the longest time. The pool cannot know the future, so it guesses from the past: the page **least recently used** (LRU) is probably the least needed.',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Two frames. Fetch page 0 at tick 1, page 1 at tick 2, page 0 again at tick 3. Page 0 now has last used 3 and page 1 has 2. Fetching page 2 evicts page 1, the smaller tick, and page 2 takes its frame">
  <text x="10" y="18" class="lbl">each fetch adds 1 to the pool's clock and stamps the frame with it</text>
  <text x="10" y="48" class="mono">fetch 0</text><text x="120" y="48" class="lbl">miss, frame 0, last used 1</text>
  <text x="10" y="72" class="mono">fetch 1</text><text x="120" y="72" class="lbl">miss, frame 1, last used 2</text>
  <text x="10" y="96" class="mono">fetch 0</text><text x="120" y="96" class="lbl">hit, frame 0, last used 3</text>
  <text x="10" y="120" class="mono">fetch 2</text><text x="120" y="120" class="lbl">pool full: evict the smallest stamp</text>
  <rect x="400" y="36" width="110" height="60" class="box"/><text x="410" y="60" class="mono">frame 0</text><text x="410" y="82" class="lbl">page 0, used 3</text>
  <rect x="520" y="36" width="110" height="60" class="err"/><text x="530" y="60" class="mono">frame 1</text><text x="530" y="82" class="lbl">page 1, used 2</text>
  <path class="arrow-o" d="M575 96 V140"/>
  <rect x="520" y="142" width="110" height="60" class="ok"/><text x="530" y="166" class="mono">frame 1</text><text x="530" y="188" class="lbl">page 2, used 4</text>
  <text x="10" y="170" class="lbl">evicting a dirty page writes it to the pager first</text>
  <text x="10" y="190" class="lbl">then its page table entry is removed and the frame is reused</text>
  <text x="10" y="230" class="lbl">finding the victim scans every frame: fine for 64 frames, slow for 16384</text>
</svg>`, caption: 'minipg\'s LRU is a counter and a stamp per frame.' },
        'Iterators make the search short. Keep only unpinned frames, take the one with the smallest `last_used`, and get its index:',
        { code: rs`
struct Frame { pin_count: u32, last_used: u64 }

fn main() {
    let frames = vec![
        Frame { pin_count: 0, last_used: 3 },
        Frame { pin_count: 0, last_used: 2 },
        Frame { pin_count: 1, last_used: 1 }, // the oldest, but pinned
    ];
    let victim = frames
        .iter()
        .enumerate()
        .filter(|(_, f)| f.pin_count == 0)
        .min_by_key(|(_, f)| f.last_used)
        .map(|(index, _)| index);
    println!("{victim:?}");
}`, run: true },
        { terms: [
          ['`.enumerate()`', '`enumerate` pairs each item with its index, giving `(0, frame)`, `(1, frame)` and so on.'],
          ['`.filter(|(_, f)| f.pin_count == 0)`', '`filter` keeps only the pairs for which the closure returns `true`. `(_, f)` takes the pair apart and ignores the index with `_`.'],
          ['`.min_by_key(|(_, f)| f.last_used)`', '`min_by_key` returns the item whose key is smallest, as an `Option`. It is `None` when no items are left, here when every frame is pinned.'],
          ['`.map(|(index, _)| index)`', 'On an `Option`, `map` changes the value inside a `Some` and leaves `None` alone. Here it keeps only the index.'],
        ] },
        { h: 'Why Postgres uses a clock sweep' },
        'Exact LRU needs an update on every hit, to move the page to the front of a list. Postgres has many backend processes reading `shared_buffers` at once. A single list that every hit must change would need a lock around it, and the processes would queue for that lock.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Clock sweep: buffers in a circle, each with a usage count. A hit adds 1 to the buffer's count, up to 5, with no lock. To find a victim, the clock hand moves around, lowering each unpinned buffer's count by 1, and takes the first buffer it finds at 0">
  <circle cx="160" cy="115" r="85" class="frame"/>
  <rect x="135" y="14" width="50" height="34" class="box"/><text x="160" y="36" text-anchor="middle" class="mono">3</text>
  <rect x="225" y="55" width="50" height="34" class="box"/><text x="250" y="77" text-anchor="middle" class="mono">1</text>
  <rect x="225" y="140" width="50" height="34" class="ok"/><text x="250" y="162" text-anchor="middle" class="mono">0</text>
  <rect x="135" y="182" width="50" height="34" class="box"/><text x="160" y="204" text-anchor="middle" class="mono">5</text>
  <rect x="45" y="140" width="50" height="34" class="box"/><text x="70" y="162" text-anchor="middle" class="mono">2</text>
  <rect x="45" y="55" width="50" height="34" class="box"/><text x="70" y="77" text-anchor="middle" class="mono">4</text>
  <path class="arrow-o" d="M160 115 L240 72"/><text x="168" y="112" class="lbl">hand</text>
  <text x="320" y="40" class="lbl">each buffer has a usage count, 0 to 5</text>
  <text x="320" y="64" class="lbl">a hit adds 1 to the count. Nothing else moves.</text>
  <text x="320" y="88" class="lbl">to find a victim, the hand moves one buffer at a time,</text>
  <text x="320" y="106" class="lbl">lowers its count by 1, and stops at the first</text>
  <text x="320" y="124" class="lbl">unpinned buffer whose count is already 0</text>
  <text x="320" y="160" class="lbl">here the hand lowers 1 to 0, then stops at the</text>
  <text x="320" y="178" class="lbl">green buffer, which is at 0</text>
  <text x="320" y="210" class="lbl">busy pages keep a high count and survive several sweeps</text>
</svg>`, caption: 'A clock sweep is close to LRU and needs no shared list.' },
        'A hit changes one counter inside its own buffer header, with an atomic operation and no lock. Only a process that needs a free buffer moves the hand. Pages used often keep a high count and survive many passes, so the result is close to LRU at a much lower cost.',
        { pg: 'The clock sweep is `StrategyGetBuffer` in `src/backend/storage/buffer/freelist.c`. The usage count stops at `BM_MAX_USAGE_COUNT`, 5. Big sequential scans use a small ring of 256 KiB of buffers instead of the whole pool (`BAS_BULKREAD`), so one scan of a huge table does not evict everything else. Pure LRU has exactly that weakness: one scan of a table bigger than the pool pushes out every hot page.' },
        { mem: 'minipg\'s LRU scans every frame to find the smallest stamp. With 64 frames that is 64 comparisons, which takes well under a microsecond next to a page read. Postgres with 16384 buffers and many processes needs the cheaper per-hit cost of the clock.', title: 'Why LRU is fine for minipg' },
      ],
    },
    {
      type: 'task', id: 't-evict', kind: 'build', title: 'Evict the least recently used page',
      focus: 'src/storage/buffer_pool.rs',
      blocks: [
        'Add `last_used: u64` to `Frame` and `clock: u64` to the pool. Every `fetch_page` adds 1 to the clock and stamps the frame it returns, on a hit and on a miss.',
        'Replace the "no free frame" error with a private method, `fn free_frame(&mut self) -> Result<FrameId, DbError>`. It returns a free frame if there is one. Otherwise it picks the unpinned frame with the smallest `last_used`. A dirty victim is written to the pager first. Then its page leaves the page table and the frame becomes free. If every frame is pinned, it returns `DbError::NoFreeBuffer`.',
        'Read `tests/buffer_evict.rs`. The last test runs a 3-page table through a pool of one frame.',
      ],
      newHere: [
        { name: '`last_used: u64` and `clock: u64`', what: '`u64` is an unsigned 64-bit integer. A counter of that size would take thousands of years to run out at a billion fetches per second.' },
        { name: 'The iterator chain `enumerate`, `filter`, `min_by_key`, `map`', what: 'The chain finds the index of the unpinned frame with the smallest `last_used`, or `None` if every frame is pinned (section above).' },
        { name: '`.ok_or(DbError::NoFreeBuffer)?`', what: '`ok_or`, from lesson 1.16, turns an `Option` into a `Result`. `Some(x)` becomes `Ok(x)` and `None` becomes `Err` of the given error, which `?` then returns.' },
        { name: '`let old = &mut self.frames[victim];`', what: '`old` is a mutable reference to one frame. The next lines read and change the frame through it.' },
        { name: '`self.page_table.remove(&old_page)`', what: '`remove` deletes the entry for that key from the `HashMap`.' },
        { name: '`fn touch(pool: &mut BufferPool, page_no: usize) -> usize` in the tests', what: '`touch` is a test helper that fetches a page and unpins it at once, like a quick read. It returns the frame it used.' },
      ],
      tests: { 'tests/buffer_evict.rs': BUFFER_EVICT_TESTS },
      solution: { 'src/storage/buffer_pool.rs': POOL_4 },
      why: [
        { name: 'A counter measures "recently"',
          what: 'Each `fetch_page` adds 1 to `clock` and stamps the frame with it.',
          why: 'Only the order of uses matters, and a counter gives an exact order. Reading the system clock costs more and two fetches can get the same time.' },
        { name: 'Stamp on a hit and on a miss',
          what: 'Both branches of `fetch_page` set `last_used = self.clock`.',
          why: 'A page read from disk is in use at that moment too. Without the stamp on a miss, a fresh page would look old and be evicted next.' },
        { name: 'LRU by scanning every frame',
          what: '`free_frame` looks at all frames to find the smallest stamp.',
          why: 'With 64 frames the scan is a handful of comparisons next to a page read. Exact LRU with a linked list is faster for huge pools and much more code. Postgres uses a clock sweep for reasons the section above explains.' },
        { name: 'A free frame is used before evicting',
          what: '`free_frame` first looks for a frame with no page.',
          why: 'An empty frame costs nothing to use. Evicting while frames are empty would throw away cached pages for no reason.' },
        { name: '`free_frame` ends with `ok_or(...)?`',
          what: 'The chain ends in an `Option`, and `ok_or` plus `?` handles the `None`.',
          why: 'A `match` with `Some(i) => i` and `None => return Err(...)` would do the same in four more lines. `let ... else` would also work. This form keeps the chain in one expression.' },
        { name: 'A dirty victim is written before its frame is reused',
          what: '`write_page` runs if `old.dirty` is true, before the frame is cleared.',
          why: 'The frame holds the only copy of the change, so overwriting it first would lose the insert. There is no sync here. The write gives the bytes to the OS, and `flush_all` syncs later.' },
        { name: '`self.pager` while `old` borrows `self.frames`',
          what: '`old` is a `&mut` into `self.frames`, and the body still calls `self.pager.write_page`.',
          why: 'As in `flush_all`, the two borrows are of different fields, so Rust allows them together.' },
        { name: 'The page leaves the page table',
          what: '`self.page_table.remove(&old_page)` drops the mapping for the evicted page.',
          why: 'Otherwise a later fetch of that page would find the old frame and read whatever page lives there now.' },
        { name: '`free_frame` is private',
          what: 'It has no `pub`.',
          why: 'Only `fetch_page` should pick frames. Code outside could otherwise empty a frame that someone still uses.' },
        { name: 'The test `a_table_bigger_than_the_pool_still_works`',
          what: 'It inserts 40 rows into a table with a pool of one frame.',
          why: 'Every page access evicts the page before. It proves the table works in a fixed amount of memory, and that unpins happen on every path. A missed unpin would fail it at once with `NoFreeBuffer`.' },
      ],
      hints: [
        'Start `fetch_page` with `self.clock += 1;`. In the hit branch, set `self.frames[frame].last_used = self.clock;`. In the miss branch, put `last_used: self.clock` in the new `Frame`.',
        'In `fetch_page`, `let frame = self.free_frame()?;` replaces the `let ... else` that returned `NoFreeBuffer`.',
        { code: rs`
let victim = self
    .frames
    .iter()
    .enumerate()
    .filter(|(_, f)| f.pin_count == 0)
    .min_by_key(|(_, f)| f.last_used)
    .map(|(frame, _)| frame)
    .ok_or(DbError::NoFreeBuffer)?;` },
        { code: rs`
let old = &mut self.frames[victim];
if let Some(old_page) = old.page_no {
    if old.dirty {
        // write old.data to old_page through self.pager
    }
    self.page_table.remove(&old_page);
}
old.page_no = None;
old.dirty = false;
Ok(victim)` },
      ],
      after: [
        'minipg can now work with a table of any size in a fixed amount of memory. The table never knows whether a page came from a frame or from the disk.',
      ],
    },
    {
      type: 'read', id: 'stats', title: 'Measuring the cache',
      blocks: [
        'The hit rate tells you how much a cache helps. Postgres counts hits and reads for every table. minipg will count them too and print them with a new meta-command:',
        { terminal: 'minipg=> select\n...\nminipg=> select\n...\nminipg=> \\stats\nframes: 64\nhits: 2\nmisses: 2\nevictions: 0\nminipg=> ' },
        'That table has two pages. The first select read both from disk (2 misses). The second found both in the pool (2 hits). With a pool of one frame, the same two selects give 4 misses and 3 evictions.',
        { pg: 'In Postgres, `SELECT blks_hit, blks_read FROM pg_stat_database WHERE datname = current_database();` shows hits and misses, and `pg_statio_user_tables` shows them per table. `EXPLAIN (ANALYZE, BUFFERS)` shows `shared hit=` and `read=` for one query. The `pg_buffercache` extension lists what is in every buffer right now.' },
      ],
    },
    {
      type: 'task', id: 't-stats', kind: 'build', title: 'Show stats with \\stats',
      focus: 'src/storage/buffer_pool.rs', tryInput: 'insert 1 alice alice@example.com\nselect\nselect\n\\stats\n\\q\n',
      blocks: [
        'Count what the pool does, and show it with `\\stats`:',
        { code: rs`
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stats {
    pub frames: usize,
    pub hits: u64,      // fetch found the page in a frame
    pub misses: u64,    // fetch read the page from the pager
    pub evictions: u64, // a page was pushed out of its frame
}`, file: 'src/storage/buffer_pool.rs' },
        { steps: [
          'The pool keeps a `Stats` (with `frames` set in `new`), counts in `fetch_page` and `free_frame`, and returns a copy from `stats()`. `Table::stats()` passes it on.',
          '`meta.rs` gets a `Stats` variant for `\\stats`, and a line in `HELP`.',
          '`format.rs` gets `format_stats(&Stats) -> String`: four lines, `frames: 64`, `hits: 2`, `misses: 2`, `evictions: 0`.',
          '`repl.rs` writes `format::format_stats(&table.stats())` for `MetaCommand::Stats`.',
        ] },
        'Read `tests/stats.rs`. Its second test follows one fetch sequence line by line in comments.',
      ],
      newHere: [
        { name: '`#[derive(Debug, Clone, Copy, PartialEq)]`', what: '`Debug` lets `{:?}` print the struct, `Clone` gives `.clone()`, and `PartialEq` gives `==`. `Copy` means that assigning or returning a `Stats` copies it bit for bit, and the original stays usable. Only types made of plain values, such as numbers, can be `Copy`.' },
        { name: '`pub` on each field of `Stats`', what: 'Fields are private unless marked `pub`. Public fields let `format.rs` and the tests read them directly and build a `Stats` with `Stats { frames: 3, ... }`.' },
        { name: '`"\\\\stats"` in Rust code', what: 'Inside a Rust string, `\\\\` is one backslash. So `"\\\\stats"` is the text `\\stats`.' },
      ],
      tests: { 'tests/stats.rs': STATS_TESTS },
      solution: { 'src/storage/buffer_pool.rs': POOL_5, 'src/table.rs': TABLE_5, 'src/meta.rs': META_5, 'src/repl.rs': REPL_5, 'src/format.rs': FORMAT_5 },
      why: [
        { name: 'The counters live in a `Stats` struct',
          what: 'The counters travel together as one value.',
          why: 'Tests compare all four at once with one `assert_eq!`. A new counter later is one more field and no new methods.' },
        { name: '`Stats` derives `Copy`',
          what: '`stats()` returns `self.stats`, a copy.',
          why: 'Four numbers are cheap to copy. The caller gets a snapshot, and the pool goes on counting in its own. Returning `&Stats` would keep the pool borrowed while the REPL prints.' },
        { name: '`frames` lives in `Stats`',
          what: 'The frame count is set once in `new`.',
          why: '`\\stats` prints it beside the counters, and one struct gives `format_stats` everything it needs.' },
        { name: 'Where each counter goes up',
          what: 'A hit counts in the page-table branch, and a miss after `free_frame` succeeds. An eviction counts when the victim held a page.',
          why: 'A miss is counted only when the read will happen. Taking a free empty frame is not an eviction, since no page was pushed out.' },
        { name: '`Table::stats()` passes the pool\'s stats on',
          what: 'The REPL asks the table, and the table asks the pool.',
          why: 'The REPL only knows the table. Reaching into `table.pool` would need the field to be public.' },
        { name: '`format_stats` lives in `format.rs`',
          what: 'It builds the four lines as a `String`. The REPL writes it.',
          why: 'All output text lives in `format.rs`, as decided in part 5. A pure function that returns a `String` is easy to test without a REPL.' },
        { name: 'A variant, a `HELP` line and a `match` arm',
          what: 'The command needs `MetaCommand::Stats`, a line in `HELP`, and one arm each in `meta::parse` and `repl.rs`.',
          why: 'This is how every meta-command is added since part 4. The `match` in `repl.rs` will not compile until the new variant has an arm, so you cannot forget it.' },
        { name: 'The test counts by hand',
          what: '`hits_misses_and_evictions_are_counted` notes in a comment what each `touch` does.',
          why: 'The expected numbers come from following LRU step by step. Reading the comments, you can check the rule yourself.' },
      ],
      hints: [
        'Count a hit in the page-table branch of `fetch_page`, a miss after `free_frame` succeeds, and an eviction in `free_frame` when the victim held a page.',
        '`Stats` derives `Copy`, so `pub fn stats(&self) -> Stats { self.stats }` returns a copy and the pool keeps counting in its own.',
        { code: rs`
// src/meta.rs
"\\stats" => MetaCommand::Stats,` },
        { code: rs`
pub fn format_stats(stats: &Stats) -> String {
    format!(
        "frames: {}\nhits: {}\nmisses: {}\nevictions: {}\n",
        // the four fields
    )
}` },
        'The new `match` arm in `repl.rs` borrows the table while the loop owns it. That works because `stats()` takes `&self` and returns a value.',
      ],
      after: [
        'Try `\\stats` in the Run tab after a few inserts and selects. Each insert scans the whole table for duplicates, so the hits climb fast. The B-tree index in part 10 replaces that scan with a few page reads.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-pool', q: 'Draw a buffer pool with 4 frames, its page table and the pager. Show what happens on a hit and on a miss.', draw: true,
          a: 'The page table maps page numbers to frames. On a hit, fetch_page finds the page in the table, pins its frame and returns it, with no read. On a miss, the pool takes a free frame (or evicts the least recently used unpinned page, writing it first if dirty), reads the page from the pager into it, records it in the page table and pins it.' },
        { id: 'r-pin', q: 'What is a pin, and what goes wrong if you forget to unpin?', a: 'A pin count says how many users are using a page in a frame. Pinned frames are never evicted. A forgotten unpin keeps the page in memory for good. After enough of them every frame is pinned, so fetch_page fails with "no unpinned buffers available".' },
        { id: 'r-dirty', q: 'What does "dirty" mean, when are dirty pages written, and what does minipg give up by waiting?', a: 'The page changed in its frame and the disk copy is old. It is written when it is evicted or at flush (\\q or end of input). Many changes cost one write, but a crash loses every change since the last flush, even after INSERT 0 1. Part 13\'s WAL fixes this, as it does in Postgres.' },
        { id: 'r-clock', q: 'Why does Postgres use a clock sweep instead of exact LRU?', a: 'Exact LRU must update a shared list on every hit, which needs a lock that many backends would wait on. The clock sweep only adds 1 to a usage count in the buffer on a hit (up to 5). A hand moves around the buffers only when one is needed, lowering counts and taking the first unpinned buffer at 0. It is close to LRU and much cheaper under concurrency.' },
      ],
    },
  ],
};
