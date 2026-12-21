const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// 17-listen
const LISTEN = {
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
pub mod server;
pub mod sql;
pub mod storage;
pub mod table;
pub mod wal;
`,
  'src/main.rs': rs`
use std::env;
use std::io;
use std::process;

use minipg::database::Database;
use minipg::error::DbError;
use minipg::{repl, server};

fn main() {
    if let Err(err) = start() {
        eprintln!("minipg: {err}");
        process::exit(1);
    }
}

/// minipg [dir] runs the REPL. minipg --listen <port> [dir] runs a server instead.
/// Without a dir, the database lives in memory.
fn start() -> Result<(), DbError> {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--listen") {
        let port = args.get(1).map_or("", String::as_str);
        let port = port.parse().map_err(|_| DbError::InvalidInteger(port.to_string()))?;
        return server::listen(port, open(args.get(2))?);
    }
    let stdin = io::stdin();
    repl::run_with(open(args.first())?, stdin.lock(), io::stdout())
}

/// The database in the folder dir, or a new one in memory.
fn open(dir: Option<&String>) -> Result<Database, DbError> {
    match dir {
        Some(dir) => Database::open(dir),
        None => Database::memory(),
    }
}
`,
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

use std::net::TcpListener;

use crate::database::Database;
use crate::error::DbError;

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
pub fn listen(port: u16, db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    for stream in listener.incoming() {
        let stream = stream?;
        drop(stream); // for now: hang up at once
    }
    drop(db);
    Ok(())
}
`,
};
const LISTEN_TESTS = {
  'tests/server/mod.rs': rs`
// Helpers for the server tests of part 14: start minipg --listen 0, and a small Postgres
// client that speaks the wire protocol, written with the standard library only.
#![allow(dead_code)]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

/// A running minipg --listen 0. Dropping it kills the process.
pub struct Server {
    child: Child,
    pub port: u16,
}

impl Server {
    /// Starts a server on a database in memory.
    pub fn start() -> Server {
        Server::with_args(&["--listen", "0"])
    }

    /// Starts a server on the database folder dir.
    pub fn start_in(dir: &str) -> Server {
        Server::with_args(&["--listen", "0", dir])
    }

    /// Port 0 lets the OS pick a free port. minipg prints the one it got on its first line:
    /// LOG:  listening on IPv4 address "127.0.0.1", port 54321
    fn with_args(args: &[&str]) -> Server {
        let mut child = Command::new(env!("CARGO_BIN_EXE_minipg"))
            .args(args)
            .current_dir(std::env::temp_dir()) // so a minipg without --listen makes no stray folder here
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("could not start minipg");
        let stdout = child.stdout.take().expect("minipg's output");
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            let mut line = String::new();
            let _ = BufReader::new(stdout).read_line(&mut line);
            let _ = sender.send(line);
        });
        let line = receiver.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
        let port = line.trim().rsplit(' ').next().and_then(|word| word.parse().ok());
        match port {
            Some(port) => Server { child, port },
            None => {
                let _ = child.kill();
                panic!("minipg --listen 0 should print a line ending with its port, like\nLOG:  listening on IPv4 address \"127.0.0.1\", port 54321\nbut it printed {line:?}");
            }
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// One message from the server: its type byte and its body.
#[derive(Debug, Clone, PartialEq)]
pub struct Message {
    pub kind: char,
    pub body: Vec<u8>,
}

/// A client connection, like the one psql opens.
pub struct Client {
    pub stream: TcpStream,
}

impl Client {
    /// Connects to the server. Reads wait at most 3 seconds, so a silent server fails the test
    /// instead of hanging it.
    pub fn connect(port: u16) -> Client {
        let stream = TcpStream::connect(("127.0.0.1", port)).expect("could not connect to minipg");
        stream.set_read_timeout(Some(Duration::from_secs(3))).expect("could not set a timeout");
        Client { stream }
    }

    /// Connects and sends a StartupMessage for user minipg and database minipg.
    pub fn start(port: u16) -> Client {
        let mut client = Client::connect(port);
        client.send(&startup_message(&[("user", "minipg"), ("database", "minipg")]));
        client
    }

    /// Connects, starts up, and reads the server's answer up to its first ReadyForQuery.
    pub fn ready(port: u16) -> Client {
        let mut client = Client::start(port);
        client.until_ready();
        client
    }

    pub fn send(&mut self, bytes: &[u8]) {
        self.stream.write_all(bytes).expect("could not send to minipg");
    }

    /// Sends a simple Query and returns every message of the answer, ReadyForQuery included.
    pub fn query(&mut self, sql: &str) -> Vec<Message> {
        self.send(&query_message(sql));
        self.until_ready()
    }

    /// Reads one message: a type byte, a length (big-endian, counting itself), the body.
    pub fn read(&mut self) -> Message {
        let mut header = [0u8; 5];
        if let Err(err) = self.stream.read_exact(&mut header) {
            panic!("expected a message from minipg, but reading failed: {err}");
        }
        let len = i32::from_be_bytes([header[1], header[2], header[3], header[4]]) as usize;
        let mut body = vec![0u8; len.saturating_sub(4)];
        self.stream.read_exact(&mut body).expect("the body of the message should follow");
        Message { kind: header[0] as char, body }
    }

    /// Reads messages up to and including the next ReadyForQuery (Z).
    pub fn until_ready(&mut self) -> Vec<Message> {
        let mut messages = Vec::new();
        loop {
            let message = self.read();
            let done = message.kind == 'Z';
            messages.push(message);
            if done {
                return messages;
            }
        }
    }

    /// True if the server closed the connection: a read finds the end of the stream.
    pub fn closed(&mut self) -> bool {
        let mut byte = [0u8; 1];
        matches!(self.stream.read(&mut byte), Ok(0))
    }
}

/// A StartupMessage: length, protocol 3.0 (196608), then name and value strings, then a 0.
pub fn startup_message(params: &[(&str, &str)]) -> Vec<u8> {
    let mut body = 196608i32.to_be_bytes().to_vec();
    for (name, value) in params {
        body.extend_from_slice(name.as_bytes());
        body.push(0);
        body.extend_from_slice(value.as_bytes());
        body.push(0);
    }
    body.push(0);
    let mut bytes = ((body.len() + 4) as i32).to_be_bytes().to_vec();
    bytes.extend(body);
    bytes
}

/// An SSLRequest: length 8, then the code 80877103. psql sends it first.
pub fn ssl_request() -> Vec<u8> {
    let mut bytes = 8i32.to_be_bytes().to_vec();
    bytes.extend_from_slice(&80877103i32.to_be_bytes());
    bytes
}

/// A message with a type byte: the byte, the length (counting itself), the body.
pub fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// A simple Query: Q, then the SQL text and a zero byte.
pub fn query_message(sql: &str) -> Vec<u8> {
    let mut body = sql.as_bytes().to_vec();
    body.push(0);
    message(b'Q', &body)
}

/// Terminate: X, with an empty body. psql sends it at \q.
pub fn terminate() -> Vec<u8> {
    message(b'X', &[])
}

/// The type bytes of some messages, as a string: "TDDCZ".
pub fn kinds(messages: &[Message]) -> String {
    messages.iter().map(|message| message.kind).collect()
}

/// The zero-terminated strings at the start of a body.
pub fn strings(body: &[u8]) -> Vec<String> {
    let mut parts: Vec<String> = body.split(|&b| b == 0).map(|part| String::from_utf8_lossy(part).into_owned()).collect();
    parts.pop(); // after the last zero byte there is nothing
    parts
}

/// The columns of a RowDescription (T): each one's name and type oid.
pub fn columns(body: &[u8]) -> Vec<(String, i32)> {
    let count = i16::from_be_bytes([body[0], body[1]]) as usize;
    let mut at = 2;
    let mut columns = Vec::new();
    for _ in 0..count {
        let end = at + body[at..].iter().position(|&b| b == 0).expect("a column name ends with 0");
        let name = String::from_utf8_lossy(&body[at..end]).into_owned();
        at = end + 1;
        let type_oid = i32::from_be_bytes([body[at + 6], body[at + 7], body[at + 8], body[at + 9]]);
        at += 18; // table oid 4, column number 2, type oid 4, type size 2, type modifier 4, format 2
        columns.push((name, type_oid));
    }
    columns
}

/// The values of a DataRow (D), as text. None is SQL NULL (length -1).
pub fn values(body: &[u8]) -> Vec<Option<String>> {
    let count = i16::from_be_bytes([body[0], body[1]]) as usize;
    let mut at = 2;
    let mut values = Vec::new();
    for _ in 0..count {
        let len = i32::from_be_bytes([body[at], body[at + 1], body[at + 2], body[at + 3]]);
        at += 4;
        if len < 0 {
            values.push(None);
        } else {
            values.push(Some(String::from_utf8_lossy(&body[at..at + len as usize]).into_owned()));
            at += len as usize;
        }
    }
    values
}

/// The fields of an ErrorResponse (E): each one's code byte and its text.
pub fn fields(body: &[u8]) -> Vec<(char, String)> {
    let mut fields = Vec::new();
    let mut at = 0;
    while at < body.len() && body[at] != 0 {
        let end = at + 1 + body[at + 1..].iter().position(|&b| b == 0).expect("a field ends with 0");
        fields.push((body[at] as char, String::from_utf8_lossy(&body[at + 1..end]).into_owned()));
        at = end + 1;
    }
    fields
}
`,
  'tests/server_listen.rs': rs`
// p14-01 step 1: minipg --listen <port> waits for TCP connections instead of reading stdin.
// Port 0 lets the OS choose a free port; minipg prints the port it got.
mod common;
mod server;

use server::Server;
use std::net::TcpStream;

#[test]
fn the_server_prints_its_port_and_accepts_a_connection() {
    let server = Server::start();
    assert!(server.port > 0, "the OS gave minipg a real port");
    TcpStream::connect(("127.0.0.1", server.port)).expect("a client can connect to that port");
}

#[test]
fn the_server_keeps_accepting_connections() {
    let server = Server::start();
    for _ in 0..3 {
        TcpStream::connect(("127.0.0.1", server.port)).expect("each new client can connect");
    }
}

#[test]
fn the_server_can_use_a_database_folder() {
    let dir = common::temp_db("listen-dir");
    let _server = Server::start_in(&dir);
    assert!(std::path::Path::new(&format!("{dir}/1259")).exists(), "the database was opened (and made) before listening");
}

#[test]
fn a_bad_port_is_an_error() {
    let out = common::run_with_args(&["--listen", "lots"], "");
    assert_eq!(out.stderr, "minipg: invalid input syntax for type integer: \"lots\"\n", "the port must be a number");
}

#[test]
fn without_listen_minipg_is_still_the_repl() {
    let out = common::run("SELECT * FROM users;\n");
    assert!(out.stdout.ends_with("(0 rows)\n\nminipg=> "), "Got {:?}", out.stdout);
}
`,
};

// 18-messages
const MESSAGES = {
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

pub mod protocol;

use std::net::TcpListener;

use crate::database::Database;
use crate::error::DbError;

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
pub fn listen(port: u16, db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    for stream in listener.incoming() {
        let stream = stream?;
        drop(stream); // for now: hang up at once
    }
    drop(db);
    Ok(())
}
`,
  'src/server/protocol.rs': rs`
//! The Postgres wire protocol, version 3: what the messages look like as bytes.
//! After the startup, every message is a type byte, a length, and a body:
//!
//!   byte  0       type, a letter: R, S, K, Z, T, D, C, E ...
//!   bytes 1..5    length of the message without its type byte (i32 big-endian, counts itself)
//!   then          the body; a string in a body ends with a zero byte
//!
//! Numbers on the wire are big-endian ("network byte order"), unlike minipg's files.

use crate::database::TxState;

/// A message: its type byte, its length, its body.
pub fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// Adds a string and its zero byte to a body.
pub fn put_str(body: &mut Vec<u8>, text: &str) {
    body.extend_from_slice(text.as_bytes());
    body.push(0);
}

/// AuthenticationOk (R): 0 means the client is in, with no password asked.
pub fn authentication_ok() -> Vec<u8> {
    message(b'R', &0i32.to_be_bytes())
}

/// ParameterStatus (S): the name and value of a setting the client wants to know.
pub fn parameter_status(name: &str, value: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, name);
    put_str(&mut body, value);
    message(b'S', &body)
}

/// BackendKeyData (K): the process id and secret key a client sends to cancel a query.
pub fn backend_key_data(process_id: i32, secret_key: i32) -> Vec<u8> {
    let mut body = process_id.to_be_bytes().to_vec();
    body.extend_from_slice(&secret_key.to_be_bytes());
    message(b'K', &body)
}

/// ReadyForQuery (Z): the server waits for a query. One byte says where the session is:
/// I (idle), T (in a transaction block), E (in a failed block).
pub fn ready_for_query(state: TxState) -> Vec<u8> {
    let status = match state {
        TxState::Idle => b'I',
        TxState::InBlock => b'T',
        TxState::Failed => b'E',
    };
    message(b'Z', &[status])
}
`,
};
const MESSAGES_TESTS = {
  'tests/protocol_messages.rs': rs`
// p14-01 step 2: the messages of the startup, as bytes. Each is a type byte, a big-endian
// length that counts itself, and a body.
use minipg::database::TxState;
use minipg::server::protocol;

#[test]
fn a_message_is_a_type_a_length_and_a_body() {
    assert_eq!(protocol::message(b'Z', b"I"), [b'Z', 0, 0, 0, 5, b'I'], "length 5: 4 for itself, 1 for the body");
    assert_eq!(protocol::message(b'X', b""), [b'X', 0, 0, 0, 4], "an empty body still has a length: 4");
}

#[test]
fn put_str_adds_a_zero_byte() {
    let mut body = Vec::new();
    protocol::put_str(&mut body, "user");
    protocol::put_str(&mut body, "");
    assert_eq!(body, b"user\0\0", "each string ends with a zero byte, even an empty one");
}

#[test]
fn authentication_ok_is_r_and_zero() {
    assert_eq!(protocol::authentication_ok(), [b'R', 0, 0, 0, 8, 0, 0, 0, 0], "R, length 8, then the int32 0: no password needed");
}

#[test]
fn parameter_status_holds_a_name_and_a_value() {
    let bytes = protocol::parameter_status("server_version", "17.0");
    assert_eq!(bytes[0], b'S', "type S");
    assert_eq!(bytes[1..5], 24i32.to_be_bytes(), "length: 4 + 15 (server_version and its 0) + 5 (17.0 and its 0)");
    assert_eq!(&bytes[5..], b"server_version\x0017.0\x00", "two zero-terminated strings");
}

#[test]
fn backend_key_data_holds_two_big_endian_numbers() {
    assert_eq!(
        protocol::backend_key_data(258, 7),
        [b'K', 0, 0, 0, 12, 0, 0, 1, 2, 0, 0, 0, 7],
        "K, length 12, process id 258 (0x00000102), then the key 7"
    );
}

#[test]
fn ready_for_query_says_where_the_session_is() {
    assert_eq!(protocol::ready_for_query(TxState::Idle), [b'Z', 0, 0, 0, 5, b'I'], "I: idle");
    assert_eq!(protocol::ready_for_query(TxState::InBlock), [b'Z', 0, 0, 0, 5, b'T'], "T: in a transaction block");
    assert_eq!(protocol::ready_for_query(TxState::Failed), [b'Z', 0, 0, 0, 5, b'E'], "E: in a failed block");
}
`,
};

// 19-startup
const STARTUP = {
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
    /// A client sent bytes that do not follow the wire protocol. Holds the whole message.
    ProtocolViolation(String),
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
            DbError::ProtocolViolation(message) => write!(f, "{message}"),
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
  'src/server/protocol.rs': rs`
//! The Postgres wire protocol, version 3: what the messages look like as bytes.
//! After the startup, every message is a type byte, a length, and a body:
//!
//!   byte  0       type, a letter: R, S, K, Z, T, D, C, E ...
//!   bytes 1..5    length of the message without its type byte (i32 big-endian, counts itself)
//!   then          the body; a string in a body ends with a zero byte
//!
//! Numbers on the wire are big-endian ("network byte order"), unlike minipg's files.

use std::io::Read;

use crate::database::TxState;
use crate::error::DbError;

/// The protocol version a client asks for in its StartupMessage: 3.0, as major << 16 | minor.
pub const PROTOCOL_3_0: i32 = 3 << 16;
/// The code of an SSLRequest, in place of a protocol version.
pub const SSL_REQUEST: i32 = 80877103;
/// The code of a GSSENCRequest: encryption with Kerberos.
pub const GSSENC_REQUEST: i32 = 80877104;
/// The code of a CancelRequest.
pub const CANCEL_REQUEST: i32 = 80877102;

/// What a client sends first. These packets have a length but no type byte.
#[derive(Debug, PartialEq)]
pub enum Startup {
    /// SSLRequest or GSSENCRequest: the client asks for encryption. minipg answers N, for no,
    /// and the client goes on in plain text with its StartupMessage.
    Encryption,
    /// CancelRequest: stop a query running on another connection. minipg does not do that.
    Cancel,
    /// StartupMessage: protocol 3, then the client's settings, like user and database.
    Params(Vec<(String, String)>),
}

/// Reads a startup packet: a length (i32 big-endian, counting itself), then the rest.
/// Returns the bytes after the length.
pub fn read_startup(stream: &mut impl Read) -> Result<Vec<u8>, DbError> {
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if !(8..=10_000).contains(&len) {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(body)
}

/// What a startup packet asks for: its first 4 bytes are a protocol version or a request code.
/// A StartupMessage goes on with name and value strings, and an empty name ends the list.
pub fn parse_startup(body: &[u8]) -> Result<Startup, DbError> {
    let Some(code) = body.get(0..4) else {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    };
    let code = i32::from_be_bytes([code[0], code[1], code[2], code[3]]);
    match code {
        SSL_REQUEST | GSSENC_REQUEST => Ok(Startup::Encryption),
        CANCEL_REQUEST => Ok(Startup::Cancel),
        _ if code >> 16 == 3 => {
            let mut strings = body[4..].split(|&b| b == 0).map(|s| String::from_utf8_lossy(s).into_owned());
            let mut params = Vec::new();
            while let Some(name) = strings.next() {
                if name.is_empty() {
                    break;
                }
                params.push((name, strings.next().unwrap_or_default()));
            }
            Ok(Startup::Params(params))
        }
        _ => Err(DbError::ProtocolViolation(format!(
            "unsupported frontend protocol {}.{}: server supports 3.0",
            code >> 16,
            code & 0xFFFF
        ))),
    }
}

/// Reads one message after the startup: its type byte and its body.
/// None if the client hung up between messages.
pub fn read_message(stream: &mut impl Read) -> Result<Option<(u8, Vec<u8>)>, DbError> {
    let mut kind = [0u8; 1];
    if stream.read(&mut kind)? == 0 {
        return Ok(None);
    }
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if len < 4 {
        return Err(DbError::ProtocolViolation("invalid message length".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(Some((kind[0], body)))
}

/// A message: its type byte, its length, its body.
pub fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// Adds a string and its zero byte to a body.
pub fn put_str(body: &mut Vec<u8>, text: &str) {
    body.extend_from_slice(text.as_bytes());
    body.push(0);
}

/// AuthenticationOk (R): 0 means the client is in, with no password asked.
pub fn authentication_ok() -> Vec<u8> {
    message(b'R', &0i32.to_be_bytes())
}

/// ParameterStatus (S): the name and value of a setting the client wants to know.
pub fn parameter_status(name: &str, value: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, name);
    put_str(&mut body, value);
    message(b'S', &body)
}

/// BackendKeyData (K): the process id and secret key a client sends to cancel a query.
pub fn backend_key_data(process_id: i32, secret_key: i32) -> Vec<u8> {
    let mut body = process_id.to_be_bytes().to_vec();
    body.extend_from_slice(&secret_key.to_be_bytes());
    message(b'K', &body)
}

/// ReadyForQuery (Z): the server waits for a query. One byte says where the session is:
/// I (idle), T (in a transaction block), E (in a failed block).
pub fn ready_for_query(state: TxState) -> Vec<u8> {
    let status = match state {
        TxState::Idle => b'I',
        TxState::InBlock => b'T',
        TxState::Failed => b'E',
    };
    message(b'Z', &[status])
}
`,
};
const STARTUP_TESTS = {
  'tests/protocol_startup.rs': rs`
// p14-01 step 3: reading what a client sends. First a startup packet (a length, a code, maybe
// settings), then typed messages (a type byte, a length, a body).
use minipg::error::DbError;
use minipg::server::protocol::{self, Startup};

/// A StartupMessage as psql sends it: length, 196608 (protocol 3.0), name/value strings, 0.
fn startup_bytes() -> Vec<u8> {
    let mut body = 196608i32.to_be_bytes().to_vec();
    body.extend_from_slice(b"user\0ayoub\0database\0shop\0\0");
    let mut bytes = ((body.len() + 4) as i32).to_be_bytes().to_vec();
    bytes.extend(body);
    bytes
}

#[test]
fn read_startup_returns_the_bytes_after_the_length() {
    let bytes = startup_bytes();
    let body = protocol::read_startup(&mut &bytes[..]).expect("a whole packet");
    assert_eq!(body, bytes[4..], "the length (4 bytes) is read and dropped");
}

#[test]
fn a_startup_message_carries_the_settings() {
    let bytes = startup_bytes();
    let startup = protocol::parse_startup(&bytes[4..]).expect("protocol 3.0 is fine");
    let expected = vec![("user".to_string(), "ayoub".to_string()), ("database".to_string(), "shop".to_string())];
    assert_eq!(startup, Startup::Params(expected), "name and value pairs, until the empty name");
}

#[test]
fn ssl_and_gss_requests_ask_for_encryption() {
    assert_eq!(protocol::parse_startup(&80877103i32.to_be_bytes()).expect("known code"), Startup::Encryption, "SSLRequest");
    assert_eq!(protocol::parse_startup(&80877104i32.to_be_bytes()).expect("known code"), Startup::Encryption, "GSSENCRequest");
}

#[test]
fn a_cancel_request_is_recognised() {
    let mut body = 80877102i32.to_be_bytes().to_vec();
    body.extend_from_slice(&[0, 0, 1, 2, 0, 0, 0, 7]); // the process id and key from BackendKeyData
    assert_eq!(protocol::parse_startup(&body).expect("known code"), Startup::Cancel, "CancelRequest");
}

#[test]
fn an_old_protocol_is_refused() {
    let err = protocol::parse_startup(&(2i32 << 16).to_be_bytes()).expect_err("protocol 2.0 is too old");
    assert!(matches!(err, DbError::ProtocolViolation(_)), "expected a ProtocolViolation, got {err:?}");
    assert_eq!(err.to_string(), "unsupported frontend protocol 2.0: server supports 3.0", "Postgres's message");
}

#[test]
fn a_silly_startup_length_is_refused() {
    let err = protocol::read_startup(&mut &[0u8, 0, 0, 2][..]).expect_err("a length of 2 cannot even hold itself");
    assert_eq!(err.to_string(), "invalid length of startup packet", "Postgres's message");
}

#[test]
fn read_message_reads_a_type_and_a_body() {
    let bytes = [b'Q', 0, 0, 0, 7, b'h', b'i', 0, b'X', 0, 0, 0, 4];
    let mut stream = &bytes[..];
    assert_eq!(protocol::read_message(&mut stream).expect("works"), Some((b'Q', b"hi\0".to_vec())), "Q with the body hi and its zero");
    assert_eq!(protocol::read_message(&mut stream).expect("works"), Some((b'X', vec![])), "then X with an empty body");
    assert_eq!(protocol::read_message(&mut stream).expect("works"), None, "then the client is gone");
}
`,
};

// 20-handshake
const HANDSHAKE = {
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

pub mod protocol;

use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::process;

use crate::database::Database;
use crate::error::DbError;
use protocol::Startup;

/// Settings every client hears about after its startup. psql reads server_version to know
/// what the server can do, and the encodings to know how text travels.
const PARAMETERS: [(&str, &str); 6] = [
    ("server_version", "17.0"),
    ("server_encoding", "UTF8"),
    ("client_encoding", "UTF8"),
    ("DateStyle", "ISO, MDY"),
    ("integer_datetimes", "on"),
    ("standard_conforming_strings", "on"),
];

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
pub fn listen(port: u16, mut db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    for stream in listener.incoming() {
        // A client that breaks the protocol ends its own connection, not the server.
        if let Err(err) = serve(stream?, &mut db) {
            eprintln!("LOG:  {err}");
        }
    }
    Ok(())
}

/// Serves one client, from its startup until it says goodbye (Terminate) or hangs up.
fn serve(mut stream: TcpStream, db: &mut Database) -> Result<(), DbError> {
    if !handshake(&mut stream, db)? {
        return Ok(());
    }
    while let Some((kind, _body)) = protocol::read_message(&mut stream)? {
        if kind == b'X' {
            break;
        }
    }
    Ok(())
}

/// The startup. Encryption requests get N (no) until the StartupMessage comes, then the client
/// is let in: no password, the settings, a key, and ReadyForQuery.
/// Returns false if the client only came to cancel a query.
fn handshake(stream: &mut TcpStream, db: &Database) -> Result<bool, DbError> {
    loop {
        match protocol::parse_startup(&protocol::read_startup(stream)?)? {
            Startup::Encryption => stream.write_all(b"N")?,
            Startup::Cancel => return Ok(false),
            Startup::Params(_) => break,
        }
    }
    let mut out = protocol::authentication_ok();
    for (name, value) in PARAMETERS {
        out.extend(protocol::parameter_status(name, value));
    }
    out.extend(protocol::backend_key_data(process::id() as i32, 0));
    out.extend(protocol::ready_for_query(db.state()));
    stream.write_all(&out)?;
    Ok(true)
}
`,
};
const HANDSHAKE_TESTS = {
  'tests/server_handshake.rs': rs`
// p14-01 step 4: the startup handshake. The client sends a StartupMessage; the server answers
// AuthenticationOk, a ParameterStatus per setting, BackendKeyData and ReadyForQuery.
mod common;
mod server;

use server::{Client, Server};
use std::io::Read;

#[test]
fn the_server_lets_the_client_in() {
    let server = Server::start();
    let mut client = Client::start(server.port);
    let messages = client.until_ready();
    assert_eq!(server::kinds(&messages), "RSSSSSSKZ", "R, six S, K, then Z");
    assert_eq!(messages[0].body, [0, 0, 0, 0], "AuthenticationOk: 0, no password needed");
    assert_eq!(messages.last().expect("Z").body, b"I", "ReadyForQuery says I: idle, no transaction block");
}

#[test]
fn the_parameters_include_the_version_and_the_encoding() {
    let server = Server::start();
    let messages = Client::start(server.port).until_ready();
    let mut settings = Vec::new();
    for message in messages.iter().filter(|message| message.kind == 'S') {
        settings.push(server::strings(&message.body));
    }
    assert!(settings.contains(&vec!["server_version".to_string(), "17.0".to_string()]), "psql wants server_version: {settings:?}");
    assert!(settings.contains(&vec!["client_encoding".to_string(), "UTF8".to_string()]), "and client_encoding: {settings:?}");
}

#[test]
fn an_ssl_request_gets_n_and_the_startup_goes_on() {
    let server = Server::start();
    let mut client = Client::connect(server.port);
    client.send(&server::ssl_request());
    let mut answer = [0u8; 1];
    client.stream.read_exact(&mut answer).expect("the server answers the SSLRequest with one byte");
    assert_eq!(answer[0], b'N', "N: no SSL, carry on in plain text");
    client.send(&server::startup_message(&[("user", "minipg")]));
    assert_eq!(server::kinds(&client.until_ready()), "RSSSSSSKZ", "then the normal startup");
}

#[test]
fn terminate_closes_the_connection() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    client.send(&server::terminate());
    assert!(client.closed(), "after X the server hangs up");
}

#[test]
fn the_server_serves_the_next_client_after_one_leaves() {
    let server = Server::start();
    let mut first = Client::ready(server.port);
    first.send(&server::terminate());
    assert!(first.closed(), "the first client is done");
    let mut second = Client::start(server.port);
    assert_eq!(server::kinds(&second.until_ready()), "RSSSSSSKZ", "the second one is let in too");
}
`,
};

// 21-rows
const ROWS = {
  'src/server/protocol.rs': rs`
//! The Postgres wire protocol, version 3: what the messages look like as bytes.
//! After the startup, every message is a type byte, a length, and a body:
//!
//!   byte  0       type, a letter: R, S, K, Z, T, D, C, E ...
//!   bytes 1..5    length of the message without its type byte (i32 big-endian, counts itself)
//!   then          the body; a string in a body ends with a zero byte
//!
//! Numbers on the wire are big-endian ("network byte order"), unlike minipg's files.

use std::io::Read;

use crate::catalog;
use crate::database::TxState;
use crate::error::DbError;
use crate::sql::ast::Value;
use crate::table::Row;

/// The protocol version a client asks for in its StartupMessage: 3.0, as major << 16 | minor.
pub const PROTOCOL_3_0: i32 = 3 << 16;
/// The code of an SSLRequest, in place of a protocol version.
pub const SSL_REQUEST: i32 = 80877103;
/// The code of a GSSENCRequest: encryption with Kerberos.
pub const GSSENC_REQUEST: i32 = 80877104;
/// The code of a CancelRequest.
pub const CANCEL_REQUEST: i32 = 80877102;

/// What a client sends first. These packets have a length but no type byte.
#[derive(Debug, PartialEq)]
pub enum Startup {
    /// SSLRequest or GSSENCRequest: the client asks for encryption. minipg answers N, for no,
    /// and the client goes on in plain text with its StartupMessage.
    Encryption,
    /// CancelRequest: stop a query running on another connection. minipg does not do that.
    Cancel,
    /// StartupMessage: protocol 3, then the client's settings, like user and database.
    Params(Vec<(String, String)>),
}

/// Reads a startup packet: a length (i32 big-endian, counting itself), then the rest.
/// Returns the bytes after the length.
pub fn read_startup(stream: &mut impl Read) -> Result<Vec<u8>, DbError> {
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if !(8..=10_000).contains(&len) {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(body)
}

/// What a startup packet asks for: its first 4 bytes are a protocol version or a request code.
/// A StartupMessage goes on with name and value strings, and an empty name ends the list.
pub fn parse_startup(body: &[u8]) -> Result<Startup, DbError> {
    let Some(code) = body.get(0..4) else {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    };
    let code = i32::from_be_bytes([code[0], code[1], code[2], code[3]]);
    match code {
        SSL_REQUEST | GSSENC_REQUEST => Ok(Startup::Encryption),
        CANCEL_REQUEST => Ok(Startup::Cancel),
        _ if code >> 16 == 3 => {
            let mut strings = body[4..].split(|&b| b == 0).map(|s| String::from_utf8_lossy(s).into_owned());
            let mut params = Vec::new();
            while let Some(name) = strings.next() {
                if name.is_empty() {
                    break;
                }
                params.push((name, strings.next().unwrap_or_default()));
            }
            Ok(Startup::Params(params))
        }
        _ => Err(DbError::ProtocolViolation(format!(
            "unsupported frontend protocol {}.{}: server supports 3.0",
            code >> 16,
            code & 0xFFFF
        ))),
    }
}

/// Reads one message after the startup: its type byte and its body.
/// None if the client hung up between messages.
pub fn read_message(stream: &mut impl Read) -> Result<Option<(u8, Vec<u8>)>, DbError> {
    let mut kind = [0u8; 1];
    if stream.read(&mut kind)? == 0 {
        return Ok(None);
    }
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if len < 4 {
        return Err(DbError::ProtocolViolation("invalid message length".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(Some((kind[0], body)))
}

/// A message: its type byte, its length, its body.
pub fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// Adds a string and its zero byte to a body.
pub fn put_str(body: &mut Vec<u8>, text: &str) {
    body.extend_from_slice(text.as_bytes());
    body.push(0);
}

/// AuthenticationOk (R): 0 means the client is in, with no password asked.
pub fn authentication_ok() -> Vec<u8> {
    message(b'R', &0i32.to_be_bytes())
}

/// ParameterStatus (S): the name and value of a setting the client wants to know.
pub fn parameter_status(name: &str, value: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, name);
    put_str(&mut body, value);
    message(b'S', &body)
}

/// BackendKeyData (K): the process id and secret key a client sends to cancel a query.
pub fn backend_key_data(process_id: i32, secret_key: i32) -> Vec<u8> {
    let mut body = process_id.to_be_bytes().to_vec();
    body.extend_from_slice(&secret_key.to_be_bytes());
    message(b'K', &body)
}

/// ReadyForQuery (Z): the server waits for a query. One byte says where the session is:
/// I (idle), T (in a transaction block), E (in a failed block).
pub fn ready_for_query(state: TxState) -> Vec<u8> {
    let status = match state {
        TxState::Idle => b'I',
        TxState::InBlock => b'T',
        TxState::Failed => b'E',
    };
    message(b'Z', &[status])
}

/// RowDescription (T): how many columns, then for each one its name and its type.
pub fn row_description(columns: &[String], rows: &[Row]) -> Vec<u8> {
    let mut body = (columns.len() as i16).to_be_bytes().to_vec();
    for (i, name) in columns.iter().enumerate() {
        let (type_oid, type_size) = column_type(rows, i);
        put_str(&mut body, name);
        body.extend_from_slice(&0i32.to_be_bytes()); // the table's oid: 0, minipg does not say
        body.extend_from_slice(&0i16.to_be_bytes()); // the column's number in that table
        body.extend_from_slice(&type_oid.to_be_bytes());
        body.extend_from_slice(&type_size.to_be_bytes());
        body.extend_from_slice(&(-1i32).to_be_bytes()); // type modifier: none
        body.extend_from_slice(&0i16.to_be_bytes()); // format: 0 is text
    }
    message(b'T', &body)
}

/// The type oid and size of column i, read off the first row: int4 (4 bytes) for an integer,
/// varchar (size -1: it varies) for text. With no rows to look at, every column is varchar.
fn column_type(rows: &[Row], i: usize) -> (i32, i16) {
    match rows.first().and_then(|row| row.get(i)) {
        Some(Value::Integer(_)) => (catalog::INT4_TYPE as i32, 4),
        _ => (catalog::VARCHAR_TYPE as i32, -1),
    }
}

/// DataRow (D): how many values, then each value as text, after its length in bytes.
pub fn data_row(row: &Row) -> Vec<u8> {
    let mut body = (row.len() as i16).to_be_bytes().to_vec();
    for value in row {
        let text = match value {
            Value::Integer(n) => n.to_string(),
            Value::Text(text) => text.clone(),
        };
        body.extend_from_slice(&(text.len() as i32).to_be_bytes());
        body.extend_from_slice(text.as_bytes());
    }
    message(b'D', &body)
}
`,
};
const ROWS_TESTS = {
  'tests/protocol_rows.rs': rs`
// p14-01 step 5: rows on the wire. RowDescription (T) names the columns and their types;
// each DataRow (D) carries one row's values as text.
use minipg::server::protocol;
use minipg::sql::ast::Value;

fn alice() -> Vec<Value> {
    vec![Value::Integer(1), Value::Text("alice".to_string())]
}

#[test]
fn a_data_row_holds_each_value_as_text_after_its_length() {
    let bytes = protocol::data_row(&alice());
    let mut expected = vec![b'D', 0, 0, 0, 20, 0, 2];
    expected.extend_from_slice(&[0, 0, 0, 1, b'1']);
    expected.extend_from_slice(&[0, 0, 0, 5, b'a', b'l', b'i', b'c', b'e']);
    assert_eq!(bytes, expected, "D, length 20, 2 values: \"1\" (1 byte) and \"alice\" (5 bytes)");
}

#[test]
fn a_value_length_counts_bytes() {
    let bytes = protocol::data_row(&vec![Value::Text("é".to_string())]);
    assert_eq!(bytes[7..11], [0, 0, 0, 2], "é is one character but two bytes in UTF-8");
}

#[test]
fn a_row_description_names_each_column_with_its_type() {
    let bytes = protocol::row_description(&["id".to_string(), "name".to_string()], &[alice()]);
    assert_eq!(bytes[0], b'T', "type T");
    assert_eq!(bytes[1..5], ((bytes.len() - 1) as i32).to_be_bytes(), "the length");
    assert_eq!(bytes[5..7], [0, 2], "2 columns");
    let mut id = b"id\0".to_vec();
    id.extend_from_slice(&[0, 0, 0, 0, 0, 0]); // table oid 0, column number 0
    id.extend_from_slice(&23i32.to_be_bytes()); // int4
    id.extend_from_slice(&4i16.to_be_bytes()); // 4 bytes
    id.extend_from_slice(&(-1i32).to_be_bytes()); // no type modifier
    id.extend_from_slice(&[0, 0]); // text format
    assert_eq!(bytes[7..7 + id.len()], id, "id: an int4 column");
    let name = &bytes[7 + id.len()..];
    assert_eq!(&name[..5], b"name\0", "then name");
    assert_eq!(name[11..17], [0, 0, 4, 19, 255, 255], "varchar is type 1043 (0x0413), size -1");
}

#[test]
fn with_no_rows_the_columns_are_varchar() {
    let bytes = protocol::row_description(&["id".to_string()], &[]);
    assert_eq!(bytes[16..20], 1043i32.to_be_bytes(), "no row to look at: varchar");
}
`,
};

// 22-complete
const COMPLETE = {
  'src/server/protocol.rs': rs`
//! The Postgres wire protocol, version 3: what the messages look like as bytes.
//! After the startup, every message is a type byte, a length, and a body:
//!
//!   byte  0       type, a letter: R, S, K, Z, T, D, C, E ...
//!   bytes 1..5    length of the message without its type byte (i32 big-endian, counts itself)
//!   then          the body; a string in a body ends with a zero byte
//!
//! Numbers on the wire are big-endian ("network byte order"), unlike minipg's files.

use std::io::Read;

use crate::catalog;
use crate::database::TxState;
use crate::error::DbError;
use crate::exec::QueryResult;
use crate::sql::ast::Value;
use crate::table::Row;

/// The protocol version a client asks for in its StartupMessage: 3.0, as major << 16 | minor.
pub const PROTOCOL_3_0: i32 = 3 << 16;
/// The code of an SSLRequest, in place of a protocol version.
pub const SSL_REQUEST: i32 = 80877103;
/// The code of a GSSENCRequest: encryption with Kerberos.
pub const GSSENC_REQUEST: i32 = 80877104;
/// The code of a CancelRequest.
pub const CANCEL_REQUEST: i32 = 80877102;

/// What a client sends first. These packets have a length but no type byte.
#[derive(Debug, PartialEq)]
pub enum Startup {
    /// SSLRequest or GSSENCRequest: the client asks for encryption. minipg answers N, for no,
    /// and the client goes on in plain text with its StartupMessage.
    Encryption,
    /// CancelRequest: stop a query running on another connection. minipg does not do that.
    Cancel,
    /// StartupMessage: protocol 3, then the client's settings, like user and database.
    Params(Vec<(String, String)>),
}

/// Reads a startup packet: a length (i32 big-endian, counting itself), then the rest.
/// Returns the bytes after the length.
pub fn read_startup(stream: &mut impl Read) -> Result<Vec<u8>, DbError> {
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if !(8..=10_000).contains(&len) {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(body)
}

/// What a startup packet asks for: its first 4 bytes are a protocol version or a request code.
/// A StartupMessage goes on with name and value strings, and an empty name ends the list.
pub fn parse_startup(body: &[u8]) -> Result<Startup, DbError> {
    let Some(code) = body.get(0..4) else {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    };
    let code = i32::from_be_bytes([code[0], code[1], code[2], code[3]]);
    match code {
        SSL_REQUEST | GSSENC_REQUEST => Ok(Startup::Encryption),
        CANCEL_REQUEST => Ok(Startup::Cancel),
        _ if code >> 16 == 3 => {
            let mut strings = body[4..].split(|&b| b == 0).map(|s| String::from_utf8_lossy(s).into_owned());
            let mut params = Vec::new();
            while let Some(name) = strings.next() {
                if name.is_empty() {
                    break;
                }
                params.push((name, strings.next().unwrap_or_default()));
            }
            Ok(Startup::Params(params))
        }
        _ => Err(DbError::ProtocolViolation(format!(
            "unsupported frontend protocol {}.{}: server supports 3.0",
            code >> 16,
            code & 0xFFFF
        ))),
    }
}

/// Reads one message after the startup: its type byte and its body.
/// None if the client hung up between messages.
pub fn read_message(stream: &mut impl Read) -> Result<Option<(u8, Vec<u8>)>, DbError> {
    let mut kind = [0u8; 1];
    if stream.read(&mut kind)? == 0 {
        return Ok(None);
    }
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if len < 4 {
        return Err(DbError::ProtocolViolation("invalid message length".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(Some((kind[0], body)))
}

/// A message: its type byte, its length, its body.
pub fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// Adds a string and its zero byte to a body.
pub fn put_str(body: &mut Vec<u8>, text: &str) {
    body.extend_from_slice(text.as_bytes());
    body.push(0);
}

/// AuthenticationOk (R): 0 means the client is in, with no password asked.
pub fn authentication_ok() -> Vec<u8> {
    message(b'R', &0i32.to_be_bytes())
}

/// ParameterStatus (S): the name and value of a setting the client wants to know.
pub fn parameter_status(name: &str, value: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, name);
    put_str(&mut body, value);
    message(b'S', &body)
}

/// BackendKeyData (K): the process id and secret key a client sends to cancel a query.
pub fn backend_key_data(process_id: i32, secret_key: i32) -> Vec<u8> {
    let mut body = process_id.to_be_bytes().to_vec();
    body.extend_from_slice(&secret_key.to_be_bytes());
    message(b'K', &body)
}

/// ReadyForQuery (Z): the server waits for a query. One byte says where the session is:
/// I (idle), T (in a transaction block), E (in a failed block).
pub fn ready_for_query(state: TxState) -> Vec<u8> {
    let status = match state {
        TxState::Idle => b'I',
        TxState::InBlock => b'T',
        TxState::Failed => b'E',
    };
    message(b'Z', &[status])
}

/// RowDescription (T): how many columns, then for each one its name and its type.
pub fn row_description(columns: &[String], rows: &[Row]) -> Vec<u8> {
    let mut body = (columns.len() as i16).to_be_bytes().to_vec();
    for (i, name) in columns.iter().enumerate() {
        let (type_oid, type_size) = column_type(rows, i);
        put_str(&mut body, name);
        body.extend_from_slice(&0i32.to_be_bytes()); // the table's oid: 0, minipg does not say
        body.extend_from_slice(&0i16.to_be_bytes()); // the column's number in that table
        body.extend_from_slice(&type_oid.to_be_bytes());
        body.extend_from_slice(&type_size.to_be_bytes());
        body.extend_from_slice(&(-1i32).to_be_bytes()); // type modifier: none
        body.extend_from_slice(&0i16.to_be_bytes()); // format: 0 is text
    }
    message(b'T', &body)
}

/// The type oid and size of column i, read off the first row: int4 (4 bytes) for an integer,
/// varchar (size -1: it varies) for text. With no rows to look at, every column is varchar.
fn column_type(rows: &[Row], i: usize) -> (i32, i16) {
    match rows.first().and_then(|row| row.get(i)) {
        Some(Value::Integer(_)) => (catalog::INT4_TYPE as i32, 4),
        _ => (catalog::VARCHAR_TYPE as i32, -1),
    }
}

/// DataRow (D): how many values, then each value as text, after its length in bytes.
pub fn data_row(row: &Row) -> Vec<u8> {
    let mut body = (row.len() as i16).to_be_bytes().to_vec();
    for value in row {
        let text = match value {
            Value::Integer(n) => n.to_string(),
            Value::Text(text) => text.clone(),
        };
        body.extend_from_slice(&(text.len() as i32).to_be_bytes());
        body.extend_from_slice(text.as_bytes());
    }
    message(b'D', &body)
}

/// CommandComplete (C): the command tag, which psql prints for statements without rows.
pub fn command_complete(tag: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, tag);
    message(b'C', &body)
}

/// EmptyQueryResponse (I): the query held no statement.
pub fn empty_query_response() -> Vec<u8> {
    message(b'I', &[])
}

/// The command tag of a result, as Postgres writes it.
pub fn command_tag(result: &QueryResult) -> String {
    match result {
        QueryResult::CreatedTable => "CREATE TABLE".to_string(),
        QueryResult::Inserted => "INSERT 0 1".to_string(), // 0 is an old oid field, 1 the row count
        QueryResult::Rows { rows, .. } => format!("SELECT {}", rows.len()),
        QueryResult::Begin => "BEGIN".to_string(),
        QueryResult::Commit => "COMMIT".to_string(),
        QueryResult::Rollback => "ROLLBACK".to_string(),
    }
}

/// Every message that answers one statement: rows get T, a D per row, then C; others get C.
pub fn result_messages(result: &QueryResult) -> Vec<u8> {
    let mut out = Vec::new();
    if let QueryResult::Rows { columns, rows } = result {
        out.extend(row_description(columns, rows));
        for row in rows {
            out.extend(data_row(row));
        }
    }
    out.extend(command_complete(&command_tag(result)));
    out
}
`,
};
const COMPLETE_TESTS = {
  'tests/protocol_complete.rs': rs`
// p14-01 step 6: CommandComplete (C) ends the answer to each statement, with the command tag.
use minipg::exec::QueryResult;
use minipg::server::protocol;
use minipg::sql::ast::Value;

#[test]
fn command_complete_holds_the_tag() {
    assert_eq!(protocol::command_complete("BEGIN"), [b'C', 0, 0, 0, 10, b'B', b'E', b'G', b'I', b'N', 0], "C, length 10, BEGIN and its zero");
}

#[test]
fn each_result_has_postgres_tag() {
    let rows = QueryResult::Rows { columns: vec!["id".to_string()], rows: vec![vec![Value::Integer(1)], vec![Value::Integer(2)]] };
    assert_eq!(protocol::command_tag(&rows), "SELECT 2", "a select says how many rows it sent");
    assert_eq!(protocol::command_tag(&QueryResult::Inserted), "INSERT 0 1", "the same tag the REPL prints");
    assert_eq!(protocol::command_tag(&QueryResult::CreatedTable), "CREATE TABLE", "CREATE TABLE");
    assert_eq!(protocol::command_tag(&QueryResult::Commit), "COMMIT", "COMMIT");
}

#[test]
fn rows_are_answered_with_t_then_d_then_c() {
    let result = QueryResult::Rows { columns: vec!["id".to_string()], rows: vec![vec![Value::Integer(7)]] };
    let mut expected = protocol::row_description(&["id".to_string()], &[vec![Value::Integer(7)]]);
    expected.extend(protocol::data_row(&vec![Value::Integer(7)]));
    expected.extend(protocol::command_complete("SELECT 1"));
    assert_eq!(protocol::result_messages(&result), expected, "T, one D, then C");
}

#[test]
fn other_results_are_answered_with_c_only() {
    assert_eq!(protocol::result_messages(&QueryResult::Inserted), protocol::command_complete("INSERT 0 1"), "just the tag");
}

#[test]
fn an_empty_query_has_its_own_message() {
    assert_eq!(protocol::empty_query_response(), [b'I', 0, 0, 0, 4], "I, with an empty body");
}
`,
};

// 23-sqlstate
const SQLSTATE = {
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
    /// A client sent bytes that do not follow the wire protocol. Holds the whole message.
    ProtocolViolation(String),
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
            DbError::ProtocolViolation(message) => write!(f, "{message}"),
        }
    }
}

impl DbError {
    /// The SQLSTATE code Postgres gives this error: five characters, and the first two name
    /// the class. 42 is a mistake in the statement, 23 a broken constraint, 22 bad data.
    pub fn sqlstate(&self) -> &'static str {
        match self {
            DbError::SyntaxError { .. } | DbError::UnexpectedEnd { .. } | DbError::UnterminatedString { .. } => "42601",
            DbError::TooManyValues => "42601", // syntax_error
            DbError::InvalidInteger(_) => "22P02", // invalid_text_representation
            DbError::Io(_) => "58030",             // io_error
            DbError::DuplicateKey(_) | DbError::UniqueViolation { .. } => "23505",
            DbError::NotNull { .. } => "23502",
            DbError::ValueTooLong { .. } => "22001", // string_data_right_truncation
            DbError::Corrupt(_) => "XX001",          // data_corrupted
            DbError::NoFreeBuffer => "53000",        // insufficient_resources
            DbError::UndefinedTable(_) => "42P01",
            DbError::UndefinedColumn(_) => "42703",
            DbError::DatatypeMismatch(_) => "42804",
            DbError::DuplicateTable(_) => "42P07",
            DbError::DuplicateColumn(_) => "42701",
            DbError::InvalidTableDefinition(_) => "42P16",
            DbError::FeatureNotSupported(_) => "0A000",
            DbError::InFailedTransaction => "25P02",
            DbError::ProtocolViolation(_) => "08P01",
        }
    }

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
const SQLSTATE_TESTS = {
  'tests/error_sqlstate.rs': rs`
// p14-01 step 7: every error has Postgres's SQLSTATE code, so a client can tell errors apart
// without reading the message.
use minipg::error::DbError;
use minipg::sql::parser;

#[test]
fn a_syntax_error_is_42601() {
    let err = parser::parse("SELEC * FROM users").expect_err("SELEC is not a statement");
    assert_eq!(err.sqlstate(), "42601", "syntax_error");
}

#[test]
fn constraint_errors_are_class_23() {
    let unique = DbError::UniqueViolation { table: "users".to_string(), column: "id".to_string(), key: 1 };
    assert_eq!(unique.sqlstate(), "23505", "unique_violation");
    let not_null = DbError::NotNull { table: "users".to_string(), column: "email".to_string() };
    assert_eq!(not_null.sqlstate(), "23502", "not_null_violation");
}

#[test]
fn unknown_names_are_class_42() {
    assert_eq!(DbError::UndefinedTable("pets".to_string()).sqlstate(), "42P01", "undefined_table");
    assert_eq!(DbError::UndefinedColumn("age".to_string()).sqlstate(), "42703", "undefined_column");
}

#[test]
fn bad_values_are_class_22() {
    assert_eq!(DbError::InvalidInteger("x".to_string()).sqlstate(), "22P02", "invalid_text_representation");
    assert_eq!(DbError::ValueTooLong { max: 32 }.sqlstate(), "22001", "string_data_right_truncation");
}

#[test]
fn a_failed_block_is_25p02() {
    assert_eq!(DbError::InFailedTransaction.sqlstate(), "25P02", "in_failed_sql_transaction");
}

#[test]
fn every_code_is_five_characters() {
    let errors = [DbError::NoFreeBuffer, DbError::TooManyValues, DbError::Corrupt("x".to_string()), DbError::FeatureNotSupported("x".to_string())];
    for err in errors {
        assert_eq!(err.sqlstate().len(), 5, "a SQLSTATE is 5 characters: {err:?}");
    }
}
`,
};

// 24-error
const ERROR = {
  'src/server/protocol.rs': rs`
//! The Postgres wire protocol, version 3: what the messages look like as bytes.
//! After the startup, every message is a type byte, a length, and a body:
//!
//!   byte  0       type, a letter: R, S, K, Z, T, D, C, E ...
//!   bytes 1..5    length of the message without its type byte (i32 big-endian, counts itself)
//!   then          the body; a string in a body ends with a zero byte
//!
//! Numbers on the wire are big-endian ("network byte order"), unlike minipg's files.

use std::io::Read;

use crate::catalog;
use crate::database::TxState;
use crate::error::DbError;
use crate::exec::QueryResult;
use crate::sql::ast::Value;
use crate::table::Row;

/// The protocol version a client asks for in its StartupMessage: 3.0, as major << 16 | minor.
pub const PROTOCOL_3_0: i32 = 3 << 16;
/// The code of an SSLRequest, in place of a protocol version.
pub const SSL_REQUEST: i32 = 80877103;
/// The code of a GSSENCRequest: encryption with Kerberos.
pub const GSSENC_REQUEST: i32 = 80877104;
/// The code of a CancelRequest.
pub const CANCEL_REQUEST: i32 = 80877102;

/// What a client sends first. These packets have a length but no type byte.
#[derive(Debug, PartialEq)]
pub enum Startup {
    /// SSLRequest or GSSENCRequest: the client asks for encryption. minipg answers N, for no,
    /// and the client goes on in plain text with its StartupMessage.
    Encryption,
    /// CancelRequest: stop a query running on another connection. minipg does not do that.
    Cancel,
    /// StartupMessage: protocol 3, then the client's settings, like user and database.
    Params(Vec<(String, String)>),
}

/// Reads a startup packet: a length (i32 big-endian, counting itself), then the rest.
/// Returns the bytes after the length.
pub fn read_startup(stream: &mut impl Read) -> Result<Vec<u8>, DbError> {
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if !(8..=10_000).contains(&len) {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(body)
}

/// What a startup packet asks for: its first 4 bytes are a protocol version or a request code.
/// A StartupMessage goes on with name and value strings, and an empty name ends the list.
pub fn parse_startup(body: &[u8]) -> Result<Startup, DbError> {
    let Some(code) = body.get(0..4) else {
        return Err(DbError::ProtocolViolation("invalid length of startup packet".to_string()));
    };
    let code = i32::from_be_bytes([code[0], code[1], code[2], code[3]]);
    match code {
        SSL_REQUEST | GSSENC_REQUEST => Ok(Startup::Encryption),
        CANCEL_REQUEST => Ok(Startup::Cancel),
        _ if code >> 16 == 3 => {
            let mut strings = body[4..].split(|&b| b == 0).map(|s| String::from_utf8_lossy(s).into_owned());
            let mut params = Vec::new();
            while let Some(name) = strings.next() {
                if name.is_empty() {
                    break;
                }
                params.push((name, strings.next().unwrap_or_default()));
            }
            Ok(Startup::Params(params))
        }
        _ => Err(DbError::ProtocolViolation(format!(
            "unsupported frontend protocol {}.{}: server supports 3.0",
            code >> 16,
            code & 0xFFFF
        ))),
    }
}

/// Reads one message after the startup: its type byte and its body.
/// None if the client hung up between messages.
pub fn read_message(stream: &mut impl Read) -> Result<Option<(u8, Vec<u8>)>, DbError> {
    let mut kind = [0u8; 1];
    if stream.read(&mut kind)? == 0 {
        return Ok(None);
    }
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = i32::from_be_bytes(len);
    if len < 4 {
        return Err(DbError::ProtocolViolation("invalid message length".to_string()));
    }
    let mut body = vec![0u8; len as usize - 4];
    stream.read_exact(&mut body)?;
    Ok(Some((kind[0], body)))
}

/// A message: its type byte, its length, its body.
pub fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

/// Adds a string and its zero byte to a body.
pub fn put_str(body: &mut Vec<u8>, text: &str) {
    body.extend_from_slice(text.as_bytes());
    body.push(0);
}

/// AuthenticationOk (R): 0 means the client is in, with no password asked.
pub fn authentication_ok() -> Vec<u8> {
    message(b'R', &0i32.to_be_bytes())
}

/// ParameterStatus (S): the name and value of a setting the client wants to know.
pub fn parameter_status(name: &str, value: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, name);
    put_str(&mut body, value);
    message(b'S', &body)
}

/// BackendKeyData (K): the process id and secret key a client sends to cancel a query.
pub fn backend_key_data(process_id: i32, secret_key: i32) -> Vec<u8> {
    let mut body = process_id.to_be_bytes().to_vec();
    body.extend_from_slice(&secret_key.to_be_bytes());
    message(b'K', &body)
}

/// ReadyForQuery (Z): the server waits for a query. One byte says where the session is:
/// I (idle), T (in a transaction block), E (in a failed block).
pub fn ready_for_query(state: TxState) -> Vec<u8> {
    let status = match state {
        TxState::Idle => b'I',
        TxState::InBlock => b'T',
        TxState::Failed => b'E',
    };
    message(b'Z', &[status])
}

/// RowDescription (T): how many columns, then for each one its name and its type.
pub fn row_description(columns: &[String], rows: &[Row]) -> Vec<u8> {
    let mut body = (columns.len() as i16).to_be_bytes().to_vec();
    for (i, name) in columns.iter().enumerate() {
        let (type_oid, type_size) = column_type(rows, i);
        put_str(&mut body, name);
        body.extend_from_slice(&0i32.to_be_bytes()); // the table's oid: 0, minipg does not say
        body.extend_from_slice(&0i16.to_be_bytes()); // the column's number in that table
        body.extend_from_slice(&type_oid.to_be_bytes());
        body.extend_from_slice(&type_size.to_be_bytes());
        body.extend_from_slice(&(-1i32).to_be_bytes()); // type modifier: none
        body.extend_from_slice(&0i16.to_be_bytes()); // format: 0 is text
    }
    message(b'T', &body)
}

/// The type oid and size of column i, read off the first row: int4 (4 bytes) for an integer,
/// varchar (size -1: it varies) for text. With no rows to look at, every column is varchar.
fn column_type(rows: &[Row], i: usize) -> (i32, i16) {
    match rows.first().and_then(|row| row.get(i)) {
        Some(Value::Integer(_)) => (catalog::INT4_TYPE as i32, 4),
        _ => (catalog::VARCHAR_TYPE as i32, -1),
    }
}

/// DataRow (D): how many values, then each value as text, after its length in bytes.
pub fn data_row(row: &Row) -> Vec<u8> {
    let mut body = (row.len() as i16).to_be_bytes().to_vec();
    for value in row {
        let text = match value {
            Value::Integer(n) => n.to_string(),
            Value::Text(text) => text.clone(),
        };
        body.extend_from_slice(&(text.len() as i32).to_be_bytes());
        body.extend_from_slice(text.as_bytes());
    }
    message(b'D', &body)
}

/// CommandComplete (C): the command tag, which psql prints for statements without rows.
pub fn command_complete(tag: &str) -> Vec<u8> {
    let mut body = Vec::new();
    put_str(&mut body, tag);
    message(b'C', &body)
}

/// EmptyQueryResponse (I): the query held no statement.
pub fn empty_query_response() -> Vec<u8> {
    message(b'I', &[])
}

/// The command tag of a result, as Postgres writes it.
pub fn command_tag(result: &QueryResult) -> String {
    match result {
        QueryResult::CreatedTable => "CREATE TABLE".to_string(),
        QueryResult::Inserted => "INSERT 0 1".to_string(), // 0 is an old oid field, 1 the row count
        QueryResult::Rows { rows, .. } => format!("SELECT {}", rows.len()),
        QueryResult::Begin => "BEGIN".to_string(),
        QueryResult::Commit => "COMMIT".to_string(),
        QueryResult::Rollback => "ROLLBACK".to_string(),
    }
}

/// Every message that answers one statement: rows get T, a D per row, then C; others get C.
pub fn result_messages(result: &QueryResult) -> Vec<u8> {
    let mut out = Vec::new();
    if let QueryResult::Rows { columns, rows } = result {
        out.extend(row_description(columns, rows));
        for row in rows {
            out.extend(data_row(row));
        }
    }
    out.extend(command_complete(&command_tag(result)));
    out
}

/// ErrorResponse (E): fields, each a code byte and a string, and a zero byte at the end.
/// S and V: the severity. C: the SQLSTATE. M: the message. D: the detail, which minipg's
/// messages keep after a DETAIL: line. P: where the error is, if it has a place: a count of
/// characters into the query text, starting at 1.
pub fn error_response(err: &DbError, position: Option<usize>) -> Vec<u8> {
    let text = err.to_string();
    let (text, detail) = match text.split_once("\nDETAIL:  ") {
        Some((text, detail)) => (text, Some(detail)),
        None => (text.as_str(), None),
    };
    let mut body = Vec::new();
    for (code, value) in [(b'S', "ERROR"), (b'V', "ERROR"), (b'C', err.sqlstate()), (b'M', text)] {
        body.push(code);
        put_str(&mut body, value);
    }
    if let Some(detail) = detail {
        body.push(b'D');
        put_str(&mut body, detail);
    }
    if let Some(position) = position {
        body.push(b'P');
        put_str(&mut body, &position.to_string());
    }
    body.push(0);
    message(b'E', &body)
}

/// The P field for a byte offset into sql: Postgres counts characters, and starts at 1.
pub fn char_position(sql: &str, byte: usize) -> usize {
    sql[..byte].chars().count() + 1
}
`,
};
const ERROR_TESTS = {
  'tests/protocol_error.rs': rs`
// p14-01 step 8: an error on the wire. ErrorResponse (E) is a list of fields, each a code byte
// and a zero-terminated string: S and V severity, C SQLSTATE, M message, D detail, P position.
use minipg::error::DbError;
use minipg::server::protocol;

/// The fields of an ErrorResponse, as (code, text) pairs.
fn fields(bytes: &[u8]) -> Vec<(char, String)> {
    assert_eq!(bytes[0], b'E', "type E");
    assert_eq!(bytes[1..5], ((bytes.len() - 1) as i32).to_be_bytes(), "the length");
    assert_eq!(bytes.last(), Some(&0), "a zero byte ends the list of fields");
    let body = &bytes[5..bytes.len() - 1];
    let mut fields = Vec::new();
    for field in body.split(|&b| b == 0).filter(|field| !field.is_empty()) {
        fields.push((field[0] as char, String::from_utf8_lossy(&field[1..]).into_owned()));
    }
    fields
}

fn field(code: char, text: &str) -> (char, String) {
    (code, text.to_string())
}

#[test]
fn an_error_has_severity_code_and_message() {
    let bytes = protocol::error_response(&DbError::UndefinedTable("pets".to_string()), None);
    assert_eq!(
        fields(&bytes),
        [field('S', "ERROR"), field('V', "ERROR"), field('C', "42P01"), field('M', "relation \"pets\" does not exist")],
        "S, V, C and M, in that order"
    );
}

#[test]
fn the_detail_line_becomes_a_d_field() {
    let err = DbError::UniqueViolation { table: "users".to_string(), column: "id".to_string(), key: 1 };
    let fields = fields(&protocol::error_response(&err, None));
    assert_eq!(fields[3], field('M', "duplicate key value violates unique constraint \"users_pkey\""), "the message without its DETAIL line");
    assert_eq!(fields[4], field('D', "Key (id)=(1) already exists."), "the detail in its own field");
}

#[test]
fn a_position_becomes_a_p_field() {
    let fields = fields(&protocol::error_response(&DbError::UnexpectedEnd { position: 13 }, Some(14)));
    assert_eq!(fields.last(), Some(&field('P', "14")), "P holds the position as text");
}

#[test]
fn positions_count_characters_from_1() {
    assert_eq!(protocol::char_position("SELEC 1", 0), 1, "the first character is 1, not 0");
    assert_eq!(protocol::char_position("'éé' x", 7), 6, "each é is 2 bytes but 1 character: x starts at byte 7 and is character 6");
}
`,
};

// 25-query
const QUERY = {
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

pub mod protocol;

use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::process;

use crate::database::Database;
use crate::error::DbError;
use crate::exec;
use protocol::Startup;

/// Settings every client hears about after its startup. psql reads server_version to know
/// what the server can do, and the encodings to know how text travels.
const PARAMETERS: [(&str, &str); 6] = [
    ("server_version", "17.0"),
    ("server_encoding", "UTF8"),
    ("client_encoding", "UTF8"),
    ("DateStyle", "ISO, MDY"),
    ("integer_datetimes", "on"),
    ("standard_conforming_strings", "on"),
];

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
pub fn listen(port: u16, mut db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    for stream in listener.incoming() {
        // A client that breaks the protocol ends its own connection, not the server.
        if let Err(err) = serve(stream?, &mut db) {
            eprintln!("LOG:  {err}");
        }
    }
    Ok(())
}

/// Serves one client, from its startup until it says goodbye (Terminate) or hangs up.
fn serve(mut stream: TcpStream, db: &mut Database) -> Result<(), DbError> {
    if !handshake(&mut stream, db)? {
        return Ok(());
    }
    while let Some((kind, body)) = protocol::read_message(&mut stream)? {
        match kind {
            b'Q' => {
                let sql = String::from_utf8_lossy(body.strip_suffix(&[0]).unwrap_or(&body)).into_owned();
                stream.write_all(&simple_query(&sql, db))?;
            }
            b'X' => break,
            _ => return Err(DbError::ProtocolViolation(format!("invalid frontend message type {kind}"))),
        }
    }
    Ok(())
}

/// The answer to a simple Query (Q): the statement's own messages, or an ErrorResponse,
/// then ReadyForQuery.
fn simple_query(sql: &str, db: &mut Database) -> Vec<u8> {
    let mut out = match exec::execute_sql(sql, db) {
        Ok(result) => protocol::result_messages(&result),
        Err(err) => {
            let position = err.position().map(|byte| protocol::char_position(sql, byte));
            protocol::error_response(&err, position)
        }
    };
    out.extend(protocol::ready_for_query(db.state()));
    out
}

/// The startup. Encryption requests get N (no) until the StartupMessage comes, then the client
/// is let in: no password, the settings, a key, and ReadyForQuery.
/// Returns false if the client only came to cancel a query.
fn handshake(stream: &mut TcpStream, db: &Database) -> Result<bool, DbError> {
    loop {
        match protocol::parse_startup(&protocol::read_startup(stream)?)? {
            Startup::Encryption => stream.write_all(b"N")?,
            Startup::Cancel => return Ok(false),
            Startup::Params(_) => break,
        }
    }
    let mut out = protocol::authentication_ok();
    for (name, value) in PARAMETERS {
        out.extend(protocol::parameter_status(name, value));
    }
    out.extend(protocol::backend_key_data(process::id() as i32, 0));
    out.extend(protocol::ready_for_query(db.state()));
    stream.write_all(&out)?;
    Ok(true)
}
`,
};
const QUERY_TESTS = {
  'tests/server_query.rs': rs`
// p14-01 step 9: a simple Query (Q) runs its statement. The answer is RowDescription and a
// DataRow per row, or an ErrorResponse, then CommandComplete, then ReadyForQuery.
mod common;
mod server;

use server::{Client, Server};

#[test]
fn an_insert_is_answered_with_its_tag() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    let answer = client.query("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');");
    assert_eq!(server::kinds(&answer), "CZ", "CommandComplete, then ReadyForQuery");
    assert_eq!(server::strings(&answer[0].body), ["INSERT 0 1"], "the tag is INSERT 0 1");
}

#[test]
fn a_select_sends_the_columns_then_the_rows() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    client.query("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');");
    client.query("INSERT INTO users VALUES (2, 'bob', 'bob@example.com');");
    let answer = client.query("SELECT id, name FROM users");
    assert_eq!(server::kinds(&answer), "TDDCZ", "T, two D, C, Z");
    assert_eq!(server::columns(&answer[0].body), [("id".to_string(), 23), ("name".to_string(), 1043)], "id is int4 (23), name is varchar (1043)");
    assert_eq!(server::values(&answer[1].body), [Some("1".to_string()), Some("alice".to_string())], "values travel as text");
    assert_eq!(server::values(&answer[2].body), [Some("2".to_string()), Some("bob".to_string())], "one D per row");
    assert_eq!(server::strings(&answer[3].body), ["SELECT 2"], "the tag counts the rows");
}

#[test]
fn an_error_is_answered_with_an_error_response() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    let answer = client.query("SELECT * FROM pets;");
    assert_eq!(server::kinds(&answer), "EZ", "ErrorResponse, then ReadyForQuery");
    let fields = server::fields(&answer[0].body);
    assert!(fields.contains(&('C', "42P01".to_string())), "the SQLSTATE of an unknown table: {fields:?}");
    assert!(fields.contains(&('M', "relation \"pets\" does not exist".to_string())), "and its message: {fields:?}");
}

#[test]
fn a_syntax_error_says_where_it_is() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    let answer = client.query("SELECT * FORM users");
    let fields = server::fields(&answer[0].body);
    assert!(fields.contains(&('P', "10".to_string())), "FORM starts at character 10, counting from 1: {fields:?}");
}

#[test]
fn ready_for_query_follows_the_transaction() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    assert_eq!(client.query("BEGIN").last().expect("Z").body, b"T", "after BEGIN: T, in a block");
    assert_eq!(client.query("INSERT INTO users VALUES (1, 'a', 'b'), (2)").last().expect("Z").body, b"E", "after an error in the block: E, failed");
    assert_eq!(client.query("ROLLBACK").last().expect("Z").body, b"I", "after ROLLBACK: I, idle");
}

#[test]
fn a_database_folder_keeps_what_the_clients_wrote() {
    let dir = common::temp_db("query-dir");
    {
        let server = Server::start_in(&dir);
        let mut client = Client::ready(server.port);
        client.query("CREATE TABLE notes (body varchar(20))");
        client.query("INSERT INTO notes VALUES ('remember')");
    } // the server is killed here, without a checkpoint: recovery has to bring the rows back
    let out = common::run_with_args(&[&dir], "SELECT * FROM notes;\n");
    assert!(out.stdout.contains(" remember\n(1 row)"), "the commits were logged:\n{}", out.stdout);
}
`,
};

// 26-multi
const MULTI = {
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

pub mod protocol;

use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::process;

use crate::database::Database;
use crate::error::DbError;
use crate::exec;
use crate::sql::lexer;
use protocol::Startup;

/// Settings every client hears about after its startup. psql reads server_version to know
/// what the server can do, and the encodings to know how text travels.
const PARAMETERS: [(&str, &str); 6] = [
    ("server_version", "17.0"),
    ("server_encoding", "UTF8"),
    ("client_encoding", "UTF8"),
    ("DateStyle", "ISO, MDY"),
    ("integer_datetimes", "on"),
    ("standard_conforming_strings", "on"),
];

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
pub fn listen(port: u16, mut db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    for stream in listener.incoming() {
        // A client that breaks the protocol ends its own connection, not the server.
        if let Err(err) = serve(stream?, &mut db) {
            eprintln!("LOG:  {err}");
        }
    }
    Ok(())
}

/// Serves one client, from its startup until it says goodbye (Terminate) or hangs up.
fn serve(mut stream: TcpStream, db: &mut Database) -> Result<(), DbError> {
    if !handshake(&mut stream, db)? {
        return Ok(());
    }
    while let Some((kind, body)) = protocol::read_message(&mut stream)? {
        match kind {
            b'Q' => {
                let sql = String::from_utf8_lossy(body.strip_suffix(&[0]).unwrap_or(&body)).into_owned();
                stream.write_all(&simple_query(&sql, db))?;
            }
            b'X' => break,
            _ => return Err(DbError::ProtocolViolation(format!("invalid frontend message type {kind}"))),
        }
    }
    Ok(())
}

/// The answer to a simple Query (Q). The text can hold several statements: each runs and is
/// answered in turn, and an error skips the rest. A text with no statement gets
/// EmptyQueryResponse. ReadyForQuery comes last.
fn simple_query(sql: &str, db: &mut Database) -> Vec<u8> {
    let mut out = Vec::new();
    let mut start = 0; // where the next statement starts in sql
    let mut empty = true;
    while start < sql.len() {
        let end = lexer::statement_end(&sql[start..]).map_or(sql.len(), |i| start + i + 1);
        let statement = &sql[start..end];
        let offset = start;
        start = end;
        if statement.trim().trim_end_matches(';').trim().is_empty() {
            continue; // only spaces and a semicolon
        }
        empty = false;
        match exec::execute_sql(statement, db) {
            Ok(result) => out.extend(protocol::result_messages(&result)),
            Err(err) => {
                let position = err.position().map(|byte| protocol::char_position(sql, offset + byte));
                out.extend(protocol::error_response(&err, position));
                break;
            }
        }
    }
    if empty {
        out.extend(protocol::empty_query_response());
    }
    out.extend(protocol::ready_for_query(db.state()));
    out
}

/// The startup. Encryption requests get N (no) until the StartupMessage comes, then the client
/// is let in: no password, the settings, a key, and ReadyForQuery.
/// Returns false if the client only came to cancel a query.
fn handshake(stream: &mut TcpStream, db: &Database) -> Result<bool, DbError> {
    loop {
        match protocol::parse_startup(&protocol::read_startup(stream)?)? {
            Startup::Encryption => stream.write_all(b"N")?,
            Startup::Cancel => return Ok(false),
            Startup::Params(_) => break,
        }
    }
    let mut out = protocol::authentication_ok();
    for (name, value) in PARAMETERS {
        out.extend(protocol::parameter_status(name, value));
    }
    out.extend(protocol::backend_key_data(process::id() as i32, 0));
    out.extend(protocol::ready_for_query(db.state()));
    stream.write_all(&out)?;
    Ok(true)
}
`,
};
const MULTI_TESTS = {
  'tests/server_multi.rs': rs`
// p14-01 step 10: one Query message can hold several statements, separated by semicolons.
// Each one is answered in turn; an error skips the rest. An empty query has its own answer.
mod common;
mod server;

use server::{Client, Server};

#[test]
fn each_statement_gets_its_own_answer() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    let answer = client.query("INSERT INTO users VALUES (1, 'a', 'b'); INSERT INTO users VALUES (2, 'c', 'd'); SELECT id FROM users;");
    assert_eq!(server::kinds(&answer), "CCTDDCZ", "two INSERT tags, then the select's T, D, D, C, then one Z at the very end");
}

#[test]
fn an_error_skips_the_statements_after_it() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    let answer = client.query("INSERT INTO users VALUES (1, 'a', 'b'); SELECT * FROM pets; INSERT INTO users VALUES (2, 'c', 'd');");
    assert_eq!(server::kinds(&answer), "CEZ", "the first insert runs, the select fails, the last insert never runs");
    let rows = client.query("SELECT id FROM users");
    assert_eq!(server::kinds(&rows), "TDCZ", "only the first row is there");
}

#[test]
fn the_position_counts_from_the_start_of_the_whole_query() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    let answer = client.query("SELECT * FROM users; SELECT * FORM users;");
    let fields = server::fields(&answer[answer.len() - 2].body);
    assert!(fields.contains(&('P', "31".to_string())), "FORM is character 31 of the query text, not 10 of its statement: {fields:?}");
}

#[test]
fn an_empty_query_gets_an_empty_query_response() {
    let server = Server::start();
    let mut client = Client::ready(server.port);
    assert_eq!(server::kinds(&client.query("")), "IZ", "nothing at all");
    assert_eq!(server::kinds(&client.query("  ;  ")), "IZ", "only a semicolon and spaces");
}
`,
};

// 27-threads
const THREADS = {
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

pub mod protocol;

use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::process;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;

use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::exec;
use crate::sql::lexer;
use protocol::Startup;

/// Settings every client hears about after its startup. psql reads server_version to know
/// what the server can do, and the encodings to know how text travels.
const PARAMETERS: [(&str, &str); 6] = [
    ("server_version", "17.0"),
    ("server_encoding", "UTF8"),
    ("client_encoding", "UTF8"),
    ("DateStyle", "ISO, MDY"),
    ("integer_datetimes", "on"),
    ("standard_conforming_strings", "on"),
];

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
/// Each connection gets its own thread. They share the one database through a Mutex.
pub fn listen(port: u16, db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    let db = Arc::new(Mutex::new(db));
    for stream in listener.incoming() {
        let stream = stream?;
        let db = Arc::clone(&db);
        thread::spawn(move || {
            // A client that breaks the protocol ends its own connection, not the server.
            if let Err(err) = serve(stream, &db) {
                eprintln!("LOG:  {err}");
            }
        });
    }
    Ok(())
}

/// The database, locked for this thread until the guard is dropped.
fn lock(db: &Mutex<Database>) -> Result<MutexGuard<'_, Database>, DbError> {
    // lock fails only if another thread panicked while it held the database.
    db.lock().map_err(|_| DbError::Corrupt("a connection crashed while it used the database".to_string()))
}

/// Serves one client, from its startup until it says goodbye (Terminate) or hangs up.
fn serve(mut stream: TcpStream, db: &Mutex<Database>) -> Result<(), DbError> {
    if !handshake(&mut stream)? {
        return Ok(());
    }
    while let Some((kind, body)) = protocol::read_message(&mut stream)? {
        match kind {
            b'Q' => {
                let sql = String::from_utf8_lossy(body.strip_suffix(&[0]).unwrap_or(&body)).into_owned();
                let mut guard = lock(db)?; // other threads wait here until the guard is dropped
                let answer = simple_query(&sql, &mut guard);
                drop(guard);
                stream.write_all(&answer)?;
            }
            b'X' => break,
            _ => return Err(DbError::ProtocolViolation(format!("invalid frontend message type {kind}"))),
        }
    }
    Ok(())
}

/// The answer to a simple Query (Q). The text can hold several statements: each runs and is
/// answered in turn, and an error skips the rest. A text with no statement gets
/// EmptyQueryResponse. ReadyForQuery comes last.
fn simple_query(sql: &str, db: &mut Database) -> Vec<u8> {
    let mut out = Vec::new();
    let mut start = 0; // where the next statement starts in sql
    let mut empty = true;
    while start < sql.len() {
        let end = lexer::statement_end(&sql[start..]).map_or(sql.len(), |i| start + i + 1);
        let statement = &sql[start..end];
        let offset = start;
        start = end;
        if statement.trim().trim_end_matches(';').trim().is_empty() {
            continue; // only spaces and a semicolon
        }
        empty = false;
        match exec::execute_sql(statement, db) {
            Ok(result) => out.extend(protocol::result_messages(&result)),
            Err(err) => {
                let position = err.position().map(|byte| protocol::char_position(sql, offset + byte));
                out.extend(protocol::error_response(&err, position));
                break;
            }
        }
    }
    if empty {
        out.extend(protocol::empty_query_response());
    }
    out.extend(protocol::ready_for_query(db.state()));
    out
}

/// The startup. Encryption requests get N (no) until the StartupMessage comes, then the client
/// is let in: no password, the settings, a key, and ReadyForQuery.
/// Returns false if the client only came to cancel a query.
fn handshake(stream: &mut TcpStream) -> Result<bool, DbError> {
    loop {
        match protocol::parse_startup(&protocol::read_startup(stream)?)? {
            Startup::Encryption => stream.write_all(b"N")?,
            Startup::Cancel => return Ok(false),
            Startup::Params(_) => break,
        }
    }
    let mut out = protocol::authentication_ok();
    for (name, value) in PARAMETERS {
        out.extend(protocol::parameter_status(name, value));
    }
    out.extend(protocol::backend_key_data(process::id() as i32, 0));
    out.extend(protocol::ready_for_query(TxState::Idle)); // a new session has no block open
    stream.write_all(&out)?;
    Ok(true)
}
`,
};
const THREADS_TESTS = {
  'tests/server_threads.rs': rs`
// p14-01 step 11: one thread per connection. Clients connected at the same time are all served.
mod common;
mod server;

use server::{Client, Server};

#[test]
fn a_second_client_is_served_while_the_first_stays_connected() {
    let server = Server::start();
    let mut first = Client::ready(server.port);
    let mut second = Client::start(server.port);
    assert_eq!(server::kinds(&second.until_ready()), "RSSSSSSKZ", "the second client gets its handshake without waiting for the first to leave");
    assert_eq!(server::kinds(&first.query("SELECT * FROM users")), "TCZ", "and the first can still query");
}

#[test]
fn clients_share_one_database() {
    let server = Server::start();
    let mut first = Client::ready(server.port);
    let mut second = Client::ready(server.port);
    first.query("INSERT INTO users VALUES (1, 'alice', 'alice@example.com')");
    let answer = second.query("SELECT name FROM users");
    assert_eq!(server::values(&answer[1].body), [Some("alice".to_string())], "the second client sees the first one's committed row");
}

#[test]
fn many_clients_at_once() {
    let server = Server::start();
    let mut clients: Vec<Client> = (0..5).map(|_| Client::ready(server.port)).collect();
    for (i, client) in clients.iter_mut().enumerate() {
        client.query(&format!("INSERT INTO users VALUES ({i}, 'u{i}', 'u{i}@x.org')"));
    }
    let answer = clients[0].query("SELECT id FROM users");
    assert_eq!(server::strings(&answer[answer.len() - 2].body), ["SELECT 5"], "five clients, five rows");
}
`,
};

// 28-sessions
const SESSIONS = {
  'src/server/mod.rs': rs`
//! The server: minipg answering over TCP, the way the Postgres postmaster does.

pub mod protocol;

use std::io::Write;
use std::net::{TcpListener, TcpStream};
use std::process;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;

use crate::database::{Database, TxState};
use crate::error::DbError;
use crate::exec;
use crate::sql::lexer;
use protocol::Startup;

/// Settings every client hears about after its startup. psql reads server_version to know
/// what the server can do, and the encodings to know how text travels.
const PARAMETERS: [(&str, &str); 6] = [
    ("server_version", "17.0"),
    ("server_encoding", "UTF8"),
    ("client_encoding", "UTF8"),
    ("DateStyle", "ISO, MDY"),
    ("integer_datetimes", "on"),
    ("standard_conforming_strings", "on"),
];

/// Listens on port of this computer only (127.0.0.1). Port 0 asks the OS for any free port.
/// Prints the port it got, like the first lines of a Postgres log, then serves connections.
/// Each connection gets its own thread. They share the one database through a Mutex.
pub fn listen(port: u16, db: Database) -> Result<(), DbError> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    println!("LOG:  listening on IPv4 address \"127.0.0.1\", port {port}");
    let db = Arc::new(Mutex::new(db));
    for stream in listener.incoming() {
        let stream = stream?;
        let db = Arc::clone(&db);
        thread::spawn(move || {
            // A client that breaks the protocol ends its own connection, not the server.
            if let Err(err) = serve(stream, &db) {
                eprintln!("LOG:  {err}");
            }
        });
    }
    Ok(())
}

/// The database, locked for this thread until the guard is dropped.
fn lock(db: &Mutex<Database>) -> Result<MutexGuard<'_, Database>, DbError> {
    // lock fails only if another thread panicked while it held the database.
    db.lock().map_err(|_| DbError::Corrupt("a connection crashed while it used the database".to_string()))
}

/// Serves one client, from its startup until it says goodbye (Terminate) or hangs up.
/// However the session ends, a transaction block it left open rolls back, as in Postgres,
/// and a checkpoint writes the pages and empties the log.
fn serve(mut stream: TcpStream, db: &Mutex<Database>) -> Result<(), DbError> {
    if !handshake(&mut stream)? {
        return Ok(());
    }
    let mut held = None;
    let result = session(&mut stream, db, &mut held);
    let mut guard = match held {
        Some(guard) => guard,
        None => lock(db)?,
    };
    if guard.state() != TxState::Idle {
        guard.rollback()?;
    }
    guard.flush()?;
    result
}

/// Answers the client's messages until it says goodbye or hangs up. While the client has a
/// transaction block open, its lock stays in held: no other client runs a statement until
/// the block ends, so nobody sees its changes before COMMIT, or runs inside its block.
fn session<'a>(stream: &mut TcpStream, db: &'a Mutex<Database>, held: &mut Option<MutexGuard<'a, Database>>) -> Result<(), DbError> {
    while let Some((kind, body)) = protocol::read_message(stream)? {
        match kind {
            b'Q' => {
                let sql = String::from_utf8_lossy(body.strip_suffix(&[0]).unwrap_or(&body)).into_owned();
                let mut guard = match held.take() {
                    Some(guard) => guard, // this client's block is still open: it has the lock
                    None => lock(db)?,    // other threads wait here until the guard is dropped
                };
                let answer = simple_query(&sql, &mut guard);
                if guard.state() == TxState::Idle {
                    drop(guard);
                } else {
                    *held = Some(guard);
                }
                stream.write_all(&answer)?;
            }
            b'X' => return Ok(()),
            _ => return Err(DbError::ProtocolViolation(format!("invalid frontend message type {kind}"))),
        }
    }
    Ok(())
}

/// The answer to a simple Query (Q). The text can hold several statements: each runs and is
/// answered in turn, and an error skips the rest. A text with no statement gets
/// EmptyQueryResponse. ReadyForQuery comes last.
fn simple_query(sql: &str, db: &mut Database) -> Vec<u8> {
    let mut out = Vec::new();
    let mut start = 0; // where the next statement starts in sql
    let mut empty = true;
    while start < sql.len() {
        let end = lexer::statement_end(&sql[start..]).map_or(sql.len(), |i| start + i + 1);
        let statement = &sql[start..end];
        let offset = start;
        start = end;
        if statement.trim().trim_end_matches(';').trim().is_empty() {
            continue; // only spaces and a semicolon
        }
        empty = false;
        match exec::execute_sql(statement, db) {
            Ok(result) => out.extend(protocol::result_messages(&result)),
            Err(err) => {
                let position = err.position().map(|byte| protocol::char_position(sql, offset + byte));
                out.extend(protocol::error_response(&err, position));
                break;
            }
        }
    }
    if empty {
        out.extend(protocol::empty_query_response());
    }
    out.extend(protocol::ready_for_query(db.state()));
    out
}

/// The startup. Encryption requests get N (no) until the StartupMessage comes, then the client
/// is let in: no password, the settings, a key, and ReadyForQuery.
/// Returns false if the client only came to cancel a query.
fn handshake(stream: &mut TcpStream) -> Result<bool, DbError> {
    loop {
        match protocol::parse_startup(&protocol::read_startup(stream)?)? {
            Startup::Encryption => stream.write_all(b"N")?,
            Startup::Cancel => return Ok(false),
            Startup::Params(_) => break,
        }
    }
    let mut out = protocol::authentication_ok();
    for (name, value) in PARAMETERS {
        out.extend(protocol::parameter_status(name, value));
    }
    out.extend(protocol::backend_key_data(process::id() as i32, 0));
    out.extend(protocol::ready_for_query(TxState::Idle)); // a new session has no block open
    stream.write_all(&out)?;
    Ok(true)
}
`,
};
const SESSIONS_TESTS = {
  'tests/server_sessions.rs': rs`
// p14-01 step 12: sessions. A client's transaction block keeps the database to itself until
// COMMIT or ROLLBACK, a client that leaves in the middle of a block is rolled back, and the
// end of a session is a checkpoint.
mod common;
mod server;

use server::{Client, Server};
use std::io::Read;
use std::time::Duration;

/// True if the server sends this client nothing for 300 ms: its query is waiting.
fn waits(client: &mut Client) -> bool {
    client.stream.set_read_timeout(Some(Duration::from_millis(300))).expect("a timeout");
    let mut byte = [0u8; 1];
    let silent = client.stream.read(&mut byte).is_err();
    client.stream.set_read_timeout(Some(Duration::from_secs(3))).expect("a timeout");
    silent
}

#[test]
fn another_client_waits_until_the_block_commits() {
    let server = Server::start();
    let mut first = Client::ready(server.port);
    let mut second = Client::ready(server.port);
    first.query("BEGIN");
    first.query("INSERT INTO users VALUES (1, 'alice', 'alice@example.com')");
    second.send(&server::query_message("SELECT name FROM users"));
    assert!(waits(&mut second), "the second client must wait: the first one's block holds the database");
    assert_eq!(server::kinds(&first.query("COMMIT")), "CZ", "the first client commits");
    let answer = second.until_ready();
    assert_eq!(server::kinds(&answer), "TDCZ", "now the second client's select runs, and sees the committed row");
}

#[test]
fn a_second_client_does_not_join_the_first_ones_block() {
    let server = Server::start();
    let mut first = Client::ready(server.port);
    let mut second = Client::ready(server.port);
    first.query("BEGIN");
    second.send(&server::query_message("INSERT INTO users VALUES (2, 'bob', 'bob@example.com')"));
    first.query("ROLLBACK");
    assert_eq!(server::kinds(&second.until_ready()), "CZ", "bob's insert runs after the block, in its own transaction");
    let answer = first.query("SELECT name FROM users");
    assert_eq!(server::values(&answer[1].body), [Some("bob".to_string())], "the first client's ROLLBACK did not take bob with it");
}

#[test]
fn a_client_that_leaves_in_a_block_is_rolled_back() {
    let server = Server::start();
    let mut first = Client::ready(server.port);
    let mut second = Client::ready(server.port);
    first.query("BEGIN");
    first.query("INSERT INTO users VALUES (1, 'alice', 'alice@example.com')");
    drop(first); // the connection closes in the middle of the block
    let answer = second.query("SELECT * FROM users");
    assert_eq!(server::kinds(&answer), "TCZ", "alice never committed, so there is no row");
    assert_eq!(answer.last().expect("Z").body, b"I", "and the second client is not inside anyone's block");
}

#[test]
fn the_end_of_a_session_is_a_checkpoint() {
    let dir = common::temp_db("session-checkpoint");
    let server = Server::start_in(&dir);
    let mut client = Client::ready(server.port);
    client.query("INSERT INTO users VALUES (1, 'alice', 'alice@example.com')");
    assert!(std::fs::metadata(format!("{dir}/wal")).expect("the log exists").len() > 0, "the insert is in the log");
    client.send(&server::terminate());
    assert!(client.closed(), "the server hangs up after its checkpoint");
    assert_eq!(std::fs::metadata(format!("{dir}/wal")).expect("the log exists").len(), 0, "the log is empty");
}
`,
};

export default {
  goal: "Put minipg on the network: speak the Postgres wire protocol over TCP, so the real psql can connect, with one thread per client and transactions kept apart by a Mutex.",
  sections: [
    {
      type: 'read', id: 'sockets', title: 'A server is a loop around accept',
      blocks: [
        "psql and Postgres are two programs. They talk through a **TCP connection**: a two-way stream of bytes between two processes, on one computer or across the world. Here is a whole server and client in one program:",
        { code: rs`
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

fn main() -> std::io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?; // port 0: the OS picks a free one
    let port = listener.local_addr()?.port();

    let client = thread::spawn(move || -> std::io::Result<String> {
        let mut stream = TcpStream::connect(("127.0.0.1", port))?;
        stream.write_all(b"hello")?;
        let mut answer = String::new();
        stream.read_to_string(&mut answer)?; // reads until the server hangs up
        Ok(answer)
    });

    let (mut stream, _) = listener.accept()?; // waits for a client
    let mut bytes = [0u8; 5];
    stream.read_exact(&mut bytes)?;
    stream.write_all(&bytes.to_ascii_uppercase())?;
    drop(stream); // hang up

    println!("{}", client.join().expect("the client panicked")?);
    Ok(())
}`, run: true },
        "`bind` claims a **port**, a number from 1 to 65535 that tells the OS which program gets a connection. `127.0.0.1` is this computer only, so nothing outside can connect. `accept` waits until a client connects and returns a `TcpStream` for it.",
        "A `TcpStream` is `Read` and `Write`, like the `File` you used in part 7. `read_exact`, `write_all` and `read_to_string` work the same way.",
        { mem: "A stream has no messages, only bytes. One `write_all` of 100 bytes can arrive as two reads of 60 and 40, and two small writes can arrive in one read. So a protocol must say where each message ends. Postgres puts a length at the front of every message, and the reader calls `read_exact` with that length.", title: 'TCP carries bytes, with no message edges' },
        "The client ran in a second **thread**: a second line of execution in the same process. `thread::spawn` starts the closure on it and returns a handle. `join` waits for the thread to end and hands back what the closure returned. Without the thread, `connect` would wait for `accept`, and `accept` would never run.",
        "`move` gives the closure its own copy of `port`. A spawned thread can outlive the function that started it, so it must own everything it uses.",
        "`main` returns `std::io::Result<()>`, so `?` works inside it. `move || -> std::io::Result<String> { ... }` gives the closure its own return type. `(\"127.0.0.1\", port)` is an address and a port as a pair. `to_ascii_uppercase` copies the bytes with a to z made capital. `join()` is `Err` only if the thread panicked. `expect` opens that, and `?` opens the closure's own result.",
        { pg: "The **postmaster** is Postgres's listening process, on port 5432 by default. For each connection it starts a new process with `fork()`, the **backend**, which serves that one client until it leaves. You can see them with `ps aux | grep postgres`. minipg uses a thread per connection instead: threads are cheaper to start, and they can share the database's memory directly." },
        { terms: [
          ['TCP connection', 'A two-way stream of bytes between two programs.'],
          ['port', 'A number that says which program on a computer gets a connection.'],
          ['thread', 'A second line of execution inside the same process, sharing its memory.'],
          ['postmaster', 'The Postgres process that accepts connections and starts a backend for each.'],
        ] },
      ],
    },
    {
      type: 'task', id: 't-listen', kind: 'build', title: 'minipg --listen',
      focus: 'src/main.rs',
      blocks: [
        { code: rs`
// src/server/mod.rs
pub fn listen(port: u16, db: Database) -> Result<(), DbError>`, file: 'src/server/mod.rs' },
        { list: [
          '`minipg --listen <port> [dir]` runs a server on that port. Without `--listen`, minipg is the REPL as before.',
          '`listen` binds `127.0.0.1` and prints the port it got, in the words of a Postgres log line: `LOG:  listening on IPv4 address "127.0.0.1", port 54321`. With port 0, that line is how a test learns the port.',
          'For now, it accepts each connection and drops it at once.',
          'A port that is not a number is `DbError::InvalidInteger`.',
        ] },
        "Read `tests/server/mod.rs`. It is a small Postgres client written in Rust for the tests, so they need no psql. `Server::start()` runs `minipg --listen 0` and reads the port, and dropping the `Server` kills the process. Then read `tests/server_listen.rs`.",
      ],
      newHere: [
        { name: '`let args: Vec<String> = env::args().skip(1).collect();`',
          what: "`env::args()` gives the command-line words, as in part 7. `skip(1)` drops the first one, the program's own path. `collect` gathers the rest into a `Vec<String>`." },
        { name: '`args.first().map(String::as_str) == Some("--listen")`',
          what: '`first()` gives an `Option<&String>`, and `map(String::as_str)` turns it into an `Option<&str>`. You can pass a function\'s name where a closure is expected. Then it compares with `Some("--listen")`.' },
        { name: '`args.get(1).map_or("", String::as_str)`',
          what: '`map_or(default, f)` gives `f(value)` for `Some`, and `default` for `None`. A missing port becomes the empty text, which fails to parse.' },
        { name: '`u16`',
          what: '`u16` is an unsigned 16-bit integer, from 0 to 65535. A TCP port is exactly that size.' },
        { name: '`port.parse()` with `map_err`',
          what: '`parse` turns text into a number. The target type comes from where the result goes, and `listen` wants a `u16`. `map_err` swaps the parse error for minipg\'s own, as in part 4.' },
        { name: '`src/server/mod.rs` and `pub mod server;`',
          what: '`src/server/` is a module that is a folder, like `sql/` and `storage/`. Its main file is `mod.rs`.' },
        { name: '`TcpListener::bind(("127.0.0.1", port))`',
          what: '`bind` claims the port on this computer. A pair of an address and a port works as a socket address.' },
        { name: '`listener.local_addr()?.port()` and `listener.incoming()`',
          what: '`local_addr` says which address and port the listener got. `incoming()` is an endless iterator: each step waits for the next client and gives a `Result<TcpStream>`.' },
        { name: '`impl Drop for Server` in `tests/server/mod.rs`',
          what: '`impl Drop` holds code that runs when a `Server` goes out of scope, from lesson 1.6. Here it kills the minipg process.' },
        { name: '`Command`, `Stdio`, `env!`, channels and threads in `tests/server/mod.rs`',
          what: 'These are the same tools as the crash helpers in part 13. The helper starts `minipg --listen 0`, reads its first line on a second thread, and takes the port from the last word.' },
        { name: '`BufReader::new(stdout).read_line(&mut line)`',
          what: '`BufReader::new` wraps a reader with a buffer, as in lesson 1.15. `read_line` reads one line of text into `line`.' },
        { name: '`i32::from_be_bytes` and `saturating_sub` in the client',
          what: '`from_be_bytes` reads a number high byte first. `a.saturating_sub(b)` subtracts but stops at 0 instead of going below.' },
      ],
      tests: LISTEN_TESTS,
      solution: LISTEN,
      why: [
        { name: 'A `--listen` flag',
          what: '`minipg` without the flag is the REPL. With it, the same binary is a server.',
          why: 'A second program would mean a second `main` and build. With one binary, the tests can drive both modes.' },
        { name: '`u16` for the port',
          what: '`parse` into a `u16` refuses anything outside 0 to 65535.',
          why: 'The type does the range check for free, so `--listen 70000` fails like `--listen lots`.' },
        { name: 'A bad port is `InvalidInteger`',
          what: 'The error says `invalid input syntax for type integer: "lots"`.',
          why: "minipg already has this error, with Postgres's words for bad integer text. A new variant would say the same thing." },
        { name: 'A helper `open(dir: Option<&String>)`',
          what: 'Both modes pick a folder or memory the same way.',
          why: 'Writing the choice once keeps the two modes in step. It takes `Option<&String>` because that is what `args.get(i)` returns. `Option<&str>` would be more general, but needs a conversion at each call.' },
        { name: '`127.0.0.1` only',
          what: 'Only programs on this computer can connect.',
          why: 'minipg asks for no password, so other computers must not reach it. Postgres also listens on `localhost` by default (`listen_addresses`).' },
        { name: 'The port in a log line',
          what: 'minipg prints `LOG:  listening on IPv4 address "127.0.0.1", port 54321`.',
          why: 'With port 0 the OS picks the port, and this line is how the tests learn it. The words copy a real Postgres log.' },
        { name: '`drop(db)` after the loop',
          what: '`incoming()` never ends, so the lines after the loop do not run in practice.',
          why: '`db` is unused in this step, and Rust would warn about an unused parameter. `drop(db)` uses it until the next steps do.' },
        { name: 'A small client in Rust for the tests',
          what: '`tests/server/mod.rs` speaks the protocol with the standard library only.',
          why: 'The tests need no psql installed, and they can check every byte the server sends. Its `Drop` kills the server even when a test fails, so no stray process stays behind.' },
      ],
      hints: [
        "Collect the arguments into a `Vec<String>` with `env::args().skip(1).collect()`, then check whether the first is `--listen`.",
        "`port.parse()` can give a `u16` straight away. The type comes from `listen`'s parameter. A number over 65535 then fails too.",
        "`listener.local_addr()?.port()` is the port the OS gave you, which matters when you asked for 0.",
        { code: rs`
for stream in listener.incoming() {
    let _stream = stream?;
    // dropped here: the connection closes
}` },
        "A small `fn open(dir: Option<&String>) -> Result<Database, DbError>` keeps the folder-or-memory choice in one place for both modes.",
      ],
    },
    {
      type: 'read', id: 'messages', title: 'The protocol, byte by byte',
      blocks: [
        "Every message after the startup has the same shape: a type letter, a length, then the body. This is ReadyForQuery, which says the server waits for a query:",
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="ReadyForQuery as bytes: the letter Z, then the length 5 as four big-endian bytes 0 0 0 5, then one byte I for idle. The length counts itself and the body, but not the type byte. Below, a Query message: Q, length 14, then the text select 1 semicolon and a zero byte">
  <text x="10" y="20" class="t">ReadyForQuery</text>
  <rect x="10" y="30" width="60" height="40" class="hot"/><text x="40" y="55" text-anchor="middle" class="mono">Z</text>
  <rect x="70" y="30" width="200" height="40" class="lend"/><text x="170" y="55" text-anchor="middle" class="mono">00 00 00 05</text>
  <rect x="270" y="30" width="60" height="40" class="box"/><text x="300" y="55" text-anchor="middle" class="mono">I</text>
  <text x="10" y="88" class="lbl">type</text><text x="70" y="88" class="lbl">length, i32 big-endian</text><text x="270" y="88" class="lbl">body</text>
  <path class="arrow-b" d="M70 100 H330"/><text x="70" y="116" class="lbl blue">the length counts these 5 bytes: itself and the body</text>
  <text x="10" y="160" class="t">Query (from the client)</text>
  <rect x="10" y="170" width="60" height="40" class="hot"/><text x="40" y="195" text-anchor="middle" class="mono">Q</text>
  <rect x="70" y="170" width="200" height="40" class="lend"/><text x="170" y="195" text-anchor="middle" class="mono">00 00 00 0e</text>
  <rect x="270" y="170" width="180" height="40" class="box"/><text x="360" y="195" text-anchor="middle" class="mono">select 1;</text>
  <rect x="450" y="170" width="40" height="40" class="box"/><text x="470" y="195" text-anchor="middle" class="mono">00</text>
  <text x="270" y="228" class="lbl">the SQL text</text><text x="450" y="228" class="lbl">ends a string</text>
  <text x="10" y="250" class="lbl">4 + 9 + 1 = 14 = 0x0e</text>
</svg>`, caption: 'Strings end with a zero byte, as in C. Numbers are big-endian: the high byte first.' },
        "minipg's pages store numbers **little-endian** (low byte first). The network uses **big-endian**, also called network byte order. Rust has both: `to_be_bytes` and `from_be_bytes`.",
        { code: rs`
fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut bytes = vec![kind];
    bytes.extend_from_slice(&((body.len() + 4) as i32).to_be_bytes());
    bytes.extend_from_slice(body);
    bytes
}

fn main() {
    println!("{:?}", message(b'Z', b"I"));
    println!("{:?}", 5i32.to_le_bytes());
    println!("{:?}", 5i32.to_be_bytes());
}`, run: true },
        "`b'Z'` is the byte value of the letter Z, and `b\"I\"` the bytes of a text. `5i32` is the number 5 with the type `i32`. `vec![kind]` makes a `Vec` that starts with one byte.",
        { h: 'The startup' },
        "The first packet a client sends has a length but no type letter. It holds the protocol version 3.0 and the client's settings, as pairs of strings. Then the server answers with four kinds of message:",
        { svg: `<svg viewBox="0 0 640 330" role="img" aria-label="The startup between psql and minipg. psql sends SSLRequest; minipg answers N. psql sends StartupMessage with version 3.0, user and database. minipg answers AuthenticationOk R, six ParameterStatus S messages, BackendKeyData K, and ReadyForQuery Z with I. Then psql sends Query Q, and minipg answers RowDescription T, DataRow D, CommandComplete C, ReadyForQuery Z">
  <rect x="10" y="10" width="120" height="34" rx="3" class="box"/><text x="70" y="32" text-anchor="middle" class="t">psql</text>
  <rect x="510" y="10" width="120" height="34" rx="3" class="hot"/><text x="570" y="32" text-anchor="middle" class="t">minipg</text>
  <path class="ghost" d="M70 44 V320"/><path class="ghost" d="M570 44 V320"/>
  <path class="arrow" d="M70 66 H568"/><text x="90" y="60" class="mono">SSLRequest 80877103</text>
  <path class="arrow-o" d="M570 88 H72"/><text x="400" y="82" class="mono">N  (no encryption)</text>
  <path class="arrow" d="M70 118 H568"/><text x="90" y="112" class="mono">StartupMessage 3.0 user=you database=minipg</text>
  <path class="arrow-o" d="M570 140 H72"/><text x="330" y="134" class="mono">R  AuthenticationOk (0)</text>
  <path class="arrow-o" d="M570 162 H72"/><text x="330" y="156" class="mono">S  server_version 17.0 ...</text>
  <path class="arrow-o" d="M570 184 H72"/><text x="330" y="178" class="mono">K  BackendKeyData pid, key</text>
  <path class="arrow-o" d="M570 206 H72"/><text x="330" y="200" class="mono">Z  ReadyForQuery I</text>
  <path class="arrow" d="M70 236 H568"/><text x="90" y="230" class="mono">Q  select name from users;</text>
  <path class="arrow-o" d="M570 258 H72"/><text x="330" y="252" class="mono">T  RowDescription</text>
  <path class="arrow-o" d="M570 280 H72"/><text x="330" y="274" class="mono">D  DataRow alice</text>
  <path class="arrow-o" d="M570 302 H72"/><text x="330" y="296" class="mono">C  SELECT 1, then Z I</text>
</svg>`, caption: 'Black arrows are the client\'s messages, orange ones the server\'s. ReadyForQuery ends every answer.' },
        { list: [
          "**AuthenticationOk** (R) lets the client in. minipg asks for no password.",
          "**ParameterStatus** (S) tells the client a setting. psql reads `server_version` to know which features it may use.",
          "**BackendKeyData** (K) gives the process id and a secret key. A client sends them back on a new connection to cancel a running query.",
          "**ReadyForQuery** (Z) says the server waits. Its byte is `I` (idle), `T` (in a block) or `E` (in a failed block).",
        ] },
        "Before the StartupMessage, psql asks for encryption with an **SSLRequest**: a startup packet whose version field holds the code 80877103. The server answers one byte, `N` for no, and psql goes on in plain text.",
        { pg: "This is protocol version 3.0, used since Postgres 7.4 in 2003. The server side lives in `src/backend/libpq/pqcomm.c` and `src/backend/tcop/postgres.c`, where `PostgresMain` runs the loop that reads a message and answers it. The client side is the library `libpq`, which psql and most drivers use. Postgres 18 added protocol 3.2, with longer cancel keys. psql 18 still starts with 3.0, and minipg answers it." },
        { terms: [
          ['big-endian', 'The high byte first. The order of numbers on the network.'],
          ['startup packet', 'The first thing a client sends: a length and a body, with no type letter.'],
          ['ReadyForQuery', 'The message that ends every answer and says the transaction state.'],
        ] },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-be', q: 'What does this print?', wrap: true, code: rs`
let len: i32 = 300;
println!("{:?}", len.to_be_bytes());`, choices: ['`[0, 0, 1, 44]`', '`[44, 1, 0, 0]`', '`[1, 44, 0, 0]`'], answer: 0,
          explain: '300 is 0x012C. Big-endian puts the high byte first, so the bytes are 0, 0, 1 and 0x2C (44).' },
        { id: 'q-len', q: 'A ReadyForQuery message is `Z`, a length and one status byte. What is the length?', choices: ['5', '6', '1'], answer: 0,
          explain: 'The length counts its own 4 bytes and the body, but not the type letter: 4 + 1 = 5.' },
        { id: 'q-stream', q: 'A client writes two Query messages quickly. The server calls `read` once with a big buffer. What can it get?', choices: ['Both messages, or part of one, in a single read', 'Always exactly the first message', 'An error, because two messages were sent'], answer: 0,
          explain: 'TCP is a stream of bytes with no message edges. The length at the front of each message is how the reader knows where one ends.' },
        { id: 'q-z', q: 'A client sends `BEGIN;`. Which byte does the ReadyForQuery that follows carry?', choices: ['`T`', '`I`', '`E`'], answer: 0,
          explain: 'T means the session is inside a transaction block. psql shows it in its prompt as `minipg=*>`.' },
      ],
    },
    {
      type: 'task', id: 't-messages', kind: 'build', title: 'Messages as bytes',
      focus: 'src/server/protocol.rs',
      blocks: [
        { code: rs`
pub fn message(kind: u8, body: &[u8]) -> Vec<u8>
pub fn put_str(body: &mut Vec<u8>, text: &str)
pub fn authentication_ok() -> Vec<u8>
pub fn parameter_status(name: &str, value: &str) -> Vec<u8>
pub fn backend_key_data(process_id: i32, secret_key: i32) -> Vec<u8>
pub fn ready_for_query(state: TxState) -> Vec<u8>`, file: 'src/server/protocol.rs' },
        "Create `src/server/protocol.rs`, with `pub mod protocol;` in `server/mod.rs`. Each function builds one message from the startup diagram. `put_str` adds a string and its zero byte. Write the message shape in the file's top comment.",
        "Read `tests/protocol_messages.rs`.",
      ],
      newHere: [
        { name: '`pub mod protocol;` in `server/mod.rs`',
          what: '`pub mod protocol;` declares the submodule in `src/server/protocol.rs`. Other code reaches it as `server::protocol`.' },
        { name: "`b'Z'`",
          what: '`b\'Z\'` is 90, the `u8` value of the letter Z. A byte literal gives the value of one ASCII character.' },
        { name: '`vec![kind]` and `&[status]`',
          what: '`vec![kind]` is a `Vec` with one item. `&[status]` is a slice of a one-item array.' },
        { name: '`0i32.to_be_bytes()`',
          what: '`0i32` is the number 0 with the type `i32`, set by the suffix. `to_be_bytes` gives its 4 bytes high byte first, as the read section showed.' },
        { name: '`put_str(body: &mut Vec<u8>, text: &str)`',
          what: '`put_str` takes a mutable reference to a `Vec` and adds to it. The caller keeps the `Vec`.' },
        { name: '`b"user\\0\\0"` and `\\x00` in the tests',
          what: '`\\0` inside a byte string is the zero byte. `\\x00` writes a byte in hexadecimal, so `\\x00` is also zero.' },
      ],
      tests: MESSAGES_TESTS,
      solution: MESSAGES,
      why: [
        { name: 'One `message` helper for every message',
          what: 'Each message calls `message(kind, &body)`.',
          why: 'The length rule lives in one place: count the body and the length itself, and leave out the type byte. Each message function only builds its body.' },
        { name: '`body.len() + 4`',
          what: 'The length counts its own 4 bytes and the body.',
          why: "That is the protocol's rule. A reader that has read the type byte then knows how many bytes follow." },
        { name: '`i32` for the length',
          what: 'The protocol defines its numbers as signed 32-bit integers, Int32.',
          why: 'Using the same type as the spec keeps the bytes exact. The `as i32` is safe because no message is near 2 GB.' },
        { name: 'Functions return `Vec<u8>`',
          what: 'Each function builds bytes and returns them.',
          why: 'Pure functions can be tested byte by byte without a network. The server can also join several messages and send them in one write.' },
        { name: '`ready_for_query` takes a `TxState`',
          what: "The status byte comes from the session's state.",
          why: 'The `match` has no `_` arm. If `TxState` gains a variant, this code stops compiling until the new state has a byte.' },
        { name: 'A separate file for the bytes',
          what: '`protocol.rs` knows the message formats. `server/mod.rs` will hold the sockets and threads.',
          why: 'Each file has one job, as `page.rs` does for page bytes and `pager.rs` for files.' },
      ],
      hints: [
        "`message` is the function from the example above.",
        "AuthenticationOk is `R` with the body `0i32.to_be_bytes()`. The 0 means no password is needed.",
        "ParameterStatus is two strings: `put_str` the name, then the value, into one body.",
        { code: rs`
let status = match state {
    TxState::Idle => b'I',
    TxState::InBlock => b'T',
    TxState::Failed => b'E',
};
message(b'Z', &[status])` },
      ],
    },
    {
      type: 'task', id: 't-startup', kind: 'build', title: 'Read the startup packet',
      focus: 'src/server/protocol.rs',
      blocks: [
        { code: rs`
pub const PROTOCOL_3_0: i32 = 3 << 16;
pub const SSL_REQUEST: i32 = 80877103;
pub const GSSENC_REQUEST: i32 = 80877104;
pub const CANCEL_REQUEST: i32 = 80877102;

pub enum Startup { Encryption, Cancel, Params(Vec<(String, String)>) }

pub fn read_startup(stream: &mut impl Read) -> Result<Vec<u8>, DbError>
pub fn parse_startup(body: &[u8]) -> Result<Startup, DbError>
pub fn read_message(stream: &mut impl Read) -> Result<Option<(u8, Vec<u8>)>, DbError>`, file: 'src/server/protocol.rs' },
        { list: [
          '`read_startup` reads the length, then the rest. A length under 8 or over 10000 is `DbError::ProtocolViolation("invalid length of startup packet")`, a new error.',
          '`parse_startup` reads the first 4 bytes. SSL and GSS requests are `Encryption`, a cancel is `Cancel`. A major version of 3 gives `Params`: name and value strings, until an empty name.',
          'Any other version is refused with Postgres\'s words: `unsupported frontend protocol 2.0: server supports 3.0`.',
          '`read_message` reads a type byte, a length and the body. It returns `None` when the client hung up before the type byte.',
        ] },
        "`impl Read` takes anything readable: a `TcpStream` in the server, a byte slice in the tests. Read `tests/protocol_startup.rs`.",
      ],
      newHere: [
        { name: '`3 << 16`',
          what: '`3 << 16` shifts the bits of 3 sixteen places left, giving 196608 (`0x0003_0000`). The major version sits in the high 16 bits, the minor in the low 16.' },
        { name: '`pub enum Startup { Encryption, Cancel, Params(Vec<(String, String)>) }`',
          what: '`Startup` has three outcomes. `Params` carries a list of name and value pairs.' },
        { name: '`stream: &mut impl Read`',
          what: '`stream` is a mutable reference to any type that implements `Read`. You met `impl BufRead` the same way in part 5. Here it accepts a `TcpStream` or a byte slice.' },
        { name: '`read_exact(&mut buffer)`',
          what: '`read_exact` reads exactly as many bytes as the buffer holds, or fails. A plain `read` may return fewer.' },
        { name: '`!(8..=10_000).contains(&len)`',
          what: '`8..=10_000` is the range 8 up to and including 10000. `contains` checks a value against it. `!` flips the answer.' },
        { name: '`vec![0u8; n]`',
          what: '`vec![0u8; n]` is a `Vec` of `n` zero bytes, ready for `read_exact` to fill.' },
        { name: '`let Some(code) = body.get(0..4) else { return Err(...) };`',
          what: 'This let-else, as in part 4, takes the first 4 bytes, or leaves with an error when there are fewer.' },
        { name: '`SSL_REQUEST | GSSENC_REQUEST => ...` and `_ if code >> 16 == 3 => ...`',
          what: 'Constants work as patterns, and `|` allows either. The second arm has a guard: it matches any value whose high 16 bits are 3.' },
        { name: '`body[4..].split(|&b| b == 0)`',
          what: '`split` cuts a slice at every byte the closure accepts. Here it gives the pieces between zero bytes.' },
        { name: '`String::from_utf8_lossy(s).into_owned()`',
          what: '`from_utf8_lossy` turns bytes into text, replacing invalid UTF-8 with `�`. It returns a `Cow`, a type that either borrows or owns its text. `into_owned` makes it an owned `String`.' },
        { name: '`strings.next()` and `unwrap_or_default()`',
          what: "`next` takes the next item from an iterator by hand. `unwrap_or_default` gives the value inside `Some`, or the type's default for `None`. For a `String` that is the empty text." },
        { name: '`stream.read(&mut kind)? == 0`',
          what: '`read` returns how many bytes it read. 0 means the other side closed the stream.' },
        { name: '`&mut &bytes[..]` in the tests',
          what: 'A `&[u8]` implements `Read`: each read takes bytes from its front and moves it forward. `read_startup` needs `&mut` to that slice so it can move it.' },
      ],
      tests: STARTUP_TESTS,
      solution: STARTUP,
      why: [
        { name: 'An enum for what the client wants',
          what: '`parse_startup` returns `Encryption`, `Cancel` or `Params`.',
          why: 'The caller must handle each case, and `match` checks that it does. Three cases are clearer as names than as numbers.' },
        { name: 'Reading and parsing are separate',
          what: '`read_startup` needs a stream. `parse_startup` works on bytes.',
          why: 'The tests can parse any packet without a socket. The server joins the two in one line.' },
        { name: 'A length between 8 and 10000',
          what: "8 is the length field plus the 4-byte code. 10000 is Postgres's own limit for a startup packet.",
          why: "Without the upper limit, a client could send a huge length and make minipg allocate gigabytes. The words of the error are Postgres's." },
        { name: 'The check comes before `len as usize - 4`',
          what: 'A negative `i32` cast to `usize` becomes a huge number. A length under 4 would make the subtraction go below zero, which panics.',
          why: 'Checking the range first makes both operations safe.' },
        { name: '`from_utf8_lossy` for the settings',
          what: 'Invalid UTF-8 in a setting becomes `�` instead of an error.',
          why: 'minipg reads none of the settings, so a bad byte there should not end the connection. This is lenient, and Postgres checks them more strictly.' },
        { name: '`Option` from `read_message`',
          what: '`None` means the client hung up between two messages.',
          why: 'That is a normal end, because a client may close the connection without sending Terminate. A hang-up in the middle of a message is different. `read_exact` then fails, and that error goes up.' },
        { name: 'The type byte is read with `read`',
          what: 'At the end of the stream, `read` returns 0.',
          why: '`read_exact` would return an error there. The 0 lets the code tell "no more messages" apart from a broken one.' },
        { name: '`ProtocolViolation(String)` holds the whole message',
          what: 'Each protocol error has its own words.',
          why: 'One variant with the text covers all of them, and `Display` prints it as it is.' },
        { name: 'Only protocol 3',
          what: 'Any other major version is refused.',
          why: "Protocol 2 had different messages, and every client since 2003 speaks 3. The error text is Postgres's." },
      ],
      hints: [
        "`(8..=10_000).contains(&len)` checks the range. After it, `len as usize - 4` cannot go below zero.",
        "The major version is the high 16 bits (`code >> 16`), the minor the low 16 (`code & 0xFFFF`). A match arm with a guard handles it: `_ if code >> 16 == 3 => ...`.",
        "`body[4..].split(|&b| b == 0)` gives the strings between zero bytes. Take a name, stop if it is empty, else take its value.",
        { code: rs`
let mut kind = [0u8; 1];
if stream.read(&mut kind)? == 0 {
    return Ok(None); // the client hung up
}` },
      ],
    },
    {
      type: 'task', id: 't-handshake', kind: 'build', title: 'Let the client in',
      focus: 'src/server/mod.rs',
      blocks: [
        "Now the server speaks. `serve` takes one connection through the startup, then reads messages until the client sends Terminate (`X`) or hangs up.",
        { steps: [
          'Read a startup packet. For `Encryption`, write `N` and read the next one. For `Cancel`, close the connection.',
          'For `Params`, send AuthenticationOk, a ParameterStatus for each of the six `PARAMETERS`, BackendKeyData with `process::id()` and key 0, and ReadyForQuery `I`.',
          'Then loop on `read_message`. `X` ends the session. Ignore other messages for now.',
        ] },
        "Connections are still served one after another. Read `tests/server_handshake.rs`.",
      ],
      newHere: [
        { name: '`const PARAMETERS: [(&str, &str); 6]`',
          what: '`PARAMETERS` is a constant array of six pairs of text. Text in a constant lives for the whole program.' },
        { name: '`use protocol::Startup;`',
          what: 'This path starts at the current module, where `protocol` is the submodule of `server`.' },
        { name: '`process::id()`',
          what: '`process::id()` is the id the operating system gave this process, as a `u32`. `ps` shows the same number.' },
        { name: '`loop { match ... }` with `break` and `return Ok(false)`',
          what: '`loop` repeats until a `break` leaves it or a `return` leaves the function.' },
        { name: '`out.extend(protocol::parameter_status(name, value))`',
          what: '`extend` adds every byte of another `Vec` to the end of `out`.' },
        { name: '`for (name, value) in PARAMETERS`',
          what: 'This loop goes over the array by value and takes each pair apart.' },
        { name: '`fn handshake(...) -> Result<bool, DbError>`',
          what: '`handshake` returns `true` when the client is in, and `false` when it only came to cancel.' },
        { name: '`eprintln!("LOG:  {err}")`',
          what: '`eprintln!` prints to stderr, as in part 4. The server\'s normal output stays clean.' },
      ],
      tests: HANDSHAKE_TESTS,
      solution: HANDSHAKE,
      why: [
        { name: 'One `Vec`, one `write_all`',
          what: 'The whole answer to the startup is built in memory, then sent at once.',
          why: 'Each write is a system call and may become its own TCP packet. One write is cheaper, and the client gets the answer in one piece.' },
        { name: 'A loop for encryption requests',
          what: 'After `N`, the client sends its next startup packet on the same connection.',
          why: 'psql may ask for SSL and then for GSS encryption before it gives up. The loop answers `N` until the StartupMessage comes.' },
        { name: '`bool` from `handshake`',
          what: 'A cancel request ends the connection without a session.',
          why: 'Two outcomes fit in a `bool`. An enum would add a type for one caller.' },
        { name: 'The process id and the key 0',
          what: 'BackendKeyData must hold two numbers.',
          why: "minipg cannot cancel a query, so any key works. Postgres sends its backend's process id and a random secret. `as i32` keeps the same 32 bits." },
        { name: 'These six parameters',
          what: 'They are server_version, the two encodings, DateStyle, integer_datetimes and standard_conforming_strings.',
          why: 'psql reads them to decide how to talk to the server. The values copy a real Postgres 17. Postgres sends a few more, such as TimeZone and application_name.' },
        { name: 'A bad client logs and the server goes on',
          what: '`listen` prints the error of one connection and accepts the next.',
          why: 'One client that breaks the protocol must not stop the server for everyone.' },
        { name: '`serve` takes the stream by value',
          what: '`serve` owns the connection.',
          why: 'When `serve` returns, the stream is dropped and the connection closes. No code can forget to close it.' },
        { name: '`listen` passes `&mut db` to `serve`',
          what: 'Each connection borrows the database while it is served.',
          why: 'Clients are still served one after another, so one mutable borrow at a time is enough. A later step shares the database between threads.' },
      ],
      hints: [
        "The six parameters are server_version `17.0`, server_encoding and client_encoding `UTF8`, DateStyle `ISO, MDY`, integer_datetimes `on` and standard_conforming_strings `on`. A `const` array of pairs holds them.",
        "Build the whole answer into one `Vec<u8>`, then send it with one `write_all`.",
        { code: rs`
loop {
    match protocol::parse_startup(&protocol::read_startup(stream)?)? {
        Startup::Encryption => stream.write_all(b"N")?,
        Startup::Cancel => return Ok(false),
        Startup::Params(_) => break,
    }
}` },
        "An error from one client must not stop the server. In the accept loop, print it with `eprintln!(\"LOG:  {err}\")` and go on.",
      ],
    },
    {
      type: 'read', id: 'answers', title: 'Answering a query',
      blocks: [
        "psql sends `select id, name from users;` as one Query message. minipg answers with four messages:",
        { svg: `<svg viewBox="0 0 640 300" role="img" aria-label="The answer to select id, name from users with one row. RowDescription T: 2 columns, then for id the name, table oid 0, column number 0, type oid 23 int4, size 4, modifier -1, format 0, and for name the type oid 1043 varchar with size -1. DataRow D: 2 values, length 1 then the text 1, length 5 then alice. CommandComplete C: SELECT 1. ReadyForQuery Z: I">
  <rect x="10" y="20" width="40" height="34" class="hot"/><text x="30" y="42" text-anchor="middle" class="mono">T</text>
  <rect x="50" y="20" width="40" height="34" class="lend"/><text x="70" y="42" text-anchor="middle" class="mono">2</text>
  <rect x="90" y="20" width="270" height="34" class="box"/><text x="100" y="42" class="mono">id\\0  0  0  23  4  -1  0</text>
  <rect x="360" y="20" width="270" height="34" class="box"/><text x="370" y="42" class="mono">name\\0  0  0  1043  -1  -1  0</text>
  <text x="90" y="72" class="lbl">name, table oid, column no, type oid, type size, modifier, format (0 = text)</text>
  <rect x="10" y="100" width="40" height="34" class="hot"/><text x="30" y="122" text-anchor="middle" class="mono">D</text>
  <rect x="50" y="100" width="40" height="34" class="lend"/><text x="70" y="122" text-anchor="middle" class="mono">2</text>
  <rect x="90" y="100" width="40" height="34" class="lend"/><text x="110" y="122" text-anchor="middle" class="mono">1</text>
  <rect x="130" y="100" width="40" height="34" class="box"/><text x="150" y="122" text-anchor="middle" class="mono">1</text>
  <rect x="170" y="100" width="40" height="34" class="lend"/><text x="190" y="122" text-anchor="middle" class="mono">5</text>
  <rect x="210" y="100" width="100" height="34" class="box"/><text x="260" y="122" text-anchor="middle" class="mono">alice</text>
  <text x="90" y="152" class="lbl">each value is its length in bytes (i32), then the value as text. -1 would be NULL</text>
  <rect x="10" y="180" width="40" height="34" class="hot"/><text x="30" y="202" text-anchor="middle" class="mono">C</text>
  <rect x="50" y="180" width="160" height="34" class="box"/><text x="60" y="202" class="mono">SELECT 1\\0</text>
  <text x="230" y="202" class="lbl">the command tag: what happened, and to how many rows</text>
  <rect x="10" y="240" width="40" height="34" class="hot"/><text x="30" y="262" text-anchor="middle" class="mono">Z</text>
  <rect x="50" y="240" width="40" height="34" class="box"/><text x="70" y="262" text-anchor="middle" class="mono">I</text>
  <text x="110" y="262" class="lbl">ready for the next query</text>
</svg>`, caption: 'Each message also has its length after the letter, left out here. Counts are i16, other numbers i32.' },
        "Every value travels as text, even the integer: `1` is one byte, the character `1`. The type oid in RowDescription tells psql it was an integer, so psql aligns it to the right. The oids are the ones in minipg's catalog: 23 is int4, 1043 is varchar.",
        "A statement without rows gets only CommandComplete. Its **command tag** is what psql prints: `CREATE TABLE`, `INSERT 0 1`, `BEGIN`. In `INSERT 0 1`, the 0 is an old field for a row oid, and the 1 is the count.",
        { h: 'Errors' },
        "An error is an ErrorResponse (`E`): a list of fields, each a code letter and a string, ended by a zero byte. psql builds its whole error text from them:",
        { terminal: "minipg=> selec * from users;\nERROR:  syntax error at or near \"selec\"\nLINE 1: selec * from users;\n        ^" },
        { table: { head: ['field', 'meaning', 'here'], rows: [
          ['`S`', 'severity', '`ERROR`'],
          ['`C`', 'SQLSTATE, a five-character error code', '`42601` (syntax error)'],
          ['`M`', 'the message', '`syntax error at or near "selec"`'],
          ['`P`', 'position: characters into the query, from 1', '`1`'],
        ] } },
        "psql draws the `LINE 1:` and the caret from `P` alone. minipg also sends `V` (the severity again, never translated) and `D` (a detail line).",
        "A **SQLSTATE** names the kind of error for programs. Its first two characters are the class: `23` for constraint errors, `42` for errors in the statement, `22` for bad data. A program can retry on `40001` or report a duplicate on `23505` without reading the message.",
        { pg: "Postgres lists every SQLSTATE in `src/backend/utils/errcodes.txt`, and its docs have the table as appendix A. A backend raises an error with `ereport(ERROR, errcode(ERRCODE_UNIQUE_VIOLATION), errmsg(...))`. Then `send_message_to_frontend` in `elog.c` writes the fields. Postgres sends a few more than minipg, such as `F`, `L` and `R`: the source file, line and function that raised the error." },
      ],
    },
    {
      type: 'task', id: 't-rows', kind: 'build', title: 'Rows as messages',
      focus: 'src/server/protocol.rs',
      blocks: [
        { code: rs`
pub fn row_description(columns: &[String], rows: &[Row]) -> Vec<u8>
pub fn data_row(row: &Row) -> Vec<u8>`, file: 'src/server/protocol.rs' },
        "Build the T and D messages from the diagram. minipg's result keeps no column types, so `row_description` looks at the first row. An integer value makes the column int4 (23, size 4). Anything else, or no row at all, is varchar (1043, size -1).",
        "Read `tests/protocol_rows.rs`.",
      ],
      newHere: [
        { name: '`i16`',
          what: '`i16` is a signed 16-bit integer, from -32768 to 32767. The protocol sends counts and some sizes as Int16.' },
        { name: '`(columns.len() as i16).to_be_bytes().to_vec()`',
          what: 'This converts the count to `i16`, takes its 2 bytes high byte first, and makes a `Vec` from them to start the body.' },
        { name: '`rows.first().and_then(|row| row.get(i))`',
          what: '`and_then` chains steps that each return an `Option`: the first row, then its value `i`. Any `None` makes the whole result `None`.' },
        { name: '`Some(Value::Integer(_)) => ...`',
          what: 'This is a pattern inside a pattern: `Some` holding an `Integer` with any number.' },
        { name: '`(-1i32).to_be_bytes()`',
          what: 'The parentheses in `(-1i32)` make the minus apply to the number before the method call.' },
        { name: '`for value in row` and `n.to_string()`',
          what: 'A `Row` is a `Vec<Value>`, so the loop gives each `&Value`. `to_string` writes a number as text.' },
      ],
      tests: ROWS_TESTS,
      solution: ROWS,
      why: [
        { name: 'The column type comes from the first row',
          what: '`QueryResult::Rows` holds names and values, but no types.',
          why: 'Every value of a minipg column has the same type, so one row is enough. With no rows, minipg says varchar. psql uses the type only to align the column, so a wrong guess there is harmless.' },
        { name: 'Every value as text',
          what: '`1` travels as the one byte `1`, and the format code is 0.',
          why: 'The simple query protocol always sends text. The binary format belongs to the extended protocol, which minipg does not speak.' },
        { name: 'Table oid 0 and column number 0',
          what: 'The protocol allows 0 for both.',
          why: '0 means the column does not come straight from a table. minipg skips that detail.' },
        { name: 'Size 4, size -1 and modifier -1',
          what: "An int4 is always 4 bytes. A varchar's size varies, which -1 says. The modifier -1 means none.",
          why: 'These are Postgres\'s values. Postgres would send `varchar(32)`\'s length as the modifier, and minipg leaves it out.' },
        { name: 'A DataRow length counts bytes',
          what: '`é` is one character and two bytes. `text.len()` counts bytes.',
          why: 'The length tells the reader how many bytes to read. Counting characters with `chars().count()` would cut the value short.' },
        { name: '`text.clone()` for a text value',
          what: 'Both arms of the `match` must give the same type, a `String`.',
          why: 'An integer needs a new `String` from `to_string`, so the text arm clones to match. The copy costs a few bytes per value.' },
        { name: 'No NULL',
          what: 'The length -1 would mean NULL.',
          why: 'minipg has no NULL values yet, so `data_row` never sends -1.' },
      ],
      hints: [
        "The counts are `i16`: `(columns.len() as i16).to_be_bytes().to_vec()` starts each body.",
        "`catalog::INT4_TYPE` and `catalog::VARCHAR_TYPE` hold the oids. Cast them to `i32` for the message.",
        { code: rs`
fn column_type(rows: &[Row], i: usize) -> (i32, i16) {
    match rows.first().and_then(|row| row.get(i)) {
        Some(Value::Integer(_)) => (catalog::INT4_TYPE as i32, 4),
        _ => (catalog::VARCHAR_TYPE as i32, -1),
    }
}` },
        "A value's length counts bytes: `é` takes two. Use `text.len()`, which counts bytes, and not `chars().count()`.",
      ],
    },
    {
      type: 'task', id: 't-complete', kind: 'build', title: 'Command tags',
      focus: 'src/server/protocol.rs',
      blocks: [
        { code: rs`
pub fn command_complete(tag: &str) -> Vec<u8>
pub fn empty_query_response() -> Vec<u8>
pub fn command_tag(result: &QueryResult) -> String
pub fn result_messages(result: &QueryResult) -> Vec<u8>`, file: 'src/server/protocol.rs' },
        { list: [
          '`command_tag` writes the tag Postgres writes for each `QueryResult`: `CREATE TABLE`, `INSERT 0 1`, `SELECT 2` (the row count), `BEGIN`, `COMMIT` and `ROLLBACK`.',
          '`result_messages` answers one statement. Rows get T, a D for each row, then C. Every other result gets only C.',
          '`empty_query_response` is the message `I` with an empty body, for a query with no statement in it.',
        ] },
        "EXPLAIN returns rows, so its tag is `SELECT n`. Postgres's tag there is `EXPLAIN`, and psql prints neither. Read `tests/protocol_complete.rs`.",
      ],
      newHere: [
        { name: '`QueryResult::Rows { rows, .. }`',
          what: 'This pattern matches the `Rows` variant, takes the field `rows`, and skips the others with `..`.' },
        { name: '`format!("SELECT {}", rows.len())`',
          what: 'This builds a `String` with the row count in it.' },
        { name: '`if let QueryResult::Rows { columns, rows } = result`',
          what: 'This `if let` runs the block only for a result with rows, with both fields available inside.' },
        { name: '`command_complete(&command_tag(result))`',
          what: '`command_tag` returns a `String`. `&` on it gives a `&String`, which Rust turns into the `&str` the function wants. This is called **deref coercion**.' },
      ],
      tests: COMPLETE_TESTS,
      solution: COMPLETE,
      why: [
        { name: '`command_tag` returns a `String`',
          what: 'Most tags are fixed text, but `SELECT 2` is built at run time.',
          why: "A `&'static str` cannot hold a number made while the program runs. One return type for all arms means a `String`." },
        { name: 'A `match` with no `_` arm',
          what: 'Every variant of `QueryResult` has its own arm.',
          why: 'A new result type added later will not compile until it has a tag.' },
        { name: '`INSERT 0 1`, always',
          what: '`QueryResult::Inserted` holds no count.',
          why: 'The tag matches what the REPL prints. The 0 is an old field for a row oid, which Postgres still sends as 0.' },
        { name: 'EXPLAIN answers `SELECT n`',
          what: 'EXPLAIN returns rows, and `QueryResult` cannot tell it apart from a select.',
          why: "Postgres's tag is `EXPLAIN`, but psql prints neither. Adding a variant for it would cost more than it shows." },
        { name: '`result_messages` builds the whole answer to one statement',
          what: 'Rows get T, a D per row, then C. Everything else gets C.',
          why: 'The server only calls this one function per statement, and the tests can check the bytes without a network.' },
      ],
      hints: [
        "`command_complete` is `put_str` of the tag into a body, then `message(b'C', ..)`.",
        "A `match` on `result` covers the six variants. `QueryResult::Rows { rows, .. }` ignores the columns.",
        { code: rs`
let mut out = Vec::new();
if let QueryResult::Rows { columns, rows } = result {
    // T, then a D per row
}
out.extend(command_complete(&command_tag(result)));
out` },
      ],
    },
    {
      type: 'task', id: 't-sqlstate', kind: 'build', title: 'A SQLSTATE for every error',
      focus: 'src/error.rs',
      blocks: [
        { code: rs`
impl DbError {
    pub fn sqlstate(&self) -> &'static str
}`, file: 'src/error.rs' },
        "Give each error the code Postgres uses for the same mistake:",
        { table: { head: ['errors', 'code', 'Postgres name'], rows: [
          ['syntax errors, too many values', '`42601`', 'syntax_error'],
          ['`InvalidInteger`', '`22P02`', 'invalid_text_representation'],
          ['`ValueTooLong`', '`22001`', 'string_data_right_truncation'],
          ['`DuplicateKey`, `UniqueViolation`', '`23505`', 'unique_violation'],
          ['`NotNull`', '`23502`', 'not_null_violation'],
          ['undefined table, column', '`42P01`, `42703`', 'undefined_table, undefined_column'],
          ['`DatatypeMismatch`', '`42804`', 'datatype_mismatch'],
          ['duplicate table, column', '`42P07`, `42701`', 'duplicate_table, duplicate_column'],
          ['`InvalidTableDefinition`', '`42P16`', 'invalid_table_definition'],
          ['`FeatureNotSupported`', '`0A000`', 'feature_not_supported'],
          ['`InFailedTransaction`', '`25P02`', 'in_failed_sql_transaction'],
          ['`Io`, `Corrupt`, `NoFreeBuffer`', '`58030`, `XX001`, `53000`', 'io_error, data_corrupted, insufficient_resources'],
          ['`ProtocolViolation`', '`08P01`', 'protocol_violation'],
        ] } },
        "Read `tests/error_sqlstate.rs`.",
      ],
      newHere: [
        { name: "`impl DbError { pub fn sqlstate(&self) -> &'static str }`",
          what: '`sqlstate` is a method on the error enum. `&\'static str` is text that lives for the whole program, like every string literal. Lesson 1.7 explains `\'static`.' },
        { name: '`match self { DbError::SyntaxError { .. } | DbError::UnexpectedEnd { .. } => ... }`',
          what: '`self` is a `&DbError`. `|` lets several variants share an arm. `{ .. }` and `(_)` match a variant whatever its data.' },
        { name: '`for err in errors` and `{err:?}` in the tests',
          what: 'This loop goes over an array of errors by value. `{err:?}` prints the variable with `Debug`.' },
      ],
      tests: SQLSTATE_TESTS,
      solution: SQLSTATE,
      why: [
        { name: '`sqlstate` returns a `&\'static str`',
          what: 'Every code is a literal stored in the program.',
          why: 'Returning a reference to it costs nothing. A `String` would copy five bytes to the heap each time.' },
        { name: 'No `_ =>` arm',
          what: 'Every variant is listed.',
          why: 'When a new error variant appears, the compiler stops until it has a code. A `_` arm would quietly give it a wrong one.' },
        { name: 'A method in `error.rs`',
          what: 'The code belongs to the error, next to its message.',
          why: 'The server needs it now, and any other front end can use it later. The error enum is the one place that knows every variant.' },
        { name: "Postgres's codes",
          what: "Each code comes from Postgres's `errcodes.txt`.",
          why: 'Drivers and programs act on these codes. A program that retries on `40001` or reports a duplicate on `23505` then works with minipg too.' },
        { name: 'Our choice for `NoFreeBuffer`',
          what: 'minipg gives it `53000`, insufficient_resources.',
          why: "The block ran out of buffer frames, and that class fits. Postgres raises this message as an internal error, `XX000`. So this code is minipg's choice." },
      ],
      hints: [
        "`&'static str` is a string that lives for the whole program, like any string literal. Each arm returns a literal.",
        "Arms can share a code with `|`: `DbError::DuplicateKey(_) | DbError::UniqueViolation { .. } => \"23505\"`.",
        "Write the arms without a `_ =>` at the end. Then a new error variant added later will not compile until it has a code.",
        "Syntax errors are three variants: `SyntaxError`, `UnexpectedEnd` and `UnterminatedString`. All three are `42601`.",
      ],
    },
    {
      type: 'task', id: 't-error', kind: 'build', title: 'ErrorResponse',
      focus: 'src/server/protocol.rs',
      blocks: [
        { code: rs`
pub fn error_response(err: &DbError, position: Option<usize>) -> Vec<u8>
pub fn char_position(sql: &str, byte: usize) -> usize`, file: 'src/server/protocol.rs' },
        { list: [
          'The fields are `S` and `V` (`ERROR`), `C` (the SQLSTATE), `M`, an optional `D`, and an optional `P`, then a zero byte.',
          'Some messages already hold a second line, `\\nDETAIL:  ...`, the way the REPL prints them. Split there: the first part is `M`, the rest is `D`.',
          '`char_position` turns a byte offset into the `P` value: the number of characters before it, plus one.',
        ] },
        "Read `tests/protocol_error.rs`.",
      ],
      newHere: [
        { name: '`text.split_once("\\nDETAIL:  ")`',
          what: '`split_once` splits the text at the first place the pattern appears. It returns `Some((before, after))`, or `None` when the pattern is missing.' },
        { name: '`let (text, detail) = match ... { ... None => (text.as_str(), None) };`',
          what: 'A new `text` **shadows** the old one, so the name now means the `&str` part. The old `String` still exists until the end of the function, and the new `text` borrows from it.' },
        { name: "`for (code, value) in [(b'S', \"ERROR\"), ...]`",
          what: 'This loops over an array literal of pairs, each a byte and a text.' },
        { name: '`position: Option<usize>` and `position.to_string()`',
          what: '`position` may be missing. When it is there, `to_string` writes it as decimal text.' },
        { name: '`sql[..byte].chars().count() + 1`',
          what: 'This takes the text before the byte offset, counts its characters, and adds 1.' },
        { name: '`bytes.last()` and `Some(&0)` in the tests',
          what: '`last` gives a reference to the last item, so the test compares it with `Some(&0)`.' },
      ],
      tests: ERROR_TESTS,
      solution: ERROR,
      why: [
        { name: 'The detail comes from the `Display` text',
          what: 'The detail already lives in the message after `\\nDETAIL:  `, the way the REPL prints it.',
          why: 'A separate `detail` method would give the text a second source. The cost of one split is that the server depends on that exact separator.' },
        { name: 'S and V both say `ERROR`',
          what: '`S` is the severity, which a server may translate. `V` is the same, never translated.',
          why: 'Clients that read `V` work in any language. Postgres has sent both since 9.6.' },
        { name: 'The order S, V, C, M, D, P',
          what: 'Postgres writes the fields in this order.',
          why: 'psql does not care about the order, but the tests check it, and matching Postgres makes the bytes easy to compare.' },
        { name: 'The position comes in as an argument',
          what: '`error_response` does not call `err.position()` itself.',
          why: 'Turning a byte offset into a character count needs the query text, and a query with several statements also needs an offset. The caller has both.' },
        { name: 'Characters, counted from 1',
          what: "minipg's lexer counts bytes from 0. `P` counts characters from 1.",
          why: 'psql uses `P` to draw the caret under the right character, so it must count characters. `sql[..byte]` would panic in the middle of a character, but lexer positions always fall between characters.' },
      ],
      hints: [
        "`text.split_once(\"\\nDETAIL:  \")` returns `Some((message, detail))` when the line is there.",
        "Each field is a code byte, then `put_str` of its value.",
        { code: rs`
for (code, value) in [(b'S', "ERROR"), (b'V', "ERROR"), (b'C', err.sqlstate()), (b'M', text)] {
    body.push(code);
    put_str(&mut body, value);
}` },
        "`sql[..byte].chars().count() + 1`. In `'éé' x`, byte 7 is the `x`, but it is character 6.",
      ],
    },
    {
      type: 'task', id: 't-query', kind: 'build', title: 'Answer a Query',
      focus: 'src/server/mod.rs',
      blocks: [
        "Now `serve` runs SQL. For a `Q` message, take the text without its zero byte and pass it to a new `fn simple_query(sql: &str, db: &mut Database) -> Vec<u8>`. It runs the text with `exec::execute_sql` and returns the answer: the result's messages, or an ErrorResponse, then ReadyForQuery with the database's state.",
        { list: [
          "An error with a place gets `P`: `err.position()` is a byte offset into the text, and `char_position` turns it into characters.",
          "A message other than `Q` or `X` ends the connection with `ProtocolViolation(\"invalid frontend message type 80\")` (the byte as a number).",
          "`listen` passes the database to `serve`, which takes `&mut Database`.",
        ] },
        "Read `tests/server_query.rs`. Then try the real psql, if you have it. Start a server in one terminal and connect from another:",
        { terminal: "$ cargo run -- --listen 5433 mydb\nLOG:  listening on IPv4 address \"127.0.0.1\", port 5433\n\n$ psql -h localhost -p 5433 -d minipg\npsql (18.2, server 17.0)\nType \"help\" for help.\n\nminipg=> insert into users values (1, 'alice', 'alice@example.com');\nINSERT 0 1\nminipg=> select id, name from users;\n id | name\n----+-------\n  1 | alice\n(1 row)" },
      ],
      newHere: [
        { name: "`match kind { b'Q' => ..., b'X' => break, _ => return Err(...) }`",
          what: 'Byte literals work as patterns. `break` leaves the `while let` loop.' },
        { name: '`body.strip_suffix(&[0]).unwrap_or(&body)`',
          what: '`strip_suffix` returns the slice without its last zero byte, or `None` when it does not end with one. `unwrap_or` then keeps the whole body.' },
        { name: '`err.position().map(|byte| ...)`',
          what: '`map` on an `Option` changes the value inside `Some` and leaves `None` alone.' },
        { name: '`format!("... type {kind}")` with a `u8`',
          what: '`{kind}` prints a `u8` as a number, so `P` prints as `80`.' },
        { name: '`fn simple_query(sql: &str, db: &mut Database) -> Vec<u8>`',
          what: '`simple_query` returns the bytes of the answer, and no `Result`.' },
        { name: 'A block `{ ... }` in the last test',
          what: 'The server lives only inside the braces, so it is dropped and killed at the `}`.' },
      ],
      tests: QUERY_TESTS,
      solution: QUERY,
      why: [
        { name: '`simple_query` returns bytes, errors included',
          what: 'A SQL error becomes an ErrorResponse inside the answer.',
          why: 'A wrong query is a normal answer, and the session goes on. Only a broken connection ends it, and that error comes from `write_all`.' },
        { name: '`strip_suffix` with `unwrap_or`',
          what: 'The zero byte ends the text, and the text is everything before it.',
          why: 'A client that forgets the zero still gets its query run. Being lenient here costs nothing.' },
        { name: '`from_utf8_lossy` for the SQL',
          what: 'Invalid UTF-8 becomes `�`, and the parser then reports a syntax error.',
          why: "The client gets an ordinary error message. Postgres refuses such bytes with its own error, `22021`. minipg's way is simpler." },
        { name: 'An unknown message ends the connection',
          what: 'A type other than `Q` or `X` returns `ProtocolViolation`.',
          why: 'After an unknown message, minipg cannot know what the client expects. Postgres also closes the connection with `invalid frontend message type`, but first sends the error to the client. minipg only logs it.' },
        { name: "`exec::execute_sql`, the REPL's function",
          what: 'The server runs SQL the same way the REPL does.',
          why: 'Both front ends then share one set of transaction rules: autocommit, blocks and failed blocks.' },
        { name: 'ReadyForQuery from `db.state()`',
          what: 'The status byte follows the database.',
          why: 'psql shows it in the prompt: `=>` when idle, `=*>` in a block, `=!>` in a failed block.' },
      ],
      hints: [
        "`body.strip_suffix(&[0]).unwrap_or(&body)` drops the zero byte. `String::from_utf8_lossy(..).into_owned()` makes a `String`.",
        { code: rs`
let mut answer = match exec::execute_sql(&sql, db) {
    Ok(result) => protocol::result_messages(&result),
    Err(err) => {
        let position = err.position().map(|byte| protocol::char_position(&sql, byte));
        protocol::error_response(&err, position)
    }
};
answer.extend(protocol::ready_for_query(db.state()));` },
        "psql's prompt uses the ReadyForQuery byte: after `BEGIN` it shows `minipg=*>`, and in a failed block `minipg=!>`.",
        "psql commands such as `\\dt` send queries on Postgres's own catalog tables (`pg_catalog.pg_class` with joins). minipg answers them with an error, which is fine.",
      ],
    },
    {
      type: 'task', id: 't-multi', kind: 'build', title: 'Several statements in one query',
      focus: 'src/server/mod.rs',
      blocks: [
        "A Query can hold several statements: `psql -c \"insert ...; select ...\"` sends them as one text. Postgres answers each in turn and ends with one ReadyForQuery. Postgres also runs them as one transaction, so an error undoes the earlier ones. minipg commits each statement on its own, which is simpler.",
        { list: [
          'Split the text with `lexer::statement_end`, the function the REPL uses to find the end of a statement.',
          'Answer each statement. After an error, skip the rest.',
          'A text with no statement (only spaces and semicolons) gets EmptyQueryResponse.',
          '`P` counts from the start of the whole text, so add the statement\'s offset before calling `char_position`.',
        ] },
        "All of this happens inside `simple_query`. Read `tests/server_multi.rs`.",
      ],
      newHere: [
        { name: '`lexer::statement_end(&sql[start..])`',
          what: '`statement_end` is the function from part 11. It gives the byte index of the `;` that ends the first statement, or `None`.' },
        { name: '`.map_or(sql.len(), |i| start + i + 1)`',
          what: 'With no `;`, the statement runs to the end of the text. Otherwise it ends right after the `;`, counted from the start of the whole text.' },
        { name: "`statement.trim().trim_end_matches(';').trim().is_empty()`",
          what: 'This removes spaces at both ends, then semicolons at the end, then spaces again. Nothing left means the piece holds no statement.' },
        { name: '`continue` and `break`',
          what: '`continue` jumps to the next round of the loop. `break` leaves the loop.' },
      ],
      tests: MULTI_TESTS,
      solution: MULTI,
      why: [
        { name: 'The lexer finds where statements end',
          what: '`statement_end` knows about quotes.',
          why: '`INSERT ... VALUES (\'a;b\')` holds a `;` inside a string. A plain `split(\';\')` would cut it in two.' },
        { name: '`offset` is saved before `start` moves on',
          what: '`start` moves to the next statement before this one runs.',
          why: "An error's position counts from the start of its statement. `P` must count from the start of the whole text, so the code adds the statement's offset." },
        { name: 'An error skips the rest',
          what: 'After an ErrorResponse, the loop stops.',
          why: "This is Postgres's rule: the statements after an error do not run." },
        { name: 'Each statement commits on its own',
          what: 'In minipg, the first INSERT stays when a later statement fails.',
          why: "Postgres runs all the statements of one Query as one implicit transaction, so an error undoes the earlier ones too. minipg reuses its autocommit rule instead. This is a simplification, and the test `an_error_skips_the_statements_after_it` checks minipg's behaviour." },
        { name: 'A flag for the empty query',
          what: '`empty` stays true when no piece held a statement.',
          why: 'Only a text with no statement at all gets EmptyQueryResponse. A stray `;` between two statements is ignored.' },
        { name: 'One ReadyForQuery at the end',
          what: 'It comes after the last answer.',
          why: 'The client waits for it before it sends the next query, so it must come once per Query.' },
      ],
      hints: [
        "`statement_end(text)` returns the byte index of the `;` that ends the first statement, or `None`. With `None`, the statement runs to the end of the text.",
        { code: rs`
let mut start = 0;
while start < sql.len() {
    let end = lexer::statement_end(&sql[start..]).map_or(sql.len(), |i| start + i + 1);
    let statement = &sql[start..end];
    // ... run it; on an error, break
    start = end;
}` },
        "Keep the statement's `start` in a variable before moving `start` on. The error position is `start + byte` in the whole text.",
        "A statement that trims to nothing after removing `;` is skipped, and does not count as a statement.",
      ],
    },
    {
      type: 'read', id: 'threads', title: 'Many clients, one database',
      blocks: [
        "So far a second client waits until the first one leaves. To serve both, each connection gets its own thread. But every thread needs the same `Database`, and two threads changing one page at once would break it. Rust refuses to compile that:",
        { code: rs`
use std::thread;

fn main() {
    let mut count = 0;
    let a = thread::spawn(|| count += 1);
    count += 1;
    a.join().unwrap();
}`, run: true, expect: 'compile-error' },
        "The compiler says the closure may outlive `count`. Even with `move`, each thread would change its own copy. The fix has two parts:",
        { code: rs`
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let count = Arc::new(Mutex::new(0));
    let mut handles = Vec::new();
    for _ in 0..4 {
        let count = Arc::clone(&count);
        handles.push(thread::spawn(move || {
            for _ in 0..1000 {
                *count.lock().unwrap() += 1;
            }
        }));
    }
    for handle in handles {
        handle.join().unwrap();
    }
    println!("{}", count.lock().unwrap());
}`, run: true },
        "`*count.lock().unwrap() += 1` locks, opens the `Result` that `lock` returns, and adds 1 through the guard with `*`. The guard is dropped at the end of that line, so each thread holds the lock only for one addition. `unwrap` is fine in a short example. minipg returns an error instead.",
        { list: [
          "**`Arc`** (atomically reference-counted) lets several threads own one value. `Arc::clone` makes another pointer to the same value. The value is freed when the last pointer goes.",
          "**`Mutex`** (mutual exclusion) lets one thread at a time reach the value. `lock()` waits until no other thread holds it, then returns a **guard**. The guard derefs to the value, and dropping it unlocks.",
        ] },
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Three connection threads point to one Arc. The Arc holds a Mutex around the Database. Thread 1 holds the guard and runs a statement on the database. Threads 2 and 3 wait in lock until the guard is dropped">
  <rect x="10" y="20" width="160" height="40" rx="3" class="hot"/><text x="22" y="45" class="t">thread 1</text><text x="160" y="45" text-anchor="end" class="lbl">holds the guard</text>
  <rect x="10" y="80" width="160" height="40" rx="3" class="box"/><text x="22" y="105" class="t">thread 2</text><text x="160" y="105" text-anchor="end" class="lbl">waits in lock()</text>
  <rect x="10" y="140" width="160" height="40" rx="3" class="box"/><text x="22" y="165" class="t">thread 3</text><text x="160" y="165" text-anchor="end" class="lbl">waits in lock()</text>
  <path class="arrow-o" d="M170 40 H318"/><path class="arrow-b" d="M170 100 H318"/><path class="arrow-b" d="M170 160 H318"/>
  <rect x="320" y="20" width="310" height="170" rx="3" class="frame"/><text x="332" y="40" class="lbl">Arc: one heap value, three owners</text>
  <rect x="340" y="55" width="270" height="120" rx="3" class="lend"/><text x="352" y="76" class="mono">Mutex</text>
  <rect x="360" y="90" width="230" height="70" rx="3" class="box"/><text x="372" y="122" class="mono">Database</text><text x="372" y="142" class="lbl">pools, catalog, wal</text>
  <text x="10" y="220" class="lbl">thread 1 runs its statement, drops the guard, and one waiting thread gets the lock.</text>
  <text x="10" y="238" class="lbl">The four counting threads above end at exactly 4000 for the same reason.</text>
</svg>`, caption: 'The lock makes the threads take turns. Each statement sees the database as the last statement left it.' },
        "Rust enforces this through two traits. A type is **`Send`** if it may move to another thread, and **`Sync`** if threads may share references to it. `thread::spawn` accepts only a `Send` closure, and `Arc<Mutex<T>>` is `Send` and `Sync` whenever `T` is `Send`.",
        { mem: "A `Mutex` is a small flag in memory plus a queue of waiting threads, managed with help from the OS. `Arc` keeps a counter next to the value, which each clone adds 1 to and each drop takes 1 from. The counter changes with **atomic** CPU instructions, so two threads can change it at the same moment safely.", title: 'What Arc and Mutex are in memory' },
        { h: 'A transaction holds the lock' },
        "One statement at a time keeps pages safe. Transaction blocks need more. If client A runs `BEGIN; INSERT ...` and client B then runs `COMMIT`, B would commit A's half-done work. Its pages are dirty in the shared pools, and `commit` writes them all.",
        "So a client keeps the guard from BEGIN until COMMIT or ROLLBACK. Other clients wait in `lock()` until then. Transactions run one after another, which is called **serial** execution. It is correct and slow: a client that leaves a block open stops everyone.",
        { pg: "Postgres runs transactions at the same time. Each backend has its own process. The processes share `shared_buffers` and use small locks on single pages, held for microseconds (`LockBuffer`). A row change also takes a row lock, held until commit. Readers never wait: **MVCC** gives each transaction a **snapshot**, the list of transactions it may see, and every row version records which transaction made it. A transaction's uncommitted rows stay invisible to the others." },
        { terms: [
          ['Arc', 'A pointer that several threads can own together. The value lives until the last owner drops it.'],
          ['Mutex', 'A lock around a value. One thread at a time gets a guard to it.'],
          ['guard', 'What `lock()` returns. It gives access to the value and unlocks when dropped.'],
          ['serial', 'One transaction at a time, each after the previous one has finished.'],
        ] },
      ],
    },
    {
      type: 'task', id: 't-threads', kind: 'build', title: 'A thread per connection',
      focus: 'src/server/mod.rs',
      blocks: [
        { list: [
          '`listen` puts the database in an `Arc<Mutex<Database>>` and starts a thread for each connection, with its own `Arc` clone.',
          '`serve` takes `&Mutex<Database>`. For each `Q`, it locks the database, runs `simple_query`, and drops the guard before it writes the answer.',
          'A private `fn lock(db: &Mutex<Database>) -> Result<MutexGuard<\'_, Database>, DbError>` turns a poisoned lock into `DbError::Corrupt`.',
          'The handshake sends ReadyForQuery `I` without asking the database: a new session never has a block open.',
        ] },
        "Read `tests/server_threads.rs`.",
      ],
      newHere: [
        { name: '`use std::sync::{Arc, Mutex, MutexGuard};`',
          what: 'The read section explained `Arc` and `Mutex`. `MutexGuard` is the type of the guard that `lock()` returns.' },
        { name: '`Arc::new(Mutex::new(db))` and `Arc::clone(&db)`',
          what: 'This puts the database in a `Mutex`, and the `Mutex` in an `Arc`. Each clone is one more owner of the same value.' },
        { name: '`thread::spawn(move || { ... })` in a loop',
          what: '`thread::spawn` starts a thread for each connection. `move` hands the stream and that thread\'s `Arc` to the closure.' },
        { name: "`MutexGuard<'_, Database>`",
          what: "The guard borrows the `Mutex`. `'_` tells the compiler to work out that borrow from the parameter `db`." },
        { name: '`db.lock().map_err(...)`',
          what: '`lock` returns a `Result`. It is `Err` only when the lock is **poisoned**, because a thread panicked while it held the guard.' },
        { name: '`simple_query(&sql, &mut guard)`',
          what: '`&mut guard` is a `&mut MutexGuard<Database>`. Rust turns it into the `&mut Database` that `simple_query` wants. That is deref coercion again.' },
        { name: '`drop(guard)`',
          what: '`drop(guard)` ends the guard early, which unlocks the database.' },
      ],
      tests: THREADS_TESTS,
      solution: THREADS,
      why: [
        { name: 'A thread per connection',
          what: 'Each client gets its own thread, and a second client no longer waits for the first to leave.',
          why: "Postgres starts a process per connection. Threads are cheaper to start and share memory directly. The cost is a thread for each client, with no limit like Postgres's `max_connections`." },
        { name: 'Each thread owns an `Arc`',
          what: 'A spawned thread may outlive the function that started it.',
          why: 'The compiler therefore demands that the thread own what it uses, and `Arc` gives each thread shared ownership. `thread::scope` could lend a reference instead, but it waits for every thread to end, and `listen` loops forever. `Rc` cannot cross threads.' },
        { name: 'One `Mutex` around the whole `Database`',
          what: 'One lock means one statement at a time.',
          why: 'Every database method needs `&mut`, even SELECT, because fetching a page changes the buffer pool. A read-write lock would not help for that reason. One lock is the simplest correct choice.' },
        { name: '`serve` takes `&Mutex<Database>`',
          what: "`serve` only borrows the lock. The thread's closure owns the `Arc`.",
          why: 'The signature stays simple, and `&db` turns an `Arc` into that reference.' },
        { name: 'A poisoned lock becomes `Corrupt`',
          what: 'The helper `lock` turns the poison error into a `DbError`.',
          why: 'A panic in the middle of a statement may leave the database half changed. Library code never calls `unwrap` (a chain rule), so the error goes up instead.' },
        { name: 'The guard is dropped before the write',
          what: 'The answer is built under the lock, then sent without it.',
          why: "Sending can be slow on a bad network. Other clients should not wait for this client's network." },
        { name: 'The handshake sends `I` without asking',
          what: '`handshake` no longer reads `db.state()`.',
          why: 'The state belongs to whichever session holds the lock. Another client may be inside a block, but a new session never is.' },
        { name: '`listen` drops the thread handles',
          what: '`thread::spawn` returns a handle, and `listen` drops it.',
          why: 'The server never waits for a connection to end. A dropped handle lets the thread run on by itself.' },
      ],
      hints: [
        "A `Mutex` is **poisoned** when a thread panicked while it held the guard. `lock()` then returns `Err`, because the value may be half changed. minipg calls that corrupt.",
        { code: rs`
for stream in listener.incoming() {
    let stream = stream?;
    let db = Arc::clone(&db);
    thread::spawn(move || {
        if let Err(err) = serve(stream, &db) {
            eprintln!("LOG:  {err}");
        }
    });
}` },
        "`&db` where `db` is an `Arc<Mutex<Database>>` gives `&Mutex<Database>` through deref, so `serve` needs no `Arc` in its signature.",
        "Drop the guard before `write_all`. Sending the answer can be slow on a bad network, and other clients should not wait for it.",
      ],
    },
    {
      type: 'task', id: 't-sessions', kind: 'build', title: 'A block keeps the lock',
      focus: 'src/server/mod.rs',
      blocks: [
        { code: rs`
fn session<'a>(
    stream: &mut TcpStream,
    db: &'a Mutex<Database>,
    held: &mut Option<MutexGuard<'a, Database>>,
) -> Result<(), DbError>`, file: 'src/server/mod.rs' },
        { list: [
          'The message loop moves into `session`. After a query, if the state is not `Idle`, the guard goes into `held` instead of being dropped. The next query takes it from `held`.',
          'When the session ends, however it ends, `serve` takes the guard (from `held`, or a new lock). An open block rolls back, as Postgres does when a client vanishes. Then `flush` checkpoints.',
        ] },
        "Read `tests/server_sessions.rs`. The test `another_client_waits_until_the_block_commits` checks that client B's query gets no answer while A's block is open.",
      ],
      newHere: [
        { name: "`fn session<'a>(..., db: &'a Mutex<Database>, held: &mut Option<MutexGuard<'a, Database>>)`",
          what: "`'a` is a named **lifetime**, a name for how long a borrow lasts. It says the guard in `held` borrows from the same `Mutex` as `db`." },
        { name: '`held.take()`',
          what: '`take()` moves the value out of an `Option` and leaves `None` behind.' },
        { name: '`*held = Some(guard)`',
          what: 'This writes a new value through the mutable reference `held`.' },
        { name: '`let result = session(...);`, then the cleanup, then `result`',
          what: 'This keeps the session\'s outcome, does the cleanup in every case, and returns the outcome last.' },
        { name: '`set_read_timeout` and `read(..).is_err()` in the tests',
          what: 'With a timeout, a read that waits too long fails. `waits` uses that to check that the server sends nothing for 300 ms.' },
      ],
      tests: SESSIONS_TESTS,
      solution: SESSIONS,
      why: [
        { name: 'A block keeps the guard between queries',
          what: 'After a query that leaves the state not `Idle`, the guard goes into `held`.',
          why: "The block's dirty pages sit in the shared pools. Another client's statement could read them, and its commit would write them. Keeping the lock keeps everyone else out until COMMIT or ROLLBACK." },
        { name: '`serve` owns `held`',
          what: '`serve` makes `held` and passes `&mut held` in.',
          why: '`session` can leave early through any `?`, and a guard local to it would then drop. The lock would open with the block\'s dirty pages still in the pools, and another client could commit them before `serve` rolled back. With `held` in `serve`, the guard survives until the rollback.' },
        { name: "A named lifetime `'a`",
          what: 'The compiler must know that the guard in `held` borrows from `db`.',
          why: "With two reference parameters, Rust cannot guess how their borrows relate. `'a` states it, so storing a guard from `lock(db)` into `held` compiles." },
        { name: 'Roll back on every way out',
          what: 'However the session ends, `serve` rolls back an open block.',
          why: 'A client that vanishes cannot COMMIT. Postgres rolls back its open transaction too.' },
        { name: 'A checkpoint at the end of each session',
          what: '`serve` calls `flush` after the rollback.',
          why: 'A server has no `\\q`, so without this the log would grow until the process stops. The cost is a sync of every file each time a client leaves.' },
        { name: 'Transactions run one after another',
          what: 'While one client is in a block, every other client waits in `lock`.',
          why: 'This is correct and simple. It is slow when a client leaves a block open. Postgres lets transactions run together with MVCC and short page locks.' },
      ],
      hints: [
        "`'a` says the guard borrows the `Mutex`, so it cannot outlive it. `serve` owns `held`, and `db` lives longer than `serve`, so the borrow checker accepts it.",
        "`held.take()` moves the guard out and leaves `None`. If there was none, lock.",
        { code: rs`
let mut guard = match held.take() {
    Some(guard) => guard,
    None => lock(db)?,
};
let answer = simple_query(&sql, &mut guard);
if guard.state() != TxState::Idle {
    *held = Some(guard);
}` },
        "`session` returns early with `?` on a broken connection. That is why the rollback lives in `serve`, after the call: it runs on every way out.",
      ],
      after: [
        "minipg is done. It parses SQL, plans it, runs it on pages through a buffer pool and a B-tree, logs every commit, recovers after a crash, and answers psql over the network.",
      ],
    },
    {
      type: 'read', id: 'built', title: 'What you built',
      blocks: [
        "In part 2 you saw this map of Postgres, with each box tagged by the part that builds it. Here it is again, as minipg:",
        { svg: `<svg viewBox="0 0 640 540" role="img" aria-label="The map of Postgres from part 2, redrawn for minipg. psql or the test client connects to the listener, minipg --listen, which starts a thread per connection. Inside the thread the query goes through the lexer and parser, the catalog lookup, the planner with EXPLAIN, and the executor. The executor reads and changes pages in the buffer pools and writes page images to the wal file at commit. On disk the folder holds 1259, 1249, the table files, their idx files, and wal. Everything is built; only the rewriter and background processes are missing">
  <rect x="10" y="30" width="140" height="50" rx="3" class="ok"/><text x="80" y="52" text-anchor="middle" class="t">psql</text><text x="80" y="70" text-anchor="middle" class="lbl">or the REPL, p3</text>
  <path class="arrow" d="M80 80 V128"/><text x="88" y="108" class="lbl">TCP</text>
  <rect x="10" y="130" width="140" height="50" rx="3" class="ok"/><text x="80" y="152" text-anchor="middle" class="t">listen</text><text x="80" y="170" text-anchor="middle" class="lbl">p14</text>
  <path class="arrow" d="M150 155 H198"/><text x="156" y="148" class="lbl">thread</text>
  <path class="arrow-o" d="M150 68 H213"/><text x="156" y="61" class="lbl">Q</text>

  <rect x="200" y="20" width="250" height="300" rx="3" class="frame"/>
  <text x="212" y="40" class="lbl">one thread per connection, p14</text>
  <rect x="215" y="50" width="220" height="40" rx="3" class="ok"/><text x="227" y="75" class="t">lexer, parser</text><text x="423" y="75" text-anchor="end" class="lbl">p4, p11</text>
  <rect x="215" y="100" width="220" height="40" rx="3" class="ok"/><text x="227" y="125" class="t">catalog lookup</text><text x="423" y="125" text-anchor="end" class="lbl">p11</text>
  <rect x="215" y="150" width="220" height="40" rx="3" class="ok"/><text x="227" y="175" class="t">planner, EXPLAIN</text><text x="423" y="175" text-anchor="end" class="lbl">p10, p12</text>
  <rect x="215" y="200" width="220" height="40" rx="3" class="ok"/><text x="227" y="225" class="t">executor</text><text x="423" y="225" text-anchor="end" class="lbl">p5, p12</text>
  <rect x="215" y="250" width="220" height="40" rx="3" class="ok"/><text x="227" y="275" class="t">BEGIN, COMMIT</text><text x="423" y="275" text-anchor="end" class="lbl">p13</text>
  <path class="arrow" d="M325 90 V98"/><path class="arrow" d="M325 140 V148"/><path class="arrow" d="M325 190 V198"/>
  <path class="arrow" d="M300 290 V358"/><text x="308" y="320" class="lbl">fetch, change</text>
  <path class="arrow" d="M435 270 H540 V358"/><text x="548" y="300" class="lbl">at commit</text>

  <text x="470" y="30" class="lbl">background processes</text>
  <rect x="470" y="40" width="160" height="32" rx="3" class="ghost"/><text x="482" y="61" class="lbl">checkpointer: at exit</text>
  <rect x="470" y="80" width="160" height="32" rx="3" class="ghost"/><text x="482" y="101" class="lbl">writer: at commit</text>
  <rect x="470" y="120" width="160" height="32" rx="3" class="ghost"/><text x="482" y="141" class="lbl">autovacuum: none</text>

  <rect x="200" y="335" width="430" height="80" rx="3" class="frame"/>
  <text x="212" y="352" class="lbl">behind the Mutex</text>
  <rect x="215" y="360" width="220" height="44" rx="3" class="ok"/><text x="227" y="387" class="mono">BufferPool x n</text><text x="423" y="387" text-anchor="end" class="lbl">p9</text>
  <rect x="455" y="360" width="160" height="44" rx="3" class="ok"/><text x="467" y="387" class="mono">Wal</text><text x="605" y="387" text-anchor="end" class="lbl">p13</text>

  <path class="arrow" d="M345 404 V463"/><text x="352" y="440" class="lbl">write at commit</text>
  <path class="arrow-b" d="M260 463 V406"/><text x="160" y="440" class="lbl blue">read on a miss</text>
  <path class="arrow" d="M535 404 V463"/><text x="542" y="440" class="lbl">append, fsync</text>

  <rect x="10" y="455" width="620" height="78" rx="3" class="frame"/>
  <text x="22" y="475" class="lbl">disk: the database folder</text>
  <text x="22" y="495" class="mono">mydb/</text>
  <rect x="215" y="465" width="220" height="58" rx="3" class="ok"/><text x="227" y="487" class="mono">1259 1249 16384 .idx</text><text x="227" y="508" class="lbl">heap and B-tree: 4 KB pages</text><text x="423" y="487" text-anchor="end" class="lbl">p6 to p10</text>
  <rect x="455" y="465" width="160" height="58" rx="3" class="ok"/><text x="467" y="487" class="mono">wal</text><text x="467" y="508" class="lbl">one file, emptied</text>
</svg>`, caption: 'Green boxes are built. Dashed ones are work that minipg does at a fixed moment, where Postgres runs a process for it.' },
        "Each box is a few hundred lines of Rust that you wrote and tested. A query from psql now crosses every one of them, and you know what happens to its bytes at each step.",
        { h: 'Where Postgres goes further' },
        { list: [
          "**MVCC.** Postgres keeps old row versions, so readers never wait for writers. Each transaction sees a snapshot. minipg runs one transaction at a time behind a Mutex.",
          "**Vacuum.** Old row versions pile up. `VACUUM`, and the autovacuum workers, find the ones no snapshot can see and free their space.",
          "**A cost-based planner.** Postgres keeps statistics on every column in `pg_statistic`. It estimates the cost of each possible plan, joins included, and picks the cheapest. minipg has one rule: an index scan for `<pk> = <number>`.",
          "**The extended query protocol.** Drivers send Parse, Bind and Execute messages. They parse a statement once, then run it many times with different values, which also stops SQL injection. minipg hangs up on them, so most language drivers cannot use it yet.",
          "**A smaller log.** Postgres logs a full page only on its first change after a checkpoint, and small records after that. A background checkpointer and writer spread the disk writes out. minipg logs every changed page at every commit and writes it at once.",
        ] },
        "Each of these is a good next project. The Postgres source is in C and very readable. Start in `src/backend/access/heap/heapam.c` for MVCC, or `src/backend/tcop/postgres.c` for the extended protocol.",
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-shape', q: 'Draw a ReadyForQuery message as bytes, and say what its length counts.', draw: true, a: 'Z, then 00 00 00 05 (i32 big-endian), then I, T or E. The length counts its own 4 bytes and the body, but not the type byte.' },
        { id: 'r-startup', q: 'List what minipg sends after a StartupMessage, in order.', a: 'AuthenticationOk (R, 0), a ParameterStatus (S) for each setting such as server_version, BackendKeyData (K, process id and key), then ReadyForQuery (Z, I).' },
        { id: 'r-select', q: 'Which messages answer `select name from users;` with two rows?', a: 'RowDescription (T) naming the column and its type, a DataRow (D) per row, CommandComplete (C) with the tag SELECT 2, then ReadyForQuery (Z).' },
        { id: 'r-error', q: 'Which ErrorResponse fields does psql need to print `LINE 1:` and a caret under the mistake?', a: 'M for the message and P, the position in characters from 1. S gives ERROR and C the SQLSTATE, such as 42601 for a syntax error.' },
        { id: 'r-mutex', q: 'Why does a client keep the database lock from BEGIN until COMMIT, and what does that cost?', a: 'Its uncommitted pages are dirty in the shared pools. Another client\'s COMMIT would write them, and its reads would see them. Holding the lock makes transactions serial, so one open block stops every other client. Postgres uses MVCC and short page locks instead.' },
      ],
    },
  ],
};
