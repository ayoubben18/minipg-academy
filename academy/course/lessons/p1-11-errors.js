const rs = String.raw;

const A_STARTER = rs`
// Return a Result when something can go wrong. main is your playground.
fn main() {
    for input in ["42", " 7 ", "", "abc", "0"] {
        println!("{input:?} -> {:?}", parse_id(input));
    }
    println!("{:?}", divide(10, 2));
    println!("{:?}", divide(1, 0));
}

// Parse a row id. Spaces around it are fine.
// Errors, exactly: "id is empty", "invalid id: abc", "id must be positive".
fn parse_id(s: &str) -> Result<u32, String> {
    todo!()
}

// a / b, or the error "division by zero" (the exact Postgres message).
fn divide(a: i64, b: i64) -> Result<i64, String> {
    todo!()
}
`;

const A_SOLUTION = rs`
// Return a Result when something can go wrong. main is your playground.
fn main() {
    for input in ["42", " 7 ", "", "abc", "0"] {
        println!("{input:?} -> {:?}", parse_id(input));
    }
    println!("{:?}", divide(10, 2));
    println!("{:?}", divide(1, 0));
}

// Parse a row id. Spaces around it are fine.
// Errors, exactly: "id is empty", "invalid id: abc", "id must be positive".
fn parse_id(s: &str) -> Result<u32, String> {
    let s = s.trim();
    if s.is_empty() {
        return Err("id is empty".to_string());
    }
    let id: u32 = match s.parse() {
        Ok(n) => n,
        Err(_) => return Err(format!("invalid id: {s}")),
    };
    if id == 0 {
        return Err("id must be positive".to_string());
    }
    Ok(id)
}

// a / b, or the error "division by zero" (the exact Postgres message).
fn divide(a: i64, b: i64) -> Result<i64, String> {
    if b == 0 {
        Err("division by zero".to_string())
    } else {
        Ok(a / b)
    }
}
`;

const A_TESTS = rs`
    #[test]
    fn parses_a_good_id() {
        assert_eq!(parse_id("42"), Ok(42), "\"42\" is a valid id");
        assert_eq!(parse_id("  7 "), Ok(7), "spaces around the number should be ignored");
    }

    #[test]
    fn empty_input_is_an_error() {
        assert_eq!(parse_id(""), Err("id is empty".to_string()), "an empty string should give Err(\"id is empty\")");
        assert_eq!(parse_id("   "), Err("id is empty".to_string()), "only spaces is empty too");
    }

    #[test]
    fn text_that_is_not_a_number_is_an_error() {
        assert_eq!(parse_id("abc"), Err("invalid id: abc".to_string()), "\"abc\" should give Err(\"invalid id: abc\")");
        assert_eq!(parse_id("-3"), Err("invalid id: -3".to_string()), "ids are unsigned, so -3 is invalid");
    }

    #[test]
    fn zero_is_not_a_valid_id() {
        assert_eq!(parse_id("0"), Err("id must be positive".to_string()), "0 parses as a number but ids start at 1");
    }

    #[test]
    fn divide_by_zero_is_an_error_not_a_crash() {
        assert_eq!(divide(10, 3), Ok(3), "10 / 3 is 3 in integer division");
        assert_eq!(divide(1, 0), Err("division by zero".to_string()), "dividing by 0 should return Err(\"division by zero\")");
    }
`;

const B_STARTER = rs`
// Your own error type, printed like Postgres. main is your playground.
use std::fmt;

#[derive(Debug, PartialEq)]
enum DbError {
    Syntax(String),         // syntax error at or near "selec"
    UndefinedTable(String), // relation "pets" does not exist
    DivisionByZero,         // division by zero
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        todo!()
    }
}

fn main() {
    let tables = [("users", 3), ("orders", 10)];
    println!("{:?}", find_table("users", &tables));
    match find_table("pets", &tables) {
        Ok(rows) => println!("{rows} rows"),
        Err(e) => println!("ERROR:  {e}"),
    }
    println!("{}", DbError::Syntax("selec".to_string()));
    println!("{}", DbError::DivisionByZero);
}

// The row count of the table with this name, or UndefinedTable(name).
fn find_table(name: &str, tables: &[(&str, i64)]) -> Result<i64, DbError> {
    todo!()
}
`;

const B_SOLUTION = rs`
// Your own error type, printed like Postgres. main is your playground.
use std::fmt;

#[derive(Debug, PartialEq)]
enum DbError {
    Syntax(String),         // syntax error at or near "selec"
    UndefinedTable(String), // relation "pets" does not exist
    DivisionByZero,         // division by zero
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::Syntax(near) => write!(f, "syntax error at or near \"{near}\""),
            DbError::UndefinedTable(name) => write!(f, "relation \"{name}\" does not exist"),
            DbError::DivisionByZero => write!(f, "division by zero"),
        }
    }
}

fn main() {
    let tables = [("users", 3), ("orders", 10)];
    println!("{:?}", find_table("users", &tables));
    match find_table("pets", &tables) {
        Ok(rows) => println!("{rows} rows"),
        Err(e) => println!("ERROR:  {e}"),
    }
    println!("{}", DbError::Syntax("selec".to_string()));
    println!("{}", DbError::DivisionByZero);
}

// The row count of the table with this name, or UndefinedTable(name).
fn find_table(name: &str, tables: &[(&str, i64)]) -> Result<i64, DbError> {
    for (table, rows) in tables {
        if *table == name {
            return Ok(*rows);
        }
    }
    Err(DbError::UndefinedTable(name.to_string()))
}
`;

const B_TESTS = rs`
    #[test]
    fn syntax_error_prints_like_postgres() {
        let e = DbError::Syntax("selec".to_string());
        assert_eq!(e.to_string(), "syntax error at or near \"selec\"", "Syntax(\"selec\") should print: syntax error at or near \"selec\" (with the quotes)");
    }

    #[test]
    fn undefined_table_prints_like_postgres() {
        let e = DbError::UndefinedTable("pets".to_string());
        assert_eq!(e.to_string(), "relation \"pets\" does not exist", "UndefinedTable(\"pets\") should print: relation \"pets\" does not exist");
    }

    #[test]
    fn division_by_zero_prints_like_postgres() {
        assert_eq!(DbError::DivisionByZero.to_string(), "division by zero", "DivisionByZero should print: division by zero");
    }

    #[test]
    fn find_table_returns_the_row_count() {
        let tables = [("users", 3), ("orders", 10)];
        assert_eq!(find_table("orders", &tables), Ok(10), "orders has 10 rows");
    }

    #[test]
    fn find_table_reports_a_missing_table() {
        let tables = [("users", 3)];
        assert_eq!(find_table("pets", &tables), Err(DbError::UndefinedTable("pets".to_string())), "there is no table pets, so the error should be UndefinedTable(\"pets\")");
    }
`;

const C_COMMON = rs`
use std::fmt;

#[derive(Debug, PartialEq)]
enum DbError {
    Syntax(String),
    UndefinedTable(String),
    DivisionByZero,
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            DbError::Syntax(near) => write!(f, "syntax error at or near \"{near}\""),
            DbError::UndefinedTable(name) => write!(f, "relation \"{name}\" does not exist"),
            DbError::DivisionByZero => write!(f, "division by zero"),
        }
    }
}

fn main() {
    let tables = [("users", 120, 4), ("empty", 0, 0)];
    // A tiny "server": one bad query must not stop the next one.
    for query in ["count users", "density users", "count pets", "selec users", "density empty", "count users"] {
        println!("{query:<15} {}", handle(query, &tables));
    }
}

// "count users" -> ("count", "users"). Exactly two words, or a syntax error.
fn split_query(line: &str) -> Result<(&str, &str), DbError> {
    let mut words = line.split_whitespace();
    match (words.next(), words.next(), words.next()) {
        (Some(verb), Some(table), None) => Ok((verb, table)),
        (Some(first), _, _) => Err(DbError::Syntax(first.to_string())),
        (None, _, _) => Err(DbError::Syntax(String::new())),
    }
}

// (rows, pages) of the named table. Each table is (name, rows, pages).
fn find_table(name: &str, tables: &[(&str, i64, i64)]) -> Result<(i64, i64), DbError> {
    for (table, rows, pages) in tables {
        if *table == name {
            return Ok((*rows, *pages));
        }
    }
    Err(DbError::UndefinedTable(name.to_string()))
}

fn safe_divide(a: i64, b: i64) -> Result<i64, DbError> {
    if b == 0 { Err(DbError::DivisionByZero) } else { Ok(a / b) }
}
`;

const C_STARTER = C_COMMON + rs`
// Run one query and return its answer as text:
//   "count <table>"   -> the number of rows, like "120"
//   "density <table>" -> rows per page (rows / pages), like "30"
//   any other verb    -> DbError::Syntax(verb)
// Use ? for every step that can fail.
fn execute(line: &str, tables: &[(&str, i64, i64)]) -> Result<String, DbError> {
    todo!()
}

// The REPL's view: never fails. Ok text as it is, errors as "ERROR:  <message>".
fn handle(line: &str, tables: &[(&str, i64, i64)]) -> String {
    todo!()
}
`;

const C_SOLUTION = C_COMMON + rs`
// Run one query and return its answer as text:
//   "count <table>"   -> the number of rows, like "120"
//   "density <table>" -> rows per page (rows / pages), like "30"
//   any other verb    -> DbError::Syntax(verb)
// Use ? for every step that can fail.
fn execute(line: &str, tables: &[(&str, i64, i64)]) -> Result<String, DbError> {
    let (verb, table) = split_query(line)?;
    let (rows, pages) = find_table(table, tables)?;
    match verb {
        "count" => Ok(rows.to_string()),
        "density" => {
            let per_page = safe_divide(rows, pages)?;
            Ok(per_page.to_string())
        }
        other => Err(DbError::Syntax(other.to_string())),
    }
}

// The REPL's view: never fails. Ok text as it is, errors as "ERROR:  <message>".
fn handle(line: &str, tables: &[(&str, i64, i64)]) -> String {
    match execute(line, tables) {
        Ok(text) => text,
        Err(e) => format!("ERROR:  {e}"),
    }
}
`;

const C_TESTS = rs`
    const T: [(&str, i64, i64); 2] = [("users", 120, 4), ("empty", 0, 0)];

    #[test]
    fn count_returns_the_row_count() {
        assert_eq!(execute("count users", &T), Ok("120".to_string()), "count users should be Ok(\"120\")");
    }

    #[test]
    fn density_divides_rows_by_pages() {
        assert_eq!(execute("density users", &T), Ok("30".to_string()), "120 rows on 4 pages is 30 per page");
    }

    #[test]
    fn each_failing_step_passes_its_error_up() {
        assert_eq!(execute("count", &T), Err(DbError::Syntax("count".to_string())), "a query without a table name is a syntax error from split_query");
        assert_eq!(execute("count pets", &T), Err(DbError::UndefinedTable("pets".to_string())), "an unknown table should be the error from find_table");
        assert_eq!(execute("density empty", &T), Err(DbError::DivisionByZero), "a table with 0 pages gives the error from safe_divide");
    }

    #[test]
    fn an_unknown_verb_is_a_syntax_error() {
        assert_eq!(execute("selec users", &T), Err(DbError::Syntax("selec".to_string())), "selec is not a verb we know");
    }

    #[test]
    fn handle_prints_errors_like_postgres() {
        assert_eq!(handle("count users", &T), "120", "a good query prints just its answer");
        assert_eq!(handle("count pets", &T), "ERROR:  relation \"pets\" does not exist", "errors start with ERROR: and two spaces");
    }

    #[test]
    fn a_bad_query_does_not_stop_the_next_one() {
        let mut answers = Vec::new();
        for query in ["density empty", "count users"] {
            answers.push(handle(query, &T));
        }
        assert_eq!(answers, vec!["ERROR:  division by zero".to_string(), "120".to_string()], "after an error, the next query should still run normally");
    }
`;

export default {
  goal: 'Treat failure as a normal value: return Result, pass errors up with ?, define your own error type that prints like Postgres, and know when a panic is the right call.',
  sections: [
    {
      type: 'read', id: 'result', title: 'Two kinds of failure',
      blocks: [
        'Some failures are **bugs**, such as an index past the end of a list or a state that "cannot happen". Others are **expected**, such as a user typing `abc` where a number goes, a missing table or a missing file. A good program returns an error for an expected failure and keeps running. For a bug, a panic is fine, because the code itself is wrong.',
        'For expected failures, Rust uses another enum from the standard library:',
        { code: rs`
enum Result<T, E> {
    Ok(T),    // it worked, here is the value
    Err(E),   // it failed, here is why
}`, file: 'the standard library (simplified)' },
        'It is `Option` with a reason attached. Turning text into a number can fail, so `parse` returns a `Result`. Run this:',
        { code: rs`
fn main() {
    for text in ["42", "abc"] {
        let parsed: Result<i32, _> = text.parse();
        match parsed {
            Ok(n) => println!("{text:?} is the number {n}"),
            Err(e) => println!("{text:?} is not a number: {e}"),
        }
    }
}`, run: true },
        { terms: [
          ['`text.parse()`', 'It turns text into another type. It can build many types, so you say which one, here with the type on the variable.'],
          ['`Result<i32, _>`', 'The `_` asks the compiler to work out that part of the type itself. Here it is the error type that `parse` uses for numbers.'],
          ['`{e}`', 'It prints the error as a message for a person, like "invalid digit found in string".'],
        ] },
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="A function that returns Result has two exits. The Ok exit carries the value to the caller, the Err exit carries the reason. Both are normal returns, and nothing crashes">
  <rect x="10" y="60" width="110" height="44" class="box"/><text x="65" y="87" text-anchor="middle" class="mono">"abc"</text>
  <rect x="170" y="50" width="170" height="64" class="hot"/><text x="255" y="78" text-anchor="middle" class="mono">parse()</text><text x="255" y="98" text-anchor="middle" class="lbl">returns Result</text>
  <path class="arrow" d="M120 82 H168"/>
  <path class="arrow" d="M340 70 C380 70 380 35 418 35"/><path class="arrow" d="M340 94 C380 94 380 130 418 130"/>
  <rect x="420" y="14" width="200" height="42" class="ok"/><text x="432" y="40" class="mono">Ok(42)</text>
  <rect x="420" y="108" width="200" height="42" class="err"/><text x="432" y="134" class="mono">Err(invalid digit)</text>
  <text x="420" y="168" class="lbl">both are ordinary return values</text>
</svg>`, caption: 'An error is a value that the caller receives and must look at.' },
        'For bugs there is **panic**, which stops the program with a message. `.unwrap()` and `.expect("why")` open a `Result` or `Option` and panic on `Err` or `None`. Indexing past the end of a `Vec` panics too.',
        { code: rs`
fn main() {
    let ids = vec![1, 2, 3];
    println!("before");
    let n: i32 = "abc".parse().expect("the id should be a number");
    println!("never printed {n} {}", ids[0]);
}`, run: true, expect: 'panic' },
        { mem: 'A `Result` is an enum like any other, with a tag saying `Ok` or `Err` and room for the larger of the two payloads. Returning `Err` costs the same as returning `Ok`, with no stack unwinding and no hidden work. A panic **unwinds** the stack instead. It runs the cleanup (`drop`) of every frame on the way up, and then the thread ends.' },
      ],
    },
    {
      type: 'read', id: 'question', title: 'The ? operator',
      blocks: [
        'Real code calls many functions that can fail, one after another. Writing a `match` for each gets long. The `?` operator is the short form. It means "if this is an `Err`, return it from my function right now, and otherwise give me the value".',
        { code: rs`
fn parse_pair(s: &str) -> Result<(i32, i32), String> {
    let mut parts = s.split(',');
    let a = parse_one(parts.next())?;
    let b = parse_one(parts.next())?;
    Ok((a, b))
}

fn parse_one(part: Option<&str>) -> Result<i32, String> {
    let text = match part {
        Some(t) => t.trim(),
        None => return Err("missing number".to_string()),
    };
    match text.parse() {
        Ok(n) => Ok(n),
        Err(_) => Err(format!("not a number: {text}")),
    }
}

fn main() {
    println!("{:?}", parse_pair("3, 4"));
    println!("{:?}", parse_pair("3"));
    println!("{:?}", parse_pair("3, x"));
}`, run: true },
        { terms: [
          ['`Result<(i32, i32), String>`', 'On success it holds a **tuple**, two numbers grouped by position. `Ok((a, b))` has two pairs of brackets, one for `Ok` and one for the tuple.'],
          ['`s.split(\',\')`', 'It is an iterator over the pieces of `s` between commas. It copies nothing.'],
          ['`parts.next()`', 'It asks the iterator for its next piece, and returns `Some(piece)` or `None` when none are left. `parts` is `mut` because each call moves it forward.'],
          ['`t.trim()`', 'It is a view of the text without the spaces at its start and end.'],
        ] },
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="The line let a equals parse_one question mark is the same as a match: on Ok a gets the value and the function continues, on Err the function returns the error to its caller at once">
  <rect x="10" y="20" width="250" height="40" class="hot"/><text x="22" y="45" class="mono">let a = parse_one(p)?;</text>
  <text x="285" y="45" class="t">is short for</text>
  <rect x="380" y="10" width="250" height="110" class="box"/>
  <text x="392" y="33" class="mono">let a = match parse_one(p) {</text>
  <text x="392" y="56" class="mono">    Ok(v) =&gt; v,</text>
  <text x="392" y="79" class="mono">    Err(e) =&gt; return Err(e),</text>
  <text x="392" y="102" class="mono">};</text>
  <path class="arrow-o" d="M500 120 V160 H140"/>
  <rect x="10" y="140" width="128" height="40" class="err"/><text x="74" y="165" text-anchor="middle" class="mono">caller gets Err</text>
  <text x="300" y="178" class="lbl">early return, so the rest of the function is skipped</text>
</svg>`, caption: 'The question mark is an early return for errors, so the success path reads from top to bottom.' },
        '`?` has two rules. It only works inside a function that itself returns a `Result` (or an `Option`, for `Option` values). The error type must also fit the function\'s error type, so a `String` error goes up through a function returning `Result<_, String>`. Later, in minipg, you will teach Rust to convert one error type into another so `?` works across modules.',
        { note: '`main` can return a `Result` too: `fn main() -> Result<(), String>`. If it returns `Err`, the program prints the error and exits with a failure code.', title: 'main and ?' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-parse', q: 'What does this print?', wrap: true, code: rs`
let r: Result<u8, _> = "300".parse::<u8>();
match r {
    Ok(n) => println!("ok {n}"),
    Err(_) => println!("err"),
}`, choices: ['`ok 300`', '`ok 44`', '`err`'], answer: 2,
          explain: 'A `u8` holds 0 to 255, so parsing 300 fails and returns `Err`. Nothing overflows silently.' },
        { id: 'q-question', q: 'Inside a function returning `Result<i32, String>`, `let n = step()?;` runs and `step()` returns `Err("bad")`. What happens?', choices: ['The program panics', 'The function returns `Err("bad")` at once', '`n` becomes 0 and the function continues'], answer: 1,
          explain: '`?` returns the error to the caller immediately. Nothing panics, and the lines after it are skipped.' },
        { id: 'q-q-in-unit', q: 'What happens here?', expect: 'compile-error', code: rs`
fn double(s: &str) -> i32 {
    let n: i32 = s.parse()?;
    n * 2
}
fn main() {
    println!("{}", double("4"));
}`, choices: ['It prints `8`', 'It does not compile: `double` returns `i32`, so there is nowhere to send an error', 'It panics'], answer: 1,
          explain: '`?` needs the enclosing function to return a `Result` (or `Option`) to pass the error up. Change the return type to `Result<i32, ...>`.' },
        { id: 'q-expect', q: 'What does `.expect("config must exist")` do on an `Err`?', choices: ['Returns the error to the caller', 'Panics with that message', 'Retries the operation'], answer: 1,
          explain: '`expect` is `unwrap` with your own message, and it panics on `Err` or `None`. Use it when a failure would mean a bug in your code.' },
      ],
    },
    {
      type: 'task', id: 't-result', kind: 'build', title: 'Return a Result',
      file: 'p1_11a_result.rs',
      blocks: [
        'Write two functions that can fail in expected ways. Return `Err` with exactly the message the comment gives, instead of crashing.',
        { code: rs`
parse_id("42")    // Ok(42)
parse_id("abc")   // Err("invalid id: abc")
divide(1, 0)      // Err("division by zero"), and no crash`, file: 'what the tests expect' },
      ],
      newHere: [
        { name: '`Result<u32, String>`', what: 'It is either `Ok` with a `u32` inside, or `Err` with a `String` saying what went wrong.' },
        { name: '`Ok(42)` and `Err(...)`', what: 'They are the two variants of `Result`. Like `Some` and `None`, they need no `Result::` in front.' },
        { name: '`for input in ["42", " 7 ", "", "abc", "0"]`', what: 'It loops over an array of string literals, so `main` can try several inputs in a row.' },
        { name: '`assert_eq!(parse_id("42"), Ok(42), ...)` in the tests', what: 'Two `Result` values are equal when they are the same variant with equal contents. The test checks the whole answer, including which variant it is.' },
        { name: '`s.trim()`', what: 'It gives a `&str` view of the text without spaces at the start and end. It copies nothing.' },
        { name: '`i64` in `divide`', what: '`i64` is signed and 8 bytes (lesson 1.2), so the numbers may be negative.' },
      ],
      starter: A_STARTER, tests: A_TESTS, solution: A_SOLUTION,
      why: [
        { name: '`let s = s.trim();`',
          what: 'This new `s` shadows the parameter and covers only the trimmed text.',
          why: 'Every later step should see the trimmed text. Shadowing means you cannot use the untrimmed one by mistake, and `trim` allocates nothing.' },
        { name: 'The order of the checks',
          what: 'Empty comes first, then "is it a number", then "is it zero". Each check returns early with its own `Err`.',
          why: 'Each failure gets its own message. If the empty check came after `parse`, an empty input would give `invalid id: ` instead of `id is empty`.' },
        { name: '`let id: u32 = match s.parse() { ... }`',
          what: '`parse` can build many types, and the `: u32` annotation tells it which one. The `Ok(n)` arm gives the number to `id`. The `Err(_)` arm uses `return` to leave the whole function.',
          why: '`s.parse()?` would pass up the parser\'s own error, which has a different type from `String` and a different message. The tests want our exact text. `-3` fails here on its own, because a `u32` cannot be negative.' },
        { name: '`Err(_)`',
          what: 'It matches any parse error and ignores its details.',
          why: 'Our message only needs the input text, which we already have in `s`.' },
        { name: '`if b == 0 { Err(...) } else { Ok(a / b) }`',
          what: 'Each branch of this `if` expression returns one of the two variants.',
          why: 'Integer division by zero panics in Rust, so the check must come first. `10 / 3` is 3, because `/` on integers drops the remainder.' },
        { name: '`String` as the error type',
          what: 'Each error is a message for a person to read.',
          why: 'A `String` is the simplest error to start with. But a caller cannot easily tell two kinds of error apart, and the next task fixes that with an enum.' },
      ],
      hints: [
        'Handle the cases from top to bottom, each with an early `return Err(...)`, and finish with `Ok(id)`. Start with `let s = s.trim();`.',
        '`s.parse()` returns a `Result`. Tell it the type you want with `let id: u32 = match s.parse() { ... }`. In the `Err(_)` arm, `return` your own error. In the `Ok(n)` arm, give back `n`.',
        'Build a message containing the input with `format!("invalid id: {s}")`. A plain message is `"id is empty".to_string()`.',
        { code: rs`
let id: u32 = match s.parse() {
    Ok(n) => n,
    Err(_) => return Err(format!("invalid id: {s}")),
};
// now check for 0, then Ok(id)` },
        '`divide` is a plain `if b == 0 { Err(...) } else { Ok(a / b) }`. Without the check, `1 / 0` would panic, because Rust treats integer division by zero as a bug and stops.',
      ],
    },
    {
      type: 'read', id: 'own-errors', title: 'Your own error type, and when to panic',
      blocks: [
        'A `String` error is fine for one function. A program with many kinds of failure is better served by an enum. Each variant is one kind of error and carries the details. The caller can `match` on it, and it can print itself.',
        { code: rs`
use std::fmt;

#[derive(Debug)]
enum ConfigError {
    Missing(String),
    NotANumber(String, String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            ConfigError::Missing(key) => write!(f, "setting \"{key}\" is missing"),
            ConfigError::NotANumber(key, value) => write!(f, "setting \"{key}\" should be a number, got {value}"),
        }
    }
}

fn main() {
    let errors = [ConfigError::Missing("port".to_string()), ConfigError::NotANumber("port".to_string(), "abc".to_string())];
    for e in &errors {
        println!("debug:   {e:?}");
        println!("display: {e}");
    }
}`, run: true },
        '`impl fmt::Display for ConfigError` teaches the type how to print with `{}`. It is a **trait**, a shared ability that many types can have. Traits get their own lesson soon. For now, copy the shape: one `match self`, and `write!(f, ...)` (like `format!`, but into `f`) in each arm. Implementing `Display` also gives you `.to_string()`.',
        { terms: [
          ['`{:?}` (Debug)', 'Output for programmers. It shows the variant and its data, and you get it from `#[derive(Debug)]`.'],
          ['`{}` (Display)', 'Output for users, the message a person should read. You write it yourself.'],
          ['`fmt::Result`', 'It is what `fmt` returns, `Ok(())` if writing worked. It is a different type from your own `Result`.'],
        ] },
        { h: 'Panic or Result?' },
        'A database server runs for months and answers many clients. One client sends a broken query. If the server panics, every client loses its connection. If the query returns `Err`, only that client sees an error, and the next query runs normally.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="Left: a server where one bad query causes a panic, the process dies and all three clients are disconnected. Right: the bad query returns an error value that goes back to its client only, and the server keeps serving the other two">
  <text x="10" y="20" class="t">panic</text>
  <rect x="10" y="35" width="90" height="30" class="box"/><text x="55" y="55" text-anchor="middle" class="mono">client 1</text>
  <rect x="10" y="85" width="90" height="30" class="err"/><text x="55" y="105" text-anchor="middle" class="mono">selec ...</text>
  <rect x="10" y="135" width="90" height="30" class="box"/><text x="55" y="155" text-anchor="middle" class="mono">client 3</text>
  <rect x="150" y="35" width="130" height="130" class="err"/><text x="215" y="95" text-anchor="middle" class="t">server</text><text x="215" y="115" text-anchor="middle" class="lbl">process gone</text>
  <path class="arrow" d="M100 100 H148"/>
  <text x="10" y="195" class="lbl">every client is disconnected</text>
  <text x="340" y="20" class="t">Result</text>
  <rect x="340" y="35" width="90" height="30" class="box"/><text x="385" y="55" text-anchor="middle" class="mono">client 1</text>
  <rect x="340" y="85" width="90" height="30" class="box"/><text x="385" y="105" text-anchor="middle" class="mono">selec ...</text>
  <rect x="340" y="135" width="90" height="30" class="box"/><text x="385" y="155" text-anchor="middle" class="mono">client 3</text>
  <rect x="490" y="35" width="140" height="130" class="ok"/><text x="560" y="95" text-anchor="middle" class="t">server</text><text x="560" y="115" text-anchor="middle" class="lbl">still running</text>
  <path class="arrow" d="M430 95 H488"/><path class="arrow-o" d="M488 112 H432"/>
  <text x="340" y="195" class="lbl">only that client sees: ERROR:  syntax error ...</text>
</svg>`, caption: 'Bad input is expected in a database. It must come back as a value and leave the server running.' },
        { table: { head: ['Situation', 'Use', 'Why'], rows: [
          ['the user typed bad SQL', '`Result`', 'expected, and the user can fix it and try again'],
          ['a table or file does not exist', '`Result`', 'expected, so report it and carry on'],
          ['an index your own code computed is out of range', 'panic', 'a bug, and continuing could corrupt data'],
          ['a test checks a value', '`unwrap`, `assert!`', 'a failure should stop the test loudly'],
        ] } },
        { philosophy: 'Errors are values. Library code returns `Result` and never decides how to show an error. Only the outer shell (`main`, the REPL loop) turns an `Err` into text on the screen. Panics are only for bugs.', title: 'How minipg handles errors' },
        { pg: 'Postgres reports problems with `ereport` and a level. `ERROR` aborts the current statement (and its transaction) and the client gets a message while the connection keeps working, like our `Err`. `FATAL` ends that one session. `PANIC` is for cases where memory may be corrupt. The whole server then stops and restarts with crash recovery. The message text you will copy, like `relation "pets" does not exist`, comes from those `ERROR` reports.', title: 'ERROR, FATAL and PANIC' },
      ],
    },
    {
      type: 'task', id: 't-own-error', kind: 'build', title: 'Make your own error type',
      file: 'p1_11b_error.rs',
      blocks: [
        'The `DbError` enum is given. Write its `Display` so each variant prints the exact Postgres message, then write `find_table`, which returns the row count or an `UndefinedTable` error.',
        { terminal: 'ERROR:  syntax error at or near "selec"\nERROR:  relation "pets" does not exist\nERROR:  division by zero' },
      ],
      newHere: [
        { name: '`use std::fmt;`', what: 'It brings the standard library\'s `fmt` module into the file. Then you can write `fmt::Display` instead of `std::fmt::Display`.' },
        { name: '`impl fmt::Display for DbError`', what: 'It teaches `DbError` to print itself with `{}`. `Display` is a **trait**, a shared ability that many types can have (lesson 1.14).' },
        { name: '`fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result`', what: 'It is the one function `Display` asks for. `f` is where the text goes, and `Ok(())` means writing worked. Copy this line as it is.' },
        { name: '`write!(f, "...")`', what: '`write!` works like `format!`, but writes into `f` and returns a `fmt::Result`.' },
        { name: '`\\"` inside a string', what: 'It is a double quote that is part of the text. A plain `"` would end the string.' },
        { name: '`let tables = [("users", 3), ("orders", 10)];`', what: 'It is an array of tuples, each a table name and its row count. `&tables` lends it as a slice of type `&[(&str, i64)]`.' },
        { name: '`e.to_string()` in the tests', what: 'Every type with `Display` gets `.to_string()` for free. It returns the same text that `{}` would print.' },
      ],
      starter: B_STARTER, tests: B_TESTS, solution: B_SOLUTION,
      why: [
        { name: '`match self` with one `write!` per arm',
          what: 'Each variant writes its own Postgres message.',
          why: 'Each arm\'s `write!` is the value of the whole `match`, so there is no `;` after it, and the `match` is the function\'s result.' },
        { name: '`{near}` and `{name}` inside `write!`',
          what: 'They put the variant\'s data into the message.',
          why: '`DbError::Syntax(near)` binds the String inside the variant, and the `{near}` placeholder prints it.' },
        { name: '`for (table, rows) in tables`',
          what: 'It splits each borrowed tuple into `table`, a `&&str`, and `rows`, a `&i64`.',
          why: '`*table == name` compares two `&str` values. `Ok(*rows)` copies the number out, because an `i64` is Copy.' },
        { name: '`Err(DbError::UndefinedTable(name.to_string()))`',
          what: 'It makes an owned copy of the name for the error.',
          why: 'An error often travels far from where it was made, so it owns its data. A `&str` field would tie the error to the caller\'s text.' },
        { name: 'An enum for errors',
          what: 'Each kind of failure is its own variant with its own data.',
          why: 'Callers can `match` on the kind and react differently, and the tests can check the exact variant. A `String` would only give text.' },
      ],
      hints: [
        'Inside `fmt`, `self` is the error. Start with `match self { ... }` with one arm per variant.',
        'Each arm writes into the formatter with `write!(f, "...")`, which works like `format!` and returns the `fmt::Result` you need. Leave out the `;` after it, because it is the arm\'s value.',
        'The message contains double quotes. Inside a Rust string, write them as `\\"`: `write!(f, "relation \\"{name}\\" does not exist")`.',
        { code: rs`
match self {
    DbError::Syntax(near) => write!(f, "syntax error at or near \"{near}\""),
    // UndefinedTable and DivisionByZero
}` },
        '`find_table` is the loop from the Option task in the last lesson, with `Ok(*rows)` when found and `Err(DbError::UndefinedTable(name.to_string()))` after the loop.',
      ],
    },
    {
      type: 'task', id: 't-chain', kind: 'build', title: 'Chain with ?',
      file: 'p1_11c_chain.rs',
      blocks: [
        'Three helpers that can each fail are given: `split_query`, `find_table` and `safe_divide`. Write `execute`, which chains them with `?`, and `handle`, the "server" that turns any error into an `ERROR:` line and never crashes.',
        'Press **Run** when you are done. `main` sends six queries, three of them bad, and all six get an answer.',
      ],
      newHere: [
        { name: '`?`', what: '`?` gives you the `Ok` value, or returns the `Err` from your function at once (see "The ? operator" above).' },
        { name: '`Result<(&str, &str), DbError>`', what: '`split_query` returns a tuple of two text views on success, the verb and the table name.' },
        { name: '`match (words.next(), words.next(), words.next())`', what: 'It builds a tuple of three `Option`s and matches it as a whole. A pattern like `(Some(verb), Some(table), None)` checks all three at once.' },
        { name: '`fn safe_divide(...)`', what: 'It is the `divide` from the first task, returning `DbError::DivisionByZero` instead of a String.' },
        { name: '`const T: [(&str, i64, i64); 2]` in the tests', what: '`const` makes a named value fixed when the program compiles. `[(&str, i64, i64); 2]` is the type, an array of 2 tuples. An array type writes the element type, then `;`, then the length.' },
      ],
      starter: C_STARTER, tests: C_TESTS, solution: C_SOLUTION,
      why: [
        { name: '`let (verb, table) = split_query(line)?;`',
          what: '`?` opens the `Result`, and the pattern `(verb, table)` splits the tuple into two names.',
          why: 'One line does both jobs. If `split_query` fails, `execute` returns that error and the lines below never run.' },
        { name: '`?` and a `match` for each step',
          what: '`x?` stands for `match x { Ok(v) => v, Err(e) => return Err(e) }`.',
          why: 'Three steps can fail here. With a `match` each, the function would be three times as long and say the same thing.' },
        { name: 'A block as the `"density"` arm',
          what: '`{ let per_page = safe_divide(rows, pages)?; Ok(per_page.to_string()) }` runs two lines, and the last line is the arm\'s value.',
          why: 'The `?` must stay inside `execute`, so the error from `safe_divide` goes up like the others. Writing `Ok(safe_divide(rows, pages)?.to_string())` does the same in one line.' },
        { name: 'The table lookup comes before the verb check',
          what: '`find_table` runs before `match verb`.',
          why: 'That makes `selec pets` report the missing table before the bad verb. Real Postgres checks the syntax first. The tests do not cover this case, and we kept the order from the hints.' },
        { name: '`handle` is the only place that prints errors',
          what: '`format!("ERROR:  {e}")` uses the `Display` you wrote in the last task.',
          why: '`execute` returns errors as values and never decides how they look. Only the outer layer turns them into text, the same split minipg uses.' },
      ],
      hints: [
        'Each helper returns a `Result`. Put `?` after each call and you get the `Ok` value, or the error is returned for you.',
        '`split_query` returns a pair, so destructure it: `let (verb, table) = split_query(line)?;`. Do the same with `find_table`.',
        'Then `match verb { "count" => ..., "density" => ..., other => Err(DbError::Syntax(other.to_string())) }`. The answers are numbers turned into text with `.to_string()`, wrapped in `Ok`.',
        { code: rs`
fn execute(line: &str, tables: &[(&str, i64, i64)]) -> Result<String, DbError> {
    let (verb, table) = split_query(line)?;
    let (rows, pages) = find_table(table, tables)?;
    match verb {
        "count" => Ok(rows.to_string()),
        // "density": safe_divide(rows, pages)? then Ok(...)
        other => Err(DbError::Syntax(other.to_string())),
    }
}` },
        '`handle` is the only place that looks at the error: `match execute(line, tables) { Ok(text) => text, Err(e) => format!("ERROR:  {e}") }`. Two spaces after the colon, like Postgres.',
      ],
      after: [
        'minipg has exactly this shape. The engine returns `Result<_, DbError>`, and the REPL prints `ERROR:  ...` and asks for the next line. In part 4 you will build `DbError` for real.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-result', q: 'What are the two variants of `Result`, and how is it different from `Option`?', a: '`Ok(T)` with the value and `Err(E)` with the reason it failed. `Option` only says "missing" (`None`), and `Result` also says why.' },
        { id: 'r-question', q: 'Draw what `let x = f()?;` does, as the match it stands for.', draw: true,
          a: '`let x = match f() { Ok(v) => v, Err(e) => return Err(e) };` On Ok, x gets the value and the function continues. On Err, the function returns the error to its caller at once.' },
        { id: 'r-panic-or-result', q: 'When should code panic, and when should it return an error? Give a database example of each.', a: 'Return `Err` for expected failures: bad SQL, a missing table. Panic only for bugs where continuing is unsafe, like an impossible internal state. A bad query must never take down a server that serves other clients.' },
        { id: 'r-display', q: 'What is the difference between `{:?}` and `{}` for your error enum, and where does each come from?', a: '`{:?}` is Debug, for programmers, from `#[derive(Debug)]`. `{}` is Display, the user-facing message, which you write in `impl fmt::Display` with `write!`. Display also gives `.to_string()`.' },
      ],
    },
  ],
};
