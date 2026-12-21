const rs = String.raw;

// ---------- the code at each step (solutions and tests) ----------

// EXECDIR
const EXECDIR = {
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

pub mod format;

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
`,
  'src/repl.rs': rs`
//! The REPL: read a line, run it, print the answer, loop.
//! It reads from any BufRead and writes to any Write, so tests can run it without a terminal.

use std::io::{BufRead, Write};

use crate::database::Database;
use crate::error::DbError;
use crate::exec::{self, format};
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
    let result = exec::execute(statement, db)?;
    write!(output, "{}", format::format_result(&result))?;
    Ok(())
}
`,
};
const EXECDIR_TESTS = {
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
// Updated in p11-02: a row is a Vec<Value>, Rows carries the column names, a duplicate key is
// DbError::UniqueViolation, the executor runs against a Database, which finds tables by name,
// and CREATE TABLE works.
// Updated in p12-01: the executor and the formatter moved into src/exec/: minipg::exec and minipg::exec::format.
use minipg::database::Database;
use minipg::error::DbError;
use minipg::exec::{self, QueryResult};
use minipg::sql::ast::Value;
use minipg::sql::parser;
use minipg::table::Row;

/// Parses and runs one statement against the database.
fn run(db: &mut Database, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    exec::execute(statement, db)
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
  'tests/format.rs': rs`
// Step 3: formatting is a pure function in its own module. No REPL, no output stream:
// a QueryResult goes in, a String comes out.
// Updated in p11-02: rows are lists of values, and the column names come with them,
// so any table can be printed.
// Updated in p12-01: the executor and the formatter moved into src/exec/: minipg::exec and minipg::exec::format.
use minipg::exec::QueryResult;
use minipg::exec::format;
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
  'tests/meta_dt.rs': rs`
// p11-02 step 15: \dt lists the tables the way psql does.
// Updated in p12-01: the executor and the formatter moved into src/exec/: minipg::exec and minipg::exec::format.
mod common;

use minipg::exec::format;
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
  'tests/sql_positions.rs': rs`
// p11 step 12: syntax errors know where they are, and minipg points at the spot like psql.
// Updated in p12-01: the executor and the formatter moved into src/exec/: minipg::exec and minipg::exec::format.
mod common;

use minipg::error::DbError;
use minipg::exec::format;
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
  'tests/sql_values.rs': rs`
// p11 step 10: the values of an INSERT become a row, with Postgres's rules and messages.
// Updated in p11-02: the table's definition says how many values there are and what type each is,
// so any table works. NotNull names the table: DbError::NotNull { table, column }.
// Updated in p12-01: the executor and the formatter moved into src/exec/: minipg::exec and minipg::exec::format.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::exec;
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
    exec::row_from_values(values, table).expect_err("these values should be refused").to_string()
}

#[test]
fn one_value_per_column_makes_a_row() {
    assert_eq!(
        exec::row_from_values(&[Value::Integer(1), text("alice"), text("alice@example.com")], &catalog::users()).expect("these values fit"),
        vec![Value::Integer(1), text("alice"), text("alice@example.com")],
        "id, name and email, in that order"
    );
    assert_eq!(
        exec::row_from_values(&[text("rex"), Value::Integer(3)], &pets()).expect("these values fit"),
        vec![text("rex"), Value::Integer(3)],
        "a pets row is a name, then an age"
    );
}

#[test]
fn values_are_converted_to_the_column_type() {
    assert_eq!(
        exec::row_from_values(&[text("7"), Value::Integer(42), text("x@y.z")], &catalog::users()).expect("these values can be converted"),
        vec![Value::Integer(7), text("42"), text("x@y.z")],
        "'7' fills the integer column, and 42 fills a text column as \"42\""
    );
    assert_eq!(
        exec::row_from_values(&[Value::Integer(5), text(" 12 ")], &pets()).expect("these values can be converted"),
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
    let err = exec::row_from_values(&[text("rex")], &pets()).expect_err("age is missing");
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
const EXECDIR_REMOVE = ["src/format.rs","src/executor.rs"];

// SEQSCAN
const SEQSCAN = {
  'src/exec/executor.rs': rs`
//! The iterator model: each plan node is an executor. Calling next on the top node
//! pulls one row up through the tree; each node pulls from the node below it.

use crate::error::DbError;
use crate::table::{Cursor, Row, Table};

/// A node of a running plan. Each call to next returns the node's next row,
/// or None when it has no more. The table is passed in, so nodes do not hold on to it.
pub trait Executor {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError>;
}

/// Reads every row of the table, page by page.
pub struct SeqScan {
    cursor: Cursor,
}

impl SeqScan {
    /// A scan that starts at the first row of the table.
    pub fn new(table: &Table) -> SeqScan {
        SeqScan { cursor: table.scan() }
    }
}

impl Executor for SeqScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        match self.cursor.next_row(table)? {
            Some((_, row)) => Ok(Some(row)),
            None => Ok(None),
        }
    }
}
`,
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod format;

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
};
const SEQSCAN_TESTS = {
  'tests/exec_seq_scan.rs': rs`
// p12-01 step 2: a sequential scan is an executor. Each call to next gives one row.
use minipg::catalog;
use minipg::exec::executor::{Executor, SeqScan};
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

/// A users table with ids 1..=n.
fn users(n: i32) -> Table {
    let mut table = Table::new(catalog::users());
    for id in 1..=n {
        table.insert(row(id)).expect("each insert should work");
    }
    table
}

#[test]
fn a_scan_gives_every_row_then_none() {
    let mut table = users(3);
    let mut scan = SeqScan::new(&table);
    assert_eq!(scan.next(&mut table).expect("next works"), Some(row(1)), "the first call gives the first row");
    assert_eq!(scan.next(&mut table).expect("next works"), Some(row(2)), "then the second");
    assert_eq!(scan.next(&mut table).expect("next works"), Some(row(3)), "then the third");
    assert_eq!(scan.next(&mut table).expect("next works"), None, "then None: the scan is done");
}

#[test]
fn a_scan_reads_pages_only_when_rows_are_pulled() {
    let mut table = users(30); // 3 pages
    let before = table.stats();
    let mut scan = SeqScan::new(&table);
    let fetches = |table: &Table| (table.stats().hits + table.stats().misses) - (before.hits + before.misses);
    assert_eq!(fetches(&table), 0, "making the scan reads nothing");
    scan.next(&mut table).expect("next works");
    assert_eq!(fetches(&table), 1, "the first row needs page 0 only");
    while scan.next(&mut table).expect("next works").is_some() {}
    assert_eq!(fetches(&table), 3, "pulling every row reads the 3 pages, each once");
}

#[test]
fn any_executor_fits_in_a_box() {
    let mut table = users(2);
    let mut node: Box<dyn Executor> = Box::new(SeqScan::new(&table));
    assert_eq!(node.next(&mut table).expect("next works"), Some(row(1)), "a Box<dyn Executor> calls the SeqScan's next");
}
`,
};

// INDEXSCAN
const INDEXSCAN = {
  'src/exec/executor.rs': rs`
//! The iterator model: each plan node is an executor. Calling next on the top node
//! pulls one row up through the tree; each node pulls from the node below it.

use crate::error::DbError;
use crate::table::{Cursor, Row, Table};

/// A node of a running plan. Each call to next returns the node's next row,
/// or None when it has no more. The table is passed in, so nodes do not hold on to it.
pub trait Executor {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError>;
}

/// Reads every row of the table, page by page.
pub struct SeqScan {
    cursor: Cursor,
}

impl SeqScan {
    /// A scan that starts at the first row of the table.
    pub fn new(table: &Table) -> SeqScan {
        SeqScan { cursor: table.scan() }
    }
}

impl Executor for SeqScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        match self.cursor.next_row(table)? {
            Some((_, row)) => Ok(Some(row)),
            None => Ok(None),
        }
    }
}

/// Finds the row with one primary key through the index: at most one row.
pub struct IndexScan {
    key: i32,
    done: bool,
}

impl IndexScan {
    /// A scan for the row whose primary key is key.
    pub fn new(key: i32) -> IndexScan {
        IndexScan { key, done: false }
    }
}

impl Executor for IndexScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        if self.done {
            return Ok(None);
        }
        self.done = true;
        table.get(self.key)
    }
}
`,
};
const INDEXSCAN_TESTS = {
  'tests/exec_index_scan.rs': rs`
// p12-01 step 3: an index scan finds one row by its primary key, then it is done.
use minipg::catalog;
use minipg::exec::executor::{Executor, IndexScan};
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

fn users(n: i32) -> Table {
    let mut table = Table::new(catalog::users());
    for id in 1..=n {
        table.insert(row(id)).expect("each insert should work");
    }
    table
}

#[test]
fn an_index_scan_gives_one_row_then_none() {
    let mut table = users(30);
    let mut scan = IndexScan::new(17);
    assert_eq!(scan.next(&mut table).expect("next works"), Some(row(17)), "the row with id 17");
    assert_eq!(scan.next(&mut table).expect("next works"), None, "a key is unique, so the scan is done");
}

#[test]
fn a_missing_key_gives_nothing() {
    let mut table = users(3);
    assert_eq!(IndexScan::new(99).next(&mut table).expect("next works"), None, "no row has id 99");
}

#[test]
fn an_index_scan_reads_one_heap_page() {
    let mut table = users(100); // 8 heap pages
    let before = table.stats();
    let mut scan = IndexScan::new(50);
    while scan.next(&mut table).expect("next works").is_some() {}
    let after = table.stats();
    assert_eq!((after.hits + after.misses) - (before.hits + before.misses), 1, "the index says where row 50 is: one heap page, not 8");
}
`,
};

// EVAL
const EVAL = {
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
  'src/exec/expr.rs': rs`
//! Evaluating a WHERE condition on one row. The condition is the parser's Expr tree:
//! a column or a literal gives a value, a comparison gives true or false,
//! and AND and OR combine the answers of their two sides.

use std::cmp::Ordering;

use crate::catalog::TableDef;
use crate::error::DbError;
use crate::sql::ast::{CompareOp, Expr, Value};
use crate::table::Row;

/// Whether the row passes the condition.
pub fn matches(expr: &Expr, row: &Row, def: &TableDef) -> Result<bool, DbError> {
    match expr {
        Expr::And(left, right) => Ok(matches(left, row, def)? && matches(right, row, def)?),
        Expr::Or(left, right) => Ok(matches(left, row, def)? || matches(right, row, def)?),
        Expr::Compare { left, op, right } => {
            let ordering = compare(&value(left, row, def)?, &value(right, row, def)?)?;
            Ok(match op {
                CompareOp::Eq => ordering == Ordering::Equal,
                CompareOp::NotEq => ordering != Ordering::Equal,
                CompareOp::Less => ordering == Ordering::Less,
                CompareOp::LessEq => ordering != Ordering::Greater,
                CompareOp::Greater => ordering == Ordering::Greater,
                CompareOp::GreaterEq => ordering != Ordering::Less,
            })
        }
        Expr::Column(_) | Expr::Literal(_) => {
            let type_name = match value(expr, row, def)? {
                Value::Integer(_) => "integer",
                Value::Text(_) => "character varying",
            };
            Err(DbError::DatatypeMismatch(format!("argument of WHERE must be type boolean, not type {type_name}")))
        }
    }
}

/// The value of a column (in this row) or of a literal.
pub fn value(expr: &Expr, row: &Row, def: &TableDef) -> Result<Value, DbError> {
    match expr {
        Expr::Column(name) => match def.column(name) {
            Some(i) => Ok(row[i].clone()),
            None => Err(DbError::UndefinedColumn(name.clone())),
        },
        Expr::Literal(value) => Ok(value.clone()),
        _ => Err(DbError::FeatureNotSupported("minipg cannot use a condition as a value".to_string())),
    }
}

/// Which value is smaller. Numbers compare as numbers, text compares byte by byte.
/// Text compared with a number is read as a number, like Postgres does with id = '5'.
fn compare(left: &Value, right: &Value) -> Result<Ordering, DbError> {
    match (left, right) {
        (Value::Integer(a), Value::Integer(b)) => Ok(a.cmp(b)),
        (Value::Text(a), Value::Text(b)) => Ok(a.cmp(b)),
        (Value::Integer(a), Value::Text(_)) => Ok(a.cmp(&integer(right)?)),
        (Value::Text(_), Value::Integer(b)) => Ok(integer(left)?.cmp(b)),
    }
}

/// A value read as an integer, with INSERT's rules: 5 or '5'.
fn integer(value: &Value) -> Result<i64, DbError> {
    Ok(super::to_integer(value)? as i64)
}
`,
  'src/exec/mod.rs': rs`
//! The executor: runs a parsed statement against the database and returns what happened.
//! It never prints. Turning results into text is the job of exec::format.

pub mod executor;
pub mod expr;
pub mod format;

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
};
const EVAL_TESTS = {
  'tests/exec_expr.rs': rs`
// p12-01 step 4: a WHERE condition is evaluated on one row at a time.
use minipg::catalog;
use minipg::error::DbError;
use minipg::exec::expr;
use minipg::sql::ast::{Expr, Statement, Value};
use minipg::sql::parser;
use minipg::table::Row;

/// The WHERE condition of SELECT * FROM users WHERE <condition>.
fn condition(text: &str) -> Expr {
    match parser::parse(&format!("SELECT * FROM users WHERE {text}")).expect("the condition should parse") {
        Statement::Select { filter: Some(filter), .. } => filter,
        other => panic!("expected a select with a filter, got {other:?}"),
    }
}

fn bob() -> Row {
    vec![Value::Integer(2), Value::Text("bob".to_string()), Value::Text("bob@example.com".to_string())]
}

/// Whether bob passes the condition.
fn bob_matches(text: &str) -> bool {
    expr::matches(&condition(text), &bob(), &catalog::users()).expect("the condition should evaluate")
}

#[test]
fn comparisons_on_numbers() {
    for (text, expected) in [("id = 2", true), ("id <> 2", false), ("id < 3", true), ("id <= 1", false), ("id > 1", true), ("id >= 3", false), ("3 > id", true)] {
        assert_eq!(bob_matches(text), expected, "bob has id 2, so {text} is {expected}");
    }
}

#[test]
fn comparisons_on_text() {
    assert!(bob_matches("name = 'bob'"), "bob's name is bob");
    assert!(bob_matches("name > 'alice'"), "text compares byte by byte: b comes after a");
    assert!(!bob_matches("name = 'Bob'"), "B and b are different bytes");
}

#[test]
fn and_and_or_combine_the_answers() {
    assert!(bob_matches("id = 2 AND name = 'bob'"), "both sides are true");
    assert!(!bob_matches("id = 2 AND name = 'carol'"), "one side is false");
    assert!(bob_matches("id = 7 OR name = 'bob'"), "one side is true");
    assert!(!bob_matches("(id = 7 OR id = 8) AND name = 'bob'"), "the parentheses go first, and they are false");
}

#[test]
fn a_quoted_number_compares_as_a_number() {
    assert!(bob_matches("id = '2'"), "'2' is read as 2, like Postgres does");
    let err = expr::matches(&condition("id = 'two'"), &bob(), &catalog::users()).expect_err("'two' is not a number");
    assert!(matches!(err, DbError::InvalidInteger(_)), "expected InvalidInteger, got {err:?}");
}

#[test]
fn an_unknown_column_is_an_error() {
    let err = expr::matches(&condition("age > 3"), &bob(), &catalog::users()).expect_err("users has no age");
    assert!(matches!(err, DbError::UndefinedColumn(_)), "expected UndefinedColumn, got {err:?}");
    assert_eq!(err.to_string(), "column \"age\" does not exist", "Postgres's message");
}

#[test]
fn a_where_needs_a_condition() {
    let err = expr::matches(&condition("id"), &bob(), &catalog::users()).expect_err("id alone is a number, not true or false");
    assert_eq!(err.to_string(), "argument of WHERE must be type boolean, not type integer", "Postgres's message");
}
`,
};

// FILTER
const FILTER = {
  'src/exec/executor.rs': rs`
//! The iterator model: each plan node is an executor. Calling next on the top node
//! pulls one row up through the tree; each node pulls from the node below it.

use crate::error::DbError;
use crate::exec::expr;
use crate::sql::ast::Expr;
use crate::table::{Cursor, Row, Table};

/// A node of a running plan. Each call to next returns the node's next row,
/// or None when it has no more. The table is passed in, so nodes do not hold on to it.
pub trait Executor {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError>;
}

/// Reads every row of the table, page by page.
pub struct SeqScan {
    cursor: Cursor,
}

impl SeqScan {
    /// A scan that starts at the first row of the table.
    pub fn new(table: &Table) -> SeqScan {
        SeqScan { cursor: table.scan() }
    }
}

impl Executor for SeqScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        match self.cursor.next_row(table)? {
            Some((_, row)) => Ok(Some(row)),
            None => Ok(None),
        }
    }
}

/// Finds the row with one primary key through the index: at most one row.
pub struct IndexScan {
    key: i32,
    done: bool,
}

impl IndexScan {
    /// A scan for the row whose primary key is key.
    pub fn new(key: i32) -> IndexScan {
        IndexScan { key, done: false }
    }
}

impl Executor for IndexScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        if self.done {
            return Ok(None);
        }
        self.done = true;
        table.get(self.key)
    }
}

/// Passes on the rows of its input that match the condition, and skips the others.
pub struct Filter {
    input: Box<dyn Executor>,
    predicate: Expr,
}

impl Filter {
    /// A filter on the rows that input gives.
    pub fn new(input: Box<dyn Executor>, predicate: Expr) -> Filter {
        Filter { input, predicate }
    }
}

impl Executor for Filter {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        while let Some(row) = self.input.next(table)? {
            if expr::matches(&self.predicate, &row, table.def())? {
                return Ok(Some(row));
            }
        }
        Ok(None)
    }
}
`,
};
const FILTER_TESTS = {
  'tests/exec_filter.rs': rs`
// p12-01 step 5: a filter pulls rows from the node below it and passes on the ones that match.
use minipg::catalog;
use minipg::exec::executor::{Executor, Filter, SeqScan};
use minipg::sql::ast::{Expr, Statement, Value};
use minipg::sql::parser;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

fn users(n: i32) -> Table {
    let mut table = Table::new(catalog::users());
    for id in 1..=n {
        table.insert(row(id)).expect("each insert should work");
    }
    table
}

fn condition(text: &str) -> Expr {
    match parser::parse(&format!("SELECT * FROM users WHERE {text}")).expect("the condition should parse") {
        Statement::Select { filter: Some(filter), .. } => filter,
        other => panic!("expected a select with a filter, got {other:?}"),
    }
}

/// Pulls every row out of an executor.
fn all(node: &mut dyn Executor, table: &mut Table) -> Vec<Row> {
    let mut rows = Vec::new();
    while let Some(row) = node.next(table).expect("next works") {
        rows.push(row);
    }
    rows
}

#[test]
fn a_filter_passes_on_the_rows_that_match() {
    let mut table = users(10);
    let mut filter = Filter::new(Box::new(SeqScan::new(&table)), condition("id > 3 AND id <= 5 OR id = 9"));
    assert_eq!(all(&mut filter, &mut table), vec![row(4), row(5), row(9)], "rows 4, 5 and 9, in table order");
}

#[test]
fn a_filter_that_matches_nothing_gives_none() {
    let mut table = users(10);
    let mut filter = Filter::new(Box::new(SeqScan::new(&table)), condition("id > 100"));
    assert_eq!(filter.next(&mut table).expect("next works"), None, "the filter pulls all 10 rows and passes on none");
}

#[test]
fn a_filter_pulls_only_what_it_needs() {
    let mut table = users(30); // 3 pages: ids 1-14, 15-28, 29-30
    let before = table.stats();
    let mut filter = Filter::new(Box::new(SeqScan::new(&table)), condition("id = 2"));
    assert_eq!(filter.next(&mut table).expect("next works"), Some(row(2)), "the first match");
    let after = table.stats();
    assert_eq!((after.hits + after.misses) - (before.hits + before.misses), 1, "row 2 is on page 0: the scan below has read 1 page so far");
}
`,
};

// PROJECT
const PROJECT = {
  'src/exec/executor.rs': rs`
//! The iterator model: each plan node is an executor. Calling next on the top node
//! pulls one row up through the tree; each node pulls from the node below it.

use crate::error::DbError;
use crate::exec::expr;
use crate::sql::ast::Expr;
use crate::table::{Cursor, Row, Table};

/// A node of a running plan. Each call to next returns the node's next row,
/// or None when it has no more. The table is passed in, so nodes do not hold on to it.
pub trait Executor {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError>;
}

/// Reads every row of the table, page by page.
pub struct SeqScan {
    cursor: Cursor,
}

impl SeqScan {
    /// A scan that starts at the first row of the table.
    pub fn new(table: &Table) -> SeqScan {
        SeqScan { cursor: table.scan() }
    }
}

impl Executor for SeqScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        match self.cursor.next_row(table)? {
            Some((_, row)) => Ok(Some(row)),
            None => Ok(None),
        }
    }
}

/// Finds the row with one primary key through the index: at most one row.
pub struct IndexScan {
    key: i32,
    done: bool,
}

impl IndexScan {
    /// A scan for the row whose primary key is key.
    pub fn new(key: i32) -> IndexScan {
        IndexScan { key, done: false }
    }
}

impl Executor for IndexScan {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        if self.done {
            return Ok(None);
        }
        self.done = true;
        table.get(self.key)
    }
}

/// Passes on the rows of its input that match the condition, and skips the others.
pub struct Filter {
    input: Box<dyn Executor>,
    predicate: Expr,
}

impl Filter {
    /// A filter on the rows that input gives.
    pub fn new(input: Box<dyn Executor>, predicate: Expr) -> Filter {
        Filter { input, predicate }
    }
}

impl Executor for Filter {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        while let Some(row) = self.input.next(table)? {
            if expr::matches(&self.predicate, &row, table.def())? {
                return Ok(Some(row));
            }
        }
        Ok(None)
    }
}

/// Keeps some columns of each row of its input, in a new order: SELECT email, id.
pub struct Project {
    input: Box<dyn Executor>,
    /// The positions of the columns to keep, in the order to show them.
    columns: Vec<usize>,
}

impl Project {
    /// A projection of the rows that input gives.
    pub fn new(input: Box<dyn Executor>, columns: Vec<usize>) -> Project {
        Project { input, columns }
    }
}

impl Executor for Project {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError> {
        let Some(row) = self.input.next(table)? else {
            return Ok(None);
        };
        Ok(Some(self.columns.iter().map(|&i| row[i].clone()).collect()))
    }
}
`,
};
const PROJECT_TESTS = {
  'tests/exec_project.rs': rs`
// p12-01 step 6: a projection keeps some columns of each row, in the order asked for.
use minipg::catalog;
use minipg::exec::executor::{Executor, IndexScan, Project, SeqScan};
use minipg::sql::ast::Value;
use minipg::table::{Row, Table};

fn row(id: i32) -> Row {
    vec![Value::Integer(id as i64), Value::Text(format!("user{id}")), Value::Text(format!("user{id}@example.com"))]
}

fn users(n: i32) -> Table {
    let mut table = Table::new(catalog::users());
    for id in 1..=n {
        table.insert(row(id)).expect("each insert should work");
    }
    table
}

#[test]
fn a_projection_keeps_the_columns_asked_for() {
    let mut table = users(2);
    let mut project = Project::new(Box::new(SeqScan::new(&table)), vec![2, 0]); // email, id
    assert_eq!(
        project.next(&mut table).expect("next works"),
        Some(vec![Value::Text("user1@example.com".to_string()), Value::Integer(1)]),
        "email (position 2), then id (position 0)"
    );
    assert!(project.next(&mut table).expect("next works").is_some(), "the second row");
    assert_eq!(project.next(&mut table).expect("next works"), None, "the input is done, so the projection is done");
}

#[test]
fn nodes_stack_on_any_node() {
    let mut table = users(30);
    let mut project = Project::new(Box::new(IndexScan::new(20)), vec![1]); // name
    assert_eq!(project.next(&mut table).expect("next works"), Some(vec![Value::Text("user20".to_string())]), "the name of row 20, found by the index");
}
`,
};

// PLAN
const PLAN = {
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
  'src/exec/plan.rs': rs`
//! Planning: a SELECT becomes a tree of plan nodes. The plan says what to do;
//! the executors in executor.rs do it.

use crate::catalog::TableDef;
use crate::error::DbError;
use crate::sql::ast::{CompareOp, Expr, Projection, Value};

/// One node of a plan. Filter and Project hold the node they read from.
#[derive(Debug, Clone, PartialEq)]
pub enum Plan {
    /// Read every row of the table.
    SeqScan { table: String },
    /// Find the row whose primary key column equals key, through the index.
    IndexScan { table: String, column: String, key: i32 },
    /// Keep the rows of input that match the predicate.
    Filter { input: Box<Plan>, predicate: Expr },
    /// Keep these columns of each row of input, in this order.
    Project { input: Box<Plan>, columns: Vec<String> },
}

/// The plan for SELECT projection FROM the table WHERE filter.
/// A filter of the form <primary key> = <number> uses the index; any other filter scans.
pub fn plan_select(projection: Projection, def: &TableDef, filter: Option<Expr>) -> Result<Plan, DbError> {
    let table = def.name.clone();
    let plan = match filter {
        None => Plan::SeqScan { table },
        Some(filter) => match key_equals(&filter, def) {
            Some((column, key)) => Plan::IndexScan { table, column, key },
            None => Plan::Filter { input: Box::new(Plan::SeqScan { table }), predicate: filter },
        },
    };
    match projection {
        Projection::All => Ok(plan),
        Projection::Columns(_) => Err(DbError::FeatureNotSupported("only SELECT * is supported yet".to_string())),
    }
}

/// The primary key column and the number, if the filter is <primary key> = <number>:
/// the one filter the index can answer.
fn key_equals(filter: &Expr, def: &TableDef) -> Option<(String, i32)> {
    let key = &def.columns[def.primary_key()?].name;
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == key => Some((key.clone(), i32::try_from(*n).ok()?)),
        _ => None,
    }
}
`,
};
const PLAN_TESTS = {
  'tests/exec_plan.rs': rs`
// p12-01 step 7: the planner turns a SELECT into a tree of plan nodes.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::exec::plan::{self, Plan};
use minipg::sql::ast::{ColumnDef, DataType, Statement};
use minipg::sql::parser;

/// The plan for a SELECT on the table def.
fn plan_of(sql: &str, def: &TableDef) -> Result<Plan, DbError> {
    match parser::parse(sql).expect("the select should parse") {
        Statement::Select { projection, filter, .. } => plan::plan_select(projection, def, filter),
        other => panic!("expected a select, got {other:?}"),
    }
}

fn seq_scan() -> Box<Plan> {
    Box::new(Plan::SeqScan { table: "users".to_string() })
}

#[test]
fn select_star_scans_the_table() {
    assert_eq!(plan_of("SELECT * FROM users", &catalog::users()).expect("plans"), Plan::SeqScan { table: "users".to_string() }, "no filter, no projection: a scan alone");
}

#[test]
fn a_where_puts_a_filter_on_the_scan() {
    let plan = plan_of("SELECT * FROM users WHERE id > 1", &catalog::users()).expect("plans");
    let Plan::Filter { input, .. } = plan else {
        panic!("expected a Filter at the top, got {plan:?}");
    };
    assert_eq!(input, seq_scan(), "the filter reads from a sequential scan");
}

#[test]
fn the_primary_key_equal_to_a_number_uses_the_index() {
    assert_eq!(
        plan_of("SELECT * FROM users WHERE id = 7", &catalog::users()).expect("plans"),
        Plan::IndexScan { table: "users".to_string(), column: "id".to_string(), key: 7 },
        "id is the primary key: the index finds the row, and no filter is needed"
    );
    assert!(matches!(plan_of("SELECT * FROM users WHERE id = 7 OR id = 8", &catalog::users()).expect("plans"), Plan::Filter { .. }), "anything else scans");
    let pets = TableDef { name: "pets".to_string(), columns: vec![ColumnDef { name: "id".to_string(), data_type: DataType::Integer, primary_key: false }] };
    assert!(matches!(plan_of("SELECT * FROM pets WHERE id = 7", &pets).expect("plans"), Plan::Filter { .. }), "a table without a primary key has no index to use");
}
`,
};

// PLANCOLS
const PLANCOLS = {
  'src/exec/plan.rs': rs`
//! Planning: a SELECT becomes a tree of plan nodes. The plan says what to do;
//! the executors in executor.rs do it.

use crate::catalog::TableDef;
use crate::error::DbError;
use crate::sql::ast::{CompareOp, Expr, Projection, Value};

/// One node of a plan. Filter and Project hold the node they read from.
#[derive(Debug, Clone, PartialEq)]
pub enum Plan {
    /// Read every row of the table.
    SeqScan { table: String },
    /// Find the row whose primary key column equals key, through the index.
    IndexScan { table: String, column: String, key: i32 },
    /// Keep the rows of input that match the predicate.
    Filter { input: Box<Plan>, predicate: Expr },
    /// Keep these columns of each row of input, in this order.
    Project { input: Box<Plan>, columns: Vec<String> },
}

/// The plan for SELECT projection FROM the table WHERE filter.
/// A filter of the form <primary key> = <number> uses the index; any other filter scans.
pub fn plan_select(projection: Projection, def: &TableDef, filter: Option<Expr>) -> Result<Plan, DbError> {
    let table = def.name.clone();
    let plan = match filter {
        None => Plan::SeqScan { table },
        Some(filter) => {
            check_columns(&filter, def)?;
            match key_equals(&filter, def) {
                Some((column, key)) => Plan::IndexScan { table, column, key },
                None => Plan::Filter { input: Box::new(Plan::SeqScan { table }), predicate: filter },
            }
        }
    };
    match projection {
        Projection::All => Ok(plan),
        Projection::Columns(columns) => {
            for column in &columns {
                if def.column(column).is_none() {
                    return Err(DbError::UndefinedColumn(column.clone()));
                }
            }
            Ok(Plan::Project { input: Box::new(plan), columns })
        }
    }
}

/// The names of the columns a plan's rows have.
pub fn columns(plan: &Plan, def: &TableDef) -> Vec<String> {
    match plan {
        Plan::Project { columns, .. } => columns.clone(),
        _ => def.columns.iter().map(|column| column.name.clone()).collect(),
    }
}

/// Every column the condition names must exist, even when there are no rows to test.
fn check_columns(expr: &Expr, def: &TableDef) -> Result<(), DbError> {
    match expr {
        Expr::Column(name) if def.column(name).is_none() => Err(DbError::UndefinedColumn(name.clone())),
        Expr::Column(_) | Expr::Literal(_) => Ok(()),
        Expr::Compare { left, right, .. } | Expr::And(left, right) | Expr::Or(left, right) => {
            check_columns(left, def)?;
            check_columns(right, def)
        }
    }
}

/// The primary key column and the number, if the filter is <primary key> = <number>:
/// the one filter the index can answer.
fn key_equals(filter: &Expr, def: &TableDef) -> Option<(String, i32)> {
    let key = &def.columns[def.primary_key()?].name;
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == key => Some((key.clone(), i32::try_from(*n).ok()?)),
        _ => None,
    }
}
`,
};
const PLANCOLS_TESTS = {
  'tests/exec_plan_columns.rs': rs`
// p12-01 step 8: named columns become a Project node, and unknown columns are errors before any row is read.
use minipg::catalog::{self, TableDef};
use minipg::error::DbError;
use minipg::exec::plan::{self, Plan};
use minipg::sql::ast::Statement;
use minipg::sql::parser;

/// The plan for a SELECT on the table def.
fn plan_of(sql: &str, def: &TableDef) -> Result<Plan, DbError> {
    match parser::parse(sql).expect("the select should parse") {
        Statement::Select { projection, filter, .. } => plan::plan_select(projection, def, filter),
        other => panic!("expected a select, got {other:?}"),
    }
}

fn seq_scan() -> Box<Plan> {
    Box::new(Plan::SeqScan { table: "users".to_string() })
}

#[test]
fn named_columns_put_a_projection_on_top() {
    assert_eq!(
        plan_of("SELECT email, id FROM users", &catalog::users()).expect("plans"),
        Plan::Project { input: seq_scan(), columns: vec!["email".to_string(), "id".to_string()] },
        "the projection reads from the scan"
    );
    let plan = plan_of("SELECT name FROM users WHERE id < 3", &catalog::users()).expect("plans");
    assert!(matches!(&plan, Plan::Project { input, .. } if matches!(**input, Plan::Filter { .. })), "project on top of filter on top of scan, got {plan:?}");
    assert_eq!(plan::columns(&plan, &catalog::users()), ["name"], "the plan's rows have one column");
}

#[test]
fn unknown_columns_are_found_before_any_row_is_read() {
    let err = plan_of("SELECT age FROM users", &catalog::users()).expect_err("users has no age");
    assert_eq!(err.to_string(), "column \"age\" does not exist", "in the projection");
    let err = plan_of("SELECT * FROM users WHERE id = 1 AND age > 3", &catalog::users()).expect_err("users has no age");
    assert!(matches!(err, DbError::UndefinedColumn(_)), "in the filter, got {err:?}");
}
`,
};

// RUN
const RUN = {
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
  'src/exec/plan.rs': rs`
//! Planning: a SELECT becomes a tree of plan nodes. The plan says what to do;
//! the executors in executor.rs do it.

use crate::catalog::TableDef;
use crate::error::DbError;
use crate::exec::executor::{Executor, Filter, IndexScan, Project, SeqScan};
use crate::sql::ast::{CompareOp, Expr, Projection, Value};
use crate::table::Table;

/// One node of a plan. Filter and Project hold the node they read from.
#[derive(Debug, Clone, PartialEq)]
pub enum Plan {
    /// Read every row of the table.
    SeqScan { table: String },
    /// Find the row whose primary key column equals key, through the index.
    IndexScan { table: String, column: String, key: i32 },
    /// Keep the rows of input that match the predicate.
    Filter { input: Box<Plan>, predicate: Expr },
    /// Keep these columns of each row of input, in this order.
    Project { input: Box<Plan>, columns: Vec<String> },
}

/// The plan for SELECT projection FROM the table WHERE filter.
/// A filter of the form <primary key> = <number> uses the index; any other filter scans.
pub fn plan_select(projection: Projection, def: &TableDef, filter: Option<Expr>) -> Result<Plan, DbError> {
    let table = def.name.clone();
    let plan = match filter {
        None => Plan::SeqScan { table },
        Some(filter) => {
            check_columns(&filter, def)?;
            match key_equals(&filter, def) {
                Some((column, key)) => Plan::IndexScan { table, column, key },
                None => Plan::Filter { input: Box::new(Plan::SeqScan { table }), predicate: filter },
            }
        }
    };
    match projection {
        Projection::All => Ok(plan),
        Projection::Columns(columns) => {
            for column in &columns {
                if def.column(column).is_none() {
                    return Err(DbError::UndefinedColumn(column.clone()));
                }
            }
            Ok(Plan::Project { input: Box::new(plan), columns })
        }
    }
}

/// The names of the columns a plan's rows have.
pub fn columns(plan: &Plan, def: &TableDef) -> Vec<String> {
    match plan {
        Plan::Project { columns, .. } => columns.clone(),
        _ => def.columns.iter().map(|column| column.name.clone()).collect(),
    }
}

/// The executors that carry out a plan: one node for each node of the plan, linked the same way.
pub fn build(plan: &Plan, table: &Table) -> Result<Box<dyn Executor>, DbError> {
    Ok(match plan {
        Plan::SeqScan { .. } => Box::new(SeqScan::new(table)),
        Plan::IndexScan { key, .. } => Box::new(IndexScan::new(*key)),
        Plan::Filter { input, predicate } => Box::new(Filter::new(build(input, table)?, predicate.clone())),
        Plan::Project { input, columns } => {
            let mut positions = Vec::new();
            for column in columns {
                match table.def().column(column) {
                    Some(i) => positions.push(i),
                    None => return Err(DbError::UndefinedColumn(column.clone())),
                }
            }
            Box::new(Project::new(build(input, table)?, positions))
        }
    })
}

/// Every column the condition names must exist, even when there are no rows to test.
fn check_columns(expr: &Expr, def: &TableDef) -> Result<(), DbError> {
    match expr {
        Expr::Column(name) if def.column(name).is_none() => Err(DbError::UndefinedColumn(name.clone())),
        Expr::Column(_) | Expr::Literal(_) => Ok(()),
        Expr::Compare { left, right, .. } | Expr::And(left, right) | Expr::Or(left, right) => {
            check_columns(left, def)?;
            check_columns(right, def)
        }
    }
}

/// The primary key column and the number, if the filter is <primary key> = <number>:
/// the one filter the index can answer.
fn key_equals(filter: &Expr, def: &TableDef) -> Option<(String, i32)> {
    let key = &def.columns[def.primary_key()?].name;
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == key => Some((key.clone(), i32::try_from(*n).ok()?)),
        _ => None,
    }
}
`,
};
const RUN_TESTS = {
  'tests/exec_select.rs': rs`
// p12-01 step 9: every SELECT is planned, built into executors, and run by pulling rows.
mod common;

const USERS: &str = "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\nINSERT INTO users VALUES (3, 'carol', 'carol@example.com');\n";

#[test]
fn select_some_columns_where_anything() {
    let out = common::run(&format!("{USERS}SELECT email, id FROM users WHERE id >= 2 AND name <> 'carol';\n"));
    assert!(
        out.stdout.ends_with("minipg=>       email      | id \n-----------------+----\n bob@example.com |  2\n(1 row)\n\nminipg=> "),
        "email then id, for bob only. Got {:?}",
        out.stdout
    );
}

#[test]
fn a_filter_can_match_no_rows() {
    let out = common::run(&format!("{USERS}SELECT name FROM users WHERE id > 9;\n"));
    assert!(out.stdout.ends_with("minipg=>  name \n------\n(0 rows)\n\nminipg=> "), "no row has an id above 9. Got {:?}", out.stdout);
}

#[test]
fn unknown_columns_print_postgres_errors() {
    let out = common::run("SELECT age FROM users;\nSELECT * FROM users WHERE age > 3;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  column \"age\" does not exist\nminipg=> ERROR:  column \"age\" does not exist\nminipg=> ",
        "the planner finds the unknown column, even with no rows in the table"
    );
}

#[test]
fn other_tables_run_through_plans_too() {
    let out = common::run("CREATE TABLE pets (name varchar(10), age integer);\nINSERT INTO pets VALUES ('rex', 3);\nINSERT INTO pets VALUES ('tom', 12);\nSELECT name FROM pets WHERE age > 5;\n");
    assert!(out.stdout.ends_with("minipg=>  name \n------\n tom\n(1 row)\n\nminipg=> "), "only tom is older than 5. Got {:?}", out.stdout);
}
`,
  'tests/executor.rs': rs`
// Step 1: the executor returns data. These tests look at the data, with no text involved.
// Updated in p11-01: the executor runs SQL syntax trees, and only knows the users table.
// Updated in p11-02: a row is a Vec<Value>, Rows carries the column names, a duplicate key is
// DbError::UniqueViolation, the executor runs against a Database, which finds tables by name,
// and CREATE TABLE works.
// Updated in p12-01: the executor moved to minipg::exec, and every SELECT runs through a plan.
use minipg::database::Database;
use minipg::error::DbError;
use minipg::exec::{self, QueryResult};
use minipg::sql::ast::Value;
use minipg::sql::parser;
use minipg::table::Row;

/// Parses and runs one statement against the database.
fn run(db: &mut Database, statement: &str) -> Result<QueryResult, DbError> {
    let statement = parser::parse(statement).expect("the test's statement should parse");
    exec::execute(statement, db)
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
fn any_projection_and_any_where_run() {
    let mut db = new_db();
    run(&mut db, "INSERT INTO users VALUES (1, 'alice', 'alice@example.com')").expect("the insert should work");
    run(&mut db, "INSERT INTO users VALUES (2, 'bob', 'bob@example.com')").expect("the insert should work");
    assert_eq!(
        run(&mut db, "SELECT name FROM users WHERE name <> 'alice'").expect("the select should work"),
        QueryResult::Rows { columns: vec!["name".to_string()], rows: vec![vec![Value::Text("bob".to_string())]] },
        "the plan filters the rows and keeps one column"
    );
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
};

// EXPLAINLINES
const EXPLAINLINES = {
  'src/exec/plan.rs': rs`
//! Planning: a SELECT becomes a tree of plan nodes. The plan says what to do;
//! the executors in executor.rs do it.

use crate::catalog::TableDef;
use crate::error::DbError;
use crate::exec::executor::{Executor, Filter, IndexScan, Project, SeqScan};
use crate::sql::ast::{CompareOp, Expr, Projection, Value};
use crate::table::Table;

/// One node of a plan. Filter and Project hold the node they read from.
#[derive(Debug, Clone, PartialEq)]
pub enum Plan {
    /// Read every row of the table.
    SeqScan { table: String },
    /// Find the row whose primary key column equals key, through the index.
    IndexScan { table: String, column: String, key: i32 },
    /// Keep the rows of input that match the predicate.
    Filter { input: Box<Plan>, predicate: Expr },
    /// Keep these columns of each row of input, in this order.
    Project { input: Box<Plan>, columns: Vec<String> },
}

/// The plan for SELECT projection FROM the table WHERE filter.
/// A filter of the form <primary key> = <number> uses the index; any other filter scans.
pub fn plan_select(projection: Projection, def: &TableDef, filter: Option<Expr>) -> Result<Plan, DbError> {
    let table = def.name.clone();
    let plan = match filter {
        None => Plan::SeqScan { table },
        Some(filter) => {
            check_columns(&filter, def)?;
            match key_equals(&filter, def) {
                Some((column, key)) => Plan::IndexScan { table, column, key },
                None => Plan::Filter { input: Box::new(Plan::SeqScan { table }), predicate: filter },
            }
        }
    };
    match projection {
        Projection::All => Ok(plan),
        Projection::Columns(columns) => {
            for column in &columns {
                if def.column(column).is_none() {
                    return Err(DbError::UndefinedColumn(column.clone()));
                }
            }
            Ok(Plan::Project { input: Box::new(plan), columns })
        }
    }
}

/// The names of the columns a plan's rows have.
pub fn columns(plan: &Plan, def: &TableDef) -> Vec<String> {
    match plan {
        Plan::Project { columns, .. } => columns.clone(),
        _ => def.columns.iter().map(|column| column.name.clone()).collect(),
    }
}

/// The executors that carry out a plan: one node for each node of the plan, linked the same way.
pub fn build(plan: &Plan, table: &Table) -> Result<Box<dyn Executor>, DbError> {
    Ok(match plan {
        Plan::SeqScan { .. } => Box::new(SeqScan::new(table)),
        Plan::IndexScan { key, .. } => Box::new(IndexScan::new(*key)),
        Plan::Filter { input, predicate } => Box::new(Filter::new(build(input, table)?, predicate.clone())),
        Plan::Project { input, columns } => {
            let mut positions = Vec::new();
            for column in columns {
                match table.def().column(column) {
                    Some(i) => positions.push(i),
                    None => return Err(DbError::UndefinedColumn(column.clone())),
                }
            }
            Box::new(Project::new(build(input, table)?, positions))
        }
    })
}

/// Every column the condition names must exist, even when there are no rows to test.
fn check_columns(expr: &Expr, def: &TableDef) -> Result<(), DbError> {
    match expr {
        Expr::Column(name) if def.column(name).is_none() => Err(DbError::UndefinedColumn(name.clone())),
        Expr::Column(_) | Expr::Literal(_) => Ok(()),
        Expr::Compare { left, right, .. } | Expr::And(left, right) | Expr::Or(left, right) => {
            check_columns(left, def)?;
            check_columns(right, def)
        }
    }
}

/// The primary key column and the number, if the filter is <primary key> = <number>:
/// the one filter the index can answer.
fn key_equals(filter: &Expr, def: &TableDef) -> Option<(String, i32)> {
    let key = &def.columns[def.primary_key()?].name;
    let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
        return None;
    };
    match (left.as_ref(), right.as_ref()) {
        (Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == key => Some((key.clone(), i32::try_from(*n).ok()?)),
        _ => None,
    }
}

/// The plan as EXPLAIN shows it, one line per item, the way Postgres prints it:
/// the scan first, then its details indented by two spaces. Postgres has no separate
/// Filter and Project nodes; it prints them as the scan's Filter and Output lines.
pub fn explain(plan: &Plan) -> Vec<String> {
    let mut details = Vec::new();
    let mut node = plan;
    loop {
        match node {
            Plan::Project { input, columns } => {
                details.push(format!("  Output: {}", columns.join(", ")));
                node = input;
            }
            Plan::Filter { input, predicate } => {
                details.push(format!("  Filter: {}", show(predicate)));
                node = input;
            }
            Plan::SeqScan { table } => {
                let mut lines = vec![format!("Seq Scan on {table}")];
                lines.extend(details);
                return lines;
            }
            Plan::IndexScan { table, column, key } => {
                let mut lines = vec![format!("Index Scan using {table}_pkey on {table}")];
                lines.extend(details);
                lines.push(format!("  Index Cond: ({column} = {key})"));
                return lines;
            }
        }
    }
}

/// An expression as Postgres prints it in a plan: each comparison, AND and OR in parentheses.
pub fn show(expr: &Expr) -> String {
    match expr {
        Expr::Column(name) => name.clone(),
        Expr::Literal(Value::Integer(n)) => n.to_string(),
        Expr::Literal(Value::Text(text)) => format!("'{}'", text.replace('\'', "''")),
        Expr::Compare { left, op, right } => {
            let op = match op {
                CompareOp::Eq => "=",
                CompareOp::NotEq => "<>",
                CompareOp::Less => "<",
                CompareOp::LessEq => "<=",
                CompareOp::Greater => ">",
                CompareOp::GreaterEq => ">=",
            };
            format!("({} {op} {})", show(left), show(right))
        }
        Expr::And(left, right) => format!("({} AND {})", show(left), show(right)),
        Expr::Or(left, right) => format!("({} OR {})", show(left), show(right)),
    }
}
`,
};
const EXPLAINLINES_TESTS = {
  'tests/exec_explain.rs': rs`
// p12-01 step 10: a plan is described in lines, the way Postgres's EXPLAIN prints it.
use minipg::catalog;
use minipg::exec::plan::{self, Plan};
use minipg::sql::ast::{Expr, Statement};
use minipg::sql::parser;

/// The plan for a SELECT on users.
fn plan_of(sql: &str) -> Plan {
    match parser::parse(sql).expect("the select should parse") {
        Statement::Select { projection, filter, .. } => plan::plan_select(projection, &catalog::users(), filter).expect("plans"),
        other => panic!("expected a select, got {other:?}"),
    }
}

fn condition(text: &str) -> Expr {
    match parser::parse(&format!("SELECT * FROM users WHERE {text}")).expect("the condition should parse") {
        Statement::Select { filter: Some(filter), .. } => filter,
        other => panic!("expected a select with a filter, got {other:?}"),
    }
}

#[test]
fn a_scan_is_one_line() {
    assert_eq!(plan::explain(&plan_of("SELECT * FROM users")), ["Seq Scan on users"], "the node's name and its table");
}

#[test]
fn a_filter_is_printed_under_its_scan() {
    assert_eq!(plan::explain(&plan_of("SELECT * FROM users WHERE id > 1")), ["Seq Scan on users", "  Filter: (id > 1)"], "the filter's line is indented by two spaces");
}

#[test]
fn an_index_scan_names_the_index_and_the_condition() {
    assert_eq!(
        plan::explain(&plan_of("SELECT * FROM users WHERE id = 2")),
        ["Index Scan using users_pkey on users", "  Index Cond: (id = 2)"],
        "Postgres names a primary key's index <table>_pkey"
    );
}

#[test]
fn a_projection_is_the_output_line() {
    assert_eq!(
        plan::explain(&plan_of("SELECT name, id FROM users WHERE id < 5")),
        ["Seq Scan on users", "  Output: name, id", "  Filter: (id < 5)"],
        "like EXPLAIN VERBOSE in Postgres: Output comes before Filter"
    );
}

#[test]
fn expressions_print_with_parentheses() {
    assert_eq!(plan::show(&condition("id > 1 AND name = 'bob'")), "((id > 1) AND (name = 'bob'))", "each comparison and the AND in parentheses");
    assert_eq!(plan::show(&condition("id = 1 OR id = 2 AND id <> 3")), "((id = 1) OR ((id = 2) AND (id <> 3)))", "the tree's shape shows: AND binds tighter");
    assert_eq!(plan::show(&condition("name = 'it''s'")), "(name = 'it''s')", "a quote in text is written twice again");
}
`,
};

// EXPLAIN
const EXPLAIN = {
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
//!   statement   = create | insert | select | explain
//!   explain     = EXPLAIN select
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
    /// statement = create | insert | select | explain
    fn statement(&mut self) -> Result<Statement, DbError> {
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
const EXPLAIN_TESTS = {
  'tests/sql_explain.rs': rs`
// p12-01 step 11: EXPLAIN SELECT shows the plan, in psql's table format, without running it.
mod common;

use minipg::sql::ast::Statement;
use minipg::sql::parser;

#[test]
fn explain_wraps_a_select() {
    let statement = parser::parse("EXPLAIN SELECT * FROM users").expect("EXPLAIN SELECT parses");
    assert!(matches!(&statement, Statement::Explain(inner) if matches!(**inner, Statement::Select { .. })), "Explain holds the Select, got {statement:?}");
    assert!(parser::parse("EXPLAIN INSERT INTO users VALUES (1, 'a', 'b')").is_err(), "minipg explains SELECT only");
}

#[test]
fn explain_prints_the_plan_as_rows() {
    let out = common::run("EXPLAIN SELECT * FROM users WHERE id > 1;\n");
    let expected = concat!(
        "minipg=>      QUERY PLAN     \n",
        "--------------------\n",
        " Seq Scan on users\n",
        "   Filter: (id > 1)\n",
        "(2 rows)\n",
        "\n",
        "minipg=> ",
    );
    assert_eq!(out.stdout, expected, "one column, QUERY PLAN, with one row per line of the plan");
}

#[test]
fn explain_shows_the_index_scan() {
    let out = common::run("EXPLAIN SELECT name FROM users WHERE id = 7;\n");
    assert!(out.stdout.contains(" Index Scan using users_pkey on users\n   Output: name\n   Index Cond: (id = 7)\n(3 rows)\n"), "Got {:?}", out.stdout);
}

#[test]
fn explain_reads_no_rows() {
    let out = common::run("INSERT INTO users VALUES (1, 'a', 'b');\nEXPLAIN SELECT * FROM users;\n\\stats\n");
    assert!(out.stdout.ends_with("hits: 0\nmisses: 1\nevictions: 0\nminipg=> "), "the insert made one page (a miss); EXPLAIN plans but does not run, so it reads no page. Got {:?}", out.stdout);
}

#[test]
fn explain_finds_planning_errors() {
    let out = common::run("EXPLAIN SELECT age FROM users;\nEXPLAIN SELECT * FROM pets;\n");
    assert_eq!(
        out.stdout,
        "minipg=> ERROR:  column \"age\" does not exist\nminipg=> ERROR:  relation \"pets\" does not exist\nminipg=> ",
        "the same errors as the SELECT would give"
    );
}
`,
};

export default {
  goal: "Run any SELECT as a tree of small executors that pull rows one at a time: sequential and index scans, filters on any WHERE, projections of any columns, and EXPLAIN to print the plan like Postgres.",
  sections: [
    {
      type: 'read', id: 'pull', title: 'A query is a tree of nodes',
      blocks: [
        "Here is `SELECT name FROM users WHERE id > 1` as three small machines stacked on each other:",
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="Three nodes stacked: Project (name) on top, Filter (id > 1) in the middle, Seq Scan on users at the bottom, reading pages of the table. The caller asks Project for next. Project asks Filter for next, Filter asks Seq Scan for next. Rows travel back up: Seq Scan gives row 1, Filter drops it and asks again, Seq Scan gives row 2, Filter passes it, Project keeps the name bob">
  <text x="10" y="24" class="lbl">caller: repl</text>
  <path class="arrow" d="M60 32 L60 52"/><text x="70" y="46" class="lbl">next()</text>
  <rect x="10" y="56" width="220" height="40" rx="3" class="box"/><text x="22" y="81" class="mono">Project (name)</text>
  <path class="arrow" d="M60 96 L60 118"/><text x="70" y="112" class="lbl">next()</text>
  <rect x="10" y="122" width="220" height="40" rx="3" class="box"/><text x="22" y="147" class="mono">Filter (id &gt; 1)</text>
  <path class="arrow" d="M60 162 L60 184"/><text x="70" y="178" class="lbl">next()</text>
  <rect x="10" y="188" width="220" height="40" rx="3" class="hot"/><text x="22" y="213" class="mono">Seq Scan on users</text>
  <rect x="10" y="236" width="60" height="18" class="ghost"/><rect x="74" y="236" width="60" height="18" class="ghost"/><text x="142" y="250" class="lbl">pages</text>
  <path class="arrow-o" d="M240 208 L300 208"/>
  <text x="310" y="200" class="mono">[1, alice, ...]</text><text x="470" y="200" class="lbl">id 1: Filter drops it</text>
  <text x="310" y="222" class="mono">[2, bob, ...]</text><text x="470" y="222" class="lbl">id 2: passes</text>
  <path class="arrow-o" d="M240 142 L300 142"/>
  <text x="310" y="147" class="mono">[2, bob, ...]</text>
  <path class="arrow-o" d="M240 76 L300 76"/>
  <text x="310" y="81" class="mono">[bob]</text><text x="470" y="81" class="lbl">one row reaches the caller</text>
</svg>`, caption: 'Calls go down, rows come up, one row per call.' },
        "Each node has one method, `next`. Calling it on the top node returns the next row of the result. To answer, the node calls `next` on the node below it. The scan at the bottom reads the table. Rows flow up one at a time, and no node ever holds the whole table.",
        "This is the **iterator model**, also called the Volcano model after the research system that made it popular. Each node is small and knows one job. A new kind of query is a new way of stacking the same nodes.",
        { code: rs`
trait Node {
    fn next(&mut self) -> Option<i32>;
}

struct Numbers { next: i32, last: i32 }

impl Node for Numbers {
    fn next(&mut self) -> Option<i32> {
        if self.next > self.last {
            return None;
        }
        self.next += 1;
        println!("  scan gives {}", self.next - 1);
        Some(self.next - 1)
    }
}

struct Evens { input: Box<dyn Node> }

impl Node for Evens {
    fn next(&mut self) -> Option<i32> {
        while let Some(n) = self.input.next() {
            if n % 2 == 0 {
                return Some(n);
            }
        }
        None
    }
}

fn main() {
    let mut top = Evens { input: Box::new(Numbers { next: 1, last: 5 }) };
    while let Some(n) = top.next() {
        println!("caller gets {n}");
    }
}`, run: true },
        "`trait Node` lists one method that every node must have, and each `impl Node for ...` block writes it for one type (lesson 1.14). `Box<dyn Node>` holds any type that implements `Node`, so `Evens` can read from any node. `while let Some(n) = ...` repeats as long as `next` returns `Some`.",
        "Run it and read the order of the lines. The caller gets 2 before the scan has made 3. Work happens only when someone asks for a row.",
        { pg: "Every Postgres plan node has an `ExecProcNode` function that returns one tuple (row) per call: `ExecSeqScan`, `ExecIndexScan`, `ExecSort` and so on. `ExecutePlan` in `execMain.c` calls it on the top node in a loop until it gets an empty slot. You are building the same loop." },
        { terms: [
          ['executor', 'A node of a running query. It has a `next` method that returns one row per call.'],
          ['iterator model', 'A query runs by pulling rows one at a time from the top of a tree of executors.'],
        ] },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-order', q: 'In `SELECT name FROM users WHERE id > 1`, which node calls the table\'s cursor?', choices: ['Seq Scan, at the bottom', 'Filter, because it needs the id', 'Project, because it is on top'], answer: 0,
          explain: 'Only the scan touches the table. Filter and Project get their rows from the node below them.' },
        { id: 'q-lazy', q: 'A table has 3 pages. The caller pulls one row from a Seq Scan and stops. How many pages has the scan read?', choices: ['1', '3', '0'], answer: 0,
          explain: 'The first row is on page 0. The scan reads a page only when it needs a row from it.' },
        { id: 'q-filter', q: 'A Filter matches no rows of a 10-row table. What does one call to its `next` do?', choices: ['Pulls all 10 rows from below, then returns None', 'Returns None at once', 'Returns the first row it sees'], answer: 0,
          explain: 'A filter keeps pulling until it finds a match or its input is done. With no match, one call reads the whole input.' },
      ],
    },
    {
      type: 'task', id: 't-exec-dir', kind: 'refactor', title: 'Refactor: a folder for the executor',
      focus: 'src/exec/mod.rs',
      blocks: [
        "The executor is about to grow into several files. Give it a folder, the way `sql/` and `storage/` have one:",
        { table: { head: ['Before', 'After'], rows: [
          ['`src/executor.rs`', '`src/exec/mod.rs`, which declares `pub mod format;`'],
          ['`src/format.rs`', '`src/exec/format.rs`'],
          ['`pub mod executor;` and `pub mod format;` in `lib.rs`', '`pub mod exec;`'],
        ] } },
        "`repl.rs` imports `crate::exec::{self, format}` and calls `exec::execute`. Nothing else changes.",
        { note: "`executor`, `format`, `meta_dt`, `sql_positions` and `sql_values` are replaced. Only their `use` lines change: `minipg::exec` and `minipg::exec::format`.", title: 'Old tests, updated' },
      ],
      newHere: [
        { name: '`src/exec/mod.rs`', what: 'It makes a folder into a module. The file `mod.rs` is the module itself, and other files in the folder become its children (lesson 1.13). `sql/` and `storage/` already do.' },
        { name: '`pub mod format;` inside `exec/mod.rs`', what: 'It declares `exec/format.rs` as a child module of `exec`. Its full path is `crate::exec::format`.' },
        { name: '`use crate::exec::{self, format};`', what: 'This line imports the `exec` module and its child `format`, so `repl.rs` can write `exec::execute` and `format::format_result`.' },
        { name: '`super::`', what: 'It starts a path at the parent module. Inside `exec/format.rs`, `super::QueryResult` means `crate::exec::QueryResult`.' },
      ],
      tests: EXECDIR_TESTS,
      solution: EXECDIR,
      why: [
        { name: 'A folder with `mod.rs`',
          what: '`src/executor.rs` becomes `src/exec/mod.rs`.',
          why: 'The next steps add `executor.rs`, `expr.rs` and `plan.rs` next to it. Rust also accepts `src/exec.rs` beside a folder `src/exec/`. We use `mod.rs` so every folder module in minipg looks the same.' },
        { name: 'The name `exec`',
          what: 'The module is called `exec`, and the old name `executor` goes to a file inside it.',
          why: 'The next step puts the `Executor` trait in `exec/executor.rs`. A folder named `executor` too would give paths like `executor::executor::Executor`.' },
        { name: '`format` moves under `exec`',
          what: '`src/format.rs` becomes `src/exec/format.rs`.',
          why: 'It turns a `QueryResult`, the executor\'s output, into text. It sits next to the type it formats. The executor still never prints, so the two jobs stay in separate files.' },
        { name: '`crate::exec::QueryResult` in `format.rs`',
          what: 'The import uses the full path from the crate root.',
          why: '`super::QueryResult` names the same thing. The full path keeps working if the file moves again, and it reads the same in every file.' },
        { name: 'Old tests change only their `use` lines',
          what: '`minipg::executor` becomes `minipg::exec`, and `minipg::format` becomes `minipg::exec::format`.',
          why: 'A refactor changes the shape of the code and nothing it does. If only paths change in the tests, the behaviour is the same.' },
      ],
      remove: EXECDIR_REMOVE,
      hints: [
        "Move the files with `git mv` or your editor, then fix `lib.rs`. A file named `mod.rs` is the module of its folder.",
        "Inside `format.rs`, `crate::executor::QueryResult` becomes `crate::exec::QueryResult`. `super::QueryResult` works too, since `exec` is its parent.",
        "Run `cargo build`. Every error left is a path in `repl.rs`.",
      ],
    },
    {
      type: 'task', id: 't-seq-scan', kind: 'build', title: 'The executor trait and a sequential scan',
      focus: 'src/exec/executor.rs',
      blocks: [
        "Create `src/exec/executor.rs` (and `pub mod executor;` in `exec/mod.rs`):",
        { code: rs`
pub trait Executor {
    fn next(&mut self, table: &mut Table) -> Result<Option<Row>, DbError>;
}

pub struct SeqScan {
    cursor: Cursor,
}`, file: 'src/exec/executor.rs' },
        "The table is a parameter of `next`, the same way it is for `Cursor::next_row`. A node that held `&mut Table` would lock the table for as long as the tree lives.",
        "`SeqScan::new(table: &Table)` starts a cursor. Its `next` returns the cursor's next row without its `RowId`. Read `tests/exec_seq_scan.rs`: making a scan reads no page, and the first row reads one.",
      ],
      newHere: [
        { name: '`pub trait Executor { fn next(...); }`', what: 'A trait is a list of methods that a type promises to have (lesson 1.14). A method in a trait has no body here. Each type writes the body in an `impl Executor for ...` block.' },
        { name: '`impl Executor for SeqScan`', what: 'Here `SeqScan` keeps the promise and writes its own `next`.' },
        { name: '`Cursor`', what: 'It is the table\'s cursor from lesson 10.1. `table.scan()` makes one at the first row, and `next_row(table)` returns `Result<Option<(RowId, Row)>, DbError>`.' },
        { name: '`Result<Option<Row>, DbError>`', what: 'It has three outcomes: `Ok(Some(row))` is a row, `Ok(None)` means no more rows, and `Err(e)` is a failed read.' },
        { name: '`use minipg::exec::executor::{Executor, SeqScan};` in the tests', what: 'The test imports the trait as well as the type. Rust lets you call a trait\'s method only when the trait is in scope.' },
        { name: '`let fetches = |table: &Table| ...` in the tests', what: 'It is a closure stored in a variable, with its parameter type written out. It also reads `before` from the code around it, as closures can.' },
        { name: '`while ... .is_some() {}` in the tests', what: 'The loop body is empty. The condition does the work, pulling rows until `next` returns `None`.' },
      ],
      tests: SEQSCAN_TESTS,
      solution: SEQSCAN,
      why: [
        { name: 'A trait for the nodes',
          what: 'Every node type is its own struct and implements `Executor`.',
          why: 'Each node keeps its state in its own struct, and a new node is a new struct with no change to the others. An enum of every node with one big `match` in `next` would also work, and would skip the vtable. We chose the trait because the planner will combine nodes freely, like Postgres\'s `ExecProcNode`.' },
        { name: 'The table is a parameter of `next`',
          what: 'Nodes do not store the table. Each call to `next` borrows it.',
          why: 'A node holding `&mut Table` would borrow the table for the whole life of the tree, and its struct would need a lifetime parameter. Passing the table in keeps the borrow to one call, as `Cursor::next_row` already does.' },
        { name: 'Our own `next` method',
          what: 'Rust\'s `Iterator` trait has a `next` method too.',
          why: '`Iterator::next` takes only `&mut self` and returns `Option`. Our `next` needs the table as an argument and can fail, so it does not fit that shape.' },
        { name: '`SeqScan::new(table: &Table)`',
          what: '`SeqScan::new` takes a shared borrow and calls `table.scan()`.',
          why: 'Making the cursor only reads where the table starts, and reads no page. A shared `&Table` says so.' },
        { name: '`Some((_, row)) => Ok(Some(row))`',
          what: 'The pattern takes the tuple apart and drops the `RowId` with `_`.',
          why: 'A plan node passes rows up, and the nodes above have no use for where the row sits on disk.' },
      ],
      hints: [
        "`table.scan()` makes a `Cursor` at the first row. Making it reads nothing.",
        "`next_row` returns `Result<Option<(RowId, Row)>, DbError>`. Use `?` for the error, then match the option.",
        { code: rs`
match self.cursor.next_row(table)? {
    Some((_, row)) => Ok(Some(row)),
    None => Ok(None),
}` },
      ],
    },
    {
      type: 'task', id: 't-index-scan', kind: 'build', title: 'An index scan',
      focus: 'src/exec/executor.rs',
      blocks: [
        "`IndexScan::new(key: i32)` finds the row with that primary key through `table.get`. A key is unique, so the scan gives at most one row, then `None` on every later call.",
        "Read `tests/exec_index_scan.rs`. Finding row 50 of 100 reads one heap page.",
      ],
      newHere: [
        { name: '`done: bool`', what: '`done` remembers whether the scan has already given its answer.' },
        { name: '`table.get(key)`', what: 'It looks the key up through the B-tree index. It returns `Result<Option<Row>, DbError>`.' },
      ],
      tests: INDEXSCAN_TESTS,
      solution: INDEXSCAN,
      why: [
        { name: '`IndexScan::new(key: i32)` takes no table',
          what: 'It stores the key and `done: false`. Nothing is read until `next`.',
          why: 'Every node does its work only when asked for a row. That keeps planning and building free of disk reads.' },
        { name: 'The `done` flag',
          what: 'The first call looks the key up. Every later call returns `Ok(None)`.',
          why: 'A primary key is unique, so there is at most one row. Without the flag, each call would find the same row again, and a loop pulling rows would never end.' },
        { name: '`self.done = true` before the lookup',
          what: 'The flag is set before `table.get` runs.',
          why: 'If the lookup returns an error, the scan still counts as finished. A caller that tries again gets `None` and does not repeat the failing read.' },
        { name: 'Returning `table.get(self.key)` as it is',
          what: 'The lookup already has the type `next` returns.',
          why: 'No conversion is needed, so the method ends with that call.' },
      ],
      hints: [
        "The scan has to remember that it already ran. A `done: bool` field does it.",
        "`table.get(key)` already returns `Result<Option<Row>, DbError>`, the type `next` returns.",
        { code: rs`
if self.done {
    return Ok(None);
}
self.done = true;
table.get(self.key)` },
      ],
    },
    {
      type: 'read', id: 'conditions', title: 'Evaluating a WHERE',
      blocks: [
        "The parser turns `id > 1 AND name <> 'bob'` into a tree. A filter asks one question of that tree for each row: true or false?",
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="The tree of id > 1 AND name <> 'bob': an And node with two Compare children. The left compares Column id with Literal 1 using greater than; the right compares Column name with Literal 'bob' using not equal. For the row [2, alice, ...], id gives 2, 2 > 1 is true; name gives alice, alice <> bob is true; true AND true is true">
  <rect x="250" y="10" width="140" height="36" rx="3" class="hot"/><text x="292" y="33" class="mono">And</text>
  <path class="arrow" d="M290 46 L170 74"/><path class="arrow" d="M350 46 L470 74"/>
  <rect x="80" y="76" width="180" height="36" rx="3" class="box"/><text x="92" y="99" class="mono">Compare &gt;</text>
  <rect x="380" y="76" width="180" height="36" rx="3" class="box"/><text x="392" y="99" class="mono">Compare &lt;&gt;</text>
  <path class="arrow" d="M130 112 L100 136"/><path class="arrow" d="M210 112 L240 136"/>
  <path class="arrow" d="M430 112 L400 136"/><path class="arrow" d="M510 112 L540 136"/>
  <rect x="40" y="138" width="110" height="32" rx="3" class="box"/><text x="50" y="159" class="mono">Column id</text>
  <rect x="190" y="138" width="110" height="32" rx="3" class="box"/><text x="200" y="159" class="mono">Literal 1</text>
  <rect x="330" y="138" width="130" height="32" rx="3" class="box"/><text x="340" y="159" class="mono">Column name</text>
  <rect x="480" y="138" width="130" height="32" rx="3" class="box"/><text x="490" y="159" class="mono">Literal 'bob'</text>
  <text x="10" y="200" class="lbl">row [2, alice, ...]:  id gives 2, and 2 &gt; 1 is true.  name gives alice, and alice &lt;&gt; bob is true.</text>
  <text x="10" y="220" class="lbl">true AND true is true, so the row passes.</text>
</svg>`, caption: 'One recursive function walks the tree for each row.' },
        { list: [
          'A column gives that column\'s value in the row. The table definition says which position holds it.',
          'A literal gives itself.',
          'A comparison gets both values and compares them. AND and OR combine the answers of their two sides.',
        ] },
        "Numbers compare as numbers. Text compares byte by byte, which puts every capital letter before every small one:",
        { code: rs`
fn main() {
    println!("{:?}", "bob".cmp("alice"));
    println!("{:?}", "Zoe".cmp("adam"));
    println!("{}", "Bob" == "bob");
}`, run: true },
        "`cmp` compares two values and returns a `std::cmp::Ordering`: `Less`, `Equal` or `Greater`. `{:?}` prints that answer with its `Debug` format. `Z` is byte 90 and `a` is byte 97, so `\"Zoe\"` comes first.",
        "Text compared with a number is read as a number, so `id = '2'` finds id 2. INSERT already converts values this way with `to_integer`.",
        { pg: "Postgres compares text by the database's collation, so `'Zoe' < 'adam'` depends on the locale. With the `C` collation it compares bytes, like minipg. Postgres also compiles each WHERE into a flat list of steps once per query (`ExecInitExpr`), and `ExecInterpExpr` runs the steps for each row. Walking the tree each time is slower but shorter to write." },
      ],
    },
    {
      type: 'task', id: 't-eval', kind: 'build', title: 'Evaluate a condition on a row',
      focus: 'src/exec/expr.rs',
      blocks: [
        "Create `src/exec/expr.rs`:",
        { code: rs`
pub fn matches(expr: &Expr, row: &Row, def: &TableDef) -> Result<bool, DbError>
pub fn value(expr: &Expr, row: &Row, def: &TableDef) -> Result<Value, DbError>`, file: 'src/exec/expr.rs' },
        { table: { head: ['Case', 'Result'], rows: [
          ['`And`, `Or`', 'both sides with `&&` and `||`'],
          ['`Compare`', 'the two values compared, then the operator applied to the answer'],
          ['a column the table does not have', '`UndefinedColumn(name)`: `column "age" does not exist`'],
          ['`WHERE id` (a value where a condition belongs)', '`DatatypeMismatch(message)`: `argument of WHERE must be type boolean, not type integer`'],
          ['a quoted number that is not a number, like `id = \'x\'`', '`InvalidInteger`, from `to_integer`'],
        ] } },
        "Add the two errors to `DbError`. Read `tests/exec_expr.rs`.",
      ],
      newHere: [
        { name: '`src/exec/expr.rs` and `pub mod expr;`', what: 'This new child module of `exec` evaluates conditions.' },
        { name: '`std::cmp::Ordering`', what: 'It is an enum with three values: `Less`, `Equal` and `Greater`. It answers "how does a compare to b?"' },
        { name: '`a.cmp(&b)`', what: '`2.cmp(&5)` is `Less`. `cmp` compares two numbers or two strings and returns an `Ordering`.' },
        { name: '`&&` and `||`', what: 'They are logical AND and OR on `bool`s. They stop early, so `false && x` and `true || x` never evaluate `x`.' },
        { name: '`UndefinedColumn` and `DatatypeMismatch`', what: 'Both are new `DbError` variants. `UndefinedColumn(name)` prints `column "age" does not exist`. `DatatypeMismatch` holds its message.' },
        { name: '`panic!(...)` in the tests', what: 'It stops the test with a message. The test helpers use it when a parsed statement has the wrong shape.' },
        { name: '`for (text, expected) in [(..., ...), ...]` in the tests', what: 'The loop takes each pair of an array apart into two variables.' },
      ],
      tests: EVAL_TESTS,
      solution: EVAL,
      why: [
        { name: 'Two functions: `matches` and `value`',
          what: '`matches` answers true or false for a condition. `value` gives the value of a column or a literal.',
          why: 'SQL has the same split: `id > 1` is a condition, and `id` and `1` are values. Each function returns one kind of answer.' },
        { name: '`matches` calls itself for `And` and `Or`',
          what: 'Each side is a smaller condition, so `matches` evaluates it the same way.',
          why: 'The condition is a tree, and a recursive function follows its shape. `left` is a `&Box<Expr>`, and Rust turns it into the `&Expr` the call needs.' },
        { name: '`&&` stops early',
          what: '`matches(left, ...)? && matches(right, ...)?` skips the right side when the left side is false.',
          why: 'It saves work for each row. The cost is that an error on the right, such as `InvalidInteger` from `id = \'x\'`, goes unseen when the left is false. An unknown column cannot hide this way, because the planner in step 8 checks every name first.' },
        { name: 'One `compare` that returns an `Ordering`',
          what: 'Every pair of values becomes `Less`, `Equal` or `Greater`. Then each operator is one test on that answer.',
          why: 'Six operators times four pairs of value types would be 24 arms. Comparing once and testing the `Ordering` needs 4 arms plus 6 short lines. `<=` is `ordering != Ordering::Greater`.',
          blocks: [{ code: rs`
CompareOp::Less => ordering == Ordering::Less,
CompareOp::LessEq => ordering != Ordering::Greater,` }] },
        { name: 'Text against a number is read as a number',
          what: '`integer(right)?` converts the text with `to_integer`, and the two numbers compare.',
          why: 'Postgres reads `id = \'2\'` as `id = 2`, and INSERT already uses the same rule. Text that is not a number gives `InvalidInteger`.' },
        { name: '`super::to_integer`',
          what: 'It calls the private `to_integer` in `exec/mod.rs` from the child module `expr`.',
          why: 'Rust lets a child module use its parent\'s private items. The rule stays in one place and out of the public API.' },
        { name: '`value` returns an owned `Value`',
          what: '`value` clones the column\'s value out of the row.',
          why: 'A clone of a text value copies its bytes, once per comparison per row. Returning `&Value` would need lifetimes tied to both the expression and the row, since literals come from one and columns from the other. We keep the simpler version.' },
        { name: '`row[i]` can index safely',
          what: 'The position comes from `def.column(name)`.',
          why: 'Rows come from `decode` with the same definition, so every row has one value per column, and `i` is inside.' },
        { name: 'A column alone in a WHERE is an error',
          what: '`WHERE id` returns `DatatypeMismatch` with the type name in the message.',
          why: 'Postgres refuses it with this message, because a WHERE needs a boolean. minipg has no boolean values, so a value there is always wrong.' },
      ],
      hints: [
        "`matches` calls itself for `And` and `Or`. `Ok(matches(left, row, def)? && matches(right, row, def)?)` reads both sides.",
        "`i64` and `String` both have `cmp`, which returns `std::cmp::Ordering`: `Less`, `Equal` or `Greater`. A private `fn compare(left: &Value, right: &Value) -> Result<Ordering, DbError>` turns every pair into one answer.",
        { code: rs`
(Value::Integer(a), Value::Text(_)) => Ok(a.cmp(&(super::to_integer(right)? as i64))),` },
        "Then each operator is a test on the ordering. `<=` is `ordering != Ordering::Greater`.",
        "`to_integer` is private in `exec/mod.rs`. A child module can still call it as `super::to_integer`.",
      ],
    },
    {
      type: 'read', id: 'boxes', title: 'Nodes that hold nodes',
      blocks: [
        "A filter reads from the node below it. That node can be a scan, an index scan, or another filter, and each is a different type. A field of type `Box<dyn Executor>` holds any of them:",
        { code: rs`
pub struct Filter {
    input: Box<dyn Executor>,
    predicate: Expr,
}` },
        "Lesson 1.14 showed `dyn` with shapes. A call to `self.input.next(table)` looks up the right `next` at run time, through the box.",
        { code: rs`
trait Node {
    fn next(&mut self) -> Option<i32>;
}

struct Scan;
impl Node for Scan {
    fn next(&mut self) -> Option<i32> { None }
}

fn main() {
    println!("&Scan:         {} bytes", std::mem::size_of::<&Scan>());
    println!("Box<Scan>:     {} bytes", std::mem::size_of::<Box<Scan>>());
    println!("Box<dyn Node>: {} bytes", std::mem::size_of::<Box<dyn Node>>());
}`, run: true },
        "`struct Scan;` is a struct with no fields, so it takes no memory. `std::mem::size_of::<T>()` gives the size of the type `T` in bytes, and `::<...>` is how you name that type in the call.",
        { mem: "A `Box<dyn Executor>` is two pointers, 16 bytes: one to the node on the heap and one to its **vtable**, a table of the type's functions. Each `next` call follows the vtable pointer, one extra memory read per row per node. A plan of four nodes is four small heap allocations, made once per query." },
        { pg: "Postgres does the same in C. Each node's state struct starts with a `PlanState` that holds an `ExecProcNode` function pointer, and `ExecProcNode(node)` calls through it. Postgres has no separate Filter or Project nodes for a scan: the scan node checks its `qual` and builds its output row itself, which saves one call per row." },
      ],
    },
    {
      type: 'task', id: 't-filter', kind: 'build', title: 'A filter node',
      focus: 'src/exec/executor.rs',
      blocks: [
        "`Filter::new(input: Box<dyn Executor>, predicate: Expr)`. Its `next` pulls rows from the input until one matches, and returns it. When the input is done, the filter is done.",
        "Read `tests/exec_filter.rs`. A filter pulls only as many rows as it needs, so the first match on page 0 reads one page.",
      ],
      newHere: [
        { name: '`Box<dyn Executor>`', what: 'It is a box on the heap that holds any type implementing `Executor` (lesson 1.14). The type is chosen at run time.' },
        { name: '`use crate::exec::expr;`', what: 'It lets the filter call `expr::matches` from the last step.' },
        { name: '`fn all(node: &mut dyn Executor, ...)` in the tests', what: '`all` takes a mutable borrow of any executor. `&mut dyn Executor` is like `Box<dyn Executor>` without the ownership, so it points at a node that lives somewhere else.' },
      ],
      tests: FILTER_TESTS,
      solution: FILTER,
      why: [
        { name: '`input: Box<dyn Executor>`',
          what: 'The filter holds the node below it, whatever its type.',
          why: 'The planner chooses that node at run time: a scan, an index scan, or another filter. A generic `Filter<E: Executor>` would fix the type at compile time, so `Filter<SeqScan>` and `Filter<IndexScan>` would be different types. The box costs 16 bytes and one vtable lookup per call.' },
        { name: '`predicate: Expr` is owned',
          what: 'The filter keeps its own condition tree.',
          why: 'It needs the condition on every call, for as long as it lives. Owning it means no lifetime ties the filter to the statement.' },
        { name: '`while let Some(row) = self.input.next(table)?`',
          what: 'The loop pulls rows until the input returns `None`, and `?` returns any error.',
          why: 'A filter must skip rows that fail the condition, so one call to `next` may pull many rows. It returns the first match at once, so it never pulls more than it needs.' },
        { name: '`table.def()` on each row',
          what: 'The definition is read from the table inside the loop.',
          why: '`self.input.next(table)` borrows the table mutably only for that call. After it returns, the table can be borrowed again to read its definition.' },
      ],
      hints: [
        "`while let Some(row) = self.input.next(table)? { ... }` loops until the input returns `None`.",
        "The table's definition is `table.def()`. Pass it to `expr::matches` with the row.",
        { code: rs`
while let Some(row) = self.input.next(table)? {
    if expr::matches(&self.predicate, &row, table.def())? {
        return Ok(Some(row));
    }
}
Ok(None)` },
      ],
    },
    {
      type: 'task', id: 't-project', kind: 'build', title: 'A projection node',
      focus: 'src/exec/executor.rs',
      blocks: [
        "`Project::new(input: Box<dyn Executor>, columns: Vec<usize>)` keeps some columns of each row, in the given order. `vec![2, 0]` turns `[1, alice, alice@example.com]` into `[alice@example.com, 1]`.",
        "Read `tests/exec_project.rs`. It stacks a projection on an index scan too.",
      ],
      newHere: [
        { name: '`columns: Vec<usize>`', what: '`vec![2, 0]` means "column 2, then column 0". It lists the positions to keep, in the order to show them.' },
        { name: '`let Some(row) = ... else { return Ok(None); };`', what: 'This `let ... else` (lesson 11.1) takes the row out of the `Some`, or leaves the function on `None`.' },
        { name: '`|&i|`', what: 'It writes a closure parameter as a pattern. `iter()` gives `&usize`, and `&i` copies the number out, so `i` is a plain `usize`.' },
      ],
      tests: PROJECT_TESTS,
      solution: PROJECT,
      why: [
        { name: 'Positions in the node',
          what: '`Project` holds `Vec<usize>` indexes.',
          why: 'Names are turned into positions once, when the node is built. Each row then needs one index per column, with no name search per row.' },
        { name: '`let ... else` to stop early',
          what: 'When the input is done, the projection is done.',
          why: 'It handles the empty case in one line and leaves the main line, the projection, unindented.' },
        { name: '`row[i].clone()` for each column',
          what: 'The new row is built from copies of the chosen values.',
          why: 'A query can name a column twice, as in `SELECT id, id`. Moving values out of the old row would fail the second time. Cloning works for every list of columns, and the old row is dropped right after.' },
        { name: '`.collect()` builds the row',
          what: 'The mapped values become a `Vec<Value>`, which is a `Row`.',
          why: 'The return type `Option<Row>` tells `collect` what to build.' },
      ],
      hints: [
        "`let Some(row) = self.input.next(table)? else { return Ok(None); };` gets the row or stops.",
        "Map each position to a clone of that value: `self.columns.iter().map(|&i| row[i].clone()).collect()`.",
        "`|&i|` takes the `&usize` that `iter()` gives and copies the number out, so `row[i]` gets a plain `usize`.",
      ],
    },
    {
      type: 'read', id: 'plans', title: 'Plans and EXPLAIN',
      blocks: [
        "The **planner** decides which nodes a SELECT gets. It writes its answer as a **plan**: a tree that says what to do, without any rows or cursors in it.",
        { table: { head: ['Query', 'Plan'], rows: [
          ['`SELECT * FROM users`', 'SeqScan'],
          ['`SELECT * FROM users WHERE id > 1`', 'Filter over SeqScan'],
          ['`SELECT * FROM users WHERE id = 7`', 'IndexScan with key 7'],
          ['`SELECT name FROM users WHERE name = \'bob\'`', 'Project over Filter over SeqScan'],
        ] } },
        "The plan is an enum, so it can be compared in tests and printed. Building turns each plan node into its executor:",
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Three stages. SQL text goes to the parser and becomes a Statement. plan_select turns the Statement into a Plan enum tree. build turns the Plan into a tree of Box dyn Executor. The repl pulls rows from the top executor. EXPLAIN stops after the plan and prints it">
  <rect x="10" y="40" width="120" height="44" rx="3" class="box"/><text x="22" y="67" class="mono">Statement</text>
  <path class="arrow" d="M130 62 L190 62"/><text x="134" y="52" class="lbl">plan_select</text>
  <rect x="190" y="40" width="140" height="44" rx="3" class="hot"/><text x="202" y="67" class="mono">Plan (enum)</text>
  <path class="arrow" d="M330 62 L390 62"/><text x="346" y="52" class="lbl">build</text>
  <rect x="390" y="40" width="160" height="44" rx="3" class="box"/><text x="398" y="67" class="mono">Box&lt;dyn Executor&gt;</text>
  <path class="arrow" d="M550 62 L600 62"/><text x="560" y="52" class="lbl">next</text><text x="604" y="67" class="mono">rows</text>
  <path class="arrow-o" d="M260 84 L260 124"/>
  <rect x="190" y="126" width="140" height="34" rx="3" class="ok"/><text x="202" y="148" class="mono">EXPLAIN lines</text>
  <text x="360" y="148" class="lbl">EXPLAIN reads no rows</text>
</svg>`, caption: 'Planning decides, building makes the nodes, pulling runs them.' },
        "minipg's planner has one rule: a filter of the form `<primary key> = <number>` uses the index, and any other filter scans. Postgres instead estimates the cost of each choice from statistics and keeps the cheapest.",
        "`EXPLAIN` prints the plan without running it. minipg prints it the way Postgres does, as a one-column result:",
        { terminal: "minipg=> EXPLAIN SELECT name FROM users WHERE id = 7;\n              QUERY PLAN              \n--------------------------------------\n Index Scan using users_pkey on users\n   Output: name\n   Index Cond: (id = 7)\n(3 rows)\n" },
        { list: [
          'A scan is the first line. Postgres names an index by its table: `users_pkey`.',
          'Filter and Project fold into their scan as indented `Filter:` and `Output:` lines, because Postgres has no separate nodes for them.',
          'Each comparison, AND and OR is printed in parentheses: `((id > 1) AND (name = \'bob\'))`. The parentheses show the shape of the tree.',
        ] },
        { pg: "Postgres prints a cost estimate on each node, like `(cost=0.00..1.04 rows=1 width=36)`, and shows `Output:` only with `EXPLAIN VERBOSE`. `EXPLAIN ANALYZE` runs the query and adds the real times and row counts. Try both on your users table in psql." },
      ],
    },
    {
      type: 'task', id: 't-plan', kind: 'build', title: 'Plan a SELECT',
      focus: 'src/exec/plan.rs',
      blocks: [
        "Create `src/exec/plan.rs` with the plan enum:",
        { code: rs`
#[derive(Debug, Clone, PartialEq)]
pub enum Plan {
    SeqScan { table: String },
    IndexScan { table: String, column: String, key: i32 },
    Filter { input: Box<Plan>, predicate: Expr },
    Project { input: Box<Plan>, columns: Vec<String> },
}

pub fn plan_select(projection: Projection, def: &TableDef, filter: Option<Expr>) -> Result<Plan, DbError>`, file: 'src/exec/plan.rs' },
        { list: [
          'No filter: `SeqScan`.',
          'A filter of the form `<primary key column> = <integer literal>`: `IndexScan`. A table without a primary key never gets one.',
          'Any other filter: `Filter` over `SeqScan`.',
          'A list of columns is still `FeatureNotSupported`. The next step adds `Project`.',
        ] },
        "The executor keeps running SELECT the old way for now. Read `tests/exec_plan.rs`.",
      ],
      newHere: [
        { name: '`enum Plan` with `Box<Plan>`', what: 'It is an enum whose variants hold other plans. A type cannot hold itself directly, or its size would never end. So the inner plan sits in a `Box`, like `Expr` (lesson 11.1).' },
        { name: '`Projection`', what: 'It is the parser\'s enum from lesson 11.1: `All` for `*`, or `Columns(names)` for a list.' },
        { name: '`Option<(String, i32)>`', what: 'It holds nothing, or a column name and a key.' },
        { name: 'A match guard: `... if column == key =>`', what: 'It adds an `if` to a pattern. The arm runs only if the pattern matches and the `if` holds.' },
        { name: '`left.as_ref()`', what: 'It turns a `&Box<Expr>` into a `&Expr`, so a pattern can see inside (lesson 11.1).' },
        { name: '`let Plan::Filter { input, .. } = plan else { panic!(...) };` in the tests', what: 'This `let ... else` takes `input` out of a `Filter`, or stops the test with a message.' },
      ],
      tests: PLAN_TESTS,
      solution: PLAN,
      why: [
        { name: 'A plan separate from the executors',
          what: '`Plan` is plain data that says what to do. It holds no cursor and reads no row.',
          why: 'Data can be compared with `assert_eq!`, printed by EXPLAIN, and checked without a table, and executors with running state cannot. Postgres has the same split: a `Plan` tree, then a `PlanState` tree.' },
        { name: '`#[derive(Debug, Clone, PartialEq)]` on `Plan`',
          what: 'The plan can be printed, copied and compared.',
          why: 'Tests compare whole plans with `assert_eq!`, which needs `PartialEq` and `Debug`. This works because `Expr` derives the same traits.' },
        { name: '`table: String` in each scan',
          what: 'The scan nodes keep the table\'s name.',
          why: 'EXPLAIN prints it. An owned name means the plan does not borrow the definition and can outlive it.' },
        { name: '`plan_select` takes `filter: Option<Expr>` by value',
          what: 'The caller gives the expression away to the planner.',
          why: 'The filter moves into `Plan::Filter` with no copy. The definition is only read, so it comes in as `&TableDef`.' },
        { name: '`key_equals` with `?` and `let ... else`',
          what: '`def.primary_key()?` returns `None` for a table without a key. The `let ... else` returns `None` unless the filter is an `=` comparison.',
          why: 'Each line rules out one case and returns early. Then the guard checks that the column is the key, and `i32::try_from(*n).ok()?` gives up on a number too big for the index.' },
        { name: 'A literal too big for `i32` scans',
          what: '`WHERE id = 3000000000` gets a `Filter` over a `SeqScan`.',
          why: 'The B-tree holds `i32` keys, so the index cannot look that number up. The filter compares as `i64` and finds no row, which is the right answer.' },
        { name: 'Only `<key> = <number>` uses the index',
          what: '`7 = id`, or `id = 7 AND name = \'bob\'`, become a filter.',
          why: 'One shape keeps the planner short. Postgres recognizes many more shapes and picks by estimated cost. This rule is a simplification for learning.' },
      ],
      hints: [
        "The old `id_equals` in `exec/mod.rs` already recognizes `id = <number>`. Copy it into a `key_equals(filter, def) -> Option<(String, i32)>` that uses the primary key's name instead of `\"id\"`.",
        { code: rs`
let key = &def.columns[def.primary_key()?].name;
let Expr::Compare { left, op: CompareOp::Eq, right } = filter else {
    return None;
};` },
        "A match guard compares the column with the key: `(Expr::Column(column), Expr::Literal(Value::Integer(n))) if column == key => ...`.",
        "`Box::new(Plan::SeqScan { table })` makes the input of a `Filter`.",
      ],
    },
    {
      type: 'task', id: 't-plan-columns', kind: 'build', title: 'Columns in the plan',
      focus: 'src/exec/plan.rs',
      blocks: [
        { list: [
          'A list of columns puts `Project` on top of the plan. An unknown name is `UndefinedColumn`.',
          'Every column the filter names must exist too. Check it while planning, so an empty table still gives the error.',
          '`columns(plan, def) -> Vec<String>`: the names of the plan\'s result columns. A `Project` has its own list, and any other plan has all the table\'s columns.',
        ] },
        "Read `tests/exec_plan_columns.rs`.",
      ],
      newHere: [
        { name: '`Expr::Compare { left, right, .. } | Expr::And(left, right) | Expr::Or(left, right)`', what: 'It is an **or-pattern**, one arm that matches any of three variants. It works because all three bind `left` and `right` with the same type, `Box<Expr>`.' },
        { name: '`Expr::Column(name) if def.column(name).is_none() =>`', what: 'This arm has a guard. It matches a column only when the table has no column with that name.' },
        { name: '`**input` in the tests', what: '`input` is a `&Box<Plan>`. The first `*` goes through the reference to the `Box`, and the second goes through the `Box` to the `Plan`.' },
      ],
      tests: PLANCOLS_TESTS,
      solution: PLANCOLS,
      why: [
        { name: 'Column names are checked while planning',
          what: '`check_columns` walks the whole filter before any node is built.',
          why: 'An empty table would never call `value` on a row, so a bad name would pass with no error. Postgres also finds unknown columns before running anything.' },
        { name: 'The guard arm comes first',
          what: '`Expr::Column(name) if ...` sits above `Expr::Column(_) | Expr::Literal(_) => Ok(())`.',
          why: 'Arms are tried top to bottom. A bad column must hit the error arm before the general arm accepts every column.' },
        { name: 'One or-pattern for three variants',
          what: '`Compare`, `And` and `Or` share one arm that checks both sides.',
          why: 'For this check they are all "two sides to walk". `..` in `Compare` skips the operator, which does not matter here.' },
        { name: '`for column in &columns`, then `columns` moves',
          what: 'The loop borrows the names to check them. Afterwards the vector moves into `Plan::Project`.',
          why: 'The borrow ends with the loop, so the move after it is allowed. No copy of the names is made.' },
        { name: '`columns(plan, def)` looks at the top only',
          what: 'A `Project` gives its own names. Every other plan gives all the table\'s columns.',
          why: 'The planner puts `Project` only at the top, so the top node decides the result\'s columns. `_` covers the other three kinds.' },
      ],
      hints: [
        "A recursive `check_columns(expr, def) -> Result<(), DbError>` walks the filter. It returns an error at a `Column` the table does not have.",
        { code: rs`
Expr::Column(name) if def.column(name).is_none() => Err(DbError::UndefinedColumn(name.clone())),
Expr::Column(_) | Expr::Literal(_) => Ok(()),
Expr::Compare { left, right, .. } | Expr::And(left, right) | Expr::Or(left, right) => {
    check_columns(left, def)?;
    check_columns(right, def)
}` },
        "One `|` pattern can match three variants when each binds the same names with the same types. Here `left` and `right` are `Box<Expr>` in all three.",
        "In `columns`, `Plan::Project { columns, .. } => columns.clone()`, and `_` covers the rest.",
      ],
    },
    {
      type: 'task', id: 't-run', kind: 'build', title: 'Run every SELECT through a plan',
      focus: 'src/exec/plan.rs',
      tryInput: "INSERT INTO users VALUES (1, 'alice', 'alice@example.com');\nINSERT INTO users VALUES (2, 'bob', 'bob@example.com');\nINSERT INTO users VALUES (3, 'carol', 'carol@example.com');\nSELECT email, id FROM users WHERE id > 1 AND name <> 'bob';\nSELECT age FROM users;\n\\q\n",
      blocks: [
        "Join the pieces. `build(plan, table) -> Result<Box<dyn Executor>, DbError>` makes one executor for each plan node, linked the same way. A `Project` turns its column names into positions here.",
        "The SELECT arm of `execute` becomes: plan, get the column names, build, then pull rows from the root until it returns `None`. Delete `id_equals`.",
        { note: "`tests/executor.rs` is replaced: `SELECT name ... WHERE name <> 'alice'` used to be `FeatureNotSupported` and now returns rows.", title: 'Old test, updated' },
        "Read `tests/exec_select.rs`, then try any SELECT in the Run tab.",
      ],
      newHere: [
        { name: '`fn build(plan: &Plan, table: &Table) -> Result<Box<dyn Executor>, DbError>`', what: '`build` turns a plan into executors and returns the top one in a box.' },
        { name: '`root.next(table)`', what: 'It calls `next` on the top executor. The call goes through the box to the node inside.' },
      ],
      tests: RUN_TESTS,
      solution: RUN,
      why: [
        { name: '`build` mirrors the plan',
          what: 'It makes one executor per plan node and calls itself for `input`.',
          why: 'The executor tree has the same shape as the plan, so a recursive function builds it the same way `matches` and `check_columns` walk an expression.' },
        { name: '`Ok(match plan { ... })` with `Box::new(...)` in each arm',
          what: 'Each arm makes a box of its own node type.',
          why: 'The return type says `Box<dyn Executor>`, so Rust turns each `Box<SeqScan>`, `Box<Filter>` and so on into that type. Wrapping the whole `match` in `Ok` saves writing it in every arm.' },
        { name: '`predicate.clone()`',
          what: 'The filter node gets its own copy of the condition.',
          why: '`build` borrows the plan, so it cannot move the condition out. The copy happens once per query, which is cheap next to reading rows.' },
        { name: 'Names become positions in `build`',
          what: '`Project` looks up each column with `table.def().column(column)`.',
          why: 'The planner already checked the names, so the `None` arm should never run. It returns `UndefinedColumn` anyway, because library code in minipg never panics on bad input.' },
        { name: '`&Table` for `build`, `&mut Table` for the loop',
          what: '`build` borrows the table to read it, and the borrow ends when `build` returns. The loop then borrows it mutably for each `next`.',
          why: 'Rust allows the two borrows because they do not overlap in time. This is why the executors do not store the table.' },
        { name: 'The column names come before `build`',
          what: '`plan::columns(&plan, table.def())` runs first.',
          why: 'It only reads the plan and the definition. Doing it before the loop means no borrow of the table is open while rows are pulled.' },
        { name: 'All rows still go into a `Vec`',
          what: 'The loop collects every row before returning `Rows`.',
          why: 'psql\'s aligned table needs every value\'s width before it prints the first line, so all rows must be known. The pull model still saves work inside the tree, where a filter or an index scan reads only what it needs.' },
        { name: '`id_equals` is deleted',
          what: 'The planner\'s `key_equals` does its job for any primary key.',
          why: 'Two functions for one rule could drift apart.' },
      ],
      hints: [
        "`build` calls itself for the input of `Filter` and `Project`: `Box::new(Filter::new(build(input, table)?, predicate.clone()))`.",
        "`build` takes `&Table`, since `SeqScan::new` only reads where the table starts. The pull loop then needs `&mut Table`, after `build` has returned.",
        { code: rs`
let mut root = plan::build(&plan, table)?;
let mut rows = Vec::new();
while let Some(row) = root.next(table)? {
    rows.push(row);
}` },
        "Get the column names before you build: `plan::columns(&plan, table.def())`.",
      ],
    },
    {
      type: 'task', id: 't-explain-lines', kind: 'build', title: 'Describe a plan in lines',
      focus: 'src/exec/plan.rs',
      blocks: [
        { code: rs`
pub fn explain(plan: &Plan) -> Vec<String>
pub fn show(expr: &Expr) -> String`, file: 'src/exec/plan.rs' },
        { table: { head: ['Plan', 'Lines'], rows: [
          ['SeqScan', '`Seq Scan on users`'],
          ['IndexScan', '`Index Scan using users_pkey on users`, then `  Index Cond: (id = 7)` last'],
          ['Filter over a scan', '`  Filter: (id > 1)` under the scan line'],
          ['Project over a plan', '`  Output: email, id` under the scan line'],
        ] } },
        "`show` prints an expression: a column by name, a number as digits, text in single quotes with each quote written twice, and every comparison, AND and OR in parentheses. Read `tests/exec_explain.rs`.",
      ],
      newHere: [
        { name: '`loop { ... }`', what: 'It is a loop with no condition. It runs until a `break` or `return` in it.' },
        { name: '`columns.join(", ")`', what: 'It joins strings into one, with `", "` between them.' },
        { name: '`text.replace(\'\\\'\', "\'\'")`', what: '`replace` returns a new string with every match swapped. Here each single quote becomes two quotes.' },
        { name: '`lines.extend(details)`', what: 'It moves each item of `details` to the end of `lines`.' },
      ],
      tests: EXPLAINLINES_TESTS,
      solution: EXPLAINLINES,
      why: [
        { name: 'A loop walking down the plan',
          what: '`node` starts at the top and moves to `input` at each `Project` or `Filter`, collecting their lines.',
          why: 'Postgres prints the scan first, but the walk down finds the details first. The loop collects them, then puts the scan line in front when it reaches the bottom. A recursive version would need to pass the details down.' },
        { name: '`node = input`',
          what: '`node` is a `&Plan` and `input` is a `&Box<Plan>`. Rust turns `&Box<Plan>` into `&Plan` when the types need it.',
          why: 'This is called **deref coercion**. A reference to a box can stand where a reference to its contents is expected.' },
        { name: 'The order of the detail lines',
          what: '`Output:` comes before `Filter:`, and `Index Cond:` comes last.',
          why: 'This is the order Postgres prints them. `Project` sits above `Filter` in the plan, so walking down meets it first.' },
        { name: '`{table}_pkey` in the index line',
          what: 'The index is named after its table.',
          why: 'Postgres names a primary key\'s index `<table>_pkey`. minipg has no index names of its own, so it prints the same name.' },
        { name: '`show` puts every comparison in parentheses',
          what: 'It prints `(id > 1)` and `((id > 1) AND (name = \'bob\'))`.',
          why: 'Postgres prints conditions this way. The parentheses show the tree\'s shape, so nobody needs operator precedence.' },
        { name: 'Quotes doubled in text',
          what: '`it\'s` prints as `\'it\'\'s\'`.',
          why: 'In SQL, a quote inside a quoted string is written twice. The printed condition is valid SQL you could paste back.' },
        { name: '`let op = match op { ... }`',
          what: 'The new `op`, a `&str`, hides the old `op`, a `&CompareOp`, for the rest of the arm. This is called **shadowing**.',
          why: 'Inside the arm only the symbol is needed, so reusing the name avoids a second name for the same idea.' },
      ],
      hints: [
        "Walk down the plan with a loop. Collect the detail lines of `Project` and `Filter` as you pass them, and print the scan line when you reach the scan.",
        { code: rs`
let mut details = Vec::new();
let mut node = plan;
loop {
    match node {
        Plan::Filter { input, predicate } => {
            details.push(format!("  Filter: {}", show(predicate)));
            node = input;
        }
        // Project the same way; the two scans build the lines and return
    }
}` },
        "`node = input` works although `input` is a `&Box<Plan>`: Rust turns `&Box<Plan>` into `&Plan` for you when the types need it.",
        "`text.replace('\\'', \"''\")` writes each quote twice, the way SQL does in a literal.",
      ],
    },
    {
      type: 'task', id: 't-explain', kind: 'build', title: 'EXPLAIN in SQL',
      focus: 'src/sql/parser.rs',
      tryInput: "EXPLAIN SELECT * FROM users;\nEXPLAIN SELECT name FROM users WHERE id = 7;\nEXPLAIN SELECT email FROM users WHERE id > 1 AND name = 'bob';\n\\q\n",
      blocks: [
        { list: [
          '`Statement::Explain(Box<Statement>)` in the syntax tree. The grammar gains `explain = EXPLAIN select`.',
          'The executor plans the SELECT and returns `Rows` with one column, `QUERY PLAN`, and one text row per line. It builds no executors and reads no rows.',
          'Any other statement inside EXPLAIN is a parse error.',
        ] },
        "Read `tests/sql_explain.rs`, then compare with psql's output for the same query.",
      ],
      newHere: [
        { name: '`Statement::Explain(Box<Statement>)`', what: 'It is a statement that holds another one. The inner one is boxed, for the reason `Plan::Filter` boxes its input.' },
        { name: '`eat_word` and `expect_word`', what: 'Both are parser helpers of lesson 11.1. `eat_word("explain")` takes the word if it is next and returns `true`. `expect_word("select")` takes the word or gives a syntax error.' },
        { name: '`*statement`', what: '`*` on a `Box` moves the value out of the box. The box itself is freed.' },
        { name: '`.into_iter().map(...).collect()`', what: '`into_iter()` walks a `Vec` and gives away each item, so the closure owns each line.' },
      ],
      tests: EXPLAIN_TESTS,
      solution: EXPLAIN,
      why: [
        { name: 'The parser accepts only `EXPLAIN SELECT`',
          what: 'After `explain`, the parser requires `select` and calls the `select` rule.',
          why: '`EXPLAIN INSERT` becomes a syntax error at once, so the parser never reaches the executor\'s `else` arm, `minipg can only EXPLAIN a SELECT`. The arm exists because `Box<Statement>` allows any statement, and the `let ... else` needs a way out.' },
        { name: '`let Statement::Select { ... } = *statement else`',
          what: 'The statement moves out of its box, and the pattern takes its fields by value.',
          why: '`projection` and `filter` move straight into `plan_select` with no clone.' },
        { name: 'EXPLAIN plans without building',
          what: 'The arm calls `plan_select` and `explain`, and never `build` or `next`.',
          why: 'EXPLAIN shows what would happen without doing it, so it reads no page. The `\\stats` test checks that. It still calls `table_mut`, which gives the unknown-table error and the definition the planner needs.' },
        { name: '`into_iter()` on the lines',
          what: 'Each line moves into a `Value::Text` row.',
          why: 'The lines are not needed afterwards, so they move without copying. `iter()` would give references and force a `clone()` of each line.' },
        { name: 'A one-column `Rows` result',
          what: 'The result is `Rows` with the column `QUERY PLAN` and one row per line.',
          why: '`format_rows` prints it like psql prints Postgres\'s EXPLAIN, so no new result type or format code is needed.' },
      ],
      hints: [
        "The variant needs a `Box` for the same reason `Plan::Filter` does: a `Statement` cannot hold a `Statement` directly, or its size would be endless.",
        "In `statement()`, check for `explain` first. Then `expect_word(\"select\")` and call your `select` rule.",
        { code: rs`
Statement::Explain(statement) => {
    let Statement::Select { projection, table: name, filter } = *statement else {
        return Err(DbError::FeatureNotSupported("minipg can only EXPLAIN a SELECT".to_string()));
    };
    // table_mut, plan_select, then one Value::Text row per line of plan::explain
}` },
        "`*statement` moves the `Statement` out of its `Box`, so the pattern can take its fields by value.",
      ],
      after: [
        "Every SELECT now runs through a plan of small executors, and EXPLAIN shows that plan. Part 13 makes changes safe: a write-ahead log, so a crash in the middle of an INSERT or a CREATE TABLE loses nothing that was committed.",
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-model', q: 'How does the iterator model run `SELECT name FROM users WHERE id > 1`?', a: 'Three nodes: Project over Filter over Seq Scan. The caller calls next on Project, which calls next on Filter, which calls next on the scan until a row matches. Rows come up one per call, and pages are read only when a row from them is needed.' },
        { id: 'r-dyn', q: 'Why does `Filter` hold a `Box<dyn Executor>`, and what does it cost?', a: 'Its input can be any node type, chosen at run time by the planner. The box is two pointers (data and vtable, 16 bytes), each next call goes through the vtable, and each node is one heap allocation per query.' },
        { id: 'r-plan', q: 'What is the difference between a plan and the executors?', a: 'The plan is a description (an enum tree) of what to do: it can be compared, printed by EXPLAIN, and holds no cursor or rows. Building turns it into executors, which hold the running state and return rows from next.' },
        { id: 'r-index', q: 'When does minipg pick an index scan?', a: 'When the whole WHERE is <primary key column> = <integer literal>. Every other filter becomes a Filter over a Seq Scan. Postgres instead compares estimated costs.' },
        { id: 'r-explain', q: 'Draw the EXPLAIN output of `SELECT email FROM users WHERE id > 1`.', draw: true, a: 'A QUERY PLAN column with three rows: "Seq Scan on users", "  Output: email", "  Filter: (id > 1)".' },
      ],
    },
  ],
};
