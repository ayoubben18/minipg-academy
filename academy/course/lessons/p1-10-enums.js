const rs = String.raw;

const A_STARTER = rs`
// A database value is one of several kinds. main is your playground.
#[derive(Debug)]
enum Value {
    Null,
    Int(i64),
    Text(String),
    Bool(bool),
}

fn main() {
    let row = vec![Value::Int(1), Value::Text(String::from("ada")), Value::Bool(true), Value::Null];
    for v in &row {
        println!("{:?} is {} and prints as {:?}", v, type_name(v), render(v));
    }
}

// The Postgres type name: "null", "integer", "text" or "boolean".
fn type_name(v: &Value) -> String {
    todo!()
}

// How psql shows the value: numbers and text as they are,
// true as "t", false as "f", and null as an empty string.
fn render(v: &Value) -> String {
    todo!()
}
`;

const A_SOLUTION = rs`
// A database value is one of several kinds. main is your playground.
#[derive(Debug)]
enum Value {
    Null,
    Int(i64),
    Text(String),
    Bool(bool),
}

fn main() {
    let row = vec![Value::Int(1), Value::Text(String::from("ada")), Value::Bool(true), Value::Null];
    for v in &row {
        println!("{:?} is {} and prints as {:?}", v, type_name(v), render(v));
    }
}

// The Postgres type name: "null", "integer", "text" or "boolean".
fn type_name(v: &Value) -> String {
    let name = match v {
        Value::Null => "null",
        Value::Int(_) => "integer",
        Value::Text(_) => "text",
        Value::Bool(_) => "boolean",
    };
    name.to_string()
}

// How psql shows the value: numbers and text as they are,
// true as "t", false as "f", and null as an empty string.
fn render(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::Int(n) => n.to_string(),
        Value::Text(s) => s.clone(),
        Value::Bool(true) => "t".to_string(),
        Value::Bool(false) => "f".to_string(),
    }
}
`;

const A_TESTS = rs`
    #[test]
    fn type_name_matches_postgres() {
        assert_eq!(type_name(&Value::Null), "null", "Value::Null should be called \"null\"");
        assert_eq!(type_name(&Value::Int(5)), "integer", "Value::Int should be called \"integer\"");
        assert_eq!(type_name(&Value::Text("hi".to_string())), "text", "Value::Text should be called \"text\"");
        assert_eq!(type_name(&Value::Bool(false)), "boolean", "Value::Bool should be called \"boolean\"");
    }

    #[test]
    fn render_numbers_and_text_as_they_are() {
        assert_eq!(render(&Value::Int(-42)), "-42", "Value::Int(-42) should print as -42");
        assert_eq!(render(&Value::Text("ada".to_string())), "ada", "Value::Text(\"ada\") should print as ada");
    }

    #[test]
    fn render_booleans_like_psql() {
        assert_eq!(render(&Value::Bool(true)), "t", "psql shows true as t");
        assert_eq!(render(&Value::Bool(false)), "f", "psql shows false as f");
    }

    #[test]
    fn render_null_as_nothing() {
        assert_eq!(render(&Value::Null), "", "psql shows null as an empty cell");
    }
`;

const B_STARTER = rs`
// Return Option when there might be no answer. main is your playground.
fn main() {
    let users = vec![(1, String::from("ada")), (2, String::from("linus"))];
    println!("{:?}", find_name(&users, 2));
    println!("{:?}", find_name(&users, 9));
    println!("{}", name_or_unknown(&users, 9));
    println!("{:?}", first_word("  select * from users"));
}

// The name of the user with this id, or None if there is no such user.
fn find_name(users: &[(u32, String)], id: u32) -> Option<&str> {
    todo!()
}

// Like find_name, but give back "unknown" when there is no such user.
fn name_or_unknown(users: &[(u32, String)], id: u32) -> String {
    todo!()
}

// The first word of the line, or None if the line is empty or only spaces.
fn first_word(line: &str) -> Option<&str> {
    todo!()
}
`;

const B_SOLUTION = rs`
// Return Option when there might be no answer. main is your playground.
fn main() {
    let users = vec![(1, String::from("ada")), (2, String::from("linus"))];
    println!("{:?}", find_name(&users, 2));
    println!("{:?}", find_name(&users, 9));
    println!("{}", name_or_unknown(&users, 9));
    println!("{:?}", first_word("  select * from users"));
}

// The name of the user with this id, or None if there is no such user.
fn find_name(users: &[(u32, String)], id: u32) -> Option<&str> {
    for (user_id, name) in users {
        if *user_id == id {
            return Some(name.as_str());
        }
    }
    None
}

// Like find_name, but give back "unknown" when there is no such user.
fn name_or_unknown(users: &[(u32, String)], id: u32) -> String {
    match find_name(users, id) {
        Some(name) => name.to_string(),
        None => "unknown".to_string(),
    }
}

// The first word of the line, or None if the line is empty or only spaces.
fn first_word(line: &str) -> Option<&str> {
    line.split_whitespace().next()
}
`;

const B_TESTS = rs`
    fn users() -> Vec<(u32, String)> {
        vec![(1, "ada".to_string()), (2, "linus".to_string()), (7, "grace".to_string())]
    }

    #[test]
    fn find_name_finds_an_existing_user() {
        assert_eq!(find_name(&users(), 7), Some("grace"), "user 7 is grace, so find_name should return Some(\"grace\")");
        assert_eq!(find_name(&users(), 1), Some("ada"), "user 1 is ada");
    }

    #[test]
    fn find_name_returns_none_for_a_missing_user() {
        assert_eq!(find_name(&users(), 99), None, "there is no user 99, so find_name should return None");
        assert_eq!(find_name(&[], 1), None, "an empty list has no users at all");
    }

    #[test]
    fn name_or_unknown_falls_back() {
        assert_eq!(name_or_unknown(&users(), 2), "linus", "user 2 exists, so its name should come back");
        assert_eq!(name_or_unknown(&users(), 99), "unknown", "a missing user should give \"unknown\"");
    }

    #[test]
    fn first_word_skips_leading_spaces() {
        assert_eq!(first_word("  select * from t"), Some("select"), "the first word of \"  select * from t\" is select");
        assert_eq!(first_word("quit"), Some("quit"), "a single word is its own first word");
    }

    #[test]
    fn first_word_of_a_blank_line_is_none() {
        assert_eq!(first_word(""), None, "an empty line has no first word");
        assert_eq!(first_word("    "), None, "a line of spaces has no first word");
    }
`;

const C_STARTER = rs`
// psql's backslash commands as an enum. main is your playground.
#[derive(Debug, PartialEq)]
enum Meta {
    Quit,                // \q
    Help,                // \?
    ListTables,          // \dt
    Describe(String),    // \d users   (the table name is the data)
    Unknown(String),     // anything else that starts with a backslash
}

fn main() {
    for line in ["\\q", "\\?", "\\dt", "\\d users", "\\x"] {
        let m = parse_meta(line);
        println!("{line:<10} -> {m:?}, quits: {}, table: {:?}", quits(&m), table_of(&m));
    }
}

// Turn a line like "\d users" into a Meta. Only the first word is the command.
// "\d" with no table name is Unknown("\\d").
fn parse_meta(line: &str) -> Meta {
    todo!()
}

// True only for Quit. Use a match, with no catch-all _ arm.
fn quits(m: &Meta) -> bool {
    todo!()
}

// The table a command is about: Some(name) for Describe, None for the rest.
// Use if let.
fn table_of(m: &Meta) -> Option<&str> {
    todo!()
}
`;

const C_SOLUTION = rs`
// psql's backslash commands as an enum. main is your playground.
#[derive(Debug, PartialEq)]
enum Meta {
    Quit,                // \q
    Help,                // \?
    ListTables,          // \dt
    Describe(String),    // \d users   (the table name is the data)
    Unknown(String),     // anything else that starts with a backslash
}

fn main() {
    for line in ["\\q", "\\?", "\\dt", "\\d users", "\\x"] {
        let m = parse_meta(line);
        println!("{line:<10} -> {m:?}, quits: {}, table: {:?}", quits(&m), table_of(&m));
    }
}

// Turn a line like "\d users" into a Meta. Only the first word is the command.
// "\d" with no table name is Unknown("\\d").
fn parse_meta(line: &str) -> Meta {
    let mut words = line.split_whitespace();
    let command = words.next().unwrap_or("");
    match command {
        "\\q" => Meta::Quit,
        "\\?" => Meta::Help,
        "\\dt" => Meta::ListTables,
        "\\d" => match words.next() {
            Some(table) => Meta::Describe(table.to_string()),
            None => Meta::Unknown(command.to_string()),
        },
        other => Meta::Unknown(other.to_string()),
    }
}

// True only for Quit. Use a match, with no catch-all _ arm.
fn quits(m: &Meta) -> bool {
    match m {
        Meta::Quit => true,
        Meta::Help | Meta::ListTables | Meta::Describe(_) | Meta::Unknown(_) => false,
    }
}

// The table a command is about: Some(name) for Describe, None for the rest.
// Use if let.
fn table_of(m: &Meta) -> Option<&str> {
    if let Meta::Describe(table) = m {
        Some(table.as_str())
    } else {
        None
    }
}
`;

const C_TESTS = rs`
    #[test]
    fn parses_the_simple_commands() {
        assert_eq!(parse_meta("\\q"), Meta::Quit, "\\q should parse as Meta::Quit");
        assert_eq!(parse_meta("\\?"), Meta::Help, "\\? should parse as Meta::Help");
        assert_eq!(parse_meta("\\dt"), Meta::ListTables, "\\dt should parse as Meta::ListTables");
    }

    #[test]
    fn describe_carries_the_table_name() {
        assert_eq!(parse_meta("\\d users"), Meta::Describe("users".to_string()), "\\d users should be Describe(\"users\")");
        assert_eq!(parse_meta("\\d   pets  "), Meta::Describe("pets".to_string()), "extra spaces should not matter");
    }

    #[test]
    fn describe_without_a_table_is_unknown() {
        assert_eq!(parse_meta("\\d"), Meta::Unknown("\\d".to_string()), "\\d with no table name should be Unknown(\"\\\\d\")");
    }

    #[test]
    fn anything_else_is_unknown_with_its_first_word() {
        assert_eq!(parse_meta("\\x on"), Meta::Unknown("\\x".to_string()), "\\x on should be Unknown(\"\\\\x\"): only the first word");
    }

    #[test]
    fn only_quit_quits() {
        assert!(quits(&Meta::Quit), "Meta::Quit should quit");
        assert!(!quits(&Meta::Help), "Meta::Help should not quit");
        assert!(!quits(&Meta::Describe("t".to_string())), "Meta::Describe should not quit");
    }

    #[test]
    fn table_of_only_for_describe() {
        assert_eq!(table_of(&Meta::Describe("users".to_string())), Some("users"), "Describe(\"users\") is about the table users");
        assert_eq!(table_of(&Meta::ListTables), None, "ListTables is not about one table");
        assert_eq!(table_of(&Meta::Quit), None, "Quit is not about a table");
    }
`;

export default {
  goal: 'Model "one of several things" with enums, replace null with Option, let match check that you handled every case, and see how enums sit in memory.',
  sections: [
    {
      type: 'read', id: 'enums', title: 'An enum is one of several variants',
      blocks: [
        'A cell in a table holds exactly one of these: a number, some text, a boolean, or nothing at all. A struct is "this **and** that". An **enum** is "this **or** that".',
        { code: rs`
#[derive(Debug)]
enum Value {
    Null,
    Int(i64),
    Text(String),
    Bool(bool),
}

fn describe(v: &Value) -> String {
    match v {
        Value::Null => "nothing".to_string(),
        Value::Int(n) => format!("the number {n}"),
        Value::Text(s) => format!("the text {s:?}"),
        Value::Bool(b) => format!("the boolean {b}"),
    }
}

fn main() {
    let row = vec![Value::Int(42), Value::Text("ada".to_string()), Value::Null, Value::Bool(true)];
    for v in &row {
        println!("{v:?}: {}", describe(v));
    }
}`, run: true },
        'Each **variant** can carry its own data: `Int` carries an `i64`, `Text` a `String`, `Null` nothing. `match` compares a value against **patterns**, one arm per case. A pattern like `Value::Int(n)` also pulls the data out into the variable `n`.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="A match is a fork. The value goes in and exactly one arm runs: Null, Int with n, Text with s, or Bool with b">
  <rect x="10" y="80" width="120" height="44" class="hot"/><text x="70" y="107" text-anchor="middle" class="mono">v: &amp;Value</text>
  <rect x="180" y="80" width="80" height="44" class="box"/><text x="220" y="107" text-anchor="middle" class="t">match</text>
  <path class="arrow" d="M130 102 H178"/>
  <path class="arrow" d="M260 102 C300 102 300 30 338 30"/><path class="arrow" d="M260 102 C300 102 300 78 338 78"/>
  <path class="arrow" d="M260 102 C300 102 300 126 338 126"/><path class="arrow" d="M260 102 C300 102 300 174 338 174"/>
  <rect x="340" y="12" width="150" height="36" class="box"/><text x="352" y="35" class="mono">Value::Null</text>
  <rect x="340" y="60" width="150" height="36" class="ok"/><text x="352" y="83" class="mono">Value::Int(n)</text>
  <rect x="340" y="108" width="150" height="36" class="box"/><text x="352" y="131" class="mono">Value::Text(s)</text>
  <rect x="340" y="156" width="150" height="36" class="box"/><text x="352" y="179" class="mono">Value::Bool(b)</text>
  <text x="505" y="83" class="lbl">n = 42, this arm runs</text>
</svg>`, caption: 'Exactly one arm runs. The pattern decides which, and binds the data inside to a name.' },
        { h: 'Match must cover everything' },
        'Leave out an arm and the program does not compile. Run this one and read the error. It names the variant you forgot.',
        { code: rs`
enum Light { Red, Yellow, Green }

fn action(l: Light) -> &'static str {
    match l {
        Light::Red => "stop",
        Light::Green => "go",
    }
}

fn main() {
    println!("{}", action(Light::Yellow));
}`, run: true, expect: 'compile-error' },
        'This is called **exhaustiveness**. When you add a variant to an enum later, the compiler points at every `match` that does not handle it yet. A `_` arm catches "everything else", but it also turns that check off. Use it only when you mean "all the rest".',
        { note: '`&\'static str` in that example is a string slice that lives for the whole program, like any text in quotes. You will meet the `\'static` part properly later.', title: 'About &\'static str' },
      ],
    },
    {
      type: 'read', id: 'option', title: 'Option instead of null',
      blocks: [
        'In C, Java or Go, a pointer or reference can be null, and nothing forces you to check. If you forget once, the program crashes. Tony Hoare, who invented null, called it his "billion-dollar mistake". Rust has no null. Instead it has an enum from the standard library:',
        { code: rs`
enum Option<T> {
    None,       // no value
    Some(T),    // a value of type T
}`, file: 'the standard library (simplified)' },
        'The `<T>` means "any type": `Option<u32>`, `Option<String>`, `Option<&str>`. An `Option<u32>` is a different type from `u32`, so you cannot use it as a number until you look inside. The type itself tells the reader that the value might be missing.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="On the left, a C pointer that might be null leads to a crash when used without a check. On the right, Rust's Option forces a match with two arms, Some and None, before you reach the value">
  <text x="10" y="20" class="t">null (C, Java)</text>
  <rect x="10" y="35" width="130" height="40" class="box"/><text x="22" y="60" class="mono">user_ptr</text>
  <path class="arrow" d="M140 55 H200"/>
  <rect x="202" y="35" width="90" height="40" class="err"/><text x="247" y="60" text-anchor="middle" class="mono">NULL</text>
  <text x="10" y="105" class="lbl">user_ptr->name compiles fine</text><text x="10" y="123" class="lbl">and crashes at run time</text>
  <text x="340" y="20" class="t">Option (Rust)</text>
  <rect x="340" y="35" width="140" height="40" class="hot"/><text x="352" y="60" class="mono">Option&lt;&amp;str&gt;</text>
  <path class="arrow" d="M480 55 C520 55 520 35 548 35"/><path class="arrow" d="M480 55 C520 55 520 90 548 90"/>
  <rect x="550" y="18" width="80" height="34" class="ok"/><text x="590" y="40" text-anchor="middle" class="mono">Some(n)</text>
  <rect x="550" y="74" width="80" height="34" class="box"/><text x="590" y="96" text-anchor="middle" class="mono">None</text>
  <text x="340" y="140" class="lbl">you must say what happens in both cases,</text><text x="340" y="158" class="lbl">or the program does not compile</text>
</svg>`, caption: 'The missing case moves from a crash at run time to an error at compile time.' },
        'There are three common ways to open an `Option`:',
        { code: rs`
fn find(ids: &[u32], wanted: u32) -> Option<usize> {
    for i in 0..ids.len() {
        if ids[i] == wanted {
            return Some(i);
        }
    }
    None
}

fn main() {
    let ids = [10, 20, 30];

    // 1. match: handle both cases
    match find(&ids, 20) {
        Some(i) => println!("found at index {i}"),
        None => println!("not found"),
    }

    // 2. if let: only care about one case
    if let Some(i) = find(&ids, 30) {
        println!("30 is at {i}");
    }

    // 3. unwrap_or: a default for None
    let pos = find(&ids, 99).unwrap_or(0);
    println!("pos = {pos}");
}`, run: true },
        '`if let PATTERN = value { ... }` is a `match` with one arm you care about and an implicit "otherwise do nothing" (or an `else`). Use it when listing every case would be noise.',
        { note: '`.unwrap()` opens an `Option` and **panics** (deliberately crashes the program) on `None`. It is fine in tests and quick experiments. In real code, prefer `match`, `if let` or `unwrap_or`. The next lesson covers better ways to handle a missing value.', title: 'unwrap' },
        { pg: 'In SQL, any column without `NOT NULL` may hold `NULL`. Postgres keeps no special NULL value inside the column. Each row has a small **null bitmap** in its header, one bit per column, and a null column takes no space in the row at all. Like `Option`, this keeps "present or not" separate from the value.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-match-bind', q: 'What does this print?', wrap: true, code: rs`
let v: Option<i32> = Some(4);
match v {
    Some(n) => println!("{}", n * 10),
    None => println!("none"),
}`, choices: ['`Some(40)`', '`40`', '`none`'], answer: 1,
          explain: 'The pattern `Some(n)` binds the inner value to `n`, which is a plain `i32`. `n * 10` is 40.' },
        { id: 'q-exhaustive', q: 'You add a variant `Float(f64)` to `enum Value`. What happens to a `match` that lists the other four variants and has no `_` arm?', choices: ['Nothing, `Float` values are skipped', 'It no longer compiles until you handle `Float`', 'It panics when it sees a `Float`'], answer: 1,
          explain: 'Matches must be exhaustive. The compiler lists the missing pattern, so every place that needs updating is found for you.' },
        { id: 'q-option-add', q: 'What happens here?', wrap: true, expect: 'compile-error', code: rs`
let a: Option<u32> = Some(2);
let b = a + 1;
println!("{b}");`, choices: ['It prints `3`', 'It prints `Some(3)`', 'It does not compile: you cannot add a number to an `Option<u32>`'], answer: 2,
          explain: '`Option<u32>` is a different type from `u32`. You must look inside first (match, if let, unwrap_or) before using the number.' },
        { id: 'q-iflet', q: 'What does this print?', wrap: true, code: rs`
let name: Option<&str> = None;
if let Some(n) = name {
    println!("hello {n}");
} else {
    println!("who?");
}`, choices: ['`hello `', '`who?`', 'Nothing'], answer: 1,
          explain: '`None` does not match `Some(n)`, so the `else` branch runs.' },
      ],
    },
    {
      type: 'task', id: 't-enum', kind: 'build', title: 'Model choices with an enum',
      file: 'p1_10a_value.rs',
      blocks: [
        'The file has the `Value` enum from the first section. Write `type_name` and `render`, each with one `match`. `render` must print values the way psql does: `t` and `f` for booleans, an empty string for null.',
      ],
      newHere: [
        { name: '`enum Value { Null, Int(i64), Text(String), Bool(bool) }`', what: 'A `Value` is exactly one of four variants. `Int`, `Text` and `Bool` each carry one piece of data, and `Null` carries nothing.' },
        { name: '`Value::Int(1)`', what: 'It builds an `Int` value holding the number 1. `::` reaches the variant inside the enum.' },
        { name: '`for v in &row`', what: 'The loop borrows the Vec, so each `v` is a `&Value` and `row` stays usable (lesson 1.7).' },
        { name: '`match v { ... }`', what: '`match` compares `v` with one pattern per arm and runs the first arm that fits. Each arm is `pattern => value`, with commas between arms.' },
        { name: '`String::new()`', what: 'An empty `String` allocates nothing until text is added (lesson 1.5).' },
        { name: '`n.to_string()` on a number', what: 'It turns a number into its text form, so `42` becomes the String `"42"`.' },
      ],
      starter: A_STARTER, tests: A_TESTS, solution: A_SOLUTION,
      why: [
        { name: '`let name = match v { ... }; name.to_string()`',
          what: 'Each arm gives a `&str` literal. The one `to_string()` at the end turns the chosen word into a `String`.',
          why: 'Writing `.to_string()` in all four arms also works, but repeats it. The function returns `String` to match `render`. Returning `&\'static str` would avoid the allocation, and the course explains `\'static` later.' },
        { name: '`Value::Int(_)`',
          what: 'It matches the `Int` variant and ignores the number inside.',
          why: '`type_name` only needs the variant. `_` says "there is data here, and I do not need it", so the compiler gives no unused-variable warning.' },
        { name: '`Value::Text(s) => s.clone()`',
          what: '`v` is a `&Value`, so Rust binds `s` as a `&String`, a reference to the text inside the enum. `s.clone()` makes an owned copy.',
          why: 'The function returns an owned `String`, and you cannot move the text out of a value you only borrowed. `s.to_string()` would make the same copy.' },
        { name: '`Value::Bool(true)` and `Value::Bool(false)` as two arms',
          what: 'Patterns can contain values, so each arm matches one exact boolean.',
          why: '`Value::Bool(b) => if *b { ... } else { ... }` works too. Two arms keep each case on one line, and the compiler checks that both booleans are covered.' },
        { name: '`Value::Null => String::new()`',
          what: 'Null prints as an empty cell, as in psql.',
          why: '`String::new()` makes empty text without any allocation. `"".to_string()` gives the same result.' },
      ],
      hints: [
        'Start with `match v { ... }` and one arm per variant. Write the arms first with `todo!()` in each, and let the compiler tell you if one is missing.',
        'When you need the variant and can ignore its data, put `_` inside the pattern: `Value::Int(_) => "integer"`.',
        'In `render`, bind the data: `Value::Int(n) => n.to_string()`. For `Text(s)`, `s` is a `&String` (you matched on a reference), so make an owned copy with `s.clone()`.',
        'Patterns can contain values too. Two arms `Value::Bool(true) => ...` and `Value::Bool(false) => ...` cover both booleans, and the compiler knows they are exhaustive.',
        { code: rs`
fn render(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::Int(n) => n.to_string(),
        // Text, and the two Bool arms
    }
}` },
      ],
      after: [
        'This `Value` enum is close to what minipg will use for a cell. In Postgres the equivalent is a `Datum` plus a type id plus the null bit.',
      ],
    },
    {
      type: 'task', id: 't-option', kind: 'build', title: 'Return Option',
      file: 'p1_10b_option.rs',
      blocks: [
        'Write three functions that might have no answer. Return `None` for "nothing here" instead of a special value such as an empty string or `0`.',
        { code: rs`
find_name(&users, 7)    // Some("grace")
find_name(&users, 99)   // None
first_word("   ")       // None`, file: 'what the tests expect' },
      ],
      newHere: [
        { name: '`(1, String::from("ada"))`', what: 'A **tuple** groups a few values by position, each with its own type. Its type here is `(u32, String)`. You read the parts with `.0` and `.1`, or split them into names with a pattern.' },
        { name: '`users: &[(u32, String)]`', what: 'It is a slice of tuples. `&users` lends the whole Vec as a slice (lesson 1.8).' },
        { name: '`Option<&str>`', what: 'It is either `Some(text)` or `None`. The text is borrowed from the users list.' },
        { name: '`Some(...)` and `None`', what: 'They are the two variants of `Option`. Rust makes them available everywhere, so you write them without `Option::`.' },
        { name: '`fn users()` in the tests', what: '`users()` is a helper with no `#[test]` above it, so it is not a test itself. Each test calls it to get a fresh list of users.' },
        { name: '`find_name(&[], 1)` in the tests', what: '`&[]` is an empty slice, a list with no users at all.' },
      ],
      starter: B_STARTER, tests: B_TESTS, solution: B_SOLUTION,
      why: [
        { name: '`for (user_id, name) in users`',
          what: 'The pattern `(user_id, name)` splits each tuple into two names. The loop borrows the slice, so `user_id` is a `&u32` and `name` is a `&String`.',
          why: 'Names read better than `user.0` and `user.1`.' },
        { name: '`*user_id == id`',
          what: '`*` follows the reference, and `==` compares the number with `id`.',
          why: '`user_id` is an address and `id` is a number. The `*` makes both sides numbers.' },
        { name: '`return Some(name.as_str())`',
          what: '`as_str()` gives a `&str` view of the String. `Some` wraps it.',
          why: 'The answer borrows the name from the caller\'s list, so nothing is copied. Returning `Option<String>` would need a `clone` of the name.' },
        { name: '`None` after the loop',
          what: 'The loop finished without a match, so there is no answer.',
          why: '`None` says "missing" in the type. An empty string or `0` would look like a real name or id.' },
        { name: '`match find_name(users, id)` in `name_or_unknown`',
          what: 'It reuses `find_name` and turns each case into a `String`.',
          why: 'The search stays in one place. `find_name(users, id).unwrap_or("unknown").to_string()` does the same in one line.' },
        { name: '`line.split_whitespace().next()`',
          what: '`split_whitespace()` is an iterator over the words, skipping any run of spaces. `.next()` asks for the first word and gives `Option<&str>`.',
          why: '`.next()` already returns `None` when there are no words, which is the answer the function needs. A hand-written loop like lesson 1.8 would also need to skip the leading spaces.' },
      ],
      hints: [
        'In `find_name`, loop over the users. `for (user_id, name) in users` gives you a reference to each tuple, split into its two parts.',
        'Inside that loop `user_id` is a `&u32`. Compare the number it points to with `*user_id == id`. When it matches, `return Some(...)` straight away. After the loop, return `None`.',
        'The function returns `Option<&str>` but `name` is a `&String`. `name.as_str()` gives the `&str`, so return `Some(name.as_str())`.',
        '`name_or_unknown` can reuse `find_name` and `match` on the result, turning `Some(name)` into `name.to_string()` and `None` into `"unknown".to_string()`.',
        'In `first_word`, `line.split_whitespace()` gives the words one at a time, skipping any spaces. Its `.next()` already returns an `Option<&str>`, which is `None` when there are no words.',
      ],
    },
    {
      type: 'read', id: 'layout', title: 'Enums in memory: a tag and a payload',
      blocks: [
        'To know at run time which variant a value is, the program stores a small number next to the data. Run this:',
        { code: rs`
use std::mem::size_of;

#[allow(dead_code)]
enum Direction { North, East, South, West }

#[allow(dead_code)]
enum Small { Null, Int(i64), Bool(bool) }

fn main() {
    println!("Direction: {} byte", size_of::<Direction>());
    println!("Small: {} bytes", size_of::<Small>());
    println!("Option<u8>: {}  Option<u32>: {}  Option<i64>: {}",
        size_of::<Option<u8>>(), size_of::<Option<u32>>(), size_of::<Option<i64>>());
    println!("Box<i64>: {}  Option<Box<i64>>: {}", size_of::<Box<i64>>(), size_of::<Option<Box<i64>>>());
    println!("&i64: {}  Option<&i64>: {}", size_of::<&i64>(), size_of::<Option<&i64>>());
}`, run: true },
        '`Box<i64>` is an `i64` stored on the heap. The box itself is the 8-byte address of that heap block, and it frees the block when dropped. You will use `Box` later in the course. `#[allow(dead_code)]` silences the warning about variants that are never built, as in lesson 1.9.',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Byte grids. Small Int 42: tag 1 in byte 0, seven padding bytes, the i64 in bytes 8 to 15. Small Bool true: tag 2, the bool in byte 1, the rest unused. Option of Box: just the 8-byte pointer, where the value zero means None">
  <text x="10" y="18" class="lbl">byte</text>
  <text x="140" y="18" text-anchor="middle" class="lbl">0</text><text x="170" y="18" text-anchor="middle" class="lbl">1</text><text x="350" y="18" text-anchor="middle" class="lbl">8</text><text x="590" y="18" text-anchor="middle" class="lbl">16</text>
  <text x="10" y="50" class="mono">Int(42)</text>
  <rect x="140" y="28" width="30" height="34" class="hot"/><text x="155" y="50" text-anchor="middle" class="mono">1</text>
  <rect x="170" y="28" width="180" height="34" class="ghost"/><text x="260" y="50" text-anchor="middle" class="lbl">padding</text>
  <rect x="350" y="28" width="240" height="34" class="box"/><text x="470" y="50" text-anchor="middle" class="mono">42 (i64)</text>
  <text x="10" y="100" class="mono">Bool(true)</text>
  <rect x="140" y="78" width="30" height="34" class="hot"/><text x="155" y="100" text-anchor="middle" class="mono">2</text>
  <rect x="170" y="78" width="30" height="34" class="box"/><text x="185" y="100" text-anchor="middle" class="mono">1</text>
  <rect x="200" y="78" width="390" height="34" class="ghost"/><text x="395" y="100" text-anchor="middle" class="lbl">unused: the size is set by the largest variant</text>
  <text x="140" y="132" class="lbl">tag: which variant (0 Null, 1 Int, 2 Bool)</text>
  <text x="10" y="190" class="mono">Option&lt;Box&lt;i64&gt;&gt;</text>
  <rect x="140" y="168" width="240" height="34" class="lend"/><text x="260" y="190" text-anchor="middle" class="mono">address, never 0</text>
  <text x="400" y="182" class="lbl">no separate tag, the pointer</text><text x="400" y="198" class="lbl">value 0 means None</text>
  <text x="140" y="236" class="lbl">a Box or a &amp; can never be null, so Rust reuses the forbidden value 0 for None</text>
</svg>`, caption: 'An enum is a tag plus room for its largest variant. If the payload has an impossible value, Rust hides the tag there.' },
        { terms: [
          ['tag', 'A small hidden number (also called the discriminant) that says which variant is stored.'],
          ['payload', 'The data the variant carries. The enum reserves room for the largest one.'],
          ['niche', 'A bit pattern a type can never have, like 0 for a reference or 2 for a bool. Rust can use it to store the tag for free.'],
        ] },
        { mem: '`Option<u32>` is 8 bytes: a tag, padding to keep the `u32` aligned, then the `u32`. But `Option<&T>` and `Option<Box<T>>` are 8 bytes, the same as the pointer alone, because a real reference is never 0. So `None` compiles to the same bits as a C null pointer. You get the safety of `Option` at no extra cost, and the compiler forces the check that C lets you skip.', title: 'Null pointers, made safe' },
        { deep: [
          'A `String` has a niche too: its capacity can never be larger than the biggest `isize`. Rust uses those impossible capacity values to store the tag, so `Option<String>` is 24 bytes, the same as `String`, and even the four-variant `Value` with `Text(String)` fits in 24 bytes.',
          'You never have to think about this to write correct code. This trick is why enums are cheap enough to use everywhere, even in the hot paths of a database.',
        ], title: 'How far this goes' },
      ],
    },
    {
      type: 'task', id: 't-match', kind: 'build', title: 'Match on everything',
      file: 'p1_10c_meta.rs',
      blocks: [
        'psql\'s backslash commands fit an enum well. Each line is exactly one command, and some commands carry data (`\\d users` carries the table name). Write the parser and two small questions about a command.',
        'In `quits`, write every variant out, with no `_` arm. Then try adding a variant like `Timing` to the enum and watch the compiler find the match you need to update.',
      ],
      newHere: [
        { name: '`#[derive(Debug, PartialEq)]`', what: '`PartialEq` asks the compiler to write `==` for this enum. Two values are equal when they are the same variant with equal data. The tests need it, because `assert_eq!` compares with `==`.' },
        { name: '`Describe(String)` and `Unknown(String)`', what: 'These variants carry a String, the table name or the command that was not recognised.' },
        { name: '`"\\\\q"`', what: 'Inside quotes, a backslash starts an escape, so a real backslash is written `\\\\`. `"\\\\q"` is the two characters `\\` and `q`.' },
        { name: '`for line in ["\\\\q", "\\\\?", ...]`', what: 'It loops over an array of string literals, one line at a time.' },
        { name: '`{line:<10}`', what: 'It pads `line` with spaces to 10 characters, lined up on the left. That keeps the output in columns.' },
        { name: '`if let`', what: '`if let` is a one-pattern `match` with an optional `else` (see "Option instead of null" above).' },
      ],
      starter: C_STARTER, tests: C_TESTS, solution: C_SOLUTION,
      why: [
        { name: '`let mut words = line.split_whitespace();`',
          what: '`words` is an iterator over the words of the line.',
          why: 'Each `.next()` moves the iterator forward, which changes it, so it must be `mut`. Keeping it in a variable lets the `\\\\d` arm ask for the second word.' },
        { name: '`words.next().unwrap_or("")`',
          what: 'It gives the first word, or empty text when the line has no words.',
          why: 'An empty command matches no known pattern and ends up as `Unknown("")`, with no special case.' },
        { name: '`match command { "\\\\q" => ..., other => ... }`',
          what: 'It matches a `&str` against string patterns. The last arm, `other`, matches anything and names the value.',
          why: 'Text has endless possible values, so a match on text always needs a catch-all arm. Naming it `other` lets the arm put the command into `Unknown`.' },
        { name: 'A `match` inside the `"\\\\d"` arm',
          what: 'It asks for the second word and handles `Some(table)` and `None`.',
          why: 'The result depends on whether a table name follows, and a nested match says that directly.' },
        { name: '`quits` lists every variant',
          what: '`|` joins several patterns into one arm: `Meta::Help | Meta::ListTables | ...`.',
          why: 'With no `_` arm, adding a new variant makes this match fail to compile until you decide what it does. `*m == Meta::Quit` would also be correct, using `PartialEq`. The task asks for the full match so you see that check work.' },
        { name: '`if let Meta::Describe(table) = m { Some(table.as_str()) } else { None }`',
          what: 'It pulls the table name out of `Describe` and returns a view of it. Every other variant gives `None`.',
          why: 'Only one variant matters here. A full `match` would list four arms that all say `None`.' },
      ],
      hints: [
        'Split the line into words with `line.split_whitespace()`, and keep the iterator in a `let mut words`. The first `words.next()` is the command. A second `words.next()` would be the table name.',
        'You can `match` on a `&str` with string patterns: `"\\\\q" => Meta::Quit`. In Rust source, a backslash inside quotes is written twice, so `"\\\\q"` is the two characters backslash and q.',
        '`words.next()` gives an `Option<&str>`. Use `unwrap_or("")` for the command (an empty line becomes `Unknown("")`), and `match` on the second `words.next()` for `\\d`: `Some(table)` or `None`.',
        { code: rs`
match command {
    "\\q" => Meta::Quit,
    // \? and \dt
    "\\d" => match words.next() {
        Some(table) => Meta::Describe(table.to_string()),
        None => Meta::Unknown(command.to_string()),
    },
    other => Meta::Unknown(other.to_string()),
}` },
        'For `table_of`, use `if let Meta::Describe(table) = m { Some(table.as_str()) } else { None }`. For `quits`, one arm returns `true` and one arm joins the other four variants with `|`.',
      ],
      after: [
        'In part 3 the minipg REPL starts with `if line == "\\q"` checks. When it grows, you will refactor it into exactly this enum, and `match` will make sure every command is handled.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-struct-enum', q: 'In one sentence each: what is a struct, and what is an enum?', a: 'A struct holds all of its fields at once ("this and that"). An enum holds exactly one of its variants at a time ("this or that"), and each variant may carry its own data.' },
        { id: 'r-option', q: 'Why is `Option<T>` safer than a nullable pointer?', a: '`Option<T>` is a different type from `T`, so you cannot use the value until you handle the `None` case (match, if let, unwrap_or). Forgetting is a compile error instead of a crash.' },
        { id: 'r-enum-mem', q: 'Draw an enum `{ Null, Int(i64), Bool(bool) }` holding `Int(42)` in memory.', draw: true,
          a: 'A tag (here 1 for Int) in the first byte, padding to byte 8, then the i64 42 in bytes 8 to 15. That is 16 bytes in total: the tag plus aligned room for the largest variant.' },
        { id: 'r-niche', q: 'Why is `Option<&T>` the same size as `&T`?', a: 'A reference can never be 0. Rust uses 0 to mean `None`, so no separate tag is needed. It is a null pointer underneath, but the type system forces you to check it.' },
        { id: 'r-exhaustive', q: 'What does exhaustiveness give you, and what does a `_` arm cost?', a: 'The compiler checks every match covers every variant, so adding a variant shows you every place to update. A `_` arm covers "the rest", which also hides new variants from that check.' },
      ],
    },
  ],
};
