const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// t-lexer
const LEXER = {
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
pub mod sql;
pub mod storage;
pub mod table;
`,
  'src/sql/lexer.rs': rs`
//! The lexer: splits the text of a statement into tokens, and remembers where each one starts.

use crate::error::DbError;

/// What kind of token, and its value.
#[derive(Debug, Clone, PartialEq)]
pub enum TokenKind {
    /// A keyword or a name, in lower case: SELECT and select are the same word.
    Word(String),
    /// A whole number, as written: 42.
    Number(String),
    /// Punctuation or an operator: ( ) , ; * = < > <= >= <> -
    Symbol(&'static str),
}

/// One token: its kind, the text it came from, and the byte where that text starts.
#[derive(Debug, Clone, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub text: String,
    pub position: usize,
}

/// Splits a statement into tokens. Spaces, tabs and newlines only separate tokens.
pub fn tokenize(sql: &str) -> Result<Vec<Token>, DbError> {
    let bytes = sql.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let start = i;
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let kind = if b.is_ascii_alphabetic() || b == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            TokenKind::Word(sql[start..i].to_ascii_lowercase())
        } else if b.is_ascii_digit() {
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            TokenKind::Number(sql[start..i].to_string())
        } else if let Some((symbol, len)) = symbol(&bytes[i..]) {
            i += len;
            TokenKind::Symbol(symbol)
        } else {
            let c = sql[i..].chars().next().unwrap_or('?');
            return Err(DbError::SyntaxError(c.to_string()));
        };
        tokens.push(Token { kind, text: sql[start..i].to_string(), position: start });
    }
    Ok(tokens)
}

/// The symbol these bytes start with, and how many bytes it takes. Two-byte symbols first.
fn symbol(rest: &[u8]) -> Option<(&'static str, usize)> {
    match rest {
        [b'<', b'=', ..] => Some(("<=", 2)),
        [b'>', b'=', ..] => Some((">=", 2)),
        [b'<', b'>', ..] | [b'!', b'=', ..] => Some(("<>", 2)), // Postgres reads != as <>
        [b'(', ..] => Some(("(", 1)),
        [b')', ..] => Some((")", 1)),
        [b',', ..] => Some((",", 1)),
        [b';', ..] => Some((";", 1)),
        [b'*', ..] => Some(("*", 1)),
        [b'=', ..] => Some(("=", 1)),
        [b'<', ..] => Some(("<", 1)),
        [b'>', ..] => Some((">", 1)),
        [b'-', ..] => Some(("-", 1)),
        _ => None,
    }
}
`,
  'src/sql/mod.rs': rs`
//! SQL: the lexer turns text into tokens.

pub mod lexer;
`,
};
const LEXER_TESTS = {
  'tests/sql_lexer.rs': rs`
// p11 step 1: the lexer turns text into tokens that know where they start.
use minipg::sql::lexer::{self, Token, TokenKind};

/// Only the kinds of the tokens, for short comparisons.
fn kinds(sql: &str) -> Vec<TokenKind> {
    lexer::tokenize(sql).expect("this text should tokenize").into_iter().map(|t| t.kind).collect()
}

fn word(w: &str) -> TokenKind {
    TokenKind::Word(w.to_string())
}

#[test]
fn words_numbers_and_symbols() {
    assert_eq!(
        kinds("select * from users where id = 42;"),
        vec![word("select"), TokenKind::Symbol("*"), word("from"), word("users"), word("where"), word("id"), TokenKind::Symbol("="), TokenKind::Number("42".to_string()), TokenKind::Symbol(";")],
        "each word, symbol and number is one token; spaces only separate them"
    );
}

#[test]
fn words_are_folded_to_lower_case() {
    assert_eq!(kinds("SELECT Users"), vec![word("select"), word("users")], "Postgres folds unquoted words to lower case");
}

#[test]
fn a_token_keeps_its_text_and_position() {
    let tokens = lexer::tokenize("SELECT *\n  FROM users").expect("this text should tokenize");
    assert_eq!(
        tokens[2],
        Token { kind: word("from"), text: "FROM".to_string(), position: 11 },
        "FROM starts at byte 11 (after \"SELECT *\", a newline and 2 spaces), and keeps its text as written"
    );
}

#[test]
fn two_character_operators_are_one_token() {
    assert_eq!(
        kinds("a <= b >= c <> d != e < f"),
        vec![word("a"), TokenKind::Symbol("<="), word("b"), TokenKind::Symbol(">="), word("c"), TokenKind::Symbol("<>"), word("d"), TokenKind::Symbol("<>"), word("e"), TokenKind::Symbol("<"), word("f")],
        "<= >= <> are single tokens, and != is read as <>"
    );
}

#[test]
fn names_can_hold_digits_and_underscores() {
    assert_eq!(kinds("user_2 = -7"), vec![word("user_2"), TokenKind::Symbol("="), TokenKind::Symbol("-"), TokenKind::Number("7".to_string())], "user_2 is one name; -7 is a minus and a number");
}

#[test]
fn an_unknown_character_is_a_syntax_error() {
    let err = lexer::tokenize("select # from users").expect_err("# is not a token");
    assert_eq!(err.to_string(), "syntax error at or near \"#\"", "the error names the character the lexer could not read");
}
`,
};

// t-strings
const STRINGS = {
  'src/error.rs': rs`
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
    /// A string literal with no closing quote. Holds the text from the opening quote on.
    UnterminatedString(String),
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
            DbError::UnterminatedString(text) => write!(f, "unterminated quoted string at or near \"{text}\""),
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
`,
  'src/sql/lexer.rs': rs`
//! The lexer: splits the text of a statement into tokens, and remembers where each one starts.

use crate::error::DbError;

/// What kind of token, and its value.
#[derive(Debug, Clone, PartialEq)]
pub enum TokenKind {
    /// A keyword or a name, in lower case: SELECT and select are the same word.
    Word(String),
    /// A whole number, as written: 42.
    Number(String),
    /// A string literal, without its quotes: 'it''s' is it's.
    Text(String),
    /// Punctuation or an operator: ( ) , ; * = < > <= >= <> -
    Symbol(&'static str),
}

/// One token: its kind, the text it came from, and the byte where that text starts.
#[derive(Debug, Clone, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub text: String,
    pub position: usize,
}

/// Splits a statement into tokens. Spaces, tabs and newlines only separate tokens.
pub fn tokenize(sql: &str) -> Result<Vec<Token>, DbError> {
    let bytes = sql.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let start = i;
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let kind = if b.is_ascii_alphabetic() || b == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            TokenKind::Word(sql[start..i].to_ascii_lowercase())
        } else if b.is_ascii_digit() {
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            TokenKind::Number(sql[start..i].to_string())
        } else if b == b'\'' {
            let (text, end) = string_literal(sql, start)?;
            i = end;
            TokenKind::Text(text)
        } else if let Some((symbol, len)) = symbol(&bytes[i..]) {
            i += len;
            TokenKind::Symbol(symbol)
        } else {
            let c = sql[i..].chars().next().unwrap_or('?');
            return Err(DbError::SyntaxError(c.to_string()));
        };
        tokens.push(Token { kind, text: sql[start..i].to_string(), position: start });
    }
    Ok(tokens)
}

/// Reads the string literal whose opening quote is at start. Two quotes in a row ('')
/// stand for one quote in the text. Returns the text and the byte just after the closing quote.
fn string_literal(sql: &str, start: usize) -> Result<(String, usize), DbError> {
    let mut text = String::new();
    let mut i = start + 1;
    loop {
        let Some(len) = sql[i..].find('\'') else {
            return Err(DbError::UnterminatedString(sql[start..].to_string()));
        };
        text.push_str(&sql[i..i + len]);
        i += len + 1; // past the quote
        if sql[i..].starts_with('\'') {
            text.push('\''); // '' is one quote: keep it and read on
            i += 1;
        } else {
            return Ok((text, i));
        }
    }
}

/// The symbol these bytes start with, and how many bytes it takes. Two-byte symbols first.
fn symbol(rest: &[u8]) -> Option<(&'static str, usize)> {
    match rest {
        [b'<', b'=', ..] => Some(("<=", 2)),
        [b'>', b'=', ..] => Some((">=", 2)),
        [b'<', b'>', ..] | [b'!', b'=', ..] => Some(("<>", 2)), // Postgres reads != as <>
        [b'(', ..] => Some(("(", 1)),
        [b')', ..] => Some((")", 1)),
        [b',', ..] => Some((",", 1)),
        [b';', ..] => Some((";", 1)),
        [b'*', ..] => Some(("*", 1)),
        [b'=', ..] => Some(("=", 1)),
        [b'<', ..] => Some(("<", 1)),
        [b'>', ..] => Some((">", 1)),
        [b'-', ..] => Some(("-", 1)),
        _ => None,
    }
}
`,
};
const STRINGS_TESTS = {
  'tests/sql_strings.rs': rs`
// p11 step 2: string literals in single quotes.
use minipg::error::DbError;
use minipg::sql::lexer::{self, TokenKind};

fn kinds(sql: &str) -> Vec<TokenKind> {
    lexer::tokenize(sql).expect("this text should tokenize").into_iter().map(|t| t.kind).collect()
}

#[test]
fn a_string_loses_its_quotes() {
    assert_eq!(
        kinds("('alice', 'Bob Smith')"),
        vec![
            TokenKind::Symbol("("),
            TokenKind::Text("alice".to_string()),
            TokenKind::Symbol(","),
            TokenKind::Text("Bob Smith".to_string()),
            TokenKind::Symbol(")"),
        ],
        "a string is one token, spaces and capitals included; the quotes are not part of the value"
    );
}

#[test]
fn two_quotes_make_one_quote() {
    assert_eq!(kinds("'it''s'"), vec![TokenKind::Text("it's".to_string())], "'' inside a string is one ' in the value");
}

#[test]
fn a_string_keeps_its_text_as_written() {
    let tokens = lexer::tokenize("x = 'chlo\u{eb}'").expect("this text should tokenize");
    assert_eq!(tokens[2].kind, TokenKind::Text("chlo\u{eb}".to_string()), "UTF-8 text inside a string is kept");
    assert_eq!(tokens[2].text, "'chlo\u{eb}'", "the token's text includes the quotes");
    assert_eq!(tokens[2].position, 4, "the string starts at byte 4");
}

#[test]
fn symbols_inside_a_string_are_text() {
    assert_eq!(kinds("'a;b, (c)'"), vec![TokenKind::Text("a;b, (c)".to_string())], "; , ( ) inside quotes are part of the string");
}

#[test]
fn a_string_with_no_end_is_an_error() {
    let err = lexer::tokenize("insert 'abc").expect_err("the string never ends");
    assert!(matches!(err, DbError::UnterminatedString { .. }), "expected DbError::UnterminatedString, got {err:?}");
    assert_eq!(err.to_string(), "unterminated quoted string at or near \"'abc\"", "Postgres's message quotes the text from the opening quote on");
}
`,
};

// t-ast
const AST = {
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
  'src/sql/mod.rs': rs`
//! SQL: the lexer turns text into tokens, and the parser turns tokens into a syntax tree.

pub mod ast;
pub mod lexer;
`,
};
const AST_TESTS = {
  'tests/sql_ast.rs': rs`
// p11 step 3: the syntax tree. These tests build trees by hand, the way the parser will.
use minipg::sql::ast::{ColumnDef, CompareOp, DataType, Expr, Projection, Statement, Value};

#[test]
fn create_table_lists_its_columns() {
    let create = Statement::CreateTable {
        name: "users".to_string(),
        columns: vec![
            ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: true },
            ColumnDef { name: "name".to_string(), data_type: DataType::Varchar(32), primary_key: false },
        ],
    };
    let Statement::CreateTable { columns, .. } = create else {
        panic!("a CreateTable value should match Statement::CreateTable");
    };
    assert_eq!(columns[1].data_type, DataType::Varchar(32), "varchar keeps its length");
}

#[test]
fn a_where_condition_is_a_tree() {
    // id = 1 OR name = 'bob'
    let id_is_1 = Expr::Compare {
        left: Box::new(Expr::Column("id".to_string())),
        op: CompareOp::Eq,
        right: Box::new(Expr::Literal(Value::Integer(1))),
    };
    let name_is_bob = Expr::Compare {
        left: Box::new(Expr::Column("name".to_string())),
        op: CompareOp::Eq,
        right: Box::new(Expr::Literal(Value::Text("bob".to_string()))),
    };
    let select = Statement::Select {
        projection: Projection::All,
        table: "users".to_string(),
        filter: Some(Expr::Or(Box::new(id_is_1.clone()), Box::new(name_is_bob))),
    };
    let Statement::Select { filter: Some(Expr::Or(left, _)), .. } = select else {
        panic!("the filter should be an Or");
    };
    assert_eq!(*left, id_is_1, "the left side of the Or is the comparison id = 1");
}

#[test]
fn an_insert_holds_its_values() {
    let insert = Statement::Insert { table: "users".to_string(), values: vec![Value::Integer(-7), Value::Text("carol".to_string())] };
    assert_eq!(insert.clone(), insert, "statements can be cloned and compared");
}
`,
};

// t-parser
const PARSER = {
  'src/sql/mod.rs': rs`
//! SQL: the lexer turns text into tokens, and the parser turns tokens into a syntax tree.

pub mod ast;
pub mod lexer;
pub mod parser;
`,
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create
//!   create      = CREATE TABLE name ( column_def { , column_def } )
//!   column_def  = name INTEGER

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Statement};
use crate::sql::lexer::{self, TokenKind};

/// Parses one statement. A semicolon at the end is allowed.
pub fn parse(sql: &str) -> Result<Statement, DbError> {
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0 };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, and how far the parser has read.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
}

impl Parser {
    /// statement = create
    fn statement(&mut self) -> Result<Statement, DbError> {
        if self.eat_word("create") {
            self.create_table()
        } else {
            Err(self.error())
        }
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

    /// column_def = name INTEGER
    fn column_def(&mut self) -> Result<ColumnDef, DbError> {
        let name = self.name()?;
        self.expect_word("integer")?;
        Ok(ColumnDef { name, data_type: DataType::Integer, primary_key: false })
    }

    /// A name: any word.
    fn name(&mut self) -> Result<String, DbError> {
        match self.peek() {
            Some(TokenKind::Word(word)) => {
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
            Some(token) => DbError::SyntaxError(token.text.clone()),
            None => DbError::UnexpectedEnd,
        }
    }
}
`,
};
const PARSER_TESTS = {
  'tests/sql_parser.rs': rs`
// p11 step 4: a recursive descent parser, starting with CREATE TABLE and integer columns.
use minipg::sql::ast::{ColumnDef, DataType, Statement};
use minipg::sql::parser;

fn integer_column(name: &str) -> ColumnDef {
    ColumnDef { name: name.to_string(), data_type: DataType::Integer, primary_key: false }
}

fn error_for(sql: &str) -> String {
    parser::parse(sql).expect_err("this statement should be an error").to_string()
}

#[test]
fn create_table_with_integer_columns() {
    assert_eq!(
        parser::parse("CREATE TABLE points (x integer, y integer);").expect("this should parse"),
        Statement::CreateTable { name: "points".to_string(), columns: vec![integer_column("x"), integer_column("y")] },
        "a table name, then the columns in order"
    );
}

#[test]
fn the_semicolon_is_optional() {
    assert_eq!(
        parser::parse("create table t (n integer)").expect("this should parse"),
        Statement::CreateTable { name: "t".to_string(), columns: vec![integer_column("n")] },
        "a statement may end without ;"
    );
}

#[test]
fn errors_point_at_the_token_that_does_not_fit() {
    assert_eq!(error_for("hello"), "syntax error at or near \"hello\"", "no statement starts with hello");
    assert_eq!(error_for("CREATE users (id integer)"), "syntax error at or near \"users\"", "TABLE is missing after CREATE");
    assert_eq!(error_for("create table t (id integer,)"), "syntax error at or near \")\"", "a column must follow the comma");
    assert_eq!(error_for("create table t (id integer) more"), "syntax error at or near \"more\"", "nothing may follow the statement");
}

#[test]
fn errors_at_the_end_say_so() {
    assert_eq!(error_for(""), "syntax error at end of input", "an empty statement");
    assert_eq!(error_for("create table t (id integer"), "syntax error at end of input", "the closing ) is missing");
}
`,
};

// t-create
const TYPES = {
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create ;
//!   create      = CREATE TABLE name ( column_def { , column_def } )
//!   column_def  = name type [ PRIMARY KEY ]
//!   type        = INTEGER | INT | VARCHAR ( number )

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Statement};
use crate::sql::lexer::{self, TokenKind};

/// Words that cannot be names, because the grammar needs them as keywords.
const RESERVED: [&str; 10] = ["and", "create", "from", "into", "or", "primary", "select", "table", "values", "where"];

/// Parses one statement. A semicolon at the end is allowed.
pub fn parse(sql: &str) -> Result<Statement, DbError> {
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0 };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, and how far the parser has read.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
}

impl Parser {
    /// statement = create
    fn statement(&mut self) -> Result<Statement, DbError> {
        if self.eat_word("create") {
            self.create_table()
        } else {
            Err(self.error())
        }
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
            Some(token) => DbError::SyntaxError(token.text.clone()),
            None => DbError::UnexpectedEnd,
        }
    }
}
`,
};
const TYPES_TESTS = {
  'tests/sql_create.rs': rs`
// p11 step 5: column types and PRIMARY KEY in CREATE TABLE.
use minipg::sql::ast::{ColumnDef, DataType, Statement};
use minipg::sql::parser;

fn column(name: &str, data_type: DataType, primary_key: bool) -> ColumnDef {
    ColumnDef { name: name.to_string(), data_type, primary_key }
}

fn error_for(sql: &str) -> String {
    parser::parse(sql).expect_err("this statement should be an error").to_string()
}

#[test]
fn the_users_table() {
    assert_eq!(
        parser::parse("CREATE TABLE users (id integer PRIMARY KEY, name varchar(32), email varchar(255));").expect("this should parse"),
        Statement::CreateTable {
            name: "users".to_string(),
            columns: vec![
                column("id", DataType::Integer, true),
                column("name", DataType::Varchar(32), false),
                column("email", DataType::Varchar(255), false),
            ],
        },
        "varchar keeps its length, and only id is the primary key"
    );
}

#[test]
fn int_is_another_name_for_integer() {
    assert_eq!(
        parser::parse("create table t (n int)").expect("this should parse"),
        Statement::CreateTable { name: "t".to_string(), columns: vec![column("n", DataType::Integer, false)] },
        "int and integer are the same type"
    );
}

#[test]
fn a_type_must_be_known_and_complete() {
    assert_eq!(error_for("create table t (id number)"), "syntax error at or near \"number\"", "number is not a type minipg knows");
    assert_eq!(error_for("create table t (s varchar)"), "syntax error at or near \")\"", "varchar needs a length in parentheses");
    assert_eq!(error_for("create table t (id int primary)"), "syntax error at or near \")\"", "PRIMARY must be followed by KEY");
}

#[test]
fn keywords_cannot_be_names() {
    assert_eq!(error_for("create table select (id int)"), "syntax error at or near \"select\"", "select is reserved, so it cannot name a table");
    assert_eq!(error_for("create table t (from int)"), "syntax error at or near \"from\"", "from is reserved, so it cannot name a column");
}
`,
};

// t-insert-sql
const INSERT = {
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create | insert
//!   create      = CREATE TABLE name ( column_def { , column_def } )
//!   column_def  = name type [ PRIMARY KEY ]
//!   type        = INTEGER | INT | VARCHAR ( number )
//!   insert      = INSERT INTO name VALUES ( literal { , literal } )
//!   literal     = [ - ] number | string

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Statement, Value};
use crate::sql::lexer::{self, TokenKind};

/// Words that cannot be names, because the grammar needs them as keywords.
const RESERVED: [&str; 10] = ["and", "create", "from", "into", "or", "primary", "select", "table", "values", "where"];

/// Parses one statement. A semicolon at the end is allowed.
pub fn parse(sql: &str) -> Result<Statement, DbError> {
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0 };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, and how far the parser has read.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
}

impl Parser {
    /// statement = create | insert
    fn statement(&mut self) -> Result<Statement, DbError> {
        if self.eat_word("create") {
            self.create_table()
        } else if self.eat_word("insert") {
            self.insert()
        } else {
            Err(self.error())
        }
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
            Some(token) => DbError::SyntaxError(token.text.clone()),
            None => DbError::UnexpectedEnd,
        }
    }
}
`,
};
const INSERT_TESTS = {
  'tests/sql_insert.rs': rs`
// p11 step 6: the parser reads INSERT INTO ... VALUES (...).
use minipg::sql::ast::{Statement, Value};
use minipg::sql::parser;

fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

fn error_for(sql: &str) -> String {
    parser::parse(sql).expect_err("this statement should be an error").to_string()
}

#[test]
fn insert_with_three_values() {
    assert_eq!(
        parser::parse("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');").expect("this should parse"),
        Statement::Insert { table: "users".to_string(), values: vec![Value::Integer(1), text("alice"), text("alice@example.com")] },
        "the table name and the values, in order"
    );
}

#[test]
fn numbers_can_be_negative_and_text_can_hold_spaces() {
    assert_eq!(
        parser::parse("insert into users values (-7, 'Carol Ann', 'it''s@x.io')").expect("this should parse"),
        Statement::Insert { table: "users".to_string(), values: vec![Value::Integer(-7), text("Carol Ann"), text("it's@x.io")] },
        "-7 is a minus and a number; strings keep their spaces and '' becomes '"
    );
}

#[test]
fn bad_inserts_point_at_the_problem() {
    assert_eq!(error_for("insert users values (1)"), "syntax error at or near \"users\"", "INTO is missing");
    assert_eq!(error_for("insert into users (1)"), "syntax error at or near \"(\"", "VALUES is missing");
    assert_eq!(error_for("insert into users values (1 'a')"), "syntax error at or near \"'a'\"", "a comma is missing between values");
    assert_eq!(error_for("insert into users values (1, bob)"), "syntax error at or near \"bob\"", "text values need quotes");
    assert_eq!(error_for("insert into users values (1,"), "syntax error at end of input", "the statement stops after the comma");
}

#[test]
fn a_number_too_big_for_64_bits_is_refused() {
    assert_eq!(
        error_for("insert into t values (99999999999999999999)"),
        "invalid input syntax for type integer: \"99999999999999999999\"",
        "the number does not fit in an i64"
    );
}
`,
};

// t-select-sql
const SELECT = {
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create | insert | select
//!   create      = CREATE TABLE name ( column_def { , column_def } )
//!   column_def  = name type [ PRIMARY KEY ]
//!   type        = INTEGER | INT | VARCHAR ( number )
//!   insert      = INSERT INTO name VALUES ( literal { , literal } )
//!   literal     = [ - ] number | string
//!   select      = SELECT projection FROM name
//!   projection  = * | name { , name }

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, DataType, Projection, Statement, Value};
use crate::sql::lexer::{self, TokenKind};

/// Words that cannot be names, because the grammar needs them as keywords.
const RESERVED: [&str; 10] = ["and", "create", "from", "into", "or", "primary", "select", "table", "values", "where"];

/// Parses one statement. A semicolon at the end is allowed.
pub fn parse(sql: &str) -> Result<Statement, DbError> {
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0 };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, and how far the parser has read.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
}

impl Parser {
    /// statement = create | insert | select
    fn statement(&mut self) -> Result<Statement, DbError> {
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

    /// select = SELECT projection FROM name
    fn select(&mut self) -> Result<Statement, DbError> {
        let projection = self.projection()?;
        self.expect_word("from")?;
        let table = self.name()?;
        Ok(Statement::Select { projection, table, filter: None })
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
            Some(token) => DbError::SyntaxError(token.text.clone()),
            None => DbError::UnexpectedEnd,
        }
    }
}
`,
};
const SELECT_TESTS = {
  'tests/sql_select.rs': rs`
// p11 step 7: the parser reads SELECT ... FROM.
use minipg::sql::ast::{Projection, Statement};
use minipg::sql::parser;

fn error_for(sql: &str) -> String {
    parser::parse(sql).expect_err("this statement should be an error").to_string()
}

#[test]
fn select_star_from_a_table() {
    assert_eq!(
        parser::parse("SELECT * FROM users;").expect("this should parse"),
        Statement::Select { projection: Projection::All, table: "users".to_string(), filter: None },
        "* means every column; there is no WHERE, so no filter"
    );
}

#[test]
fn select_named_columns() {
    assert_eq!(
        parser::parse("select name, email from users").expect("this should parse"),
        Statement::Select {
            projection: Projection::Columns(vec!["name".to_string(), "email".to_string()]),
            table: "users".to_string(),
            filter: None,
        },
        "the column names, in the order written"
    );
}

#[test]
fn bad_selects_point_at_the_problem() {
    assert_eq!(error_for("select from users"), "syntax error at or near \"from\"", "the column list is missing, and from is not a column name");
    assert_eq!(error_for("select * users"), "syntax error at or near \"users\"", "FROM is missing");
    assert_eq!(error_for("select *"), "syntax error at end of input", "the statement stops before FROM");
    assert_eq!(error_for("select id, from users"), "syntax error at or near \"from\"", "a column must follow the comma");
}
`,
};

// t-where-sql
const WHERE = {
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create | insert | select
//!   create      = CREATE TABLE name ( column_def { , column_def } )
//!   column_def  = name type [ PRIMARY KEY ]
//!   type        = INTEGER | INT | VARCHAR ( number )
//!   insert      = INSERT INTO name VALUES ( literal { , literal } )
//!   literal     = [ - ] number | string
//!   select      = SELECT projection FROM name [ WHERE comparison ]
//!   projection  = * | name { , name }
//!   comparison  = operand [ op operand ]
//!   operand     = name | literal
//!   op          = = | <> | < | <= | > | >=

use crate::error::DbError;
use crate::sql::ast::{ColumnDef, CompareOp, DataType, Expr, Projection, Statement, Value};
use crate::sql::lexer::{self, TokenKind};

/// Words that cannot be names, because the grammar needs them as keywords.
const RESERVED: [&str; 10] = ["and", "create", "from", "into", "or", "primary", "select", "table", "values", "where"];

/// Parses one statement. A semicolon at the end is allowed.
pub fn parse(sql: &str) -> Result<Statement, DbError> {
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0 };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, and how far the parser has read.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
}

impl Parser {
    /// statement = create | insert | select
    fn statement(&mut self) -> Result<Statement, DbError> {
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

    /// select = SELECT projection FROM name [ WHERE comparison ]
    fn select(&mut self) -> Result<Statement, DbError> {
        let projection = self.projection()?;
        self.expect_word("from")?;
        let table = self.name()?;
        let filter = if self.eat_word("where") { Some(self.comparison()?) } else { None };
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

    /// comparison = operand [ op operand ]
    fn comparison(&mut self) -> Result<Expr, DbError> {
        let left = self.operand()?;
        let Some(op) = self.compare_op() else {
            return Ok(left);
        };
        let right = self.operand()?;
        Ok(Expr::Compare { left: Box::new(left), op, right: Box::new(right) })
    }

    /// operand = name | literal
    fn operand(&mut self) -> Result<Expr, DbError> {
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
            Some(token) => DbError::SyntaxError(token.text.clone()),
            None => DbError::UnexpectedEnd,
        }
    }
}
`,
};
const WHERE_TESTS = {
  'tests/sql_where.rs': rs`
// p11 step 8: WHERE with one comparison.
use minipg::sql::ast::{CompareOp, Expr, Projection, Statement, Value};
use minipg::sql::parser;

fn column(name: &str) -> Box<Expr> {
    Box::new(Expr::Column(name.to_string()))
}

fn literal(value: Value) -> Box<Expr> {
    Box::new(Expr::Literal(value))
}

/// The filter of a SELECT statement.
fn filter_of(sql: &str) -> Option<Expr> {
    match parser::parse(sql).expect("this should parse") {
        Statement::Select { filter, .. } => filter,
        other => panic!("expected a Select, got {other:?}"),
    }
}

fn error_for(sql: &str) -> String {
    parser::parse(sql).expect_err("this statement should be an error").to_string()
}

#[test]
fn where_id_equals_a_number() {
    assert_eq!(
        parser::parse("SELECT * FROM users WHERE id = 2;").expect("this should parse"),
        Statement::Select {
            projection: Projection::All,
            table: "users".to_string(),
            filter: Some(Expr::Compare { left: column("id"), op: CompareOp::Eq, right: literal(Value::Integer(2)) }),
        },
        "the filter is a Compare: column id, Eq, the number 2"
    );
}

#[test]
fn every_comparison_operator() {
    let ops = [("=", CompareOp::Eq), ("<>", CompareOp::NotEq), ("!=", CompareOp::NotEq), ("<", CompareOp::Less), ("<=", CompareOp::LessEq), (">", CompareOp::Greater), (">=", CompareOp::GreaterEq)];
    for (text, op) in ops {
        assert_eq!(
            filter_of(&format!("select * from users where id {text} 5")),
            Some(Expr::Compare { left: column("id"), op, right: literal(Value::Integer(5)) }),
            "{text} should parse as {op:?}"
        );
    }
}

#[test]
fn either_side_can_be_a_column_or_a_value() {
    assert_eq!(
        filter_of("select * from users where 'bob' <> name"),
        Some(Expr::Compare { left: literal(Value::Text("bob".to_string())), op: CompareOp::NotEq, right: column("name") }),
        "a value on the left and a column on the right is fine too"
    );
}

#[test]
fn bad_conditions_point_at_the_problem() {
    assert_eq!(error_for("select * from users where"), "syntax error at end of input", "WHERE needs a condition");
    assert_eq!(error_for("select * from users where id ="), "syntax error at end of input", "= needs a right side");
    assert_eq!(error_for("select * from users where id = = 1"), "syntax error at or near \"=\"", "the second = does not fit");
    assert_eq!(error_for("select * from users where id = 1 2"), "syntax error at or near \"2\"", "one comparison only");
}
`,
};

// t-and-or
const AND_OR = {
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create | insert | select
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
    let mut parser = Parser { tokens: lexer::tokenize(sql)?, pos: 0 };
    let statement = parser.statement()?;
    parser.eat_symbol(";");
    if parser.pos < parser.tokens.len() {
        return Err(parser.error()); // something after the end of the statement
    }
    Ok(statement)
}

/// The tokens, and how far the parser has read.
struct Parser {
    tokens: Vec<lexer::Token>,
    pos: usize,
}

impl Parser {
    /// statement = create | insert | select
    fn statement(&mut self) -> Result<Statement, DbError> {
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
            Some(token) => DbError::SyntaxError(token.text.clone()),
            None => DbError::UnexpectedEnd,
        }
    }
}
`,
};
const AND_OR_TESTS = {
  'tests/sql_and_or.rs': rs`
// p11 step 9: AND, OR and parentheses. AND binds tighter than OR.
use minipg::sql::ast::{CompareOp, Expr, Statement, Value};
use minipg::sql::parser;

/// column = number
fn eq(column: &str, n: i64) -> Expr {
    Expr::Compare { left: Box::new(Expr::Column(column.to_string())), op: CompareOp::Eq, right: Box::new(Expr::Literal(Value::Integer(n))) }
}

fn and(a: Expr, b: Expr) -> Expr {
    Expr::And(Box::new(a), Box::new(b))
}

fn or(a: Expr, b: Expr) -> Expr {
    Expr::Or(Box::new(a), Box::new(b))
}

fn filter_of(sql: &str) -> Expr {
    match parser::parse(sql).expect("this should parse") {
        Statement::Select { filter: Some(filter), .. } => filter,
        other => panic!("expected a Select with a filter, got {other:?}"),
    }
}

#[test]
fn and_joins_two_comparisons() {
    assert_eq!(filter_of("select * from t where a = 1 and b = 2"), and(eq("a", 1), eq("b", 2)), "And(a = 1, b = 2)");
}

#[test]
fn and_binds_tighter_than_or() {
    assert_eq!(
        filter_of("select * from t where a = 1 or b = 2 and c = 3"),
        or(eq("a", 1), and(eq("b", 2), eq("c", 3))),
        "like in Postgres, b = 2 AND c = 3 is grouped first, then OR'd with a = 1"
    );
}

#[test]
fn parentheses_group_first() {
    assert_eq!(
        filter_of("select * from t where (a = 1 or b = 2) and c = 3"),
        and(or(eq("a", 1), eq("b", 2)), eq("c", 3)),
        "the parentheses make the OR one operand of the AND"
    );
}

#[test]
fn a_chain_groups_from_the_left() {
    assert_eq!(
        filter_of("select * from t where a = 1 or b = 2 or c = 3"),
        or(or(eq("a", 1), eq("b", 2)), eq("c", 3)),
        "a OR b OR c is (a OR b) OR c"
    );
}

#[test]
fn a_missing_parenthesis_is_an_error() {
    let err = parser::parse("select * from t where (a = 1").expect_err("the ( is never closed");
    assert_eq!(err.to_string(), "syntax error at end of input", "the statement ends before the )");
}
`,
};

// t-values
const VALUES = {
  'src/error.rs': rs`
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
    /// A string literal with no closing quote. Holds the text from the opening quote on.
    UnterminatedString(String),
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
    /// An INSERT gave more values than the table has columns.
    TooManyValues,
    /// An INSERT gave no value for this column, and the column cannot be empty.
    NotNull(String),
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::SyntaxError(word) => write!(f, "syntax error at or near \"{word}\""),
            DbError::UnexpectedEnd => write!(f, "syntax error at end of input"),
            DbError::UnterminatedString(text) => write!(f, "unterminated quoted string at or near \"{text}\""),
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
            DbError::TooManyValues => write!(f, "INSERT has more expressions than target columns"),
            DbError::NotNull(column) => write!(
                f,
                "null value in column \"{column}\" of relation \"users\" violates not-null constraint"
            ),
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
use crate::parser::Statement;
use crate::sql::ast::Value;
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

/// The users row made from an INSERT's values: id, name, email, in that order.
/// Like Postgres, a quoted number can fill an integer column, and a number can fill a text column.
pub fn row_from_values(values: &[Value]) -> Result<Row, DbError> {
    match values {
        [id, name, email] => Ok(Row { id: to_integer(id)?, name: to_text(name), email: to_text(email) }),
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
};
const VALUES_TESTS = {
  'tests/sql_values.rs': rs`
// p11 step 10: the values of an INSERT become a users row, with Postgres's rules and messages.
use minipg::executor;
use minipg::sql::ast::Value;
use minipg::table::Row;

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
        Row { id: 1, name: "alice".to_string(), email: "alice@example.com".to_string() },
        "id, name and email, in that order"
    );
}

#[test]
fn values_are_converted_like_postgres() {
    assert_eq!(
        executor::row_from_values(&[text("7"), Value::Integer(42), text("x@y.z")]).expect("these values can be converted"),
        Row { id: 7, name: "42".to_string(), email: "x@y.z".to_string() },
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
};

// t-execute
const EXECUTE = {
  'src/error.rs': rs`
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
    /// A string literal with no closing quote. Holds the text from the opening quote on.
    UnterminatedString(String),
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
            DbError::SyntaxError(word) => write!(f, "syntax error at or near \"{word}\""),
            DbError::UnexpectedEnd => write!(f, "syntax error at end of input"),
            DbError::UnterminatedString(text) => write!(f, "unterminated quoted string at or near \"{text}\""),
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
        [id, name, email] => Ok(Row { id: to_integer(id)?, name: to_text(name), email: to_text(email) }),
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
  'src/lib.rs': rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod access;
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
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::sql::parser;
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
`,
};
const EXECUTE_TESTS = {
  'tests/constraints.rs': rs`
// The table's rules, checked on insert.
// Updated in p6-01: rows() returns a Result now, so the tests call .expect on it.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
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
  'tests/error_type.rs': rs`
// Refactor step 1: one error type. These tests pin the structure: parse returns a DbError,
// each kind of mistake is its own variant, and Display gives Postgres's wording.
// Updated in p11-01: the errors come from the SQL parser now.
use minipg::error::DbError;
use minipg::sql::parser;

#[test]
fn an_unknown_word_is_a_syntax_error() {
    let err: DbError = parser::parse("hello").expect_err("\"hello\" is not a statement");
    assert!(matches!(err, DbError::SyntaxError { .. }), "\"hello\" should give DbError::SyntaxError, got {err:?}");
    assert_eq!(err.to_string(), "syntax error at or near \"hello\"", "Display of SyntaxError");
}

#[test]
fn a_statement_that_stops_early_is_an_unexpected_end() {
    let err: DbError = parser::parse("INSERT INTO users VALUES (1, 'alice'").expect_err("this insert is missing its )");
    assert!(matches!(err, DbError::UnexpectedEnd { .. }), "a missing ) should give DbError::UnexpectedEnd, got {err:?}");
    assert_eq!(err.to_string(), "syntax error at end of input", "Display of UnexpectedEnd");
}

#[test]
fn a_bad_number_is_an_invalid_integer() {
    let err: DbError = parser::parse("INSERT INTO users VALUES (99999999999999999999)").expect_err("too big for an i64");
    assert!(matches!(err, DbError::InvalidInteger(_)), "a number that does not fit should give DbError::InvalidInteger, got {err:?}");
    assert_eq!(DbError::InvalidInteger("x".to_string()).to_string(), "invalid input syntax for type integer: \"x\"", "Display of InvalidInteger");
}

#[test]
fn db_error_is_a_standard_error() {
    fn accepts_any_error(_: &dyn std::error::Error) {}
    accepts_any_error(&DbError::NoFreeBuffer); // compiles only if DbError implements std::error::Error
}
`,
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
use minipg::error::DbError;
use minipg::executor::{self, QueryResult};
use minipg::sql::parser;
use minipg::table::{Row, Table};

/// Parses and runs one statement against the table.
fn run(table: &mut Table, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    executor::execute(statement, table)
}

fn row(id: i32, name: &str, email: &str) -> Row {
    Row { id, name: name.to_string(), email: email.to_string() }
}

#[test]
fn insert_returns_inserted() {
    let mut table = Table::new();
    let result = run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    assert_eq!(result, QueryResult::Inserted, "an insert should return QueryResult::Inserted");
}

#[test]
fn select_returns_the_rows_as_data() {
    let mut table = Table::new();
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
    let mut table = Table::new();
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut table, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    assert_eq!(run(&mut table, "SELECT * FROM users WHERE id = 2").expect("the select should work"), QueryResult::Rows(vec![row(2, "bob", "bob@example.com")]), "only row 2");
    assert_eq!(run(&mut table, "SELECT * FROM users WHERE id = 3").expect("the select should work"), QueryResult::Rows(vec![]), "no row 3");
}

#[test]
fn a_refused_insert_returns_the_error() {
    let mut table = Table::new();
    run(&mut table, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    let err = run(&mut table, "INSERT INTO users VALUES (1, 'bob', 'bob@example.com')").expect_err("a duplicate id should be refused");
    assert!(matches!(err, DbError::DuplicateKey(1)), "expected DbError::DuplicateKey(1), got {err:?}");
}

#[test]
fn other_tables_do_not_exist() {
    let mut table = Table::new();
    let err = run(&mut table, "SELECT * FROM orders").expect_err("there is no table orders");
    assert_eq!(err.to_string(), "relation \"orders\" does not exist", "Postgres's message for an unknown table");
    let err = run(&mut table, "INSERT INTO orders VALUES (1)").expect_err("there is no table orders");
    assert!(matches!(err, DbError::UndefinedTable(_)), "expected DbError::UndefinedTable, got {err:?}");
}

#[test]
fn what_minipg_cannot_run_yet_is_an_error() {
    let mut table = Table::new();
    for sql in ["CREATE TABLE t (id int)", "SELECT name FROM users", "SELECT * FROM users WHERE name = 'bob'"] {
        let err = run(&mut table, sql).expect_err("this parses, but minipg cannot run it yet");
        assert!(matches!(err, DbError::FeatureNotSupported(_)), "{sql} should give DbError::FeatureNotSupported, got {err:?}");
    }
}
`,
  'tests/persist_format.rs': rs`
// The database file's format.
// Updated in p8-01: pages of 4096 bytes. Each page: a u16 row count, then up to 14 rows of 291 bytes.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
mod common;

use minipg::row;
use minipg::table::Row;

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
`,
  'tests/persist_insert.rs': rs`
// p7 step 3: every insert is written to the file, so the rows are still there next time.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
mod common;

#[test]
fn inserted_rows_are_there_after_a_restart() {
    let db = common::temp_db("insert-restart");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\n");
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
    assert!(
        out.stdout.contains("  1 | alice | alice@example.com\n  2 | bob   | bob@example.com\n(2 rows)\n"),
        "a second minipg on the same file should see both rows. Got {:?}",
        out.stdout
    );
}

#[test]
fn rows_from_several_runs_add_up() {
    let db = common::temp_db("insert-runs");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (2, 'bob', 'bob@example.com');\n\\q\n");
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
    assert!(out.stdout.contains("(2 rows)"), "one row from each of two runs makes 2 rows. Got {:?}", out.stdout);
}

#[test]
fn a_refused_insert_is_not_saved() {
    let db = common::temp_db("insert-refused");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (1, 'bob', 'bob@example.com');\n");
    let out = common::run_with_args(&[&db], "SELECT * FROM users;\n");
    assert!(
        out.stdout.contains("  1 | alice | alice@example.com\n(1 row)\n"),
        "only alice was inserted; the duplicate must not reach the file. Got {:?}",
        out.stdout
    );
}

#[test]
fn two_files_are_two_databases() {
    let a = common::temp_db("insert-a");
    let b = common::temp_db("insert-b");
    common::run_with_args(&[&a], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    let out = common::run_with_args(&[&b], "SELECT * FROM users;\n");
    assert!(out.stdout.contains("(0 rows)"), "a different file is a different, empty database. Got {:?}", out.stdout);
}
`,
  'tests/persist_load.rs': rs`
// On start, minipg loads the rows already in the file.
// Updated in p8-01: the file is made of 4096-byte pages now. The tests build one page by hand:
// a 2-byte row count, then the rows, 291 bytes each, then zeros up to 4096.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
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
  'tests/persist_open.rs': rs`
// p7 step 1: minipg <file> opens a database file, creating it if it is missing.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
mod common;

use std::path::Path;

#[test]
fn the_database_file_is_created() {
    let db = common::temp_db("open-create");
    common::run_with_args(&[&db], "\\q\n");
    assert!(Path::new(&db).exists(), "minipg {db} should create the file {db}");
}

#[test]
fn minipg_works_as_before_with_a_file() {
    let db = common::temp_db("open-works");
    let out = common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "with a file, the REPL should behave exactly as before");
}

#[test]
fn a_file_that_cannot_be_opened_stops_minipg_with_a_message() {
    let db = common::temp_db("open-missing-dir");
    let path = format!("{db}/no/such/folder/users.db"); // a folder that does not exist
    let out = common::run_with_args(&[&path], "SELECT * FROM users;\n");
    assert_eq!(out.stdout, "", "minipg should not start the REPL when the file cannot be opened");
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
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n\\q\n");
    let rows = Table::open(&db).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "\\q should write the changed pages before minipg exits");
}

#[test]
fn the_end_of_input_flushes() {
    let db = common::temp_db("sync-eof");
    common::run_with_args(&[&db], "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    let rows = Table::open(&db).expect("the database should open").rows().expect("the rows should decode");
    assert_eq!(rows, vec![alice()], "the end of input should also write the changed pages");
}
`,
  'tests/repl_errors.rs': rs`
// minipg prints errors like Postgres: "ERROR:", two spaces, the message.
// Updated in p5-01: after an error, an insert runs instead of printing a parsed statement.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
mod common;

#[test]
fn errors_are_printed_like_postgres() {
    let out = common::run("hello;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nminipg=> ",
        "a bad statement should print ERROR:, two spaces, the message, then prompt again"
    );
}

#[test]
fn an_error_does_not_stop_minipg() {
    let out = common::run("hello;\nINSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    assert!(out.stdout.ends_with("minipg=> INSERT 0 1\nminipg=> "), "after an error minipg should keep going. Got {:?}", out.stdout);
}
`,
  'tests/repl_sql.rs': rs`
// p11 step 11: the REPL runs SQL.
mod common;

#[test]
fn sql_errors_print_like_postgres() {
    let out = common::run("SELECT * FROM orders;\nINSERT INTO users VALUES (1, 'a', 'b', 'c');\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  relation \"orders\" does not exist\nminipg=> ERROR:  INSERT has more expressions than target columns\nminipg=> ",
        "each error is printed and minipg carries on"
    );
}

#[test]
fn keywords_ignore_case_and_text_can_hold_spaces() {
    let out = common::run("insert into USERS values (1, 'Ann Lee', 'ann@example.com');\nselect * from users;\n");
    assert!(out.stdout.contains("  1 | Ann Lee | ann@example.com\n(1 row)\n"), "a quoted name can hold a space now. Got {:?}", out.stdout);
}
`,
  'tests/repl_statements.rs': rs`
// What minipg prints for a statement. Updated in p5-02: select prints a psql-style table.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
mod common;

#[test]
fn insert_answers_insert_0_1() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nminipg=> ", "an insert should answer INSERT 0 1, like Postgres");
}

#[test]
fn select_prints_an_aligned_table() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\nSELECT * FROM users;\n");
    let expected = concat!(
        "minipg=> INSERT 0 1\n",
        "minipg=> INSERT 0 1\n",
        "minipg=>  id | name  |       email       \n",
        "----+-------+-------------------\n",
        "  1 | alice | alice@example.com\n",
        "  2 | bob   | bob@example.com\n",
        "(2 rows)\n",
        "\n",
        "minipg=> ",
    );
    assert_eq!(out.stdout, expected, "select should print the rows like psql (compare line by line)");
}

#[test]
fn one_row_says_1_row() {
    let out = common::run("INSERT INTO users VALUES (7, 'carol', 'carol@example.com');\nSELECT * FROM users;\n");
    assert!(out.stdout.contains("  7 | carol | carol@example.com\n(1 row)\n\n"), "one row ends with (1 row) and a blank line. Got {:?}", out.stdout);
}

#[test]
fn an_empty_table_still_shows_the_header() {
    let out = common::run("SELECT * FROM users;\n");
    assert_eq!(
        out.stdout,
        "minipg=>  id | name | email \n----+------+-------\n(0 rows)\n\nminipg=> ",
        "with no rows, the header is as wide as the column names, and the count is (0 rows)"
    );
}

#[test]
fn a_wide_id_widens_its_column_and_centres_the_header() {
    let out = common::run("INSERT INTO users VALUES (12345, 'al', 'a@x.io');\nSELECT * FROM users;\n");
    assert!(
        out.stdout.contains("  id   | name | email  \n-------+------+--------\n 12345 | al   | a@x.io\n"),
        "the id column is 5 wide here; \"id\" is centred in it (an odd space goes on the right). Got {:?}",
        out.stdout
    );
}

#[test]
fn non_ascii_names_line_up_by_characters() {
    let out = common::run("INSERT INTO users VALUES (1, 'chlo\u{eb}', 'c@x.io');\nINSERT INTO users VALUES (2, 'bob', 'b@x.io');\nSELECT * FROM users;\n");
    assert!(
        out.stdout.contains(" id | name  | email  \n----+-------+--------\n  1 | chlo\u{eb} | c@x.io\n  2 | bob   | b@x.io\n"),
        "chlo\u{eb} is 5 characters (6 bytes): widths count characters, so the columns line up. Got {:?}",
        out.stdout
    );
}
`,
  'tests/select_where.rs': rs`
// p10-02 step 8: select where id = n finds one row through the index.
// Updated in p11-01: the statement is SQL now, SELECT * FROM users WHERE id = 2;
// The parser tests moved to tests/sql_where.rs.
mod common;

use minipg::storage::buffer_pool::DEFAULT_FRAMES;

#[test]
fn select_where_prints_one_row() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\nSELECT * FROM users WHERE id = 2;\n");
    assert!(
        out.stdout.ends_with("minipg=>  id | name |      email      \n----+------+-----------------\n  2 | bob  | bob@example.com\n(1 row)\n\nminipg=> "),
        "only bob's row is shown, with columns sized to it. Got {:?}",
        out.stdout
    );
}

#[test]
fn a_missing_id_prints_no_rows() {
    let out = common::run("INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nSELECT * FROM users WHERE id = 9;\n");
    assert!(out.stdout.ends_with("(0 rows)\n\nminipg=> "), "no row has id 9. Got {:?}", out.stdout);
}

#[test]
fn select_where_reads_one_heap_page() {
    let db = common::temp_db("where-stats");
    let mut input = String::new();
    for id in 1..=15 {
        input.push_str(&format!("INSERT INTO users VALUES ({id}, 'user{id}', 'user{id}@example.com');\n"));
    }
    common::run_with_args(&[&db], &input); // 2 heap pages, and an index file

    let out = common::run_with_args(&[&db], "SELECT * FROM users WHERE id = 15;\n\\stats\n");
    assert!(
        out.stdout.ends_with(&format!("minipg=> frames: {DEFAULT_FRAMES}\nhits: 0\nmisses: 1\nevictions: 0\nminipg=> ")),
        "the index points at page 1, so the heap pool reads 1 page, where select reads 2. Got {:?}",
        out.stdout
    );
}
`,
  'tests/stats.rs': rs`
// p9 step 5: the pool counts hits, misses and evictions, and \stats prints them.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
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
        input.push_str(&format!("INSERT INTO users VALUES ({id}, 'user{id}', 'user{id}@example.com');\n"));
    }
    common::run_with_args(&[&db], &input); // 15 rows: 2 pages in the file

    let out = common::run_with_args(&[&db], "SELECT * FROM users;\nSELECT * FROM users;\n\\stats\n");
    assert!(
        out.stdout.ends_with(&format!("minipg=> frames: {DEFAULT_FRAMES}\nhits: 2\nmisses: 2\nevictions: 0\nminipg=> ")),
        "the first select reads pages 0 and 1 from disk (2 misses); the second finds both in the pool (2 hits). Got {:?}",
        out.stdout
    );
}
`,
};
const EXECUTE_REMOVE = ["src/parser.rs"];
const EXECUTE_REMOVE_TESTS = ["tests/parser_errors.rs", "tests/parser_insert.rs", "tests/parser_select.rs", "tests/parser_words.rs"];

// t-positions
const POSITIONS = {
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
    /// A row with this id already exists.
    DuplicateKey(i32),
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
            DbError::DuplicateKey(id) => write!(
                f,
                "duplicate key value violates unique constraint \"users_pkey\"\nDETAIL:  Key (id)=({id}) already exists."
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
  'src/format.rs': rs`
//! Turns query results into text, the way psql shows them.
//! Everything here is a pure function: values in, a String out. Nothing is printed.

use crate::error::DbError;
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
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::sql::parser;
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
            write!(output, "{}", format::format_error(&err, line))?;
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
`,
  'src/sql/lexer.rs': rs`
//! The lexer: splits the text of a statement into tokens, and remembers where each one starts.

use crate::error::DbError;

/// What kind of token, and its value.
#[derive(Debug, Clone, PartialEq)]
pub enum TokenKind {
    /// A keyword or a name, in lower case: SELECT and select are the same word.
    Word(String),
    /// A whole number, as written: 42.
    Number(String),
    /// A string literal, without its quotes: 'it''s' is it's.
    Text(String),
    /// Punctuation or an operator: ( ) , ; * = < > <= >= <> -
    Symbol(&'static str),
}

/// One token: its kind, the text it came from, and the byte where that text starts.
#[derive(Debug, Clone, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub text: String,
    pub position: usize,
}

/// Splits a statement into tokens. Spaces, tabs and newlines only separate tokens.
pub fn tokenize(sql: &str) -> Result<Vec<Token>, DbError> {
    let bytes = sql.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let start = i;
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let kind = if b.is_ascii_alphabetic() || b == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            TokenKind::Word(sql[start..i].to_ascii_lowercase())
        } else if b.is_ascii_digit() {
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            TokenKind::Number(sql[start..i].to_string())
        } else if b == b'\'' {
            let (text, end) = string_literal(sql, start)?;
            i = end;
            TokenKind::Text(text)
        } else if let Some((symbol, len)) = symbol(&bytes[i..]) {
            i += len;
            TokenKind::Symbol(symbol)
        } else {
            let c = sql[i..].chars().next().unwrap_or('?');
            return Err(DbError::SyntaxError { near: c.to_string(), position: i });
        };
        tokens.push(Token { kind, text: sql[start..i].to_string(), position: start });
    }
    Ok(tokens)
}

/// Reads the string literal whose opening quote is at start. Two quotes in a row ('')
/// stand for one quote in the text. Returns the text and the byte just after the closing quote.
fn string_literal(sql: &str, start: usize) -> Result<(String, usize), DbError> {
    let mut text = String::new();
    let mut i = start + 1;
    loop {
        let Some(len) = sql[i..].find('\'') else {
            return Err(DbError::UnterminatedString { text: sql[start..].to_string(), position: start });
        };
        text.push_str(&sql[i..i + len]);
        i += len + 1; // past the quote
        if sql[i..].starts_with('\'') {
            text.push('\''); // '' is one quote: keep it and read on
            i += 1;
        } else {
            return Ok((text, i));
        }
    }
}

/// The symbol these bytes start with, and how many bytes it takes. Two-byte symbols first.
fn symbol(rest: &[u8]) -> Option<(&'static str, usize)> {
    match rest {
        [b'<', b'=', ..] => Some(("<=", 2)),
        [b'>', b'=', ..] => Some((">=", 2)),
        [b'<', b'>', ..] | [b'!', b'=', ..] => Some(("<>", 2)), // Postgres reads != as <>
        [b'(', ..] => Some(("(", 1)),
        [b')', ..] => Some((")", 1)),
        [b',', ..] => Some((",", 1)),
        [b';', ..] => Some((";", 1)),
        [b'*', ..] => Some(("*", 1)),
        [b'=', ..] => Some(("=", 1)),
        [b'<', ..] => Some(("<", 1)),
        [b'>', ..] => Some((">", 1)),
        [b'-', ..] => Some(("-", 1)),
        _ => None,
    }
}
`,
  'src/sql/parser.rs': rs`
//! The parser: tokens in, a syntax tree out. Each grammar rule is one method,
//! and a rule calls the rules it is made of. This is called recursive descent.
//!
//!   statement   = create | insert | select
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
    /// statement = create | insert | select
    fn statement(&mut self) -> Result<Statement, DbError> {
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
const POSITIONS_TESTS = {
  'tests/repl_errors.rs': rs`
// minipg prints errors like Postgres: "ERROR:", two spaces, the message.
// Updated in p5-01: after an error, an insert runs instead of printing a parsed statement.
// Updated in p11-01: statements are SQL now, like INSERT INTO users VALUES (1, 'alice', 'alice@example.com');
// Updated in p11-01: a syntax error also shows the line and a caret under the spot, like psql.
mod common;

#[test]
fn errors_are_printed_like_postgres() {
    let out = common::run("hello;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nLINE 1: hello;\n        ^\nminipg=> ",
        "a bad statement should print ERROR:, two spaces, the message, then the line with a caret under the error, then prompt again"
    );
}

#[test]
fn an_error_does_not_stop_minipg() {
    let out = common::run("hello;\nINSERT INTO users VALUES (1, 'alice', 'alice@example.com');\n");
    assert!(out.stdout.ends_with("minipg=> INSERT 0 1\nminipg=> "), "after an error minipg should keep going. Got {:?}", out.stdout);
}
`,
  'tests/repl_lib.rs': rs`
// Refactor step 2: the REPL is library code. These tests run it inside the test process,
// with bytes as input and a Vec as output. No terminal, no child process.
// Updated in p11-01: a syntax error also shows the line and a caret under the spot, like psql.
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
        run_in_process("hello;\n\\q\n"),
        "minipg=> ERROR:  syntax error at or near \"hello\"\nLINE 1: hello;\n        ^\nminipg=> ",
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
    let result = repl::run("SELECT * FROM users;\n".as_bytes(), BrokenOutput);
    assert!(matches!(result, Err(DbError::Io(_))), "when writing fails, repl::run should return Err(DbError::Io(..)) instead of panicking");
}
`,
  'tests/repl_loop.rs': rs`
// Keep reading until the input ends. Updated in p4-01: lines are parsed, not echoed.
// Updated in p11-01: a syntax error also shows the line and a caret under the spot, like psql.
mod common;

#[test]
fn prompts_again_after_each_line() {
    let out = common::run("hello;\nworld;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nLINE 1: hello;\n        ^\nminipg=> ERROR:  syntax error at or near \"world\"\nLINE 1: world;\n        ^\nminipg=> ",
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
    let out = common::run("\n   \n  hello;  \n");
    assert_eq!(
        out.stdout,
        "minipg=> minipg=> minipg=> ERROR:  syntax error at or near \"hello\"\nLINE 1: hello;\n        ^\nminipg=> ",
        "blank lines should only print a new prompt, and spaces around a line should be trimmed"
    );
}
`,
  'tests/repl_quit.rs': rs`
// \q quits. Updated in p4-01: lines are parsed, not echoed.
// Updated in p11-01: a syntax error also shows the line and a caret under the spot, like psql.
mod common;

#[test]
fn backslash_q_quits() {
    let out = common::run("hello;\n\\q\nb\n");
    assert!(out.finished, "minipg should exit after \\q");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"hello\"\nLINE 1: hello;\n        ^\nminipg=> ",
        "after \\q minipg should stop at once: no more prompts, and \"b\" should never be read"
    );
}

#[test]
fn backslash_q_with_spaces_around_it_quits() {
    let out = common::run("  \\q  \nb\n");
    assert_eq!(out.stdout, "minipg=> ", "\"  \\q  \" is still \\q once trimmed");
}
`,
  'tests/sql_positions.rs': rs`
// p11 step 12: syntax errors know where they are, and minipg points at the spot like psql.
mod common;

use minipg::error::DbError;
use minipg::format;
use minipg::sql::parser;

fn position_of(sql: &str) -> Option<usize> {
    parser::parse(sql).expect_err("this statement should be an error").position()
}

#[test]
fn a_syntax_error_knows_its_byte() {
    assert_eq!(position_of("select * frm users"), Some(9), "frm starts at byte 9");
    assert_eq!(position_of("select # from users"), Some(7), "the lexer's errors have positions too: # is at byte 7");
    assert_eq!(position_of("insert into t values ('abc"), Some(22), "an unterminated string points at its opening quote");
}

#[test]
fn the_end_of_input_is_the_length_of_the_statement() {
    assert_eq!(position_of("select * from"), Some(13), "the statement is 13 bytes long: the error is just after it");
}

#[test]
fn other_errors_have_no_position() {
    assert_eq!(DbError::DuplicateKey(1).position(), None, "a duplicate key is not a syntax error");
    assert_eq!(DbError::UndefinedTable("t".to_string()).position(), None, "minipg does not point at table names (Postgres does)");
}

#[test]
fn format_error_draws_a_caret_under_the_spot() {
    let sql = "select * frm users;";
    let err = parser::parse(sql).expect_err("frm is not FROM");
    assert_eq!(
        format::format_error(&err, sql),
        "ERROR:  syntax error at or near \"frm\"\nLINE 1: select * frm users;\n                 ^\n",
        "\"LINE 1: \" is 8 characters and frm is 9 more in: the caret has 17 spaces before it"
    );
}

#[test]
fn the_caret_is_on_the_right_line() {
    let sql = "SELECT *\nFRM users;";
    let err = parser::parse(sql).expect_err("FRM is not FROM");
    assert_eq!(
        format::format_error(&err, sql),
        "ERROR:  syntax error at or near \"FRM\"\nLINE 2: FRM users;\n        ^\n",
        "the error is on the second line of the statement, at its start"
    );
}

#[test]
fn the_caret_counts_characters() {
    let sql = "select * from t where x = 'chlo\u{eb}' frm";
    let err = parser::parse(sql).expect_err("frm does not fit after the condition");
    let expected = format!("ERROR:  syntax error at or near \"frm\"\nLINE 1: {sql}\n{}^\n", " ".repeat(8 + 34));
    assert_eq!(format::format_error(&err, sql), expected, "\u{eb} is 2 bytes but 1 character: frm is at byte 35, character 34");
}

#[test]
fn errors_without_a_position_print_one_line() {
    assert_eq!(format::format_error(&DbError::DuplicateKey(1), "insert ..."), format!("ERROR:  {}\n", DbError::DuplicateKey(1)), "no LINE and no caret");
}

#[test]
fn the_repl_shows_the_caret() {
    let out = common::run("SELECT * FRM users;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  syntax error at or near \"FRM\"\nLINE 1: SELECT * FRM users;\n                 ^\nminipg=> ",
        "the same three lines psql prints"
    );
}
`,
};

// t-semicolons
const SEMICOLONS = {
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::error::DbError;
use crate::executor;
use crate::format;
use crate::meta::{self, MetaCommand};
use crate::sql::{lexer, parser};
use crate::table::Table;

/// Runs the REPL on an empty table in memory, until \q or the end of the input.
pub fn run(input: impl BufRead, output: impl Write) -> Result<(), DbError> {
    run_with(Table::new(), input, output)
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
  'src/sql/lexer.rs': rs`
//! The lexer: splits the text of a statement into tokens, and remembers where each one starts.

use crate::error::DbError;

/// What kind of token, and its value.
#[derive(Debug, Clone, PartialEq)]
pub enum TokenKind {
    /// A keyword or a name, in lower case: SELECT and select are the same word.
    Word(String),
    /// A whole number, as written: 42.
    Number(String),
    /// A string literal, without its quotes: 'it''s' is it's.
    Text(String),
    /// Punctuation or an operator: ( ) , ; * = < > <= >= <> -
    Symbol(&'static str),
}

/// One token: its kind, the text it came from, and the byte where that text starts.
#[derive(Debug, Clone, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub text: String,
    pub position: usize,
}

/// Splits a statement into tokens. Spaces, tabs and newlines only separate tokens.
pub fn tokenize(sql: &str) -> Result<Vec<Token>, DbError> {
    let bytes = sql.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let start = i;
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let kind = if b.is_ascii_alphabetic() || b == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            TokenKind::Word(sql[start..i].to_ascii_lowercase())
        } else if b.is_ascii_digit() {
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            TokenKind::Number(sql[start..i].to_string())
        } else if b == b'\'' {
            let (text, end) = string_literal(sql, start)?;
            i = end;
            TokenKind::Text(text)
        } else if let Some((symbol, len)) = symbol(&bytes[i..]) {
            i += len;
            TokenKind::Symbol(symbol)
        } else {
            let c = sql[i..].chars().next().unwrap_or('?');
            return Err(DbError::SyntaxError { near: c.to_string(), position: i });
        };
        tokens.push(Token { kind, text: sql[start..i].to_string(), position: start });
    }
    Ok(tokens)
}

/// Where the first statement in text ends: the byte of the first semicolon outside quotes.
/// None if there is no such semicolon yet: the statement goes on.
pub fn statement_end(text: &str) -> Option<usize> {
    let mut in_string = false;
    for (i, b) in text.bytes().enumerate() {
        match b {
            b'\'' => in_string = !in_string, // '' inside a string flips twice: still inside
            b';' if !in_string => return Some(i),
            _ => {}
        }
    }
    None
}

/// Reads the string literal whose opening quote is at start. Two quotes in a row ('')
/// stand for one quote in the text. Returns the text and the byte just after the closing quote.
fn string_literal(sql: &str, start: usize) -> Result<(String, usize), DbError> {
    let mut text = String::new();
    let mut i = start + 1;
    loop {
        let Some(len) = sql[i..].find('\'') else {
            return Err(DbError::UnterminatedString { text: sql[start..].to_string(), position: start });
        };
        text.push_str(&sql[i..i + len]);
        i += len + 1; // past the quote
        if sql[i..].starts_with('\'') {
            text.push('\''); // '' is one quote: keep it and read on
            i += 1;
        } else {
            return Ok((text, i));
        }
    }
}

/// The symbol these bytes start with, and how many bytes it takes. Two-byte symbols first.
fn symbol(rest: &[u8]) -> Option<(&'static str, usize)> {
    match rest {
        [b'<', b'=', ..] => Some(("<=", 2)),
        [b'>', b'=', ..] => Some((">=", 2)),
        [b'<', b'>', ..] | [b'!', b'=', ..] => Some(("<>", 2)), // Postgres reads != as <>
        [b'(', ..] => Some(("(", 1)),
        [b')', ..] => Some((")", 1)),
        [b',', ..] => Some((",", 1)),
        [b';', ..] => Some((";", 1)),
        [b'*', ..] => Some(("*", 1)),
        [b'=', ..] => Some(("=", 1)),
        [b'<', ..] => Some(("<", 1)),
        [b'>', ..] => Some((">", 1)),
        [b'-', ..] => Some(("-", 1)),
        _ => None,
    }
}
`,
};
const SEMICOLONS_TESTS = {
  'tests/repl_prompt.rs': rs`
// The prompt. Updated in p4-01: minipg no longer echoes lines, it parses them.
// Updated in p11-01: a statement ends at its semicolon, so the test statement has one.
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
    let out = common::run("hello;\n");
    assert!(
        out.stdout.starts_with("minipg=> ERROR:  syntax error at or near \"hello\"\n"),
        "after the prompt, minipg should answer the line it read. \"hello\" is not a statement. It printed {:?}",
        out.stdout
    );
}
`,
  'tests/repl_semicolon.rs': rs`
// p11 step 13: a statement ends at its semicolon. It can take several lines, and one line can hold several.
mod common;

use minipg::sql::lexer;

#[test]
fn statement_end_finds_the_first_semicolon_outside_quotes() {
    assert_eq!(lexer::statement_end("select 1; select 2;"), Some(8), "the first ; is at byte 8");
    assert_eq!(lexer::statement_end("select * from users"), None, "no ; yet: the statement goes on");
    assert_eq!(lexer::statement_end("values ('a;b')"), None, "a ; inside quotes does not end the statement");
    assert_eq!(lexer::statement_end("'it''s;';"), Some(8), "'' inside a string keeps you inside it");
}

#[test]
fn a_statement_can_take_several_lines() {
    let out = common::run("SELECT *\nFROM users;\n");
    assert_eq!(
        out.stdout,
        "minipg=> minipg->  id | name | email \n----+------+-------\n(0 rows)\n\nminipg=> ",
        "after a line with no ;, the prompt becomes minipg-> and the statement goes on"
    );
}

#[test]
fn a_line_can_hold_several_statements() {
    let out = common::run("INSERT INTO users VALUES (1, 'a', 'a@x.io'); INSERT INTO users VALUES (2, 'b', 'b@x.io');\n");
    assert_eq!(out.stdout, "minipg=> INSERT 0 1\nINSERT 0 1\nminipg=> ", "both statements run, then one prompt");
}

#[test]
fn a_semicolon_inside_quotes_is_text() {
    let out = common::run("INSERT INTO users VALUES (1, 'a;b', 'c');\nSELECT * FROM users;\n");
    assert!(out.stdout.contains("  1 | a;b  | c\n"), "the name is a;b. Got {:?}", out.stdout);
}

#[test]
fn the_end_of_input_runs_the_last_statement() {
    let out = common::run("INSERT INTO users VALUES (1, 'a', 'b')\n");
    assert_eq!(out.stdout, "minipg=> minipg-> INSERT 0 1\n", "like psql reading a file, minipg runs what is left at the end of input");
}

#[test]
fn quitting_drops_an_unfinished_statement() {
    let out = common::run("INSERT INTO users VALUES (1, 'a', 'b')\n\\q\n");
    assert_eq!(out.stdout, "minipg=> minipg-> ", "\\q quits at once; the statement without ; never runs");
}

#[test]
fn a_lone_semicolon_does_nothing() {
    let out = common::run(";\n");
    assert_eq!(out.stdout, "minipg=> minipg=> ", "an empty statement prints nothing");
}
`,
};

export default {
  goal: 'Replace the word-splitting parser with a real SQL front end: a lexer that turns text into tokens, a syntax tree, and a recursive descent parser for CREATE TABLE, INSERT and SELECT with WHERE. Errors point at the spot the way psql does, and statements end at a semicolon.',
  sections: [
    {
      type: 'read', id: 'why', title: 'From words to SQL',
      blocks: [
        'Today minipg splits a line on spaces. `insert 1 Ann Lee ann@example.com` breaks, because the name holds a space. Real SQL needs quotes, parentheses, operators and keywords in any case:',
        { code: rs`
INSERT INTO users VALUES (1, 'Ann Lee', 'ann@example.com');
SELECT * FROM users WHERE id = 1;` },
        'SQL databases read a statement in two passes. The **lexer** cuts the text into tokens: words, numbers, strings and symbols. The **parser** checks the order of the tokens against the grammar and builds a **syntax tree**, a Rust value that says what the statement asks for. The executor then runs the tree:',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="The text SELECT * FROM users WHERE id = 1 goes into the lexer, which gives the tokens select, star, from, users, where, id, equals, 1. The parser turns the tokens into a tree: Select with projection All, table users and filter Compare of Column id, Eq and Literal 1. The executor runs the tree against the table">
  <rect x="10" y="10" width="620" height="36" rx="3" class="box"/><text x="22" y="33" class="mono">SELECT * FROM users WHERE id = 1</text>
  <path class="arrow" d="M80 46 L80 74"/><text x="92" y="66" class="lbl">lexer</text>
  <rect x="10" y="76" width="620" height="36" rx="3" class="hot"/><text x="22" y="99" class="mono">[select] [*] [from] [users] [where] [id] [=] [1]</text>
  <path class="arrow" d="M80 112 L80 140"/><text x="92" y="132" class="lbl">parser</text>
  <rect x="10" y="142" width="620" height="54" rx="3" class="ok"/><text x="22" y="164" class="mono">Select { projection: All, table: "users",</text><text x="22" y="184" class="mono">  filter: Some(Compare { Column("id"), Eq, Literal(1) }) }</text>
  <path class="arrow" d="M80 196 L80 224"/><text x="92" y="216" class="lbl">executor</text>
  <text x="10" y="242" class="lbl">the executor reads the tree, asks the index for id 1, and returns the rows</text>
</svg>`, caption: 'Each pass has one job. The lexer knows nothing about grammar, and the parser never looks at characters.' },
        { terms: [
          ['token', 'One piece of a statement (a word, a number, a string or a symbol) and the place where it starts.'],
          ['syntax tree', 'The statement as nested Rust values. Also called an AST (abstract syntax tree).'],
          ['grammar', 'The rules for which tokens may follow which.'],
        ] },
        { pg: 'Postgres\'s lexer is `src/backend/parser/scan.l` and its grammar is `gram.y`. Tools (flex and bison) turn them into C code at build time. The result of `raw_parser()` is a tree of nodes such as `SelectStmt` and `InsertStmt`. A second step, the analyzer, looks up table names in the catalog. minipg writes its lexer and parser by hand.' },
      ],
    },
    {
      type: 'read', id: 'lexer', title: 'The lexer cuts text into tokens',
      blocks: [
        'The lexer walks the bytes of the statement once, left to right. The first byte of a token says what kind it is: a letter starts a word, a digit starts a number, a quote starts a string, anything else must be a symbol.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="The text SELECT * FROM users; with byte numbers. Token 1: Word select, text SELECT, position 0. Token 2: Symbol star at 7. Token 3: Word from, text FROM, at 9. Token 4: Word users at 14. Token 5: Symbol semicolon at 19. Spaces separate tokens and make none">
  <text x="10" y="20" class="lbl">byte</text>
  <text x="60" y="20" class="mono">0      7 9    14   19</text>
  <text x="60" y="42" class="mono">SELECT * FROM users;</text>
  <rect x="10" y="62" width="200" height="40" class="hot"/><text x="22" y="80" class="mono">Word("select")</text><text x="22" y="96" class="lbl">text SELECT, position 0</text>
  <rect x="220" y="62" width="130" height="40" class="box"/><text x="232" y="80" class="mono">Symbol("*")</text><text x="232" y="96" class="lbl">position 7</text>
  <rect x="360" y="62" width="130" height="40" class="box"/><text x="372" y="80" class="mono">Word("from")</text><text x="372" y="96" class="lbl">text FROM, 9</text>
  <rect x="10" y="112" width="200" height="40" class="box"/><text x="22" y="130" class="mono">Word("users")</text><text x="22" y="146" class="lbl">position 14</text>
  <rect x="220" y="112" width="130" height="40" class="box"/><text x="232" y="130" class="mono">Symbol(";")</text><text x="232" y="146" class="lbl">position 19</text>
  <text x="10" y="182" class="lbl">a word is stored in lower case, so the parser compares it with "select" once</text>
  <text x="10" y="204" class="lbl">the text as written and the position are kept for error messages</text>
</svg>`, caption: 'A token holds its kind, its text as written, and the byte where it starts.' },
        'Some symbols are two bytes long: `<=`, `>=` and `<>`. The lexer checks for those before the one-byte symbols, or `<=` would come out as `<` and `=`. A slice pattern on the remaining bytes does both checks in one `match`:',
        { code: rs`
fn symbol(rest: &[u8]) -> Option<(&'static str, usize)> {
    match rest {
        [b'<', b'=', ..] => Some(("<=", 2)),
        [b'<', ..] => Some(("<", 1)),
        [b'=', ..] => Some(("=", 1)),
        _ => None,
    }
}

fn main() {
    for text in ["<= 5", "< 5", "= 5", "# 5"] {
        println!("{text:6} -> {:?}", symbol(text.as_bytes()));
    }
}`, run: true },
        '`b\'<\'` is the byte value of `<`, a `u8`. The `..` matches the rest of the slice, however long.',
        { terms: [
          ['`Option<(&\'static str, usize)>`', 'Either `None` or `Some` of the symbol\'s text and its length in bytes. `&\'static str` is a string literal, text stored inside the program that lives as long as it runs.'],
          ['`text.as_bytes()`', 'It gives a `&str`\'s bytes as a `&[u8]` slice, without copying (lesson 1.8).'],
          ['`{text:6}`', 'It pads `text` with spaces to at least 6 characters, so the arrows line up.'],
        ] },
        { mem: 'The lexer reads the statement\'s bytes in place and allocates one small `String` per word, number and token text. `SELECT * FROM users;` makes 5 tokens. A token\'s `position` is a byte offset into the statement, so it costs 8 bytes and needs no copy of the text.' },
        { pg: 'Postgres also folds unquoted words to lower case: `SELECT` and `select` are the same keyword, and `Users` names the table `users`. A name in double quotes (`"Users"`) keeps its case. minipg skips quoted names. Postgres lists its several hundred keywords in `src/include/parser/kwlist.h`.' },
      ],
    },
    {
      type: 'task', id: 't-lexer', kind: 'build', title: 'Tokenize words, numbers and symbols',
      focus: 'src/sql/lexer.rs',
      blocks: [
        'Start the `sql` module: `src/sql/mod.rs` with `pub mod lexer;`, and `pub mod sql;` in `lib.rs`. Then write the lexer:',
        { code: rs`
pub enum TokenKind {
    Word(String),           // lower case: SELECT is Word("select")
    Number(String),         // as written: 42
    Symbol(&'static str),   // ( ) , ; * = < > <= >= <> -
}

pub struct Token {
    pub kind: TokenKind,
    pub text: String,       // as written: SELECT
    pub position: usize,    // the byte where the token starts
}

pub fn tokenize(sql: &str) -> Result<Vec<Token>, DbError>`, file: 'src/sql/lexer.rs' },
        { list: [
          'Spaces, tabs and newlines separate tokens.',
          'A word starts with a letter or `_`, then letters, digits and `_`.',
          'A number is a run of digits. `-7` is two tokens: the symbol `-` and the number `7`.',
          '`!=` is another way to write `<>`. Both become `Symbol("<>")`, as in Postgres.',
          'Any other character is `DbError::SyntaxError` with that character.',
        ] },
        'Derive `Debug, Clone, PartialEq` on both types. Read `tests/sql_lexer.rs`.',
      ],
      newHere: [
        { name: '`src/sql/mod.rs`', what: 'A module can be a folder. `src/sql/mod.rs` is the module `sql` itself, and its `pub mod lexer;` line makes `src/sql/lexer.rs` a child module, `sql::lexer` (lesson 1.13).' },
        { name: "`Symbol(&'static str)`", what: "`Symbol` holds a string literal. A `&'static str` lives as long as the program, as the reading showed." },
        { name: '`sql.as_bytes()` and `b\'_\'`', what: '`as_bytes` gives the text as a `&[u8]` slice of bytes (lesson 1.8). `b\'_\'` is the byte value of the character `_`, as the reading showed for `b\'<\'`.' },
        { name: '`is_ascii_whitespace`, `is_ascii_alphabetic`, `is_ascii_alphanumeric`, `is_ascii_digit`', what: 'They say whether a byte is a space, tab or newline, a letter, a letter or digit, or a digit. They only know ASCII, the 128 characters of plain English text.' },
        { name: '`continue`', what: '`continue` jumps to the next round and skips the rest of the body.' },
        { name: '`let kind = if ... { ... } else if ... { ... } else { ... };`', what: 'This `if` gives back a value. The last expression of the branch that runs becomes `kind`. A branch that ends in `return` leaves the whole function instead.' },
        { name: '`to_ascii_lowercase()`', what: 'It makes a new `String` with A to Z turned into a to z. Other characters stay the same.' },
        { name: '`sql[i..].chars().next().unwrap_or(\'?\')`', what: '`chars()` walks the text character by character. `next()` takes the first one as an `Option<char>`, and `unwrap_or` gives `?` if there is none.' },
        { name: '`[b\'<\', b\'>\', ..] | [b\'!\', b\'=\', ..]`', what: 'This arm joins two slice patterns with `|`. It matches if either one fits.' },
        { name: '`.into_iter().map(|t| t.kind).collect()` in the tests', what: 'This takes the tokens out of the vector one by one, keeps each token\'s `kind`, and collects those into a new `Vec` (lesson 1.12).' },
      ],
      tests: LEXER_TESTS,
      solution: LEXER,
      why: [
        { name: 'A lexer separate from the parser',
          what: '`tokenize` turns the whole text into a `Vec<Token>` before any grammar runs.',
          why: 'The parser then compares whole tokens and never deals with spaces, case or quotes. Each part stays small enough to test alone. The cost is one `Vec` of tokens per statement.' },
        { name: 'A loop over bytes with an index',
          what: '`i` walks `sql.as_bytes()`, and each token is the text `sql[start..i]`.',
          why: 'A token\'s position is a byte offset, and `i` is that offset. Every byte that starts or ends a word, number or symbol is ASCII. So `start` and `i` always sit between whole characters, and slicing `sql[start..i]` never cuts a character in half.' },
        { name: 'Words in lower case, with the original text kept',
          what: '`Word` holds `select` for `SELECT`, and `text` keeps `SELECT`.',
          why: 'The parser compares with `"select"` once instead of ignoring case everywhere. Error messages need the text as the user typed it. Postgres folds unquoted words the same way.' },
        { name: '`Number` holds a `String`',
          what: 'The lexer keeps the digits as text.',
          why: 'A minus sign is a separate token, and only the parser knows whether it belongs to the number. The parser joins them and converts once, and the "too big" error can then show the digits as written.' },
        { name: "`Symbol(&'static str)`",
          what: 'A symbol holds one of a fixed set of literals, such as `"<="`.',
          why: 'The symbols are known when the program compiles, so a literal costs no allocation, where a `String` would allocate for each. The parser matches it directly with `TokenKind::Symbol("=")`. An enum with one variant per symbol would work too, with a dozen more names to learn.' },
        { name: 'Two-byte symbols first, and `!=` as `<>`',
          what: 'The `symbol` match lists `<=`, `>=` and `<>` before `<` and `>`.',
          why: 'A `match` takes the first arm that fits, so `<` first would cut `<=` in two. Turning `!=` into `<>` leaves the parser one symbol for "not equal". Postgres does the same.' },
        { name: '`-` as its own symbol',
          what: '`-7` makes two tokens.',
          why: 'In `a-7`, the minus is subtraction, and the lexer cannot tell that from a negative number. Postgres\'s lexer also leaves the sign to the parser.' },
        { name: 'The error names a whole character',
          what: 'For `#` or `é`, the error holds the full character at `i`.',
          why: '`é` is two bytes in UTF-8, and slicing one byte would cut it in half, which panics. `chars().next()` reads the whole character. It returns an `Option`, so `unwrap_or` gives a fallback without an `unwrap` in library code.' },
        { name: 'Deriving `Debug, Clone, PartialEq`',
          what: 'Both `TokenKind` and `Token` get these traits.',
          why: 'The tests compare tokens with `assert_eq!`, which needs `PartialEq` to compare and `Debug` to print a difference. `Clone` lets later code copy a token when it needs one.' },
      ],
      hints: [
        'Loop with an index over `sql.as_bytes()`. Remember `let start = i;` at the top of each token, so the token\'s text is `sql[start..i]` once `i` has moved past it.',
        'A `Symbol` holds a `&\'static str` (a string literal that lives as long as the program). The `symbol` function in the reading returns those literals, so no `String` is needed.',
        { code: rs`
let kind = if b.is_ascii_alphabetic() || b == b'_' {
    while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
        i += 1;
    }
    TokenKind::Word(sql[start..i].to_ascii_lowercase())
} else if b.is_ascii_digit() {
    // the same loop with is_ascii_digit
} else if let Some((symbol, len)) = symbol(&bytes[i..]) {
    i += len;
    TokenKind::Symbol(symbol)
} else {
    // the error
};` },
        'For the error, take the whole character at `i`, which may be several bytes: `sql[i..].chars().next()`. It returns an `Option`, so give a fallback with `unwrap_or(\'?\')`.',
        'Two patterns in one arm share the result: `[b\'<\', b\'>\', ..] | [b\'!\', b\'=\', ..] => Some(("<>", 2)),`.',
      ],
    },
    {
      type: 'task', id: 't-strings', kind: 'build', title: 'Read string literals',
      focus: 'src/sql/lexer.rs',
      blocks: [
        'A SQL string sits in single quotes. A quote inside the text is written twice:',
        { table: { head: ['You type', 'The text'], rows: [
          ['`\'alice\'`', '`alice`'],
          ['`\'Ann Lee\'`', '`Ann Lee`'],
          ['`\'it\'\'s\'`', '`it\'s`'],
          ['`\'a;b\'`', '`a;b` (symbols inside quotes are text)'],
        ] } },
        { list: [
          'Add `TokenKind::Text(String)`: the text without its quotes.',
          'The token\'s `text` keeps the quotes as written, like every other token.',
          'A string with no closing quote is a new error, `DbError::UnterminatedString(String)`, holding the text from the opening quote to the end. Its message is Postgres\'s: `unterminated quoted string at or near "\'abc"`.',
        ] },
        'Read `tests/sql_strings.rs`.',
      ],
      newHere: [
        { name: "`b'\\''`", what: "This is a single quote as a byte. In a character literal, you write a quote as `\\'`." },
        { name: '`loop { ... }`', what: '`loop` has no condition (lesson 1.3). It runs until a `return` or `break` inside it.' },
        { name: "`sql[i..].find('\\'')`", what: 'It looks for the next quote from byte `i` on. It returns `Some(distance)` from `i`, or `None` if no quote is left.' },
        { name: '`let Some(len) = ... else { return ... };`', what: 'It takes the value out of a `Some`, or runs `else` for `None` (lesson 4.1).' },
        { name: '`text.push_str(...)`, `text.push(...)` and `starts_with`', what: '`push_str` adds a `&str` to the end of a `String`, and `push` adds one `char` (lesson 1.5). `starts_with` says whether text begins with a given character.' },
        { name: '`Result<(String, usize), DbError>`', what: 'On success it holds a pair, the string\'s text and the byte right after its closing quote.' },
        { name: "`\"chlo\\u{eb}\"` in the tests", what: '`\\u{eb}` writes a character by its Unicode number. `eb` is `ë`, so this is the text `chloë`.' },
        { name: '`DbError::UnterminatedString { .. }` in the tests', what: 'This pattern matches the variant and ignores what it holds. `..` means "any fields".' },
      ],
      tests: STRINGS_TESTS,
      solution: STRINGS,
      why: [
        { name: 'A `string_literal` helper',
          what: 'It reads one string and returns its text and the byte after it. `tokenize` sets `i` to that byte.',
          why: 'Strings have their own rules (the quotes, the doubled quote, the missing end). A helper keeps those rules out of the main loop. It returns both values, because `tokenize` needs the text and the place to go on from.' },
        { name: 'The quote branch comes before the symbol branch',
          what: '`tokenize` checks `b == b\'\\\'\'` first.',
          why: '`symbol` knows nothing about quotes, so a quote reaching it would become "syntax error at or near". The order of the `if` branches decides which rule wins.' },
        { name: '`find` jumps from quote to quote',
          what: 'Each round copies everything up to the next quote in one `push_str`.',
          why: 'Reading byte by byte would need more code. Copying whole slices also keeps UTF-8 characters such as `ë` whole, because a slice is only cut at a quote.' },
        { name: 'Checking for `\'\'` after each quote',
          what: 'If another quote follows straight away, the code pushes one `\'` and reads on.',
          why: 'That is how SQL writes a quote inside a string: `\'it\'\'s\'` is `it\'s`. Any other byte after the quote means the string has ended.' },
        { name: '`Text` without quotes, `text` with them',
          what: 'The token\'s kind holds the value, and its `text` holds what you typed.',
          why: 'The executor needs the value. Error messages need the text as written, quotes included, the way Postgres shows it.' },
        { name: 'A new error variant',
          what: '`UnterminatedString` holds the text from the opening quote to the end.',
          why: 'Its message differs from a syntax error: `unterminated quoted string at or near "\'abc"`. A variant per message keeps `Display` a plain `match`, as in lesson 4.2.' },
      ],
      hints: [
        'Write a helper `fn string_literal(sql: &str, start: usize) -> Result<(String, usize), DbError>` that returns the text and the byte after the closing quote. `tokenize` sets `i` to that byte.',
        '`sql[i..].find(\'\\\'\')` gives the distance to the next quote, or `None` if there is none. `None` means the string never ends.',
        { code: rs`
let mut text = String::new();
let mut i = start + 1;
loop {
    let Some(len) = sql[i..].find('\'') else {
        return Err(DbError::UnterminatedString(sql[start..].to_string()));
    };
    text.push_str(&sql[i..i + len]);
    i += len + 1; // past the quote
    // another quote right here means '' : push one quote and go on. Otherwise the string ended.
}` },
        'Check for the quote branch before the symbol branch in `tokenize`, since `\'` is no symbol.',
      ],
    },
    {
      type: 'read', id: 'tree', title: 'A tree of Rust values',
      blocks: [
        'The parser\'s output is plain Rust data. A condition like `id = 1 AND name = \'bob\'` is a tree. Each node is an `Expr`, and some nodes hold other nodes:',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Expression tree. The root is And. Its left child is Compare with op Eq, holding Column id and Literal 1. Its right child is Compare with op Eq, holding Column name and Literal bob. Each child is behind a Box, an 8-byte pointer to the heap">
  <rect x="240" y="10" width="160" height="40" class="hot"/><text x="252" y="35" class="mono">And(_, _)</text>
  <path class="arrow-b" d="M280 50 L160 96"/><path class="arrow-b" d="M360 50 L480 96"/>
  <text x="170" y="74" class="lbl blue">Box</text><text x="440" y="74" class="lbl blue">Box</text>
  <rect x="60" y="98" width="200" height="40" class="box"/><text x="72" y="123" class="mono">Compare { op: Eq }</text>
  <rect x="380" y="98" width="200" height="40" class="box"/><text x="392" y="123" class="mono">Compare { op: Eq }</text>
  <path class="arrow-b" d="M100 138 L70 184"/><path class="arrow-b" d="M220 138 L250 184"/>
  <path class="arrow-b" d="M420 138 L390 184"/><path class="arrow-b" d="M540 138 L570 184"/>
  <rect x="10" y="186" width="130" height="36" class="ok"/><text x="20" y="209" class="mono">Column("id")</text>
  <rect x="180" y="186" width="120" height="36" class="ok"/><text x="190" y="209" class="mono">Literal(1)</text>
  <rect x="330" y="186" width="140" height="36" class="ok"/><text x="340" y="209" class="mono">Column("name")</text>
  <rect x="490" y="186" width="140" height="36" class="ok"/><text x="500" y="209" class="mono">Literal('bob')</text>
  <text x="10" y="244" class="lbl">the leaves are columns and values; the inner nodes combine them</text>
</svg>`, caption: 'An expression that contains expressions. The blue arrows are Box pointers to the heap.' },
        'An `Expr` that holds an `Expr` directly would need infinite size: Rust must know how many bytes an enum takes, and the size would include itself. This fails to compile:',
        { code: rs`
enum Expr {
    Number(i64),
    Add(Expr, Expr),
}

fn main() {}`, run: true, expect: 'compile-error' },
        'A `Box<Expr>` is a pointer to an `Expr` on the heap, 8 bytes whatever it points to. With boxes the size is known, and a function can walk the tree by calling itself on each child:',
        { code: rs`
enum Expr {
    Number(i64),
    Add(Box<Expr>, Box<Expr>),
    Mul(Box<Expr>, Box<Expr>),
}

fn eval(expr: &Expr) -> i64 {
    match expr {
        Expr::Number(n) => *n,
        Expr::Add(a, b) => eval(a) + eval(b),
        Expr::Mul(a, b) => eval(a) * eval(b),
    }
}

fn main() {
    // 1 + 2 * 3
    let tree = Expr::Add(
        Box::new(Expr::Number(1)),
        Box::new(Expr::Mul(Box::new(Expr::Number(2)), Box::new(Expr::Number(3)))),
    );
    println!("{}", eval(&tree));
    println!("an Expr takes {} bytes", std::mem::size_of::<Expr>());
}`, run: true },
        { terms: [
          ['`Box::new(value)`', 'It moves the value to the heap and returns a `Box`, the owning pointer to it. Dropping the `Box` frees the heap memory.'],
          ['`*n`', 'In `match expr`, `expr` is a reference, so `n` is a `&i64`. `*n` reads the number it points to (lesson 1.7).'],
          ['`eval(a)`', '`a` is a `&Box<Expr>`, and `eval` wants a `&Expr`. Rust follows the `Box` for you here, the same way method calls follow references.'],
          ['`std::mem::size_of::<Expr>()`', 'It gives the bytes one value of a type takes. `::<Expr>` names the type to measure.'],
        ] },
        { mem: 'Each `Box::new` makes one heap allocation, and dropping the tree frees them all, child by child. A `WHERE` clause has a handful of nodes, so the cost is a few small allocations per statement. Postgres allocates its parse nodes in a memory context, an arena that frees the whole tree at once when the statement ends.' },
      ],
    },
    {
      type: 'task', id: 't-ast', kind: 'build', title: 'Describe statements as types',
      focus: 'src/sql/ast.rs',
      blocks: [
        'Write `src/sql/ast.rs` (and `pub mod ast;` in `sql/mod.rs`). The types say what minipg\'s SQL can express. Nothing reads them yet; the tests build trees by hand.',
        { table: { head: ['Type', 'Variants or fields'], rows: [
          ['`Statement`', '`CreateTable { name, columns: Vec<ColumnDef> }`, `Insert { table, values: Vec<Value> }`, `Select { projection, table, filter: Option<Expr> }`'],
          ['`ColumnDef`', 'struct: `name: String`, `data_type: DataType`, `primary_key: bool`'],
          ['`DataType`', '`Integer`, `Varchar(usize)`'],
          ['`Value`', '`Integer(i64)`, `Text(String)`'],
          ['`Projection`', '`All` (the `*`), `Columns(Vec<String>)`'],
          ['`Expr`', '`Column(String)`, `Literal(Value)`, `Compare { left: Box<Expr>, op: CompareOp, right: Box<Expr> }`, `And(Box<Expr>, Box<Expr>)`, `Or(Box<Expr>, Box<Expr>)`'],
          ['`CompareOp`', '`Eq`, `NotEq`, `Less`, `LessEq`, `Greater`, `GreaterEq`'],
        ] } },
        'Names are `String`s. Read `tests/sql_ast.rs`.',
      ],
      newHere: [
        { name: '`Box<Expr>`', what: 'It is an 8-byte owning pointer to an `Expr` on the heap (see the reading).' },
        { name: '`filter: Option<Expr>`', what: 'It is `None` without a WHERE, or `Some(expr)` with its condition (lesson 1.10).' },
        { name: 'Variants with named fields, and variants with unnamed ones', what: '`Compare { left, op, right }` names its parts. `And(Box<Expr>, Box<Expr>)` lists them by position, like a tuple. Both kinds of variant are allowed in one enum (lesson 1.10).' },
        { name: '`pub` fields on `ColumnDef`', what: 'A struct field is private to its module unless marked `pub` (lesson 1.13). The tests live outside the module, so they need `pub` fields to build a `ColumnDef`.' },
        { name: '`let Statement::CreateTable { columns, .. } = create else { panic!(...) };` in the tests', what: '`..` skips the fields you do not name. `panic!` stops the program, here the test, with a message.' },
        { name: '`*left` in the tests', what: '`left` is a `Box<Expr>`. `*left` is the `Expr` inside the box.' },
      ],
      tests: AST_TESTS,
      solution: AST,
      why: [
        { name: 'A module with types and no code',
          what: '`ast.rs` only describes statements. Nothing in it runs.',
          why: 'The parser builds these values and the executor reads them. Neither needs to know how the other works, only these types.' },
        { name: 'Names are `String`s',
          what: 'Table and column names are owned text.',
          why: 'The tree then lives on its own after the SQL text is gone. Holding `&str` slices of the input would tie the tree to the text with a lifetime (lesson 1.7). The cost is a small allocation per name.' },
        { name: '`Value::Integer(i64)`',
          what: 'Every number in a statement becomes an `i64`, the largest common integer type.',
          why: 'The parser does not know the column types. The executor checks later whether the value fits the column, and `id` is an `i32`.' },
        { name: '`Box` for the children of `Expr`',
          what: '`Compare`, `And` and `Or` hold their children in boxes.',
          why: 'An `Expr` inside an `Expr` would have no fixed size, as the reading shows. Each `Box::new` costs one heap allocation.' },
        { name: 'Named fields for `Compare`, positions for `And` and `Or`',
          what: '`Compare` names its parts, and `And` and `Or` do not.',
          why: 'A comparison has three parts with different jobs, and names say which is which. `And` and `Or` have two sides of the same kind, so positions are enough.' },
        { name: 'A `CompareOp` enum',
          what: 'The six operators are one small enum inside `Compare`.',
          why: 'Six `Expr` variants (`Eq`, `Less`, ...) would each repeat `left` and `right`. With one `Compare`, code that walks the tree handles every comparison in one arm.' },
        { name: '`Copy` on `DataType` and `CompareOp` only',
          what: 'Those two derive `Copy`. The others do not.',
          why: 'A type can be `Copy` only if all its parts are. `String`, `Vec` and `Box` own heap memory and cannot be copied bit for bit, so any type holding them cannot be `Copy`.' },
        { name: 'A `Projection` enum',
          what: '`All` stands for `*`, and `Columns` holds a list of names.',
          why: '`*` is not a column name. Storing it as the name `"*"` would let a typo pass as a real column. The enum makes the two cases separate.' },
      ],
      hints: [
        'Every type derives `Debug, Clone, PartialEq`, so the tests can compare trees with `assert_eq!`. `DataType` and `CompareOp` hold no data and can derive `Copy` too.',
        'The struct\'s fields must be `pub`, or the tests cannot build a `ColumnDef`. Enum variants are public with their enum.',
        'An integer value is an `i64` in the tree. The column type decides later whether it fits: `id` is an `i32`.',
        { code: rs`
#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Column(String),
    Literal(Value),
    Compare { left: Box<Expr>, op: CompareOp, right: Box<Expr> },
    // And and Or
}` },
      ],
    },
    {
      type: 'read', id: 'descent', title: 'One method per grammar rule',
      blocks: [
        'A grammar is a list of rules. Words in capitals are keywords, `[ x ]` means x is optional, and `{ x }` means x repeats zero or more times:',
        { code: rs`
create      = CREATE TABLE name ( column_def { , column_def } )
column_def  = name INTEGER` },
        'A **recursive descent** parser turns each rule into one method. The method reads its keywords and calls the method of each rule it mentions. A rule can mention itself, directly or through others, so the methods can call themselves: that is the recursion.',
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="Parsing CREATE TABLE t (a integer, b integer). Tokens with a cursor pos. create_table eats create and table, calls name which returns t, expects the open parenthesis, calls column_def which eats a and integer, sees a comma, calls column_def again for b integer, then expects the close parenthesis">
  <text x="10" y="20" class="mono">create table t ( a integer , b integer )</text>
  <path class="arrow-o" d="M18 28 L18 44"/><text x="26" y="44" class="lbl">pos starts here and only moves right</text>
  <rect x="10" y="60" width="300" height="36" class="hot"/><text x="22" y="83" class="mono">statement()</text>
  <rect x="40" y="104" width="300" height="36" class="box"/><text x="52" y="127" class="mono">create_table()</text>
  <rect x="70" y="148" width="180" height="30" class="ok"/><text x="80" y="168" class="mono">name() = "t"</text>
  <rect x="70" y="184" width="280" height="30" class="ok"/><text x="80" y="204" class="mono">column_def() = a integer</text>
  <rect x="70" y="220" width="280" height="30" class="ok"/><text x="80" y="240" class="mono">column_def() = b integer</text>
  <path class="arrow" d="M20 96 L50 104"/><path class="arrow" d="M50 140 L72 150"/>
  <text x="370" y="127" class="lbl">eats CREATE, TABLE</text>
  <text x="370" y="168" class="lbl">then expects (</text>
  <text x="370" y="204" class="lbl">sees , so loops</text>
  <text x="370" y="240" class="lbl">sees ) and returns</text>
</svg>`, caption: 'Each call reads the tokens of its rule and returns the piece of tree it built.' },
        'The parser is the token list and a cursor, `pos`. A few small helpers do all the token reading:',
        { table: { head: ['Helper', 'Does'], rows: [
          ['`peek()`', 'the next token\'s kind, without moving'],
          ['`eat_word("table")`', 'moves past the next token if it is that keyword, and says whether it did'],
          ['`expect_word("table")`', 'the same, but a missing keyword is a syntax error'],
          ['`error()`', 'the syntax error at the next token, or "at end of input" if none is left'],
        ] } },
        'That last helper gives the parser Postgres\'s messages for free. The first token that does not fit is the one the error names:',
        { terminal: 'minipg=> CREATE users (id integer);\nERROR:  syntax error at or near "users"\nminipg=> create table t (id integer\nERROR:  syntax error at end of input' },
        { pg: 'Postgres parses with an LALR parser that bison generates from `gram.y`, a table-driven machine built from close to 20,000 lines of grammar. The error message is the same kind: bison stops at the first token that cannot continue any rule. Hand-written recursive descent is what most other compilers use, including rustc, Clang and Go.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-tokens', q: 'How many tokens does the lexer make from `id>=-5;`?', choices: ['4: `id`, `>=`, `-5`, `;`', '5: `id`, `>=`, `-`, `5`, `;`', '6: `id`, `>`, `=`, `-`, `5`, `;`'], answer: 1,
          explain: '`>=` is one two-byte symbol, checked before `>`. A minus sign is its own symbol; the parser joins it to the number.' },
        { id: 'q-quote', q: 'What text does the lexer read from `\'it\'\'s\'`?', choices: ['`it\'s`', '`it\'\'s`', '`it` and then an error'], answer: 0,
          explain: 'Two quotes in a row inside a string stand for one quote.' },
        { id: 'q-box', q: 'Why does `Expr::And` hold `Box<Expr>` instead of `Expr`?', choices: ['An `Expr` inside an `Expr` would make its size infinite. A `Box` is a fixed-size pointer.', 'A `Box` makes the tree faster to read.', 'Enums cannot hold other enums.'], answer: 0,
          explain: 'Rust needs every type\'s size when it compiles. A `Box` is 8 bytes and points at the child on the heap.' },
        { id: 'q-error', q: 'The grammar is `create = CREATE TABLE name ( column_def { , column_def } )`. Which token does `create table t (id integer,)` fail at?', choices: ['`,`', '`)`', 'The end of input'], answer: 1,
          explain: 'After a comma, `column_def` must come next. It needs a name, and `)` is none.' },
      ],
    },
    {
      type: 'task', id: 't-parser', kind: 'build', title: 'Parse CREATE TABLE',
      focus: 'src/sql/parser.rs',
      blocks: [
        'Write `src/sql/parser.rs` (and `pub mod parser;` in `sql/mod.rs`). Start with the smallest grammar:',
        { code: rs`
statement   = create
create      = CREATE TABLE name ( column_def { , column_def } )
column_def  = name INTEGER`, file: 'src/sql/parser.rs' },
        { list: [
          '`pub fn parse(sql: &str) -> Result<Statement, DbError>` tokenizes, parses one statement, allows one `;` after it, and fails if any token is left.',
          '`struct Parser { tokens: Vec<Token>, pos: usize }` with one method per rule, plus `name`, `peek`, `eat_word`, `eat_symbol`, `expect_word`, `expect_symbol` and `error`.',
          'A name is any word for now. Every column is `DataType::Integer` and `primary_key: false`.',
          'Errors use the existing variants: `SyntaxError(token.text)` at a token, `UnexpectedEnd` when the tokens ran out.',
        ] },
        'Write the grammar in the comment at the top of the file, and each rule above its method. Read `tests/sql_parser.rs`.',
      ],
      newHere: [
        { name: '`struct Parser` with private methods', what: 'The struct holds the tokens and the cursor `pos`. Its methods have no `pub`, so only code in `parser.rs` can call them.' },
        { name: '`use crate::sql::lexer::{self, TokenKind}`', what: 'It imports the module `lexer` itself and the type `TokenKind`.' },
        { name: '`self.tokens.get(self.pos)`', what: 'It gives `Some(&token)`, or `None` when `pos` is past the end. Indexing with `[self.pos]` would panic there.' },
        { name: '`.map(|token| &token.kind)` on an `Option`', what: 'It changes the value inside a `Some` and leaves a `None` alone (lesson 1.10). Here it turns `Option<&Token>` into `Option<&TokenKind>`.' },
        { name: '`fn peek(&self) -> Option<&TokenKind>`', what: '`peek` returns a reference into `self.tokens`. The caller reads the token kind without copying it, while it borrows `self`.' },
        { name: '`matches!(value, pattern if condition)`', what: '`matches!` gives `true` when the value fits the pattern and the guard after `if` holds too.' },
        { name: '`*s == symbol`', what: 'In the pattern, `s` is a reference to the `&\'static str` inside the token. `*s` follows it once, so two `&str` values are compared.' },
        { name: '`vec![self.column_def()?]`', what: 'This makes a `Vec` holding the first column. The loop adds the rest.' },
      ],
      tests: PARSER_TESTS,
      solution: PARSER,
      why: [
        { name: 'A `Parser` struct',
          what: 'Every method reads the same tokens and moves the same cursor.',
          why: 'Passing `&[Token]` and `&mut usize` to every function would work too. The struct keeps them together, so each method takes only `&mut self`.' },
        { name: 'One method per grammar rule',
          what: 'Each rule is written in a comment above its method.',
          why: 'You can check the code against the grammar line by line. A new rule becomes a new method, and the rule that uses it calls it.' },
        { name: '`eat_*` returns `bool`, `expect_*` returns `Result`',
          what: '`eat_word` moves on only if the keyword is there. `expect_word` turns a missing keyword into an error.',
          why: 'Optional parts of the grammar use `eat`, and required ones use `expect`. `expect` calls `eat`, so the token checks live in one place.' },
        { name: 'One `error()` for every syntax error',
          what: 'It names the next token, or says "at end of input" when there is none.',
          why: 'The rule "the first token that does not fit is the one the error names" then holds everywhere. Postgres gives the same message the same way.' },
        { name: '`name` clones the word before moving `pos`',
          what: '`name` runs `let name = word.clone(); self.pos += 1; Ok(name)`.',
          why: '`word` is borrowed from `self.tokens` through `peek`, and Rust refuses `self.pos += 1` while that borrow is used later. Cloning first ends the borrow. The other order does not compile.' },
        { name: '`vec![first]`, then a loop on `,`',
          what: '`column_def { , column_def }` becomes one call, then a `while` loop.',
          why: 'The grammar asks for at least one column. A loop that could run zero times would accept `create table t ()`.' },
        { name: '`parse` checks that nothing is left',
          what: 'After the statement and an optional `;`, any token left over is an error at that token.',
          why: 'Without the check, `create table t (id integer) more` would parse and `more` would be ignored silently.' },
        { name: 'Only `parse` is public',
          what: 'The struct and its methods stay private.',
          why: 'Callers need text in and a `Statement` out. Keeping the rest private lets later steps change the methods freely.' },
      ],
      hints: [
        '`peek` returns a reference into the token list: `self.tokens.get(self.pos).map(|token| &token.kind)`.',
        'The `matches!` macro checks a value against a pattern and gives a `bool`, guards included: `matches!(self.peek(), Some(TokenKind::Word(w)) if w == word)`.',
        { code: rs`
fn eat_word(&mut self, word: &str) -> bool {
    let found = matches!(self.peek(), Some(TokenKind::Word(w)) if w == word);
    if found {
        self.pos += 1;
    }
    found
}

fn expect_word(&mut self, word: &str) -> Result<(), DbError> {
    if self.eat_word(word) { Ok(()) } else { Err(self.error()) }
}` },
        'In `name`, the word is borrowed from `self.tokens`. Clone it before you move `pos`: `let name = word.clone(); self.pos += 1;`.',
        { code: rs`
let mut columns = vec![self.column_def()?];
while self.eat_symbol(",") {
    columns.push(self.column_def()?);
}
self.expect_symbol(")")?;` },
      ],
    },
    {
      type: 'task', id: 't-create', kind: 'build', title: 'Column types and reserved words',
      focus: 'src/sql/parser.rs',
      blocks: [
        'Now minipg can read the users table\'s real definition:',
        { code: rs`
CREATE TABLE users (id integer PRIMARY KEY, name varchar(32), email varchar(255));` },
        { code: rs`
column_def  = name type [ PRIMARY KEY ]
type        = INTEGER | INT | VARCHAR ( number )` },
        'Some words cannot be names, because the grammar needs them as keywords. Without that rule, `select from from from` would be hard to read and harder to parse. Add a list:',
        { code: rs`
const RESERVED: [&str; 10] = ["and", "create", "from", "into", "or", "primary", "select", "table", "values", "where"];` },
        '`name` refuses those words with a syntax error at the word. Read `tests/sql_create.rs`.',
      ],
      newHere: [
        { name: '`const RESERVED: [&str; 10] = [...]`', what: '`RESERVED` is a constant array of ten string literals. The length is part of its type, so the compiler checks there are exactly ten.' },
        { name: '`RESERVED.contains(&word.as_str())`', what: '`as_str` gives a `&str` view of a `String`. `contains` wants a reference to an item, and the items are `&str`, so you pass `&` in front.' },
        { name: '`a || b`', what: '`||` is "or" for `bool`s. If `a` is `true`, Rust skips `b`.' },
        { name: '`let Some(TokenKind::Number(digits)) = self.peek() else { ... };`', what: 'This pattern checks two things at once: a token is there, and it is a `Number`. It names the digits inside.' },
        { name: '`digits.parse().map_err(|_| ...)?`', what: '`parse` turns text into a number and returns a `Result` (lesson 4.1). `map_err` swaps its error for a `DbError`, and `?` returns that error. The number type comes from where the value goes: `Varchar(usize)`.' },
      ],
      tests: TYPES_TESTS,
      solution: TYPES,
      why: [
        { name: 'A short list of reserved words',
          what: '`RESERVED` lists the ten keywords minipg\'s grammar uses.',
          why: 'A word that can be a name and a keyword makes the grammar ambiguous. In `select from from from`, only position tells them apart. Postgres reserves many more words. Ten covers what minipg parses.' },
        { name: 'The check lives in `name`',
          what: 'A guard on the match arm refuses reserved words.',
          why: 'Table names and column names both go through `name`, so one check covers both. The error falls to `error()`, which names the word.' },
        { name: '`int` as a second spelling',
          what: '`data_type` tries `self.eat_word("integer") || self.eat_word("int")`.',
          why: 'Postgres accepts both. With `||`, the second `eat_word` runs only when the first moved nothing.' },
        { name: 'A length too big is `InvalidInteger`',
          what: '`varchar(99999999999999999999)` fails when the digits do not fit a `usize`.',
          why: 'It reuses an error minipg already has. The message shows the digits as written.' },
        { name: '`pos += 1` after the parse',
          what: '`data_type` reads the digits through `peek`, parses them, then moves the cursor.',
          why: 'The digits are borrowed from the token list until the parse is done. Moving `pos` changes `self`, so it comes after the last use of `digits`.' },
        { name: '`primary_key` is the result of `eat_word`',
          what: '`primary_key` is `self.eat_word("primary")`.',
          why: 'The `bool` that says "the keyword was there" is exactly the field\'s value. `KEY` is then required.' },
        { name: 'A `data_type` method',
          what: 'The new grammar rule `type` gets its own method.',
          why: 'One method per rule, as before. `column_def` stays three lines.' },
      ],
      hints: [
        '`int` is a second spelling of `integer`: `if self.eat_word("integer") || self.eat_word("int")`. The `||` stops at the first that matches.',
        'For the length, `peek` must be a `Number`. `let Some(TokenKind::Number(digits)) = self.peek() else { return Err(self.error()); };`',
        'The digits can be too big for a `usize`. Map the parse error: `digits.parse().map_err(|_| DbError::InvalidInteger(digits.clone()))?`, then move `pos` past it.',
        { code: rs`
let primary_key = self.eat_word("primary");
if primary_key {
    self.expect_word("key")?;
}` },
        'In `name`, add a guard to the match arm: `Some(TokenKind::Word(word)) if !RESERVED.contains(&word.as_str()) => ...`.',
      ],
    },
    {
      type: 'task', id: 't-insert-sql', kind: 'build', title: 'Parse INSERT',
      focus: 'src/sql/parser.rs',
      blocks: [
        { code: rs`
statement   = create | insert
insert      = INSERT INTO name VALUES ( literal { , literal } )
literal     = [ - ] number | string` },
        { list: [
          'A number becomes `Value::Integer(i64)`. A number too big for an `i64` is `DbError::InvalidInteger` with the digits, minus sign included.',
          'A string becomes `Value::Text`. A minus sign before a string is a syntax error at the string.',
          'The parser does not know the table. `INSERT INTO pets VALUES (1)` parses fine; the executor checks names later.',
        ] },
        'Read `tests/sql_insert.rs`.',
      ],
      newHere: [
        { name: '`let value = match ... { ... };`', what: 'This `match` gives back a value, like the `if` in the lexer. An arm that ends in `return` leaves the function instead.' },
        { name: '`Some(TokenKind::Text(text)) if !negative =>`', what: 'The guard lets the arm match only text with no minus sign before it. `!` turns `true` into `false`.' },
        { name: '`format!("-{digits}")`', what: 'It builds the number\'s text with a minus sign in front, such as `"-7"`.' },
      ],
      tests: INSERT_TESTS,
      solution: INSERT,
      why: [
        { name: 'The parser joins the minus and the digits',
          what: '`-` and `7` become the text `"-7"`, which is parsed once.',
          why: 'The smallest `i64` is `-9223372036854775808`. Its digits alone are one too big for an `i64`, so parsing the digits first and negating after would fail. Parsing the joined text works for every `i64`.' },
        { name: 'The error holds the text with its sign',
          what: '`InvalidInteger(text)` gets `"-99999999999999999999"`.',
          why: 'The message then shows the number as the user wrote it.' },
        { name: 'A minus before a string is an error at the string',
          what: 'The guard fails, so `_` runs and calls `error()` at the current token.',
          why: 'The minus has already been eaten, so the current token is the string. That is the first token that does not fit.' },
        { name: 'One `pos += 1` after the `match`',
          what: 'Both arms that succeed have read exactly one token.',
          why: 'Moving the cursor once, after the match, avoids repeating it in each arm. The arms only borrow the token, and the borrow ends with the `match`.' },
        { name: 'The executor checks the table',
          what: '`INSERT INTO pets VALUES (1)` parses fine.',
          why: 'The parser knows the grammar and nothing about tables. Checking names is the executor\'s job now and the catalog\'s in lesson 11.2. Postgres splits it the same way: its analyzer looks names up after parsing.' },
      ],
      hints: [
        'In `statement`, add `else if self.eat_word("insert") { self.insert() }`.',
        'Parse the minus and the digits as one text, so `-9223372036854775808` (the smallest `i64`) fits: `let text = if negative { format!("-{digits}") } else { digits.clone() };`.',
        { code: rs`
fn literal(&mut self) -> Result<Value, DbError> {
    let negative = self.eat_symbol("-");
    let value = match self.peek() {
        Some(TokenKind::Number(digits)) => { /* parse text into an i64 */ }
        Some(TokenKind::Text(text)) if !negative => Value::Text(text.clone()),
        _ => return Err(self.error()),
    };
    self.pos += 1;
    Ok(value)
}` },
        'The list of values has the same shape as the list of columns: one, then a loop on `,`.',
      ],
    },
    {
      type: 'task', id: 't-select-sql', kind: 'build', title: 'Parse SELECT',
      focus: 'src/sql/parser.rs',
      blocks: [
        { code: rs`
statement   = create | insert | select
select      = SELECT projection FROM name
projection  = * | name { , name }` },
        'The filter is `None` for now. Read `tests/sql_select.rs`.',
      ],
      newHere: [
        { name: '`return Ok(Projection::All);`', what: 'This returns early. The code after it runs only when there was no `*`.' },
        { name: '`Statement::Select { projection, table, filter: None }`', what: 'When a variable has the same name as a field, you can write the name once: `projection` means `projection: projection`.' },
      ],
      tests: SELECT_TESTS,
      solution: SELECT,
      why: [
        { name: 'A `projection` method',
          what: 'The rule `projection = * | name { , name }` gets its own method.',
          why: 'One method per rule. `select` stays a short list of steps.' },
        { name: '`*` first, then the list',
          what: '`eat_symbol("*")` decides between the two forms.',
          why: 'One token tells them apart, so a single check at the start is enough.' },
        { name: 'Column names go through `name`',
          what: 'The list uses the same `name` method as table names.',
          why: 'Reserved words are then refused here too. `select from from t` fails at the second `from`, where it should.' },
        { name: '`filter: None` for now',
          what: 'The tree has a place for WHERE already, and this step leaves it empty.',
          why: 'The `ast` step defined the full shape, so later steps fill fields in without changing the types.' },
      ],
      hints: [
        '`*` is a symbol: `if self.eat_symbol("*") { return Ok(Projection::All); }`.',
        'The column list is the same loop as the values list.',
        { code: rs`
fn select(&mut self) -> Result<Statement, DbError> {
    let projection = self.projection()?;
    self.expect_word("from")?;
    let table = self.name()?;
    Ok(Statement::Select { projection, table, filter: None })
}` },
      ],
    },
    {
      type: 'read', id: 'precedence', title: 'AND binds tighter than OR',
      blocks: [
        'In SQL, `a = 1 OR b = 2 AND c = 3` means `a = 1 OR (b = 2 AND c = 3)`. AND groups first, as `*` does before `+` in arithmetic. The grammar shows that with one rule per level:',
        { code: rs`
expr        = and_expr { OR and_expr }
and_expr    = comparison { AND comparison }
comparison  = operand [ op operand ]
operand     = name | literal | ( expr )` },
        'An `expr` is made of `and_expr`s joined by OR, so each AND group is finished before an OR can join it. The tree comes out right without any precedence table:',
        { svg: `<svg viewBox="0 0 640 240" role="img" aria-label="Tree for a = 1 OR b = 2 AND c = 3. The root is Or. Its left child is the comparison a = 1. Its right child is And, whose children are b = 2 and c = 3. expr builds the Or, and_expr builds the And">
  <rect x="250" y="10" width="140" height="40" class="hot"/><text x="262" y="35" class="mono">Or</text><text x="400" y="35" class="lbl">built by expr</text>
  <path class="arrow" d="M280 50 L140 96"/><path class="arrow" d="M360 50 L450 96"/>
  <rect x="60" y="98" width="160" height="40" class="ok"/><text x="72" y="123" class="mono">a = 1</text>
  <rect x="380" y="98" width="140" height="40" class="box"/><text x="392" y="123" class="mono">And</text><text x="530" y="123" class="lbl">and_expr</text>
  <path class="arrow" d="M420 138 L340 184"/><path class="arrow" d="M480 138 L540 184"/>
  <rect x="270" y="186" width="140" height="40" class="ok"/><text x="282" y="211" class="mono">b = 2</text>
  <rect x="470" y="186" width="140" height="40" class="ok"/><text x="482" y="211" class="mono">c = 3</text>
</svg>`, caption: 'The lower a rule sits in the grammar, the tighter its operator binds.' },
        'The `( expr )` in `operand` closes the loop of the recursion. A parenthesised group starts the whole ladder again, so `(a = 1 OR b = 2) AND c = 3` groups the OR first.',
        'Here is the same ladder for arithmetic, with `+` and `*` on single digits. Change the input and run it:',
        { code: rs`
struct Parser { chars: Vec<char>, pos: usize }

impl Parser {
    // sum = product { + product }
    fn sum(&mut self) -> String {
        let mut left = self.product();
        while self.chars.get(self.pos) == Some(&'+') {
            self.pos += 1;
            left = format!("({left} + {})", self.product());
        }
        left
    }

    // product = digit { * digit }
    fn product(&mut self) -> String {
        let mut left = self.digit();
        while self.chars.get(self.pos) == Some(&'*') {
            self.pos += 1;
            left = format!("({left} * {})", self.digit());
        }
        left
    }

    fn digit(&mut self) -> String {
        let c = self.chars.get(self.pos).copied().unwrap_or('?');
        self.pos += 1;
        c.to_string()
    }
}

fn main() {
    let mut parser = Parser { chars: "1+2*3+4".chars().collect(), pos: 0 };
    println!("{}", parser.sum());
}`, run: true },
        { terms: [
          ['`chars: Vec<char>`', 'It holds the input as characters, so `self.chars.get(self.pos)` reads one by its index.'],
          ['`"1+2*3+4".chars().collect()`', 'It splits the text into characters and collects them into the `Vec<char>` the field wants.'],
          ['`self.chars.get(self.pos) == Some(&\'+\')`', '`get` returns `Some(&c)` or `None` past the end, and never panics. The comparison is `true` when the next character is `+`.'],
          ['`.copied().unwrap_or(\'?\')`', '`copied` turns `Option<&char>` into `Option<char>`. `unwrap_or` gives the character, or `?` when the input has run out.'],
          ['`format!("({left} + {})", self.product())`', 'It builds a `String` with `left` and the result of `self.product()` filled in, inside parentheses that show the grouping.'],
        ] },
        'The loop in `sum` groups from the left: `1+2+3` comes out as `((1 + 2) + 3)`. minipg\'s `expr` and `and_expr` have the same loop.',
        { pg: 'Postgres\'s `gram.y` gives the order with precedence declarations instead of levels: `%left OR`, then `%left AND`, then `%right NOT`, each line binding tighter than the one before. The trees are the same: `BoolExpr` nodes with `OR_EXPR` and `AND_EXPR`.' },
      ],
    },
    {
      type: 'task', id: 't-where-sql', kind: 'build', title: 'Parse WHERE with one comparison',
      focus: 'src/sql/parser.rs',
      blocks: [
        { code: rs`
select      = SELECT projection FROM name [ WHERE comparison ]
comparison  = operand [ op operand ]
operand     = name | literal
op          = = | <> | < | <= | > | >=` },
        { list: [
          'A comparison without an operator is the operand alone: `WHERE active` parses to `Expr::Column("active")`.',
          'Either side can be a column or a value: `1 = id` is fine.',
          '`compare_op` returns `Option<CompareOp>`, and moves past the symbol only if it is an operator.',
        ] },
        'Read `tests/sql_where.rs`.',
      ],
      newHere: [
        { name: '`if self.eat_word("where") { Some(self.comparison()?) } else { None }`', what: 'This `if` gives an `Option`. It is the condition with a WHERE, and `None` without.' },
        { name: '`self.peek()?` in a function that returns `Option`', what: '`?` works on an `Option` too. A `None` returns `None` from the function at once (lesson 4.1).' },
        { name: '`TokenKind::Symbol("=")` as a pattern', what: 'A string literal inside a pattern matches when the text is equal.' },
        { name: '`if let Some(TokenKind::Word(_)) = self.peek()`', what: 'It runs the block when the next token is a word. `_` ignores the word (lesson 1.10).' },
        { name: '`Box::new(left)`', what: 'It moves the expression onto the heap and gives back the `Box` that `Compare` needs.' },
        { name: '`other => panic!("... {other:?}")` in the tests', what: 'This last arm names any other value and stops the test, printing what it got.' },
      ],
      tests: WHERE_TESTS,
      solution: WHERE,
      why: [
        { name: '`compare_op` returns an `Option`',
          what: 'It gives `Some(op)` and moves past the symbol, or `None` and moves nothing.',
          why: 'A missing operator is no error. `WHERE active` is a comparison with no operator. `None` lets `comparison` return the operand alone, and the next token stays for the next rule.' },
        { name: '`let Some(op) = ... else { return Ok(left); }`',
          what: 'Without an operator, the comparison is its left operand.',
          why: 'The grammar says `[ op operand ]`, so the second half is optional. `let ... else` handles that in one place.' },
        { name: '`operand` peeks at a word',
          what: 'A word goes to `name`, anything else to `literal`.',
          why: 'One token decides which rule applies. `literal` already returns the right error for anything that is neither, such as `)`.' },
        { name: 'Either side may be a column or a value',
          what: '`1 = id` and `\'bob\' <> name` parse.',
          why: 'SQL allows both, so the grammar does. Whether minipg can run a given shape is the executor\'s question.' },
        { name: 'Boxes made where the node is built',
          what: '`comparison` boxes both sides as it builds `Expr::Compare`.',
          why: '`operand` returns a plain `Expr`, which is easy to test and to use. Only the node that holds children needs boxes, so it makes them.' },
      ],
      hints: [
        'In `select`: `let filter = if self.eat_word("where") { Some(self.comparison()?) } else { None };`.',
        '`operand` peeks: a `Word` is a column (through `name`, so reserved words are refused), anything else goes to `literal`.',
        'The `?` operator also works on `Option` in a function that returns `Option`: `let op = match self.peek()? { ... }` returns `None` at the end of input.',
        { code: rs`
fn comparison(&mut self) -> Result<Expr, DbError> {
    let left = self.operand()?;
    let Some(op) = self.compare_op() else {
        return Ok(left);
    };
    let right = self.operand()?;
    Ok(Expr::Compare { left: Box::new(left), op, right: Box::new(right) })
}` },
      ],
    },
    {
      type: 'task', id: 't-and-or', kind: 'build', title: 'AND, OR and parentheses',
      focus: 'src/sql/parser.rs',
      blocks: [
        'Add the two upper levels of the ladder and the parentheses:',
        { code: rs`
select      = SELECT projection FROM name [ WHERE expr ]
expr        = and_expr { OR and_expr }
and_expr    = comparison { AND comparison }
operand     = name | literal | ( expr )` },
        '`and` and `or` are in `RESERVED` already, so a column can never swallow them. Read `tests/sql_and_or.rs`.',
      ],
      newHere: [
        { name: '`left = Expr::Or(Box::new(left), Box::new(right));`', what: 'The old `left` moves into a `Box`, and the variable gets the new, bigger tree. You may reuse a variable after its value moved, once you give it a new value.' },
        { name: 'Methods that call each other in a circle', what: '`expr` calls `and_expr`, which calls `comparison`, which calls `operand`, which calls `expr` again for `( ... )`. This is recursion through several functions (lesson 1.4).' },
      ],
      tests: AND_OR_TESTS,
      solution: AND_OR,
      why: [
        { name: 'One method per level',
          what: '`expr` handles OR and `and_expr` handles AND.',
          why: 'The lower rule finishes its whole group before the upper one sees it. So AND binds tighter with no precedence table, as the reading shows.' },
        { name: 'A `while` loop that builds to the left',
          what: '`a or b or c` becomes `Or(Or(a, b), c)`.',
          why: 'Each round wraps the tree so far as the left child. That matches the order you read in, and SQL groups AND and OR from the left too.' },
        { name: 'Parentheses first in `operand`',
          what: '`( expr )` returns the inner tree and adds no node.',
          why: 'Parentheses only change the grouping, and the tree\'s shape already shows that. A node for them would give the executor one more case that does nothing.' },
        { name: '`and` and `or` are reserved',
          what: 'The reserved words step put them in `RESERVED`.',
          why: 'If `and` could be a column, `a = 1 and b = 2` would have two readings. The reserved list removes that doubt.' },
        { name: 'The cost of recursion',
          what: 'Each `(` adds four calls to the stack.',
          why: 'A statement with thousands of nested parentheses could overflow the stack (lesson 1.4). Postgres guards against that with `max_stack_depth`. minipg has no limit, which is fine for statements people type.' },
      ],
      hints: [
        '`select` calls `self.expr()` instead of `self.comparison()`.',
        { code: rs`
fn expr(&mut self) -> Result<Expr, DbError> {
    let mut left = self.and_expr()?;
    while self.eat_word("or") {
        let right = self.and_expr()?;
        left = Expr::Or(Box::new(left), Box::new(right));
    }
    Ok(left)
}` },
        '`and_expr` is the same loop, one level down: `comparison` and `"and"`.',
        'The parentheses go first in `operand`: eat `(`, call `self.expr()?`, `expect_symbol(")")?`, and return the inner tree. Parentheses leave no node of their own in the tree.',
      ],
      after: [
        'The parser now reads everything minipg\'s SQL has. Next it gets connected to the table.',
      ],
    },
    {
      type: 'read', id: 'execute', title: 'Running the tree',
      blocks: [
        'The executor gets a `Statement` and matches on it. Each case checks what minipg can run today and returns Postgres\'s error for the rest:',
        { table: { head: ['Statement', 'minipg does'], rows: [
          ['`INSERT INTO users VALUES (1, \'a\', \'b\')`', 'turns the values into a `Row` and inserts it'],
          ['`SELECT * FROM users`', 'every row, as before'],
          ['`SELECT * FROM users WHERE id = 1`', 'one lookup in the index'],
          ['`SELECT * FROM pets`', '`ERROR:  relation "pets" does not exist`'],
          ['`SELECT name FROM users`, other `WHERE`s, `CREATE TABLE`', 'an error that says the feature is not supported yet'],
        ] } },
        'The parser accepts more than the executor runs. Lesson 11.2 adds a catalog, so CREATE TABLE makes real tables. Part 12\'s executor runs any projection and any `WHERE`.',
        'The values of an INSERT follow Postgres\'s rules for the users table\'s three columns:',
        { terminal: "postgres=# INSERT INTO users VALUES (1, 'a');\nERROR:  null value in column \"email\" of relation \"users\" violates not-null constraint\npostgres=# INSERT INTO users VALUES (1, 'a', 'b', 'c');\nERROR:  INSERT has more expressions than target columns\npostgres=# INSERT INTO users VALUES ('7', 'a', 'b');\nINSERT 0 1" },
        'A quoted number can fill an integer column (`\'7\'`), and a number can fill a text column. Postgres calls that an implicit cast from an untyped literal.',
        { mem: 'The tree lives only while one statement runs. The executor takes it by value, copies the strings it needs into the `Row`, and the tree is dropped when `execute` returns.' },
      ],
    },
    {
      type: 'task', id: 't-values', kind: 'build', title: 'Turn values into a row',
      focus: 'src/executor.rs',
      blocks: [
        'Add `pub fn row_from_values(values: &[Value]) -> Result<Row, DbError>` to the executor. Nothing calls it until the next step.',
        { table: { head: ['Values', 'Result'], rows: [
          ['3: id, name, email', 'a `Row`'],
          ['0, 1 or 2', '`DbError::NotNull` naming the first missing column: `id`, `name` or `email`'],
          ['4 or more', '`DbError::TooManyValues`'],
          ['an id that is no integer, or too big for `i32`', '`DbError::InvalidInteger`'],
        ] } },
        'The two new errors print Postgres\'s messages, shown in the terminal above. Read `tests/sql_values.rs`.',
      ],
      newHere: [
        { name: '`values: &[Value]`', what: '`values` borrows a slice (lesson 1.8). The function reads it, and the caller keeps ownership.' },
        { name: 'Slice patterns by length: `[id, name, email]`, `[]`, `[_]`, `[_, _]`', what: 'Each pattern matches a slice of exactly that many items (lesson 4.1). `_` matches one item without naming it, and the final `_` matches any slice.' },
        { name: '`i32::try_from(*n)`', what: 'It converts an `i64` to an `i32` as a `Result`, which fails when the number does not fit. `*n` reads the `i64` that `n` points to.' },
        { name: '`n.to_string()` and `text.trim()`', what: '`to_string` turns a number into its text, `42` into `"42"`. `trim` gives the text without spaces at either end.' },
        { name: '`\\"` inside a string', what: 'A backslash before a double quote puts the quote into the text instead of ending the string.' },
        { name: '`3_000_000_000` in the tests', what: 'Underscores in a number only make it easier to read. Rust ignores them.' },
      ],
      tests: VALUES_TESTS,
      solution: VALUES,
      why: [
        { name: 'The function lives in the executor',
          what: '`row_from_values` is in `executor.rs`.',
          why: 'Turning values into a row needs the table\'s columns, and the parser knows no tables. The function is `pub` so its tests can call it before the next step wires it in.' },
        { name: 'One arm per number of values',
          what: 'Three values make a row, fewer name the first missing column, and more are too many.',
          why: 'Each case gives one Postgres message, so each is one line. The catch-all `_` comes last, because a `match` takes the first arm that fits.' },
        { name: '`i32::try_from` converts the id',
          what: '`try_from` fails for `3000000000`.',
          why: '`as i32` would wrap 3000000000 into a negative number with no error (lesson 1.2). `try_from` lets minipg refuse it with Postgres\'s message.' },
        { name: 'A quoted number fills an integer column',
          what: '`\'7\'` becomes 7 through `trim().parse()`.',
          why: 'Postgres reads an untyped quoted literal as the column\'s type, and it allows spaces around the digits. `trim` copies that.' },
        { name: 'A number fills a text column',
          what: '`42` becomes the text `"42"`.',
          why: 'Postgres does the same implicit cast. The test `values_are_converted_like_postgres` checks it.' },
        { name: 'Helpers take `&Value`',
          what: '`to_integer` and `to_text` borrow a value, and `to_text` clones its text.',
          why: 'The function takes a borrowed slice, so it cannot move the strings out. The clone costs one small allocation per text value.' },
        { name: '`"users"` in the NotNull message',
          what: 'The message names the relation `users` directly.',
          why: 'minipg has one table until lesson 11.2 adds a catalog. The variant can then carry the table name.' },
      ],
      hints: [
        'A slice pattern per row of the table: `[id, name, email] => ...`, `[] => ...`, `[_] => ...`, `[_, _] => ...`, `_ => ...`.',
        'Two small helpers keep the match short: `fn to_integer(value: &Value) -> Result<i32, DbError>` and `fn to_text(value: &Value) -> String`.',
        { code: rs`
fn to_integer(value: &Value) -> Result<i32, DbError> {
    match value {
        Value::Integer(n) => i32::try_from(*n).map_err(|_| DbError::InvalidInteger(n.to_string())),
        Value::Text(text) => // trim, then parse; the error holds the text
    }
}` },
        'The NotNull message has quotes inside it. Escape them in `write!`: `"null value in column \\"{column}\\" of relation \\"users\\" violates not-null constraint"`.',
      ],
    },
    {
      type: 'task', id: 't-execute', kind: 'build', title: 'Run SQL in the REPL',
      focus: 'src/executor.rs',
      tryInput: "INSERT INTO users VALUES (1, 'Ann Lee', 'ann@example.com');\nSELECT * FROM users WHERE id = 1;\nSELECT * FROM pets;\nSELECT name FROM users;\n\\q\n",
      blocks: [
        'Switch minipg to SQL. The REPL calls `sql::parser::parse`, the executor matches on the new `Statement`, and the old `src/parser.rs` is deleted (with `pub mod parser;` in `lib.rs`).',
        { list: [
          'New errors: `UndefinedTable(String)` prints `relation "pets" does not exist`. `FeatureNotSupported(String)` holds its whole message.',
          '`CREATE TABLE` gives `CREATE TABLE is not supported yet`.',
          'Insert and select check that the table is `users`.',
          'A projection other than `*` gives `only SELECT * is supported yet`.',
          'A filter of the form `id = <number>` uses `table.get`. Any other filter gives `only WHERE id = <number> is supported yet`.',
        ] },
        { note: 'Every test file that typed old statements, such as `insert 1 alice alice@example.com`, is replaced by the same file in SQL: `constraints`, `error_type`, `executor`, `persist_format`, `persist_insert`, `persist_load`, `persist_open`, `persist_sync`, `repl_errors`, `repl_statements`, `select_where` and `stats`. Each says "Updated in p11-01" at the top. The old parser\'s tests (`parser_errors`, `parser_insert`, `parser_select`, `parser_words`) are removed with it; `sql_*` tests cover the same ground.', title: 'Old tests, updated' },
        'Read `tests/repl_sql.rs`, then try it in the Run tab.',
      ],
      newHere: [
        { name: '`Statement::CreateTable { .. }`', what: 'It matches the variant and ignores its fields.' },
        { name: '`Statement::Insert { table: name, values }`', what: 'In a pattern, `field: new_name` binds the field to a variable with a different name. Here the table name becomes `name`.' },
        { name: '`projection != Projection::All`', what: 'It compares two enums. `Projection` derives `PartialEq`, so `==` and `!=` work.' },
        { name: '`let Expr::Compare { left, op: CompareOp::Eq, right } = filter else`', what: 'It also fixes one field, so it matches only a `Compare` whose `op` is `Eq`.' },
        { name: '`match (left.as_ref(), right.as_ref())`', what: '`(a, b)` builds a tuple, so one `match` checks both sides at once. `left` is a `&Box<Expr>`, and `as_ref()` gives the `&Expr` inside, which patterns can look into.' },
        { name: '`.ok()`', what: '`.ok()` turns `Ok(v)` into `Some(v)` and an error into `None`.' },
      ],
      tests: EXECUTE_TESTS,
      solution: EXECUTE,
      why: [
        { name: 'One arm per statement',
          what: '`execute` matches on the new `Statement` and returns an error for each case it cannot run yet.',
          why: 'The parser accepts all of minipg\'s SQL now. The executor catches up in lesson 11.2 and part 12, one feature at a time.' },
        { name: '`FeatureNotSupported` holds its whole message',
          what: 'Each unsupported case writes its own sentence.',
          why: 'The messages differ (`CREATE TABLE is not supported yet`, `only SELECT * is supported yet`). One variant with a text covers them all. Postgres uses the error code `feature_not_supported` for the same kind of error.' },
        { name: 'A `check_table` helper',
          what: 'Insert and select both refuse any table other than `users`.',
          why: 'Two arms need the same check, and the helper keeps it in one place. The message is Postgres\'s `relation "pets" does not exist`.' },
        { name: 'Renaming `table` to `name` in the patterns',
          what: 'The arms bind the `table` field as `name`.',
          why: 'The function already has a parameter called `table`, the `&mut Table`. Binding the field as `table` would hide that parameter inside the arm.' },
        { name: '`id_equals` returns an `Option<i32>`',
          what: 'It answers "is this filter `id = <number>`, and which number?".',
          why: 'That is the one filter the index can answer. `None` covers every other shape, `1 = id` and ids too big for `i32` included, and those get "not supported yet". Part 12 runs any WHERE.' },
        { name: 'The old parser is deleted',
          what: '`src/parser.rs` and its tests go, and the REPL imports `crate::sql::parser`.',
          why: 'Two syntaxes at once would confuse the user and double the tests. The new module is also called `parser`, so the line `parser::parse(line)` in the REPL stays the same.' },
      ],
      remove: EXECUTE_REMOVE,
      removeTests: EXECUTE_REMOVE_TESTS,
      hints: [
        'Struct variants can rename a field in a pattern: `Statement::Insert { table: name, values }` binds the table name to `name`, so it does not clash with the `table: &mut Table` parameter.',
        'A small `fn check_table(name: &str) -> Result<(), DbError>` keeps both arms short.',
        { code: rs`
fn id_equals(filter: &Expr) -> Option<i32> {
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == "id" => i32::try_from(*n).ok(),
        _ => None,
    }
}` },
        '`left` is a `&Box<Expr>`. `.as_ref()` gives a `&Expr`, which the tuple pattern can match into.',
        'The `CreateTable` arm ignores its fields with `Statement::CreateTable { .. }`.',
      ],
    },
    {
      type: 'read', id: 'positions', title: 'Pointing at the error',
      blocks: [
        'psql shows where a syntax error is. It prints the line of the statement and a caret under the token:',
        { terminal: 'minipg=> SELECT * FRM users;\nERROR:  syntax error at or near "FRM"\nLINE 1: SELECT * FRM users;\n                 ^' },
        'Every token already knows its byte. The errors carry it, and a formatter turns the byte into a line and a column:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="The statement SELECT * newline FRM users; FRM starts at byte 9. Line number: one plus the newlines before byte 9, so 2. Line start: after the last newline before byte 9, byte 9. Column: characters from line start to byte 9, so 0. Output: LINE 2: FRM users; with the caret under F, after 8 spaces for the prefix LINE 2: and 0 for the column">
  <text x="10" y="20" class="lbl">the statement</text>
  <text x="10" y="44" class="mono">"SELECT *\\nFRM users;"</text>
  <text x="10" y="68" class="lbl">FRM is the token after "SELECT *" (8 bytes) and the newline (1 byte): it starts at byte 9</text>
  <text x="10" y="100" class="lbl">line = 1 + newlines before byte 9 = 2</text>
  <text x="10" y="122" class="lbl">line start = the byte after the last newline before byte 9 = 9</text>
  <text x="10" y="144" class="lbl">column = characters from the line start to byte 9 = 0</text>
  <rect x="10" y="160" width="620" height="56" rx="3" class="box"/>
  <text x="22" y="182" class="mono">LINE 2: FRM users;</text>
  <text x="22" y="204" class="mono">        ^</text>
  <text x="300" y="204" class="lbl">8 spaces for "LINE 2: ", then 0 for the column</text>
</svg>`, caption: 'The caret\'s indent is the length of the prefix plus the column.' },
        'The column counts characters, because the terminal draws characters. In `\'chloë\'` the `ë` is two bytes in UTF-8 and one character on screen:',
        { code: rs`
fn main() {
    let line = "where name = 'chloë' frm";
    let byte = line.find("frm").unwrap_or(0);
    let column = line[..byte].chars().count();
    println!("byte {byte}, column {column}");
}`, run: true },
        { terms: [
          ['`line.find("frm")`', 'It gives the byte where `frm` starts as `Some(byte)`, or `None` if absent. `unwrap_or(0)` gives 0 for `None`.'],
          ['`line[..byte].chars().count()`', 'This counts the characters before that byte. `ë` is one character and two bytes, so the count is one less than `byte`.'],
        ] },
        '`UnexpectedEnd` points at the byte after the statement, which is its length in bytes. Errors from the executor, such as a duplicate key, have no position and print one line.',
        { pg: 'Postgres keeps a token\'s byte offset in every parse node (`location` fields) and calls `parser_errposition`. psql receives it as the `P` field of the ErrorResponse message, a 1-based character count. libpq draws the caret in `reportErrorPosition`. minipg prints the same three lines from inside the server for now. Part 14 sends the position over the wire for real psql.' },
      ],
    },
    {
      type: 'task', id: 't-positions', kind: 'build', title: 'Errors that know where they are',
      focus: 'src/format.rs', tryInput: 'SELECT *\nFRM users;\nSELECT * FROM users WHERE name = \'chloë\' frm;\n\\q\n',
      blocks: [
        'Give the syntax errors a byte position, and print the LINE and caret.',
        { table: { head: ['Item', 'Becomes'], rows: [
          ['`SyntaxError(String)`', '`SyntaxError { near: String, position: usize }`'],
          ['`UnexpectedEnd`', '`UnexpectedEnd { position: usize }`, the statement\'s length'],
          ['`UnterminatedString(String)`', '`UnterminatedString { text: String, position: usize }`, the opening quote'],
          ['`DbError::position(&self) -> Option<usize>`', 'the position of those three, `None` for the rest'],
          ['`Parser`', 'gets a field `end: usize` (the length of `sql`) for `UnexpectedEnd`'],
          ['`format::format_error(err: &DbError, sql: &str) -> String`', '`ERROR:  message`, plus the LINE and caret lines when there is a position'],
        ] } },
        'The REPL prints `format_error(&err, line)` instead of its own `ERROR:` line.',
        { note: 'A syntax error now prints two more lines, so the tests that typed `hello;` and checked the whole output are replaced: `repl_errors`, `repl_lib`, `repl_loop` and `repl_quit`. Each expects the LINE and caret lines now.', title: 'Old tests, updated' },
        'Read `tests/sql_positions.rs`.',
      ],
      newHere: [
        { name: '`SyntaxError { near: String, position: usize }`', what: 'It is an error variant with named fields, like `Compare { left, op, right }`.' },
        { name: '`DbError::SyntaxError { near, .. }`', what: 'This pattern takes `near` and skips the other fields.' },
        { name: '`impl DbError { pub fn position(&self) ... }`', what: 'This second `impl` holds the enum\'s own methods. The `impl fmt::Display for DbError` block holds only what `Display` needs (lesson 1.14).' },
        { name: '`A { position, .. } | B { position } | C { position, .. } => Some(*position)`', what: 'This arm joins three patterns. Each names `position`, so the arm can use it whichever matched. It is a `&usize`, and `*position` copies the number out.' },
        { name: "`rfind('\\n')`, `.matches('\\n').count()`", what: '`rfind` finds the last match, searching from the end. `matches(x).count()` counts how many times `x` appears.' },
        { name: '`.map_or(default, |i| ...)`', what: 'It turns an `Option` into a value: `default` for `None`, the closure\'s result for `Some(i)`.' },
        { name: '`.chars().count()` and `" ".repeat(n)`', what: '`chars().count()` counts characters, as in the reading. `repeat(n)` makes a new `String` of the text repeated `n` times.' },
      ],
      tests: POSITIONS_TESTS,
      solution: POSITIONS,
      why: [
        { name: 'The error carries a byte offset',
          what: 'Errors store `position: usize` and nothing else about the place.',
          why: 'The token already has the byte, so storing it costs 8 bytes and no work. Line and column are only needed when the error is printed, so `format_error` works them out then.' },
        { name: 'Named fields in the variants',
          what: '`SyntaxError(String, usize)` becomes `SyntaxError { near, position }`.',
          why: 'With two fields, names say which is which. The compiler also points at every place that built the old variant, which the hints use as a to-do list.' },
        { name: 'A `position()` method',
          what: 'One method knows which variants have a position.',
          why: '`format_error` asks `err.position()` and never lists variants. A new kind of syntax error later needs one more pattern in one place.' },
        { name: 'The parser keeps `end`',
          what: '`Parser` gets a field with `sql.len()`.',
          why: 'At the end of input there is no token to take a position from. The parser only holds tokens, so it needs the length passed in.' },
        { name: '`format_error` in `format.rs`',
          what: 'It takes the error and the statement text and returns a `String`.',
          why: '`format.rs` turns values into text and never prints, so the function is easy to test with plain strings. The REPL writes the result with `write!` because the text already ends with `\\n`.' },
        { name: 'The column counts characters',
          what: 'The column is `sql[line_start..position].chars().count()`.',
          why: 'The terminal draws `ë` in one place, so counting bytes would put the caret one place too far right. Some characters, such as many emoji, take two places on screen, and the caret is still off for those.' },
      ],
      hints: [
        'Change the variants first and let the compiler list every place that builds one: the lexer (two), the parser\'s `error()` and the `Display` match.',
        'In `Display`, `DbError::SyntaxError { near, .. }` binds `near` and skips the position.',
        'One `match` with `|` gives the position: `DbError::SyntaxError { position, .. } | DbError::UnexpectedEnd { position } | DbError::UnterminatedString { position, .. } => Some(*position),`.',
        { code: rs`
let line_start = sql[..position].rfind('\n').map_or(0, |i| i + 1);
let line_end = sql[position..].find('\n').map_or(sql.len(), |i| position + i);
let prefix = format!("LINE {}: ", sql[..position].matches('\n').count() + 1);
let column = sql[line_start..position].chars().count();
// push the prefix and the line, then the spaces and the caret` },
        '`" ".repeat(n)` makes a `String` of n spaces.',
      ],
    },
    {
      type: 'read', id: 'semicolons', title: 'A statement ends at its semicolon',
      blocks: [
        'In psql, the semicolon runs a statement. Enter starts a new line, so a statement can span lines, and the prompt changes to show that one is open:',
        { terminal: "minipg=> SELECT *\nminipg-> FROM users\nminipg-> WHERE id = 1;\n id | name |      email      \n----+------+-----------------\n  1 | ann  | ann@example.com\n(1 row)\n\nminipg=> " },
        'The REPL keeps a buffer, the text typed so far. Each line is added to it. Then, while the buffer holds a semicolon outside quotes, the statement up to it is cut off and run:',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Line 1 SELECT * goes into the buffer; no semicolon, so the prompt is minipg-&gt;. Line 2 FROM users; select 2; is added. The buffer now holds two semicolons. The first statement up to the first semicolon is cut and run, then the second. The buffer is empty again and the prompt is minipg=&gt;">
  <text x="10" y="20" class="lbl">line 1</text><text x="70" y="20" class="mono">SELECT *</text>
  <rect x="10" y="30" width="400" height="32" class="box"/><text x="22" y="51" class="mono">buffer: SELECT *\\n</text>
  <text x="430" y="51" class="lbl">no ; so prompt minipg-&gt;</text>
  <text x="10" y="90" class="lbl">line 2</text><text x="70" y="90" class="mono">FROM users; SELECT 2;</text>
  <rect x="10" y="100" width="400" height="32" class="hot"/><text x="22" y="121" class="mono">buffer: SELECT *\\nFROM users; SELECT 2;</text>
  <path class="arrow-o" d="M120 132 L120 160"/><path class="arrow-o" d="M330 132 L330 160"/>
  <rect x="10" y="162" width="220" height="32" class="ok"/><text x="22" y="183" class="mono">run: SELECT * FROM users;</text>
  <rect x="250" y="162" width="160" height="32" class="ok"/><text x="262" y="183" class="mono">run: SELECT 2;</text>
  <text x="430" y="183" class="lbl">buffer empty: minipg=&gt;</text>
  <text x="10" y="220" class="lbl">a ; inside quotes, like 'a;b', is text and ends nothing</text>
</svg>`, caption: 'One line can hold several statements, and one statement can take several lines.' },
        { list: [
          'A line with only `;` is an empty statement: nothing runs and nothing prints.',
          'At the end of the input, a statement without `;` still runs. psql does the same when it reads a file.',
          '`\\q` quits at once and drops an unfinished statement.',
        ] },
        { pg: 'psql does this split itself, in `psqlscan.l`, a lexer that knows enough SQL to find the semicolons outside quotes and comments. The server then gets one complete statement per Query message. minipg\'s `statement_end` plays the same role.' },
      ],
    },
    {
      type: 'task', id: 't-semicolons', kind: 'build', title: 'Statements across lines',
      focus: 'src/repl.rs', tryInput: "INSERT INTO users\nVALUES (1, 'a;b', 'a@x.io'); SELECT *\nFROM users;\n\\q\n",
      blocks: [
        { list: [
          '`lexer::statement_end(text: &str) -> Option<usize>`: the byte of the first `;` outside quotes.',
          '`run_with` keeps `buffer: String`. The prompt is `minipg=> ` when the buffer is empty and `minipg-> ` when it is not.',
          'A non-empty line that is no meta-command goes into the buffer with a `\\n`. Then every complete statement is drained from the buffer and run, except a lone `;`.',
          'At the end of input, run what is left in the buffer before flushing.',
          'Move the print-or-report code into `fn run_and_report(sql, table, output)`, since two places call it now.',
        ] },
        { note: '`tests/repl_prompt.rs` typed `hello` with no semicolon, which now waits for more input. It is replaced by a version that types `hello;`.', title: 'Old test, updated' },
        'Read `tests/repl_semicolon.rs`.',
      ],
      newHere: [
        { name: '`text.bytes().enumerate()`', what: 'It walks the text\'s bytes, each paired with its position: `(0, b)`, `(1, b)`, and so on.' },
        { name: '`in_string = !in_string`', what: '`!` flips a `bool`, so `true` becomes `false` and back.' },
        { name: '`_ => {}`', what: 'This arm does nothing. `match` must cover every byte, so it takes all the others.' },
        { name: '`buffer.drain(..=end)`', what: 'It removes the characters up to and including byte `end` from the `String` and hands them back. `..=end` includes `end`, and `.collect()` puts them into a new `String`.' },
        { name: '`buffer.clear()` and `buffer.is_empty()`', what: '`clear` removes all the text and keeps the memory. `is_empty` is `true` when the text has length 0.' },
        { name: '`output: &mut impl Write`', what: '`output` mutably borrows any value that implements `Write`, such as stdout or a `Vec<u8>` (lesson 4.2).' },
      ],
      tests: SEMICOLONS_TESTS,
      solution: SEMICOLONS,
      why: [
        { name: '`statement_end` scans for quotes only',
          what: 'It flips a `bool` at each quote and stops at the first `;` outside quotes.',
          why: 'The buffer often holds half a statement, maybe with an open quote, and `tokenize` fails on it with "unterminated quoted string". The scan needs no complete statement. In `\'it\'\'s\'`, the doubled quote flips twice, so you stay inside.' },
        { name: 'It lives in the lexer',
          what: '`lexer::statement_end` sits next to `tokenize`.',
          why: 'It follows the lexer\'s rules for quotes, so both change together. psql has the same split: its own small lexer finds the semicolons.' },
        { name: 'A buffer in `run_with`',
          what: '`buffer: String` holds what was typed since the last `;`.',
          why: 'A statement can now span lines, so the REPL must remember text across rounds of the loop. The prompt shows whether the buffer holds anything.' },
        { name: 'Each line keeps its `\\n`',
          what: '`buffer.push(\'\\n\')` runs after each line.',
          why: 'Words on two lines stay apart, and error positions find the right `LINE n`.' },
        { name: 'A `while let` over the buffer',
          what: 'Every complete statement is cut out and run in turn.',
          why: 'One line can hold several statements. A lone `;` is skipped, so it prints nothing, as in psql.' },
        { name: 'Clearing a buffer of only spaces',
          what: 'After `SELECT 1;`, the buffer still holds `\\n`, and it is cleared.',
          why: 'Without that, the prompt would stay `minipg-> ` after a finished statement.' },
        { name: 'The end of input runs what is left',
          what: 'A statement without `;` still runs when the input ends.',
          why: 'psql does the same when it reads a file, and piped tests end that way. `\\q` is a meta-command, checked before the buffer, so it quits and drops an unfinished statement.' },
        { name: 'A `run_and_report` helper',
          what: 'It runs one statement and prints its result or its error.',
          why: 'Two places run statements now: the loop and the end of input. The helper returns only I/O errors, so a SQL error prints and the loop goes on.' },
      ],
      hints: [
        'In `statement_end`, one `bool` tracks whether you are inside quotes. Each `\'` flips it. In `\'it\'\'s\'` the doubled quote flips twice, so you stay inside.',
        { code: rs`
for (i, b) in text.bytes().enumerate() {
    match b {
        b'\'' => in_string = !in_string,
        b';' if !in_string => return Some(i),
        _ => {}
    }
}
None` },
        '`buffer.drain(..=end)` removes the bytes up to and including the semicolon and gives them back: `let statement: String = buffer.drain(..=end).collect();`.',
        { code: rs`
buffer.push_str(line);
buffer.push('\n');
while let Some(end) = lexer::statement_end(&buffer) {
    let statement: String = buffer.drain(..=end).collect();
    let sql = statement.trim();
    // run it unless it is ";"
}
if buffer.trim().is_empty() {
    buffer.clear();
}` },
        'The last `if` matters: after `SELECT 1;` the buffer still holds `\\n`, and the prompt must go back to `minipg=> `.',
      ],
      after: [
        'minipg reads SQL the way psql sends it. The next lesson adds a catalog, so `CREATE TABLE` makes real tables and the executor stops hard-coding `users`.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-passes', q: 'What do the lexer and the parser each do?', a: 'The lexer reads the bytes once and cuts them into tokens (words in lower case, numbers, strings without quotes, symbols), each with its text and start byte. The parser reads the tokens, checks them against the grammar, and builds a syntax tree of Rust values.' },
        { id: 'r-descent', q: 'How does recursive descent turn a grammar into code?', a: 'One method per rule. A method eats its keywords and symbols with eat/expect helpers and calls the methods of the rules it mentions. Optional parts are an if, repeated parts a while loop. The first token that fits nothing becomes the syntax error.' },
        { id: 'r-box', q: 'Why does Expr use Box, and what does that cost?', a: 'An Expr that held an Expr directly would have infinite size. A Box is an 8-byte pointer to a child on the heap. Each node costs one heap allocation, freed when the tree is dropped.' },
        { id: 'r-prec', q: 'Draw the tree for a = 1 OR b = 2 AND c = 3, and say which rule makes AND bind tighter.', draw: true, a: 'Or at the root. Its left child is a = 1, its right child is And(b = 2, c = 3). expr joins and_exprs with OR, and and_expr joins comparisons with AND, so every AND group is complete before OR sees it.' },
        { id: 'r-caret', q: 'How does minipg place the caret under a syntax error?', a: 'The error carries the token\'s byte position. The line number is 1 plus the newlines before it. The column is the number of characters from the start of that line to the position. The caret line has the length of "LINE n: " plus the column in spaces.' },
      ],
    },
  ],
};
