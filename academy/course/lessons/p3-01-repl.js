const rs = String.raw;

const S1 = rs`
use std::io::{self, Write};

fn main() {
    print!("minipg=> ");
    io::stdout().flush().expect("could not write to the terminal");

    let mut line = String::new();
    io::stdin()
        .read_line(&mut line)
        .expect("could not read your input");

    println!("{}", line.trim_end());
}
`;

const S2 = rs`
use std::io::{self, Write};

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
        println!("{line}");
    }
}
`;

const S3 = rs`
use std::io::{self, Write};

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
        if line == "\\q" {
            break;
        }
        println!("{line}");
    }
}
`;

const S4 = rs`
use std::io::{self, Write};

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
            // A meta-command, like psql's. Only the first word counts: "\q now" is "\q".
            let command = line.split_whitespace().next().unwrap_or(line);
            if command == "\\q" {
                break;
            }
            println!("invalid command {command}");
            println!("Try \\? for help.");
            continue;
        }
        println!("{line}");
    }
}
`;

const PROMPT_TESTS = rs`
// Step 1: the prompt. Read these tests before you write code: they are the spec.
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
fn echoes_the_line_you_type() {
    let out = common::run("hello\n");
    assert!(
        out.stdout.starts_with("minipg=> hello\n"),
        "after the prompt, minipg should print the line it read, then a newline. It printed {:?}",
        out.stdout
    );
}
`;

const LOOP_TESTS = rs`
// Step 2: keep reading until the input ends.
mod common;

#[test]
fn prompts_again_after_each_line() {
    let out = common::run("select 1\nselect 2\n");
    assert_eq!(
        out.stdout, "minipg=> select 1\nminipg=> select 2\nminipg=> ",
        "minipg should print a prompt, echo the line, and repeat; at the end of input it stops"
    );
}

#[test]
fn stops_at_the_end_of_input() {
    let out = common::run("a\n");
    assert!(out.finished, "minipg was still running 3 seconds after its input ended. Check what read_line returns at the end of input.");
}

#[test]
fn ignores_blank_lines_and_extra_spaces() {
    let out = common::run("\n   \n  a  \n");
    assert_eq!(
        out.stdout, "minipg=> minipg=> minipg=> a\nminipg=> ",
        "blank lines should only print a new prompt, and spaces around a line should be trimmed"
    );
}
`;

const QUIT_TESTS = rs`
// Step 3: \q quits.
mod common;

#[test]
fn backslash_q_quits() {
    let out = common::run("a\n\\q\nb\n");
    assert!(out.finished, "minipg should exit after \\q");
    assert_eq!(
        out.stdout, "minipg=> a\nminipg=> ",
        "after \\q minipg should stop at once: no more prompts, and \"b\" should never be read"
    );
}

#[test]
fn backslash_q_with_spaces_around_it_quits() {
    let out = common::run("  \\q  \nb\n");
    assert_eq!(out.stdout, "minipg=> ", "\"  \\q  \" is still \\q once trimmed");
}
`;

const UNKNOWN_TESTS = rs`
// Step 4: unknown meta-commands answer like psql does.
mod common;

#[test]
fn unknown_command_says_so() {
    let out = common::run("\\foo\n");
    assert_eq!(
        out.stdout, "minipg=> invalid command \\foo\nTry \\? for help.\nminipg=> ",
        "an unknown backslash command should print two lines, like psql, then prompt again"
    );
}

#[test]
fn only_the_first_word_is_the_command() {
    let out = common::run("\\dt users\n");
    assert!(
        out.stdout.contains("invalid command \\dt\n"),
        "the command is the first word only (\\dt), not the whole line. Got {:?}",
        out.stdout
    );
}

#[test]
fn backslash_q_followed_by_a_word_still_quits() {
    let out = common::run("\\q now\nb\n");
    assert_eq!(out.stdout, "minipg=> ", "\\q now is the \\q command, so minipg should quit");
}
`;

export default {
  goal: 'Understand how a program talks to the terminal through byte streams, then build the first piece of minipg: a prompt like psql that reads your commands.',
  sections: [
    {
      type: 'read', id: 'streams', title: 'A program talks through three streams',
      blocks: [
        'When you type into `psql`, the program reads your bytes from one stream and writes its answer, also as bytes, to another stream.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="The terminal sends keystrokes into stdin, file descriptor 0. The program writes to stdout, descriptor 1, and stderr, descriptor 2, which go back to the terminal">
  <rect x="10" y="60" width="150" height="80" rx="3" class="box"/><text x="85" y="95" text-anchor="middle" class="t">terminal</text><text x="85" y="115" text-anchor="middle" class="lbl">you type here</text>
  <rect x="440" y="40" width="190" height="120" rx="3" class="hot"/><text x="535" y="95" text-anchor="middle" class="t">minipg process</text><text x="535" y="115" text-anchor="middle" class="lbl">reads, thinks, writes</text>
  <path class="arrow" d="M160 75 H438"/><text x="300" y="68" text-anchor="middle" class="mono">stdin  (fd 0)</text>
  <path class="arrow" d="M438 115 H162"/><text x="300" y="108" text-anchor="middle" class="mono">stdout (fd 1)</text>
  <path class="arrow" d="M438 145 H162"/><text x="300" y="138" text-anchor="middle" class="mono">stderr (fd 2)</text>
  <text x="300" y="185" text-anchor="middle" class="lbl">each stream is a row of bytes, one after another</text>
</svg>`, caption: 'Every process starts with these three open. The numbers are file descriptors.' },
        { terms: [
          ['stream', 'A stream is a row of bytes you read or write in order, like a pipe.'],
          ['file descriptor', 'The operating system numbers each file or stream a process opens. 0, 1 and 2 are always stdin, stdout and stderr.'],
          ['end of input', 'The stream has no more bytes. In a terminal you send it with Ctrl+D. A piped file ends on its own.'],
        ] },
        { mem: 'Writing to the terminal is a **system call**. Your program asks the operating system to do the write, and that is slow compared to normal code. So when you call `print!`, Rust puts your bytes in a buffer in memory and sends the buffer in batches, usually when it sees a newline.' },
        'A prompt has no newline, so it can stay in the buffer and never appear on screen. To fix this, you **flush** stdout, which tells Rust to send the buffer now.',
        { code: rs`
use std::io::{self, Write};

fn main() {
    print!("minipg=> ");              // sits in the buffer: no newline
    io::stdout().flush().unwrap();    // now it is sent
    println!("(the prompt is out)");  // println! ends with a newline
}`, run: true },
        { terms: [
          ['`use std::io::{self, Write};`', '`use` brings names into scope (lesson 1.13), and the braces list several from `std::io`. `self` is the module `io` itself, so `io::stdout()` works. `Write` is a trait (lesson 1.14) that gives output streams their `flush` method.'],
          ['`print!`', '`print!` works like `println!` but adds no newline at the end.'],
          ['`io::stdout()`', '`io::stdout()` returns a handle to your process\'s stdout. You call methods like `flush` on it.'],
          ['`.unwrap()`', '`.unwrap()` takes the value out of the `Result` that `flush` returns. On an error it stops the program (lesson 1.11).'],
        ] },
      ],
    },
    {
      type: 'read', id: 'reading', title: 'Reading a line',
      blocks: [
        '`read_line` reads bytes from stdin up to and including the next newline, and **appends** them to a `String` you lend it. It returns how many bytes it read.',
        { code: rs`
use std::io;

fn main() {
    let mut line = String::new();
    let n = io::stdin().read_line(&mut line).unwrap();
    println!("read {n} bytes: {line:?}");

    let n = io::stdin().read_line(&mut line).unwrap();
    println!("read {n} bytes: {line:?}");

    let n = io::stdin().read_line(&mut line).unwrap();
    println!("read {n} bytes: {line:?}");
}`, run: true, stdin: 'select\n\\q\n' },
        { terms: [
          ['`io::stdin()`', '`io::stdin()` returns a handle to your process\'s stdin, the stream you read from.'],
          ['`read_line(&mut line)`', '`&mut line` lends `line` to the reader as a mutable reference (lesson 1.7), so it can add bytes. You keep ownership and can print `line` afterwards.'],
          ['`{n}` and `{line:?}`', '`{n}` prints the variable `n`. `:?` prints the **debug form** (lesson 1.5), which shows a string in quotes and a newline as `\\n`.'],
        ] },
        'Run it. The `\\n` is part of what you read. The string keeps growing because `read_line` appends to it. The third call returns `0`, which tells you the input has ended.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="The String on the stack points to a buffer on the heap holding the bytes s e l e c t and a newline">
  <text x="10" y="20" class="lbl">stack</text>
  <rect x="10" y="30" width="190" height="70" rx="3" class="hot"/>
  <text x="22" y="56" class="mono">line: String</text>
  <text x="22" y="80" class="mono">ptr | len 7 | cap 8</text>
  <path class="arrow" d="M200 65 H300"/>
  <text x="310" y="20" class="lbl">heap</text>
  <g class="mono">
  <rect x="310" y="45" width="36" height="36" class="box"/><text x="328" y="68" text-anchor="middle" class="mono">s</text>
  <rect x="346" y="45" width="36" height="36" class="box"/><text x="364" y="68" text-anchor="middle" class="mono">e</text>
  <rect x="382" y="45" width="36" height="36" class="box"/><text x="400" y="68" text-anchor="middle" class="mono">l</text>
  <rect x="418" y="45" width="36" height="36" class="box"/><text x="436" y="68" text-anchor="middle" class="mono">e</text>
  <rect x="454" y="45" width="36" height="36" class="box"/><text x="472" y="68" text-anchor="middle" class="mono">c</text>
  <rect x="490" y="45" width="36" height="36" class="box"/><text x="508" y="68" text-anchor="middle" class="mono">t</text>
  <rect x="526" y="45" width="36" height="36" class="hot"/><text x="544" y="68" text-anchor="middle" class="mono">\\n</text>
  <rect x="562" y="45" width="36" height="36" class="ghost"/>
  </g>
  <text x="10" y="125" class="lbl">7 bytes used, room for 8. When full, Rust copies to a bigger buffer and frees the old one.</text>
  <text x="10" y="145" class="lbl">trim() returns a &amp;str into these same bytes, without the newline and without copying.</text>
</svg>` },
        { mem: '`String::new()` allocates nothing. The first `read_line` asks the heap for a buffer and grows it as needed. `trim()` copies nothing. It returns a slice, a pointer and a length that skip the spaces and newline at the ends.' },
      ],
    },
    {
      type: 'read', id: 'repl', title: 'What psql does',
      blocks: [
        'A REPL is a loop. It **R**eads a line, **E**valuates it, **P**rints the answer, and **L**oops back. `psql` is a REPL, and so are Python, Node and your shell.',
        { terminal: 'minipg=> select\nselect\nminipg=> \\foo\ninvalid command \\foo\nTry \\? for help.\nminipg=> \\q' },
        'Lines that start with a backslash are **meta-commands**, which are instructions for the client program itself. `\\q` quits, `\\?` shows help, and `\\dt` lists tables. Every other line is a statement for the database.',
        { pg: 'In real Postgres the prompt is a separate program, `psql`, that sends your SQL over the network to the server. psql handles meta-commands itself and never sends them to the server (see `src/bin/psql/command.c`). minipg starts as one program and splits into client and server in part 14.' },
        { philosophy: 'We start with one `main` function, the simplest program that works. In a few steps it will get hard to read, and then we will refactor it. Until then we do not design for problems we do not have.', title: 'Start simple' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-flush', q: 'You print a prompt with `print!("minipg=> ")` and then wait for input. Nothing shows on screen. Why?', choices: ['`print!` only works in tests', 'The prompt has no newline, so it is still in the output buffer', 'stdin blocks stdout'], answer: 1,
          explain: 'Rust buffers stdout and sends it at newlines. A prompt has none, so you must call `flush()` to send it before waiting for input.' },
        { id: 'q-readline', q: 'You type `select` and press Enter. What does the string contain after `read_line`?', choices: ['`"select"`', '`"select\\n"`', '`"\\nselect"`'], answer: 1,
          explain: '`read_line` keeps the newline. That is why we `trim()` before comparing.' },
        { id: 'q-eof', q: 'How does your program find out that the input has ended (Ctrl+D)?', choices: ['`read_line` returns `Ok(0)`', '`read_line` returns an error', 'The program is killed'], answer: 0,
          explain: '`read_line` treats the end of input as a normal result and returns `Ok(0)`, meaning zero bytes read. A loop that ignores this runs forever.' },
        { id: 'q-meta', q: 'Where does real psql handle `\\q`?', choices: ['On the Postgres server', 'In psql itself, and the server never sees it', 'In the SQL parser'], answer: 1,
          explain: 'Meta-commands are for the client. psql handles them locally and sends only SQL to the server.' },
      ],
    },
    {
      type: 'task', id: 't-prompt', kind: 'build', title: 'Print the prompt and echo a line',
      focus: 'src/main.rs', tryInput: 'hello\n',
      blocks: [
        '`minipg/src/main.rs` still says Hello, world. Replace it with a program that prints the prompt `minipg=> `, reads one line, and prints that line back (without the trailing newline, then a newline).',
        'Read the tests first. In the editor, open `tests/repl_prompt.rs`. The tests start your program, type into it, and compare what it printed.',
        { terminal: 'minipg=> hello\nhello' },
      ],
      newHere: [
        { name: '`mod common;`', what: '`mod common;` loads `tests/common/mod.rs` as a module named `common`. The course wrote that file, and it holds helpers every minipg test shares.' },
        { name: '`common::run("hello\\n")`', what: '`common::run("hello\\n")` starts your compiled minipg and types `hello` and a newline into its stdin. It then closes stdin, waits for minipg to stop and returns a `Run` value. `out.stdout` is everything minipg printed, as a `String`.' },
        { name: '`assert!(condition, "message {:?}", value)`', what: '`assert!` fails the test when `condition` is `false`. The message works like `println!`, and `{:?}` shows `value` in debug form (lesson 1.5), with its quotes and `\\n`.' },
        { name: '`.starts_with("minipg=> ")`', what: '`"minipg=> hi".starts_with("minipg=> ")` is `true`. The tests use it to check the start of the output and ignore the rest.' },
        { name: '`print!`, `flush`, `read_line`', what: 'These are the three I/O calls from the reading above. `print!` writes without a newline, `flush` sends the buffer now, and `read_line` appends one line of input to a `String`.' },
        { name: '`.trim_end()`', what: '`"hello\\n".trim_end()` is `"hello"`. It drops the whitespace at the end, and a newline counts as whitespace. The result is a `&str` into the same bytes, so nothing is copied.' },
      ],
      tests: { 'tests/repl_prompt.rs': PROMPT_TESTS },
      solution: { 'src/main.rs': S1 },
      why: [
        { name: '`use std::io::{self, Write};`',
          what: '`use std::io::{self, Write};` imports the module `io` and the trait `Write`.',
          why: '`flush` is a method of the `Write` trait. Rust lets you call a trait\'s methods only when the trait is in scope. Without `Write`, the compiler says "no method named `flush` found".',
          blocks: [{ code: rs`
use std::io;           // io::stdout() works
io::stdout().flush();  // error: no method named flush (Write is not in scope)` }] },
        { name: '`print!` then `flush`',
          what: '`print!` leaves the cursor on the same line as the prompt.',
          why: 'psql waits for you to type on the same line as `minipg=> `, and `println!` would move your typing to the next line. Without a newline the buffer is not sent, so we flush by hand.' },
        { name: '`.expect("could not write to the terminal")`',
          what: '`.expect` takes the `Ok` value out of a `Result`, or stops the program with your message on an `Err` (lesson 1.11). `flush` and `read_line` both return a `Result`.',
          why: '`main` returns nothing here, so `?` cannot pass the error up. A broken terminal is rare and leaves nothing useful to do. `expect` will do until lesson 4.2 removes every `expect` from minipg.' },
        { name: '`let mut line = String::new();`',
          what: '`String::new()` makes an empty `String` that can grow. `mut` lets it change.',
          why: '`read_line` writes into this `String`, so it must be owned and mutable. A `&str` cannot grow, so `read_line` does not accept one.' },
        { name: '`read_line(&mut line)`',
          what: '`&mut line` lends the `String` to `read_line` for the length of the call.',
          why: 'Passing `line` itself would give `read_line` ownership, and we could not print it afterwards. A borrow comes back when the call ends.' },
        { name: '`line.trim_end()`',
          what: '`line.trim_end()` drops the newline you typed.',
          why: 'The `String` holds `hello\\n` and `println!` adds another `\\n`, but the test wants one. Cutting the last byte would break on the Windows `\\r\\n` and on a last line with no newline. `trim_end` handles both.' },
      ],
      hints: [
        'Three things in order: print the prompt and flush, read a line into a `String`, print the line without its newline.',
        '`print!` does not flush. Bring the `Write` trait into scope with `use std::io::{self, Write};` so you can call `io::stdout().flush()`.',
        '`read_line` needs a `&mut String` to fill: `let mut line = String::new();` then `io::stdin().read_line(&mut line)`. It returns a `Result`, and `.expect("...")` is fine for now.',
        { code: rs`
print!("minipg=> ");
io::stdout().flush().expect("could not write to the terminal");

let mut line = String::new();
io::stdin().read_line(&mut line).expect("could not read your input");

// print line without the newline at the end
` },
      ],
    },
    {
      type: 'task', id: 't-loop', kind: 'build', title: 'Loop until the input ends',
      focus: 'src/main.rs', tryInput: 'select 1\n\nselect 2\n',
      blocks: [
        'Now wrap the code in a `loop`, so minipg prompts, reads and echoes again after each line. Stop when `read_line` says it read `0` bytes.',
        '`tests/repl_loop.rs` asks for two more details. A blank line only prints a new prompt, and spaces around a line are trimmed.',
        { terminal: 'minipg=> select 1\nselect 1\nminipg=> \nminipg=> select 2\nselect 2\nminipg=> ' },
        { note: 'If you forget to stop at `0` bytes, the loop prints prompts forever at the end of input. The test stops minipg after 3 seconds and tells you.' },
      ],
      newHere: [
        { name: '`loop`, `break`, `continue`', what: '`loop { ... }` repeats forever, `break` leaves it and `continue` starts the next round (lesson 1.3).' },
        { name: '`out.finished`', what: '`out.finished` is a `bool` field of the `Run` from `common::run`. It is `false` when minipg still ran 3 seconds after its input ended and the helper had to stop it.' },
        { name: '`.trim()` and `.is_empty()`', what: '`"  a  ".trim()` is `"a"`, with the whitespace at both ends gone. `"".is_empty()` is `true`, since the text has zero bytes.' },
        { name: '`let line = line.trim();`', what: '`let line = line.trim();` is **shadowing** (lesson 1.3). The second `let` makes a new variable with the same name and hides the old one from that line on.' },
      ],
      tests: { 'tests/repl_loop.rs': LOOP_TESTS },
      solution: { 'src/main.rs': S2 },
      why: [
        { name: '`let stdin = io::stdin();`',
          what: '`let stdin = io::stdin();` gets the handle once, before the loop.',
          why: '`io::stdin()` inside the loop also works, since it returns the same shared handle each time. Naming it once makes the loop body a little shorter, as a style choice.' },
        { name: 'A new `String` in every round',
          what: '`let mut line = String::new();` sits inside the loop, so each round starts empty.',
          why: '`read_line` appends, so one `String` outside the loop would hold both lines. Calling `line.clear()` each round would fix that and reuse the heap memory. A fresh `String` is easier to read, and one small allocation per typed line costs nothing you would notice.' },
        { name: '`if bytes == 0 { break; }`',
          what: '`bytes` is how many bytes `read_line` read, and the loop stops at 0.',
          why: '`read_line` reports the end of input as `Ok(0)`, the only signal you get. A typed line always has at least its `\\n`, so 0 can only mean the end.' },
        { name: 'Shadowing `line`',
          what: 'The trimmed `&str` takes over the name `line` and points into the old `String`.',
          why: 'A second name like `trimmed` would also work. Shadowing hides the untrimmed text, so the code below cannot use it by mistake. The old `String` lives until the end of the round, because the `&str` points into it.' },
        { name: '`trim` replaces `trim_end`',
          what: 'The loop now calls `trim`, which removes whitespace at both ends.',
          why: 'The tests now want `  a  ` to print as `a`, so the spaces in front must go too.' },
        { name: '`if line.is_empty() { continue; }`',
          what: 'A blank line skips the echo and goes to the next prompt.',
          why: 'Wrapping the echo in `if !line.is_empty() { ... }` would also work. An early `continue` keeps the main path at one level of indentation. The next steps add more checks in the same style.' },
        { name: '`println!("{line}")`',
          what: '`println!("{line}")` prints the variable named inside the braces.',
          why: 'It prints the same as `println!("{}", line)`. Naming the variable in place is shorter and is the common style in modern Rust.' },
      ],
      hints: [
        'Use `loop { ... }` around the prompt, the read and the echo. `break` leaves the loop and `continue` skips to the next round.',
        'Create the `String` inside the loop, so each round starts empty. Otherwise `read_line` keeps appending.',
        'Keep what `read_line` returns: `let bytes = stdin.read_line(&mut line).expect("...");` and `break` when `bytes == 0`.',
        '`let line = line.trim();` makes a new variable that hides the old one (shadowing). Then `if line.is_empty() { continue; }`.',
      ],
    },
    {
      type: 'task', id: 't-quit', kind: 'build', title: 'Quit with \\q',
      focus: 'src/main.rs', tryInput: 'select 1\n\\q\nselect 2\n',
      blocks: [
        'Add the first meta-command. When the line is `\\q`, stop at once, without printing anything more.',
        { note: 'In a Rust string, a backslash starts an escape like `\\n`. To write one backslash, write two: `"\\\\q"` is the two characters `\\q`.' },
      ],
      newHere: [
        { name: '`"\\\\q"`', what: '`"\\\\q"` is the Rust text for a backslash then `q`. Inside double quotes, `\\` starts an escape such as `\\n`, so one real backslash is written as two.' },
        { name: '`==` on text', what: '`==` compares two texts byte by byte and gives `true` or `false`. It works between a `&str` and a string literal.' },
      ],
      tests: { 'tests/repl_quit.rs': QUIT_TESTS },
      solution: { 'src/main.rs': S3 },
      why: [
        { name: 'The check comes after `trim`',
          what: '`if line == "\\\\q"` runs on the trimmed line.',
          why: 'The test types `  \\q  ` with spaces, and the raw line also ends in `\\n`. Comparing before trimming would miss it.' },
        { name: 'The check comes before the echo',
          what: 'The `\\q` check sits above `println!("{line}")`.',
          why: 'The test expects nothing printed for `\\q`. With the echo first, minipg would print `\\q` and then quit.' },
        { name: '`break` ends the loop',
          what: '`break` leaves the loop, and `main` then ends normally.',
          why: '`std::process::exit(0)` would stop the process on the spot and skip any code after the loop. Nothing runs there yet. In part 9, minipg writes its pages to disk after the loop, and `break` lets that code run.' },
      ],
      hints: [
        'After trimming, compare the line with `\\q`. `==` works between a `&str` and a string literal.',
        'The literal for backslash-q is `"\\\\q"`.',
        { code: rs`
if line == "\\q" {
    break;
}` },
      ],
    },
    {
      type: 'task', id: 't-unknown', kind: 'build', title: 'Reject unknown commands like psql',
      focus: 'src/main.rs', tryInput: '\\foo\n\\dt users\n\\q\n',
      blocks: [
        'Any other line starting with a backslash is a meta-command minipg does not know yet. Answer exactly like psql, then prompt again:',
        { terminal: 'minipg=> \\dt users\ninvalid command \\dt\nTry \\? for help.\nminipg=> ' },
        'Only the first word is the command. `\\dt users` is the `\\dt` command with an argument, and `\\q now` still quits.',
        { note: 'Real psql prints these messages to stderr. minipg prints everything to stdout, so there is one stream to read and test.' },
      ],
      newHere: [
        { name: '`\'\\\\\'`', what: '`\'\\\\\'` is a `char`, one character in single quotes (lesson 1.3). It is a backslash, written twice for the same reason as in `"\\\\q"`.' },
        { name: '`.split_whitespace()`', what: '`"a  b\\tc".split_whitespace()` gives `a`, `b` and `c`. It splits at spaces, tabs and newlines and skips runs of them. It returns an **iterator** (lesson 1.12), a value that hands out one word each time you ask.' },
        { name: '`.next()`', what: '`.next()` asks an iterator for its next item. It returns an `Option` (lesson 1.10), `Some(word)` when there is one and `None` when the iterator is done.' },
        { name: '`.unwrap_or(default)`', what: '`.unwrap_or(default)` returns the value inside `Some`, or `default` when it is `None`. It never panics.' },
        { name: '`out.stdout.contains("...")`', what: '`out.stdout.contains("...")` is `true` when the text appears anywhere in the output. The test uses it to check one line without matching the whole output.' },
      ],
      tests: { 'tests/repl_unknown.rs': UNKNOWN_TESTS },
      solution: { 'src/main.rs': S4 },
      why: [
        { name: 'One block for all meta-commands',
          what: 'Every line that starts with a backslash goes into one `if`, and `\\q` is now handled inside it.',
          why: 'psql treats any backslash line as a meta-command. Grouping them keeps the rule in one place, where known commands run and the rest get "invalid command".' },
        { name: '`starts_with` takes a `char`',
          what: '`starts_with` accepts a `char` or a text.',
          why: '`starts_with("\\\\")` works the same. We check one character, and a `char` says exactly that.' },
        { name: '`split_whitespace().next()`',
          what: '`split_whitespace().next()` takes the first word of the line and ignores the rest.',
          why: '`line.split(\' \')` would break on tabs and on two spaces in a row. `split_whitespace` handles both, and we take one item and stop.' },
        { name: '`.unwrap_or(line)`',
          what: '`.unwrap_or(line)` falls back to the whole line if there were no words.',
          why: 'Blank lines were skipped above, so `.unwrap()` would never panic here. The course avoids `unwrap` when a safe default is at hand, because a later change could make the "impossible" case possible.' },
        { name: '`command` is a `&str`',
          what: '`command` points into the bytes of `line`, so nothing is copied.',
          why: 'We only compare and print it, so we never need to own it. Borrowing avoids a heap allocation.' },
        { name: 'Two `println!` calls, then `continue`',
          what: 'Two `println!` calls print psql\'s two lines, and `continue` skips the echo below.',
          why: 'One `println!` with a `\\n` inside would print the same bytes. Two calls mirror the two lines of the message. Without `continue`, the line would also be echoed.' },
      ],
      hints: [
        '`line.starts_with(\'\\\\\')` tells you the line is a meta-command. Handle all meta-commands inside that `if`.',
        '`line.split_whitespace()` gives an iterator over the words. `.next()` returns the first one as an `Option<&str>`.',
        'The line is not empty (you skipped those), so there is always a first word. `.unwrap_or(line)` is a safe way to get it.',
        { code: rs`
if line.starts_with('\\') {
    let command = line.split_whitespace().next().unwrap_or(line);
    if command == "\\q" {
        break;
    }
    // print the two lines here
    continue;
}` },
      ],
      after: [
        '`main` now reads input, decides what each line means, and prints the answer, all in one function. Every new command adds another `if`. In the next lesson you refactor it.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-streams', q: 'Draw a process with its three standard streams. Label each with its file descriptor number.', draw: true,
          a: 'stdin is 0 (input, from the terminal), stdout is 1 (normal output), stderr is 2 (errors). All three are byte streams the OS opens for every process.' },
        { id: 'r-flush', q: 'Why does a REPL need to flush after printing its prompt?', a: 'stdout is buffered in memory and sent at newlines, because each write is a slow system call. A prompt has no newline, so without a flush it would not appear before the program waits for input.' },
        { id: 'r-eof', q: 'What does `read_line` return at the end of input, and what happens if you ignore it?', a: '`Ok(0)`, zero bytes read. If the loop ignores it, the loop never stops and prints prompts forever.' },
        { id: 'r-meta', q: 'What is a meta-command, and who handles it in real Postgres?', a: 'A backslash command for the client itself (`\\q`, `\\?`, `\\dt`). psql handles it, and the server never sees it.' },
      ],
    },
  ],
};
