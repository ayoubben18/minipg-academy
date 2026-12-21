const rs = String.raw;

export default {
  goal: 'Know what rustc, cargo and tests do, read your first compiler error, and pass your first test.',
  sections: [
    {
      type: 'read', id: 'compile', title: 'From text to a program',
      blocks: [
        'Here is a whole Rust program. Press Run.',
        { code: rs`
fn main() {
    println!("Hello, minipg");
}`, run: true },
        'Two things happened. First `rustc`, the Rust compiler, read your text and turned it into machine code (instructions your CPU runs directly). Then the app started that program and showed what it printed.',
        { svg: `<svg viewBox="0 0 640 130" role="img" aria-label="main.rs goes into rustc, which writes a binary file of machine code, which the operating system runs as a process">
  <rect x="10" y="40" width="120" height="50" rx="3" class="box"/><text x="70" y="62" text-anchor="middle" class="mono">main.rs</text><text x="70" y="80" text-anchor="middle" class="lbl">text you write</text>
  <rect x="180" y="40" width="110" height="50" rx="3" class="hot"/><text x="235" y="70" text-anchor="middle" class="t">rustc</text>
  <rect x="340" y="40" width="130" height="50" rx="3" class="box"/><text x="405" y="62" text-anchor="middle" class="mono">main</text><text x="405" y="80" text-anchor="middle" class="lbl">machine code</text>
  <rect x="520" y="40" width="110" height="50" rx="3" class="ok"/><text x="575" y="62" text-anchor="middle" class="t">process</text><text x="575" y="80" text-anchor="middle" class="lbl">running</text>
  <path class="arrow" d="M130 65 H178"/><path class="arrow" d="M290 65 H338"/><path class="arrow" d="M470 65 H518"/>
  <text x="235" y="115" text-anchor="middle" class="lbl">checks types and memory rules</text>
  <text x="575" y="115" text-anchor="middle" class="lbl">the OS loads it into memory</text>
</svg>`, caption: 'Compiling happens once. After that the binary runs on its own, with no Rust installed.' },
        { mem: 'The binary is a file of bytes on disk. When you run it, the operating system copies it into memory, creates a **process** (a running program with its own memory), and jumps to the first instruction of `main`.' },
      ],
    },
    {
      type: 'read', id: 'errors', title: 'Reading a compiler error',
      blocks: [
        'Rust checks a lot before your program runs. When something is wrong, it refuses to compile and explains why. This program has a mistake. Run it and read the error.',
        { code: rs`
fn main() {
    let name = "minipg";
    println!("Hello, {nme}");
}`, run: true, expect: 'compile-error' },
        'Read errors from the top. The first line says what is wrong. The `-->` line says where (file, line, column), and the `^` points at the exact spot. Often a `help:` line suggests the fix. Fix the typo and run it again.',
        { note: 'Rust programmers spend a lot of time reading these errors. They are long because they carry the details you need for the fix. Every lesson shows you a few.' },
      ],
    },
    {
      type: 'read', id: 'cargo', title: 'Cargo and tests',
      blocks: [
        '`rustc` compiles one file. **Cargo** manages a whole project. It calls `rustc` for every file, downloads libraries if you use any, and runs tests. `minipg/` is a cargo project. These are the commands you would type in a terminal:',
        { table: { head: ['Command', 'What it does'], rows: [
          ['`cargo new minipg`', 'creates the folder with `Cargo.toml` and `src/main.rs`'],
          ['`cargo run`', 'compiles, then runs the program'],
          ['`cargo test`', 'compiles the tests and runs them'],
          ['`cargo build`', 'compiles into `target/debug/`'],
        ] } },
        'A **test** is a function marked `#[test]`. It calls your code and checks the answer with `assert_eq!(actual, expected)`. If they differ, the test fails and prints both values.',
        { code: rs`
fn double(x: i32) -> i32 {
    x * 2
}

#[test]
fn double_of_four_is_eight() {
    assert_eq!(double(4), 8, "double(4) should be 8");
}`, file: 'an example' },
        { philosophy: 'In this course the tests come first. Before you write code, read the tests for the step. They describe exactly what to build.', title: 'Tests are the spec' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-rustc', q: 'What does `rustc` produce?', choices: ['It runs your code line by line', 'A binary file of machine code', 'A text file with your code tidied up'], answer: 1,
          explain: '`rustc` is a compiler. It turns your text into machine code once. Running is a separate step, done by the operating system.' },
        { id: 'q-error', q: 'A compiler error is 20 lines long. Where do you start reading?', choices: ['The last line', 'The first line, then the `-->` location', 'Anywhere, they repeat'], answer: 1,
          explain: 'The first line says what is wrong, the `-->` line says where. Later errors are often caused by the first one.' },
        { id: 'q-assert', q: 'What happens when `assert_eq!(2 + 2, 5)` runs inside a test?', choices: ['Nothing', 'The test fails and shows both values', 'The program does not compile'], answer: 1,
          explain: 'It compiles fine. At run time the two values differ, so the test fails with a message showing left `4` and right `5`.' },
      ],
    },
    {
      type: 'task', id: 't-first', kind: 'build', title: 'Make your first test pass',
      file: 'p0_02_first.rs',
      blocks: [
        'Open the file in the editor. It has a function `greeting` with `todo!()` inside. `todo!()` compiles, but crashes if it runs. That is why the test fails.',
        'Make `greeting` return the text `Hello, minipg`. Press **Run tests** until it is green. Then press **Run** to run the `main` function.',
      ],
      newHere: [
        { name: '`// ...`', what: '`//` starts a comment. Rust ignores everything from `//` to the end of the line. Comments are notes for the people reading the code.' },
        { name: '`fn main() { ... }`', what: '`fn` starts a function, a named block of code you can run. `main` is the function where every Rust program starts. Its body sits between `{` and `}` and runs from top to bottom.' },
        { name: '`println!("{}", greeting())`', what: '`println!` prints a line of text in the terminal. The `!` marks a **macro**, which you call like a function and which writes more code for you when the program compiles. `{}` is a placeholder that Rust fills with the next value, here what `greeting()` returns.' },
        { name: '`greeting()`', what: '`greeting()` runs the body of `greeting` and hands back its result. The `()` holds the inputs, and it stays empty because this function takes none.' },
        { name: '`fn greeting() -> String`', what: 'This line declares a function called `greeting`. The `->` arrow says what type of value it gives back, here a `String`. If the body returns anything else, the program does not compile.' },
        { name: '`String`', what: 'A `String` is text that your program owns. It can grow and change, and you can hand it to other code. The next part of this step says how it differs from text in quotes.' },
        { name: '`todo!()`', what: '`todo!()` is a macro that means "not written yet". It compiles anywhere a value is expected, so the file builds. When it runs, it stops the program with a "not yet implemented" message.' },
        { name: '`#[test]` and `assert_eq!` in the tests', what: '`#[test]` marks the function below it as a test, so `cargo test` runs it. `assert_eq!(left, right, "message")` compares two values. If they differ, the test fails and prints both values and your message.' },
      ],
      starter: rs`
// Your first practice file. main is your playground: Run calls it.
fn main() {
    println!("{}", greeting());
}

// Return the text "Hello, minipg".
fn greeting() -> String {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn greeting_says_hello_to_minipg() {
        assert_eq!(greeting(), "Hello, minipg", "greeting() should return exactly Hello, minipg");
    }
`,
      solution: rs`
// Your first practice file. main is your playground: Run calls it.
fn main() {
    println!("{}", greeting());
}

// Return the text "Hello, minipg".
fn greeting() -> String {
    String::from("Hello, minipg")
}
`,
      why: [
        { name: '`"Hello, minipg"` is a `&str`',
          what: 'Text in double quotes is a **string literal** of type `&str`, read "string slice". The `&` means it is a reference, which points at text stored elsewhere without owning it. A literal\'s bytes sit inside your compiled program file and never change while it runs.',
          why: 'You cannot return the literal as it is. `greeting` promises a `String`, and a `&str` is a different type, so the compiler refuses with "mismatched types".',
          blocks: [{ code: rs`
fn greeting() -> String {
    "Hello, minipg"        // error: expected String, found &str
}` }] },
        { name: '`String::from("Hello, minipg")`',
          what: '`String::from` makes a new `String` from a `&str` by copying the literal\'s bytes into fresh memory that the `String` owns. The `::` reaches inside a type or a module, so `String::from` is the function `from` that belongs to `String`.',
          why: 'It turns the literal into the type the function promised. The caller of `greeting` gets its own text, which it can keep, change or pass on. Part 1 shows where that memory lives (the heap) and what owning it means.' },
        { name: '`greeting` returns a `String`',
          what: 'The function could return `&str` instead, written `fn greeting() -> &\'static str`. The `\'static` says the text lives as long as the program does.',
          why: 'Most functions that produce text build it while the program runs, and someone must own that text. Returning `&str` also needs the `\'static` marker, and lesson 1.8 shows where literals live and why it fits them. An owned `String` avoids the question.' },
        { name: '`.to_string()` would work too',
          what: '`"Hello, minipg".to_string()` gives the same `String` as `String::from("Hello, minipg")`.',
          why: 'We use `String::from` here because its name says what it makes. Later lessons often use `.to_string()`, which is shorter. Both are common in real Rust code.' },
        { name: 'No `;` after the last line',
          what: 'A function returns the value of its last expression when that line has no semicolon. `return String::from("...");` would do the same thing.',
          why: 'Rust code leaves out `return` on the last line by convention. Adding a `;` turns the line into a statement that gives back nothing, and the compiler then says the function returns `()` instead of `String`.' },
      ],
      hints: [
        'The function says it returns a `String`. Replace `todo!()` with an expression that makes one.',
        'Text in quotes like `"Hello, minipg"` is a `&str`, a view of text. To get an owned `String` from it, use `String::from(...)` or `.to_string()`.',
        { code: rs`
fn greeting() -> String {
    String::from("...")
}` },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-pipeline', q: 'Draw the path from `main.rs` to a running program. Name each step.', draw: true,
          a: '`main.rs` (text) goes into `rustc`, which writes a binary of machine code. The OS loads the binary into memory as a process and runs it.' },
        { id: 'r-cargo', q: 'What is the difference between `rustc` and `cargo`?', a: '`rustc` compiles files into machine code. `cargo` manages a project: it calls `rustc`, handles dependencies, and runs `cargo run`, `cargo test` and `cargo build`.' },
        { id: 'r-test', q: 'What makes a function a test, and how does it check a result?', a: 'The `#[test]` attribute above it. It checks with `assert_eq!(actual, expected)` (or `assert!`), which fails the test when the values differ.' },
      ],
    },
  ],
};
