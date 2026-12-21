const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// 01-crc
const CRC = {
  'src/lib.rs': rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod access;
pub mod catalog;
pub mod database;
pub mod error;
pub mod exec;
pub mod meta;
pub mod repl;
pub mod row;
pub mod sql;
pub mod storage;
pub mod table;
pub mod wal;
`,
  'src/wal.rs': rs`
//! The write-ahead log (WAL): every change is written here, and synced, before the
//! data files change. After a crash, the log is replayed to bring the changes back.

/// The CRC-32 of some bytes: a 32-bit checksum. Change any bit of the bytes and the CRC
/// changes too, so a record whose CRC does not match was damaged or only half written.
/// This is the common CRC-32 (the one zip uses). Postgres uses a close cousin, CRC-32C.
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            // Shift one bit out. If it was a 1, fold in the polynomial.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
`,
};
const CRC_TESTS = {
  'tests/wal_crc.rs': rs`
// p13-01 step 1: a checksum, so the log can tell a whole record from a damaged one.
use minipg::wal;

#[test]
fn the_crc_of_the_standard_check_string_is_cbf43926() {
    assert_eq!(wal::crc32(b"123456789"), 0xCBF4_3926, "every CRC-32 gives 0xCBF43926 for the bytes of \"123456789\"");
}

#[test]
fn the_crc_of_nothing_is_zero() {
    assert_eq!(wal::crc32(b""), 0, "no bytes: the start value 0xFFFFFFFF, inverted at the end, gives 0");
}

#[test]
fn one_changed_bit_changes_the_crc() {
    let page = [7u8; 4096];
    let mut damaged = page;
    damaged[1000] ^= 0b0000_0100; // flip one bit in the middle
    assert_ne!(wal::crc32(&page), wal::crc32(&damaged), "a single flipped bit must give a different CRC");
}

#[test]
fn the_order_of_the_bytes_matters() {
    assert_ne!(wal::crc32(b"ab"), wal::crc32(b"ba"), "the same bytes in another order give another CRC");
}
`,
};

// 02-encode
const ENCODE = {
  'src/wal.rs': rs`
//! The write-ahead log (WAL): every change is written here, and synced, before the
//! data files change. After a crash, the log is replayed to bring the changes back.
//!
//! The log is a file of records, one after the other. Each record is
//!
//!   bytes 0..4    length of the whole record, header included (u32 little-endian)
//!   bytes 4..8    CRC-32 of the bytes after the header (u32 little-endian)
//!   byte  8       kind: 1 = page image, 2 = commit
//!
//! and a page image goes on with
//!
//!   bytes 9..13   page number (u32 little-endian)
//!   byte  13      length n of the file name
//!   then          the file name (n bytes of UTF-8, like 16384 or 16384.idx)
//!   then          the page: PAGE_SIZE bytes

use crate::storage::pager::Page;

/// Bytes before the body of a record: its length and its CRC.
pub const HEADER_SIZE: usize = 8;
/// The kind byte of a page image.
pub const PAGE: u8 = 1;
/// The kind byte of a commit.
pub const COMMIT: u8 = 2;

/// One entry in the log.
#[derive(Debug, Clone, PartialEq)]
pub enum Record {
    /// The new contents of one page of one file: a full-page image.
    Page { file: String, page_no: u32, image: Box<Page> },
    /// The pages logged since the last commit belong to a transaction that has committed.
    Commit,
}

/// The bytes of a record, as they go into the log file.
pub fn encode(record: &Record) -> Vec<u8> {
    let mut body = Vec::new();
    match record {
        Record::Page { file, page_no, image } => {
            body.push(PAGE);
            body.extend_from_slice(&page_no.to_le_bytes());
            body.push(file.len() as u8);
            body.extend_from_slice(file.as_bytes());
            body.extend_from_slice(&image[..]);
        }
        Record::Commit => body.push(COMMIT),
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&((HEADER_SIZE + body.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&crc32(&body).to_le_bytes());
    bytes.extend_from_slice(&body);
    bytes
}

/// The CRC-32 of some bytes: a 32-bit checksum. Change any bit of the bytes and the CRC
/// changes too, so a record whose CRC does not match was damaged or only half written.
/// This is the common CRC-32 (the one zip uses). Postgres uses a close cousin, CRC-32C.
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            // Shift one bit out. If it was a 1, fold in the polynomial.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
`,
};
const ENCODE_TESTS = {
  'tests/wal_encode.rs': rs`
// p13-01 step 2: a WAL record as bytes: a length, a CRC, a kind, then what the kind needs.
use minipg::storage::pager::PAGE_SIZE;
use minipg::wal::{self, Record};

#[test]
fn a_commit_is_nine_bytes() {
    let bytes = wal::encode(&Record::Commit);
    assert_eq!(bytes.len(), 9, "8 bytes of header and 1 kind byte");
    assert_eq!(bytes[0..4], [9, 0, 0, 0], "the length counts the whole record, header included");
    assert_eq!(bytes[4..8], wal::crc32(&[2]).to_le_bytes(), "the CRC covers the bytes after the header");
    assert_eq!(bytes[8], 2, "kind 2 is a commit");
}

#[test]
fn a_page_image_holds_the_page_number_the_file_and_the_page() {
    let mut image = [0u8; PAGE_SIZE];
    image[0] = 1;
    image[PAGE_SIZE - 1] = 0xFF;
    let record = Record::Page { file: "16384".to_string(), page_no: 3, image: Box::new(image) };
    let bytes = wal::encode(&record);
    assert_eq!(bytes.len(), 8 + 1 + 4 + 1 + 5 + PAGE_SIZE, "header, kind, page number, name length, name, page");
    assert_eq!(bytes[0..4], (bytes.len() as u32).to_le_bytes(), "the length comes first");
    assert_eq!(bytes[8], 1, "kind 1 is a page image");
    assert_eq!(bytes[9..13], [3, 0, 0, 0], "page 3, little-endian");
    assert_eq!(bytes[13], 5, "the file name is 5 bytes long");
    assert_eq!(&bytes[14..19], b"16384", "then the file name");
    assert_eq!(bytes[19..], image, "then the whole page");
    assert_eq!(bytes[4..8], wal::crc32(&bytes[8..]).to_le_bytes(), "the CRC covers everything after the header");
}
`,
};

// 03-decode
const DECODE = {
  'src/wal.rs': rs`
//! The write-ahead log (WAL): every change is written here, and synced, before the
//! data files change. After a crash, the log is replayed to bring the changes back.
//!
//! The log is a file of records, one after the other. Each record is
//!
//!   bytes 0..4    length of the whole record, header included (u32 little-endian)
//!   bytes 4..8    CRC-32 of the bytes after the header (u32 little-endian)
//!   byte  8       kind: 1 = page image, 2 = commit
//!
//! and a page image goes on with
//!
//!   bytes 9..13   page number (u32 little-endian)
//!   byte  13      length n of the file name
//!   then          the file name (n bytes of UTF-8, like 16384 or 16384.idx)
//!   then          the page: PAGE_SIZE bytes

use crate::storage::pager::{PAGE_SIZE, Page};

/// Bytes before the body of a record: its length and its CRC.
pub const HEADER_SIZE: usize = 8;
/// The kind byte of a page image.
pub const PAGE: u8 = 1;
/// The kind byte of a commit.
pub const COMMIT: u8 = 2;

/// One entry in the log.
#[derive(Debug, Clone, PartialEq)]
pub enum Record {
    /// The new contents of one page of one file: a full-page image.
    Page { file: String, page_no: u32, image: Box<Page> },
    /// The pages logged since the last commit belong to a transaction that has committed.
    Commit,
}

/// The bytes of a record, as they go into the log file.
pub fn encode(record: &Record) -> Vec<u8> {
    let mut body = Vec::new();
    match record {
        Record::Page { file, page_no, image } => {
            body.push(PAGE);
            body.extend_from_slice(&page_no.to_le_bytes());
            body.push(file.len() as u8);
            body.extend_from_slice(file.as_bytes());
            body.extend_from_slice(&image[..]);
        }
        Record::Commit => body.push(COMMIT),
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&((HEADER_SIZE + body.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&crc32(&body).to_le_bytes());
    bytes.extend_from_slice(&body);
    bytes
}

/// The record at the start of bytes, and how many bytes it takes. None if there is no
/// whole, undamaged record there: the end of the log, or a record torn by a crash.
pub fn decode(bytes: &[u8]) -> Option<(Record, usize)> {
    let len = u32_at(bytes, 0)? as usize;
    let crc = u32_at(bytes, 4)?;
    let body = bytes.get(HEADER_SIZE..len)?; // None if the record goes past the end
    if crc32(body) != crc {
        return None;
    }
    let record = match *body.first()? {
        COMMIT => Record::Commit,
        PAGE => {
            let page_no = u32_at(body, 1)?;
            let name_len = *body.get(5)? as usize;
            let file = String::from_utf8(body.get(6..6 + name_len)?.to_vec()).ok()?;
            let page = body.get(6 + name_len..)?;
            if page.len() != PAGE_SIZE {
                return None;
            }
            let mut image = [0u8; PAGE_SIZE];
            image.copy_from_slice(page);
            Record::Page { file, page_no, image: Box::new(image) }
        }
        _ => return None,
    };
    Some((record, len))
}

/// Every whole record at the start of bytes, in order, and how many bytes they take.
/// Reading stops at the first record that is torn or damaged: nothing after it is trusted.
pub fn read_records(bytes: &[u8]) -> (Vec<Record>, usize) {
    let mut records = Vec::new();
    let mut at = 0;
    while let Some((record, len)) = decode(&bytes[at..]) {
        records.push(record);
        at += len;
    }
    (records, at)
}

/// The u32 (little-endian) at bytes[at..at + 4], if the bytes go that far.
fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// The CRC-32 of some bytes: a 32-bit checksum. Change any bit of the bytes and the CRC
/// changes too, so a record whose CRC does not match was damaged or only half written.
/// This is the common CRC-32 (the one zip uses). Postgres uses a close cousin, CRC-32C.
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            // Shift one bit out. If it was a 1, fold in the polynomial.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
`,
};
const DECODE_TESTS = {
  'tests/wal_decode.rs': rs`
// p13-01 step 3: reading records back. A record that is cut short or damaged ends the log.
use minipg::storage::pager::PAGE_SIZE;
use minipg::wal::{self, Record};

fn page(file: &str, page_no: u32, fill: u8) -> Record {
    Record::Page { file: file.to_string(), page_no, image: Box::new([fill; PAGE_SIZE]) }
}

/// Two page images and a commit, back to back, as they sit in the log file.
fn log_bytes() -> Vec<u8> {
    let mut bytes = wal::encode(&page("16384", 0, 1));
    bytes.extend(wal::encode(&page("16384.idx", 0, 2)));
    bytes.extend(wal::encode(&Record::Commit));
    bytes
}

#[test]
fn a_record_decodes_to_itself_and_says_how_long_it_is() {
    let record = page("1259", 7, 9);
    let bytes = wal::encode(&record);
    assert_eq!(wal::decode(&bytes), Some((record, bytes.len())), "decode gives back the record and its length");
    assert_eq!(wal::decode(&wal::encode(&Record::Commit)), Some((Record::Commit, 9)), "a commit too");
}

#[test]
fn records_are_read_one_after_the_other() {
    let bytes = log_bytes();
    let (records, len) = wal::read_records(&bytes);
    assert_eq!(records, vec![page("16384", 0, 1), page("16384.idx", 0, 2), Record::Commit], "all three, in order");
    assert_eq!(len, bytes.len(), "and they use every byte");
}

#[test]
fn an_empty_log_has_no_records() {
    assert_eq!(wal::read_records(&[]), (vec![], 0), "nothing to read");
    assert_eq!(wal::decode(&[]), None, "decode of no bytes is None");
}

#[test]
fn a_torn_last_record_is_ignored() {
    let mut bytes = log_bytes();
    let whole = bytes.len();
    bytes.extend(&wal::encode(&page("16384", 1, 3))[..100]); // the crash came in the middle of this write
    let (records, len) = wal::read_records(&bytes);
    assert_eq!(records.len(), 3, "the three whole records are read, the torn one is not");
    assert_eq!(len, whole, "the good part ends where the torn record starts");
}

#[test]
fn a_damaged_record_ends_the_log() {
    let mut bytes = log_bytes();
    bytes[4115 + 500] ^= 1; // one flipped bit inside the second page image
    let (records, len) = wal::read_records(&bytes);
    assert_eq!(records, vec![page("16384", 0, 1)], "the CRC of the second record no longer matches: reading stops there");
    assert_eq!(len, 4115, "only the first record (4115 bytes) is good");
}

#[test]
fn a_record_whose_length_runs_past_the_end_is_torn() {
    let mut bytes = wal::encode(&Record::Commit);
    bytes[0] = 200; // the length now says 200 bytes, but there are 9
    assert_eq!(wal::decode(&bytes), None, "a length past the end means the rest never reached the disk");
    bytes[0] = 3; // a length shorter than the header makes no sense either
    assert_eq!(wal::decode(&bytes), None, "a length under 8 is not a record");
}
`,
};

// 04-file
const FILE = {
  'src/wal.rs': rs`
//! The write-ahead log (WAL): every change is written here, and synced, before the
//! data files change. After a crash, the log is replayed to bring the changes back.
//!
//! The log is a file of records, one after the other. Each record is
//!
//!   bytes 0..4    length of the whole record, header included (u32 little-endian)
//!   bytes 4..8    CRC-32 of the bytes after the header (u32 little-endian)
//!   byte  8       kind: 1 = page image, 2 = commit
//!
//! and a page image goes on with
//!
//!   bytes 9..13   page number (u32 little-endian)
//!   byte  13      length n of the file name
//!   then          the file name (n bytes of UTF-8, like 16384 or 16384.idx)
//!   then          the page: PAGE_SIZE bytes

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page};

/// Bytes before the body of a record: its length and its CRC.
pub const HEADER_SIZE: usize = 8;
/// The kind byte of a page image.
pub const PAGE: u8 = 1;
/// The kind byte of a commit.
pub const COMMIT: u8 = 2;

/// One entry in the log.
#[derive(Debug, Clone, PartialEq)]
pub enum Record {
    /// The new contents of one page of one file: a full-page image.
    Page { file: String, page_no: u32, image: Box<Page> },
    /// The pages logged since the last commit belong to a transaction that has committed.
    Commit,
}

/// The log file, open for appending.
pub struct Wal {
    file: File,
    /// The size of the log in bytes: where the next record goes.
    len: u64,
}

impl Wal {
    /// Opens the log at path, creating it if it does not exist, and returns the records in it.
    /// Whatever follows the last whole record (a record torn by a crash) is cut off,
    /// so that new records go right after the good ones.
    pub fn open(path: &str) -> Result<(Wal, Vec<Record>), DbError> {
        let mut file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let (records, len) = read_records(&bytes);
        file.set_len(len as u64)?;
        Ok((Wal { file, len: len as u64 }, records))
    }

    /// Adds a record at the end of the log and returns its LSN: the byte where it starts.
    /// The record is in the OS's page cache now. Call sync to wait until it is on the disk.
    pub fn append(&mut self, record: &Record) -> Result<u64, DbError> {
        let lsn = self.len;
        let bytes = encode(record);
        self.file.seek(SeekFrom::Start(lsn))?;
        self.file.write_all(&bytes)?;
        self.len += bytes.len() as u64;
        Ok(lsn)
    }

    /// Waits until every record appended so far is on the disk (fsync).
    pub fn sync(&mut self) -> Result<(), DbError> {
        self.file.sync_all()?;
        Ok(())
    }
}

/// The bytes of a record, as they go into the log file.
pub fn encode(record: &Record) -> Vec<u8> {
    let mut body = Vec::new();
    match record {
        Record::Page { file, page_no, image } => {
            body.push(PAGE);
            body.extend_from_slice(&page_no.to_le_bytes());
            body.push(file.len() as u8);
            body.extend_from_slice(file.as_bytes());
            body.extend_from_slice(&image[..]);
        }
        Record::Commit => body.push(COMMIT),
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&((HEADER_SIZE + body.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&crc32(&body).to_le_bytes());
    bytes.extend_from_slice(&body);
    bytes
}

/// The record at the start of bytes, and how many bytes it takes. None if there is no
/// whole, undamaged record there: the end of the log, or a record torn by a crash.
pub fn decode(bytes: &[u8]) -> Option<(Record, usize)> {
    let len = u32_at(bytes, 0)? as usize;
    let crc = u32_at(bytes, 4)?;
    let body = bytes.get(HEADER_SIZE..len)?; // None if the record goes past the end
    if crc32(body) != crc {
        return None;
    }
    let record = match *body.first()? {
        COMMIT => Record::Commit,
        PAGE => {
            let page_no = u32_at(body, 1)?;
            let name_len = *body.get(5)? as usize;
            let file = String::from_utf8(body.get(6..6 + name_len)?.to_vec()).ok()?;
            let page = body.get(6 + name_len..)?;
            if page.len() != PAGE_SIZE {
                return None;
            }
            let mut image = [0u8; PAGE_SIZE];
            image.copy_from_slice(page);
            Record::Page { file, page_no, image: Box::new(image) }
        }
        _ => return None,
    };
    Some((record, len))
}

/// Every whole record at the start of bytes, in order, and how many bytes they take.
/// Reading stops at the first record that is torn or damaged: nothing after it is trusted.
pub fn read_records(bytes: &[u8]) -> (Vec<Record>, usize) {
    let mut records = Vec::new();
    let mut at = 0;
    while let Some((record, len)) = decode(&bytes[at..]) {
        records.push(record);
        at += len;
    }
    (records, at)
}

/// The u32 (little-endian) at bytes[at..at + 4], if the bytes go that far.
fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// The CRC-32 of some bytes: a 32-bit checksum. Change any bit of the bytes and the CRC
/// changes too, so a record whose CRC does not match was damaged or only half written.
/// This is the common CRC-32 (the one zip uses). Postgres uses a close cousin, CRC-32C.
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            // Shift one bit out. If it was a 1, fold in the polynomial.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
`,
};
const FILE_TESTS = {
  'tests/wal_file.rs': rs`
// p13-01 step 4: the log is a file. Records are appended at its end, and read back when it opens.
mod common;

use minipg::storage::pager::PAGE_SIZE;
use minipg::wal::{self, Record, Wal};

fn page(page_no: u32, fill: u8) -> Record {
    Record::Page { file: "16384".to_string(), page_no, image: Box::new([fill; PAGE_SIZE]) }
}

#[test]
fn a_new_log_is_an_empty_file() {
    let path = common::temp_db("wal-new");
    let (_wal, records) = Wal::open(&path).expect("the log should open");
    assert!(records.is_empty(), "a new log has no records");
    assert_eq!(std::fs::metadata(&path).expect("the file exists").len(), 0, "and its file is empty");
}

#[test]
fn append_returns_the_lsn_where_each_record_starts() {
    let path = common::temp_db("wal-lsn");
    let (mut wal, _) = Wal::open(&path).expect("the log should open");
    assert_eq!(wal.append(&page(0, 1)).expect("append works"), 0, "the first record starts at byte 0");
    assert_eq!(wal.append(&Record::Commit).expect("append works"), 4115, "the next one after the 4115 bytes of the page image");
    assert_eq!(wal.append(&Record::Commit).expect("append works"), 4124, "and the next after the 9 bytes of the commit");
    wal.sync().expect("sync works");
    assert_eq!(std::fs::metadata(&path).expect("the file exists").len(), 4133, "the file holds all three records");
}

#[test]
fn records_come_back_when_the_log_opens_again() {
    let path = common::temp_db("wal-reopen");
    let (mut wal, _) = Wal::open(&path).expect("the log should open");
    wal.append(&page(0, 1)).expect("append works");
    wal.append(&Record::Commit).expect("append works");
    drop(wal);
    let (_, records) = Wal::open(&path).expect("the log should open again");
    assert_eq!(records, vec![page(0, 1), Record::Commit], "the records are read back in order");
}

#[test]
fn opening_cuts_off_a_torn_record_so_new_records_follow_the_good_ones() {
    let path = common::temp_db("wal-torn");
    let mut bytes = wal::encode(&Record::Commit);
    bytes.extend(&wal::encode(&page(1, 2))[..50]); // a page image cut short by a crash
    std::fs::write(&path, &bytes).expect("the test log should be written");

    let (mut wal, records) = Wal::open(&path).expect("the log should open");
    assert_eq!(records, vec![Record::Commit], "only the whole record is read");
    assert_eq!(std::fs::metadata(&path).expect("the file exists").len(), 9, "the torn bytes are cut off the file");
    assert_eq!(wal.append(&page(2, 3)).expect("append works"), 9, "the next record goes right after the good one");
    drop(wal);
    let (_, records) = Wal::open(&path).expect("the log should open again");
    assert_eq!(records, vec![Record::Commit, page(2, 3)], "so it can be read back: no garbage sits in front of it");
}
`,
};

// 05-dirty
const DIRTY = {
  'src/storage/buffer_pool.rs': rs`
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

    /// A copy of every dirty page, with its page number, in page order.
    pub fn dirty_pages(&self) -> Vec<(usize, Page)> {
        let mut pages = Vec::new();
        for frame in &self.frames {
            if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
                pages.push((page_no, frame.data));
            }
        }
        pages.sort_by_key(|(page_no, _)| *page_no);
        pages
    }

    /// Writes every dirty page to the pager, without waiting for the disk. The pages are clean after.
    pub fn write_dirty(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        Ok(())
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        self.write_dirty()?;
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
`,
};
const DIRTY_TESTS = {
  'tests/buffer_dirty_pages.rs': rs`
// p13-01 step 5: the pool can list its dirty pages, so they can be logged, and write them
// without a sync, so the commit pays for one fsync only: the log's.
mod common;

use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};

/// A pool of 4 frames over a file of 3 pages of zeros.
fn pool(name: &str) -> (String, BufferPool) {
    let path = common::temp_db(name);
    let mut pager = Pager::open(&path).expect("the file should open");
    for n in 0..3 {
        pager.write_page(n, &[0u8; PAGE_SIZE]).expect("the test pages should be written");
    }
    (path, BufferPool::new(pager, 4))
}

/// Fetches a page, sets one byte, and unpins it.
fn change(pool: &mut BufferPool, page_no: usize, byte: u8) {
    let frame = pool.fetch_page(page_no).expect("the page should be fetched");
    pool.page_mut(frame)[0] = byte;
    pool.unpin(frame);
}

#[test]
fn dirty_pages_lists_the_changed_pages_in_page_order() {
    let (_, mut pool) = pool("dirty-list");
    assert!(pool.dirty_pages().is_empty(), "nothing has changed yet");
    change(&mut pool, 2, 22);
    let frame = pool.fetch_page(1).expect("page 1, only read");
    pool.unpin(frame);
    change(&mut pool, 0, 10);
    let pages = pool.dirty_pages();
    let numbers: Vec<usize> = pages.iter().map(|(page_no, _)| *page_no).collect();
    assert_eq!(numbers, [0, 2], "pages 0 and 2 changed, page 1 was only read; the list is in page order");
    assert_eq!((pages[0].1[0], pages[1].1[0]), (10, 22), "each comes with a copy of its bytes");
}

#[test]
fn write_dirty_writes_the_pages_and_makes_them_clean() {
    let (path, mut pool) = pool("dirty-write");
    change(&mut pool, 1, 7);
    pool.write_dirty().expect("write_dirty works");
    let bytes = std::fs::read(&path).expect("the file exists");
    assert_eq!(bytes[PAGE_SIZE], 7, "page 1's change is in the file");
    assert!(pool.dirty_pages().is_empty(), "and no page is dirty any more");
}
`,
};

// 06-records
const RECORDS = {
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

    /// The buffer pool that holds the tree's pages.
    pub fn pool_mut(&mut self) -> &mut BufferPool {
        &mut self.pool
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
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::table::{self, Table};
use crate::wal::Record;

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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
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

    /// The table's two buffer pools: the heap's, then the index's.
    pub fn pools_mut(&mut self) -> [&mut BufferPool; 2] {
        [&mut self.pool, self.index.pool_mut()]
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
const RECORDS_TESTS = {
  'tests/wal_page_records.rs': rs`
// p13-01 step 6: the database can describe every page that changed in memory as a WAL record,
// named by its file: 1259 (pg_class), 1249 (pg_attribute), 16384 (users), 16384.idx (its index).
use minipg::database::Database;
use minipg::sql::ast::Value;
use minipg::wal::Record;

/// The file and page number of each record.
fn pages(records: &[Record]) -> Vec<(String, u32)> {
    let mut pages = Vec::new();
    for record in records {
        if let Record::Page { file, page_no, .. } = record {
            pages.push((file.clone(), *page_no));
        }
    }
    pages
}

#[test]
fn an_insert_changes_the_heap_page_and_the_index_page() {
    let mut db = Database::memory().expect("a database in memory should start");
    db.flush().expect("flush writes the catalog pages of the new database");
    assert!(db.page_records().is_empty(), "after a flush no page is dirty");

    let users = db.table_mut("users").expect("users exists");
    users.insert(vec![Value::Integer(1), Value::Text("alice".to_string()), Value::Text("a@x.org".to_string())]).expect("the insert works");
    assert_eq!(pages(&db.page_records()), [("16384".to_string(), 0), ("16384.idx".to_string(), 0)], "page 0 of the heap and page 0 of the index");
}

#[test]
fn a_page_record_holds_the_page_as_it_is_in_memory() {
    let mut db = Database::memory().expect("a database in memory should start");
    db.flush().expect("flush works");
    let users = db.table_mut("users").expect("users exists");
    users.insert(vec![Value::Integer(1), Value::Text("alice".to_string()), Value::Text("a@x.org".to_string())]).expect("the insert works");
    let Some(Record::Page { image, .. }) = db.page_records().into_iter().next() else {
        panic!("there should be a page record");
    };
    assert_eq!(image[0..2], [1, 0], "the heap page's header says 1 row");
    assert_eq!(image[2..6], [1, 0, 0, 0], "and slot 0 starts with id 1");
}
`,
};

// 07-commit
const COMMIT = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::table::{self, Table};
use crate::wal::{Record, Wal};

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        let (wal, _records) = Wal::open(&format!("{dir}/wal"))?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Makes every change since the last commit durable. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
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
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod expr;
pub mod format;
pub mod plan;

use crate::catalog::TableDef;
use crate::database::Database;
use crate::error::DbError;
use crate::sql::ast::{DataType, Statement, Value};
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
            db.commit()?;
            Ok(QueryResult::CreatedTable)
        }
        Statement::Insert { table: name, values } => {
            let table = db.table_mut(&name)?;
            let row = row_from_values(&values, table.def())?;
            table.insert(row)?;
            db.commit()?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let columns = plan::columns(&plan, table.def());
            // Pull rows from the top of the tree until it has no more.
            let mut root = plan::build(&plan, table)?;
            let mut rows = Vec::new();
            while let Some(row) = root.next(table)? {
                rows.push(row);
            }
            Ok(QueryResult::Rows { columns, rows })
        }
        Statement::Explain(statement) => {
            let Statement::Select { projection, table: name, filter } = *statement else {
                return Err(DbError::FeatureNotSupported("minipg can only EXPLAIN a SELECT".to_string()));
            };
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let rows = plan::explain(&plan).into_iter().map(|line| vec![Value::Text(line)]).collect();
            Ok(QueryResult::Rows { columns: vec!["QUERY PLAN".to_string()], rows })
        }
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
const COMMIT_TESTS = {
  'tests/persist_format.rs': rs`
// The database's format on disk.
// Updated in p8-01: pages of 4096 bytes. Each page: a u16 row count, then up to 14 rows of 291 bytes.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-02: a database is a folder. Each table is a file named by its oid: 1259 is pg_class,
// 1249 is pg_attribute, and users (the first table, oid 16384) is the file 16384, with the same pages.
// Updated in p13-01: the folder also holds the write-ahead log, in the file wal.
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
    assert_eq!(names, ["1249", "1259", "16384", "16384.idx", "wal"], "pg_attribute, pg_class, users with the index on its primary key, and the log");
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
  'tests/wal_commit.rs': rs`
// p13-01 step 7: every statement that changes data commits: its pages go into the log,
// the log is synced, and then the pages are written to their files.
mod common;

use minipg::database::Database;
use minipg::exec;
use minipg::sql::parser;
use minipg::wal::{Record, Wal};

fn run(db: &mut Database, sql: &str) {
    exec::execute(parser::parse(sql).expect("the SQL parses"), db).expect("the statement runs");
}

/// The file names of the page records in the log of dir, with "commit" for each commit.
fn log(dir: &str) -> Vec<String> {
    let (_, records) = Wal::open(&format!("{dir}/wal")).expect("the log opens");
    let mut names = Vec::new();
    for record in records {
        names.push(match record {
            Record::Page { file, .. } => file,
            Record::Commit => "commit".to_string(),
        });
    }
    names
}

#[test]
fn a_new_database_logs_its_catalog() {
    let dir = common::temp_db("commit-new");
    let _db = Database::open(&dir).expect("the database opens");
    assert_eq!(log(&dir), ["1259", "1249", "commit"], "making users changed pg_class and pg_attribute, and that commits");
}

#[test]
fn an_insert_logs_its_pages_then_a_commit() {
    let dir = common::temp_db("commit-insert");
    let mut db = Database::open(&dir).expect("the database opens");
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');");
    assert_eq!(
        log(&dir)[3..],
        ["16384", "16384.idx", "commit"],
        "after the catalog's commit: the heap page, the index page, and a commit"
    );
}

#[test]
fn after_the_commit_the_page_is_in_its_file() {
    let dir = common::temp_db("commit-file");
    let mut db = Database::open(&dir).expect("the database opens");
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');");
    let bytes = std::fs::read(format!("{dir}/16384")).expect("the users file exists");
    assert_eq!(bytes[0..2], [1, 0], "the heap page with 1 row was written at commit, before any flush");
    assert!(db.page_records().is_empty(), "and no page is dirty any more");
}

#[test]
fn a_select_logs_nothing() {
    let dir = common::temp_db("commit-select");
    let mut db = Database::open(&dir).expect("the database opens");
    run(&mut db, "SELECT * FROM users;");
    assert_eq!(log(&dir).len(), 3, "a select changes no page, so the log still holds only the catalog's commit");
}

#[test]
fn a_database_in_memory_commits_without_a_log() {
    let mut db = Database::memory().expect("a database in memory should start");
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');");
    assert!(db.page_records().is_empty(), "the pages were written to the memory pagers: nothing is dirty");
}
`,
};

// 08-redo
const REDO = {
  'src/wal.rs': rs`
//! The write-ahead log (WAL): every change is written here, and synced, before the
//! data files change. After a crash, the log is replayed to bring the changes back.
//!
//! The log is a file of records, one after the other. Each record is
//!
//!   bytes 0..4    length of the whole record, header included (u32 little-endian)
//!   bytes 4..8    CRC-32 of the bytes after the header (u32 little-endian)
//!   byte  8       kind: 1 = page image, 2 = commit
//!
//! and a page image goes on with
//!
//!   bytes 9..13   page number (u32 little-endian)
//!   byte  13      length n of the file name
//!   then          the file name (n bytes of UTF-8, like 16384 or 16384.idx)
//!   then          the page: PAGE_SIZE bytes

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// Bytes before the body of a record: its length and its CRC.
pub const HEADER_SIZE: usize = 8;
/// The kind byte of a page image.
pub const PAGE: u8 = 1;
/// The kind byte of a commit.
pub const COMMIT: u8 = 2;

/// One entry in the log.
#[derive(Debug, Clone, PartialEq)]
pub enum Record {
    /// The new contents of one page of one file: a full-page image.
    Page { file: String, page_no: u32, image: Box<Page> },
    /// The pages logged since the last commit belong to a transaction that has committed.
    Commit,
}

/// The log file, open for appending.
pub struct Wal {
    file: File,
    /// The size of the log in bytes: where the next record goes.
    len: u64,
}

impl Wal {
    /// Opens the log at path, creating it if it does not exist, and returns the records in it.
    /// Whatever follows the last whole record (a record torn by a crash) is cut off,
    /// so that new records go right after the good ones.
    pub fn open(path: &str) -> Result<(Wal, Vec<Record>), DbError> {
        let mut file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let (records, len) = read_records(&bytes);
        file.set_len(len as u64)?;
        Ok((Wal { file, len: len as u64 }, records))
    }

    /// Adds a record at the end of the log and returns its LSN: the byte where it starts.
    /// The record is in the OS's page cache now. Call sync to wait until it is on the disk.
    pub fn append(&mut self, record: &Record) -> Result<u64, DbError> {
        let lsn = self.len;
        let bytes = encode(record);
        self.file.seek(SeekFrom::Start(lsn))?;
        self.file.write_all(&bytes)?;
        self.len += bytes.len() as u64;
        Ok(lsn)
    }

    /// Waits until every record appended so far is on the disk (fsync).
    pub fn sync(&mut self) -> Result<(), DbError> {
        self.file.sync_all()?;
        Ok(())
    }
}

/// Redo: writes the page images of every committed transaction into their files, in log order.
/// Images after the last commit belong to a transaction that never committed: they are skipped.
pub fn redo(dir: &str, records: &[Record]) -> Result<(), DbError> {
    let mut pending = Vec::new(); // images waiting for their commit record
    for record in records {
        match record {
            Record::Page { file, page_no, image } => pending.push((file, *page_no as usize, image)),
            Record::Commit => {
                for (file, page_no, image) in pending.drain(..) {
                    write_image(&format!("{dir}/{file}"), page_no, image)?;
                }
            }
        }
    }
    Ok(())
}

/// Writes one page image into the file at path and syncs it.
/// If the file is too short, zero pages fill the gap first.
fn write_image(path: &str, page_no: usize, image: &Page) -> Result<(), DbError> {
    let mut pager = Pager::open(path)?;
    while pager.page_count() < page_no {
        pager.write_page(pager.page_count(), &[0u8; PAGE_SIZE])?;
    }
    pager.write_page(page_no, image)?;
    pager.sync()
}

/// The bytes of a record, as they go into the log file.
pub fn encode(record: &Record) -> Vec<u8> {
    let mut body = Vec::new();
    match record {
        Record::Page { file, page_no, image } => {
            body.push(PAGE);
            body.extend_from_slice(&page_no.to_le_bytes());
            body.push(file.len() as u8);
            body.extend_from_slice(file.as_bytes());
            body.extend_from_slice(&image[..]);
        }
        Record::Commit => body.push(COMMIT),
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&((HEADER_SIZE + body.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&crc32(&body).to_le_bytes());
    bytes.extend_from_slice(&body);
    bytes
}

/// The record at the start of bytes, and how many bytes it takes. None if there is no
/// whole, undamaged record there: the end of the log, or a record torn by a crash.
pub fn decode(bytes: &[u8]) -> Option<(Record, usize)> {
    let len = u32_at(bytes, 0)? as usize;
    let crc = u32_at(bytes, 4)?;
    let body = bytes.get(HEADER_SIZE..len)?; // None if the record goes past the end
    if crc32(body) != crc {
        return None;
    }
    let record = match *body.first()? {
        COMMIT => Record::Commit,
        PAGE => {
            let page_no = u32_at(body, 1)?;
            let name_len = *body.get(5)? as usize;
            let file = String::from_utf8(body.get(6..6 + name_len)?.to_vec()).ok()?;
            let page = body.get(6 + name_len..)?;
            if page.len() != PAGE_SIZE {
                return None;
            }
            let mut image = [0u8; PAGE_SIZE];
            image.copy_from_slice(page);
            Record::Page { file, page_no, image: Box::new(image) }
        }
        _ => return None,
    };
    Some((record, len))
}

/// Every whole record at the start of bytes, in order, and how many bytes they take.
/// Reading stops at the first record that is torn or damaged: nothing after it is trusted.
pub fn read_records(bytes: &[u8]) -> (Vec<Record>, usize) {
    let mut records = Vec::new();
    let mut at = 0;
    while let Some((record, len)) = decode(&bytes[at..]) {
        records.push(record);
        at += len;
    }
    (records, at)
}

/// The u32 (little-endian) at bytes[at..at + 4], if the bytes go that far.
fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// The CRC-32 of some bytes: a 32-bit checksum. Change any bit of the bytes and the CRC
/// changes too, so a record whose CRC does not match was damaged or only half written.
/// This is the common CRC-32 (the one zip uses). Postgres uses a close cousin, CRC-32C.
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            // Shift one bit out. If it was a 1, fold in the polynomial.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
`,
};
const REDO_TESTS = {
  'tests/wal_redo.rs': rs`
// p13-01 step 8: redo. The page images of committed transactions are written into their files.
// Images with no commit after them are skipped: their transaction never finished.
mod common;

use minipg::storage::pager::PAGE_SIZE;
use minipg::wal::{self, Record};

fn page(file: &str, page_no: u32, fill: u8) -> Record {
    Record::Page { file: file.to_string(), page_no, image: Box::new([fill; PAGE_SIZE]) }
}

fn new_dir(name: &str) -> String {
    let dir = common::temp_db(name);
    std::fs::create_dir_all(&dir).expect("the test folder should be made");
    dir
}

#[test]
fn committed_images_are_written_into_their_files() {
    let dir = new_dir("redo-commit");
    let records = [page("16384", 0, 1), page("16384.idx", 0, 2), Record::Commit];
    wal::redo(&dir, &records).expect("redo works");
    assert_eq!(std::fs::read(format!("{dir}/16384")).expect("the file was made"), vec![1u8; PAGE_SIZE], "the heap page is back");
    assert_eq!(std::fs::read(format!("{dir}/16384.idx")).expect("the file was made"), vec![2u8; PAGE_SIZE], "and the index page");
}

#[test]
fn a_later_image_of_the_same_page_wins() {
    let dir = new_dir("redo-later");
    let records = [page("16384", 0, 1), Record::Commit, page("16384", 0, 5), Record::Commit];
    wal::redo(&dir, &records).expect("redo works");
    assert_eq!(std::fs::read(format!("{dir}/16384")).expect("the file was made"), vec![5u8; PAGE_SIZE], "images are applied in log order: the last one stays");
}

#[test]
fn images_without_a_commit_are_skipped() {
    let dir = new_dir("redo-uncommitted");
    let records = [page("16384", 0, 1), Record::Commit, page("16384", 1, 9)];
    wal::redo(&dir, &records).expect("redo works");
    let bytes = std::fs::read(format!("{dir}/16384")).expect("the file was made");
    assert_eq!(bytes.len(), PAGE_SIZE, "page 1 was never committed, so only page 0 is in the file");
}

#[test]
fn redo_can_run_twice_with_the_same_result() {
    let dir = new_dir("redo-twice");
    let records = [page("1259", 0, 3), Record::Commit];
    wal::redo(&dir, &records).expect("redo works");
    wal::redo(&dir, &records).expect("redo works again");
    assert_eq!(std::fs::read(format!("{dir}/1259")).expect("the file was made"), vec![3u8; PAGE_SIZE], "writing a whole page twice leaves the same page");
}
`,
};

// 09-checkpoint
const CHECKPOINT = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::table::{self, Table};
use crate::wal::{Record, Wal};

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        let (wal, _records) = Wal::open(&format!("{dir}/wal"))?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Makes every change since the last commit durable. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}
`,
  'src/wal.rs': rs`
//! The write-ahead log (WAL): every change is written here, and synced, before the
//! data files change. After a crash, the log is replayed to bring the changes back.
//!
//! The log is a file of records, one after the other. Each record is
//!
//!   bytes 0..4    length of the whole record, header included (u32 little-endian)
//!   bytes 4..8    CRC-32 of the bytes after the header (u32 little-endian)
//!   byte  8       kind: 1 = page image, 2 = commit
//!
//! and a page image goes on with
//!
//!   bytes 9..13   page number (u32 little-endian)
//!   byte  13      length n of the file name
//!   then          the file name (n bytes of UTF-8, like 16384 or 16384.idx)
//!   then          the page: PAGE_SIZE bytes

use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};

use crate::error::DbError;
use crate::storage::pager::{PAGE_SIZE, Page, Pager};

/// Bytes before the body of a record: its length and its CRC.
pub const HEADER_SIZE: usize = 8;
/// The kind byte of a page image.
pub const PAGE: u8 = 1;
/// The kind byte of a commit.
pub const COMMIT: u8 = 2;

/// One entry in the log.
#[derive(Debug, Clone, PartialEq)]
pub enum Record {
    /// The new contents of one page of one file: a full-page image.
    Page { file: String, page_no: u32, image: Box<Page> },
    /// The pages logged since the last commit belong to a transaction that has committed.
    Commit,
}

/// The log file, open for appending.
pub struct Wal {
    file: File,
    /// The size of the log in bytes: where the next record goes.
    len: u64,
}

impl Wal {
    /// Opens the log at path, creating it if it does not exist, and returns the records in it.
    /// Whatever follows the last whole record (a record torn by a crash) is cut off,
    /// so that new records go right after the good ones.
    pub fn open(path: &str) -> Result<(Wal, Vec<Record>), DbError> {
        let mut file = OpenOptions::new().read(true).write(true).create(true).open(path)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let (records, len) = read_records(&bytes);
        file.set_len(len as u64)?;
        Ok((Wal { file, len: len as u64 }, records))
    }

    /// Adds a record at the end of the log and returns its LSN: the byte where it starts.
    /// The record is in the OS's page cache now. Call sync to wait until it is on the disk.
    pub fn append(&mut self, record: &Record) -> Result<u64, DbError> {
        let lsn = self.len;
        let bytes = encode(record);
        self.file.seek(SeekFrom::Start(lsn))?;
        self.file.write_all(&bytes)?;
        self.len += bytes.len() as u64;
        Ok(lsn)
    }

    /// Waits until every record appended so far is on the disk (fsync).
    pub fn sync(&mut self) -> Result<(), DbError> {
        self.file.sync_all()?;
        Ok(())
    }

    /// Empties the log. Call it only when every change in it is in the data files, synced.
    pub fn reset(&mut self) -> Result<(), DbError> {
        self.file.set_len(0)?;
        self.file.sync_all()?;
        self.len = 0;
        Ok(())
    }
}

/// Redo: writes the page images of every committed transaction into their files, in log order.
/// Images after the last commit belong to a transaction that never committed: they are skipped.
pub fn redo(dir: &str, records: &[Record]) -> Result<(), DbError> {
    let mut pending = Vec::new(); // images waiting for their commit record
    for record in records {
        match record {
            Record::Page { file, page_no, image } => pending.push((file, *page_no as usize, image)),
            Record::Commit => {
                for (file, page_no, image) in pending.drain(..) {
                    write_image(&format!("{dir}/{file}"), page_no, image)?;
                }
            }
        }
    }
    Ok(())
}

/// Writes one page image into the file at path and syncs it.
/// If the file is too short, zero pages fill the gap first.
fn write_image(path: &str, page_no: usize, image: &Page) -> Result<(), DbError> {
    let mut pager = Pager::open(path)?;
    while pager.page_count() < page_no {
        pager.write_page(pager.page_count(), &[0u8; PAGE_SIZE])?;
    }
    pager.write_page(page_no, image)?;
    pager.sync()
}

/// The bytes of a record, as they go into the log file.
pub fn encode(record: &Record) -> Vec<u8> {
    let mut body = Vec::new();
    match record {
        Record::Page { file, page_no, image } => {
            body.push(PAGE);
            body.extend_from_slice(&page_no.to_le_bytes());
            body.push(file.len() as u8);
            body.extend_from_slice(file.as_bytes());
            body.extend_from_slice(&image[..]);
        }
        Record::Commit => body.push(COMMIT),
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&((HEADER_SIZE + body.len()) as u32).to_le_bytes());
    bytes.extend_from_slice(&crc32(&body).to_le_bytes());
    bytes.extend_from_slice(&body);
    bytes
}

/// The record at the start of bytes, and how many bytes it takes. None if there is no
/// whole, undamaged record there: the end of the log, or a record torn by a crash.
pub fn decode(bytes: &[u8]) -> Option<(Record, usize)> {
    let len = u32_at(bytes, 0)? as usize;
    let crc = u32_at(bytes, 4)?;
    let body = bytes.get(HEADER_SIZE..len)?; // None if the record goes past the end
    if crc32(body) != crc {
        return None;
    }
    let record = match *body.first()? {
        COMMIT => Record::Commit,
        PAGE => {
            let page_no = u32_at(body, 1)?;
            let name_len = *body.get(5)? as usize;
            let file = String::from_utf8(body.get(6..6 + name_len)?.to_vec()).ok()?;
            let page = body.get(6 + name_len..)?;
            if page.len() != PAGE_SIZE {
                return None;
            }
            let mut image = [0u8; PAGE_SIZE];
            image.copy_from_slice(page);
            Record::Page { file, page_no, image: Box::new(image) }
        }
        _ => return None,
    };
    Some((record, len))
}

/// Every whole record at the start of bytes, in order, and how many bytes they take.
/// Reading stops at the first record that is torn or damaged: nothing after it is trusted.
pub fn read_records(bytes: &[u8]) -> (Vec<Record>, usize) {
    let mut records = Vec::new();
    let mut at = 0;
    while let Some((record, len)) = decode(&bytes[at..]) {
        records.push(record);
        at += len;
    }
    (records, at)
}

/// The u32 (little-endian) at bytes[at..at + 4], if the bytes go that far.
fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// The CRC-32 of some bytes: a 32-bit checksum. Change any bit of the bytes and the CRC
/// changes too, so a record whose CRC does not match was damaged or only half written.
/// This is the common CRC-32 (the one zip uses). Postgres uses a close cousin, CRC-32C.
pub fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            // Shift one bit out. If it was a 1, fold in the polynomial.
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}
`,
};
const CHECKPOINT_TESTS = {
  'tests/wal_checkpoint.rs': rs`
// p13-01 step 9: a checkpoint. When every page is in its file and synced, the log is emptied.
// minipg checkpoints when it quits: at \q and at the end of its input.
mod common;

use minipg::database::Database;
use minipg::sql::ast::Value;

fn log_size(dir: &str) -> u64 {
    std::fs::metadata(format!("{dir}/wal")).expect("the log exists").len()
}

#[test]
fn the_log_grows_with_each_commit() {
    let dir = common::temp_db("checkpoint-grow");
    let mut db = Database::open(&dir).expect("the database opens");
    let before = log_size(&dir);
    db.table_mut("users").expect("users exists").insert(vec![Value::Integer(1), Value::Text("a".to_string()), Value::Text("b".to_string())]).expect("the insert works");
    db.commit().expect("the commit works");
    assert!(log_size(&dir) > before, "the commit appended page images and a commit record");
}

#[test]
fn flush_is_a_checkpoint_that_empties_the_log() {
    let dir = common::temp_db("checkpoint-flush");
    let mut db = Database::open(&dir).expect("the database opens");
    db.table_mut("users").expect("users exists").insert(vec![Value::Integer(1), Value::Text("a".to_string()), Value::Text("b".to_string())]).expect("the insert works");
    db.commit().expect("the commit works");
    db.flush().expect("the checkpoint works");
    assert_eq!(log_size(&dir), 0, "every page is in its file now, so the log is empty");
}

#[test]
fn quitting_minipg_leaves_an_empty_log() {
    let dir = common::temp_db("checkpoint-quit");
    common::run_with_args(&[&dir], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n\\q\n");
    assert_eq!(log_size(&dir), 0, "\\q checkpoints: the log is empty");
    common::run_with_args(&[&dir], "INSERT INTO users VALUES (2, 'bob', 'bob@example.com');\n");
    assert_eq!(log_size(&dir), 0, "so does the end of input");
}
`,
};

// 10-recover
const RECOVER = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::table::{self, Table};
use crate::wal::{self, Record, Wal};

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    /// First comes recovery: every committed change in the log is written into the data files.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
        wal::redo(dir, &records)?;
        wal.reset()?; // the files hold every committed change now, synced: the log can start again
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Makes every change since the last commit durable. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}
`,
};
const RECOVER_TESTS = {
  'tests/crash/mod.rs': rs`
// Helpers that crash minipg on purpose, for the WAL tests of part 13.
#![allow(dead_code)]

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

/// Starts minipg on the database folder dir and types input into it. When minipg has answered
/// every line and printed its next prompt, the test kills it, like kill -9: minipg gets no
/// chance to write its pages or empty its log. Returns what minipg printed.
pub fn kill_after(dir: &str, input: &str) -> String {
    let mut child = Command::new(env!("CARGO_BIN_EXE_minipg"))
        .arg(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("could not start minipg");
    let mut stdin = child.stdin.take().expect("minipg's input");
    stdin.write_all(input.as_bytes()).expect("could not type into minipg");
    // stdin stays open, so minipg waits for more input instead of quitting.

    // A thread reads minipg's output and sends it here in pieces.
    let mut stdout = child.stdout.take().expect("minipg's output");
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut buffer = [0u8; 1024];
        while let Ok(n) = stdout.read(&mut buffer) {
            if n == 0 || sender.send(buffer[..n].to_vec()).is_err() {
                break;
            }
        }
    });

    // One prompt per line typed, plus the one minipg prints first.
    let prompts = input.lines().count() + 1;
    let deadline = Instant::now() + Duration::from_secs(3);
    let mut seen = String::new();
    while seen.matches("minipg=> ").count() + seen.matches("minipg-> ").count() < prompts {
        match receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(bytes) => seen.push_str(&String::from_utf8_lossy(&bytes)),
            Err(_) => break, // minipg is stuck or gone; the test's asserts will say what is missing
        }
    }
    child.kill().expect("could not kill minipg");
    child.wait().expect("could not wait for minipg");
    seen
}

/// The data files of the database folder dir and their bytes, to be put back by power_cut.
/// The log is not saved: it is the one file that survives a power cut.
pub fn save_files(dir: &str) -> Vec<(String, Vec<u8>)> {
    let mut files = Vec::new();
    for name in names(dir) {
        let bytes = std::fs::read(format!("{dir}/{name}")).expect("a database file should be readable");
        files.push((name, bytes));
    }
    files
}

/// What a power cut can do to a database: every data file goes back to the bytes save_files
/// saw, and files made after that vanish, because those writes were never synced. The log
/// stays as it is: every commit synced it.
pub fn power_cut(dir: &str, saved: &[(String, Vec<u8>)]) {
    for name in names(dir) {
        std::fs::remove_file(format!("{dir}/{name}")).expect("a database file should be removable");
    }
    for (name, bytes) in saved {
        std::fs::write(format!("{dir}/{name}"), bytes).expect("a saved file should be written back");
    }
}

/// The names of the files in dir, except the log.
fn names(dir: &str) -> Vec<String> {
    let mut names = Vec::new();
    for entry in std::fs::read_dir(dir).expect("the database folder should exist") {
        let name = entry.expect("a folder entry").file_name().to_string_lossy().into_owned();
        if name != "wal" {
            names.push(name);
        }
    }
    names
}
`,
  'tests/wal_recover.rs': rs`
// p13-01 step 9: recovery. When minipg starts, it replays the log, so every committed change
// is back even if the data files lost their writes in a power cut.
mod common;
mod crash;

const TWO_USERS: &str = "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\n";

/// A new database folder, made by a first run of minipg that quits cleanly.
fn new_database(name: &str) -> String {
    let dir = common::temp_db(name);
    common::run_with_args(&[&dir], "\\q\n");
    dir
}

#[test]
fn committed_rows_survive_a_crash_and_a_power_cut() {
    let dir = new_database("recover-rows");
    let saved = crash::save_files(&dir);
    let out = crash::kill_after(&dir, TWO_USERS);
    assert_eq!(out.matches("INSERT 0 1").count(), 2, "both inserts were answered before the crash, so both committed:\n{out}");
    crash::power_cut(&dir, &saved); // the users file is empty again: only the log has the rows

    let out = common::run_with_args(&[&dir], "SELECT * FROM users;\n");
    assert!(out.stdout.contains("  1 | alice | alice@example.com\n"), "alice should be back after recovery:\n{}", out.stdout);
    assert!(out.stdout.contains("(2 rows)"), "and bob too:\n{}", out.stdout);
}

#[test]
fn a_created_table_survives_a_crash_and_a_power_cut() {
    let dir = new_database("recover-create");
    let saved = crash::save_files(&dir);
    crash::kill_after(&dir, "CREATE TABLE pets (name varchar(10), age int);\nINSERT INTO pets VALUES ('rex', 3);\n");
    crash::power_cut(&dir, &saved); // pg_class and pg_attribute lose their new rows, and the file 16385 is gone

    let out = common::run_with_args(&[&dir], "SELECT * FROM pets;\n");
    assert!(out.stdout.contains(" rex  |   3\n(1 row)"), "the catalog rows and the row of pets come back from the log:\n{}", out.stdout);
}

#[test]
fn recovery_empties_the_log() {
    let dir = new_database("recover-reset");
    crash::kill_after(&dir, TWO_USERS);
    let wal = format!("{dir}/wal");
    assert!(std::fs::metadata(&wal).expect("the log exists").len() > 0, "the crash left records in the log");
    let _db = minipg::database::Database::open(&dir).expect("the database opens, with recovery");
    assert_eq!(std::fs::metadata(&wal).expect("the log exists").len(), 0, "once the data files hold the changes, synced, the log starts again empty");
}

#[test]
fn a_torn_record_at_the_end_of_the_log_is_ignored() {
    let dir = new_database("recover-torn");
    let saved = crash::save_files(&dir);
    crash::kill_after(&dir, TWO_USERS);
    crash::power_cut(&dir, &saved);
    // The crash hit in the middle of writing a third record: only its first 30 bytes are there.
    let mut log = std::fs::OpenOptions::new().append(true).open(format!("{dir}/wal")).expect("the log opens");
    std::io::Write::write_all(&mut log, &[0x15, 0x10, 0, 0, 1, 2, 3, 4, 1, 0, 0, 0, 0, 5, b'1', b'6', b'3', b'8', b'4', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).expect("the torn bytes are added");
    drop(log);

    let out = common::run_with_args(&[&dir], "SELECT * FROM users;\n");
    assert!(out.stderr.is_empty(), "minipg starts without an error: {}", out.stderr);
    assert!(out.stdout.contains("(2 rows)"), "the two committed rows are back, and the torn record is ignored:\n{}", out.stdout);
}
`,
};

// 11-parse
const PARSE = {
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod expr;
pub mod format;
pub mod plan;

use crate::catalog::TableDef;
use crate::database::Database;
use crate::error::DbError;
use crate::sql::ast::{DataType, Statement, Value};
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
            db.commit()?;
            Ok(QueryResult::CreatedTable)
        }
        Statement::Insert { table: name, values } => {
            let table = db.table_mut(&name)?;
            let row = row_from_values(&values, table.def())?;
            table.insert(row)?;
            db.commit()?;
            Ok(QueryResult::Inserted)
        }
        Statement::Select { projection, table: name, filter } => {
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let columns = plan::columns(&plan, table.def());
            // Pull rows from the top of the tree until it has no more.
            let mut root = plan::build(&plan, table)?;
            let mut rows = Vec::new();
            while let Some(row) = root.next(table)? {
                rows.push(row);
            }
            Ok(QueryResult::Rows { columns, rows })
        }
        Statement::Explain(statement) => {
            let Statement::Select { projection, table: name, filter } = *statement else {
                return Err(DbError::FeatureNotSupported("minipg can only EXPLAIN a SELECT".to_string()));
            };
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let rows = plan::explain(&plan).into_iter().map(|line| vec![Value::Text(line)]).collect();
            Ok(QueryResult::Rows { columns: vec!["QUERY PLAN".to_string()], rows })
        }
        Statement::Begin | Statement::Commit | Statement::Rollback => {
            Err(DbError::FeatureNotSupported("transaction blocks are not supported yet".to_string()))
        }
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
  'src/sql/ast.rs': rs`
//! The syntax tree: what a statement says, as Rust values. The parser builds it.
//! Nothing here runs anything or knows which tables exist.

/// One SQL statement.
#[derive(Debug, Clone, PartialEq)]
pub enum Statement {
    /// CREATE TABLE name (column type, ...)
    CreateTable { name: String, columns: Vec<ColumnDef> },
    /// INSERT INTO table VALUES (value, ...)
    Insert { table: String, values: Vec<Value> },
    /// SELECT projection FROM table, with an optional WHERE filter.
    Select { projection: Projection, table: String, filter: Option<Expr> },
    /// EXPLAIN statement: show the plan of the statement without running it.
    Explain(Box<Statement>),
    /// BEGIN: start a transaction block. The statements after it commit together.
    Begin,
    /// COMMIT: make the changes of the transaction block durable, all at once.
    Commit,
    /// ROLLBACK: forget the changes of the transaction block.
    Rollback,
}

/// One column in CREATE TABLE: id integer primary key.
#[derive(Debug, Clone, PartialEq)]
pub struct ColumnDef {
    pub name: String,
    pub data_type: DataType,
    pub primary_key: bool,
}

/// The column types minipg knows.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DataType {
    /// integer (or int): an i32.
    Integer,
    /// varchar(n): text of at most n bytes.
    Varchar(usize),
}

/// A value written in the statement: 42, -7 or 'alice'.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Integer(i64),
    Text(String),
}

/// What SELECT shows: every column (*) or the named ones.
#[derive(Debug, Clone, PartialEq)]
pub enum Projection {
    All,
    Columns(Vec<String>),
}

/// A condition or a part of one, as a tree: id = 1 AND name = 'bob'.
#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    /// A column's value: id.
    Column(String),
    /// A value written in the statement: 1.
    Literal(Value),
    /// left op right: id = 1.
    Compare { left: Box<Expr>, op: CompareOp, right: Box<Expr> },
    /// Both sides are true.
    And(Box<Expr>, Box<Expr>),
    /// At least one side is true.
    Or(Box<Expr>, Box<Expr>),
}

/// The comparison operators: = <> < <= > >=
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum CompareOp {
    Eq,
    NotEq,
    Less,
    LessEq,
    Greater,
    GreaterEq,
}
`,
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create | insert | select | explain | transaction
//!   explain     = EXPLAIN select
//!   transaction = ( BEGIN | COMMIT | ROLLBACK ) [ TRANSACTION | WORK ]
//!   create      = CREATE TABLE name ( column_def { , column_def } )
//!   column_def  = name type [ PRIMARY KEY ]
//!   type        = INTEGER | INT | VARCHAR ( number )
//!   insert      = INSERT INTO name VALUES ( literal { , literal } )
//!   literal     = [ - ] number | string
//!   select      = SELECT projection FROM name [ WHERE expr ]
//!   projection  = * | name { , name }
//!   expr        = and_expr { OR and_expr }
//!   and_expr    = comparison { AND comparison }
//!   comparison  = operand [ op operand ]
//!   operand     = name | literal | ( expr )
//!   op          = = | <> | < | <= | > | >=

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, CompareOp, DataType, Expr, Projection, Statement, Value};
use crate::sql::lexer::{self, TokenKind};

/// Words that cannot be names, because the grammar needs them as keywords.
const RESERVED: [&str; 10] = ["and", "create", "from", "into", "or", "primary", "select", "table", "values", "where"];

/// Parses one statement. A semicolon at the end is allowed.
pub fn parse(sql: &str) -> Result<Statement, DbError> {
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0, end: sql.len() };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, how far the parser has read, and where the statement ends.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
    end: usize,
}

impl Parser {
    /// statement = create | insert | select | explain | transaction
    fn statement(&mut self) -> Result<Statement, DbError> {
        if let Some(statement) = self.transaction() {
            return Ok(statement);
        }
        if self.eat_word("explain") {
            self.expect_word("select")?;
            return Ok(Statement::Explain(Box::new(self.select()?)));
        }
        if self.eat_word("create") {
            self.create_table()
        } else if self.eat_word("insert") {
            self.insert()
        } else if self.eat_word("select") {
            self.select()
        } else {
            Err(self.error())
        }
    }

    /// transaction = ( BEGIN | COMMIT | ROLLBACK ) [ TRANSACTION | WORK ]
    /// None if the statement is not one of these, and then nothing was read.
    fn transaction(&mut self) -> Option<Statement> {
        let statement = if self.eat_word("begin") {
            Statement::Begin
        } else if self.eat_word("commit") {
            Statement::Commit
        } else if self.eat_word("rollback") {
            Statement::Rollback
        } else {
            return None;
        };
        let _ = self.eat_word("transaction") || self.eat_word("work"); // both are optional noise words
        Some(statement)
    }

    /// create = CREATE TABLE name ( column_def { , column_def } )
    fn create_table(&mut self) -> Result<Statement, DbError> {
        self.expect_word("table")?;
        let name = self.name()?;
        self.expect_symbol("(")?;
        let mut columns = vec![self.column_def()?];
        while self.eat_symbol(",") {
            columns.push(self.column_def()?);
        }
        self.expect_symbol(")")?;
        Ok(Statement::CreateTable { name, columns })
    }

    /// column_def = name type [ PRIMARY KEY ]
    fn column_def(&mut self) -> Result<ColumnDef, DbError> {
        let name = self.name()?;
        let data_type = self.data_type()?;
        let primary_key = self.eat_word("primary");
        if primary_key {
            self.expect_word("key")?;
        }
        Ok(ColumnDef { name, data_type, primary_key })
    }

    /// type = INTEGER | INT | VARCHAR ( number )
    fn data_type(&mut self) -> Result<DataType, DbError> {
        if self.eat_word("integer") || self.eat_word("int") {
            return Ok(DataType::Integer);
        }
        self.expect_word("varchar")?;
        self.expect_symbol("(")?;
        let Some(TokenKind::Number(digits)) = self.peek() else {
            return Err(self.error());
        };
        let length = digits.parse().map_err(|_| DbError::InvalidInteger(digits.clone()))?;
        self.pos += 1;
        self.expect_symbol(")")?;
        Ok(DataType::Varchar(length))
    }

    /// insert = INSERT INTO name VALUES ( literal { , literal } )
    fn insert(&mut self) -> Result<Statement, DbError> {
        self.expect_word("into")?;
        let table = self.name()?;
        self.expect_word("values")?;
        self.expect_symbol("(")?;
        let mut values = vec![self.literal()?];
        while self.eat_symbol(",") {
            values.push(self.literal()?);
        }
        self.expect_symbol(")")?;
        Ok(Statement::Insert { table, values })
    }

    /// literal = [ - ] number | string
    fn literal(&mut self) -> Result<Value, DbError> {
        let negative = self.eat_symbol("-");
        let value = match self.peek() {
            Some(TokenKind::Number(digits)) => {
                let text = if negative { format!("-{digits}") } else { digits.clone() };
                Value::Integer(text.parse().map_err(|_| DbError::InvalidInteger(text))?)
            }
            Some(TokenKind::Text(text)) if !negative => Value::Text(text.clone()),
            _ => return Err(self.error()),
        };
        self.pos += 1;
        Ok(value)
    }

    /// select = SELECT projection FROM name [ WHERE expr ]
    fn select(&mut self) -> Result<Statement, DbError> {
        let projection = self.projection()?;
        self.expect_word("from")?;
        let table = self.name()?;
        let filter = if self.eat_word("where") { Some(self.expr()?) } else { None };
        Ok(Statement::Select { projection, table, filter })
    }

    /// projection = * | name { , name }
    fn projection(&mut self) -> Result<Projection, DbError> {
        if self.eat_symbol("*") {
            return Ok(Projection::All);
        }
        let mut columns = vec![self.name()?];
        while self.eat_symbol(",") {
            columns.push(self.name()?);
        }
        Ok(Projection::Columns(columns))
    }

    /// expr = and_expr { OR and_expr }
    fn expr(&mut self) -> Result<Expr, DbError> {
        let mut left = self.and_expr()?;
        while self.eat_word("or") {
            let right = self.and_expr()?;
            left = Expr::Or(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    /// and_expr = comparison { AND comparison }
    fn and_expr(&mut self) -> Result<Expr, DbError> {
        let mut left = self.comparison()?;
        while self.eat_word("and") {
            let right = self.comparison()?;
            left = Expr::And(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    /// comparison = operand [ op operand ]
    fn comparison(&mut self) -> Result<Expr, DbError> {
        let left = self.operand()?;
        let Some(op) = self.compare_op() else {
            return Ok(left);
        };
        let right = self.operand()?;
        Ok(Expr::Compare { left: Box::new(left), op, right: Box::new(right) })
    }

    /// operand = name | literal | ( expr )
    fn operand(&mut self) -> Result<Expr, DbError> {
        if self.eat_symbol("(") {
            let inner = self.expr()?; // the recursion: a whole expr inside the parentheses
            self.expect_symbol(")")?;
            return Ok(inner);
        }
        if let Some(TokenKind::Word(_)) = self.peek() {
            return Ok(Expr::Column(self.name()?));
        }
        Ok(Expr::Literal(self.literal()?))
    }

    /// op = = | <> | < | <= | > | >=   Moves past it if the next token is one.
    fn compare_op(&mut self) -> Option<CompareOp> {
        let op = match self.peek()? {
            TokenKind::Symbol("=") => CompareOp::Eq,
            TokenKind::Symbol("<>") => CompareOp::NotEq,
            TokenKind::Symbol("<") => CompareOp::Less,
            TokenKind::Symbol("<=") => CompareOp::LessEq,
            TokenKind::Symbol(">") => CompareOp::Greater,
            TokenKind::Symbol(">=") => CompareOp::GreaterEq,
            _ => return None,
        };
        self.pos += 1;
        Some(op)
    }

    /// A name: a word that is not reserved.
    fn name(&mut self) -> Result<String, DbError> {
        match self.peek() {
            Some(TokenKind::Word(word)) if !RESERVED.contains(&word.as_str()) => {
                let name = word.clone();
                self.pos += 1;
                Ok(name)
            }
            _ => Err(self.error()),
        }
    }

    /// The kind of the next token, without moving past it.
    fn peek(&self) -> Option<&TokenKind> {
        self.tokens.get(self.pos).map(|token| &token.kind)
    }

    /// Moves past the next token if it is this keyword. Says whether it did.
    fn eat_word(&mut self, word: &str) -> bool {
        let found = matches!(self.peek(), Some(TokenKind::Word(w)) if w == word);
        if found {
            self.pos += 1;
        }
        found
    }

    /// Moves past the next token if it is this symbol. Says whether it did.
    fn eat_symbol(&mut self, symbol: &str) -> bool {
        let found = matches!(self.peek(), Some(TokenKind::Symbol(s)) if *s == symbol);
        if found {
            self.pos += 1;
        }
        found
    }

    /// The next token must be this keyword.
    fn expect_word(&mut self, word: &str) -> Result<(), DbError> {
        if self.eat_word(word) { Ok(()) } else { Err(self.error()) }
    }

    /// The next token must be this symbol.
    fn expect_symbol(&mut self, symbol: &str) -> Result<(), DbError> {
        if self.eat_symbol(symbol) { Ok(()) } else { Err(self.error()) }
    }

    /// A syntax error at the next token, or at the end of the input if there is none.
    fn error(&self) -> DbError {
        match self.tokens.get(self.pos) {
            Some(token) => DbError::SyntaxError { near: token.text.clone(), position: token.position },
            None => DbError::UnexpectedEnd { position: self.end },
        }
    }
}
`,
};
const PARSE_TESTS = {
  'tests/sql_transaction.rs': rs`
// p13-01 step 11: BEGIN, COMMIT and ROLLBACK are statements, with an optional TRANSACTION or WORK.
use minipg::sql::ast::Statement;
use minipg::sql::parser;

#[test]
fn begin_commit_and_rollback_parse() {
    assert_eq!(parser::parse("BEGIN;").expect("BEGIN parses"), Statement::Begin, "BEGIN");
    assert_eq!(parser::parse("commit").expect("COMMIT parses"), Statement::Commit, "COMMIT, in any case, with or without ;");
    assert_eq!(parser::parse("ROLLBACK;").expect("ROLLBACK parses"), Statement::Rollback, "ROLLBACK");
}

#[test]
fn transaction_and_work_are_optional() {
    assert_eq!(parser::parse("BEGIN TRANSACTION;").expect("parses"), Statement::Begin, "BEGIN TRANSACTION is BEGIN");
    assert_eq!(parser::parse("COMMIT WORK;").expect("parses"), Statement::Commit, "COMMIT WORK is COMMIT");
    assert_eq!(parser::parse("rollback transaction").expect("parses"), Statement::Rollback, "ROLLBACK TRANSACTION is ROLLBACK");
}

#[test]
fn anything_else_after_them_is_a_syntax_error() {
    let err = parser::parse("BEGIN now;").expect_err("now is not allowed after BEGIN");
    assert_eq!(err.to_string(), "syntax error at or near \"now\"", "the error points at the extra word");
}

#[test]
fn they_are_not_reserved_words() {
    assert!(parser::parse("CREATE TABLE work (begin int)").is_ok(), "like in Postgres, begin and work can still be names");
}
`,
};

// 12-block
const BLOCK = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::table::{self, Table};
use crate::wal::{self, Record, Wal};

/// Where the session is: in no transaction block, or inside one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TxState {
    /// No block: each statement commits on its own (autocommit).
    Idle,
    /// After BEGIN: changes wait in memory until COMMIT.
    InBlock,
}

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
    /// Whether a transaction block is open.
    state: TxState,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    /// First comes recovery: every committed change in the log is written into the data files.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
        wal::redo(dir, &records)?;
        wal.reset()?; // the files hold every committed change now, synced: the log can start again
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal, state: TxState::Idle };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Whether a transaction block is open.
    pub fn state(&self) -> TxState {
        self.state
    }

    /// BEGIN: opens a transaction block. Inside one already, it changes nothing.
    pub fn begin(&mut self) {
        self.state = TxState::InBlock;
    }

    /// Makes every change since the last commit durable, and ends the transaction block. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}
`,
  'src/exec/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
use crate::exec::QueryResult;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::Stats;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::CreatedTable => "CREATE TABLE\n".to_string(),
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows { columns, rows } => format_rows(columns, rows),
        QueryResult::Begin => "BEGIN\n".to_string(),
        QueryResult::Commit => "COMMIT\n".to_string(),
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
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod expr;
pub mod format;
pub mod plan;

use crate::catalog::TableDef;
use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::sql::ast::{DataType, Statement, Value};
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
    /// A transaction block started. psql shows BEGIN.
    Begin,
    /// A transaction block committed. psql shows COMMIT.
    Commit,
}

/// Runs one statement against the database. Outside a transaction block,
/// the statement is a transaction of its own, and commits as soon as it has run.
pub fn execute(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
    let result = run(statement, db)?;
    if db.state() == TxState::Idle {
        db.commit()?;
    }
    Ok(result)
}

/// Runs one statement. Its changes stay in memory until the transaction commits.
fn run(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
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
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let columns = plan::columns(&plan, table.def());
            // Pull rows from the top of the tree until it has no more.
            let mut root = plan::build(&plan, table)?;
            let mut rows = Vec::new();
            while let Some(row) = root.next(table)? {
                rows.push(row);
            }
            Ok(QueryResult::Rows { columns, rows })
        }
        Statement::Explain(statement) => {
            let Statement::Select { projection, table: name, filter } = *statement else {
                return Err(DbError::FeatureNotSupported("minipg can only EXPLAIN a SELECT".to_string()));
            };
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let rows = plan::explain(&plan).into_iter().map(|line| vec![Value::Text(line)]).collect();
            Ok(QueryResult::Rows { columns: vec!["QUERY PLAN".to_string()], rows })
        }
        Statement::Begin => {
            db.begin();
            Ok(QueryResult::Begin)
        }
        Statement::Commit => {
            db.commit()?;
            Ok(QueryResult::Commit)
        }
        Statement::Rollback => Err(DbError::FeatureNotSupported("ROLLBACK is not supported yet".to_string())),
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
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::exec::{self, format};
use crate::meta::{self, MetaCommand};
use crate::sql::{lexer, parser};

/// Runs the REPL on a new database in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Database::memory()?, input, output)
}

/// Runs the REPL on the given database, until \q or the end of the input,
/// then checkpoints: the changed pages go to disk and the log is emptied.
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
    // Quitting inside a transaction block abandons the block, as psql does: its pages are
    // never written, and the checkpoint waits for the next start, which recovers.
    if db.state() == TxState::Idle {
        db.flush()?;
    }
    Ok(())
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
    let result = exec::execute(statement, db)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`,
};
const BLOCK_TESTS = {
  'tests/tx_block.rs': rs`
// p13-01 step 12: BEGIN opens a transaction block. Its changes stay in memory until COMMIT,
// which logs them all and syncs the log once. A crash before COMMIT loses them, all of them.
mod common;
mod crash;

use minipg::database::{Database, TxState};
use minipg::exec;
use minipg::sql::parser;
use minipg::wal::{Record, Wal};

const BLOCK: &str = "BEGIN;\nINSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\n";

fn run(db: &mut Database, sql: &str) {
    exec::execute(parser::parse(sql).expect("the SQL parses"), db).expect("the statement runs");
}

fn commits_in_log(dir: &str) -> usize {
    let (_, records) = Wal::open(&format!("{dir}/wal")).expect("the log opens");
    records.iter().filter(|record| **record == Record::Commit).count()
}

#[test]
fn begin_and_commit_answer_with_their_names() {
    let out = common::run("BEGIN;\nINSERT INTO users VALUES (1, 'a', 'b');\nCOMMIT;\n");
    assert_eq!(out.stdout, "minipg=> BEGIN\nminipg=> INSERT 0 1\nminipg=> COMMIT\nminipg=> ", "psql prints BEGIN and COMMIT");
}

#[test]
fn inside_a_block_nothing_is_logged_until_commit() {
    let dir = common::temp_db("block-log");
    let mut db = Database::open(&dir).expect("the database opens");
    let before = commits_in_log(&dir); // a new database has already committed its catalog
    run(&mut db, "BEGIN;");
    assert_eq!(db.state(), TxState::InBlock, "BEGIN opens a block");
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');");
    run(&mut db, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com');");
    assert_eq!(commits_in_log(&dir), before, "the inserts have not committed yet");
    assert!(!db.page_records().is_empty(), "their pages are dirty in memory");
    run(&mut db, "COMMIT;");
    assert_eq!(db.state(), TxState::Idle, "COMMIT ends the block");
    assert_eq!(commits_in_log(&dir), before + 1, "both inserts went into the log with a single commit record");
}

#[test]
fn a_crash_before_commit_loses_the_whole_block() {
    let dir = common::temp_db("block-crash");
    let out = crash::kill_after(&dir, BLOCK);
    assert_eq!(out.matches("INSERT 0 1").count(), 2, "both inserts ran:\n{out}");
    let out = common::run_with_args(&[&dir], "SELECT * FROM users;\n");
    assert!(out.stdout.contains("(0 rows)"), "but the block never committed, so neither row is there:\n{}", out.stdout);
}

#[test]
fn a_committed_block_survives_a_crash_and_a_power_cut() {
    let dir = common::temp_db("block-commit");
    common::run_with_args(&[&dir], "\\q\n");
    let saved = crash::save_files(&dir);
    crash::kill_after(&dir, &format!("{BLOCK}COMMIT;\n"));
    crash::power_cut(&dir, &saved);
    let out = common::run_with_args(&[&dir], "SELECT * FROM users;\n");
    assert!(out.stdout.contains("(2 rows)"), "COMMIT answered, so both rows are in the log:\n{}", out.stdout);
}

#[test]
fn quitting_inside_a_block_abandons_it() {
    let dir = common::temp_db("block-quit");
    common::run_with_args(&[&dir], &format!("{BLOCK}\\q\n"));
    let out = common::run_with_args(&[&dir], "SELECT * FROM users;\n");
    assert!(out.stdout.contains("(0 rows)"), "\\q inside a block does not commit it, as in psql:\n{}", out.stdout);
}
`,
};

// 13-trim
const TRIM = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::storage::pager::Pager;
use crate::table::{self, Table};
use crate::wal::{self, Record, Wal};

/// Where the session is: in no transaction block, or inside one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TxState {
    /// No block: each statement commits on its own (autocommit).
    Idle,
    /// After BEGIN: changes wait in memory until COMMIT.
    InBlock,
}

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
    /// Whether a transaction block is open.
    state: TxState,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    /// First comes recovery: every committed change in the log is written into the data files.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
        wal::redo(dir, &records)?;
        trim_files(dir)?;
        wal.reset()?; // the files hold every committed change now, synced: the log can start again
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal, state: TxState::Idle };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Whether a transaction block is open.
    pub fn state(&self) -> TxState {
        self.state
    }

    /// BEGIN: opens a transaction block. Inside one already, it changes nothing.
    pub fn begin(&mut self) {
        self.state = TxState::InBlock;
    }

    /// Makes every change since the last commit durable, and ends the transaction block. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}

/// Cuts the pages of zeros off the end of every data file in dir. A crash can leave them
/// behind: a new page reaches the file as zeros as soon as it is made, before the
/// transaction that fills it commits.
fn trim_files(dir: &str) -> Result<(), DbError> {
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name != "wal" {
            Pager::open(&format!("{dir}/{name}"))?.trim()?;
        }
    }
    Ok(())
}
`,
  'src/storage/pager.rs': rs`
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

    /// Cuts off the pages of zeros at the end of the file: pages that were added but never
    /// filled. minipg never fills a page with zeros (a heap page counts its rows, a B-tree
    /// node starts with its type), so such a page holds nothing.
    pub fn trim(&mut self) -> Result<(), DbError> {
        while self.page_count > 0 && self.read_page(self.page_count - 1)?.iter().all(|&b| b == 0) {
            self.page_count -= 1;
        }
        let size = self.page_count * PAGE_SIZE;
        match &mut self.disk {
            Disk::Memory(bytes) => bytes.truncate(size),
            Disk::File(file) => file.set_len(size as u64)?,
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
`,
};
const TRIM_TESTS = {
  'tests/pager_trim.rs': rs`
// p13-01 step 13: a crash inside a transaction can leave pages of zeros at the end of a file.
// The pager can cut them off, and recovery does it for every file.
mod common;
mod crash;

use minipg::storage::pager::{PAGE_SIZE, Pager};

#[test]
fn trim_cuts_off_the_pages_of_zeros_at_the_end() {
    let path = common::temp_db("trim-file");
    let mut pager = Pager::open(&path).expect("the file opens");
    pager.write_page(0, &[1u8; PAGE_SIZE]).expect("page 0, with data");
    pager.write_page(1, &[0u8; PAGE_SIZE]).expect("page 1, zeros");
    pager.write_page(2, &[0u8; PAGE_SIZE]).expect("page 2, zeros");
    pager.trim().expect("trim works");
    assert_eq!(pager.page_count(), 1, "pages 1 and 2 held nothing");
    assert_eq!(std::fs::metadata(&path).expect("the file exists").len(), PAGE_SIZE as u64, "and the file is one page long");
}

#[test]
fn trim_keeps_pages_of_zeros_before_a_page_with_data() {
    let mut pager = Pager::memory();
    pager.write_page(0, &[0u8; PAGE_SIZE]).expect("page 0, zeros");
    pager.write_page(1, &[1u8; PAGE_SIZE]).expect("page 1, with data");
    pager.trim().expect("trim works");
    assert_eq!(pager.page_count(), 2, "only the end of the file is cut");
}

#[test]
fn a_crash_inside_a_block_leaves_a_usable_table() {
    let dir = common::temp_db("trim-crash");
    // The block makes page 0 of users and page 0 of its index. Both reach the files as zeros.
    crash::kill_after(&dir, "BEGIN;\nINSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    let out = common::run_with_args(&[&dir], "INSERT INTO users VALUES (1, 'bob', 'bob@example.com');\nSELECT * FROM users;\n");
    assert!(!out.stdout.contains("ERROR"), "a page of zeros is not a B-tree node; after trimming, the index starts empty:\n{}", out.stdout);
    assert!(out.stdout.contains("  1 | bob  | bob@example.com\n(1 row)"), "id 1 is free again, because alice never committed:\n{}", out.stdout);
}
`,
};

// 14-rollback
const ROLLBACK = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::storage::pager::Pager;
use crate::table::{self, Table};
use crate::wal::{self, Record, Wal};

/// Where the session is: in no transaction block, or inside one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TxState {
    /// No block: each statement commits on its own (autocommit).
    Idle,
    /// After BEGIN: changes wait in memory until COMMIT.
    InBlock,
}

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
    /// Whether a transaction block is open.
    state: TxState,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    /// First comes recovery: every committed change in the log is written into the data files.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
        wal::redo(dir, &records)?;
        trim_files(dir)?;
        wal.reset()?; // the files hold every committed change now, synced: the log can start again
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal, state: TxState::Idle };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Whether a transaction block is open.
    pub fn state(&self) -> TxState {
        self.state
    }

    /// BEGIN: opens a transaction block. Inside one already, it changes nothing.
    pub fn begin(&mut self) {
        self.state = TxState::InBlock;
    }

    /// Makes every change since the last commit durable, and ends the transaction block. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
        Ok(())
    }

    /// Forgets every change since the last commit, and ends the transaction block.
    /// After a commit no page is dirty, so the dirty pages hold exactly these changes.
    /// Tables created since then are dropped too: pg_class, rolled back, no longer lists them.
    pub fn rollback(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        for (_, pool) in self.pools() {
            pool.discard_dirty()?;
        }
        let committed = self.class.rows()?.len();
        self.tables.truncate(committed);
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}

/// Cuts the pages of zeros off the end of every data file in dir. A crash can leave them
/// behind: a new page reaches the file as zeros as soon as it is made, before the
/// transaction that fills it commits.
fn trim_files(dir: &str) -> Result<(), DbError> {
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name != "wal" {
            Pager::open(&format!("{dir}/{name}"))?.trim()?;
        }
    }
    Ok(())
}
`,
  'src/exec/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
use crate::exec::QueryResult;
use crate::sql::ast::Value;
use crate::storage::buffer_pool::Stats;
use crate::table::Row;

/// The text psql would show for a result.
pub fn format_result(result: &QueryResult) -> String {
    match result {
        QueryResult::CreatedTable => "CREATE TABLE\n".to_string(),
        QueryResult::Inserted => "INSERT 0 1\n".to_string(),
        QueryResult::Rows { columns, rows } => format_rows(columns, rows),
        QueryResult::Begin => "BEGIN\n".to_string(),
        QueryResult::Commit => "COMMIT\n".to_string(),
        QueryResult::Rollback => "ROLLBACK\n".to_string(),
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
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod expr;
pub mod format;
pub mod plan;

use crate::catalog::TableDef;
use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::sql::ast::{DataType, Statement, Value};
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
    /// A transaction block started. psql shows BEGIN.
    Begin,
    /// A transaction block committed. psql shows COMMIT.
    Commit,
    /// A transaction block was rolled back. psql shows ROLLBACK.
    Rollback,
}

/// Runs one statement against the database. Outside a transaction block,
/// the statement is a transaction of its own, and commits as soon as it has run.
pub fn execute(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
    let result = run(statement, db)?;
    if db.state() == TxState::Idle {
        db.commit()?;
    }
    Ok(result)
}

/// Runs one statement. Its changes stay in memory until the transaction commits.
fn run(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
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
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let columns = plan::columns(&plan, table.def());
            // Pull rows from the top of the tree until it has no more.
            let mut root = plan::build(&plan, table)?;
            let mut rows = Vec::new();
            while let Some(row) = root.next(table)? {
                rows.push(row);
            }
            Ok(QueryResult::Rows { columns, rows })
        }
        Statement::Explain(statement) => {
            let Statement::Select { projection, table: name, filter } = *statement else {
                return Err(DbError::FeatureNotSupported("minipg can only EXPLAIN a SELECT".to_string()));
            };
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let rows = plan::explain(&plan).into_iter().map(|line| vec![Value::Text(line)]).collect();
            Ok(QueryResult::Rows { columns: vec!["QUERY PLAN".to_string()], rows })
        }
        Statement::Begin => {
            db.begin();
            Ok(QueryResult::Begin)
        }
        Statement::Commit => {
            db.commit()?;
            Ok(QueryResult::Commit)
        }
        Statement::Rollback => {
            db.rollback()?;
            Ok(QueryResult::Rollback)
        }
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
  'src/storage/buffer_pool.rs': rs`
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

    /// A copy of every dirty page, with its page number, in page order.
    pub fn dirty_pages(&self) -> Vec<(usize, Page)> {
        let mut pages = Vec::new();
        for frame in &self.frames {
            if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
                pages.push((page_no, frame.data));
            }
        }
        pages.sort_by_key(|(page_no, _)| *page_no);
        pages
    }

    /// Writes every dirty page to the pager, without waiting for the disk. The pages are clean after.
    pub fn write_dirty(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        Ok(())
    }

    /// Forgets every change that was not written: each dirty frame becomes free, so its page
    /// is read again from the pager the next time. Then pages of zeros at the end are cut off.
    pub fn discard_dirty(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
                self.page_table.remove(&page_no);
                frame.page_no = None;
                frame.dirty = false;
            }
        }
        self.pager.trim()
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        self.write_dirty()?;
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
`,
};
const ROLLBACK_TESTS = {
  'tests/tx_rollback.rs': rs`
// p13-01 step 14: ROLLBACK forgets every change of the block. The dirty pages are dropped,
// so the committed pages are read again, and tables made in the block are gone.
mod common;

use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};

#[test]
fn discard_dirty_drops_the_changes_and_the_new_pages() {
    let mut pager = Pager::memory();
    pager.write_page(0, &[1u8; PAGE_SIZE]).expect("page 0, committed");
    let mut pool = BufferPool::new(pager, 4);
    let frame = pool.fetch_page(0).expect("page 0");
    pool.page_mut(frame)[0] = 99;
    pool.unpin(frame);
    let frame = pool.new_page().expect("a new page 1");
    pool.page_mut(frame)[0] = 5;
    pool.unpin(frame);

    pool.discard_dirty().expect("discard works");
    assert!(pool.dirty_pages().is_empty(), "no dirty page is left");
    assert_eq!(pool.page_count(), 1, "the new page 1 is gone: it was zeros in the pager");
    let frame = pool.fetch_page(0).expect("page 0 again");
    assert_eq!(pool.page(frame)[0], 1, "page 0 is read again, as it was committed");
}

#[test]
fn rollback_forgets_the_rows_of_the_block() {
    let out = common::run(concat!(
        "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n",
        "BEGIN;\n",
        "INSERT INTO users VALUES (2, 'bob', 'bob@example.com');\n",
        "SELECT id FROM users;\n",
        "ROLLBACK;\n",
        "SELECT id FROM users;\n",
    ));
    let expected = concat!(
        "minipg=> INSERT 0 1\n",
        "minipg=> BEGIN\n",
        "minipg=> INSERT 0 1\n",
        "minipg=>  id \n----\n  1\n  2\n(2 rows)\n\n",
        "minipg=> ROLLBACK\n",
        "minipg=>  id \n----\n  1\n(1 row)\n\n",
        "minipg=> ",
    );
    assert_eq!(out.stdout, expected, "inside the block bob is there; after ROLLBACK only the committed alice is");
}

#[test]
fn a_rolled_back_key_can_be_used_again() {
    let out = common::run("BEGIN;\nINSERT INTO users VALUES (1, 'alice', 'a@x.org');\nROLLBACK;\nINSERT INTO users VALUES (1, 'bob', 'b@x.org');\nSELECT name FROM users;\n");
    assert!(out.stdout.ends_with(" name \n------\n bob\n(1 row)\n\nminipg=> "), "the index forgot key 1 too. Got {:?}", out.stdout);
}

#[test]
fn rollback_forgets_a_created_table() {
    let out = common::run("BEGIN;\nCREATE TABLE pets (name varchar(10));\nROLLBACK;\nSELECT * FROM pets;\nCREATE TABLE pets (name varchar(10));\nINSERT INTO pets VALUES ('rex');\nSELECT * FROM pets;\n");
    assert!(out.stdout.contains("minipg=> ROLLBACK\nminipg=> ERROR:  relation \"pets\" does not exist\n"), "after ROLLBACK there is no pets. Got {:?}", out.stdout);
    assert!(out.stdout.ends_with("minipg=> CREATE TABLE\nminipg=> INSERT 0 1\nminipg=>  name \n------\n rex\n(1 row)\n\nminipg=> "), "and it can be created again. Got {:?}", out.stdout);
}

#[test]
fn a_rolled_back_block_is_not_on_disk_after_a_restart() {
    let dir = common::temp_db("rollback-disk");
    common::run_with_args(&[&dir], "BEGIN;\nCREATE TABLE pets (name varchar(10));\nINSERT INTO users VALUES (1, 'alice', 'a@x.org');\nROLLBACK;\n\\q\n");
    let out = common::run_with_args(&[&dir], "\\dt\nSELECT * FROM users;\n");
    assert!(!out.stdout.contains("pets"), "pets was never committed:\n{}", out.stdout);
    assert!(out.stdout.contains("(0 rows)"), "and neither was alice:\n{}", out.stdout);
}
`,
};

// 15-failed
const FAILED = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::storage::pager::Pager;
use crate::table::{self, Table};
use crate::wal::{self, Record, Wal};

/// Where the session is: in no transaction block, or inside one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TxState {
    /// No block: each statement commits on its own (autocommit).
    Idle,
    /// After BEGIN: changes wait in memory until COMMIT.
    InBlock,
    /// A statement in the block failed: only COMMIT or ROLLBACK can end it, and both roll back.
    Failed,
}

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
    /// Whether a transaction block is open.
    state: TxState,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    /// First comes recovery: every committed change in the log is written into the data files.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
        wal::redo(dir, &records)?;
        trim_files(dir)?;
        wal.reset()?; // the files hold every committed change now, synced: the log can start again
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal, state: TxState::Idle };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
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

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Whether a transaction block is open.
    pub fn state(&self) -> TxState {
        self.state
    }

    /// BEGIN: opens a transaction block. Inside one already, it changes nothing.
    pub fn begin(&mut self) {
        self.state = TxState::InBlock;
    }

    /// Marks the transaction block as failed, after an error inside it.
    pub fn fail(&mut self) {
        self.state = TxState::Failed;
    }

    /// Makes every change since the last commit durable, and ends the transaction block. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
        Ok(())
    }

    /// Forgets every change since the last commit, and ends the transaction block.
    /// After a commit no page is dirty, so the dirty pages hold exactly these changes.
    /// Tables created since then are dropped too: pg_class, rolled back, no longer lists them.
    pub fn rollback(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        for (_, pool) in self.pools() {
            pool.discard_dirty()?;
        }
        let committed = self.class.rows()?.len();
        self.tables.truncate(committed);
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}

/// Cuts the pages of zeros off the end of every data file in dir. A crash can leave them
/// behind: a new page reaches the file as zeros as soon as it is made, before the
/// transaction that fills it commits.
fn trim_files(dir: &str) -> Result<(), DbError> {
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name != "wal" {
            Pager::open(&format!("{dir}/{name}"))?.trim()?;
        }
    }
    Ok(())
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
    /// A column name that the table does not have.
    UndefinedColumn(String),
    /// A value of the wrong type for where it is used. Holds the whole message.
    DatatypeMismatch(String),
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
    /// A statement in a transaction block that already failed.
    InFailedTransaction,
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
            DbError::UndefinedColumn(name) => write!(f, "column \"{name}\" does not exist"),
            DbError::DatatypeMismatch(message) => write!(f, "{message}"),
            DbError::DuplicateTable(name) => write!(f, "relation \"{name}\" already exists"),
            DbError::DuplicateColumn(name) => write!(f, "column \"{name}\" specified more than once"),
            DbError::InvalidTableDefinition(message) => write!(f, "{message}"),
            DbError::FeatureNotSupported(message) => write!(f, "{message}"),
            DbError::TooManyValues => write!(f, "INSERT has more expressions than target columns"),
            DbError::NotNull { table, column } => write!(
                f,
                "null value in column \"{column}\" of relation \"{table}\" violates not-null constraint"
            ),
            DbError::InFailedTransaction => {
                write!(f, "current transaction is aborted, commands ignored until end of transaction block")
            }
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
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod expr;
pub mod format;
pub mod plan;

use crate::catalog::TableDef;
use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::sql::ast::{DataType, Statement, Value};
use crate::sql::parser;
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
    /// A transaction block started. psql shows BEGIN.
    Begin,
    /// A transaction block committed. psql shows COMMIT.
    Commit,
    /// A transaction block was rolled back. psql shows ROLLBACK.
    Rollback,
}

/// Runs one statement against the database. Outside a transaction block, the statement is
/// a transaction of its own: it commits if it works, and rolls back if it fails.
/// Inside a block, an error fails the block, and only COMMIT or ROLLBACK may follow.
pub fn execute(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
    let ends_block = matches!(statement, Statement::Commit | Statement::Rollback);
    if db.state() == TxState::Failed && !ends_block {
        return Err(DbError::InFailedTransaction);
    }
    match run(statement, db) {
        Ok(result) => {
            if db.state() == TxState::Idle {
                db.commit()?;
            }
            Ok(result)
        }
        Err(err) => {
            if db.state() == TxState::Idle {
                db.rollback()?; // undo whatever the statement changed before it failed
            } else {
                db.fail();
            }
            Err(err)
        }
    }
}

/// Parses and runs one statement. In a transaction block, a statement that does not even
/// parse fails the block too, as in Postgres.
pub fn execute_sql(sql: &str, db: &mut Database) -> Result<QueryResult, DbError> {
    match parser::parse(sql) {
        Ok(statement) => execute(statement, db),
        Err(err) => {
            if db.state() == TxState::InBlock {
                db.fail();
            }
            Err(err)
        }
    }
}

/// Runs one statement. Its changes stay in memory until the transaction commits.
fn run(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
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
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let columns = plan::columns(&plan, table.def());
            // Pull rows from the top of the tree until it has no more.
            let mut root = plan::build(&plan, table)?;
            let mut rows = Vec::new();
            while let Some(row) = root.next(table)? {
                rows.push(row);
            }
            Ok(QueryResult::Rows { columns, rows })
        }
        Statement::Explain(statement) => {
            let Statement::Select { projection, table: name, filter } = *statement else {
                return Err(DbError::FeatureNotSupported("minipg can only EXPLAIN a SELECT".to_string()));
            };
            let table = db.table_mut(&name)?;
            let plan = plan::plan_select(projection, table.def(), filter)?;
            let rows = plan::explain(&plan).into_iter().map(|line| vec![Value::Text(line)]).collect();
            Ok(QueryResult::Rows { columns: vec!["QUERY PLAN".to_string()], rows })
        }
        Statement::Begin => {
            db.begin();
            Ok(QueryResult::Begin)
        }
        Statement::Commit if db.state() == TxState::Failed => {
            db.rollback()?; // a failed block cannot commit: Postgres answers COMMIT with ROLLBACK
            Ok(QueryResult::Rollback)
        }
        Statement::Commit => {
            db.commit()?;
            Ok(QueryResult::Commit)
        }
        Statement::Rollback => {
            db.rollback()?;
            Ok(QueryResult::Rollback)
        }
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
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::exec::{self, format};
use crate::meta::{self, MetaCommand};
use crate::sql::lexer;

/// Runs the REPL on a new database in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Database::memory()?, input, output)
}

/// Runs the REPL on the given database, until \q or the end of the input,
/// then checkpoints: the changed pages go to disk and the log is emptied.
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
    // Quitting inside a transaction block abandons the block, as psql does: its pages are
    // never written, and the checkpoint waits for the next start, which recovers.
    if db.state() == TxState::Idle {
        db.flush()?;
    }
    Ok(())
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
    let result = exec::execute_sql(line, db)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`,
};
const FAILED_TESTS = {
  'tests/tx_failed.rs': rs`
// p13-01 step 15: an error inside a block fails the whole block, as in Postgres. Every later
// statement is refused until COMMIT or ROLLBACK, and both of them roll back.
mod common;

const FAIL_A_BLOCK: &str = "BEGIN;\nINSERT INTO users VALUES (1, 'alice', 'a@x.org');\nINSERT INTO users VALUES (1, 'again', 'b@x.org');\n";

const ABORTED: &str = "ERROR:  current transaction is aborted, commands ignored until end of transaction block\n";

#[test]
fn after_an_error_the_block_refuses_every_statement() {
    let out = common::run(&format!("{FAIL_A_BLOCK}INSERT INTO users VALUES (2, 'bob', 'c@x.org');\nSELECT * FROM users;\n"));
    let expected = format!(concat!(
        "minipg=> BEGIN\n",
        "minipg=> INSERT 0 1\n",
        "minipg=> ERROR:  duplicate key value violates unique constraint \"users_pkey\"\nDETAIL:  Key (id)=(1) already exists.\n",
        "minipg=> {aborted}",
        "minipg=> {aborted}",
        "minipg=> ",
    ), aborted = ABORTED);
    assert_eq!(out.stdout, expected, "the insert of bob and the select are both refused");
}

#[test]
fn commit_of_a_failed_block_rolls_back() {
    let out = common::run(&format!("{FAIL_A_BLOCK}COMMIT;\nSELECT * FROM users;\n"));
    assert!(out.stdout.contains("minipg=> ROLLBACK\n"), "COMMIT answers ROLLBACK, like Postgres. Got {:?}", out.stdout);
    assert!(out.stdout.ends_with("(0 rows)\n\nminipg=> "), "alice was rolled back with the rest of the block. Got {:?}", out.stdout);
}

#[test]
fn rollback_ends_a_failed_block() {
    let out = common::run(&format!("{FAIL_A_BLOCK}ROLLBACK;\nINSERT INTO users VALUES (2, 'bob', 'c@x.org');\n"));
    assert!(out.stdout.ends_with("minipg=> ROLLBACK\nminipg=> INSERT 0 1\nminipg=> "), "after ROLLBACK statements run again. Got {:?}", out.stdout);
}

#[test]
fn outside_a_block_an_error_only_stops_its_own_statement() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'a@x.org');\nINSERT INTO users VALUES (1, 'again', 'b@x.org');\nINSERT INTO users VALUES (2, 'bob', 'c@x.org');\nSELECT id FROM users;\n");
    assert!(out.stdout.ends_with("  1\n  2\n(2 rows)\n\nminipg=> "), "the failed insert rolled back by itself, and the next one ran. Got {:?}", out.stdout);
}

#[test]
fn a_syntax_error_fails_the_block_too() {
    let out = common::run("BEGIN;
INSERT INTO users VALUES (1, 'alice', 'a@x.org');
INSRT INTO users VALUES (2, 'bob', 'b@x.org');
COMMIT;
SELECT * FROM users;
");
    assert!(out.stdout.contains("minipg=> ROLLBACK
"), "the misspelt INSERT failed the block, so COMMIT rolls back. Got {:?}", out.stdout);
    assert!(out.stdout.ends_with("(0 rows)

minipg=> "), "and alice is gone. Got {:?}", out.stdout);
}
`,
};

// 16-nosteal
const NOSTEAL = {
  'src/database.rs': rs`
//! The database: the catalog, and every table it describes.
//! On disk, a database is a folder. Each table is a file named by its oid:
//!
//!   1249        pg_attribute: one row per column
//!   1259        pg_class: one row per table
//!   16384       the first table you create (users), and 16384.idx its index
//!   16385       the next table, and so on
//!   wal         the write-ahead log

use std::fs;

use crate::catalog::{self, TableDef};
use crate::error::DbError;
use crate::storage::buffer_pool::{BufferPool, Stats};
use crate::storage::pager::Pager;
use crate::table::{self, Table};
use crate::wal::{self, Record, Wal};

/// Where the session is: in no transaction block, or inside one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TxState {
    /// No block: each statement commits on its own (autocommit).
    Idle,
    /// After BEGIN: changes wait in memory until COMMIT.
    InBlock,
    /// A statement in the block failed: only COMMIT or ROLLBACK can end it, and both roll back.
    Failed,
}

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
    /// The write-ahead log, or None for a database in memory.
    wal: Option<Wal>,
    /// Whether a transaction block is open.
    state: TxState,
}

impl Database {
    /// A new database in memory, with an empty users table.
    pub fn memory() -> Result<Database, DbError> {
        Database::start(None, Table::new(catalog::pg_class()), Table::new(catalog::pg_attribute()), None)
    }

    /// The database in the folder dir. The folder is created if it does not exist.
    /// First comes recovery: every committed change in the log is written into the data files.
    pub fn open(dir: &str) -> Result<Database, DbError> {
        fs::create_dir_all(dir)?;
        let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
        wal::redo(dir, &records)?;
        trim_files(dir)?;
        wal.reset()?; // the files hold every committed change now, synced: the log can start again
        let class = Table::open(&format!("{dir}/{}", catalog::PG_CLASS_OID), catalog::pg_class())?;
        let attribute = Table::open(&format!("{dir}/{}", catalog::PG_ATTRIBUTE_OID), catalog::pg_attribute())?;
        Database::start(Some(dir.to_string()), class, attribute, Some(wal))
    }

    /// Opens every table the catalog describes. A database with an empty catalog is new:
    /// it gets the users table.
    fn start(dir: Option<String>, class: Table, attribute: Table, wal: Option<Wal>) -> Result<Database, DbError> {
        let mut db = Database { dir, class, attribute, tables: Vec::new(), wal, state: TxState::Idle };
        let class_rows = db.class.rows()?;
        if class_rows.is_empty() {
            db.create_table(catalog::users())?;
            db.commit()?;
        } else {
            for (oid, def) in catalog::read_defs(&class_rows, &db.attribute.rows()?)? {
                let table = db.open_table(oid, def)?;
                db.tables.push(table);
            }
        }
        db.no_steal();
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
        self.no_steal();
        Ok(())
    }

    /// Turns on no-steal in every pool: pages changed by a transaction stay in memory until it
    /// commits. Rollback then only has to drop them, and the files never hold uncommitted changes.
    fn no_steal(&mut self) {
        for (_, pool) in self.pools() {
            pool.set_no_steal(true);
        }
    }

    /// Every buffer pool, with the name of the file it reads and writes:
    /// 1259 and 1249 for the catalog, then <oid> and <oid>.idx for each table.
    fn pools(&mut self) -> Vec<(String, &mut BufferPool)> {
        let mut tables = vec![(catalog::PG_CLASS_OID, &mut self.class), (catalog::PG_ATTRIBUTE_OID, &mut self.attribute)];
        for (i, table) in self.tables.iter_mut().enumerate() {
            tables.push((catalog::FIRST_OID + i as u32, table));
        }
        let mut pools = Vec::new();
        for (oid, table) in tables {
            let [heap, index] = table.pools_mut();
            pools.push((oid.to_string(), heap));
            pools.push((table::index_path(&oid.to_string()), index));
        }
        pools
    }

    /// A WAL record for every page changed in memory since it was last written:
    /// the full image of the page, and the file it belongs to.
    pub fn page_records(&mut self) -> Vec<Record> {
        let mut records = Vec::new();
        for (file, pool) in self.pools() {
            for (page_no, image) in pool.dirty_pages() {
                records.push(Record::Page { file: file.clone(), page_no: page_no as u32, image: Box::new(image) });
            }
        }
        records
    }

    /// Whether a transaction block is open.
    pub fn state(&self) -> TxState {
        self.state
    }

    /// BEGIN: opens a transaction block. Inside one already, it changes nothing.
    pub fn begin(&mut self) {
        self.state = TxState::InBlock;
    }

    /// Marks the transaction block as failed, after an error inside it.
    pub fn fail(&mut self) {
        self.state = TxState::Failed;
    }

    /// Makes every change since the last commit durable, and ends the transaction block. Write-ahead: the changed pages go
    /// into the log first, then a commit record, then one fsync of the log. Only then are the
    /// pages written to their files, without a sync: if they are lost, the log has them.
    pub fn commit(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        let records = self.page_records();
        if records.is_empty() {
            return Ok(()); // nothing changed, nothing to log
        }
        if let Some(wal) = &mut self.wal {
            for record in &records {
                wal.append(record)?;
            }
            wal.append(&Record::Commit)?;
            wal.sync()?;
        }
        for (_, pool) in self.pools() {
            pool.write_dirty()?;
        }
        Ok(())
    }

    /// Forgets every change since the last commit, and ends the transaction block.
    /// After a commit no page is dirty, so the dirty pages hold exactly these changes.
    /// Tables created since then are dropped too: pg_class, rolled back, no longer lists them.
    pub fn rollback(&mut self) -> Result<(), DbError> {
        self.state = TxState::Idle;
        for (_, pool) in self.pools() {
            pool.discard_dirty()?;
        }
        let committed = self.class.rows()?.len();
        self.tables.truncate(committed);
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

    /// A checkpoint: writes every changed page of the catalog and of every table to disk,
    /// and waits until they are there. Then the log is no longer needed, and is emptied.
    pub fn flush(&mut self) -> Result<(), DbError> {
        self.class.flush()?;
        self.attribute.flush()?;
        for table in &mut self.tables {
            table.flush()?;
        }
        if let Some(wal) = &mut self.wal {
            wal.reset()?;
        }
        Ok(())
    }
}

/// Cuts the pages of zeros off the end of every data file in dir. A crash can leave them
/// behind: a new page reaches the file as zeros as soon as it is made, before the
/// transaction that fills it commits.
fn trim_files(dir: &str) -> Result<(), DbError> {
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name != "wal" {
            Pager::open(&format!("{dir}/{name}"))?.trim()?;
        }
    }
    Ok(())
}
`,
  'src/storage/buffer_pool.rs': rs`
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
    /// If true, a dirty page is never evicted: it stays in memory until it is written on purpose.
    no_steal: bool,
}

impl BufferPool {
    /// A pool of frame_count empty frames in front of the pager.
    pub fn new(pager: Pager, frame_count: usize) -> BufferPool {
        let stats = Stats { frames: frame_count, hits: 0, misses: 0, evictions: 0 };
        let empty = Frame { page_no: None, data: [0u8; PAGE_SIZE], pin_count: 0, dirty: false, last_used: 0 };
        BufferPool { pager, frames: vec![empty; frame_count], page_table: HashMap::new(), clock: 0, stats, no_steal: false }
    }

    /// Turns no-steal on or off. With it on, eviction only takes clean pages, so a change
    /// that has not committed can never reach the file behind the WAL's back.
    pub fn set_no_steal(&mut self, on: bool) {
        self.no_steal = on;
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
            .filter(|(_, f)| f.pin_count == 0 && !(self.no_steal && f.dirty))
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

    /// A copy of every dirty page, with its page number, in page order.
    pub fn dirty_pages(&self) -> Vec<(usize, Page)> {
        let mut pages = Vec::new();
        for frame in &self.frames {
            if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
                pages.push((page_no, frame.data));
            }
        }
        pages.sort_by_key(|(page_no, _)| *page_no);
        pages
    }

    /// Writes every dirty page to the pager, without waiting for the disk. The pages are clean after.
    pub fn write_dirty(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let Some(page_no) = frame.page_no {
                if frame.dirty {
                    self.pager.write_page(page_no, &frame.data)?;
                    frame.dirty = false;
                }
            }
        }
        Ok(())
    }

    /// Forgets every change that was not written: each dirty frame becomes free, so its page
    /// is read again from the pager the next time. Then pages of zeros at the end are cut off.
    pub fn discard_dirty(&mut self) -> Result<(), DbError> {
        for frame in &mut self.frames {
            if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
                self.page_table.remove(&page_no);
                frame.page_no = None;
                frame.dirty = false;
            }
        }
        self.pager.trim()
    }

    /// Writes every dirty page to the pager, then syncs once.
    pub fn flush_all(&mut self) -> Result<(), DbError> {
        self.write_dirty()?;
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
`,
};
const NOSTEAL_TESTS = {
  'tests/tx_no_steal.rs': rs`
// p13-01 step 16: no-steal. A page changed by a transaction that has not committed is never
// evicted, so its change cannot reach the file. A block too big for the pool fails instead.
use minipg::database::Database;
use minipg::error::DbError;
use minipg::exec::{self, QueryResult};
use minipg::sql::parser;
use minipg::storage::buffer_pool::BufferPool;
use minipg::storage::pager::{PAGE_SIZE, Pager};

fn pool_with_two_pages() -> BufferPool {
    let mut pager = Pager::memory();
    pager.write_page(0, &[0u8; PAGE_SIZE]).expect("page 0");
    pager.write_page(1, &[0u8; PAGE_SIZE]).expect("page 1");
    BufferPool::new(pager, 1)
}

fn dirty_page_0(pool: &mut BufferPool) {
    let frame = pool.fetch_page(0).expect("page 0");
    pool.page_mut(frame)[0] = 1;
    pool.unpin(frame);
}

#[test]
fn with_no_steal_a_dirty_page_is_not_evicted() {
    let mut pool = pool_with_two_pages();
    pool.set_no_steal(true);
    dirty_page_0(&mut pool);
    let err = pool.fetch_page(1).expect_err("the only frame holds a dirty page");
    assert!(matches!(err, DbError::NoFreeBuffer), "expected DbError::NoFreeBuffer, got {err:?}");
}

#[test]
fn once_written_the_page_can_be_evicted() {
    let mut pool = pool_with_two_pages();
    pool.set_no_steal(true);
    dirty_page_0(&mut pool);
    pool.write_dirty().expect("the commit writes the page");
    let frame = pool.fetch_page(1).expect("page 0 is clean now, so it can make room");
    pool.unpin(frame);
}

#[test]
fn without_no_steal_the_pool_evicts_as_before() {
    let mut pool = pool_with_two_pages();
    dirty_page_0(&mut pool);
    let frame = pool.fetch_page(1).expect("page 0 is written and evicted, as in part 9");
    pool.unpin(frame);
}

fn sql(db: &mut Database, text: &str) -> Result<QueryResult, DbError> {
    exec::execute(parser::parse(text).expect("the SQL parses"), db)
}

#[test]
fn a_block_bigger_than_the_pool_fails_and_rolls_back_cleanly() {
    let mut db = Database::memory().expect("a database in memory should start");
    sql(&mut db, "BEGIN").expect("BEGIN works");
    // 64 frames of 14 users rows each: row 897 needs a 65th page, and every frame is dirty.
    let mut error = None;
    for id in 1..=1000 {
        if let Err(err) = sql(&mut db, &format!("INSERT INTO users VALUES ({id}, 'u{id}', 'u{id}@x.org')")) {
            error = Some((id, err));
            break;
        }
    }
    let (id, err) = error.expect("some insert should fail: the block does not fit in the pool");
    assert_eq!(id, 897, "the first row that needs a 65th page");
    assert!(matches!(err, DbError::NoFreeBuffer), "expected DbError::NoFreeBuffer, got {err:?}");
    sql(&mut db, "ROLLBACK").expect("ROLLBACK works");
    let rows = db.table_mut("users").expect("users exists").rows().expect("the rows decode");
    assert!(rows.is_empty(), "no row of the block reached the pager, so none is left after ROLLBACK");
}
`,
};

export default {
  goal: "Make every commit survive a crash: log page images with a checksum before the data files change, replay the log when minipg starts, and group statements with BEGIN, COMMIT and ROLLBACK.",
  sections: [
    {
      type: 'read', id: 'why-log', title: 'Why a database writes everything twice',
      blocks: [
        "One INSERT into `users` changes two pages in two files: page 0 of `16384` (the row) and page 0 of `16384.idx` (the key). The OS writes them one at a time. A crash between the two leaves a row that the index does not know about.",
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Top: without a log, the insert writes the heap page, then the crash hits before the index page is written. The heap file has the row, the index file does not: the files disagree. Bottom: with a log, the insert first appends both page images and a commit record to the log and syncs it once. A crash after that loses nothing, because recovery copies both pages from the log into the files">
  <text x="10" y="20" class="t">without a log</text>
  <rect x="10" y="32" width="150" height="40" rx="3" class="ok"/><text x="22" y="56" class="mono">write 16384 p0</text>
  <path class="arrow" d="M160 52 H198"/>
  <rect x="200" y="32" width="90" height="40" rx="3" class="err"/><text x="222" y="56" class="t">crash</text>
  <path class="arrow" d="M290 52 H328"/>
  <rect x="330" y="32" width="170" height="40" rx="3" class="ghost"/><text x="342" y="56" class="mono">write 16384.idx p0</text>
  <text x="10" y="94" class="lbl">after the restart: the row is in the heap, its key is missing from the index</text>
  <text x="10" y="140" class="t">with a log (write-ahead)</text>
  <rect x="10" y="152" width="250" height="40" rx="3" class="lend"/><text x="22" y="176" class="mono">append to wal, then fsync</text>
  <path class="arrow" d="M260 172 H298"/>
  <rect x="300" y="152" width="90" height="40" rx="3" class="err"/><text x="322" y="176" class="t">crash</text>
  <path class="arrow" d="M390 172 H428"/>
  <rect x="430" y="152" width="200" height="40" rx="3" class="ghost"/><text x="442" y="176" class="mono">write both pages</text>
  <text x="10" y="214" class="lbl">after the restart: recovery reads the log and writes both pages again</text>
  <text x="10" y="234" class="lbl">the files always end up agreeing, because the log holds the whole change before any file does</text>
</svg>`, caption: 'The log is written first, so a crash at any moment leaves a complete description of every committed change.' },
        "The fix is a **write-ahead log** (WAL): a file that only grows at its end. Before minipg changes a data file, it appends a description of the change to the log and waits until the log is on the disk. Only then does it touch the data files.",
        "This order is the **write-ahead rule**. If minipg crashes after the log is safe, recovery replays it and the data files catch up. If it crashes before, the change never committed, and the files never saw any of it.",
        { mem: "Recall part 1: `write` only copies bytes into the OS page cache, in RAM. A killed process loses nothing that reached the page cache, but a power cut does. `sync_all` (fsync) waits until the bytes are on the drive. Appending to one file and syncing it once is fast. Syncing three data files after every insert would be three slow waits instead of one.", title: 'Why one fsync of the log is cheaper' },
        "In minipg a log record holds a **full-page image**: the whole 4096 bytes of a page after the change. Replaying it means writing those bytes at the page's place in its file. Writing the same image twice gives the same page, so recovery can safely run again if it crashes too.",
        { pg: "Postgres calls `XLogInsert` to add a record to the WAL buffers in shared memory, and `XLogFlush` to write and fsync them up to a position. A commit calls `XLogFlush` before it answers. The records live in `pg_wal/`, in 16 MB segment files with names like `000000010000000000000001`. Most records describe a small change (\"slot 3 of block 0 now holds this tuple\"). The first change to a page after a checkpoint also logs the whole page, because an 8 KB page can be torn halfway through a write. That setting is `full_page_writes`, and minipg logs full pages every time." },
        { terms: [
          ['WAL', 'Write-ahead log: an append-only file of changes that reaches the disk before the data files change.'],
          ['write-ahead rule', 'A change must be in the log on disk before any data file holds it.'],
          ['full-page image', 'A log record that holds a whole page as it is after the change.'],
          ['recovery', 'At start, replaying the log so the data files hold every committed change.'],
        ] },
      ],
    },
    {
      type: 'read', id: 'records', title: 'A log record as bytes',
      blocks: [
        "Each record starts with its length and a checksum. Here is a page image of page 3 of the users file, then a commit:",
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="A page image record: bytes 0 to 4 length 4115, bytes 4 to 8 CRC, byte 8 kind 1, bytes 9 to 13 page number 3, byte 13 name length 5, bytes 14 to 19 the name 16384, then 4096 bytes of page. Below, a commit record: length 9, CRC, kind 2. The CRC covers everything after the first 8 bytes">
  <text x="10" y="20" class="t">page image (4115 bytes)</text>
  <rect x="10" y="30" width="70" height="40" class="lend"/><text x="45" y="55" text-anchor="middle" class="mono">4115</text>
  <rect x="80" y="30" width="70" height="40" class="lend"/><text x="115" y="55" text-anchor="middle" class="mono">crc</text>
  <rect x="150" y="30" width="40" height="40" class="hot"/><text x="170" y="55" text-anchor="middle" class="mono">1</text>
  <rect x="190" y="30" width="70" height="40" class="box"/><text x="225" y="55" text-anchor="middle" class="mono">3</text>
  <rect x="260" y="30" width="40" height="40" class="box"/><text x="280" y="55" text-anchor="middle" class="mono">5</text>
  <rect x="300" y="30" width="90" height="40" class="box"/><text x="345" y="55" text-anchor="middle" class="mono">16384</text>
  <rect x="390" y="30" width="240" height="40" class="box"/><text x="510" y="55" text-anchor="middle" class="mono">the page: 4096 bytes</text>
  <text x="10" y="88" class="lbl">0..4 length</text><text x="80" y="102" class="lbl">4..8 CRC-32</text><text x="150" y="88" class="lbl">8 kind</text>
  <text x="190" y="102" class="lbl">9..13 page no</text><text x="260" y="88" class="lbl">13 n</text><text x="300" y="102" class="lbl">14.. file name (n bytes)</text>
  <path class="arrow-b" d="M150 116 H630"/><text x="300" y="132" class="lbl blue">the CRC covers these bytes: everything after the header</text>
  <text x="10" y="170" class="t">commit (9 bytes)</text>
  <rect x="10" y="180" width="70" height="40" class="lend"/><text x="45" y="205" text-anchor="middle" class="mono">9</text>
  <rect x="80" y="180" width="70" height="40" class="lend"/><text x="115" y="205" text-anchor="middle" class="mono">crc</text>
  <rect x="150" y="180" width="40" height="40" class="ok"/><text x="170" y="205" text-anchor="middle" class="mono">2</text>
  <text x="210" y="205" class="lbl">every page image before it, back to the previous commit, belongs to one transaction</text>
</svg>`, caption: 'Numbers are u32 little-endian, as in minipg\'s pages. 8 + 1 + 4 + 1 + 5 + 4096 = 4115.' },
        "The **CRC-32** is a 32-bit checksum of the record's body. Change one bit of the body and the CRC no longer matches. Run this, then change one character of the input:",
        { code: rs`
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn main() {
    println!("{:08x}", crc32(b"123456789"));
    println!("{:08x}", crc32(b"123456788"));
}`, run: true },
        "`cbf43926` is the check value every CRC-32 gives for `123456789`, so it tells you the code is right. The loop treats the bytes as one long binary number and keeps the remainder of dividing it by a fixed polynomial (`0xEDB88320`).",
        "In that code, `^` is XOR, which sets a bit where the two inputs differ. `crc ^= x` applies it in place. `!crc` flips every bit. `for &byte in bytes` copies each `u8` out of the slice. `{:08x}` prints a number in hexadecimal, padded with zeros to 8 digits.",
        "The checksum catches a **torn record**: a crash in the middle of an append leaves the length and part of the body, but the rest never arrives. Reading stops at the first record that is too short or whose CRC is wrong. Nothing after it can be trusted.",
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="The log file as four records back to back, starting at bytes 0, 4115, 4124 and 8239. The last one is cut off: its length says 4115 bytes but only 100 are there. Reading stops before it, and opening the log cuts the file at byte 8239">
  <rect x="10" y="40" width="200" height="40" class="box"/><text x="22" y="65" class="mono">page 16384 p0</text>
  <rect x="210" y="40" width="40" height="40" class="ok"/><text x="216" y="65" class="mono">C</text>
  <rect x="250" y="40" width="200" height="40" class="box"/><text x="262" y="65" class="mono">page 16384 p1</text>
  <rect x="450" y="40" width="70" height="40" class="err"/><text x="456" y="65" class="mono">torn</text>
  <rect x="520" y="40" width="110" height="40" class="ghost"/><text x="532" y="65" class="lbl">never written</text>
  <text x="10" y="30" class="lbl">0</text><text x="210" y="30" class="lbl">4115</text><text x="250" y="30" class="lbl">4124</text><text x="450" y="30" class="lbl">8239</text>
  <path class="arrow-o" d="M450 96 V82"/><text x="360" y="112" class="lbl">reading stops here, and open cuts the file here</text>
  <text x="10" y="140" class="lbl">each record's LSN is the byte where it starts: 0, 4115, 4124, 8239</text>
</svg>`, caption: 'An LSN (log sequence number) is a position in the log. minipg uses the byte offset.' },
        { pg: "A Postgres WAL record starts with an `XLogRecord` header: `xl_tot_len` (the length), `xl_xid` (the transaction), `xl_prev` (the LSN of the record before), `xl_info`, `xl_rmid` (which part of Postgres replays it) and `xl_crc`, a CRC-32C. An LSN prints as two hex numbers, like `0/16B3F70`, and `SELECT pg_current_wal_lsn();` shows where the log ends now. Every page header stores the LSN of the last record that changed it (`pd_lsn`), and the tool `pg_waldump` prints records in a readable form." },
        { terms: [
          ['CRC-32', 'A 32-bit checksum. A record whose stored CRC differs from the CRC of its bytes is damaged or torn.'],
          ['torn record', 'A record only partly written when the crash came.'],
          ['LSN', 'Log sequence number: the position of a record in the log. In minipg, its first byte.'],
        ] },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-rule', q: 'minipg appends an insert\'s page images and a commit to the log and syncs it. Then the power goes out before the pages reach `16384`. What does the next start find?', choices: ['The row, because recovery copies the page from the log', 'No row, because the data file never got it', 'A corrupt database'], answer: 0,
          explain: 'The commit was in the log on disk. Recovery writes the page image into the file, so the committed row is back.' },
        { id: 'q-tail', q: 'The log holds `page A`, `commit`, `page B`, and then the file ends. Which pages does recovery write?', choices: ['A only', 'A and B', 'Neither'], answer: 0,
          explain: 'B has no commit after it, so its transaction never committed. Recovery skips it.' },
        { id: 'q-le', q: 'What does this print?', wrap: true, code: rs`
let len: u32 = 4115;
println!("{:?}", len.to_le_bytes());`, choices: ['`[19, 16, 0, 0]`', '`[0, 0, 16, 19]`', '`[4115]`'], answer: 0,
          explain: '4115 is 0x1013. Little-endian puts the low byte first: 0x13 (19), then 0x10 (16), then two zeros.' },
        { id: 'q-crc', q: 'Why does each record carry a CRC when the length already says where it ends?', choices: ['A crash can leave a record with the right length but missing or garbage bytes', 'The CRC makes the record smaller', 'The OS needs it to write the file'], answer: 0,
          explain: 'The length is written first, so a torn record can have a correct length followed by bytes that never arrived. Only the CRC shows the body is whole.' },
      ],
    },
    {
      type: 'task', id: 't-crc', kind: 'build', title: 'A checksum',
      focus: 'src/wal.rs',
      blocks: [
        "Create `src/wal.rs` (and `pub mod wal;` in `lib.rs`) with the CRC-32 from the example:",
        { code: rs`
pub fn crc32(bytes: &[u8]) -> u32`, file: 'src/wal.rs' },
        "Read `tests/wal_crc.rs`. The check value for `123456789` is `0xCBF43926`, and no bytes at all give 0.",
      ],
      newHere: [
        { name: '`src/wal.rs` and `pub mod wal;`',
          what: '`src/wal.rs` is a new module, as in lesson 1.13. The line in `lib.rs` tells the compiler the file exists and lets the tests see it.' },
        { name: '`//!` at the top of the file',
          what: '`//!` starts a doc comment for the whole file, saying what the module is for. You met it in `page.rs` and `node.rs`.' },
        { name: '`0xFFFF_FFFF`',
          what: '`0xFFFF_FFFF` is a `u32` with all 32 bits set to 1, written in hexadecimal (base 16) as in lesson 1.2. The compiler ignores the `_`, which is only for your eyes.' },
        { name: '`^` and `^=`',
          what: '`0b1100 ^ 0b1010` is `0b0110`. `^` is **XOR** (exclusive or), which sets each bit of the result where the two inputs differ. `crc ^= x` is short for `crc = crc ^ x`.' },
        { name: '`>>` and `&` on numbers',
          what: '`crc >> 1` shifts right, which drops the lowest bit. `crc & 1` keeps only the lowest bit, so it is 1 or 0. Both come from lesson 1.2.' },
        { name: '`!crc` on a number',
          what: '`!crc` flips every bit of an integer, so each 0 becomes 1 and each 1 becomes 0. On a `bool`, `!` means not.' },
        { name: '`for &byte in bytes`',
          what: 'Looping over a `&[u8]` hands out `&u8` references. The `&` in the pattern copies the `u8` out, so `byte` is a plain `u8`.' },
        { name: '`for _ in 0..8`',
          what: '`for _ in 0..8` runs the body 8 times. `_` means you need no counter.' },
        { name: '`b"123456789"` in the tests',
          what: '`b"123456789"` is a byte string: the ASCII bytes of the text, as a `&[u8; 9]`. You met it in lesson 1.8.' },
        { name: '`[7u8; 4096]`, `0b0000_0100` and `assert_ne!`',
          what: '`[7u8; 4096]` is an array of 4096 bytes, all 7. `0b...` writes a number in binary. `assert_ne!(a, b)` fails the test when the two values are **equal**.' },
      ],
      tests: CRC_TESTS,
      solution: CRC,
      why: [
        { name: 'A CRC for the checksum',
          what: 'The CRC folds each byte in at its position, so swapped or changed bytes give another value. The test `the_order_of_the_bytes_matters` checks this.',
          why: 'A plain sum of the bytes gives the same answer for `ab` and `ba`. Many different damages cancel out in a sum.' },
        { name: 'Start at `0xFFFF_FFFF`, flip at the end',
          what: 'Both steps are part of the standard CRC-32 that zip and Ethernet use.',
          why: 'With a start of 0, leading zero bytes would leave the CRC at 0, so extra zeros would go unnoticed. Starting at all ones makes every byte count. Following the standard also gives the known check value `cbf43926`, so you can tell your code is right.' },
        { name: '`0xEDB8_8320`',
          what: '`0xEDB8_8320` is the CRC-32 polynomial, with its bits in reverse order.',
          why: 'This loop works from the lowest bit up, so it needs the reversed form. The standard fixes the value, so you do not choose it.' },
        { name: 'A bit-by-bit loop',
          what: '`crc32` handles one bit per step, 8 steps per byte.',
          why: 'Fast CRC code precomputes a table of 256 values and handles a whole byte per step, about 8 times faster. We chose the loop because it is 8 lines and shows the math. A commit spends milliseconds on the fsync and microseconds on the CRC, so speed does not matter here.' },
        { name: 'The CRC is written by hand',
          what: 'minipg has its own `crc32`.',
          why: 'The crate `crc32fast` does the same job with special CPU instructions. minipg uses no outside crates, and its `Cargo.toml` has an empty `[dependencies]`. That is a course choice, so you see every piece.' },
        { name: 'minipg uses CRC-32',
          what: 'Postgres uses CRC-32C, which has another polynomial, `0x82F6_3B78`.',
          why: 'Modern CPUs compute CRC-32C with one instruction. Both catch torn records equally well, and we picked the better-known CRC-32. Switching would mean changing the one constant.' },
      ],
      hints: [
        "Start with all 32 bits set: `0xFFFF_FFFF`. At the end, flip every bit with `!crc`.",
        "For each byte: XOR it into the low 8 bits (`crc ^= byte as u32`), then shift 8 times.",
        "On each shift, if the bit falling out (`crc & 1`) was 1, XOR in `0xEDB8_8320` after shifting right by one.",
        { code: rs`
for _ in 0..8 {
    crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
}` },
      ],
    },
    {
      type: 'task', id: 't-encode', kind: 'build', title: 'A record as bytes',
      focus: 'src/wal.rs',
      blocks: [
        { code: rs`
pub const HEADER_SIZE: usize = 8;
pub const PAGE: u8 = 1;
pub const COMMIT: u8 = 2;

pub enum Record {
    Page { file: String, page_no: u32, image: Box<Page> },
    Commit,
}

pub fn encode(record: &Record) -> Vec<u8>`, file: 'src/wal.rs' },
        "Derive `Debug, Clone, PartialEq` on `Record`. `encode` lays the record out as in the diagram: length, CRC of the body, then the body. Write the layout in the file's top comment too, the way `page.rs` and `node.rs` do.",
        "Read `tests/wal_encode.rs`.",
      ],
      newHere: [
        { name: '`pub const HEADER_SIZE: usize = 8;`',
          what: '`HEADER_SIZE` is a **constant**: a named value fixed when the program compiles, like `PAGE_SIZE` in part 8. Constant names are written in capitals.' },
        { name: '`pub enum Record { Page { ... }, Commit }`',
          what: '`Record` is an enum with two variants, as in lesson 1.10. `Page` carries named fields, like a struct, and `Commit` carries nothing.' },
        { name: '`Box<Page>`',
          what: 'A `Box` is a pointer that owns a value on the heap, and `Box::new(x)` moves `x` there. You met it in part 11 with `Explain(Box<Statement>)`. `Page` is `[u8; PAGE_SIZE]` from `pager.rs`.' },
        { name: '`#[derive(Debug, Clone, PartialEq)]`',
          what: '`#[derive(Debug, Clone, PartialEq)]` asks the compiler to write the code for `{:?}`, `.clone()` and `==`, as in lesson 1.14. The tests compare records with `assert_eq!`, which needs all three.' },
        { name: '`push`, `extend_from_slice` and `to_le_bytes`',
          what: '`push` adds one byte to a `Vec<u8>`, and `extend_from_slice` adds every byte of a slice. `to_le_bytes` gives the bytes of a number, low byte first. All three come from lesson 1.16.' },
        { name: '`file.as_bytes()` and `&image[..]`',
          what: '`as_bytes` gives the UTF-8 bytes of a `String` as a `&[u8]`. `&image[..]` is a slice of the whole page. It reaches through the `Box` to the array inside.' },
      ],
      tests: ENCODE_TESTS,
      solution: ENCODE,
      why: [
        { name: 'Length, then CRC, then the body',
          what: 'A reader takes the first 8 bytes and learns two things: how many bytes the record has, and which CRC they must give.',
          why: "Then it can read exactly one record and check it before it trusts any field. Postgres's record header starts the same way, with `xl_tot_len` and `xl_crc`." },
        { name: 'The length counts the header too',
          what: 'A record at byte `x` ends at `x + len`, so the next record starts there.',
          why: "This keeps the arithmetic for LSNs to one addition. Postgres's `xl_tot_len` also counts the header. It is a convention, and the other choice would work too." },
        { name: 'The CRC covers only the body',
          what: 'The CRC cannot cover itself, because it must be known before it is written. We leave the length out as well.',
          why: 'A damaged length still gets caught. It points at the wrong bytes, so the CRC of those bytes fails, or it runs past the end of the file.' },
        { name: '`image` is a `Box<Page>`',
          what: 'A `Record` points at the page on the heap, so it is about 40 bytes: a `String`, a `u32` and a pointer. A `Vec<Record>` stays small, and moving a record copies 40 bytes.',
          why: 'An enum is as big as its largest variant, so with the page inline every `Record` takes over 4 KiB, even a `Commit`. The cost is one heap allocation per page record.',
          blocks: [{ code: rs`
Page { file: String, page_no: u32, image: Page }       // Record: about 4 KiB, even Commit
Page { file: String, page_no: u32, image: Box<Page> }  // Record: about 40 bytes` }] },
        { name: 'The page number is a `u32` on disk',
          what: 'The record stores the page number in 4 bytes. That allows 4 billion pages, 16 TB per file.',
          why: 'The buffer pool counts pages in `usize`, which is 8 bytes on a 64-bit machine and 4 on a 32-bit one. Bytes on disk need one fixed size.' },
        { name: "The name's length in one byte",
          what: '`file.len() as u8` stores the length of the name in a single byte, so names can be up to 255 bytes.',
          why: 'minipg makes the names itself, and the longest is like `16384.idx`, 9 bytes. `as u8` would silently keep only the low 8 bits of a longer length. We accept that limit.' },
        { name: 'A record names its file',
          what: 'A page record says `16384.idx`, the exact file to write.',
          why: 'Recovery writes `dir/<file>` without asking the catalog. A table\'s oid would need the catalog, and the catalog files `1259` and `1249` may be the very pages being recovered.' },
        { name: 'The body built first, in its own `Vec`',
          what: "The header needs the body's length and CRC, so the body comes first. Then the header goes in front.",
          why: 'The code reads in the order the bytes have meaning. The other way is to push 8 zero bytes and fill them in later. That also works and saves one copy, but the patching is harder to read.' },
      ],
      hints: [
        "The image is in a `Box` so that a `Record` stays small on the stack: a `Vec<Record>` of commits would otherwise take 4 KiB per entry.",
        "Build the body first, in its own `Vec`. Then its length and CRC are known, and the header can go in front.",
        { code: rs`
Record::Page { file, page_no, image } => {
    body.push(PAGE);
    body.extend_from_slice(&page_no.to_le_bytes());
    body.push(file.len() as u8);
    body.extend_from_slice(file.as_bytes());
    body.extend_from_slice(&image[..]);
}` },
        "The length counts the whole record: `(HEADER_SIZE + body.len()) as u32`.",
      ],
    },
    {
      type: 'task', id: 't-decode', kind: 'build', title: 'Read records back, and stop at a torn one',
      focus: 'src/wal.rs',
      blocks: [
        { code: rs`
pub fn decode(bytes: &[u8]) -> Option<(Record, usize)>
pub fn read_records(bytes: &[u8]) -> (Vec<Record>, usize)`, file: 'src/wal.rs' },
        "`decode` reads the record at the start of `bytes` and says how many bytes it took. It returns `None` for anything that is not a whole, undamaged record: too few bytes, a length past the end, a wrong CRC, an unknown kind.",
        "`read_records` decodes one record after another until `decode` says `None`. It returns the records and where the good part ends. Read `tests/wal_decode.rs`: `a_torn_last_record_is_ignored` is the case this lesson is about.",
      ],
      newHere: [
        { name: '`Option<(Record, usize)>`',
          what: '`Option<(Record, usize)>` is `None`, or `Some` with a pair: the record and its length in bytes. A pair in parentheses is a **tuple** (lesson 1.9).' },
        { name: '`bytes.get(a..b)`',
          what: '`bytes.get(a..b)` returns `Some(&bytes[a..b])` when the range fits inside the slice, and `None` otherwise. Indexing with `bytes[a..b]` would panic instead.' },
        { name: '`?` on an `Option`',
          what: 'In a function that returns `Option`, `x?` gives the value inside `Some`. On `None`, it returns `None` from the function at once. It works like `?` on a `Result`, from lesson 1.11.' },
        { name: '`u32::from_le_bytes([b[0], b[1], b[2], b[3]])`',
          what: '`u32::from_le_bytes` builds a `u32` from 4 bytes, low byte first, as in lesson 1.16.' },
        { name: '`match *body.first()? { COMMIT => ..., PAGE => ..., _ => ... }`',
          what: '`first()` gives `Option<&u8>`, the first byte. `?` unwraps it and `*` reads the byte. A constant like `COMMIT` works as a pattern: the arm runs when the value equals it.' },
        { name: '`String::from_utf8(v).ok()?`',
          what: '`from_utf8` turns a `Vec<u8>` into a `String`, or fails if the bytes are not valid UTF-8. `.ok()` turns that `Result` into an `Option`, dropping the error, so `?` can use it.' },
        { name: '`copy_from_slice` and `while let`',
          what: '`a.copy_from_slice(b)` copies every byte of `b` into `a`, and both must have the same length. `while let Some(x) = ... { }` loops as long as the pattern matches. Both come from parts 6 and 10.' },
        { name: '`use minipg::wal::{self, Record};` in the tests',
          what: '`self` imports the module name `wal` itself, next to `Record`. Then the tests can write `wal::decode` and `Record::Commit`.' },
      ],
      tests: DECODE_TESTS,
      solution: DECODE,
      why: [
        { name: '`decode` returns an `Option`',
          what: '`decode` says `None` for every bad case: too short, wrong CRC, unknown kind.',
          why: 'A torn record is the normal end of a log after a crash, and the caller does the same thing in every case: it stops. A `Result` would carry a reason that nothing reads.' },
        { name: '`decode` reads with `get`',
          what: 'Every read in `decode` goes through `get` and `?`.',
          why: 'A torn log is exactly where lengths point past the end. With indexing, minipg would panic at every start after a crash.' },
        { name: 'The CRC check comes before any field is read',
          what: '`decode` checks the CRC of the body, then reads the kind, the page number and the name.',
          why: 'After the check, every field comes from bytes that were written whole. Reading fields first would act on garbage before knowing it is garbage.' },
        { name: 'The check `page.len() != PAGE_SIZE`',
          what: 'A page record must hold exactly one page after its name.',
          why: '`copy_from_slice` panics when the lengths differ. The CRC proves the bytes are whole, but a record from a bug or another format could still have the wrong size.' },
        { name: '`decode` returns the length it used',
          what: "Only the record's own bytes say how long it is.",
          why: '`read_records` needs that number to find where the next record starts.' },
        { name: 'Reading stops at the first bad record',
          what: '`read_records` ends the log at the first record `decode` refuses.',
          why: 'A torn record cannot be skipped, because its length is part of the damage and nobody knows where the next record starts. Anything after the crash point also never committed. Postgres ends its WAL the same way.' },
        { name: '`u32_at` as a private helper',
          what: '`u32_at` reads 4 bytes as a `u32`, and it has no `pub`.',
          why: 'It turns 3 lines into one call in 3 places. Only `wal.rs` needs it, so it stays private.' },
      ],
      hints: [
        "`bytes.get(a..b)` returns `None` instead of panicking when the range is outside the slice, or when `a > b`. With `?` that ends `decode` with `None`.",
        "A small helper keeps the number reading short:",
        { code: rs`
fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}` },
        "`bytes.get(HEADER_SIZE..len)?` is the body. It fails for a length under 8 and for a length past the end: both mean the record is torn.",
        "For a page image, check that exactly `PAGE_SIZE` bytes follow the name, then copy them into `[0u8; PAGE_SIZE]` with `copy_from_slice`.",
      ],
    },
    {
      type: 'task', id: 't-wal-file', kind: 'build', title: 'The log file',
      focus: 'src/wal.rs',
      blocks: [
        { code: rs`
pub struct Wal { file: File, len: u64 }

impl Wal {
    pub fn open(path: &str) -> Result<(Wal, Vec<Record>), DbError>
    pub fn append(&mut self, record: &Record) -> Result<u64, DbError>
    pub fn sync(&mut self) -> Result<(), DbError>
}`, file: 'src/wal.rs' },
        { list: [
          '`open` creates the file if needed, reads it all, and returns the records in it. It cuts the file at the end of the last good record.',
          '`append` writes a record at the end and returns its LSN, the byte where it starts.',
          '`sync` calls `sync_all` on the file.',
        ] },
        "Read `tests/wal_file.rs`. The last test shows why `open` must cut a torn tail: a record appended after garbage could never be read back.",
      ],
      newHere: [
        { name: '`pub struct Wal { file: File, len: u64 }`',
          what: '`Wal` is a public struct with private fields. Code outside `wal.rs` can hold a `Wal` and call its methods, but cannot touch `file` or `len`.' },
        { name: '`OpenOptions::new().read(true).write(true).create(true).open(path)`',
          what: '`OpenOptions` opens a file with the chosen permissions, as in parts 7 and 8. `create(true)` makes the file when it does not exist.' },
        { name: '`read_to_end(&mut bytes)`',
          what: '`read_to_end` reads the whole file into a `Vec<u8>`, as in part 7.' },
        { name: '`file.set_len(n)`',
          what: '`set_len(n)` changes the file\'s size to `n` bytes. Bytes after `n` are cut off, and a larger `n` adds zero bytes.' },
        { name: '`seek(SeekFrom::Start(n))`, `write_all` and `sync_all`',
          what: '`seek` moves the file\'s position to byte `n`, and `write_all` writes every byte there. `sync_all` waits until the file is on the disk. All three come from part 8.' },
        { name: '`use std::io::{Read, Seek, SeekFrom, Write};`',
          what: '`read_to_end`, `seek` and `write_all` are trait methods. A trait method can only be called when its trait is in scope, as in lesson 1.14.' },
        { name: '`std::fs::metadata(&path).len()` and `drop(wal)` in the tests',
          what: '`metadata` asks the OS about a file, and `.len()` is its size in bytes. `drop(wal)` ends the `Wal` early, which closes its file.' },
      ],
      tests: FILE_TESTS,
      solution: FILE,
      why: [
        { name: '`open` returns the records it read',
          what: 'Opening reads the whole file anyway, to find where the good part ends.',
          why: 'Returning the records saves a second read. Recovery needs exactly these records.' },
        { name: '`open` cuts the file with `set_len`',
          what: 'After `open`, the file ends right after the last good record.',
          why: 'Without the cut, the next append would land after the torn bytes. Reading would stop at the garbage and never reach the new record. The last test shows this.' },
        { name: '`Wal` keeps `len`',
          what: '`append` knows where the file ends without asking the OS.',
          why: 'The LSN is known before the write, so `append` can return it. `SeekFrom::End(0)`, or a file opened with `append(true)`, would also work. Keeping `len` makes the position visible in the code.' },
        { name: '`u64` for `len` and the LSN',
          what: 'The standard library measures files in `u64`: `seek`, `set_len` and `metadata().len()` all use it.',
          why: 'Using the same type avoids conversions, and a log can grow past 4 GB.' },
        { name: '`append` and `sync` are separate',
          what: '`append` only writes to the OS page cache. `sync` waits for the disk.',
          why: 'A commit appends several records, then syncs once. One fsync per commit costs milliseconds. One per record would multiply that by the number of pages.' },
        { name: 'The log syncs with `sync_all`',
          what: '`sync_all` also saves metadata such as the time the file changed.',
          why: '`sync_data` skips it and would also work, because it still saves a change of size. We use `sync_all` everywhere in minipg, so there is one rule to remember.' },
        { name: '`len` grows after the write',
          what: '`self.len += ...` comes after `write_all(...)?`.',
          why: 'If the write fails, `?` returns first, and `len` still matches the file.' },
      ],
      hints: [
        "Open with `OpenOptions::new().read(true).write(true).create(true)`, then `read_to_end` into a `Vec<u8>`.",
        "`file.set_len(good as u64)` cuts the file after the good records.",
        "Keep `len` in the struct. `append` seeks to `len`, writes, then adds the record's length to it.",
        { code: rs`
let lsn = self.len;
let bytes = encode(record);
self.file.seek(SeekFrom::Start(lsn))?;
self.file.write_all(&bytes)?;
self.len += bytes.len() as u64;
Ok(lsn)` },
      ],
    },
    {
      type: 'read', id: 'commit-recover', title: 'Commit, crash, recover',
      blocks: [
        "Now the log meets the database. A **commit** makes the changes since the last commit durable, in four steps:",
        { svg: `<svg viewBox="0 0 640 290" role="img" aria-label="Commit: 1, the dirty pages of every buffer pool become page records in the log. 2, a commit record follows. 3, one fsync of the log. 4, the pages are written to their files without a sync, and become clean. A crash after step 3 loses nothing. Recovery at the next start: read the log, write the images of every committed group into their files, skip the group with no commit at the end, sync, then empty the log">
  <text x="10" y="20" class="t">commit</text>
  <rect x="10" y="30" width="145" height="56" rx="3" class="hot"/><text x="20" y="52" class="t">1 page images</text><text x="20" y="72" class="lbl">every dirty page</text>
  <rect x="165" y="30" width="145" height="56" rx="3" class="ok"/><text x="175" y="52" class="t">2 commit</text><text x="175" y="72" class="lbl">9 bytes</text>
  <rect x="320" y="30" width="145" height="56" rx="3" class="lend"/><text x="330" y="52" class="t">3 fsync wal</text><text x="330" y="72" class="lbl">now it is durable</text>
  <rect x="475" y="30" width="155" height="56" rx="3" class="box"/><text x="485" y="52" class="t">4 write pages</text><text x="485" y="72" class="lbl">no fsync: OS cache</text>
  <path class="arrow" d="M155 58 H163"/><path class="arrow" d="M310 58 H318"/><path class="arrow" d="M465 58 H473"/>
  <text x="10" y="108" class="lbl">then psql hears INSERT 0 1. A crash after step 3 loses nothing.</text>
  <text x="10" y="150" class="t">recovery, at the next start</text>
  <rect x="10" y="162" width="130" height="34" class="box"/><text x="20" y="184" class="mono">16384 p0</text>
  <rect x="140" y="162" width="130" height="34" class="box"/><text x="150" y="184" class="mono">16384.idx p0</text>
  <rect x="270" y="162" width="40" height="34" class="ok"/><text x="280" y="184" class="mono">C</text>
  <rect x="310" y="162" width="130" height="34" class="box"/><text x="320" y="184" class="mono">16384 p0</text>
  <rect x="440" y="162" width="60" height="34" class="err"/><text x="450" y="184" class="lbl">end</text>
  <path class="arrow-o" d="M140 208 V222"/><text x="20" y="238" class="lbl">committed: written into the files</text>
  <path class="arrow" d="M375 208 V222"/><text x="320" y="238" class="lbl">no commit after it: skipped</text>
  <text x="10" y="272" class="lbl">then every file is synced, and the log is emptied: the next records start at byte 0</text>
</svg>`, caption: 'Step 4 needs no fsync because step 3 already made the change safe. The data files catch up for free at the next checkpoint.' },
        "A **checkpoint** ends the log's job. It writes every changed page to its file, syncs the files, and empties the log. minipg checkpoints when it quits, and recovery ends with one too.",
        "The order matters there too. Emptying the log before the files are synced would throw away the only copy of a change. Keeping an old log after newer pages reached the files would let recovery write old images over new pages.",
        { h: 'How the tests crash minipg' },
        "A crash test needs minipg to die at a chosen moment, and the disk to look the way it would after a real crash. Two helpers in `tests/crash/mod.rs` do this:",
        { list: [
          "`kill_after(dir, input)` types the input into minipg, waits for every answer, and kills the process, like `kill -9`. minipg gets no checkpoint. Anything it wrote is still in the OS page cache, so the files keep it.",
          "`power_cut(dir, saved)` puts the data files back to bytes saved earlier with `save_files`. That is what a power cut can do to writes that were never synced. The log stays as it is, because every commit synced it.",
        ] },
        { mem: "After `kill -9`, the kernel still holds the process's writes in its page cache and writes them out later, so nothing written is lost. A power cut empties the page cache: only synced bytes survive. A crash test that only kills the process can pass even without recovery. So the recovery tests also cut the power.", title: 'Two kinds of crash' },
        { pg: "Postgres's `checkpointer` process runs a checkpoint every `checkpoint_timeout` (5 minutes) or when the WAL grows past `max_wal_size` (1 GB). It writes the **REDO point** (where replay must start) into `pg_control`. After a crash, the startup process replays from there (`PerformWalRecovery`). Each page's `pd_lsn` says which records the page already has, so replay skips the older ones. At the end, Postgres runs an end-of-recovery checkpoint, as minipg does. minipg logs whole pages and writes them in order, so it needs no LSN in its pages." },
      ],
    },
    {
      type: 'task', id: 't-dirty-pages', kind: 'build', title: 'List and write the dirty pages',
      focus: 'src/storage/buffer_pool.rs',
      blocks: [
        { code: rs`
pub fn dirty_pages(&self) -> Vec<(usize, Page)>
pub fn write_dirty(&mut self) -> Result<(), DbError>`, file: 'src/storage/buffer_pool.rs' },
        "`dirty_pages` returns a copy of every dirty page with its page number, sorted by page number. `write_dirty` writes the dirty pages through the pager, with no sync, and marks them clean. `flush_all` becomes `write_dirty`, then `sync`.",
        "Read `tests/buffer_dirty_pages.rs`.",
      ],
      newHere: [
        { name: '`Vec<(usize, Page)>`',
          what: '`Vec<(usize, Page)>` is a vector of pairs. Each pair holds a page number and a copy of that page.' },
        { name: '`if let (Some(page_no), true) = (frame.page_no, frame.dirty)`',
          what: 'This `if let` builds a tuple of two values and matches both at once. The arm runs only when the frame holds a page **and** is dirty. The pattern `true` matches only `true`.' },
        { name: '`pages.sort_by_key(|(page_no, _)| *page_no)`',
          what: '`sort_by_key` sorts the vector by the value the closure returns for each item. A **closure** is a small unnamed function, from lesson 1.12. Its parameter pattern takes the pair apart, and `*` copies the number out of the reference.' },
        { name: '`pages[0].1` in the tests',
          what: '`.0`, `.1` and so on reach the fields of a tuple by position.' },
      ],
      tests: DIRTY_TESTS,
      solution: DIRTY,
      why: [
        { name: '`dirty_pages` returns copies',
          what: '`frame.data` is an array of `u8`, so writing it copies all 4096 bytes.',
          why: 'References into the pool would keep it borrowed. The commit needs `&mut` on the pools later, to write and clean the pages. A copy costs about a microsecond per page, which is small next to the fsync.' },
        { name: 'Sorted by page number',
          what: 'Frames sit in whatever order the clock filled them.',
          why: 'Sorting gives the log a predictable order, which the tests check, and writes each file front to back. Correctness does not need it, because each page appears once.' },
        { name: '`write_dirty` without a sync',
          what: '`write_dirty` hands the pages to the pager and marks them clean. `flush_all` is now `write_dirty`, then `sync`.',
          why: 'At commit, the log is already synced and holds every page, so the data files need no fsync. The checkpoint still needs the sync. One loop now serves both.' },
      ],
      hints: [
        "`write_dirty` is the loop that `flush_all` has today, without the sync at the end.",
        "A `Page` is an array, so `frame.data` copies it into the `Vec`.",
        { code: rs`
for frame in &self.frames {
    if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
        pages.push((page_no, frame.data));
    }
}
pages.sort_by_key(|(page_no, _)| *page_no);` },
      ],
    },
    {
      type: 'task', id: 't-page-records', kind: 'build', title: 'Every changed page as a record',
      focus: 'src/database.rs',
      blocks: [
        "The database has many pools: one per table for the heap, one for its index, and two for the catalog. A record names its file, so each pool needs the name of its file.",
        { code: rs`
// btree.rs
pub fn pool_mut(&mut self) -> &mut BufferPool
// table.rs
pub fn pools_mut(&mut self) -> [&mut BufferPool; 2]   // heap, then index
// database.rs
fn pools(&mut self) -> Vec<(String, &mut BufferPool)>
pub fn page_records(&mut self) -> Vec<Record>`, file: 'src/database.rs' },
        "`pools` lists `1259` and `1249` for the catalog, then `<oid>` and `<oid>.idx` for each table. `page_records` turns every dirty page of every pool into a `Record::Page`.",
        "Read `tests/wal_page_records.rs`.",
      ],
      newHere: [
        { name: '`pub fn pool_mut(&mut self) -> &mut BufferPool`',
          what: '`pool_mut` returns a mutable reference to a field. While the caller holds it, the B-tree stays borrowed.' },
        { name: '`[&mut BufferPool; 2]`',
          what: '`[&mut BufferPool; 2]` is an array of two mutable references.' },
        { name: '`[&mut self.pool, self.index.pool_mut()]`',
          what: 'This line borrows two different fields of `self` mutably at the same time. The borrow checker allows it because the fields do not overlap.' },
        { name: '`let [heap, index] = table.pools_mut();`',
          what: '`let [heap, index]` takes an array apart into named variables, as `let (a, b) = pair` does for a tuple.' },
        { name: '`Vec<(String, &mut BufferPool)>`',
          what: '`pools` returns a vector of pairs: a file name and a mutable reference to a pool. While the vector lives, `self` stays borrowed.' },
        { name: '`catalog::FIRST_OID + i as u32`',
          what: '`as` binds tighter than `+`, so this converts `i` first, then adds.' },
        { name: '`if let Record::Page { file, page_no, .. } = record` in the tests',
          what: 'This `if let` matches one variant and takes two of its fields. `..` skips the rest.' },
        { name: '`let Some(...) = ... else { panic!(...) };`',
          what: 'A **let-else**, from part 4. When the pattern matches, its names are available after the line. When it does not, the `else` block runs, and that block must leave the function.' },
      ],
      tests: RECORDS_TESTS,
      solution: RECORDS,
      why: [
        { name: '`pools` returns names with the pools',
          what: 'Each record needs the name of its file, and only the database knows which pool belongs to which file.',
          why: 'One function holds that mapping. Commit, rollback and no-steal all loop over it later.' },
        { name: '`pools` is private, `page_records` is public',
          what: "`pools` hands out `&mut` access to the database's insides.",
          why: "Callers outside need only the records. Keeping `pools` private stops other code from changing a pool behind the database's back." },
        { name: '`pools` returns a `Vec`',
          what: '`pools` collects the references into a `Vec`.',
          why: 'The other way is `for_each_pool(|name, pool| ...)`, which calls a closure for each pool. A `Vec` is easier to read and loop over, at the cost of one small allocation per call.' },
        { name: '`pools_mut` returns an array',
          what: '`pools_mut` returns `[&mut BufferPool; 2]`.',
          why: 'A tuple of two `&mut BufferPool` would work the same. Both pools have the same type, so an array fits and allows a `for` loop. This is a matter of taste.' },
        { name: '`pool_mut` on `BTree`',
          what: "The B-tree's `pool` field is private.",
          why: 'A method gives `Table` access without making the field public to every module.' },
        { name: '`FIRST_OID + i` for each table',
          what: 'Tables sit in `tables` in creation order, and oids are given in that order (part 11).',
          why: 'The position in the vector gives the oid, so the database stores no second list.' },
        { name: '`file.clone()` for each record',
          what: 'Each `Record` owns its name as a `String`.',
          why: 'A heap pool with three dirty pages makes three records, and each needs its own copy of `16384`. The copies are a few bytes each.' },
      ],
      hints: [
        "`[&mut self.pool, self.index.pool_mut()]` borrows two different fields at once, which Rust allows.",
        "Put the catalog tables and the user tables into one list of `(oid, &mut Table)` first. The oid of `tables[i]` is `catalog::FIRST_OID + i as u32`.",
        { code: rs`
let mut pools = Vec::new();
for (oid, table) in tables {
    let [heap, index] = table.pools_mut();
    pools.push((oid.to_string(), heap));
    pools.push((table::index_path(&oid.to_string()), index));
}` },
        "A table without a primary key has an index pool in memory that never gets a dirty page, so it adds no records.",
      ],
    },
    {
      type: 'task', id: 't-commit', kind: 'build', title: 'Commit: the log first, then the pages',
      focus: 'src/database.rs',
      blocks: [
        { code: rs`
pub struct Database { ..., wal: Option<Wal> }

pub fn commit(&mut self) -> Result<(), DbError>`, file: 'src/database.rs' },
        { steps: [
          '`open` opens `dir/wal`. A database in memory has no log: `None`.',
          '`commit` gets the page records. With none, it returns at once: a SELECT logs nothing.',
          'With a log, it appends every record, then `Record::Commit`, then syncs.',
          'Then it calls `write_dirty` on every pool.',
          '`execute` commits after CREATE TABLE and INSERT, and `start` commits the catalog of a new database.',
        ] },
        { note: "`persist_format.rs` is replaced: the database folder now also holds the file `wal`.", title: 'Old test, updated' },
        "Read `tests/wal_commit.rs`.",
      ],
      newHere: [
        { name: '`wal: Option<Wal>`',
          what: '`wal` holds `Some(wal)` for a database in a folder and `None` for one in memory.' },
        { name: '`if let Some(wal) = &mut self.wal { ... }`',
          what: 'This block runs only when there is a log. `&mut` borrows the `Wal` inside the `Option`, so the block can append to it and the `Option` keeps it.' },
        { name: '`let (wal, _records) = ...`',
          what: 'A leading `_` in `_records` tells the compiler the value may stay unused. The value is kept, and the compiler gives no warning.' },
        { name: '`for (_, pool) in self.pools()`',
          what: 'This loop takes each pair apart and ignores the name with `_`.' },
        { name: '`log(&dir)[3..]` in the tests',
          what: '`log(&dir)[3..]` is a slice of a `Vec` from index 3 to the end. It skips the new database\'s own records.' },
      ],
      tests: COMMIT_TESTS,
      solution: COMMIT,
      why: [
        { name: 'Records, commit, sync, then the pages',
          what: '`commit` appends every page record, then `Record::Commit`, then syncs the log. Only then does it write the pages to their files.',
          why: 'This is the write-ahead rule. If a page reached its file first and the power went out before the log was synced, the file would hold a change with no record of it.' },
        { name: 'One fsync per commit',
          what: 'The log is synced once, after the commit record.',
          why: 'An fsync waits for the drive, which takes milliseconds. Records appended before it reach the disk in the same wait.' },
        { name: 'The pages are written without a sync',
          what: '`write_dirty` hands the pages to the OS and returns.',
          why: 'If those writes are lost in a power cut, recovery copies the pages from the log. The data files catch up at the checkpoint.' },
        { name: 'Return early when nothing changed',
          what: 'With no page records, `commit` writes nothing.',
          why: 'A SELECT changes no page. Without the early return, every SELECT would append a commit record and pay an fsync.' },
        { name: 'Collect the records into a `Vec` first',
          what: '`self.pools()` borrows all of `self` mutably while its `Vec` lives.',
          why: 'You cannot also borrow `self.wal` during that time. So the records are collected, the vector of pools is dropped, the log is written, and `pools()` is called again for the writes.' },
        { name: 'A database in memory has no log',
          what: 'A database in memory gets no log at all.',
          why: 'A log protects files from a crash. A database in memory loses everything in a crash anyway, so there is nothing to recover. The pager needed both kinds of disk, but the log does not.' },
        { name: 'A database in memory still writes its pages',
          what: '`write_dirty` runs whether or not there is a log.',
          why: 'Then the rule "after a commit, no page is dirty" holds for both kinds. ROLLBACK relies on that rule later.' },
        { name: 'Commit after CREATE TABLE, INSERT and a new catalog',
          what: 'Each statement that changes pages commits right after it runs. `start` commits the catalog of a new database.',
          why: 'Until BEGIN exists, every statement is its own transaction. The new catalog commits so that the `users` table survives a crash too.' },
      ],
      hints: [
        "`Wal::open` also returns the records already in the log. Recovery uses them later. For now, name them `_records`.",
        "`self.pools()` borrows all of `self`, so collect the records into a `Vec` first. Then use `self.wal`, then loop over `self.pools()` again to write.",
        { code: rs`
if let Some(wal) = &mut self.wal {
    for record in &records {
        wal.append(record)?;
    }
    wal.append(&Record::Commit)?;
    wal.sync()?;
}` },
        "A database in memory still writes its dirty pages at commit. The memory pager then holds the committed pages, and the next steps rely on that.",
      ],
    },
    {
      type: 'task', id: 't-redo', kind: 'build', title: 'Redo the committed pages',
      focus: 'src/wal.rs',
      blocks: [
        { code: rs`
pub fn redo(dir: &str, records: &[Record]) -> Result<(), DbError>`, file: 'src/wal.rs' },
        "Walk the records in order. Keep page images in a waiting list. At a commit, write every waiting image into `dir/<file>` at its page number, sync the file, and clear the list. Images still waiting at the end never committed: drop them.",
        "A file may be shorter than the page number, or missing. Add zero pages until the page number is the next one, then write it. Read `tests/wal_redo.rs`.",
      ],
      newHere: [
        { name: '`records: &[Record]`',
          what: '`records: &[Record]` is a slice of records. `redo` reads them and does not take ownership.' },
        { name: '`match record { Record::Page { file, page_no, image } => ... }` on a `&Record`',
          what: 'Matching on a reference gives references to the fields: `file` is a `&String`, `page_no` a `&u32` and `image` a `&Box<Page>`. `*page_no` reads the number.' },
        { name: '`pending.drain(..)`',
          what: '`pending.drain(..)` removes every item from a `Vec` and hands each one out by value. The `Vec` is empty afterwards and can be filled again.' },
        { name: '`Pager::open`, `page_count`, `write_page` and `sync`',
          what: 'These are the pager\'s methods from part 8. Writing at `page_count()` adds a page at the end of the file.' },
        { name: '`vec![1u8; PAGE_SIZE]` in the tests',
          what: '`vec![1u8; PAGE_SIZE]` is a `Vec` of 4096 bytes, all 1. The tests compare it with the bytes `fs::read` returns.' },
      ],
      tests: REDO_TESTS,
      solution: REDO,
      why: [
        { name: 'A waiting list emptied at each commit',
          what: 'Page images wait in `pending` until a commit record arrives.',
          why: 'Only images with a commit after them belong to a finished transaction. Images still waiting at the end never committed, and they are dropped with the list.' },
        { name: '`pending` holds references',
          what: '`pending` holds `&String` and `&Box<Page>` pointing into `records`.',
          why: 'The records live for the whole call, so the references stay valid. Copying would cost 4 KiB per page.' },
        { name: 'Images are written in log order',
          what: 'A later image of the same page is written after the earlier one.',
          why: 'The last image is the newest state of the page, so it must win. The test `a_later_image_of_the_same_page_wins` checks this.' },
        { name: 'One pager per image',
          what: '`write_image` opens the file, writes one page, syncs and closes.',
          why: 'It is short and obviously right, at the cost of an open and an fsync per image. Recovery runs once at start, so we accept that. A faster version would group the images by file and sync each file once.' },
        { name: 'Zero pages fill a gap',
          what: 'When the file is shorter than the page number, `write_image` adds pages of zeros first.',
          why: 'The pager only adds the next page, `page_count()`. A power cut can leave a file shorter than the log expects, or remove it. A later step trims zero pages that stay empty.' },
        { name: 'Redo can run twice',
          what: 'Writing a whole page image twice leaves the same page.',
          why: 'If minipg crashes during recovery, the next start runs it again from the same log, safely. Logging whole pages gives this for free.' },
        { name: 'A free function in `wal.rs`',
          what: '`redo` takes the folder and the records. It needs no open `Wal`.',
          why: "It runs before any table is open, and it belongs with the log's format." },
      ],
      hints: [
        "`pending.drain(..)` hands out the items of a `Vec` and leaves it empty.",
        "Matching on `&Record` gives references: `Record::Page { file, page_no, image } => pending.push((file, *page_no as usize, image))`.",
        "`Pager::open` creates a missing file, and `write_page(page_count(), ..)` adds a page at the end.",
        { code: rs`
fn write_image(path: &str, page_no: usize, image: &Page) -> Result<(), DbError> {
    let mut pager = Pager::open(path)?;
    while pager.page_count() < page_no {
        // add a zero page
    }
    pager.write_page(page_no, image)?;
    pager.sync()
}` },
      ],
    },
    {
      type: 'task', id: 't-checkpoint', kind: 'build', title: 'A checkpoint when minipg quits',
      focus: 'src/database.rs',
      blocks: [
        { code: rs`
// wal.rs
pub fn reset(&mut self) -> Result<(), DbError>`, file: 'src/wal.rs' },
        "`reset` empties the log file (length 0), syncs it, and sets `len` back to 0. `Database::flush` becomes a checkpoint: after the tables are flushed (written and synced), it resets the log.",
        "The REPL already calls `flush` at `\\q` and at the end of input. Read `tests/wal_checkpoint.rs`.",
      ],
      newHere: [
        { name: '`self.file.set_len(0)?`',
          what: '`set_len(0)` cuts the log file down to 0 bytes.' },
        { name: '`common::run_with_args(&[&dir], ...)` in the tests',
          what: '`run_with_args` is the test helper from earlier parts. It runs the minipg binary on the folder `dir` and types the input into it.' },
      ],
      tests: CHECKPOINT_TESTS,
      solution: CHECKPOINT,
      why: [
        { name: 'Reset after the tables are flushed',
          what: '`flush` writes and syncs every table first, then empties the log.',
          why: 'Until the files are synced, the log may be the only safe copy of a change. Emptying it first could lose that change in a power cut.' },
        { name: 'Sync after `set_len(0)`',
          what: '`reset` syncs the empty file.',
          why: 'Without the sync, a power cut could bring back the old log. Recovery would then write old page images over newer pages.' },
        { name: '`len` goes back to 0',
          what: 'The next `append` starts at byte 0.',
          why: '`len` must always match the file, or the next record would land after a gap.' },
        { name: 'A checkpoint only when minipg quits',
          what: 'minipg checkpoints at `\\q`, at the end of input, and after recovery.',
          why: 'That is the simplest moment. The cost is a log that grows for the whole run. Postgres checkpoints every 5 minutes, or when the log passes `max_wal_size`.' },
      ],
      hints: [
        "`set_len(0)` cuts the file to nothing. Sync after it, so the empty log is what the disk has.",
        "Reset only after every table is flushed. The other order could lose a change.",
        { code: rs`
if let Some(wal) = &mut self.wal {
    wal.reset()?;
}` },
      ],
    },
    {
      type: 'task', id: 't-recover', kind: 'build', title: 'Recover on start',
      focus: 'src/database.rs',
      blocks: [
        "`Database::open` runs recovery before it opens any table: open the log, `redo` its records, then `reset` it. The files now hold every committed change, synced, so the log can start again from byte 0.",
        "Read `tests/crash/mod.rs` (the two crash helpers) and `tests/wal_recover.rs`. The last test adds the first 30 bytes of a record to the end of the log, as a crash in the middle of an append would.",
      ],
      newHere: [
        { name: '`use crate::wal::{self, Record, Wal};`',
          what: 'This line imports the module name `wal` next to two of its items. Then `database.rs` can call `wal::redo`.' },
        { name: '`let (mut wal, records) = ...`',
          what: 'A pattern can mark one name `mut` and leave the other immutable.' },
        { name: '`#![allow(dead_code)]` in `tests/crash/mod.rs`',
          what: '`#![allow(dead_code)]` silences the warning for helpers one test file does not use. The `!` applies it to the whole file.' },
        { name: '`Command::new(env!("CARGO_BIN_EXE_minipg"))`',
          what: '`Command` starts another program as a child process. `env!` reads a value when the code compiles. Cargo sets `CARGO_BIN_EXE_minipg` to the path of the built minipg binary for integration tests.' },
        { name: '`.stdin(Stdio::piped())` and `child.stdin.take()`',
          what: "A **pipe** connects the test to the child's input or output, so the test can type into minipg and read its answers. `take()` moves the pipe out of its `Option` field and leaves `None`." },
        { name: '`mpsc::channel()`',
          what: '`mpsc::channel()` makes a pair: a `sender` and a `receiver`. One thread sends values, and another receives them in order. `mpsc` means multiple producers, single consumer.' },
        { name: '`thread::spawn(move || { ... })`',
          what: '`thread::spawn` runs the closure on a new **thread**, a second line of execution in the same program. `move` gives the closure ownership of what it uses. Part 14 explains threads in detail.' },
        { name: '`recv_timeout`, `Instant` and `Duration`',
          what: '`recv_timeout(d)` waits at most `d` for a value from the channel. `Instant::now()` is the current moment, and `Duration::from_secs(3)` is 3 seconds.' },
        { name: '`child.kill()`',
          what: '`child.kill()` stops the child process at once, like `kill -9`. It runs no more code: no `Drop`, no flush, no checkpoint.' },
        { name: '`String::from_utf8_lossy` and `mod crash;`',
          what: '`from_utf8_lossy` turns bytes into text and replaces invalid UTF-8 with `�`. `mod crash;` loads `tests/crash/mod.rs` the way `mod common;` loads the common helpers.' },
      ],
      tests: RECOVER_TESTS,
      solution: RECOVER,
      why: [
        { name: 'Recovery comes before `Table::open`',
          what: '`open` runs `redo` before it opens the catalog tables.',
          why: 'The catalog files may be the very pages the log brings back. The test `a_created_table_survives_a_crash_and_a_power_cut` loses the rows of `pg_class`. Opening the tables first would read the old pages.' },
        { name: 'Reset right after redo',
          what: 'Recovery empties the log once the files hold every committed change.',
          why: '`redo` synced every file it wrote, so the log is no longer needed. Without the reset, the uncommitted images at the end would stay. The next commit would follow them, and the next recovery would treat them as part of that commit.' },
        { name: 'A real process that gets killed',
          what: 'The crash tests run the minipg binary and kill it.',
          why: 'A crash means the program stops between two instructions and runs nothing after. Inside one test process, minipg would still run its `Drop` code. A killed process cannot.' },
        { name: 'A thread to read the output',
          what: "`kill_after` reads minipg's answers on a second thread and passes them back through a channel.",
          why: 'Reading a pipe waits until bytes arrive. If minipg hung, a plain read would hang the test forever. With `recv_timeout`, the test gives up after 3 seconds.' },
        { name: 'A power cut made by hand',
          what: '`power_cut` puts the data files back to bytes saved earlier.',
          why: 'Killing a process loses nothing in the OS page cache, so a test could pass without recovery. Restoring old bytes copies what a real power cut can do to writes that were never synced.' },
      ],
      hints: [
        "Move `Wal::open` to the top of `open`, before `Table::open` reads the catalog.",
        "Resetting is safe because `redo` synced every file it wrote.",
        { code: rs`
let (mut wal, records) = Wal::open(&format!("{dir}/wal"))?;
wal::redo(dir, &records)?;
wal.reset()?;` },
        "If the reset were missing, uncommitted images at the end of the log would stay there. The next commit would append after them, and the next recovery would treat them as part of that commit.",
      ],
      after: [
        "Every statement now commits on its own, and a crash at any moment keeps every answered INSERT. Next, several statements commit together.",
      ],
    },
    {
      type: 'read', id: 'transactions', title: 'Transactions: all or nothing',
      blocks: [
        "Moving money is two changes. Both must happen, or neither:",
        { terminal: "minipg=> BEGIN;\nBEGIN\nminipg=> INSERT INTO moves VALUES (1, 'alice', -50);\nINSERT 0 1\nminipg=> INSERT INTO moves VALUES (2, 'bob', 50);\nINSERT 0 1\nminipg=> COMMIT;\nCOMMIT" },
        "`BEGIN` opens a **transaction block**. Inside it, statements do not commit on their own. `COMMIT` logs all their pages with one commit record, so recovery replays all of them or none. `ROLLBACK` forgets them.",
        "minipg's rule makes ROLLBACK cheap. After every commit, no page is dirty. So the dirty pages in the pools are exactly the changes of the open block, and rolling back means dropping them. The next fetch reads the committed page again from the file.",
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Four frames of a buffer pool. After a commit all are clean. Inside a block, two become dirty. COMMIT logs them and writes them, so they become clean. ROLLBACK drops them instead, and the next fetch reads the committed version from the file. No-steal: a dirty frame is never chosen for eviction, so its change cannot reach the file before COMMIT">
  <text x="10" y="20" class="lbl">inside a block</text>
  <rect x="10" y="30" width="80" height="40" class="box"/><text x="22" y="55" class="mono">p0</text>
  <rect x="100" y="30" width="80" height="40" class="hot"/><text x="112" y="55" class="mono">p1 dirty</text>
  <rect x="190" y="30" width="80" height="40" class="box"/><text x="202" y="55" class="mono">p2</text>
  <rect x="280" y="30" width="80" height="40" class="hot"/><text x="292" y="55" class="mono">p3 dirty</text>
  <path class="arrow" d="M380 40 L440 30"/><text x="450" y="26" class="t">COMMIT</text><text x="450" y="44" class="lbl">log p1, p3; fsync; write them</text>
  <path class="arrow" d="M380 60 L440 80"/><text x="450" y="86" class="t">ROLLBACK</text><text x="450" y="104" class="lbl">drop p1, p3 from the pool;</text><text x="450" y="120" class="lbl">the files still hold the committed pages</text>
  <text x="10" y="150" class="t">no-steal</text>
  <text x="10" y="172" class="lbl">eviction may only take a clean frame. If p1 were evicted, its uncommitted change would be written</text>
  <text x="10" y="190" class="lbl">to the file, and ROLLBACK could not take it back. With every frame dirty, the statement fails with</text>
  <text x="10" y="208" class="lbl">no unpinned buffers available: a block can change at most 64 pages of each table.</text>
</svg>`, caption: 'Write the pages at commit, never before: then ROLLBACK only has to forget.' },
        "One leftover needs care. A new page reaches its file as zeros the moment `new_page` makes it, before anything commits. So a rollback, or a crash in a block, can leave pages of zeros at the end of a file. minipg never fills a page with zeros, so such a page holds nothing and can be cut off.",
        "An error inside a block **fails** the block, as in Postgres. Every later statement gets `current transaction is aborted, commands ignored until end of transaction block`, and COMMIT answers ROLLBACK. Outside a block, a failing statement rolls back only itself.",
        { code: rs`
use std::collections::HashMap;

fn main() {
    let mut file = HashMap::from([(0, "alice")]); // committed pages
    let mut dirty: HashMap<i32, &str> = HashMap::new(); // changed in memory

    dirty.insert(0, "alice, bob"); // BEGIN; INSERT bob
    dirty.clear(); // ROLLBACK: forget the dirty pages
    println!("after rollback: {:?}", file.get(&0).unwrap());

    dirty.insert(0, "alice, carol"); // BEGIN; INSERT carol
    for (page, data) in dirty.drain() {
        file.insert(page, data); // COMMIT: write the dirty pages
    }
    println!("after commit: {:?}", file.get(&0).unwrap());
}`, run: true },
        "`HashMap::from([(0, \"alice\")])` builds a map from an array of pairs. `clear()` empties a map. `drain()` also empties it, and hands out each pair on the way. `file.get(&0)` looks up key 0 and returns an `Option`, which `unwrap` opens.",
        { note: "minipg has one session. Transactions here give atomicity and durability: all or nothing, and it survives a crash. Isolation between users needs several sessions at once. Part 14 adds those, and keeps them apart the simplest way: one transaction at a time.", title: 'Honest about what this is' },
        { pg: "Postgres never undoes a page. Each row version records the transaction that made it (`xmin`) and the one that deleted it (`xmax`). A rollback only marks its transaction as aborted in `pg_xact` (the commit log), and every reader then skips that transaction's rows. This is **MVCC**, multi-version concurrency control. Readers never wait for writers, and dirty pages may reach the disk at any time (Postgres steals). The cost is dead row versions, which `VACUUM` later removes." },
        { terms: [
          ['transaction block', 'The statements between BEGIN and COMMIT or ROLLBACK. They commit together.'],
          ['atomicity', 'All of a transaction\'s changes happen, or none do.'],
          ['no-steal', 'A buffer pool rule: a page with uncommitted changes is never written to its file to make room.'],
          ['failed block', 'A block in which a statement failed. Only COMMIT or ROLLBACK may follow, and both roll back.'],
        ] },
      ],
    },
    {
      type: 'task', id: 't-parse-tx', kind: 'build', title: 'Parse BEGIN, COMMIT and ROLLBACK',
      focus: 'src/sql/parser.rs',
      blocks: [
        "Add `Statement::Begin`, `Statement::Commit` and `Statement::Rollback`. The grammar gains a rule, and each word may be followed by `TRANSACTION` or `WORK`, as in Postgres:",
        { code: rs`
transaction = ( BEGIN | COMMIT | ROLLBACK ) [ TRANSACTION | WORK ]`, file: 'src/sql/parser.rs' },
        "These words stay out of `RESERVED`: Postgres lets you name a table `work`. For now, `execute` answers all three with `FeatureNotSupported`. Read `tests/sql_transaction.rs`.",
      ],
      newHere: [
        { name: '`Begin`, `Commit` and `Rollback` in `Statement`',
          what: 'These three new variants carry no data. Each names a statement.' },
        { name: '`fn transaction(&mut self) -> Option<Statement>`',
          what: '`transaction` returns `Some(statement)` when it finds one of the three words, and `None` otherwise.' },
        { name: '`let statement = if ... { } else if ... { } else { return None; };`',
          what: 'An `if` chain gives a value, like a `match`. The last branch leaves the function instead, so it needs no value of its own.' },
        { name: '`a || b`',
          what: '`a || b` is logical or. Rust evaluates `b` only when `a` is false. So `eat_word("transaction") || eat_word("work")` eats at most one of the two words.' },
        { name: '`let _ = ...;`',
          what: '`let _ = ...;` runs the expression and throws the result away. It tells the compiler you meant to ignore it.' },
      ],
      tests: PARSE_TESTS,
      solution: PARSE,
      why: [
        { name: '`transaction` returns an `Option`',
          what: '`transaction` either sees its word or reads nothing.',
          why: 'It has no error of its own. When it returns `None`, `statement` goes on to the other rules, which give the syntax errors.' },
        { name: 'Checked first in `statement`',
          what: '`statement` tries `transaction` before EXPLAIN, CREATE, INSERT and SELECT.',
          why: 'No other statement starts with these words, so any place in the list would work. First keeps the check short to read.' },
        { name: 'Kept out of `RESERVED`',
          what: '`begin`, `commit`, `rollback`, `transaction` and `work` are not reserved words.',
          why: 'Postgres lets you name a table `work` or a column `begin`. The test `they_are_not_reserved_words` checks that minipg does too.' },
        { name: '`let _ =` on the `||`',
          what: 'The result of `||` is a `bool` that nobody needs.',
          why: 'Without it, Rust warns about an unused logical operation, because that usually means a mistake.' },
        { name: '`execute` answers `FeatureNotSupported` for now',
          what: 'A `match` on `Statement` must cover every variant, or the code does not compile.',
          why: 'The new variants need an arm today. The next task gives them a meaning. This keeps each step small.' },
      ],
      hints: [
        "Check for the three words at the top of `statement()`, before `explain`.",
        { code: rs`
fn transaction(&mut self) -> Option<Statement> {
    let statement = if self.eat_word("begin") {
        Statement::Begin
    } else if self.eat_word("commit") {
        Statement::Commit
    } // ... rollback, or else return None
    let _ = self.eat_word("transaction") || self.eat_word("work");
    Some(statement)
}` },
        "`||` stops at the first true, so at most one noise word is eaten. `let _ =` says the result is not needed.",
      ],
    },
    {
      type: 'task', id: 't-block', kind: 'build', title: 'A transaction block',
      focus: 'src/exec/mod.rs',
      tryInput: "BEGIN;\nINSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nSELECT * FROM users;\nCOMMIT;\n\\q\n",
      blocks: [
        { code: rs`
pub enum TxState { Idle, InBlock }

pub fn state(&self) -> TxState
pub fn begin(&mut self)`, file: 'src/database.rs' },
        { list: [
          '`Database` keeps a `state`. `begin` sets `InBlock`, and `commit` sets `Idle` again.',
          'The body of `execute` moves into a private `run`. The new `execute` calls `run`, then commits if the state is `Idle`. CREATE TABLE and INSERT no longer commit by themselves.',
          'BEGIN returns `QueryResult::Begin` and COMMIT returns `QueryResult::Commit`, printed as `BEGIN` and `COMMIT`.',
          'Quitting inside a block abandons it, as psql does: the REPL checkpoints only when the state is `Idle`.',
        ] },
        "Read `tests/tx_block.rs`.",
      ],
      newHere: [
        { name: '`#[derive(Debug, Clone, Copy, PartialEq)] pub enum TxState`',
          what: '`Copy` lets a value be copied by plain assignment, like an integer. `PartialEq` allows `==`. Lesson 1.6 explains `Copy`.' },
        { name: '`pub fn state(&self) -> TxState`',
          what: '`state` returns a copy of the state. Because `TxState` is `Copy`, the copy does not borrow the database.' },
        { name: 'A private `fn run` next to `pub fn execute`',
          what: '`run` has no `pub`, so only `exec/mod.rs` can call it. Other modules call `execute`.' },
        { name: '`QueryResult::Begin` and `QueryResult::Commit`',
          what: 'These two new results carry no data. `format.rs` prints them as `BEGIN` and `COMMIT`.' },
        { name: '`**record == Record::Commit` in the tests',
          what: '`iter()` hands out `&Record`, and `filter` passes a reference to that, a `&&Record`. Two `*` reach the `Record` itself.' },
        { name: '`format!("{BLOCK}COMMIT;\\n")`',
          what: 'A name inside `{}` in a format string puts that variable or constant there.' },
      ],
      tests: BLOCK_TESTS,
      solution: BLOCK,
      why: [
        { name: '`TxState` is an enum',
          what: '`TxState` has two values now: `Idle` and `InBlock`.',
          why: 'A `bool` would cover two states, but a later step adds `Failed`. An enum names each state, and `match` checks that every state is handled.' },
        { name: '`Copy` on `TxState`',
          what: 'The enum is one byte.',
          why: 'Copying it costs nothing. Without `Copy`, `state()` would have to return a reference, and that would keep the database borrowed.' },
        { name: '`execute` runs, then commits when idle',
          what: 'The statement arms no longer commit. `execute` commits after `run` when no block is open.',
          why: 'The commit logic lives in one place, so a new statement cannot forget it. Outside a block each statement is its own transaction, called **autocommit**. psql works this way by default.' },
        { name: 'A second commit after COMMIT',
          what: 'COMMIT makes the state `Idle`, so `execute` calls `commit` again.',
          why: 'The first commit left no dirty page, so the second returns at once. A special case to skip it would add code for nothing.' },
        { name: 'BEGIN inside a block changes nothing',
          what: '`begin` sets `InBlock`, whatever the state was.',
          why: 'Postgres answers with a warning, `there is already a transaction in progress`. minipg stays silent. This is a simplification.' },
        { name: 'No checkpoint when quitting inside a block',
          what: 'The REPL calls `flush` only when the state is `Idle`.',
          why: "`flush` writes every dirty page and empties the log. Inside a block, that would make the block's changes permanent without a COMMIT. psql abandons an open block when you quit, and minipg does the same." },
      ],
      hints: [
        "After `BEGIN`, `run` leaves the state `InBlock`, so `execute` does not commit. After `COMMIT`, the state is `Idle` again, and the extra commit in `execute` finds no dirty page.",
        { code: rs`
pub fn execute(statement: Statement, db: &mut Database) -> Result<QueryResult, DbError> {
    let result = run(statement, db)?;
    if db.state() == TxState::Idle {
        db.commit()?;
    }
    Ok(result)
}` },
        "In `repl.rs`, replace the last line `db.flush()` with an `if` on `db.state()`, then `Ok(())`.",
        "A crash in a block loses the block: its pages were only in memory. The block's new pages did reach the files as zeros, which the next task cleans up.",
      ],
    },
    {
      type: 'task', id: 't-trim', kind: 'build', title: 'Cut off pages of zeros',
      focus: 'src/storage/pager.rs',
      blocks: [
        { code: rs`
// pager.rs
pub fn trim(&mut self) -> Result<(), DbError>
// database.rs
fn trim_files(dir: &str) -> Result<(), DbError>`, file: 'src/storage/pager.rs' },
        "`trim` drops pages of zeros from the end of the file, for both kinds of disk. Recovery calls `trim_files` after `redo`: it trims every file in the folder except `wal`.",
        "Read `tests/pager_trim.rs`. Its last test crashes inside a block that made page 0 of the index. After the restart, without trimming, the B-tree finds a page of zeros where its root should be.",
      ],
      newHere: [
        { name: '`match &mut self.disk { Disk::Memory(bytes) => ..., Disk::File(file) => ... }`',
          what: 'Matching on `&mut` of an enum gives a mutable reference to the data inside. `bytes` is a `&mut Vec<u8>` and `file` a `&mut File`.' },
        { name: '`page.iter().all(|&b| b == 0)`',
          what: '`all` is true when the closure is true for every byte. `|&b|` copies each byte out of its reference.' },
        { name: '`bytes.truncate(n)`',
          what: '`bytes.truncate(n)` shortens a `Vec` to `n` items. Items after `n` are dropped.' },
        { name: '`fs::read_dir(dir)?` and `entry?.file_name()`',
          what: '`read_dir` lists a folder. Each entry is itself a `Result`, because reading the folder can fail halfway. `file_name` gives the name, which `to_string_lossy().into_owned()` turns into a `String`, as in part 11.' },
        { name: '`Pager::open(..)?.trim()?`',
          what: 'This opens a pager, trims it, and drops it at the end of the line. Each `?` passes an error up.' },
      ],
      tests: TRIM_TESTS,
      solution: TRIM,
      why: [
        { name: 'Only the end of the file is cut',
          what: '`trim` stops at the last page that holds data.',
          why: 'Pages are found by number. Cutting a page in the middle would move every later page to a new number.' },
        { name: 'A page of zeros means an empty page',
          what: 'minipg never fills a page with zeros, as the comment on `trim` says.',
          why: 'A page that is all zeros was added by `new_page` and never filled by a committed change. It can go.' },
        { name: 'Recovery trims after redo',
          what: '`trim_files` runs after `redo` and before `reset`.',
          why: '`redo` may itself add zero pages to fill gaps. A crash inside a block can also leave new pages of zeros. Both are cleaned before any table opens.' },
        { name: 'Every file except `wal`',
          what: '`trim_files` skips the log.',
          why: 'The log is a list of records. Its zeros would be part of a record.' },
        { name: 'Both kinds of disk',
          what: '`trim` works on a file and on memory.',
          why: "ROLLBACK, the next step, trims the pool's pager, and a database in memory uses the memory pager." },
        { name: '`trim_files` is a free function',
          what: 'It takes a folder and needs no `Database`.',
          why: 'It runs during `open`, before the database exists.' },
      ],
      hints: [
        "Look at the last page with `read_page`, and stop at the first one that has a byte other than 0: `page.iter().all(|&b| b == 0)`.",
        "Then make the disk as short as the new page count: `Vec::truncate` in memory, `File::set_len` for a file.",
        { code: rs`
while self.page_count > 0 && self.read_page(self.page_count - 1)?.iter().all(|&b| b == 0) {
    self.page_count -= 1;
}` },
        "`fs::read_dir(dir)?` lists the folder. Each entry is a `Result` too: `entry?.file_name()`.",
      ],
    },
    {
      type: 'task', id: 't-rollback', kind: 'build', title: 'ROLLBACK',
      focus: 'src/database.rs',
      tryInput: "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nBEGIN;\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\nSELECT id FROM users;\nROLLBACK;\nSELECT id FROM users;\n\\q\n",
      blocks: [
        { code: rs`
// buffer_pool.rs
pub fn discard_dirty(&mut self) -> Result<(), DbError>
// database.rs
pub fn rollback(&mut self) -> Result<(), DbError>`, file: 'src/database.rs' },
        { list: [
          '`discard_dirty` frees every dirty frame (removing it from the page table), then trims the pager.',
          '`rollback` sets the state to `Idle` and discards the dirty pages of every pool. Then pg_class has only its committed rows, so `tables` is cut to that many tables.',
          'ROLLBACK returns `QueryResult::Rollback`, printed as `ROLLBACK`.',
        ] },
        "Read `tests/tx_rollback.rs`.",
      ],
      newHere: [
        { name: '`self.page_table.remove(&page_no)`',
          what: '`remove` takes a key and its value out of a `HashMap`, as in part 9.' },
        { name: '`frame.page_no = None; frame.dirty = false;`',
          what: 'These two lines mark the frame as free, holding no page.' },
        { name: '`self.tables.truncate(committed)`',
          what: '`truncate(committed)` keeps the first `committed` tables and drops the rest.' },
        { name: '`concat!(...)` in the tests',
          what: '`concat!` joins string literals into one when the code compiles, as in part 5.' },
      ],
      tests: ROLLBACK_TESTS,
      solution: ROLLBACK,
      why: [
        { name: 'Rollback drops the dirty pages',
          what: '`discard_dirty` frees every dirty frame.',
          why: 'Every commit leaves no page dirty. So the dirty pages hold exactly the changes since the last commit, and dropping them undoes the block.' },
        { name: 'Rollback frees the frame',
          what: 'A freed frame holds nothing. The next `fetch_page` is a miss and reads the committed bytes from the pager.',
          why: 'Reading the pages back at once would do work that may not be needed. Pages that nobody reads again cost nothing.' },
        { name: 'Remove the entry from the page table',
          what: 'The page table maps page numbers to frames.',
          why: 'Without the removal, `fetch_page` would still find the old frame and its uncommitted bytes.' },
        { name: 'Trim after discarding',
          what: '`discard_dirty` ends with `self.pager.trim()`.',
          why: 'A page made in the block reached the pager as zeros. Cutting it makes `page_count` match the committed state again, so the next `new_page` reuses that number.' },
        { name: 'Cut `tables` to the committed rows of `pg_class`',
          what: 'After the discard, `pg_class` holds only committed rows.',
          why: 'Tables are only added at the end of `tables`. So the first `n` match the `n` committed rows, and the rest were made in the block. No second list of new tables is needed.' },
        { name: 'No check for pinned frames',
          what: '`discard_dirty` frees dirty frames whatever their pin count.',
          why: 'Between statements no page is pinned, and ROLLBACK runs between statements. The code relies on that.' },
        { name: 'The state becomes `Idle` first',
          what: '`rollback` ends the block before it discards anything.',
          why: 'If a discard fails, the error goes up, and the session is still out of the block. Postgres also ends the block on ROLLBACK whatever happens.' },
      ],
      hints: [
        "A freed frame is one with `page_no = None` and `dirty = false`. The next `fetch_page` of that page is a miss and reads the committed bytes.",
        { code: rs`
for frame in &mut self.frames {
    if let (Some(page_no), true) = (frame.page_no, frame.dirty) {
        self.page_table.remove(&page_no);
        frame.page_no = None;
        frame.dirty = false;
    }
}
self.pager.trim()` },
        "Tables are only ever added at the end of `tables`, so the ones created in the block are the last ones: `self.tables.truncate(self.class.rows()?.len())`.",
        "A table created and rolled back leaves its empty files behind. The next CREATE TABLE gets the same oid and the same files, which trimming left empty.",
      ],
    },
    {
      type: 'task', id: 't-failed', kind: 'build', title: 'A failed block',
      focus: 'src/exec/mod.rs',
      blocks: [
        { list: [
          '`TxState::Failed`, `db.fail()`, and `DbError::InFailedTransaction` with Postgres\'s message.',
          'In `execute`: in a failed block, every statement but COMMIT and ROLLBACK is refused. When `run` fails outside a block, roll back. Inside a block, fail it.',
          'COMMIT in a failed block rolls back and returns `QueryResult::Rollback`.',
          '`exec::execute_sql(sql, db)` parses and executes. A statement that does not parse also fails a block. The REPL calls it.',
        ] },
        "Read `tests/tx_failed.rs`.",
      ],
      newHere: [
        { name: '`TxState::Failed` and `db.fail()`',
          what: '`TxState::Failed` is a third state: a statement inside the block failed. `fail` sets it.' },
        { name: '`DbError::InFailedTransaction`',
          what: '`InFailedTransaction` is a new error with no data. Its `Display` arm writes Postgres\'s message with `write!`, like the other arms.' },
        { name: '`matches!(statement, Statement::Commit | Statement::Rollback)`',
          what: '`matches!` is true when the value matches the pattern, as in part 4. `|` allows either variant.' },
        { name: '`match run(statement, db) { Ok(result) => ..., Err(err) => ... }`',
          what: 'This `match` handles both outcomes of `run` in one place, instead of passing the error up with `?`.' },
        { name: '`Statement::Commit if db.state() == TxState::Failed => ...`',
          what: 'A match arm with a **guard**: the arm runs only when the pattern matches and the condition is true. Arms are tried from top to bottom.' },
        { name: '`pub fn execute_sql(sql: &str, db: &mut Database)`',
          what: '`execute_sql` parses the text, then executes it. The REPL calls it now.' },
        { name: '`format!(concat!(...), aborted = ABORTED)` in the tests',
          what: '`aborted = ABORTED` is a named argument. `{aborted}` in the format string takes its value.' },
      ],
      tests: FAILED_TESTS,
      solution: FAILED,
      why: [
        { name: '`ends_block` is computed before `run`',
          what: '`run(statement, db)` takes the statement by value: it moves into `run`.',
          why: 'After the call, the statement is gone. Anything you want to know about it must be read first.' },
        { name: 'A failed block refuses statements before running them',
          what: 'In `Failed`, every statement but COMMIT and ROLLBACK returns `InFailedTransaction`.',
          why: "This is Postgres's rule. The client learns at once that the rest of its block will not happen." },
        { name: 'An error outside a block rolls back',
          what: 'When `run` fails while `Idle`, `execute` calls `rollback`.',
          why: 'A statement can change pages before it fails. A duplicate INSERT writes its heap row, then the index refuses the key, and before this step the next statement\'s commit logged that row. The rollback makes each statement all or nothing.' },
        { name: 'An error inside a block fails it',
          what: "The block's changes stay in memory, and the state becomes `Failed`.",
          why: "If minipg rolled back at once, the client's next statements would run in autocommit. The client meant them to be part of the block. Postgres keeps the block open until the client ends it." },
        { name: 'The guarded COMMIT arm comes first',
          what: '`Statement::Commit if ... Failed` sits above the plain `Statement::Commit` arm.',
          why: 'Arms are tried in order. Below the plain arm, the guarded arm would never run.' },
        { name: 'COMMIT of a failed block answers ROLLBACK',
          what: 'It rolls back and returns `QueryResult::Rollback`.',
          why: 'The block cannot commit part of its work. Postgres prints ROLLBACK here, so the client sees what happened to its block.' },
        { name: '`execute_sql` for parse errors',
          what: 'A statement that does not parse never reaches `execute`.',
          why: 'Postgres fails the block on a syntax error too. A function that parses and executes can see both kinds of error. The server in part 14 calls it as well.' },
      ],
      hints: [
        "`matches!(statement, Statement::Commit | Statement::Rollback)` must be computed before `run` takes the statement.",
        { code: rs`
match run(statement, db) {
    Ok(result) => { /* commit if Idle */ Ok(result) }
    Err(err) => {
        if db.state() == TxState::Idle {
            db.rollback()?; // undo whatever the statement changed before it failed
        } else {
            db.fail();
        }
        Err(err)
    }
}` },
        "A match arm can have a guard: `Statement::Commit if db.state() == TxState::Failed => { ... }` goes above the plain `Statement::Commit` arm.",
        "`run_statement` in the REPL becomes two lines: `exec::execute_sql(line, db)?`, then the write.",
      ],
    },
    {
      type: 'task', id: 't-no-steal', kind: 'build', title: 'Keep uncommitted pages in memory',
      focus: 'src/storage/buffer_pool.rs',
      blocks: [
        { code: rs`
// buffer_pool.rs
pub fn set_no_steal(&mut self, on: bool)`, file: 'src/storage/buffer_pool.rs' },
        "With no-steal on, eviction skips dirty frames. The database turns it on in every pool, at start and after each CREATE TABLE. A block that changes more pages than a pool has frames now fails with `no unpinned buffers available`, and ROLLBACK leaves nothing behind.",
        "Pools made outside a database keep evicting dirty pages, so the part 9 tests stay as they are. Read `tests/tx_no_steal.rs`.",
      ],
      newHere: [
        { name: '`no_steal: bool` and `set_no_steal(&mut self, on: bool)`',
          what: '`no_steal` is a new field in `BufferPool`, false in `new`. `set_no_steal` sets it.' },
        { name: '`.filter(|(_, f)| f.pin_count == 0 && !(self.no_steal && f.dirty))`',
          what: 'The victim search now keeps a frame only when it is unpinned **and** not both no-steal and dirty. `&&` is logical and. `!` flips a `bool`.' },
        { name: 'A private `fn no_steal(&mut self)` in `Database`',
          what: '`no_steal` loops over `self.pools()` and turns no-steal on in each.' },
        { name: '`for id in 1..=1000` in the tests',
          what: '`1..=1000` includes the end, so the loop runs for 1 up to and including 1000.' },
      ],
      tests: NOSTEAL_TESTS,
      solution: NOSTEAL,
      why: [
        { name: 'Why stealing breaks rollback',
          what: '**Steal** means eviction may write a dirty page to its file to make room. The page could hold a change that has not committed.',
          why: 'ROLLBACK only drops frames, so it cannot undo a change already in the file. Recovery only writes pages forward, so a crash would keep it too.' },
        { name: 'Off by default, turned on by the database',
          what: '`BufferPool::new` starts with no-steal off.',
          why: "Part 9's tests use pools outside a database, and they expect dirty pages to be evicted. The database turns no-steal on for every pool it owns." },
        { name: 'Turned on after CREATE TABLE too',
          what: '`create_table` calls `no_steal` at its end.',
          why: 'A new table brings two new pools, and they start with no-steal off.' },
        { name: "The cost: a block's size is limited",
          what: 'A block can change at most as many pages as a pool has frames, 64 per pool. One more gives `no unpinned buffers available`.',
          why: 'We accept that limit to keep ROLLBACK as "drop the dirty pages". Postgres steals: MVCC makes uncommitted rows on disk harmless, because readers skip them.' },
      ],
      hints: [
        "One field, `no_steal: bool`, false in `new`.",
        "The victim search already filters on `pin_count == 0`. Add the new condition to the same filter.",
        { code: rs`
.filter(|(_, f)| f.pin_count == 0 && !(self.no_steal && f.dirty))` },
        "In `Database`, a private `no_steal()` loops over `self.pools()`. Call it at the end of `start`, after every table is open, and at the end of `create_table`.",
      ],
      after: [
        "minipg now has a write-ahead log, crash recovery, and transactions for one session. Part 14 puts it on the network, so the real psql can connect, and several clients at once.",
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-rule', q: 'State the write-ahead rule, and say what minipg does at a commit, in order.', a: 'A change must be in the log on disk before any data file holds it. Commit: append a page image for every dirty page, append a commit record, fsync the log, then write the pages to their files without a sync.' },
        { id: 'r-record', q: 'Draw a page image record of page 3 of file 16384.', draw: true, a: 'Length 4115 (u32 LE), CRC-32 of the body (u32 LE), kind 1, page number 3 (u32 LE), name length 5, the bytes 16384, then the 4096 bytes of the page.' },
        { id: 'r-recover', q: 'What does recovery do with the log `page A, commit, page B, commit, page C`?', a: 'It writes A, then B, into their files, because a commit follows each. C has no commit, so it is skipped. Then it trims pages of zeros, syncs, and empties the log.' },
        { id: 'r-torn', q: 'How does minipg notice a torn record, and what does it do with it?', a: 'The record\'s length runs past the end of the file, or its CRC does not match its body. Reading stops there, and opening the log cuts the file at the end of the last good record.' },
        { id: 'r-rollback', q: 'Why is ROLLBACK only "drop the dirty pages" in minipg, and what makes that safe?', a: 'Commits write every dirty page, so after a commit no page is dirty, and the dirty pages are exactly the open block\'s changes. No-steal keeps those pages out of the files until COMMIT. Postgres instead keeps row versions and marks aborted transactions in pg_xact (MVCC).' },
      ],
    },
  ],
};
