const rs = String.raw;

// ---------- the code at each step ----------

const LIB_1 = rs`
//! minipg as a library. main.rs is a thin shell around it, and tests can call it directly.

pub mod meta;
`;

const META_1 = rs`
//! Meta-commands: the backslash commands that psql handles itself, like \q.

/// A backslash command the REPL understands.
#[derive(Debug, PartialEq)]
pub enum MetaCommand {
    /// \q: leave minipg.
    Quit,
    /// A command minipg does not know. Holds its name, like "\dt".
    Unknown(String),
}

/// Reads a meta-command from a trimmed line that starts with a backslash.
/// Only the first word is the command: "\q now" is \q.
pub fn parse(line: &str) -> MetaCommand {
    let name = line.split_whitespace().next().unwrap_or(line);
    match name {
        "\\q" => MetaCommand::Quit,
        _ => MetaCommand::Unknown(name.to_string()),
    }
}
`;

const MAIN_1 = rs`
use std::io::{self, Write};

use minipg::meta::{self, MetaCommand};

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
                MetaCommand::Unknown(name) => {
                    println!("invalid command {name}");
                    println!("Try \\? for help.");
                }
            }
            continue;
        }
        println!("{line}");
    }
}
`;

const META_2 = rs`
//! Meta-commands: the backslash commands that psql handles itself, like \q.

/// A backslash command the REPL understands.
#[derive(Debug, PartialEq)]
pub enum MetaCommand {
    /// \q: leave minipg.
    Quit,
    /// \?: list the backslash commands.
    Help,
    /// A command minipg does not know. Holds its name, like "\dt".
    Unknown(String),
}

/// What \? prints. Laid out like psql's own help.
pub const HELP: &str = "General
  \\q                     quit minipg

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
        _ => MetaCommand::Unknown(name.to_string()),
    }
}
`;

const MAIN_2 = rs`
use std::io::{self, Write};

use minipg::meta::{self, MetaCommand};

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
        println!("{line}");
    }
}
`;

// ---------- tests ----------

const META_TESTS = rs`
// Refactor step: the meta-commands now live in the library, in src/meta.rs.
// These tests call the library directly. No process, no terminal: just a function call.
use minipg::meta::{self, MetaCommand};

#[test]
fn backslash_q_is_the_quit_command() {
    assert_eq!(meta::parse("\\q"), MetaCommand::Quit, "meta::parse(\"\\q\") should return MetaCommand::Quit");
}

#[test]
fn words_after_the_command_are_ignored() {
    assert_eq!(meta::parse("\\q now"), MetaCommand::Quit, "only the first word is the command, so \"\\q now\" is Quit");
}

#[test]
fn other_commands_are_unknown_and_keep_their_name() {
    assert_eq!(
        meta::parse("\\dt users"),
        MetaCommand::Unknown("\\dt".to_string()),
        "\"\\dt users\" is the unknown command \\dt: Unknown should hold just the name, \"\\dt\""
    );
}
`;

const HELP_TESTS = rs`
// Step 2: \? prints help, built on the new structure.
mod common;

use minipg::meta::{self, MetaCommand};

#[test]
fn backslash_question_mark_is_the_help_command() {
    assert_eq!(meta::parse("\\?"), MetaCommand::Help, "meta::parse(\"\\?\") should return MetaCommand::Help");
}

#[test]
fn help_text_lists_both_commands() {
    assert!(meta::HELP.contains("\\q"), "meta::HELP should mention \\q");
    assert!(meta::HELP.contains("\\?"), "meta::HELP should mention \\?");
    assert!(meta::HELP.ends_with('\n'), "meta::HELP should end with a newline, so the next prompt starts on its own line");
}

#[test]
fn help_is_printed_then_the_prompt_comes_back() {
    let out = common::run("\\?\n");
    assert_eq!(
        out.stdout,
        format!("minipg=> {}minipg=> ", meta::HELP),
        "\\? should print meta::HELP exactly once, then a new prompt"
    );
}
`;

export default {
  goal: 'See why one long main function hurts, then reshape minipg into a library with a thin main, where meta-commands are an enum you can test without starting a process.',
  sections: [
    {
      type: 'read', id: 'smell', title: 'What hurts in main',
      blocks: [
        'Here is `main` from the end of the last lesson, with each line coloured by its job. Blue lines read from and write to the terminal. Orange lines decide what a line **means**.',
        { svg: `<svg viewBox="0 0 640 300" role="img" aria-label="The main function from p3-01 with input and output lines in blue and decision lines in orange, mixed together in one function">
  <text x="10" y="18" class="lbl">src/main.rs: one function, two jobs</text>
  <rect x="10" y="28" width="420" height="262" rx="3" class="frame"/>
  <rect x="20" y="38" width="400" height="22" class="lend"/><text x="30" y="54" class="mono">print!("minipg=> "); flush</text>
  <rect x="20" y="62" width="400" height="22" class="lend"/><text x="30" y="78" class="mono">read_line(&amp;mut line)</text>
  <rect x="20" y="86" width="400" height="22" class="hot"/><text x="30" y="102" class="mono">if bytes == 0 { break }</text>
  <rect x="20" y="110" width="400" height="22" class="hot"/><text x="30" y="126" class="mono">trim, if empty { continue }</text>
  <rect x="20" y="134" width="400" height="22" class="hot"/><text x="30" y="150" class="mono">if starts_with('&#92;') { first word ...</text>
  <rect x="20" y="158" width="400" height="22" class="hot"/><text x="30" y="174" class="mono">  if command == "&#92;q" { break }</text>
  <rect x="20" y="182" width="400" height="22" class="lend"/><text x="30" y="198" class="mono">  println!("invalid command ...")</text>
  <rect x="20" y="206" width="400" height="22" class="lend"/><text x="30" y="222" class="mono">  println!("Try &#92;? for help.")</text>
  <rect x="20" y="230" width="400" height="22" class="lend"/><text x="30" y="246" class="mono">println!("{line}")</text>
  <rect x="20" y="254" width="400" height="22" class="ghost"/><text x="30" y="270" class="lbl">next command: another if, here</text>
  <rect x="450" y="60" width="18" height="14" class="lend"/><text x="476" y="72" class="lbl">talks to the terminal</text>
  <rect x="450" y="90" width="18" height="14" class="hot"/><text x="476" y="102" class="lbl">decides what a line means</text>
  <text x="450" y="150" class="lbl">To test the orange part,</text>
  <text x="450" y="168" class="lbl">you must start a whole process</text>
  <text x="450" y="186" class="lbl">and type into it.</text>
</svg>`, caption: 'The orange and blue lines are mixed together, so you cannot run the orange ones without the blue ones.' },
        'Three problems get worse with every command we add:',
        { list: [
          '**It keeps growing.** `\\?`, `\\dt`, `select` and `insert` each add another `if` inside the same loop.',
          '**It is hard to test.** The only way to check that `\\q` is understood is to start minipg and type `\\q` into it. That is slow, and a failing test cannot tell you which part broke.',
          '**The idea has no name.** "The meaning of a backslash line" is an idea, but in the code it is a few string comparisons in the middle of a loop.',
        ] },
        'A pattern in code that works but makes the next change harder is called a **smell**. Fixing it without changing what the program does is a **refactor**.',
        { philosophy: 'A refactor changes the structure of the code and keeps its behaviour. Every test from the last lesson must still pass afterwards, with the tests themselves unchanged. If one turns red, the refactor changed something it should have left alone.', title: 'Refactor under green tests' },
      ],
    },
    {
      type: 'read', id: 'shape', title: 'A library and a thin main',
      blocks: [
        'A cargo package can hold two crates at once: a **library** (`src/lib.rs`) and a **binary** (`src/main.rs`). Both are called `minipg`. The binary uses the library like any other crate, with `use minipg::...`.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Before: src/main.rs only. After: src/lib.rs declares mod meta, src/meta.rs holds MetaCommand and parse, src/main.rs uses them, and tests can call the library directly">
  <text x="10" y="20" class="t">before</text>
  <rect x="10" y="30" width="250" height="150" rx="3" class="box"/>
  <text x="24" y="54" class="mono">minipg/</text>
  <text x="40" y="76" class="mono">Cargo.toml</text>
  <text x="40" y="98" class="mono">src/</text>
  <text x="60" y="120" class="mono">main.rs</text><text x="140" y="120" class="lbl">everything</text>
  <text x="40" y="142" class="mono">tests/</text>
  <text x="60" y="164" class="mono">repl_*.rs</text><text x="140" y="164" class="lbl">run the binary</text>
  <path class="arrow" d="M270 105 H318"/>
  <text x="330" y="20" class="t">after</text>
  <rect x="330" y="30" width="300" height="194" rx="3" class="box"/>
  <text x="344" y="54" class="mono">minipg/</text>
  <text x="360" y="76" class="mono">Cargo.toml</text>
  <text x="360" y="98" class="mono">src/</text>
  <rect x="372" y="106" width="250" height="22" class="hot"/><text x="380" y="122" class="mono">lib.rs</text><text x="470" y="122" class="lbl">pub mod meta;</text>
  <rect x="372" y="130" width="250" height="22" class="hot"/><text x="380" y="146" class="mono">meta.rs</text><text x="470" y="146" class="lbl">MetaCommand, parse</text>
  <text x="380" y="170" class="mono">main.rs</text><text x="470" y="170" class="lbl">loop, read, print</text>
  <text x="360" y="192" class="mono">tests/</text>
  <rect x="372" y="198" width="250" height="22" class="ok"/><text x="380" y="214" class="mono">meta.rs</text><text x="470" y="214" class="lbl">calls the library</text>
</svg>`, caption: 'Orange marks the new files. The loop stays in main.rs, and the meaning of a backslash line moves to meta.rs.' },
        { svg: `<svg viewBox="0 0 640 140" role="img" aria-label="The binary crate main.rs and the test files both depend on the library crate, which contains the meta module">
  <rect x="10" y="20" width="170" height="44" rx="3" class="box"/><text x="95" y="40" text-anchor="middle" class="t">binary crate</text><text x="95" y="56" text-anchor="middle" class="mono">src/main.rs</text>
  <rect x="10" y="84" width="170" height="44" rx="3" class="ok"/><text x="95" y="104" text-anchor="middle" class="t">tests</text><text x="95" y="120" text-anchor="middle" class="mono">tests/meta.rs</text>
  <rect x="300" y="40" width="200" height="70" rx="3" class="hot"/><text x="400" y="62" text-anchor="middle" class="t">library crate minipg</text><text x="400" y="82" text-anchor="middle" class="mono">src/lib.rs</text><text x="400" y="100" text-anchor="middle" class="mono">mod meta</text>
  <path class="arrow" d="M180 42 L298 62"/><text x="200" y="38" class="lbl">use minipg::meta</text>
  <path class="arrow" d="M180 106 L298 90"/><text x="200" y="124" class="lbl">use minipg::meta</text>
  <text x="520" y="70" class="lbl">only pub items</text><text x="520" y="88" class="lbl">are visible outside</text>
</svg>`, caption: 'Both main.rs and the test files sit outside the library. They see only what it marks pub.' },
        'The meaning of a meta-command becomes a type:',
        { code: rs`
#[derive(Debug, PartialEq)]
pub enum MetaCommand {
    Quit,
    Unknown(String),
}`, file: 'src/meta.rs' },
        'Now `main` asks `meta::parse(line)` what the line means and `match`es on the answer. The compiler checks that every variant is handled. When you add a variant, it points at every `match` that forgot it.',
        { code: rs`
#[derive(Debug, PartialEq)]
enum MetaCommand {
    Quit,
    Unknown(String),
}

fn parse(line: &str) -> MetaCommand {
    let name = line.split_whitespace().next().unwrap_or(line);
    match name {
        "\\q" => MetaCommand::Quit,
        _ => MetaCommand::Unknown(name.to_string()),
    }
}

fn main() {
    println!("{:?}", parse("\\q"));
    println!("{:?}", parse("\\dt users"));
    println!("same? {}", parse("\\q now") == MetaCommand::Quit);
    println!("bytes: {}", std::mem::size_of::<MetaCommand>());
}`, run: true },
        { mem: 'An enum value is one block of memory big enough for its largest variant, plus a tag that says which variant it is. `Unknown(String)` needs 24 bytes (pointer, length, capacity). `size_of::<MetaCommand>()` is also 24, because Rust hides the tag in a value that a String can never have (a capacity too large to be real). So `Quit` costs no extra byte. The name `"\\dt"` itself lives on the heap.' },
        { terms: [
          ['crate', 'A crate is one unit Rust compiles, either a library or a binary.'],
          ['`pub`', '`pub` makes an item visible outside its module. Without it, `main.rs` and the tests cannot see it.'],
          ['`#[derive(Debug, PartialEq)]`', 'This asks the compiler to write the code for printing with `{:?}` and comparing with `==`. `assert_eq!` in tests needs both.'],
          ['`_ =>`', '`_ =>` is a `match` arm that matches any value. Here it catches every name other than `\\q`.'],
          ['`std::mem::size_of::<MetaCommand>()`', '`size_of` returns how many bytes one value of a type takes. The type goes between `::<` and `>`, because the function has no argument to learn it from.'],
        ] },
        { pg: 'psql has the same shape. `src/bin/psql/mainloop.c` reads lines. When a line starts with a backslash, it passes the line to `HandleSlashCmds` in `command.c`, which looks up the command name and calls one function per command, like `exec_command_quit`. Reading and deciding live in separate files.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-refactor', q: 'You refactor and one test from the last lesson turns red. What does that tell you?', choices: ['The test is out of date, so delete it', 'The refactor changed behaviour, which it should not', 'Refactors always break a few tests'], answer: 1,
          explain: 'A refactor keeps behaviour the same. The old tests describe that behaviour, so a red one means you changed something by accident.' },
        { id: 'q-pub', q: 'In `src/meta.rs` you wrote `fn parse(line: &str) -> MetaCommand` without `pub`. What happens when `main.rs` calls `meta::parse`?', choices: ['It works, because main.rs is in the same package', 'Compile error: the function is private', 'It works, with a warning'], answer: 1,
          explain: 'main.rs is a separate crate that uses the library from outside. It can only see items marked `pub`.' },
        { id: 'q-match', q: 'What does this print?', code: rs`
#[derive(Debug)]
enum Meta { Quit, Unknown(String) }

fn main() {
    let m = Meta::Unknown("\\dt".to_string());
    match m {
        Meta::Quit => println!("bye"),
        Meta::Unknown(name) => println!("invalid command {name}"),
    }
}`, choices: ['`invalid command \\dt`', '`bye`', '`invalid command Unknown("\\dt")`'], answer: 0,
          explain: 'The `Unknown(name)` pattern matches and binds the String inside to `name`. `{name}` prints the text, without the variant.' },
        { id: 'q-derive', q: 'Why does `MetaCommand` need `#[derive(Debug, PartialEq)]` for the tests?', choices: ['`assert_eq!` compares with `==` and prints both sides with `{:?}` when they differ', 'Every enum needs it to compile', 'It makes the enum smaller'], answer: 0,
          explain: '`PartialEq` gives `==`, `Debug` gives `{:?}`. `assert_eq!` uses both.' },
      ],
    },
    {
      type: 'task', id: 't-refactor', kind: 'refactor', title: 'Refactor: create the library and the meta module',
      focus: 'src/meta.rs', tryInput: '\\dt users\n\\q\n',
      blocks: [
        'Reshape the code without changing what it does. Read `tests/meta.rs` first. It calls `minipg::meta::parse` and compares with `MetaCommand` values.',
        { steps: [
          'Create `src/lib.rs` with one line: `pub mod meta;`. That tells Rust the library has a module whose code is in `src/meta.rs`.',
          'Create `src/meta.rs` with a `pub enum MetaCommand` (`Quit` and `Unknown(String)`) and a `pub fn parse(line: &str) -> MetaCommand`. Move the "first word" logic from main into it.',
          'In `main.rs`, add `use minipg::meta::{self, MetaCommand};` and replace the backslash `if`s with a `match meta::parse(line)`.',
        ] },
        'All the tests from the last lesson must stay green. They run the binary, so they prove the behaviour did not change.',
        { note: 'In the editor, use the file list to create `src/lib.rs` and `src/meta.rs`. Cargo finds `lib.rs` on its own, so you add nothing to `Cargo.toml`.' },
      ],
      newHere: [
        { name: '`use minipg::meta::{self, MetaCommand};`', what: 'This line brings in the module `meta` and the type `MetaCommand`, so the test can write `meta::parse` and `MetaCommand::Quit`. `minipg` is the library crate, named after the package in `Cargo.toml`.' },
        { name: '`MetaCommand::Quit`', what: '`MetaCommand::Quit` and `MetaCommand::Unknown("\\\\dt".to_string())` are two values of the enum (lesson 1.10). `::` picks a variant. `Unknown` carries a `String`, so the test builds one with `.to_string()`.' },
        { name: '`assert_eq!` on enums', what: '`assert_eq!` compares two values with `==` and prints both with `{:?}` when they differ. The type must implement `PartialEq` and `Debug`, so the reading derives both.' },
        { name: '`pub mod meta;`', what: '`pub mod meta;` declares a module named `meta` whose code lives in `src/meta.rs`. `pub` makes it visible outside the crate (lesson 1.13).' },
        { name: '`match` on text with `_`', what: '`match name { "\\\\q" => ..., _ => ... }` compares `name` with each string literal in turn. `_` matches anything, so it catches every line the arms above missed.' },
      ],
      tests: { 'tests/meta.rs': META_TESTS },
      solution: { 'src/lib.rs': LIB_1, 'src/meta.rs': META_1, 'src/main.rs': MAIN_1 },
      why: [
        { name: '`//!` and `///` comments',
          what: '`//!` documents the file or module it sits in, and `///` documents the item right below it. `cargo doc` turns these **doc comments** into web pages.',
          why: 'Plain `//` comments compile the same. Doc comments on every public item tell a library reader what each item is for. This is the usual Rust convention.' },
        { name: 'A library crate in `src/lib.rs`',
          what: '`src/lib.rs` makes the package a library as well as a program. `main.rs` and the files in `tests/` use it with `use minipg::...`.',
          why: 'A test in `tests/` cannot import from `main.rs`. It can only start the binary. With `meta` in a library, `tests/meta.rs` calls `meta::parse` in a millisecond, with no process. A `mod meta;` inside `main.rs` would split the file but give the tests nothing to call.' },
        { name: '`lib.rs` holds only `pub mod meta;`',
          what: '`lib.rs` lists the modules and holds no code of its own.',
          why: 'This is a course convention. Each module gets one job and one file, and `lib.rs` stays a table of contents as minipg grows.' },
        { name: '`parse` returns an enum',
          what: '`parse` returns a `MetaCommand`.',
          why: 'Returning the first word as text would leave main comparing strings, and a typo like `"\\\\qq"` would compile. The enum lists every command once. `match` makes the compiler check that main handles each variant.' },
        { name: '`Unknown` holds a `String`',
          what: 'The `Unknown` variant owns a copy of the command name.',
          why: 'An `Unknown(&str)` would point into someone else\'s text. Rust would then need a **lifetime** on the type (`MetaCommand<\'a>`), a marker that says how long that text lives. Owning a `String` avoids that for now, at the cost of one small copy per unknown command.' },
        { name: '`pub fn parse(line: &str) -> MetaCommand`',
          what: '`parse` borrows the line and returns a new value.',
          why: 'It only reads the line, so a borrow is enough and the caller keeps its line. `&str` also accepts a literal like `"\\\\q"`, which keeps the tests short.' },
        { name: '`match` on the first word',
          what: '`parse` matches the first word against literal patterns.',
          why: 'An `if name == "\\\\q"` chain works the same, but `match` lines up one arm per command. The `_` arm is required, because a `&str` can hold any text and `match` must cover every case.' },
        { name: '`match meta::parse(line)` in `main`',
          what: 'Main asks what the line means and reacts per variant. `MetaCommand::Unknown(name)` binds the `String` inside to the variable `name`.',
          why: 'The decision lives in `meta`, and main keeps the parts that talk to the terminal: `break` and the two `println!`. A `break` inside a match arm still leaves the `loop` around it.' },
        { name: 'The loop stays in `main.rs`',
          what: 'Reading, flushing and printing stay in `main.rs` for now.',
          why: 'This step moves one idea, the meaning of a backslash line. Small refactor steps keep every test green between them. Lesson 4.2 moves the loop into the library.' },
      ],
      hints: [
        'Start with the type. `MetaCommand` has two variants, and one carries a `String`. Add `#[derive(Debug, PartialEq)]` above it, or the tests cannot compare it.',
        '`parse` takes the trimmed line. The first word is `line.split_whitespace().next().unwrap_or(line)`, the same expression main used.',
        'Match on the first word, which is a `&str`. String literals work as patterns. `"\\\\q" => MetaCommand::Quit`, and `_` catches everything else. `Unknown` needs an owned `String`, so call `.to_string()` on the name.',
        { code: rs`
// src/main.rs, inside the loop
if line.starts_with('\\') {
    match meta::parse(line) {
        MetaCommand::Quit => break,
        MetaCommand::Unknown(name) => {
            // the two psql lines
        }
    }
    continue;
}` },
        'If main says `unresolved import minipg`, check that `src/lib.rs` exists and says `pub mod meta;`, and that `src/meta.rs` marks the enum, its variants and `parse` as `pub`.',
      ],
      after: [
        '`main` still loops and prints, but the text `\\q` now appears only in `meta`. main asks `meta`, and you can test `meta` in a millisecond without starting a process.',
      ],
    },
    {
      type: 'task', id: 't-help', kind: 'build', title: 'Add \\? help on the new structure',
      focus: 'src/meta.rs', tryInput: '\\?\n\\q\n',
      blocks: [
        'Now add a command to the new structure. Add a `Help` variant, a `HELP` text, and print it when the user types `\\?`. Read `tests/meta_help.rs` first.',
        { terminal: 'minipg=> \\?\nGeneral\n  \\q                     quit minipg\n\nHelp\n  \\?                     show help on backslash commands\nminipg=> ' },
        'Put the text in `src/meta.rs` as a constant, `pub const HELP: &str = "...";`, and end it with a newline. The test prints the prompt, your `HELP`, and the next prompt, so the exact wording is up to you as long as it mentions both commands.',
      ],
      newHere: [
        { name: '`pub const HELP: &str = "...";`', what: '`HELP` is a **constant**, a named value fixed when the program compiles. You must write out its type, and `&str` is the type of a string literal. `pub` lets `main.rs` and the tests read it as `meta::HELP`.' },
        { name: 'A string literal over several lines', what: 'A string literal can continue onto the next lines. Every line break and every space inside the quotes becomes part of the text.' },
        { name: '`.contains("\\\\q")` and `.ends_with(\'\\n\')`', what: '`contains` is `true` when the given text appears anywhere inside. `ends_with` is `true` when the text ends with the given `char` or text.' },
        { name: '`format!("minipg=> {}minipg=> ", meta::HELP)`', what: '`format!` works like `println!` but returns a `String` instead of printing it. The test builds the exact output it expects this way.' },
      ],
      tests: { 'tests/meta_help.rs': HELP_TESTS },
      solution: { 'src/meta.rs': META_2, 'src/main.rs': MAIN_2 },
      why: [
        { name: 'A `Help` variant with no data',
          what: '`Help` is a third variant next to `Quit` and `Unknown(String)`.',
          why: '`\\?` takes no argument, so the variant carries nothing. Adding it makes every `match` on `MetaCommand` incomplete, and the compiler lists each one you must update.' },
        { name: '`HELP` is a `const`',
          what: 'The help text is a constant of type `&str`.',
          why: 'A `fn help() -> String` would build a new `String` on each call for no gain. The text never changes, so it can be fixed at compile time. Its bytes sit inside the binary, and reading it allocates nothing.' },
        { name: 'The help lines start at the left edge',
          what: 'The help lines after the first are not indented to match the code around them.',
          why: 'Indentation inside the quotes would become part of the text. psql\'s help has two spaces before each command, and those are the only spaces we want.' },
        { name: 'Layout copied from psql',
          what: 'The help has the section titles `General` and `Help`, with each command padded to a column.',
          why: 'psql\'s `\\?` prints the same sections, so minipg feels like psql. The test only checks that both commands appear, so the exact wording is yours.' },
        { name: '`print!("{}", meta::HELP)`',
          what: '`print!("{}", meta::HELP)` prints the help text as it is.',
          why: '`HELP` already ends with a newline, so `println!` would add a blank line. `print!(meta::HELP)` does not compile, because the first argument of `print!` must be a literal format string. `"{}"` is that format string.' },
        { name: 'The test uses `meta::HELP`',
          what: 'The test builds its expected output with `format!("minipg=> {}minipg=> ", meta::HELP)`.',
          why: 'The test checks that main prints your constant once between two prompts. It does not fix the wording, so you can change the help text later without touching the test.' },
      ],
      hints: [
        'Add `Help` to the enum first, then build. The compiler tells you which `match` in main does not handle it yet.',
        'A string literal can span several lines, and the line breaks become part of the text. Inside it, a backslash is still written `\\\\`.',
        'In `parse`, add the arm `"\\\\?" => MetaCommand::Help`.',
        { code: rs`
// src/main.rs
MetaCommand::Help => print!("{}", meta::HELP),` },
      ],
      after: [
        'Adding a command took three small edits, and the compiler pointed at each place. Before the refactor, it meant another `if` inside the loop.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-tree', q: 'Draw minipg\'s file tree after this lesson. Which file is the library, which is the binary, and which one does `tests/meta.rs` use?', draw: true,
          a: '`src/lib.rs` (library, declares `pub mod meta`), `src/meta.rs` (MetaCommand and parse), `src/main.rs` (binary: the loop and the printing). `tests/meta.rs` uses the library with `use minipg::meta`.' },
        { id: 'r-refactor', q: 'What is a refactor, and how do you know it did not break anything?', a: 'A change to the structure of code that keeps its behaviour. The existing tests, unchanged, must all still pass.' },
        { id: 'r-enum', q: 'Why is `MetaCommand` an enum instead of comparing strings in main?', a: 'It gives the idea a name and a type. main matches on it, the compiler checks every variant is handled, and the parsing can be tested on its own.' },
        { id: 'r-size', q: 'Where are the bytes of `MetaCommand::Unknown("\\dt".to_string())`?', a: 'The enum value (24 bytes: the String\'s pointer, length and capacity, with the tag hidden in an impossible capacity) is wherever the variable is, usually the stack. The text `\\dt` is on the heap.' },
      ],
    },
  ],
};
