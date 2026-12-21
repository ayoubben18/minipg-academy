const rs = String.raw;

export default {
  goal: 'Split code into modules with mod, pub and use, see how modules become files and crates in a cargo project, and write your own tests.',
  sections: [
    {
      type: 'read', id: 'modules', title: 'Modules: named boxes for code',
      blocks: [
        'Until now every function lived at the top of one file. That works for 50 lines, but minipg will have thousands, so we group code by idea. Here is a module written inline, inside one file. Press Run.',
        { code: rs`
mod meta {
    pub fn is_meta(line: &str) -> bool {
        line.starts_with('\\')
    }
}

fn main() {
    println!("{}", meta::is_meta("\\q"));
    println!("{}", meta::is_meta("select"));
}`, run: true },
        '`mod meta { ... }` makes a **module**: a named box for functions, types and constants. From outside, you reach inside with a **path**, such as `meta::is_meta`. The `::` works like `/` in a folder path.',
        { terms: [
          ['`-> bool`', 'the function returns `true` or `false`'],
          ['`line.starts_with(...)`', 'is `true` when the text begins with the given character or text'],
          ['`\'\\\\\'`', 'a `char` holding one backslash. A backslash starts an escape inside quotes, so you write two to mean one. In the same way, `"\\\\q"` is the two characters `\\q`.'],
        ] },
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="A tree of modules: the crate root contains main, meta and storage; storage contains page; each item has a path like storage::page::offset">
  <rect x="250" y="10" width="140" height="40" rx="3" class="hot"/><text x="320" y="35" text-anchor="middle" class="t">crate root</text>
  <rect x="20" y="90" width="150" height="40" rx="3" class="box"/><text x="95" y="115" text-anchor="middle" class="mono">fn main</text>
  <rect x="245" y="90" width="150" height="40" rx="3" class="box"/><text x="320" y="115" text-anchor="middle" class="mono">mod meta</text>
  <rect x="470" y="90" width="150" height="40" rx="3" class="box"/><text x="545" y="115" text-anchor="middle" class="mono">mod storage</text>
  <rect x="470" y="160" width="150" height="40" rx="3" class="box"/><text x="545" y="185" text-anchor="middle" class="mono">mod page</text>
  <path class="arrow" d="M290 50 L110 88"/><path class="arrow" d="M320 50 V88"/><path class="arrow" d="M350 50 L530 88"/><path class="arrow" d="M545 130 V158"/>
  <text x="320" y="150" text-anchor="middle" class="lbl">meta::parse</text>
  <text x="400" y="195" text-anchor="end" class="lbl">storage::page::offset</text>
</svg>`, caption: 'Modules nest like folders. A path names one item in the tree, starting from where you are.' },
        { h: 'Private by default' },
        'Everything inside a module is **private** by default. Only that module (and modules inside it) can use it. Add `pub` to let code outside use it. Run this and read the error.',
        { code: rs`
mod storage {
    fn secret_size() -> u64 {
        8192
    }
}

fn main() {
    println!("{}", storage::secret_size());
}`, run: true, expect: 'compile-error' },
        'The error says `function secret_size is private`. Put `pub` in front of `fn` and it compiles. Privacy lets a module keep its helpers to itself and offer only a few public items. You can change private code freely, because no code outside the module depends on it.',
        { h: 'use, super and crate' },
        'Typing `storage::page::offset` everywhere is long. `use` brings a name into scope, like a shortcut:',
        { code: rs`
mod storage {
    pub const PAGE_SIZE: u64 = 8192;

    pub mod page {
        pub fn offset(page_no: u64) -> u64 {
            page_no * super::PAGE_SIZE
        }
    }
}

use storage::page;

fn main() {
    println!("page 2 starts at byte {}", page::offset(2));
    println!("page size {}", crate::storage::PAGE_SIZE);
}`, run: true },
        { terms: [
          ['`pub const PAGE_SIZE: u64 = 8192;`', 'a **constant**: a named value fixed when the program compiles. It needs its type written out. Constants are named in capitals by convention.'],
          ['`pub mod page`', 'a module inside a module. `pub` lets code outside `storage` reach `storage::page`.'],
          ['`use a::b`', 'from now on, `b` in this module means `a::b`'],
          ['`super::`', 'the parent module (one level up, like `..`)'],
          ['`crate::`', 'the root of this crate (like `/`)'],
          ['`self::`', 'this module'],
        ] },
        { mem: 'Modules exist only for the compiler, which uses them to decide which names you may use where. The binary has no modules. `storage::page::offset` is a function at some address, the same as if you had written it at the top of the file, so organizing code costs nothing at run time.', title: 'Modules cost nothing' },
      ],
    },
    {
      type: 'read', id: 'files', title: 'From modules to files, and crates',
      blocks: [
        'In a cargo project you rarely write `mod name { ... }` with braces. You write `mod name;` with a semicolon, which means the body of this module is in another file. Here is how minipg will be laid out.',
        { svg: `<svg viewBox="0 0 640 260" role="img" aria-label="File tree of a cargo project: src/lib.rs declares pub mod meta and pub mod storage; meta.rs holds the meta module; storage/mod.rs declares pub mod page; storage/page.rs holds the page module; main.rs uses minipg::meta">
  <text x="20" y="25" class="lbl">files on disk</text>
  <text x="20" y="55" class="mono">minipg/</text>
  <text x="40" y="80" class="mono">Cargo.toml</text>
  <text x="40" y="105" class="mono">src/</text>
  <rect x="55" y="113" width="150" height="26" rx="3" class="hot"/><text x="65" y="131" class="mono">lib.rs</text>
  <rect x="55" y="143" width="150" height="26" rx="3" class="box"/><text x="65" y="161" class="mono">main.rs</text>
  <rect x="55" y="173" width="150" height="26" rx="3" class="box"/><text x="65" y="191" class="mono">meta.rs</text>
  <text x="60" y="221" class="mono">storage/</text>
  <rect x="75" y="227" width="130" height="26" rx="3" class="box"/><text x="85" y="245" class="mono">mod.rs</text>
  <rect x="215" y="227" width="130" height="26" rx="3" class="box"/><text x="225" y="245" class="mono">page.rs</text>
  <text x="380" y="25" class="lbl">what each file says</text>
  <text x="380" y="131" class="mono">pub mod meta; pub mod storage;</text>
  <path class="arrow-o" d="M205 126 H372"/>
  <text x="380" y="161" class="mono">use minipg::meta;</text>
  <path class="arrow" d="M205 156 H372"/>
  <text x="380" y="191" class="mono">pub fn parse(...)</text>
  <path class="arrow" d="M205 186 H372"/>
  <text x="380" y="221" class="mono">pub mod page;</text>
  <path class="arrow" d="M150 227 C200 215 300 215 372 217"/>
  <text x="380" y="250" class="mono">pub fn offset(...)</text>
  <path class="arrow" d="M345 240 H372"/>
</svg>`, caption: 'Each mod line points the compiler at a file. The files form the same tree as the modules did before.' },
        { steps: [
          '`src/lib.rs` says `pub mod meta;`. The compiler looks for `src/meta.rs` and uses its contents as the module body.',
          '`pub mod storage;` finds `src/storage/mod.rs` (or `src/storage.rs`, the newer style; both work).',
          'Inside `storage/mod.rs`, `pub mod page;` finds `src/storage/page.rs`.',
        ] },
        '`mod meta { ... }` in one file and `mod meta;` plus a `meta.rs` file mean the same thing. In your practice files you will write modules inline, because each practice file is a single file. In minipg you will use files.',
        { h: 'Crates: library and binary' },
        'A **crate** is what `rustc` compiles in one go, a tree of modules with one root file. A cargo project can hold two crates with the same name.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="lib.rs is the root of the library crate, compiled to a library; main.rs is the root of the binary crate, which uses the library and becomes the minipg program; tests also use the library">
  <rect x="20" y="20" width="170" height="50" rx="3" class="hot"/><text x="105" y="42" text-anchor="middle" class="mono">src/lib.rs</text><text x="105" y="60" text-anchor="middle" class="lbl">library crate root</text>
  <rect x="20" y="100" width="170" height="50" rx="3" class="box"/><text x="105" y="122" text-anchor="middle" class="mono">src/main.rs</text><text x="105" y="140" text-anchor="middle" class="lbl">binary crate root</text>
  <rect x="250" y="20" width="170" height="50" rx="3" class="ok"/><text x="335" y="42" text-anchor="middle" class="mono">libminipg.rlib</text><text x="335" y="60" text-anchor="middle" class="lbl">code others can use</text>
  <rect x="250" y="100" width="170" height="50" rx="3" class="ok"/><text x="335" y="122" text-anchor="middle" class="mono">target/debug/minipg</text><text x="335" y="140" text-anchor="middle" class="lbl">a program you run</text>
  <rect x="480" y="20" width="140" height="50" rx="3" class="box"/><text x="550" y="42" text-anchor="middle" class="mono">tests/*.rs</text><text x="550" y="60" text-anchor="middle" class="lbl">use minipg::...</text>
  <path class="arrow" d="M190 45 H248"/><path class="arrow" d="M190 125 H248"/>
  <path class="arrow-b" d="M335 98 V72"/><text x="345" y="90" class="lbl blue">uses</text>
  <path class="arrow-b" d="M478 45 H422"/>
</svg>`, caption: 'The library holds the logic, and the small binary calls it. Tests call the library directly.' },
        { table: { head: ['', 'Library crate', 'Binary crate'], rows: [
          ['Root file', '`src/lib.rs`', '`src/main.rs`'],
          ['Has `fn main`', 'no', 'yes'],
          ['Produces', 'code to link into other crates', 'an executable program'],
          ['Others use it with', '`use minipg::meta;`', 'they run it'],
        ] } },
        { philosophy: 'Give each idea its own module, such as `meta`, `parser`, `table` and `pager`. Put the logic in the library and keep `main.rs` small. Tests can then call `minipg::meta::parse` directly, without starting the whole program. You will do this refactor in part 3.', title: 'One module per idea, a small main' },
        { pg: 'Postgres is organized the same way, by idea, in directories: `src/backend/parser/` (SQL text to a tree), `src/backend/storage/buffer/` (the buffer pool), `src/backend/access/heap/` (table storage), `src/backend/access/nbtree/` (B-tree indexes). minipg will grow a similar tree.' },
      ],
    },
    {
      type: 'quiz', id: 'check-modules',
      questions: [
        { id: 'q-private', q: 'Does this compile?', wrap: true, code: rs`
mod meta {
    fn help_text() -> &'static str {
        "help"
    }
}
println!("{}", meta::help_text());`, expect: 'compile-error',
          choices: ['Yes, it prints `help`', 'No: `help_text` is private to `meta`', 'No: modules cannot be inside main'], answer: 1,
          explain: 'Items in a module are private by default. `main` is outside `meta`, so it cannot call `help_text` until it is marked `pub fn`. (Modules inside a function are allowed.)' },
        { id: 'q-super', q: 'Inside `mod page`, which is inside `mod storage`, what does `super::PAGE_SIZE` name?', choices: ['`page::PAGE_SIZE`', '`storage::PAGE_SIZE`', 'A constant called `PAGE_SIZE` in the standard library'], answer: 1,
          explain: '`super` is the parent module, one level up. The parent of `page` is `storage`.' },
        { id: 'q-file', q: '`src/lib.rs` contains `pub mod storage;`. Where can the body of `storage` be?', choices: ['Only in `src/lib.rs`', 'In `src/storage.rs` or `src/storage/mod.rs`', 'Anywhere, cargo searches every file'], answer: 1,
          explain: '`mod name;` with a semicolon tells the compiler to load the module from `name.rs` or `name/mod.rs`, next to the file that declared it.' },
        { id: 'q-cost', q: 'You move a function into three nested modules. What changes in the compiled program?', choices: ['Calls get slower: each `::` is a lookup', 'Nothing: modules only exist for the compiler', 'The binary gets bigger'], answer: 1,
          explain: 'Paths are resolved at compile time. The machine code calls the same function at the same kind of address either way.' },
      ],
    },
    {
      type: 'task', id: 't-modules', kind: 'build', title: 'Organize code into modules',
      file: 'p1_13a_modules.rs',
      blocks: [
        'This file has two inline modules, shaped like minipg will be: `meta` for backslash commands and `storage::page` for page arithmetic. The modules are already written, and the function bodies are `todo!()`.',
        { steps: [
          'In `meta`, write `parse`: a line starting with a backslash becomes `Some(Command)`, anything else is `None`.',
          'In `storage::page`, write `offset`. Use the parent module constant through `super::PAGE_SIZE` (do not type 8192 again).',
          'Write `pages_needed`, which rounds up.',
        ] },
        'Read the tests first. They call `meta::parse(...)` and `storage::page::offset(...)` with full paths, which works only because these items are `pub`. Press **Run** to see `main` use them through `use`.',
      ],
      newHere: [
        { name: '`mod meta { ... }` and `pub`', what: '`mod meta { ... }` is an inline module, as in the read section. Items inside are private unless marked `pub`.' },
        { name: '`#[derive(Debug, PartialEq)]`', what: '`#[derive(Debug, PartialEq)]` asks the compiler to write `Debug` and `PartialEq` for the enum, as in lesson 1.10. `Debug` allows printing with `{:?}`, and `PartialEq` allows `==`. `assert_eq!` needs both.' },
        { name: '`pub enum Command { Quit, Help, Unknown(String) }`', what: '`Command` is an enum with three variants. `Unknown` carries the command name as a `String`. When an enum is `pub`, all its variants are public too.' },
        { name: '`pub const PAGE_SIZE: u64 = 8192;`', what: '`PAGE_SIZE` is a constant from the read section, a named value fixed at compile time.' },
        { name: '`super::PAGE_SIZE`', what: '`super::PAGE_SIZE` names the constant `PAGE_SIZE` in the parent module. Inside `page`, the parent is `storage`.' },
        { name: '`use meta::Command;` and `use storage::page;`', what: 'These two lines are shortcuts. After them, `Command` means `meta::Command`, and `page::offset` means `storage::page::offset`.' },
        { name: '`for line in ["\\\\q", "\\\\?", ...]`', what: 'This loop walks an array of string literals. `"\\\\q"` in the code is the two characters `\\q`, because a backslash inside quotes is written twice.' },
        { name: '`Some(Command::Unknown(name)) => ...`', what: 'This arm has a pattern inside a pattern. It matches `Some` holding an `Unknown`, and puts the `String` inside into `name`.' },
        { name: '`line.strip_prefix(\'\\\\\')`', what: '`strip_prefix` returns `Some(rest)` with the text after a leading backslash, or `None` if the line does not start with one. `\'\\\\\'` is a `char` holding one backslash.' },
        { name: '`?` on an `Option`', what: '`?` on an `Option` gives you the value from `Some`, or returns `None` from the function at once. It works inside a function that returns `Option`. It is the `Option` version of the `?` from lesson 1.11.' },
        { name: '`bytes.div_ceil(n)`', what: '`8193.div_ceil(8192)` is `2`. `div_ceil` divides and rounds up. Plain `/` on integers rounds down and would give `1`.' },
      ],
      why: [
        { name: '`line.strip_prefix(\'\\\\\')?`',
          what: 'One call checks for the backslash and cuts it off. The `?` returns `None` for a line without one.',
          why: 'The other way is `starts_with` and then slicing with `&line[1..]`. That works, but you must know the backslash is 1 byte long. `strip_prefix` does the check and the cut together, so they cannot disagree.' },
        { name: '`match name { "q" => ..., "?" => ..., other => ... }`',
          what: 'A `match` can compare a `&str` with string literals. The last arm, `other`, matches anything and names it.',
          why: 'We name the catch-all `other` instead of `_` because the arm needs the text to build `Unknown`.' },
        { name: '`other.to_string()`',
          what: '`other.to_string()` copies the command name into a new `String`.',
          why: '`Command::Unknown` holds a `String`, so it owns its text. Holding a `&str` would tie the enum to the input line. That needs **lifetime annotations** (marks like `\'a` that say how long a reference stays valid), which come later.' },
        { name: '`let command = match ...; Some(command)`',
          what: 'A `match` is an expression, so its result can go into a variable. The function then wraps it in `Some`.',
          why: 'Writing `Some(match name { ... })` would also work. A named variable keeps the last line short and easy to read.' },
        { name: '`page_no * super::PAGE_SIZE`',
          what: '`offset` multiplies the page number by the constant from the parent module.',
          why: 'The page size is written once, in `storage`. If it ever changes, only that line changes. Typing `8192` again would make two places to keep in sync.' },
        { name: '`bytes.div_ceil(super::PAGE_SIZE)`',
          what: '`pages_needed` rounds up, so 8193 bytes need 2 pages.',
          why: 'The classic formula `(bytes + PAGE_SIZE - 1) / PAGE_SIZE` gives the same answer. It can overflow for a `bytes` close to `u64::MAX`, and its intent is harder to read. `div_ceil` says "divide, rounding up" in its name.' },
        { name: '`use storage::page;` then `page::offset(3)`',
          what: '`main` imports the module `page`. Each call then names the module: `page::offset(3)`.',
          why: 'This is a common Rust convention. For functions, you import the module, so each call still says where it comes from. For types like `Command`, you import the type itself.' },
        { name: '`pub` on `parse`, `offset` and `pages_needed`',
          what: 'Each function the tests call is marked `pub`.',
          why: 'The tests sit in their own module, outside `meta` and `storage`. Without `pub`, neither they nor `main` could call these functions.' },
      ],
      starter: rs`
// Modules group code by idea. A practice file is one file, so each module
// is written inline: mod name { ... }. In a cargo project, each would be
// its own file: src/meta.rs, src/storage/mod.rs, src/storage/page.rs.

mod meta {
    // A backslash command typed at the prompt, like \q or \?.
    #[derive(Debug, PartialEq)]
    pub enum Command {
        Quit,
        Help,
        Unknown(String),
    }

    // Turn one line into a Command.
    //   "\q"     -> Some(Command::Quit)
    //   "\?"     -> Some(Command::Help)
    //   "\dt"    -> Some(Command::Unknown("dt".to_string()))
    //   "select" -> None (not a meta-command)
    pub fn parse(line: &str) -> Option<Command> {
        todo!()
    }
}

mod storage {
    // The size of one page on disk, like Postgres' 8 kB blocks.
    pub const PAGE_SIZE: u64 = 8192;

    pub mod page {
        // The byte where page number page_no starts in the file.
        // Page 0 starts at byte 0, page 1 at byte 8192, and so on.
        // Use the constant from the parent module: super::PAGE_SIZE.
        pub fn offset(page_no: u64) -> u64 {
            todo!()
        }

        // How many whole pages you need to hold this many bytes (round up).
        //   0 -> 0, 1 -> 1, 8192 -> 1, 8193 -> 2
        pub fn pages_needed(bytes: u64) -> u64 {
            todo!()
        }
    }
}

use meta::Command;
use storage::page;

fn main() {
    for line in ["\\q", "\\?", "\\dt", "select 1"] {
        match meta::parse(line) {
            Some(Command::Quit) => println!("{line}: quit"),
            Some(Command::Help) => println!("{line}: help"),
            Some(Command::Unknown(name)) => println!("{line}: invalid command \\{name}"),
            None => println!("{line}: not a meta-command"),
        }
    }
    println!("page 3 starts at byte {}", page::offset(3));
    println!("20000 bytes need {} pages", page::pages_needed(20000));
}
`,
      tests: rs`
    #[test]
    fn backslash_q_is_quit() {
        assert_eq!(meta::parse("\\q"), Some(meta::Command::Quit), "parse of \\q should be Some(Command::Quit)");
    }

    #[test]
    fn backslash_question_mark_is_help() {
        assert_eq!(meta::parse("\\?"), Some(meta::Command::Help), "parse of \\? should be Some(Command::Help)");
    }

    #[test]
    fn unknown_backslash_command_keeps_its_name() {
        assert_eq!(meta::parse("\\dt"), Some(meta::Command::Unknown("dt".to_string())),
            "parse of \\dt should be Some(Command::Unknown(\"dt\")), the name without the backslash");
    }

    #[test]
    fn a_line_without_a_backslash_is_not_a_meta_command() {
        assert_eq!(meta::parse("select 1"), None, "parse of select 1 should be None");
        assert_eq!(meta::parse(""), None, "parse of an empty line should be None");
    }

    #[test]
    fn page_offset_is_page_number_times_page_size() {
        assert_eq!(storage::page::offset(0), 0, "page 0 should start at byte 0");
        assert_eq!(storage::page::offset(1), 8192, "page 1 should start at byte 8192");
        assert_eq!(storage::page::offset(3), 24576, "page 3 should start at byte 3 * 8192 = 24576");
    }

    #[test]
    fn pages_needed_rounds_up() {
        assert_eq!(storage::page::pages_needed(0), 0, "0 bytes need 0 pages");
        assert_eq!(storage::page::pages_needed(1), 1, "1 byte needs 1 page");
        assert_eq!(storage::page::pages_needed(8192), 1, "8192 bytes fit exactly in 1 page");
        assert_eq!(storage::page::pages_needed(8193), 2, "8193 bytes need 2 pages");
    }
`,
      solution: rs`
// Modules group code by idea. A practice file is one file, so each module
// is written inline: mod name { ... }. In a cargo project, each would be
// its own file: src/meta.rs, src/storage/mod.rs, src/storage/page.rs.

mod meta {
    // A backslash command typed at the prompt, like \q or \?.
    #[derive(Debug, PartialEq)]
    pub enum Command {
        Quit,
        Help,
        Unknown(String),
    }

    // Turn one line into a Command.
    //   "\q"     -> Some(Command::Quit)
    //   "\?"     -> Some(Command::Help)
    //   "\dt"    -> Some(Command::Unknown("dt".to_string()))
    //   "select" -> None (not a meta-command)
    pub fn parse(line: &str) -> Option<Command> {
        let name = line.strip_prefix('\\')?;
        let command = match name {
            "q" => Command::Quit,
            "?" => Command::Help,
            other => Command::Unknown(other.to_string()),
        };
        Some(command)
    }
}

mod storage {
    // The size of one page on disk, like Postgres' 8 kB blocks.
    pub const PAGE_SIZE: u64 = 8192;

    pub mod page {
        // The byte where page number page_no starts in the file.
        // Page 0 starts at byte 0, page 1 at byte 8192, and so on.
        // Use the constant from the parent module: super::PAGE_SIZE.
        pub fn offset(page_no: u64) -> u64 {
            page_no * super::PAGE_SIZE
        }

        // How many whole pages you need to hold this many bytes (round up).
        //   0 -> 0, 1 -> 1, 8192 -> 1, 8193 -> 2
        pub fn pages_needed(bytes: u64) -> u64 {
            bytes.div_ceil(super::PAGE_SIZE)
        }
    }
}

use meta::Command;
use storage::page;

fn main() {
    for line in ["\\q", "\\?", "\\dt", "select 1"] {
        match meta::parse(line) {
            Some(Command::Quit) => println!("{line}: quit"),
            Some(Command::Help) => println!("{line}: help"),
            Some(Command::Unknown(name)) => println!("{line}: invalid command \\{name}"),
            None => println!("{line}: not a meta-command"),
        }
    }
    println!("page 3 starts at byte {}", page::offset(3));
    println!("20000 bytes need {} pages", page::pages_needed(20000));
}
`,
      hints: [
        'Start with `offset`, which is one multiplication. Inside `mod page`, the constant lives one level up, so its path is `super::PAGE_SIZE`.',
        'For `parse`, strings have a method `strip_prefix`. `"\\\\q".strip_prefix(\'\\\\\')` gives `Some("q")`, and a line without the backslash gives `None`. Then `match` on the rest of the line.',
        'Inside a function that returns `Option`, the `?` operator works on an `Option` too: `let name = line.strip_prefix(\'\\\\\')?;` returns `None` early when there is no backslash.',
        'For `pages_needed`, rounding up is `(bytes + PAGE_SIZE - 1) / PAGE_SIZE`. Integers also have a method that does this for you: `bytes.div_ceil(super::PAGE_SIZE)`.',
        { code: rs`
pub fn parse(line: &str) -> Option<Command> {
    let name = line.strip_prefix('\\')?;
    let command = match name {
        "q" => Command::Quit,
        "?" => Command::Help,
        other => /* keep the name */,
    };
    Some(command)
}` },
      ],
      after: [
        'In part 3 you will do this for real: `meta` moves into `src/meta.rs`, `src/lib.rs` says `pub mod meta;`, and `main.rs` says `use minipg::meta;`. The code inside will look almost the same as this file.',
      ],
    },
    {
      type: 'read', id: 'tests', title: 'Writing your own tests',
      blocks: [
        'So far the academy gave you the tests. Now you will write your own. A test is a plain function with `#[test]` above it. It passes if it returns and fails if it panics. The assert macros panic when something is wrong.',
        { code: rs`
fn pages_needed(bytes: u64) -> u64 {
    bytes.div_ceil(8192)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_byte_needs_one_page() {
        assert_eq!(pages_needed(1), 1, "1 byte should need 1 page");
    }

    #[test]
    fn zero_bytes_need_no_pages() {
        assert!(pages_needed(0) == 0, "0 bytes should need 0 pages");
    }

    #[test]
    #[should_panic]
    fn dividing_by_zero_panics() {
        let zero = 0;
        let _ = 10 / zero;
    }
}`, file: 'the usual shape of tests in a file' },
        { terms: [
          ['`#[cfg(test)]`', 'compile the next item only when building tests'],
          ['`mod tests`', 'a module that holds the tests, by convention at the bottom of the file'],
          ['`use super::*;`', 'bring everything from the parent (the code under test) into the test module'],
          ['`assert_eq!(a, b, "msg")`', 'fail unless `a == b`, and show both values and your message'],
          ['`assert!(cond, "msg")`', 'fail unless `cond` is true'],
          ['`#[should_panic]`', 'this test passes only if the code panics'],
          ['`let _ = 10 / zero;`', '`_` throws the result away. The division goes through a variable because the compiler rejects `10 / 0` written directly.'],
        ] },
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="One source file is compiled twice: cargo build leaves out the tests module and makes the program; cargo test includes it and adds a test runner main that calls each test and catches panics">
  <rect x="20" y="60" width="150" height="70" rx="3" class="box"/><text x="95" y="85" text-anchor="middle" class="mono">your code</text><rect x="35" y="95" width="120" height="25" rx="3" class="lend"/><text x="95" y="112" text-anchor="middle" class="mono">mod tests</text>
  <path class="arrow" d="M170 80 L300 45"/><text x="190" y="45" class="lbl">cargo build</text>
  <path class="arrow" d="M170 110 L300 145"/><text x="190" y="160" class="lbl">cargo test</text>
  <rect x="305" y="20" width="310" height="50" rx="3" class="ok"/><text x="320" y="42" class="t">your program</text><text x="320" y="60" class="lbl">tests left out completely</text>
  <rect x="305" y="120" width="310" height="55" rx="3" class="hot"/><text x="320" y="142" class="t">test binary</text><text x="320" y="162" class="lbl">a generated main calls each #[test] and catches panics</text>
</svg>`, caption: 'Tests live next to the code but are compiled into a separate program. Your real binary never contains them.' },
        { mem: 'A failing assert is a panic. The test runner starts each test so that a panic is caught and reported as FAILED instead of killing the whole run. That is why one broken test does not hide the others.', title: 'A failure is a caught panic' },
        '**Unit tests** live inside the file, in `mod tests`. They can see private functions, because `tests` is a child module. **Integration tests** live in the `tests/` folder of a cargo project. Each file there is its own crate, so it can use the library only through its `pub` API, the way a real user would. minipg uses both.',
        { philosophy: 'A good test checks one behaviour and is named as a sentence, like `names_cannot_start_with_a_digit`. Test the edges, such as empty input, the exact limit and one past the limit, because that is where most bugs are.', title: 'Tests describe behaviour' },
      ],
    },
    {
      type: 'task', id: 't-tests', kind: 'build', title: 'Write your own tests',
      file: 'p1_13b_tests.rs',
      blocks: [
        'minipg needs a rule for table names. Write `is_valid_name`, then write the three tests in `mod tests` yourself.',
        { list: [
          'A name is 1 to 63 bytes long (Postgres has the same 63-byte limit).',
          'The first character is an ASCII letter or `_`.',
          'Every other character is an ASCII letter, an ASCII digit or `_`.',
        ] },
        'Your three tests start as `todo!()`. The academy runs them too. Its tests call your test functions (which is why they are `pub`), so each one must exist and pass. Make each one check something with `assert!` or `assert_eq!`.',
      ],
      newHere: [
        { name: '`-> bool`', what: '`-> bool` means the function answers `true` or `false`.' },
        { name: '`{name:?}`', what: '`{name:?}` prints `name` with its `Debug` format. For text, that adds quotes, so the empty name shows as `""` instead of nothing.' },
        { name: '`#[cfg(test)] mod tests { use super::*; ... }`', what: 'This is the test module from the read section. It is compiled only for tests, and `use super::*` brings in `is_valid_name` from the file above it.' },
        { name: '`pub fn` on your tests', what: 'Your test functions are `pub` so the academy\'s own tests can call them and check that they pass. Test functions are usually private.' },
        { name: '`!`, `||` and `&&`', what: '`!x` is "not x". `a || b` is true when either side is true, and `a && b` is true when both are. Rust stops early, so if `a` is true, `a || b` never looks at `b`.' },
        { name: '`"a".repeat(63)`', what: '`"a".repeat(63)` makes a new `String` with the text repeated 63 times. The `&` in front borrows it as a `&str`, which is what `is_valid_name` takes.' },
        { name: '`"caf\\u{e9}"` in the tests', what: '`\\u{e9}` inside a string is the character with Unicode number `e9` (hex), which is `é`. The tests write it this way so the file stays plain ASCII.' },
        { name: '`name.chars()` and `.next()`', what: '`chars` gives an iterator over the characters. `next()` takes one character and returns it as an `Option<char>`, `None` when there are none left.' },
        { name: '`c.is_ascii_alphabetic()`, `c.is_ascii_alphanumeric()`', what: 'These are methods on `char`. `is_ascii_alphabetic` is true for `a` to `z` and `A` to `Z`. `is_ascii_alphanumeric` also accepts `0` to `9`.' },
        { name: '`chars.all(|c| ...)`', what: '`chars.all(|c| ...)` asks the closure about every remaining item. It is `true` when the closure says `true` for all of them, and also when there are none.' },
      ],
      why: [
        { name: '`name.is_empty() || name.len() > 63`',
          what: 'The length check comes first and uses `len()`, which counts bytes.',
          why: 'The rule says 63 **bytes**, the same limit Postgres has. Checking the length first also guarantees that `name` has a first character for the next step.' },
        { name: 'Early `return false`',
          what: 'Each rule that fails returns at once. The code that follows can assume the earlier rules passed.',
          why: 'Nested `if`s would push the main logic further right with each rule. Early returns keep every rule at the same depth, so you read them as a list.' },
        { name: '`let mut chars = name.chars();`',
          what: 'The iterator is stored in a variable so we can take the first character and then check the rest.',
          why: 'It must be `mut` because `next()` moves the iterator forward. After one `next()`, `chars` holds only the remaining characters.' },
        { name: '`chars.next().unwrap()` with a comment',
          what: '`unwrap` takes the `char` out of the `Option` and panics on `None`.',
          why: 'The length check above means the name has at least one character, so `None` cannot happen. Lesson 1.11 said a panic is fine for a case that would be a bug. The comment says why it is safe.' },
        { name: '`!(first.is_ascii_alphabetic() || first == \'_\')`',
          what: 'The parentheses group the "letter or underscore" test, and `!` flips the whole result.',
          why: 'Without the parentheses, `!` would apply only to the first call and the rule would be wrong.' },
        { name: '`chars.all(|c| c.is_ascii_alphanumeric() || c == \'_\')`',
          what: '`all` checks every remaining character and stops at the first one that fails.',
          why: 'It is the last expression, so its `bool` is the function\'s answer. A `for` loop with an early `return false` and a final `true` does the same in more lines.' },
        { name: 'ASCII only',
          what: 'The rule accepts only ASCII letters, digits and `_`. The `is_alphabetic` method would also accept letters like `é`.',
          why: 'This is a simplification for minipg. Postgres itself accepts many non-ASCII letters in names. An ASCII rule is shorter to state and to test.' },
        { name: 'The three tests',
          what: 'Each test checks one rule and has a message that says what should have happened.',
          why: 'The limit test checks both sides, 63 and 64, because an off-by-one mistake hides exactly there. A failing test with a clear name and message tells you what broke without reading its code.' },
      ],
      starter: rs`
// Rules for a table or column name in minipg:
//   - 1 to 63 bytes long
//   - the first character is an ASCII letter or _
//   - every other character is an ASCII letter, digit or _
fn is_valid_name(name: &str) -> bool {
    todo!()
}

fn main() {
    for name in ["users", "_tmp", "order_items2", "2fast", "", "my-table"] {
        println!("{name:?} valid: {}", is_valid_name(name));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Write these three tests. Each one calls is_valid_name and checks the
    // answer with assert! or assert_eq!. They are pub so the academy tests
    // can call them to check that they exist and pass.

    #[test]
    pub fn simple_names_are_valid() {
        todo!()
    }

    #[test]
    pub fn names_cannot_start_with_a_digit() {
        todo!()
    }

    #[test]
    pub fn empty_and_too_long_names_are_rejected() {
        todo!()
    }
}
`,
      tests: rs`
    #[test]
    fn your_test_simple_names_are_valid_passes() {
        tests::simple_names_are_valid();
    }

    #[test]
    fn your_test_names_cannot_start_with_a_digit_passes() {
        tests::names_cannot_start_with_a_digit();
    }

    #[test]
    fn your_test_empty_and_too_long_names_are_rejected_passes() {
        tests::empty_and_too_long_names_are_rejected();
    }

    #[test]
    fn letters_digits_and_underscores_are_valid() {
        assert!(is_valid_name("users"), "users should be valid");
        assert!(is_valid_name("_tmp"), "_tmp should be valid: it may start with _");
        assert!(is_valid_name("order_items2"), "order_items2 should be valid");
        assert!(is_valid_name("T"), "a single letter should be valid");
    }

    #[test]
    fn a_digit_first_is_invalid() {
        assert!(!is_valid_name("2fast"), "2fast should be invalid: it starts with a digit");
    }

    #[test]
    fn sixty_three_bytes_is_the_limit() {
        assert!(is_valid_name(&"a".repeat(63)), "a name of 63 bytes should be valid");
        assert!(!is_valid_name(&"a".repeat(64)), "a name of 64 bytes should be invalid");
        assert!(!is_valid_name(""), "the empty name should be invalid");
    }

    #[test]
    fn other_characters_are_invalid() {
        assert!(!is_valid_name("my-table"), "a dash should make the name invalid");
        assert!(!is_valid_name("my table"), "a space should make the name invalid");
        assert!(!is_valid_name("caf\u{e9}"), "non-ASCII letters like the e with an accent should be invalid");
    }
`,
      solution: rs`
// Rules for a table or column name in minipg:
//   - 1 to 63 bytes long
//   - the first character is an ASCII letter or _
//   - every other character is an ASCII letter, digit or _
fn is_valid_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 63 {
        return false;
    }
    let mut chars = name.chars();
    let first = chars.next().unwrap(); // not empty, checked above
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn main() {
    for name in ["users", "_tmp", "order_items2", "2fast", "", "my-table"] {
        println!("{name:?} valid: {}", is_valid_name(name));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Write these three tests. Each one calls is_valid_name and checks the
    // answer with assert! or assert_eq!. They are pub so the academy tests
    // can call them to check that they exist and pass.

    #[test]
    pub fn simple_names_are_valid() {
        assert!(is_valid_name("users"), "users should be valid");
        assert!(is_valid_name("_tmp"), "_tmp should be valid");
    }

    #[test]
    pub fn names_cannot_start_with_a_digit() {
        assert!(!is_valid_name("1users"), "1users should be invalid");
        assert!(is_valid_name("users1"), "a digit later in the name is fine");
    }

    #[test]
    pub fn empty_and_too_long_names_are_rejected() {
        assert!(!is_valid_name(""), "the empty name should be invalid");
        assert!(is_valid_name(&"x".repeat(63)), "63 bytes is the longest valid name");
        assert!(!is_valid_name(&"x".repeat(64)), "64 bytes is one too many");
    }
}
`,
      hints: [
        'Write the function first, check by pressing **Run**, then write the tests. Check the length first: `name.len()` is the length in bytes, which is what the 63-byte rule means.',
        'Walk the characters with `name.chars()`. The first one has different rules from the rest. Characters have helpers: `c.is_ascii_alphabetic()`, `c.is_ascii_alphanumeric()`.',
        'After taking the first character with `chars.next()`, the iterator holds the rest. `chars.all(|c| ...)` is true when the closure is true for every remaining character (and also true when there are none).',
        'A test is a few calls and asserts. For the too-long case, build a long name with `"x".repeat(64)` and pass `&` of it. Test both sides of the limit: 63 is valid, 64 is not.',
        { code: rs`
#[test]
pub fn names_cannot_start_with_a_digit() {
    assert!(!is_valid_name("1users"), "1users should be invalid");
    assert!(is_valid_name("users1"), "a digit later in the name is fine");
}` },
      ],
      after: [
        'Look at the test output: your own three tests ran as well as the academy tests. From now on, whenever you write a tricky function, add a test for its edges. In minipg, the tests in `tests/` are files you can open, read and extend.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-tree', q: 'Draw the file tree of a cargo project with `lib.rs`, `main.rs`, a `meta` module and a `storage` module containing `page`. Write which `mod` line makes the compiler load each file.', draw: true,
          a: '`src/lib.rs` has `pub mod meta; pub mod storage;`, which load `src/meta.rs` and `src/storage/mod.rs` (or `src/storage.rs`). `storage/mod.rs` has `pub mod page;`, which loads `src/storage/page.rs`. `main.rs` uses the library with `use minipg::meta;`.' },
        { id: 'r-pub', q: 'What does `pub` do, and what is the default?', a: 'Items are private by default: only their own module and its child modules can use them. `pub` lets code outside the module use the item.' },
        { id: 'r-paths', q: 'What do `super::`, `crate::` and `use` mean?', a: '`super::` is the parent module, `crate::` is the root of the crate, and `use a::b;` makes `b` a shortcut for `a::b` in the current module.' },
        { id: 'r-lib-bin', q: 'What is the difference between a library crate and a binary crate?', a: 'A library crate (root `src/lib.rs`) has no `main` and produces code other crates and tests can use. A binary crate (root `src/main.rs`) has `fn main` and produces a program you run.' },
        { id: 'r-cfg-test', q: 'Why is the test module marked `#[cfg(test)]`, and what happens when an assert fails?', a: '`#[cfg(test)]` compiles it only for `cargo test`, so the real binary contains no test code. A failing assert panics. The test runner catches the panic and reports that test as FAILED, then runs the rest.' },
      ],
    },
  ],
};
