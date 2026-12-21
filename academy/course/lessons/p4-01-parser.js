const rs = String.raw;

// ---------- the code at each step ----------

const LIB = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod meta;
pub mod parser;
`;

const PARSER_1 = rs`
//! The parser: turns the text of a statement into a value minipg can work with.

/// Splits a statement into words. Any run of spaces or tabs separates two words.
/// The words are slices of the input: nothing is copied.
pub fn words(input: &str) -> Vec<&str> {
    input.split_whitespace().collect()
}
`;

const PARSER_2 = rs`
//! The parser: turns the text of a statement into a value minipg can work with.

/// A statement minipg understands. This is our syntax tree; it is tiny for now.
#[derive(Debug, PartialEq)]
pub enum Statement {
    /// select: show every row of the users table.
    Select,
}

/// Splits a statement into words. Any run of spaces or tabs separates two words.
/// The words are slices of the input: nothing is copied.
pub fn words(input: &str) -> Vec<&str> {
    input.split_whitespace().collect()
}

/// Parses one statement. None means "not a statement minipg knows".
pub fn parse(input: &str) -> Option<Statement> {
    match words(input).as_slice() {
        [keyword] if keyword.eq_ignore_ascii_case("select") => Some(Statement::Select),
        _ => None,
    }
}
`;

const PARSER_3 = rs`
//! The parser: turns the text of a statement into a value minipg can work with.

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

/// Parses one statement. None means "not a statement minipg knows".
pub fn parse(input: &str) -> Option<Statement> {
    match words(input).as_slice() {
        [keyword] if keyword.eq_ignore_ascii_case("select") => Some(Statement::Select),
        [keyword, id, name, email] if keyword.eq_ignore_ascii_case("insert") => Some(Statement::Insert {
            id: id.parse().ok()?,
            name: name.to_string(),
            email: email.to_string(),
        }),
        _ => None,
    }
}
`;

const PARSER_4 = rs`
//! The parser: turns the text of a statement into a value minipg can work with.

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

/// Parses one statement. The error is the message Postgres would show after "ERROR:  ".
pub fn parse(input: &str) -> Result<Statement, String> {
    let words = words(input);
    let Some((keyword, rest)) = words.split_first() else {
        return Err(at_end());
    };
    if keyword.eq_ignore_ascii_case("select") {
        parse_select(rest)
    } else if keyword.eq_ignore_ascii_case("insert") {
        parse_insert(rest)
    } else {
        Err(near(keyword))
    }
}

/// select takes nothing after the keyword.
fn parse_select(rest: &[&str]) -> Result<Statement, String> {
    match rest {
        [] => Ok(Statement::Select),
        [extra, ..] => Err(near(extra)),
    }
}

/// insert takes exactly three values: id, name, email.
fn parse_insert(rest: &[&str]) -> Result<Statement, String> {
    match rest {
        [id, name, email] => Ok(Statement::Insert {
            id: parse_integer(id)?,
            name: name.to_string(),
            email: email.to_string(),
        }),
        [_, _, _, extra, ..] => Err(near(extra)),
        _ => Err(at_end()),
    }
}

fn parse_integer(word: &str) -> Result<i32, String> {
    word.parse()
        .map_err(|_| format!("invalid input syntax for type integer: \"{word}\""))
}

fn near(word: &str) -> String {
    format!("syntax error at or near \"{word}\"")
}

fn at_end() -> String {
    "syntax error at end of input".to_string()
}
`;

const mainWith = (body) => rs`
use std::io::{self, Write};

use minipg::meta::{self, MetaCommand};
use minipg::parser;

fn main() {
    let stdin = io::stdin();
    loop {
        print!("minipg=> ");
        io::stdout().flush().expect("could not write to the terminal");

        let mut line = String::new();
        let bytes = stdin.read_line(&mut line).expect("could not read your input");
        if bytes == 0 {
            break; // end of input: Ctrl+D, or the end of a piped file
        }

        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('\\') {
            match meta::parse(line) {
                MetaCommand::Quit => break,
                MetaCommand::Help => print!("{}", meta::HELP),
                MetaCommand::Unknown(name) => {
                    println!("invalid command {name}");
                    println!("Try \\? for help.");
                }
            }
            continue;
        }
` + body + rs`
    }
}
`;

const MAIN_OPTION = mainWith(rs`        match parser::parse(line) {
            Some(statement) => println!("{statement:?}"),
            None => println!("{line}"), // not a statement minipg knows yet: echo it, as before
        }`);

const MAIN_RESULT = mainWith(rs`        match parser::parse(line) {
            Ok(statement) => println!("{statement:?}"),
            Err(message) => println!("ERROR:  {message}"),
        }`);

// ---------- tests ----------

const WORDS_TESTS = rs`
// Step 1: split a statement into words. A library test: it calls minipg::parser directly.
use minipg::parser;

#[test]
fn splits_a_statement_at_spaces() {
    assert_eq!(
        parser::words("insert 1 alice alice@example.com"),
        vec!["insert", "1", "alice", "alice@example.com"],
        "words should return each space-separated word, in order"
    );
}

#[test]
fn many_spaces_and_tabs_count_as_one_separator() {
    assert_eq!(
        parser::words("  select \t  1  "),
        vec!["select", "1"],
        "runs of spaces and tabs, and spaces at the ends, should not produce empty words"
    );
}

#[test]
fn blank_input_has_no_words() {
    assert!(parser::words("   ").is_empty(), "a line of only spaces has no words");
}
`;

const SELECT_TESTS = rs`
// Step 2: parse select.
use minipg::parser::{self, Statement};

#[test]
fn select_is_a_statement() {
    assert_eq!(
        parser::parse("select").expect("\"select\" should parse"),
        Statement::Select,
        "\"select\" should parse into Statement::Select"
    );
}

#[test]
fn keywords_ignore_case() {
    assert_eq!(parser::parse("SELECT").expect("\"SELECT\" should parse"), Statement::Select, "keywords are case-insensitive, like in Postgres");
    assert_eq!(parser::parse("Select").expect("\"Select\" should parse"), Statement::Select, "keywords are case-insensitive, like in Postgres");
}

#[test]
fn spaces_around_the_keyword_are_fine() {
    assert_eq!(parser::parse("  select  ").expect("\"  select  \" should parse"), Statement::Select, "spaces around words do not matter");
}
`;

const REPL_STATEMENTS_2 = rs`
// What minipg prints for a statement. Until there is a table, it shows what it understood.
mod common;

#[test]
fn select_shows_what_minipg_understood() {
    let out = common::run("select\n");
    assert_eq!(out.stdout, "minipg=> Select\nminipg=> ", "for a statement, minipg should print it with Debug formatting, then prompt again");
}
`;

const INSERT_TESTS = rs`
// Step 3: parse insert with its values.
use minipg::parser::{self, Statement};

#[test]
fn insert_has_an_id_a_name_and_an_email() {
    assert_eq!(
        parser::parse("insert 1 alice alice@example.com").expect("this insert should parse"),
        Statement::Insert { id: 1, name: "alice".to_string(), email: "alice@example.com".to_string() },
        "insert 1 alice alice@example.com should give id 1 (a number), name alice, email alice@example.com"
    );
}

#[test]
fn the_insert_keyword_ignores_case() {
    assert_eq!(
        parser::parse("INSERT 2 bob bob@example.com").expect("this insert should parse"),
        Statement::Insert { id: 2, name: "bob".to_string(), email: "bob@example.com".to_string() },
        "INSERT in capitals is the same keyword"
    );
}

#[test]
fn ids_can_be_negative() {
    assert_eq!(
        parser::parse("insert -7 carol carol@example.com").expect("this insert should parse"),
        Statement::Insert { id: -7, name: "carol".to_string(), email: "carol@example.com".to_string() },
        "id is an integer (i32), and integers can be negative"
    );
}
`;

const REPL_STATEMENTS_3 = rs`
// What minipg prints for a statement. Until there is a table, it shows what it understood.
mod common;

#[test]
fn select_shows_what_minipg_understood() {
    let out = common::run("select\n");
    assert_eq!(out.stdout, "minipg=> Select\nminipg=> ", "for a statement, minipg should print it with Debug formatting, then prompt again");
}

#[test]
fn insert_shows_its_values() {
    let out = common::run("insert 1 alice alice@example.com\n");
    assert_eq!(
        out.stdout,
        "minipg=> Insert { id: 1, name: \"alice\", email: \"alice@example.com\" }\nminipg=> ",
        "for an insert, minipg should print the Statement with Debug formatting"
    );
}
`;

const ERROR_TESTS = rs`
// Step 4: syntax errors, worded like Postgres.
use minipg::parser;

/// The message of the error that parse returns for this input.
fn error_for(input: &str) -> String {
    parser::parse(input).expect_err("this input should be an error").to_string()
}

#[test]
fn an_unknown_first_word_is_a_syntax_error() {
    assert_eq!(error_for("hello"), "syntax error at or near \"hello\"", "the error should quote the word that does not fit");
}

#[test]
fn select_takes_no_values() {
    assert_eq!(error_for("select 1"), "syntax error at or near \"1\"", "select takes nothing after it, so the error is at the first extra word");
}

#[test]
fn insert_with_too_few_values_ends_too_early() {
    assert_eq!(error_for("insert 1 alice"), "syntax error at end of input", "insert needs three values; the statement ended before the email");
}

#[test]
fn insert_with_too_many_values_points_at_the_extra_one() {
    assert_eq!(error_for("insert 1 alice a@example.com more"), "syntax error at or near \"more\"", "the fourth value is the one that does not fit");
}

#[test]
fn the_id_must_be_an_integer() {
    assert_eq!(error_for("insert one alice a@example.com"), "invalid input syntax for type integer: \"one\"", "a non-number id gets Postgres's integer message");
}
`;

const REPL_ERRORS = rs`
// Step 4: minipg prints errors like Postgres: "ERROR:", two spaces, the message.
mod common;

#[test]
fn errors_are_printed_like_postgres() {
    let out = common::run("hello\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ",
        "a bad statement should print ERROR:, two spaces, the message, then prompt again"
    );
}

#[test]
fn an_error_does_not_stop_minipg() {
    let out = common::run("hello\nselect\n");
    assert!(out.stdout.ends_with("minipg=> Select\nminipg=> "), "after an error minipg should keep going. Got {:?}", out.stdout);
}
`;

// The p3-01 tests that expected an echo. Statements are parsed now, so they change on purpose.
const PROMPT_TESTS_V2 = rs`
// The prompt. Updated in p4-01: minipg no longer echoes lines, it parses them.
mod common;

#[test]
fn prints_the_prompt() {
    let out = common::run("");
    assert!(
        out.stdout.starts_with("minipg=> "),
        "minipg should start by printing the prompt \"minipg=> \" (with a space, no newline), but printed {:?}",
        out.stdout
    );
}

#[test]
fn answers_the_line_you_type() {
    let out = common::run("hello\n");
    assert!(
        out.stdout.starts_with("minipg=> ERROR:  syntax error at or near \"hello\"\n"),
        "after the prompt, minipg should answer the line it read. \"hello\" is not a statement. It printed {:?}",
        out.stdout
    );
}
`;

const LOOP_TESTS_V2 = rs`
// Keep reading until the input ends. Updated in p4-01: lines are parsed, not echoed.
mod common;

#[test]
fn prompts_again_after_each_line() {
    let out = common::run("hello\nworld\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ERROR:  syntax error at or near \"world\"\nminipg=> ",
        "minipg should print a prompt, answer the line, and repeat; at the end of input it stops"
    );
}

#[test]
fn stops_at_the_end_of_input() {
    let out = common::run("a\n");
    assert!(out.finished, "minipg was still running 3 seconds after its input ended. Check what read_line returns at the end of input.");
}

#[test]
fn ignores_blank_lines_and_extra_spaces() {
    let out = common::run("\n   \n  hello  \n");
    assert_eq!(
        out.stdout,
        "minipg=> minipg=> minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ",
        "blank lines should only print a new prompt, and spaces around a line should be trimmed"
    );
}
`;

const QUIT_TESTS_V2 = rs`
// \q quits. Updated in p4-01: lines are parsed, not echoed.
mod common;

#[test]
fn backslash_q_quits() {
    let out = common::run("hello\n\\q\nb\n");
    assert!(out.finished, "minipg should exit after \\q");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ",
        "after \\q minipg should stop at once: no more prompts, and \"b\" should never be read"
    );
}

#[test]
fn backslash_q_with_spaces_around_it_quits() {
    let out = common::run("  \\q  \nb\n");
    assert_eq!(out.stdout, "minipg=> ", "\"  \\q  \" is still \\q once trimmed");
}
`;

export default {
  goal: 'Understand what a parser does and how Postgres turns SQL text into a parse tree, then write minipg\'s first parser: words in, a Statement out, and Postgres-style syntax errors.',
  sections: [
    {
      type: 'read', id: 'parsing', title: 'From text to meaning',
      blocks: [
        '`insert 1 alice alice@example.com` arrives in minipg as 32 bytes. Before minipg can store anything, it has to find out what those bytes **mean**: which command, and which values. This step is called parsing.',
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="The text insert 1 alice alice@example.com is split into four words, then parsed into a Statement Insert with id 1, name alice and email alice@example.com">
  <text x="10" y="18" class="lbl">1. text: bytes in a String</text>
  <rect x="10" y="26" width="300" height="30" rx="3" class="box"/><text x="20" y="46" class="mono">insert 1 alice alice@example.com</text>
  <path class="arrow" d="M160 58 V84"/><text x="170" y="76" class="lbl">split into words (tokens)</text>
  <text x="10" y="96" class="lbl">2. words: Vec&lt;&amp;str&gt;</text>
  <rect x="10" y="104" width="64" height="30" class="lend"/><text x="20" y="124" class="mono">insert</text>
  <rect x="78" y="104" width="30" height="30" class="lend"/><text x="88" y="124" class="mono">1</text>
  <rect x="112" y="104" width="54" height="30" class="lend"/><text x="120" y="124" class="mono">alice</text>
  <rect x="170" y="104" width="140" height="30" class="lend"/><text x="178" y="124" class="mono">alice@example.com</text>
  <path class="arrow" d="M310 119 H360"/><text x="318" y="108" class="lbl">parse</text>
  <text x="370" y="96" class="lbl">3. meaning: a Statement</text>
  <rect x="370" y="104" width="260" height="96" rx="3" class="hot"/>
  <text x="382" y="126" class="mono">Statement::Insert {</text>
  <text x="398" y="146" class="mono">id: 1,         (an i32)</text>
  <text x="398" y="166" class="mono">name: "alice",</text>
  <text x="398" y="186" class="mono">email: "alice@example.com" }</text>
</svg>`, caption: 'First cut the text into words, then decide what the words mean. The result is a value that the rest of minipg can match on.' },
        { terms: [
          ['token', 'A token is one meaningful piece of the text, such as a keyword, a number or a name. In minipg, tokens are words.'],
          ['lexer', 'The lexer cuts text into tokens. It is also called a scanner or tokenizer.'],
          ['parser', 'The parser checks that the tokens follow the rules and builds a value describing them.'],
          ['grammar', 'The grammar is the rules for which sequences of tokens are valid statements.'],
          ['syntax tree', 'The syntax tree is the value a parser builds. For us, it is a `Statement` enum.'],
        ] },
        'Splitting into words is one line of Rust:',
        { code: rs`
fn main() {
    let line = String::from("insert  1 alice   alice@example.com");
    let words: Vec<&str> = line.split_whitespace().collect();
    println!("{words:?}");
    println!("{} words", words.len());
}`, run: true },
        { terms: [
          ['`let words: Vec<&str> = ...`', 'The `: Vec<&str>` after the name is a **type annotation**. It tells `collect` which collection to build.'],
          ['`.collect()`', '`.collect()` gathers every item of an iterator into a collection.'],
          ['`words.len()`', '`words.len()` is the number of items in the `Vec`.'],
        ] },
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="The words vector holds four slices, each a pointer and length into the line's heap buffer. No text is copied">
  <text x="10" y="18" class="lbl">heap: the line's bytes (one buffer)</text>
  <rect x="10" y="26" width="620" height="30" class="box"/><text x="18" y="46" class="mono">i n s e r t _ _ 1 _ a l i c e _ _ _ a l i c e @ e x a m p l e . c o m</text>
  <text x="10" y="92" class="lbl">heap: the Vec's buffer, 4 slices of 16 bytes</text>
  <rect x="10" y="100" width="150" height="40" class="lend"/><text x="18" y="125" class="mono">ptr | len 6</text>
  <rect x="160" y="100" width="150" height="40" class="lend"/><text x="168" y="125" class="mono">ptr | len 1</text>
  <rect x="310" y="100" width="150" height="40" class="lend"/><text x="318" y="125" class="mono">ptr | len 5</text>
  <rect x="460" y="100" width="170" height="40" class="lend"/><text x="468" y="125" class="mono">ptr | len 17</text>
  <path class="arrow-b" d="M30 100 V58"/><path class="arrow-b" d="M180 100 L134 58"/><path class="arrow-b" d="M330 100 L170 58"/><path class="arrow-b" d="M480 100 L290 58"/>
  <text x="10" y="162" class="lbl">each &amp;str borrows the line, so the line must live as long as the words</text>
</svg>`, caption: 'Each word points into the line. No text is copied.' },
        { mem: '`Vec<&str>` holds one 16-byte slice per word: a pointer into the line and a length. The text itself is never copied, so splitting a line costs one small allocation for the Vec. Because the words borrow the line, the line must stay alive while you use them. The line is dropped when the loop goes round again, so the `Statement` we build will hold owned `String`s.' },
      ],
    },
    {
      type: 'read', id: 'postgres', title: 'How Postgres parses',
      blocks: [
        'Postgres does the same two steps with bigger tools. A lexer generated by `flex` cuts the text into tokens. A parser generated by `bison` from a grammar file checks the tokens and builds a **raw parse tree** out of C structs like `SelectStmt` and `InsertStmt`.',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Postgres: query text goes to the lexer scan.l, then the grammar gram.y, which builds a raw parse tree. Parse analysis then looks up tables in the catalog and builds a Query, which goes to the planner. minipg now has the first three steps">
  <rect x="10" y="20" width="110" height="50" rx="3" class="box"/><text x="65" y="42" text-anchor="middle" class="t">query text</text><text x="65" y="60" text-anchor="middle" class="lbl">a C string</text>
  <rect x="150" y="20" width="110" height="50" rx="3" class="hot"/><text x="205" y="42" text-anchor="middle" class="t">lexer</text><text x="205" y="60" text-anchor="middle" class="mono">scan.l</text>
  <rect x="290" y="20" width="110" height="50" rx="3" class="hot"/><text x="345" y="42" text-anchor="middle" class="t">grammar</text><text x="345" y="60" text-anchor="middle" class="mono">gram.y</text>
  <rect x="430" y="20" width="200" height="50" rx="3" class="hot"/><text x="530" y="42" text-anchor="middle" class="t">raw parse tree</text><text x="530" y="60" text-anchor="middle" class="mono">InsertStmt, SelectStmt</text>
  <path class="arrow" d="M120 45 H148"/><path class="arrow" d="M260 45 H288"/><path class="arrow" d="M400 45 H428"/>
  <path class="arrow" d="M530 70 V110"/>
  <rect x="430" y="112" width="200" height="50" rx="3" class="ghost"/><text x="530" y="134" text-anchor="middle" class="t">parse analysis</text><text x="530" y="152" text-anchor="middle" class="lbl">does table users exist?</text>
  <rect x="230" y="112" width="160" height="50" rx="3" class="ghost"/><text x="310" y="134" text-anchor="middle" class="t">Query</text><text x="310" y="152" text-anchor="middle" class="lbl">then rewrite, plan</text>
  <path class="arrow" d="M430 137 H392"/>
  <rect x="10" y="190" width="620" height="50" rx="3" class="frame"/>
  <text x="20" y="212" class="lbl">minipg today:</text>
  <text x="120" y="212" class="mono">words()</text><text x="190" y="212" class="lbl">is our lexer,</text>
  <text x="290" y="212" class="mono">parse()</text><text x="360" y="212" class="lbl">our grammar,</text>
  <text x="460" y="212" class="mono">Statement</text><text x="535" y="212" class="lbl">our tree.</text>
  <text x="20" y="230" class="lbl">There is one built-in table, so nothing needs a lookup and there is no analysis step yet.</text>
</svg>`, caption: 'Orange boxes are the steps minipg has after this lesson. Dashed boxes are Postgres steps that we add later.' },
        { pg: 'The lexer is `src/backend/parser/scan.l` and the grammar is `src/backend/parser/gram.y`, about 20,000 lines of rules. `raw_parser()` in `parser.c` runs them and returns a list of `RawStmt`, each wrapping a node such as `SelectStmt` (defined in `src/include/nodes/parsenodes.h`). The grammar checks only the **shape** of the statement. Whether table `users` exists is checked afterwards, in parse analysis (`analyze.c`), which reads the system catalog.' },
        'Our grammar is small enough to write as a table. Keywords ignore case, as in SQL, so `SELECT` and `select` are the same word.',
        { table: { head: ['Statement', 'Words', 'Example'], rows: [
          ['select', '`select`', '`select`'],
          ['insert', '`insert` id name email', '`insert 1 alice alice@example.com`'],
        ] } },
        'There is one table, `users`, with three columns. Until part 11 it is built in, so statements do not name it.',
        { table: { head: ['Column', 'Type', 'Rule'], rows: [
          ['`id`', 'integer (`i32`)', 'unique'],
          ['`name`', 'text', 'up to 32 bytes'],
          ['`email`', 'text', 'up to 255 bytes'],
        ] } },
        { philosophy: 'Our statements are not SQL yet. A word splitter and a `match` are enough to learn what a parser is for. In part 11, once the rest of the database exists to run them, we write a real lexer and a recursive descent parser for `INSERT INTO users VALUES (...)`.', title: 'Start simple' },
      ],
    },
    {
      type: 'read', id: 'patterns', title: 'Matching on a list of words',
      blocks: [
        'Rust can `match` on the shape of a slice. A pattern like `[keyword, id, name, email]` matches only a slice of exactly four elements and names each one. So one line of Rust can express a whole grammar rule.',
        { code: rs`
fn describe(words: &[&str]) -> String {
    match words {
        [] => "nothing".to_string(),
        [one] => format!("one word: {one}"),
        [first, second] => format!("two words: {first} then {second}"),
        [first, ..] => format!("{} words, starting with {first}", words.len()),
    }
}

fn main() {
    println!("{}", describe(&[]));
    println!("{}", describe(&["select"]));
    println!("{}", describe(&["insert", "1"]));
    println!("{}", describe(&["insert", "1", "alice", "a@example.com"]));
}`, run: true },
        { terms: [
          ['`&[&str]`', '`&[&str]` is a slice of `&str` values, a borrowed view of a list of words (lesson 1.8).'],
          ['`..` in a pattern', '`[first, ..]` matches every slice with at least one item. `..` stands for any number of further items, including none.'],
          ['`&["select"]`', '`&["select"]` is a borrowed array literal. Rust turns it into a slice when the function wants one.'],
        ] },
        'A **match guard** adds a condition to a pattern with `if`. The arm only matches when the shape fits and the condition is true:',
        { code: rs`
fn is_select(words: &[&str]) -> bool {
    match words {
        [keyword] if keyword.eq_ignore_ascii_case("select") => true,
        _ => false,
    }
}

fn main() {
    println!("{}", is_select(&["select"]));
    println!("{}", is_select(&["SELECT"]));
    println!("{}", is_select(&["select", "1"]));
    println!("{}", is_select(&["hello"]));
}`, run: true },
        'Turning the id from text into a number can fail, because `"abc"` is not a number. `str::parse` returns a `Result`. `.ok()` turns it into an `Option`, and `?` inside a function that returns `Option` stops early with `None`:',
        { code: rs`
fn id_of(word: &str) -> Option<i32> {
    let id: i32 = word.parse().ok()?;
    Some(id)
}

fn main() {
    println!("{:?}", id_of("42"));
    println!("{:?}", id_of("-7"));
    println!("{:?}", id_of("abc"));
    println!("{:?}", id_of("99999999999"));
}`, run: true },
        { mem: '`"42"` is two bytes, `0x34 0x32`. `parse::<i32>()` walks them, turns each digit into its value and computes 4 times 10 plus 2. The result is 4 bytes in a register, `0x0000002A`. `"99999999999"` does not fit in 32 bits, so parse returns an error instead of wrapping around.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-slice-pattern', q: 'What does this print?', code: rs`
fn main() {
    let words = ["insert", "1", "alice"];
    match words.as_slice() {
        [kw, id, name, email] => println!("{kw} {id} {name} {email}"),
        [kw, ..] => println!("{kw} with {} words", words.len()),
        [] => println!("empty"),
    }
}`, choices: ['`insert 1 alice` and an empty email', '`insert with 3 words`', '`empty`'], answer: 1,
          explain: 'The four-element pattern needs exactly four words, so it does not match. `[kw, ..]` matches any slice with at least one element.' },
        { id: 'q-copy', q: '`words("insert 1 alice a@example.com")` returns a `Vec<&str>`. How many bytes of text does it copy?', choices: ['All of them, into four new Strings', 'None, because each &str points into the original text', 'Only the first word'], answer: 1,
          explain: 'A `&str` is a pointer and a length into existing bytes. Only the Vec of slices is allocated.' },
        { id: 'q-gram', q: 'In Postgres, which step notices that table `nosuch` does not exist in `SELECT * FROM nosuch`?', choices: ['The lexer, scan.l', 'The grammar, gram.y', 'Parse analysis, after the raw parse tree is built'], answer: 2,
          explain: 'The grammar checks only the shape, and `FROM nosuch` has a valid shape. Parse analysis looks the name up in the catalog and reports `relation "nosuch" does not exist`.' },
        { id: 'q-option-q', q: 'What does `id_of("abc")` return?', code: rs`
fn id_of(word: &str) -> Option<i32> {
    let id: i32 = word.parse().ok()?;
    Some(id + 1)
}

fn main() {
    println!("{:?}", id_of("abc"));
}`, choices: ['`None`', '`Some(1)`', 'It panics'], answer: 0,
          explain: '`parse` fails, `.ok()` makes that `None`, and `?` returns `None` from the function at once. `Some(id + 1)` never runs.' },
      ],
    },
    {
      type: 'task', id: 't-words', kind: 'build', title: 'Split a statement into words',
      focus: 'src/parser.rs',
      blocks: [
        'Start the parser module. Create `src/parser.rs` with a function `pub fn words(input: &str) -> Vec<&str>`, and declare the module in `src/lib.rs`.',
        'Read `tests/parser_words.rs`. Several spaces or tabs in a row count as one separator, and a blank line has no words. main does not change in this step.',
      ],
      newHere: [
        { name: '`use minipg::parser;`', what: '`use minipg::parser;` brings the library module `parser` into the test file, so the test can call `parser::words`. The module does not exist yet, and you create it in this step.' },
        { name: '`vec!["insert", "1"]`', what: '`vec![...]` is a macro that builds a `Vec` with the listed items (lesson 1.12). The test compares your result with it.' },
        { name: '`Vec<&str>`', what: '`Vec<&str>` is a growable list (lesson 1.12) of `&str` slices. Each slice points at some bytes of the input text.' },
        { name: '`.collect()`', what: '`.collect()` gathers an iterator\'s items into a collection. The type you ask for, here the return type `Vec<&str>`, decides which collection it builds.' },
      ],
      tests: { 'tests/parser_words.rs': WORDS_TESTS },
      solution: { 'src/lib.rs': LIB, 'src/parser.rs': PARSER_1 },
      why: [
        { name: 'A new module, `src/parser.rs`',
          what: '`pub mod parser;` in `lib.rs` adds the module, and its code lives in `src/parser.rs`.',
          why: 'Parsing is a new job, so it gets its own file next to `meta`. Being part of the library lets the tests in `tests/` call it.' },
        { name: '`words` returns `Vec<&str>`',
          what: 'Each word is a slice that points into `input`.',
          why: 'A `Vec<String>` would copy every word to the heap. Slices copy no text, so splitting costs one small allocation for the `Vec`. The cost is that `input` must stay alive while you use the words.' },
        { name: 'No lifetime written in the signature',
          what: '`fn words(input: &str) -> Vec<&str>` returns references, and Rust must know what they borrow from.',
          why: 'With exactly one reference coming in, Rust assumes the references going out borrow from it. This rule is called **lifetime elision**. It lets you leave out the full form, `fn words<\'a>(input: &\'a str) -> Vec<&\'a str>`.' },
        { name: '`split_whitespace().collect()`',
          what: '`split_whitespace().collect()` splits at any run of spaces or tabs and gathers the words.',
          why: '`split(\' \')` would give empty words for two spaces in a row and keep tabs inside words. The test checks both cases.' },
        { name: 'The whole list, built up front',
          what: '`words` builds the whole `Vec` before it returns.',
          why: 'Returning an iterator would need syntax we have not met yet. The next step matches on the list\'s shape, such as "exactly four words", which needs a slice. A statement has a handful of words, so the `Vec` costs nothing you would notice.' },
        { name: '`words` is its own function',
          what: '`words` keeps splitting separate from deciding what the words mean.',
          why: 'This mirrors the lexer and parser split from the reading. You can test the splitting on its own, and part 11 replaces it with a real lexer without touching the rest.' },
      ],
      hints: [
        'A new file becomes a module only when `lib.rs` declares it. Add `pub mod parser;` under `pub mod meta;`.',
        '`str` has a method that splits on any run of whitespace and skips empty pieces. You used it in the last lesson to find the first word.',
        '`split_whitespace()` gives an iterator. `.collect()` gathers an iterator into a collection, and the return type `Vec<&str>` tells it which one.',
        { code: rs`
pub fn words(input: &str) -> Vec<&str> {
    input.split_whitespace() // ... gather into a Vec
}` },
      ],
      after: [
        'This function has a lifetime even though you did not write one. `Vec<&str>` borrows from `input`. Rust works that out from the signature: with one reference in and references out, the output must come from the input.',
      ],
    },
    {
      type: 'task', id: 't-select', kind: 'build', title: 'Parse select',
      focus: 'src/parser.rs', tryInput: 'select\nSELECT\nselect 1\n\\q\n',
      blocks: [
        'Add the syntax tree and the first grammar rule. In `src/parser.rs`, add a `pub enum Statement` with one variant, `Select`, and `pub fn parse(input: &str) -> Option<Statement>`.',
        'Then use it in main: for a line that is not a meta-command, print the statement with `{:?}` when `parse` returns `Some`, and keep echoing the line when it returns `None`. Errors come in step 4.',
        { terminal: 'minipg=> select\nSelect\nminipg=> SELECT\nSelect\nminipg=> select 1\nselect 1\nminipg=> ' },
        'Read `tests/parser_select.rs` and `tests/repl_statements.rs`.',
      ],
      newHere: [
        { name: '`use minipg::parser::{self, Statement};`', what: 'This imports the module `parser` and its type `Statement`, as in lesson 3.2.' },
        { name: '`.expect("...")` in the tests', what: '`.expect("...")` takes the value out of `Some`, or fails the test with the message on `None` (lesson 1.11). Here it opens the `Option` that `parse` returns.' },
        { name: '`Option<Statement>`', what: '`Option<Statement>` is either `Some(statement)` or `None` (lesson 1.10). Here `None` means "not a statement minipg knows".' },
        { name: '`.as_slice()`', what: '`.as_slice()` gives a `&[&str]` view of a `Vec<&str>`, with the same items borrowed. Slice patterns like `[keyword]` need a slice, and a `Vec` itself does not match them.' },
        { name: 'Slice patterns and `if` guards', what: '`[keyword]` matches exactly one item and names it. An `if ...` after a pattern adds a condition, as in the reading above.' },
        { name: '`eq_ignore_ascii_case("select")`', what: '`"SELECT".eq_ignore_ascii_case("select")` is `true`. It compares two texts and treats upper and lower case ASCII letters as equal.' },
      ],
      tests: { 'tests/parser_select.rs': SELECT_TESTS, 'tests/repl_statements.rs': REPL_STATEMENTS_2 },
      solution: { 'src/parser.rs': PARSER_2, 'src/main.rs': MAIN_OPTION },
      why: [
        { name: 'An enum with one variant',
          what: '`Statement` has only `Select` for now.',
          why: 'A one-variant enum looks odd, but it is the syntax tree that grows. Insert joins it in the next step, and main already matches on the type.' },
        { name: '`Option` for the result',
          what: '`parse` answers `Some(statement)` or `None`.',
          why: '`Option` is the simplest way to say "maybe", but it cannot say why parsing failed. Step 4 switches to `Result` to carry Postgres\'s message.' },
        { name: '`match words(input).as_slice()`',
          what: 'This builds the word list and matches on a slice of it.',
          why: 'Rust can match the shape of a slice, and it cannot match the shape of a `Vec`. The `Vec` from `words` lives until the end of the `match`, so the slice stays valid in every arm.' },
        { name: 'A guard with `eq_ignore_ascii_case`',
          what: '`[keyword] if keyword.eq_ignore_ascii_case("select")` matches one word in any case.',
          why: 'The pattern `["select"]` matches only lower case, and the test sends `SELECT`. `keyword.to_lowercase() == "select"` works but allocates a new `String` each time. SQL keywords are plain ASCII, so the ASCII comparison is enough.' },
        { name: '`_ => None`',
          what: '`_ => None` answers "not known" for every other shape of input.',
          why: '`match` must cover every case, and the list of words can have any length.' },
        { name: 'Main prints the statement or the line',
          what: 'A known statement prints its debug form, such as `Select`. Unknown text is echoed as before.',
          why: 'There is no table yet, so printing what the parser understood is the most useful answer. The echo for `None` keeps the tests from part 3 green until step 4 replaces it.' },
        { name: '`parser::parse` with the module name',
          what: 'Main imports the module and calls `parser::parse(line)`.',
          why: '`meta` and `parser` both have a function called `parse`. Writing the module name each time shows which one runs.' },
      ],
      hints: [
        'The tests compare with `assert_eq!` and print with `{:?}`, so the enum needs `#[derive(Debug, PartialEq)]`.',
        'Inside `parse`, call `words(input)` and match on `.as_slice()`. Patterns like `[keyword]` work on slices and do not work on a `Vec` directly.',
        'Use a match guard for the keyword, `[keyword] if keyword.eq_ignore_ascii_case("select") => ...`, and `_ => None` for everything else.',
        { code: rs`
// src/main.rs, after the backslash block
match parser::parse(line) {
    Some(statement) => println!("{statement:?}"),
    None => // the old echo
}` },
        'main needs `use minipg::parser;`. Call it as `parser::parse`, so it is not confused with `meta::parse`.',
      ],
    },
    {
      type: 'task', id: 't-insert', kind: 'build', title: 'Parse insert with its values',
      focus: 'src/parser.rs', tryInput: 'insert 1 alice alice@example.com\ninsert one alice a@b.c\n\\q\n',
      blocks: [
        'Add the second rule: `insert <id> <name> <email>`. The variant carries the values, with the id as a number:',
        { code: rs`
Insert { id: i32, name: String, email: String },`, file: 'src/parser.rs' },
        'If the id is not a number, `parse` returns `None` for now (main echoes the line). main needs no change, because it already prints any statement with `{:?}`.',
        { terminal: 'minipg=> insert 1 alice alice@example.com\nInsert { id: 1, name: "alice", email: "alice@example.com" }\nminipg=> ' },
        'Read `tests/parser_insert.rs`. `tests/repl_statements.rs` is replaced with a version that also checks an insert.',
      ],
      newHere: [
        { name: '`Insert { id: i32, name: String, email: String }`', what: 'This is an enum variant with named fields, like a small struct inside the enum. You build one with `Statement::Insert { id: 1, name: ..., email: ... }`.' },
        { name: '`i32`', what: '`i32` is a whole number stored in 32 bits with a sign, from about -2.1 billion to 2.1 billion (lesson 1.2).' },
        { name: '`id.parse()` and `.ok()?`', what: '`id.parse().ok()?` turns text into a number, or returns `None` from the function. `parse` gives a `Result`, `.ok()` makes it an `Option`, and `?` stops on `None`.' },
        { name: 'The debug form of a variant with fields', what: '`{:?}` prints `Insert { id: 1, name: "alice", email: "alice@example.com" }`, with text fields in quotes. `tests/repl_statements.rs` expects exactly that.' },
      ],
      tests: { 'tests/parser_insert.rs': INSERT_TESTS, 'tests/repl_statements.rs': REPL_STATEMENTS_3 },
      solution: { 'src/parser.rs': PARSER_3 },
      why: [
        { name: 'Named fields',
          what: 'The `Insert` variant names each value.',
          why: 'In a tuple variant like `Insert(i32, String, String)`, only the order tells the two `String`s apart, and swapping name and email would compile. Named fields make the code that reads them say `name` and `email`.' },
        { name: '`id: i32`',
          what: 'The id is a 32-bit signed number.',
          why: 'Postgres\'s `integer` type is 4 bytes and signed, which is exactly `i32`. The test inserts id `-7`, so an unsigned `u32` would fail. `i64` matches Postgres\'s `bigint`, a different type.' },
        { name: '`name` and `email` are `String`',
          what: '`.to_string()` copies each `&str` word of the line into a new `String`.',
          why: 'The line is dropped at the end of each loop round, and the statement becomes a stored row later. A `Statement` holding `&str` would need a lifetime and could not outlive the line. The cost is two small heap copies per insert.' },
        { name: '`id: id.parse().ok()?`',
          what: 'This turns the id word into an `i32`. At a bad value, `?` makes `parse` return `None`.',
          why: 'The field type `i32` tells `parse` which number to produce, so no `::<i32>` is needed. Returning `None` loses the reason, and step 4 fixes that.' },
        { name: 'A four-word pattern with a guard',
          what: '`[keyword, id, name, email] if keyword.eq_ignore_ascii_case("insert")` matches exactly four words that start with `insert`.',
          why: 'The pattern checks the count and names each value in one line. That line reads like the grammar rule in the table above.' },
        { name: 'Main stays the same',
          what: 'Main already prints any statement with `{:?}`.',
          why: '`#[derive(Debug)]` writes the printing code for every variant, including the new one.' },
      ],
      hints: [
        'Add one more arm to the match, with a four-word pattern and a guard on the keyword.',
        'The id is a `&str` like `"1"`. `id.parse()` turns it into a number. The type of the field (`i32`) tells Rust which kind of number. `.ok()?` returns `None` from `parse` if it fails.',
        'The name and email are `&str` slices of the line, but the variant holds `String`s, because a `Statement` must outlive the line. Use `.to_string()` to make owned copies.',
        { code: rs`
[keyword, id, name, email] if keyword.eq_ignore_ascii_case("insert") => Some(Statement::Insert {
    id: id.parse().ok()?,
    name: // ...
    email: // ...
}),` },
      ],
      after: [
        'This is the first time minipg copies data. `.to_string()` allocates heap memory for the name and the email. The words cost nothing because they point into the line, but a row that we keep must own its bytes.',
      ],
    },
    {
      type: 'read', id: 'errors', title: 'Saying what went wrong, like Postgres',
      blocks: [
        '`None` tells main that parsing failed, but it does not say **why**. When a statement is wrong, Postgres says where it stopped making sense:',
        { terminal: 'postgres=# hello;\nERROR:  syntax error at or near "hello"\nLINE 1: hello;\n        ^\npostgres=# select 1 from;\nERROR:  syntax error at end of input\nLINE 1: select 1 from;\n                     ^\npostgres=# insert into users values (\'one\', \'alice\', \'a@b.c\');\nERROR:  invalid input syntax for type integer: "one"' },
        'minipg will use the same three messages:',
        { table: { head: ['Input', 'Message'], rows: [
          ['a word that does not fit', '`syntax error at or near "hello"`'],
          ['the statement ended too early', '`syntax error at end of input`'],
          ['a value that is not an integer', '`invalid input syntax for type integer: "one"`'],
        ] } },
        'To carry a message, `parse` returns `Result<Statement, String>` instead of `Option<Statement>`, so the answer is `Ok(statement)` or `Err(message)`. main prints `ERROR:`, two spaces, and the message.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="The parser takes the first word. select must be followed by nothing. insert must be followed by exactly three values. Anything else is an error at the word that does not fit, or at the end">
  <rect x="10" y="60" width="110" height="44" rx="3" class="box"/><text x="65" y="87" text-anchor="middle" class="mono">first word?</text>
  <path class="arrow" d="M120 70 L190 30"/><rect x="190" y="12" width="150" height="36" rx="3" class="ok"/><text x="265" y="35" text-anchor="middle" class="mono">select</text>
  <path class="arrow" d="M120 82 H188"/><rect x="190" y="64" width="150" height="36" rx="3" class="ok"/><text x="265" y="87" text-anchor="middle" class="mono">insert</text>
  <path class="arrow" d="M120 96 L190 134"/><rect x="190" y="118" width="150" height="36" rx="3" class="err"/><text x="265" y="141" text-anchor="middle" class="mono">at or near "it"</text>
  <path class="arrow" d="M340 30 H378"/><text x="386" y="26" class="lbl">nothing after: Ok(Select)</text><text x="386" y="44" class="lbl">anything after: near the first extra word</text>
  <path class="arrow" d="M340 82 H378"/><text x="386" y="78" class="lbl">3 values: Ok(Insert), if the id is a number</text><text x="386" y="96" class="lbl">fewer: at end of input</text><text x="386" y="114" class="lbl">more: near the 4th value</text>
</svg>`, caption: 'Every way to fail has its own message.' },
        'Two tools make the code short. `split_first` splits a slice into its first element and the rest, and `let ... else` handles the case where the pattern does not match:',
        { code: rs`
fn main() {
    let words = ["insert", "1", "alice"];
    let Some((keyword, rest)) = words.split_first() else {
        println!("no words at all");
        return;
    };
    println!("keyword {keyword}, then {rest:?}");
}`, run: true },
        '`map_err` changes the error inside a `Result`, so a failed `parse::<i32>()` becomes our message:',
        { code: rs`
fn integer(word: &str) -> Result<i32, String> {
    word.parse()
        .map_err(|_| format!("invalid input syntax for type integer: \"{word}\""))
}

fn main() {
    println!("{:?}", integer("12"));
    println!("{:?}", integer("one"));
}`, run: true },
        { terms: [
          ['`|_| format!(...)`', '`|_| format!(...)` is a **closure** (lesson 1.12), a small function written in place. `map_err` calls it with the old error, and `_` means the closure ignores it.'],
          ['`\\"` inside a string', '`\\"` is a double quote that does not end the string. The message uses it to show the word in quotes.'],
        ] },
        { pg: 'Postgres also prints a `LINE 1:` and a caret under the exact spot. To do that it keeps the byte offset of every token from the lexer. Our words do not carry positions. The lexer in part 11 will add them.' },
      ],
    },
    {
      type: 'task', id: 't-errors', kind: 'build', title: 'Report syntax errors like Postgres',
      focus: 'src/parser.rs', tryInput: 'hello\nselect 1\ninsert 1 alice\ninsert one alice a@b.c\nselect\n\\q\n',
      blocks: [
        'Change `parse` to return `Result<Statement, String>`, with the messages from the table above. In main, print `ERROR:  <message>` instead of echoing.',
        { terminal: 'minipg=> hello\nERROR:  syntax error at or near "hello"\nminipg=> insert 1 alice\nERROR:  syntax error at end of input\nminipg=> select\nSelect\nminipg=> ' },
        'Read `tests/parser_errors.rs` and `tests/repl_errors.rs`.',
        { note: 'This step changes what minipg does. It no longer echoes lines it does not understand. Three test files from lesson 3.1 expected the echo, so they are replaced with updated versions under the same names: `tests/repl_prompt.rs`, `tests/repl_loop.rs` and `tests/repl_quit.rs`. Open them to see what changed.', title: 'Old tests, updated' },
        'One way to organise it: `parse` takes the first word and passes the rest to `parse_select(rest)` or `parse_insert(rest)`. Small helpers `near(word)` and `at_end()` build the two syntax messages, so the wording is in one place.',
      ],
      newHere: [
        { name: '`.expect_err("...")`', what: '`.expect_err("...")` takes the error out of an `Err`, or fails the test with the message on `Ok`. It is the opposite of `.expect`.' },
        { name: '`Result<Statement, String>`', what: '`Result<Statement, String>` is either `Ok(statement)` or `Err(message)` (lesson 1.11). The message is a `String`.' },
        { name: '`split_first()` and `let ... else`', what: '`split_first` gives `Some((first, rest))`, or `None` for an empty slice. `let PATTERN = value else { ... };` runs the `else` block when the pattern does not match, and that block must leave the function.' },
        { name: '`[extra, ..]` and `[_, _, _, extra, ..]`', what: '`[extra, ..]` names the first item, and `[_, _, _, extra, ..]` names the fourth. `_` matches one item without naming it. `..` stands for any number of further items, including none.' },
        { name: '`map_err(|_| ...)`', what: '`map_err` changes the error inside a `Result` and leaves an `Ok` alone. Its closure `|_| ...` ignores its argument, the original error (lesson 1.12).' },
        { name: '`\\"` inside a string', what: '`"near \\"{word}\\""` contains the word in quotes. The backslash stops each `\\"` from ending the string.' },
        { name: 'Replaced test files', what: '`tests/repl_prompt.rs`, `repl_loop.rs` and `repl_quit.rs` are new versions, each starting with an `Updated in p4-01` comment. They expect `ERROR:` lines where the old ones expected an echo.' },
      ],
      tests: {
        'tests/parser_errors.rs': ERROR_TESTS,
        'tests/repl_errors.rs': REPL_ERRORS,
        'tests/repl_prompt.rs': PROMPT_TESTS_V2,
        'tests/repl_loop.rs': LOOP_TESTS_V2,
        'tests/repl_quit.rs': QUIT_TESTS_V2,
      },
      solution: { 'src/parser.rs': PARSER_4, 'src/main.rs': MAIN_RESULT },
      why: [
        { name: '`Result` replaces `Option`',
          what: 'A failure now carries a message.',
          why: 'Postgres says what went wrong, and `None` cannot. A plain `String` is the simplest error to start with. Lesson 4.2 shows its problems and replaces it with an error enum.' },
        { name: '`let Some((keyword, rest)) = words.split_first() else { ... }`',
          what: 'This takes the first word, or returns "at end of input" when there are no words.',
          why: 'A `match` would push the whole rest of the function one level deeper. The REPL already skips blank lines, but `parse` is a library function, and a test may call it with `""`.' },
        { name: 'One function per statement',
          what: '`parse` picks the statement by its keyword and hands the remaining words to `parse_select` or `parse_insert`.',
          why: 'Each statement has its own errors, and one `match` with every case would get long. Hand-written parsers usually grow one small function per rule. The helpers have no `pub`, so they stay private to the module.' },
        { name: '`if` / `else if` on the keyword',
          what: '`parse` compares the keyword with `select`, then `insert`, ignoring case.',
          why: 'A `match` with literal patterns cannot ignore case, so every arm would need a guard. Two `if`s are easier to read.' },
        { name: '`parse_select`: `[]` and `[extra, ..]`',
          what: '`parse_select` accepts nothing after `select`. Anything else is an error at the first extra word.',
          why: 'Postgres points at the first word that does not fit, so `select 1` reports `"1"`. `[extra, ..]` names that first word and ignores the rest.' },
        { name: 'The order of the `parse_insert` arms',
          what: '`parse_insert` matches three words first, then four or more, and `_` catches the rest.',
          why: 'After the first two arms, only 0, 1 or 2 words are left, which means the statement ended too early. `[_, _, _, extra, ..]` skips the three valid values and names the fourth, where Postgres would complain.' },
        { name: '`parse_integer(id)?`',
          what: '`?` on a `Result` returns the `Err` from `parse_insert` at once (lesson 1.11).',
          why: 'Both functions return `Result<_, String>`, so the error passes up unchanged. A `match` would take four lines for the same thing.' },
        { name: '`map_err(|_| format!(...))`',
          what: '`map_err` replaces Rust\'s error with Postgres\'s wording.',
          why: 'Rust\'s own message is `invalid digit found in string`, which Postgres does not print. We drop it with `_` and build our message. `word.parse()` knows to make an `i32` from the return type `Result<i32, String>`.' },
        { name: 'Helpers `near` and `at_end`',
          what: '`near` and `at_end` build the two syntax messages.',
          why: 'Four places produce these messages. With the wording in one place, a typo can only happen once. `at_end` uses `.to_string()` because its text has no placeholder to fill.' },
        { name: '`println!("ERROR:  {message}")` in main',
          what: 'Main prints `ERROR:`, two spaces and the message, then goes on to the next prompt.',
          why: 'That is exactly how psql shows a Postgres error, two spaces included. As in psql, an error ends one statement and the session keeps running.' },
        { name: 'Old tests replaced',
          what: 'Three test files from part 3 now expect `ERROR:` lines.',
          why: 'This step changes behaviour, so the tests that described the echo change with it. In a refactor, the old tests stay as they are.' },
      ],
      hints: [
        'Change the return type first and build. The compiler lists every `Some` and `None` that must become `Ok` or `Err`, in the parser and in main.',
        '`let Some((keyword, rest)) = words.split_first() else { return Err(...) };` gives you the first word and a slice of the others. No words at all is "at end of input".',
        'For select, match on `rest`: `[]` is fine, `[extra, ..]` is an error near `extra`. For insert: `[id, name, email]` is fine, `[_, _, _, extra, ..]` has too many, and `_` (fewer) ended too early.',
        'Inside `Ok(Statement::Insert { id: parse_integer(id)?, ... })`, the `?` returns the integer error from `parse_insert` at once. `?` works on `Result` the same way as on `Option`.',
        { code: rs`
fn parse_integer(word: &str) -> Result<i32, String> {
    word.parse()
        .map_err(|_| format!("invalid input syntax for type integer: \"{word}\""))
}

fn near(word: &str) -> String {
    format!("syntax error at or near \"{word}\"")
}` },
      ],
      after: [
        'minipg now understands two statements and reports errors in Postgres\'s words. The error type is a plain `String`, and the next lesson looks at the problems that causes.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-pipeline', q: 'Draw the path from statement text to a `Statement` in minipg, and the matching parts in Postgres.', draw: true,
          a: 'Text, then `words()` (lexer; Postgres: scan.l), then `parse()` (grammar; Postgres: gram.y), giving a `Statement` (raw parse tree; Postgres: `SelectStmt`, `InsertStmt`). Postgres then runs parse analysis against the catalog.' },
        { id: 'r-tokens', q: 'What is a token, and what are minipg\'s tokens today?', a: 'A meaningful piece of the input, like a keyword, number or name. minipg\'s tokens are whitespace-separated words.' },
        { id: 'r-borrow', q: 'Why does `Statement::Insert` hold `String`s when the words are `&str`?', a: 'The words borrow the line\'s buffer, which is dropped when the loop goes round. A statement (and later a row) must own its bytes, so `.to_string()` copies them to the heap.' },
        { id: 'r-errors', q: 'Give the three error messages minipg\'s parser can produce, with an input for each.', a: '`syntax error at or near "hello"` (for `hello`), `syntax error at end of input` (for `insert 1 alice`), `invalid input syntax for type integer: "one"` (for `insert one alice a@b.c`).' },
        { id: 'r-gram', q: 'What does Postgres\'s grammar check, and what does it leave for later?', a: 'gram.y checks the shape of the statement and builds the raw parse tree. Whether tables and columns exist is checked later, in parse analysis, using the catalog.' },
      ],
    },
  ],
};
