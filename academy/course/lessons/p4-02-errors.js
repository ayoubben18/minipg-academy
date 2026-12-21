const rs = String.raw;

// ---------- the code at each step ----------

const LIB_1 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod meta;
pub mod parser;
`;

const LIB_2 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod error;
pub mod meta;
pub mod parser;
pub mod repl;
`;

const ERROR_1 = rs`
//! DbError: the one error type for all of minipg.

use std::fmt;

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
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError(word) => write!(f, "syntax error at or near \"{word}\""),
            DbError::UnexpectedEnd => write!(f, "syntax error at end of input"),
            DbError::InvalidInteger(text) => {
                write!(f, "invalid input syntax for type integer: \"{text}\"")
            }
        }
    }
}

impl std::error::Error for DbError {}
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

const PARSER = rs`
//! The parser: turns the text of a statement into a value minipg can work with.

use crate::error::DbError;

/// A statement minipg understands. This is our syntax tree; it is tiny for now.
#[derive(Debug, PartialEq)]
pub enum Statement {
    /// select: show every row of the users table.
    Select,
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

/// select takes nothing after the keyword.
fn parse_select(rest: &[&str]) -> Result<Statement, DbError> {
    match rest {
        [] => Ok(Statement::Select),
        [extra, ..] => Err(DbError::SyntaxError(extra.to_string())),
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
`;

const REPL = rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
use crate::meta::{self, MetaCommand};
use crate::parser;

/// Runs the REPL until \q or the end of the input.
/// Errors in a statement are printed and the loop goes on;
/// an error reading or writing ends the loop and is returned.
pub fn run(mut input: impl BufRead, mut output: impl Write) -> Result<(), DbError> {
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
        if let Err(err) = run_statement(line, &mut output) {
            writeln!(output, "ERROR:  {err}")?;
        }
    }
}

/// Parses one statement and shows what minipg understood.
fn run_statement(line: &str, output: &mut impl Write) -> Result<(), DbError> {
    let statement = parser::parse(line)?;
    writeln!(output, "{statement:?}")?;
    Ok(())
}
`;

const MAIN_2 = rs`
use std::io;
use std::process;

fn main() {
    let stdin = io::stdin();
    if let Err(err) = minipg::repl::run(stdin.lock(), io::stdout()) {
        eprintln!("minipg: {err}");
        process::exit(1);
    }
}
`;

// ---------- tests ----------

const ERROR_TESTS = rs`
// Refactor step 1: one error type. These tests pin the structure: parse returns a DbError,
// each kind of mistake is its own variant, and Display gives Postgres's wording.
use minipg::error::DbError;
use minipg::parser;

#[test]
fn an_unknown_word_is_a_syntax_error() {
    let err: DbError = parser::parse("hello").expect_err("\"hello\" is not a statement");
    assert!(matches!(err, DbError::SyntaxError(_)), "\"hello\" should give DbError::SyntaxError, got {err:?}");
}

#[test]
fn a_statement_that_stops_early_is_an_unexpected_end() {
    let err: DbError = parser::parse("insert 1 alice").expect_err("this insert is missing its email");
    assert!(matches!(err, DbError::UnexpectedEnd), "a missing value should give DbError::UnexpectedEnd, got {err:?}");
}

#[test]
fn a_bad_id_is_an_invalid_integer() {
    let err: DbError = parser::parse("insert one alice a@example.com").expect_err("\"one\" is not an integer");
    assert!(matches!(err, DbError::InvalidInteger(_)), "a non-number id should give DbError::InvalidInteger, got {err:?}");
}

#[test]
fn display_gives_the_postgres_message() {
    assert_eq!(DbError::SyntaxError("foo".to_string()).to_string(), "syntax error at or near \"foo\"", "Display of SyntaxError");
    assert_eq!(DbError::UnexpectedEnd.to_string(), "syntax error at end of input", "Display of UnexpectedEnd");
    assert_eq!(DbError::InvalidInteger("x".to_string()).to_string(), "invalid input syntax for type integer: \"x\"", "Display of InvalidInteger");
}

#[test]
fn db_error_is_a_standard_error() {
    fn accepts_any_error(_: &dyn std::error::Error) {}
    accepts_any_error(&DbError::UnexpectedEnd); // compiles only if DbError implements std::error::Error
}
`;

const REPL_LIB_TESTS = rs`
// Refactor step 2: the REPL is library code. These tests run it inside the test process,
// with bytes as input and a Vec as output. No terminal, no child process.
use std::io::{self, Write};

use minipg::error::DbError;
use minipg::repl;

/// Runs the REPL on this input and returns everything it wrote.
fn run_in_process(input: &str) -> String {
    let mut output = Vec::new();
    repl::run(input.as_bytes(), &mut output).expect("the REPL should not fail with good input and output");
    String::from_utf8(output).expect("the output should be UTF-8 text")
}

#[test]
fn the_repl_runs_inside_a_test() {
    assert_eq!(
        run_in_process("hello\n\\q\n"),
        "minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ",
        "repl::run should behave exactly like the binary did"
    );
}

#[test]
fn end_of_input_ends_the_repl_with_ok() {
    assert_eq!(run_in_process(""), "minipg=> ", "with no input, the REPL prints one prompt and returns Ok");
}

#[test]
fn io_errors_convert_into_db_errors() {
    let err: DbError = io::Error::other("disk on fire").into();
    assert!(matches!(err, DbError::Io(_)), "From<io::Error> should give DbError::Io, got {err:?}");
    assert!(err.to_string().contains("disk on fire"), "Display of DbError::Io should include the io error's message, got {err}");
}

/// An output that always fails, like a terminal that has been closed.
struct BrokenOutput;

impl Write for BrokenOutput {
    fn write(&mut self, _buf: &[u8]) -> io::Result<usize> {
        Err(io::Error::other("broken pipe"))
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn a_failing_output_is_returned_as_an_error_not_a_panic() {
    let result = repl::run("select\n".as_bytes(), BrokenOutput);
    assert!(matches!(result, Err(DbError::Io(_))), "when writing fails, repl::run should return Err(DbError::Io(..)) instead of panicking");
}
`;

export default {
  goal: 'Replace string errors and expect with one error enum, DbError, that every module returns and ? carries, so the library never crashes and only the shell decides what to print.',
  sections: [
    {
      type: 'read', id: 'smell', title: 'What is wrong with String errors',
      blocks: [
        'minipg has two kinds of failure today, handled in two different ways:',
        { code: rs`
// parser.rs: a mistake in the statement is a String
fn parse_integer(word: &str) -> Result<i32, String> { ... }

// main.rs: a failure of the terminal is a crash
io::stdout().flush().expect("could not write to the terminal");`, file: 'today' },
        'Both work for now, but they will cause problems soon:',
        { list: [
          '**A String cannot be matched.** Soon the REPL must treat "duplicate id" (print it, carry on) differently from "the disk failed" (stop). With strings, it would have to compare text, and a typo in a message would change behaviour.',
          '**The wording is spread across modules.** Each module formats its own messages, and no single place lists every way minipg can fail.',
          '**`expect` crashes the program.** That is acceptable in a REPL, but a database server that holds other people\'s connections must not crash. Once the loop moves into the library, a failed write should be an error value that main decides about.',
        ] },
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="Before: the parser returns String errors and the loop panics on io errors. After: parser and repl both return DbError, which flows up to main, the only place that prints">
  <text x="10" y="18" class="t">before</text>
  <rect x="10" y="30" width="140" height="40" rx="3" class="box"/><text x="80" y="55" text-anchor="middle" class="mono">parser</text>
  <rect x="10" y="100" width="140" height="40" rx="3" class="box"/><text x="80" y="125" text-anchor="middle" class="mono">main loop</text>
  <path class="arrow" d="M80 70 V98"/><text x="90" y="88" class="lbl">Err(String)</text>
  <rect x="10" y="164" width="140" height="36" rx="3" class="err"/><text x="80" y="187" text-anchor="middle" class="mono">panic</text>
  <path class="arrow" d="M80 140 V162"/><text x="90" y="156" class="lbl">io error: expect</text>
  <text x="340" y="18" class="t">after</text>
  <rect x="340" y="30" width="120" height="40" rx="3" class="box"/><text x="400" y="55" text-anchor="middle" class="mono">parser</text>
  <rect x="490" y="30" width="140" height="40" rx="3" class="box"/><text x="560" y="55" text-anchor="middle" class="mono">io (read/write)</text>
  <rect x="400" y="100" width="170" height="40" rx="3" class="hot"/><text x="485" y="125" text-anchor="middle" class="mono">repl: DbError</text>
  <path class="arrow" d="M400 70 L460 98"/><text x="340" y="92" class="lbl">DbError</text>
  <path class="arrow" d="M560 70 L510 98"/><text x="560" y="92" class="lbl">io::Error, ? converts</text>
  <rect x="400" y="164" width="170" height="36" rx="3" class="ok"/><text x="485" y="187" text-anchor="middle" class="mono">main decides</text>
  <path class="arrow" d="M485 140 V162"/>
</svg>`, caption: 'After the refactor, every failure is a DbError value travelling up, and only main turns the last one into output.' },
        { philosophy: 'Library code returns `Result`. It never prints an error, and it never panics on bad input or a failed read. Only the shell (the REPL loop and `main`) decides what an error looks like and whether the process stops. From now on, library code has no `unwrap()` or `expect()`.', title: 'Errors are values' },
      ],
    },
    {
      type: 'read', id: 'dberror', title: 'One enum for every failure',
      blocks: [
        'Instead, minipg gets an enum with one variant per kind of failure. Each variant carries what is needed to describe it, and `Display` turns it into Postgres\'s wording in one place.',
        { code: rs`
use std::fmt;

#[derive(Debug)]
enum DbError {
    SyntaxError(String),
    UnexpectedEnd,
    InvalidInteger(String),
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError(word) => write!(f, "syntax error at or near \"{word}\""),
            DbError::UnexpectedEnd => write!(f, "syntax error at end of input"),
            DbError::InvalidInteger(text) => write!(f, "invalid input syntax for type integer: \"{text}\""),
        }
    }
}

fn main() {
    let errors = [
        DbError::SyntaxError("hello".to_string()),
        DbError::UnexpectedEnd,
        DbError::InvalidInteger("one".to_string()),
    ];
    for err in &errors {
        println!("ERROR:  {err}");     // Display: for people
        println!("        {err:?}");   // Debug: for programmers
    }
}`, run: true },
        { terms: [
          ['`impl fmt::Display for DbError`', 'This implements the `Display` trait for the enum (lesson 1.14). Its one method, `fmt`, writes the text that `{}` prints.'],
          ['`fmt(&self, f: &mut fmt::Formatter) -> fmt::Result`', '`f` is where the text goes. `fmt::Result` says whether writing worked.'],
          ['`write!(f, "...")`', '`write!` works like `format!`, but writes into `f` and returns a `fmt::Result`.'],
          ['`for err in &errors`', 'This loops over the array by reference, so the array keeps its values.'],
        ] },
        { svg: `<svg viewBox="0 0 640 180" role="img" aria-label="DbError variants each map through Display to one Postgres message, which main prints after ERROR and two spaces">
  <rect x="10" y="14" width="210" height="150" rx="3" class="hot"/><text x="22" y="36" class="t">enum DbError</text>
  <text x="22" y="64" class="mono">SyntaxError("hello")</text>
  <text x="22" y="94" class="mono">UnexpectedEnd</text>
  <text x="22" y="124" class="mono">InvalidInteger("one")</text>
  <text x="22" y="152" class="mono">Io(io::Error)</text><text x="130" y="152" class="lbl">step 2</text>
  <path class="arrow" d="M222 60 H268"/><path class="arrow" d="M222 90 H268"/><path class="arrow" d="M222 120 H268"/><path class="arrow" d="M222 148 H268"/>
  <text x="240" y="50" class="lbl">Display</text>
  <text x="276" y="64" class="mono">syntax error at or near "hello"</text>
  <text x="276" y="94" class="mono">syntax error at end of input</text>
  <text x="276" y="124" class="mono">invalid input syntax for type integer: "one"</text>
  <text x="276" y="152" class="mono">could not read or write: ...</text>
</svg>`, caption: 'Code matches on the variant, and people read the Display text.' },
        'If you also implement `std::error::Error` (`impl std::error::Error for DbError {}`, no methods needed), `DbError` works with any code that expects an error type.',
        { mem: 'A `DbError` is as big as its largest variant plus room for a tag: 24 bytes, the size of the `String` inside `SyntaxError`. `io::Error` is only 8 bytes, one pointer-sized value that either packs the kind of error or points to a heap box with the details. Returning a `Result<Statement, DbError>` copies these few bytes back to the caller, so returning an error is cheap.' },
        { pg: 'Postgres raises errors with `ereport(ERROR, (errcode(ERRCODE_SYNTAX_ERROR), errmsg("syntax error at or near \\"%s\\"", ...)))` (see `src/backend/utils/error/elog.c`). Each error has a five-character **SQLSTATE** code: `42601` for syntax errors, `22P02` for invalid text like `"one"` as an integer, and later `23505` for duplicate keys. Clients match on the code because the message text can change. minipg matches on enum variants for the same reason.' },
        { deep: [
          'In C there is no `Result`. `ereport(ERROR, ...)` jumps straight back to the main loop of the backend process (`PostgresMain` in `postgres.c`) with `longjmp`, aborts the current transaction and frees its memory, and waits for the next query. The connection survives. Only `FATAL` ends the connection, and `PANIC` restarts the whole server.',
          'Our REPL copies that behaviour with values instead of jumps. A `DbError` from a statement is printed and the loop goes on. A failure of the terminal itself ends the loop.',
        ], title: 'How an ERROR unwinds in Postgres' },
      ],
    },
    {
      type: 'read', id: 'question-mark', title: 'What ? does',
      blocks: [
        'You have used `?` on `Option` and on `Result<_, String>`. The two functions below show what it expands to, and they behave the same:',
        { code: rs`
use std::num::ParseIntError;

fn double_with_question_mark(word: &str) -> Result<i32, ParseIntError> {
    let n: i32 = word.parse()?;
    Ok(n * 2)
}

fn double_by_hand(word: &str) -> Result<i32, ParseIntError> {
    let n: i32 = match word.parse() {
        Ok(n) => n,
        Err(e) => return Err(From::from(e)),
    };
    Ok(n * 2)
}

fn main() {
    println!("{:?}", double_with_question_mark("21"));
    println!("{:?}", double_by_hand("21"));
    println!("{:?}", double_by_hand("x"));
}`, run: true },
        'Look at `From::from(e)`. Before returning, `?` converts the error into the function\'s error type. If you write `impl From<io::Error> for DbError`, then inside a function that returns `Result<_, DbError>`, `output.flush()?` turns an `io::Error` into a `DbError::Io` with no extra code.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="output.flush returns Err of io::Error. The question mark calls From::from to make DbError::Io and returns it from repl::run to main, which prints it to stderr and exits with code 1">
  <rect x="10" y="20" width="190" height="44" rx="3" class="box"/><text x="105" y="47" text-anchor="middle" class="mono">output.flush()?</text>
  <path class="arrow" d="M200 42 H258"/><text x="206" y="34" class="lbl">Err(io::Error)</text>
  <rect x="260" y="20" width="190" height="44" rx="3" class="hot"/><text x="355" y="40" text-anchor="middle" class="mono">From::from(e)</text><text x="355" y="56" text-anchor="middle" class="lbl">your impl From</text>
  <path class="arrow" d="M450 42 H498"/>
  <rect x="500" y="20" width="130" height="44" rx="3" class="hot"/><text x="565" y="47" text-anchor="middle" class="mono">DbError::Io</text>
  <path class="arrow" d="M565 64 V100"/><text x="575" y="88" class="lbl">return Err(..)</text>
  <rect x="380" y="102" width="250" height="40" rx="3" class="box"/><text x="505" y="127" text-anchor="middle" class="mono">repl::run returns Err</text>
  <path class="arrow" d="M380 122 H322"/>
  <rect x="10" y="102" width="310" height="86" rx="3" class="ok"/><text x="22" y="124" class="mono">main:</text>
  <text x="22" y="146" class="mono">eprintln!("minipg: {err}");</text>
  <text x="22" y="168" class="mono">process::exit(1);</text>
</svg>`, caption: 'Each call needs one `?` and no match or expect. The error arrives in main as a DbError.' },
        { note: 'There is no `From<ParseIntError>`, because `ParseIntError` does not say which text failed, and Postgres\'s message quotes that text. So the parser uses `map_err` to build `DbError::InvalidInteger(word.to_string())` itself. Write `From` only when the conversion needs nothing else.' },
      ],
    },
    {
      type: 'read', id: 'any-io', title: 'A loop that does not care where bytes come from',
      blocks: [
        'To move the loop into the library, it must stop calling `io::stdin()` and `io::stdout()` itself. Instead it takes them as arguments, typed by what they can do: `impl BufRead` (something you can read lines from) and `impl Write` (something you can write bytes to).',
        { code: rs`
use std::io::{self, BufRead, Write};

fn shout(mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    let mut line = String::new();
    while input.read_line(&mut line)? > 0 {
        write!(output, "{}", line.to_uppercase())?;
        line.clear();
    }
    Ok(())
}

fn main() -> io::Result<()> {
    // In a test: read from bytes in memory, write into a Vec.
    let mut out = Vec::new();
    shout("select\ninsert\n".as_bytes(), &mut out)?;
    println!("{:?}", String::from_utf8_lossy(&out));

    // In the real program: the terminal.
    shout("from stdin, in real life\n".as_bytes(), io::stdout())?;
    Ok(())
}`, run: true },
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="repl::run takes any BufRead and any Write. main passes the terminal's stdin and stdout; a test passes a byte slice and a Vec">
  <rect x="230" y="55" width="180" height="60" rx="3" class="hot"/><text x="320" y="80" text-anchor="middle" class="mono">repl::run(input,</text><text x="320" y="98" text-anchor="middle" class="mono">output)</text>
  <rect x="10" y="20" width="170" height="44" rx="3" class="box"/><text x="95" y="40" text-anchor="middle" class="t">main</text><text x="95" y="56" text-anchor="middle" class="mono">stdin.lock()</text>
  <rect x="10" y="106" width="170" height="44" rx="3" class="ok"/><text x="95" y="126" text-anchor="middle" class="t">a test</text><text x="95" y="142" text-anchor="middle" class="mono">"select\n".as_bytes()</text>
  <path class="arrow" d="M180 42 L228 70"/><path class="arrow" d="M180 128 L228 100"/>
  <rect x="460" y="20" width="170" height="44" rx="3" class="box"/><text x="545" y="47" text-anchor="middle" class="mono">io::stdout()</text>
  <rect x="460" y="106" width="170" height="44" rx="3" class="ok"/><text x="545" y="133" text-anchor="middle" class="mono">&amp;mut Vec&lt;u8&gt;</text>
  <path class="arrow" d="M410 70 L458 42"/><path class="arrow" d="M410 100 L458 128"/>
</svg>`, caption: 'The same loop runs against the terminal or against memory, so a test can run it in a millisecond.' },
        { mem: 'A `&[u8]` reads by moving its own start forward through bytes already in memory. A `Vec<u8>` writes by appending to its heap buffer, growing it like any Vec. Neither makes a system call. With stdin and stdout, each read or flush asks the operating system.' },
        { terms: [
          ['`impl Trait` in an argument', 'An `impl BufRead` argument accepts any type that implements the trait. The compiler makes one copy of the function for each type you call it with.'],
          ['`BufRead`', '`BufRead` is a reader with an internal buffer, which is what `read_line` needs.'],
          ['`io::Result<T>`', '`io::Result<T>` is short for `Result<T, io::Error>`.'],
          ['`fn main() -> io::Result<()>`', 'This `main` returns a `Result`, so `?` works inside it. An error ends the program and prints it.'],
          ['`"select\\n".as_bytes()`', '`as_bytes()` gives the bytes of the text as a `&[u8]`. A byte slice implements `BufRead`, so it can stand in for stdin.'],
          ['`line.clear()`', '`line.clear()` empties the `String` and keeps its heap buffer for the next line.'],
          ['`String::from_utf8_lossy(&out)`', 'This reads bytes as UTF-8 text and replaces invalid bytes with a placeholder character.'],
        ] },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-from', q: 'A function returns `Result<(), DbError>` and calls `output.flush()?`, where `flush` returns `io::Result<()>`. What makes this compile?', choices: ['Nothing. It never compiles', '`impl From<io::Error> for DbError`', '`#[derive(Debug)]` on DbError'], answer: 1,
          explain: '`?` calls `From::from` on the error. With a `From<io::Error>` impl, the io error becomes a DbError automatically.' },
        { id: 'q-display', q: 'What does this print?', code: rs`
use std::fmt;

#[derive(Debug)]
enum DbError { UnexpectedEnd }

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "syntax error at end of input")
    }
}

fn main() {
    let err = DbError::UnexpectedEnd;
    println!("ERROR:  {err}");
}`, choices: ['`ERROR:  UnexpectedEnd`', '`ERROR:  syntax error at end of input`', 'It does not compile'], answer: 1,
          explain: '`{err}` uses Display, which you wrote. `{err:?}` would use the derived Debug and print `UnexpectedEnd`.' },
        { id: 'q-expect', q: 'Why should library code not call `expect` on a failed write?', choices: ['`expect` is slow', 'It panics, so the caller cannot decide what to do. An error value lets main choose', 'It only works in tests'], answer: 1,
          explain: 'A panic takes the decision away from the caller. Returning `Err` lets the shell print, retry, or exit cleanly.' },
        { id: 'q-sqlstate', q: 'Why do Postgres clients check the SQLSTATE code (like `23505`) rather than the message text?', choices: ['The code is shorter to send', 'Messages can change wording or language, but the code stays the same', 'Messages are not sent to clients'], answer: 1,
          explain: 'Messages are for people and can be translated or reworded. Code should match on an identifier that does not change. minipg matches on enum variants for the same reason.' },
      ],
    },
    {
      type: 'task', id: 't-dberror', kind: 'refactor', title: 'Refactor: introduce DbError',
      focus: 'src/error.rs', tryInput: 'hello\ninsert 1 alice\ninsert one alice a@b.c\n\\q\n',
      blocks: [
        'Create `src/error.rs` with `pub enum DbError` and its `Display`, declare it in `lib.rs`, and make the parser return `Result<Statement, DbError>`. The output stays the same, word for word.',
        { code: rs`
#[derive(Debug)]
pub enum DbError {
    SyntaxError(String),     // the word that does not fit
    UnexpectedEnd,
    InvalidInteger(String),  // the text that is not an integer
}`, file: 'src/error.rs' },
        'Read `tests/error_type.rs`. It uses `matches!(value, Pattern)`, a macro that gives `true` when the value fits the pattern, to check that you return the right variant.',
        { note: 'main does not need to change. It prints `ERROR:  {message}`, which works for any type with `Display`, so main does not need to know what is inside the error.' },
      ],
      newHere: [
        { name: '`let err: DbError = ...expect_err("...")`', what: '`.expect_err` takes the error out of the `Result`. The `: DbError` annotation makes the test fail to compile if `parse` returns any other error type.' },
        { name: '`matches!(err, DbError::SyntaxError(_))`', what: '`matches!` gives `true` when the value fits the pattern. `(_)` accepts any text inside the variant, so the test checks the kind of error and ignores its data.' },
        { name: '`DbError::UnexpectedEnd.to_string()`', what: '`.to_string()` returns the same text that `{}` would print. Every type that implements `Display` gets it.' },
        { name: '`fn accepts_any_error(_: &dyn std::error::Error) {}`', what: 'This test function takes a reference to any type that implements `std::error::Error`. `dyn` means "some type with this trait, decided at run time" (lesson 1.14). The call compiles only if `DbError` implements that trait.' },
        { name: '`impl fmt::Display for DbError`', what: 'This implements `Display` (lessons 1.11 and 1.14), as in the reading above. Its `fmt` method writes the text for `{}` with `write!(f, "...")`, which returns a `fmt::Result`.' },
        { name: '`impl std::error::Error for DbError {}`', what: 'This implements the standard error trait. All its methods have default versions, so the braces can stay empty. The trait needs `Debug` and `Display` first.' },
        { name: '`use crate::error::DbError;`', what: 'Inside the library, `crate` names the library itself, so `parser.rs` reaches the `error` module this way. Code outside the library writes `minipg::error::DbError` instead.' },
      ],
      tests: { 'tests/error_type.rs': ERROR_TESTS },
      solution: { 'src/lib.rs': LIB_1, 'src/error.rs': ERROR_1, 'src/parser.rs': PARSER },
      why: [
        { name: 'One error type for the whole crate',
          what: 'Every module returns `DbError`.',
          why: 'Large projects often have an error type per module. minipg is small, and one enum is easier to follow, which is a course choice. The REPL handles one type, and one file lists every way minipg can fail.' },
        { name: 'What each variant carries',
          what: '`SyntaxError` and `InvalidInteger` hold the text to quote. `UnexpectedEnd` holds nothing.',
          why: 'Each variant carries exactly what its message needs, and "at end of input" names no word.' },
        { name: '`DbError` derives only `Debug`',
          what: 'You can print a `DbError` with `{:?}`, and you cannot compare two with `==`.',
          why: 'The next step adds a variant holding an `io::Error`, which has no `==`. Deriving `PartialEq` now would break in one step, so the tests use `matches!` and `.to_string()`.' },
        { name: '`Display` written by hand',
          what: 'One `match self` turns each variant into Postgres\'s wording.',
          why: 'The derived `Debug` prints names like `UnexpectedEnd`, which is for programmers. `Display` is for people, and Rust cannot derive it. With the wording here, `near` and `at_end` in the parser have no job left, so they are deleted.' },
        { name: '`impl std::error::Error for DbError {}`',
          what: 'This line marks `DbError` as a standard error type.',
          why: 'Code written for any error, such as `Box<dyn Error>` (lesson 1.14), accepts a type only when it implements this trait. It costs one line and keeps that door open.' },
        { name: '`map_err(|_| DbError::InvalidInteger(word.to_string()))`',
          what: '`map_err` builds the variant from the word that failed.',
          why: 'Rust\'s `ParseIntError` does not say which text failed, and Postgres quotes it. A `From<ParseIntError>` impl could not get the word, so `map_err` builds the error where the word is known.' },
        { name: 'Main stays the same',
          what: 'Main still prints `ERROR:  {message}`.',
          why: '`{}` calls `Display`, so main never looks inside the error. Changing the error type moved no output, and the old tests prove it.' },
      ],
      hints: [
        'Start with the type and its `Display`. `use std::fmt;`, then `impl fmt::Display for DbError { fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result { ... } }` with a `match self` inside.',
        'Each arm writes with `write!(f, "...")`, the same format strings your `near` and `at_end` helpers used.',
        'In the parser, add `use crate::error::DbError;` and change every `Result<_, String>` to `Result<_, DbError>`. The compiler lists each `Err(...)` that still builds a String. Replace them with variants. `near` and `at_end` are no longer needed.',
        { code: rs`
fn parse_integer(word: &str) -> Result<i32, DbError> {
    word.parse()
        .map_err(|_| DbError::InvalidInteger(/* the word, as an owned String */))
}` },
        'The last test needs `impl std::error::Error for DbError {}`. The empty braces are enough, because the trait\'s methods all have defaults. It also requires the `Debug` and `Display` you already have.',
      ],
    },
    {
      type: 'task', id: 't-no-expect', kind: 'refactor', title: 'Refactor: move the loop into the library, without expect',
      focus: 'src/repl.rs', tryInput: 'select\nhello\n\\?\n\\q\n',
      blocks: [
        'Move the REPL loop from `main.rs` into a new `src/repl.rs`, as `pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError>`. It is library code now, so it cannot use `expect`. Every read and write uses `?`. Add `Io(io::Error)` to `DbError` with a `From<io::Error>` impl so `?` can convert.',
        { steps: [
          'In `error.rs`: add the `Io(io::Error)` variant, its Display arm (`could not read or write: {err}`), and `impl From<io::Error> for DbError`.',
          'Create `src/repl.rs` and add `pub mod repl;` to `lib.rs`. Move the loop in. `print!` and `println!` become `write!(output, ...)?` and `writeln!(output, ...)?`, and `break` becomes `return Ok(())`.',
          'Make main thin: call `minipg::repl::run(io::stdin().lock(), io::stdout())`. If it returns `Err`, print `minipg: {err}` to stderr with `eprintln!` and exit with `std::process::exit(1)`.',
        ] },
        'Read `tests/repl_lib.rs`. It runs the REPL inside the test with bytes as input, and gives it an output that always fails, to check that you return an error instead of panicking.',
        { svg: `<svg viewBox="0 0 640 120" role="img" aria-label="After this step main.rs is about ten lines that call repl::run, which uses meta and parser, and all of them return DbError">
  <rect x="10" y="40" width="110" height="44" rx="3" class="box"/><text x="65" y="60" text-anchor="middle" class="mono">main.rs</text><text x="65" y="76" text-anchor="middle" class="lbl">10 lines</text>
  <path class="arrow" d="M120 62 H168"/>
  <rect x="170" y="40" width="120" height="44" rx="3" class="hot"/><text x="230" y="60" text-anchor="middle" class="mono">repl.rs</text><text x="230" y="76" text-anchor="middle" class="lbl">the loop</text>
  <path class="arrow" d="M290 52 H338"/><path class="arrow" d="M290 72 H338"/>
  <rect x="340" y="14" width="110" height="36" rx="3" class="box"/><text x="395" y="37" text-anchor="middle" class="mono">meta.rs</text>
  <rect x="340" y="70" width="110" height="36" rx="3" class="box"/><text x="395" y="93" text-anchor="middle" class="mono">parser.rs</text>
  <rect x="500" y="40" width="130" height="44" rx="3" class="ok"/><text x="565" y="60" text-anchor="middle" class="mono">error.rs</text><text x="565" y="76" text-anchor="middle" class="lbl">used by all</text>
</svg>`, caption: 'The file tree after this step: src/main.rs, lib.rs, repl.rs, meta.rs, parser.rs, error.rs.' },
      ],
      newHere: [
        { name: '`repl::run(input.as_bytes(), &mut output)`', what: '`as_bytes()` gives the text as a `&[u8]`, a slice of bytes that reads like a file. `output` is a `Vec<u8>`, and `&mut output` lends it so the test can read it afterwards.' },
        { name: '`String::from_utf8(output)`', what: '`String::from_utf8` turns a `Vec<u8>` into a `String`. It returns an error when the bytes are not valid UTF-8 (lesson 1.16).' },
        { name: '`io::Error::other("disk on fire")` and `.into()`', what: '`io::Error::other` makes an I/O error with your message. `.into()` converts a value into the expected type, here `DbError`, when a `From` impl exists (lesson 1.14).' },
        { name: '`struct BrokenOutput;`', what: '`BrokenOutput` is a struct with no fields. The test implements `Write` for it by hand, with a `write` that always returns an error and a `flush` that does nothing. It acts like a closed terminal.' },
        { name: '`impl BufRead` and `impl Write` as parameter types', what: '`impl BufRead` means "any type that implements `BufRead`", as in the reading above.' },
        { name: '`write!(output, ...)` and `writeln!(output, ...)`', what: '`write!` and `writeln!` work like `print!` and `println!`, but write into `output`. Each returns an `io::Result`, which you must handle.' },
        { name: '`impl From<io::Error> for DbError`', what: 'This impl tells Rust how to turn an `io::Error` into a `DbError`. `?` uses it.' },
        { name: '`eprintln!` and `std::process::exit(1)`', what: '`eprintln!` is `println!` for stderr. `process::exit(1)` ends the program at once with exit code 1. A code other than 0 tells the shell that the program failed.' },
        { name: '`stdin.lock()`', what: '`stdin.lock()` locks stdin for this thread and returns a `StdinLock`, a handle that implements `BufRead`.' },
      ],
      tests: { 'tests/repl_lib.rs': REPL_LIB_TESTS },
      solution: { 'src/lib.rs': LIB_2, 'src/error.rs': ERROR_2, 'src/repl.rs': REPL, 'src/main.rs': MAIN_2 },
      why: [
        { name: '`Io(io::Error)`',
          what: 'The `Io` variant holds the `io::Error` itself.',
          why: 'An `io::Error` knows its kind, such as "broken pipe", and its message. Turning it into a `String` would throw the kind away. The cost is that `DbError` cannot derive `PartialEq`.' },
        { name: 'The message `could not read or write: {err}`',
          what: 'The `Io` Display arm adds the io error\'s own message.',
          why: 'Postgres has no message for a broken REPL terminal, so this wording is ours. The `{err}` makes the real cause show.' },
        { name: '`impl From<io::Error> for DbError`',
          what: 'This impl is one conversion function.',
          why: 'Without it, every read and write would need `.map_err(DbError::Io)`. `?` calls `From::from` on every error it passes up, so with this impl each call needs only `?`.' },
        { name: '`run` takes `impl BufRead` and `impl Write`',
          what: '`run` accepts any reader and any writer.',
          why: 'Main passes the terminal and the tests pass bytes and a `Vec`, so one loop serves both. `run` asks for `BufRead` instead of `Read` because `read_line` belongs to `BufRead`. The parameters are `mut` because reading and writing change them.' },
        { name: 'The tests pass `&mut output`',
          what: '`run` takes its writer by value, and the test hands it a `&mut Vec<u8>`.',
          why: 'A `&mut` to a writer is also a writer, so `run` accepts it, and the test keeps its `Vec` to read afterwards. Main passes `io::stdout()` by value because it needs nothing back.' },
        { name: '`impl Write`, one copy per type',
          what: 'The compiler makes one copy of `run` for each pair of types it is called with.',
          why: '`&mut dyn Write` would also work, with one copy and a lookup at each call (lesson 1.14). `impl` is shorter to write, and the speed difference does not matter for a REPL.' },
        { name: '`write!(output, ...)?`',
          what: 'Each write goes to `output` and returns a `Result`.',
          why: '`print!` always writes to the real stdout, which a test cannot capture, and it panics if the write fails. `write!` with `?` turns a failed write into a `DbError` that main handles.' },
        { name: '`return Ok(())`',
          what: 'End of input and `\\q` end the whole function with success.',
          why: '`run` must return a `Result`, so `break` would need an `Ok(())` after the loop. `return Ok(())` says "finished" at the exact place where it happens.' },
        { name: 'A `run_statement` helper',
          what: '`run_statement` parses and prints one statement, and returns `Result<(), DbError>`.',
          why: 'Without it, `parser::parse(line)?` in the loop would end the REPL on every typo. A bad statement comes back as `Err`, and the loop prints `ERROR:  ...` and goes on. A failed write inside the loop uses `?` and ends `run`.' },
        { name: '`output: &mut impl Write` in the helper',
          what: 'The helper borrows the writer.',
          why: 'Passing it by value would move it into the helper, and the loop could not write again.' },
        { name: '`writeln!` for whole lines',
          what: '`writeln!` adds the newline for you.',
          why: 'It matches the `println!` calls it replaces, so each line reads the same as before.' },
        { name: '`stdin.lock()` in main',
          what: '`Stdin` has its own `read_line`, but only its lock implements `BufRead`.',
          why: '`run` asks for a `BufRead`, so main passes the lock. Keeping `stdin` in a variable is a habit from older Rust. Since Rust 1.61, `io::stdin().lock()` in one expression works too.' },
        { name: '`eprintln!` and `exit(1)` in main',
          what: 'Main prints `minipg: <error>` to stderr and exits with code 1.',
          why: 'A `fn main() -> Result` would print the error with `Debug`, as `Error: Io(...)`, and we want our own wording. The `minipg:` prefix follows the Unix habit of naming the program in its error. It goes to stderr because it is about the program, while statement errors stay on stdout.' },
      ],
      hints: [
        'Inside `run`, the arguments must be `mut` to read and write through them: `pub fn run(mut input: impl BufRead, mut output: impl Write)`. `write!` and `writeln!` need `use std::io::Write;` in scope, and `read_line` needs `BufRead`.',
        '`if input.read_line(&mut line)? == 0 { return Ok(()); }` reads, converts any io error with `?`, and stops at the end of input.',
        'A helper keeps the statement errors apart from the io errors: `fn run_statement(line: &str, output: &mut impl Write) -> Result<(), DbError>` does `parser::parse(line)?` and writes the `{:?}`. In the loop, `if let Err(err) = run_statement(line, &mut output) { writeln!(output, "ERROR:  {err}")?; }`.',
        { code: rs`
// src/main.rs
use std::io;
use std::process;

fn main() {
    let stdin = io::stdin();
    if let Err(err) = minipg::repl::run(stdin.lock(), io::stdout()) {
        // print to stderr, then exit with code 1
    }
}` },
        'If the compiler says `the trait bound DbError: From<std::io::Error> is not satisfied`, the `From` impl is missing or not in `error.rs`. If it says `cannot borrow output as mutable`, you forgot `mut` on the argument.',
      ],
      after: [
        'If you search the library for `unwrap` and `expect`, you find none. The only `unwrap_or` left, in `meta.rs`, cannot fail. From here on, a failure anywhere in minipg is a `DbError` value, and the old tests that run the binary prove the behaviour is the same.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-flow', q: 'Draw how a failed `flush` inside `repl::run` reaches the user. Name each step.', draw: true,
          a: '`flush()` returns `Err(io::Error)`. `?` calls `From::from`, making `DbError::Io`, and returns it from `run`. main gets `Err(err)`, prints `minipg: {err}` to stderr and exits with code 1.' },
        { id: 'r-desugar', q: 'What does `let n = word.parse()?;` expand to?', a: '`match word.parse() { Ok(n) => n, Err(e) => return Err(From::from(e)) }`. It returns early, converting the error into the function\'s error type.' },
        { id: 'r-why-enum', q: 'Give two reasons to use one error enum instead of String errors.', a: 'Callers can match on the kind of error (print and continue, or stop). Every way to fail is listed in one place, with its wording in one Display impl. It also mirrors SQLSTATE codes in Postgres.' },
        { id: 'r-where-print', q: 'In minipg, who is allowed to print an error, and who must only return it?', a: 'Library code (parser, repl helpers, later the table) returns `Result` and never panics. The REPL prints statement errors as `ERROR:  ...` and main handles the final error of the whole run.' },
      ],
    },
  ],
};
