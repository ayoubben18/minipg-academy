const rs = String.raw;

export default {
  goal: 'Understand who frees heap memory in Rust: one owner, moves, drop at the end of a scope, and when to clone.',
  sections: [
    {
      type: 'read', id: 'owner', title: 'One owner, freed at the end of its scope',
      blocks: [
        'Every heap block must be freed exactly once. Free it too early and the program reads garbage. Free it twice and the allocator is corrupted. Never free it and memory leaks. Rust solves this with one rule:',
        { note: 'Every value has exactly one **owner**: the variable that holds it. When the owner goes out of scope, the value is **dropped**: its heap memory is freed.', title: 'The ownership rule' },
        'A **scope** is the region between `{` and `}`: a function body, a loop body, or a block you add yourself.',
        { code: rs`
fn main() {
    let a = String::from("outer");
    {
        let b = String::from("inner");
        println!("inside: {a} and {b}");
    } // b's scope ends here: its heap block is freed
    println!("outside: {a}");
} // a's scope ends here: its heap block is freed`, run: true },
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="Two nested scopes. b is created in the inner scope and its heap block is freed at the inner closing brace. a lives until the end of main and is freed there">
  <rect x="20" y="20" width="380" height="160" rx="4" class="frame"/>
  <text x="32" y="38" class="lbl">scope of main</text>
  <rect x="36" y="48" width="150" height="30" rx="3" class="hot"/><text x="48" y="68" class="mono">a: String</text>
  <rect x="60" y="92" width="320" height="58" rx="4" class="frame"/>
  <text x="72" y="108" class="lbl">inner scope</text>
  <rect x="76" y="114" width="150" height="28" rx="3" class="hot"/><text x="88" y="133" class="mono">b: String</text>
  <text x="250" y="133" class="mono">}</text><text x="264" y="133" class="lbl">drop b, free</text>
  <text x="250" y="172" class="mono">}</text><text x="264" y="172" class="lbl">drop a, free</text>
  <text x="440" y="38" class="lbl">heap</text>
  <rect x="440" y="48" width="150" height="30" rx="3" class="box"/><text x="452" y="68" class="mono">o u t e r</text>
  <rect x="440" y="114" width="150" height="28" rx="3" class="ghost"/><text x="452" y="133" class="mono">i n n e r</text>
  <path class="arrow" d="M186 63 H438"/>
  <path class="arrow" d="M226 128 C 330 100, 380 128, 438 128"/>
</svg>`, caption: 'The compiler sees where each owner\'s scope ends, and puts the free there, so nobody has to remember to write it.' },
        { h: 'Watch the drops happen' },
        'You can attach your own code to "being dropped". This example uses a tiny type, `Noisy`, that prints when it is dropped. Do not worry about `struct` and `impl Drop` yet (lessons 1.9 and 1.14). Watch the order of the lines.',
        { code: rs`
struct Noisy(&'static str);

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("  drop {}", self.0);
    }
}

fn main() {
    let _first = Noisy("first");
    {
        let _inner = Noisy("inner");
        println!("end of inner scope");
    }
    let _second = Noisy("second");
    println!("end of main");
}`, run: true },
        '`inner` is dropped exactly at its closing brace. At the end of `main`, values are dropped in **reverse** order of creation, so `second` goes before `first`.',
        'The `_` at the start of `_first` tells the compiler that the variable is never read, so it does not warn about it. The value still lives until the end of its scope.',
        { mem: 'This pattern, "a value owns a resource and releases it when it goes out of scope", is called **RAII**. It applies to other resources as well as memory. A `File` closes its file descriptor when dropped. A lock unlocks when dropped. You will rely on this for pages and files in minipg.', title: 'RAII: cleanup tied to scope' },
      ],
    },
    {
      type: 'read', id: 'move', title: 'Moves: handing over ownership',
      blocks: [
        'Guess what happens, then press Run and read the error.',
        { code: rs`
fn main() {
    let a = String::from("hello");
    let b = a;
    println!("{a} {b}");
}`, run: true, expect: 'compile-error' },
        'The error is `borrow of moved value: a`. The line `let b = a;` copied the 24 bytes of the String (pointer, length, capacity) from `a` into `b`. Now both would point at the same heap block.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="let b = a copies ptr, len and cap from a to b. Both would point to the same heap block, so Rust marks a as moved and unusable; only b frees the block">
  <text x="20" y="20" class="lbl">stack</text>
  <rect x="20" y="30" width="200" height="40" rx="3" class="ghost"/><text x="32" y="55" class="mono">a: ptr | len 5 | cap 5</text>
  <text x="230" y="55" class="lbl">moved, unusable</text>
  <rect x="20" y="100" width="200" height="40" rx="3" class="hot"/><text x="32" y="125" class="mono">b: ptr | len 5 | cap 5</text>
  <text x="230" y="125" class="lbl">the owner now</text>
  <path class="arrow-o" d="M120 70 V98"/><text x="128" y="89" class="lbl">copy 24 bytes</text>
  <text x="430" y="20" class="lbl">heap</text>
  <rect x="430" y="70" width="180" height="40" rx="3" class="box"/><text x="442" y="95" class="mono">h e l l o</text>
  <path class="arrow" d="M220 120 C 330 120, 340 90, 428 90"/>
  <path d="M220 50 C 330 50, 340 80, 428 82" class="ghost" fill="none"/>
</svg>`, caption: 'A move copies only the stack part. The heap block stays where it is and still has exactly one owner.' },
        'If both `a` and `b` were usable, both would free the same block at the end of `main`: a **double free**. Instead, Rust says ownership **moved** to `b`. Using `a` afterwards is a compile error, and only `b` is dropped.',
        { h: 'Function calls move too' },
        'Passing a String to a function moves it into the function\'s parameter. When the function ends, the parameter is dropped.',
        { code: rs`
fn consume(s: String) {
    println!("got {s}");
} // s is dropped here: the heap block is freed

fn main() {
    let name = String::from("minipg");
    consume(name);
    println!("{name}");
}`, run: true, expect: 'compile-error' },
        'To keep using a value after a function had it, the function can give it back by returning it. Returning also moves.',
        { code: rs`
fn add_world(mut s: String) -> String {
    s.push_str(" world");
    s // ownership moves back out to the caller
}

fn main() {
    let s = String::from("hello");
    let s = add_world(s);
    println!("{s}");
}`, run: true },
        '`mut s` in the parameter list makes the parameter changeable, like `let mut`. `let s = add_world(s);` makes a new `s` that **shadows** the old name. The old `s` was already moved, so nothing is lost.',
        { mem: 'A move copies 24 bytes and leaves the heap data where it is. Moving a String with a million bytes costs the same as moving one with five.' },
      ],
    },
    {
      type: 'quiz', id: 'check-move',
      questions: [
        { id: 'q-move', q: 'Does this compile?', code: rs`
fn main() {
    let a = vec![1, 2, 3];
    let b = a;
    println!("{:?}", a);
}`, expect: 'compile-error',
          choices: ['Yes, it prints `[1, 2, 3]`', 'No: `a` was moved into `b`', 'Yes, but it crashes at run time'], answer: 1,
          explain: 'A Vec owns heap memory, so `let b = a;` moves it. After a move, the old name cannot be used. The compiler catches this, so nothing crashes at run time.' },
        { id: 'q-drop-order', q: 'In what order are `x`, `y` and `z` dropped at the end of `main` if they were created in that order?', choices: ['`x`, `y`, `z`', '`z`, `y`, `x`', 'Whatever order the allocator picks'], answer: 1,
          explain: 'Values are dropped in reverse order of creation, like a stack. Later values may depend on earlier ones, so they go first.' },
        { id: 'q-move-cost', q: 'Moving a String that holds 1 MB of text copies how many bytes?', choices: ['1 MB', '24 bytes: pointer, length, capacity', '0 bytes'], answer: 1,
          explain: 'A move copies only the stack part. The heap block stays where it is and gets a new owner.' },
      ],
    },
    {
      type: 'task', id: 't-fix', kind: 'build', title: 'Fix ownership errors',
      file: 'p1_06a_moves.rs',
      blocks: [
        'Each function in this file has a comment showing a first attempt that does **not** compile. Here is the first one. Run it and read the error.',
        { code: rs`
fn make_pair(word: String) -> Vec<String> {
    vec![word, word]
}

fn main() {
    println!("{:?}", make_pair(String::from("hi")));
}`, run: true, expect: 'compile-error' },
        'The first `word` moves into the Vec, so there is nothing left for the second. You need a **second** String with the same text. `word.clone()` makes one by allocating a new heap block and copying the bytes into it.',
        'The second function has a different problem: a `for` loop over a Vec **moves** the Vec into the loop, so it is gone afterwards. Read the error in the comment, then fix it without cloning.',
        { code: rs`
fn describe(words: Vec<String>) -> String {
    let mut bytes = 0;
    for w in words {
        bytes += w.len();
    }
    format!("{} words, {} bytes", words.len(), bytes)
}

fn main() {
    println!("{}", describe(vec![String::from("a"), String::from("bc")]));
}`, run: true, expect: 'compile-error' },
        '`format!` takes the same arguments as `println!` and returns the String instead of printing it.',
      ],
      newHere: [
        { name: '`Vec<String>`', what: 'A `Vec<String>` is a growable list of `String`s. The type between `<` and `>` names what it holds, here text instead of the numbers in lesson 1.5\'s `Vec<u32>`. Each `String` has its own heap block.' },
        { name: '`vec![a, b]`', what: '`vec![a, b]` builds a `Vec` holding the listed values, in order. Each value **moves** into the Vec, which becomes its new owner.' },
        { name: '`fn make_pair(word: String)`', what: 'A `String` parameter takes ownership. The caller\'s value moves into `word` at the call. It is dropped when the function ends, unless the function hands it on.' },
        { name: '`format!(...)`', what: '`format!` works like `println!`, but it returns the text as a new `String` instead of printing it.' },
        { name: '`word.clone()`', what: '`word.clone()` makes a second, independent `String` with the same text. It allocates a new heap block and copies the bytes into it.' },
        { name: '`assert_ne!(a, b, "message")` in the tests', what: '`assert_ne!` fails the test if the two values are **equal**. It is the opposite of `assert_eq!`.' },
        { name: '`pair[0].as_ptr()` in the tests', what: '`pair[0].as_ptr()` gives the address of the first String\'s heap bytes (lesson 1.5). The test compares two addresses to check that the Strings own separate blocks.' },
        { name: '`vec!["hi", "hi"]` in the tests', what: '`vec!["hi", "hi"]` is a `Vec<&str>` of literals. `==` can compare a `String` with a `&str`, element by element. So the test can check your `Vec<String>` against plain text.' },
      ],
      starter: rs`
// Ownership, part 1: fixing moves. main is your playground.
fn main() {
    println!("{:?}", make_pair(String::from("hi")));
    let words = vec![String::from("select"), String::from("from")];
    println!("{}", describe(words));
}

// Return a Vec with two copies of word.
// First attempt (does not compile: use of moved value):
//     vec![word, word]
fn make_pair(word: String) -> Vec<String> {
    todo!()
}

// Return "<count> words, <total bytes> bytes".
// First attempt (does not compile: borrow of moved value: words):
//     let mut bytes = 0;
//     for w in words {
//         bytes += w.len();
//     }
//     format!("{} words, {} bytes", words.len(), bytes)
fn describe(words: Vec<String>) -> String {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn make_pair_gives_two_equal_strings() {
        assert_eq!(make_pair(String::from("hi")), vec!["hi", "hi"], "make_pair(\"hi\") should be [\"hi\", \"hi\"]");
    }

    #[test]
    fn make_pair_strings_are_separate_heap_blocks() {
        let pair = make_pair(String::from("hi"));
        assert_ne!(pair[0].as_ptr(), pair[1].as_ptr(), "the two Strings should own separate heap blocks");
    }

    #[test]
    fn describe_counts_words_and_bytes() {
        let words = vec![String::from("select"), String::from("from"), String::from("t")];
        assert_eq!(describe(words), "3 words, 11 bytes", "select + from + t is 3 words and 6 + 4 + 1 = 11 bytes");
    }

    #[test]
    fn describe_an_empty_list() {
        assert_eq!(describe(Vec::new()), "0 words, 0 bytes", "an empty list has 0 words and 0 bytes");
    }
`,
      solution: rs`
// Ownership, part 1: fixing moves. main is your playground.
fn main() {
    println!("{:?}", make_pair(String::from("hi")));
    let words = vec![String::from("select"), String::from("from")];
    println!("{}", describe(words));
}

// Return a Vec with two copies of word.
// First attempt (does not compile: use of moved value):
//     vec![word, word]
fn make_pair(word: String) -> Vec<String> {
    vec![word.clone(), word]
}

// Return "<count> words, <total bytes> bytes".
// First attempt (does not compile: borrow of moved value: words):
//     let mut bytes = 0;
//     for w in words {
//         bytes += w.len();
//     }
//     format!("{} words, {} bytes", words.len(), bytes)
fn describe(words: Vec<String>) -> String {
    let count = words.len();
    let mut bytes = 0;
    for w in words {
        bytes += w.len();
    }
    format!("{} words, {} bytes", count, bytes)
}
`,
      why: [
        { name: '`vec![word.clone(), word]`',
          what: 'The first slot gets a fresh copy of the text. The second slot gets `word` itself, moved into the Vec.',
          why: 'Only one slot needs a new allocation, because `word` can fill the other. `vec![word.clone(), word.clone()]` also compiles, but it allocates twice. It then frees the original at the end of the function, wasting one allocation.' },
        { name: '`let count = words.len();` before the loop',
          what: '`len()` reads the length stored in the Vec, a `usize`. A `usize` is a plain number, so `count` gets a copy that stays valid after the Vec is gone.',
          why: 'The loop moves `words` and drops it, so the length must be read first. Cloning the Vec would copy every String to get one number. `count += 1` inside the loop also works, but the Vec already stores the length.' },
        { name: '`for w in words` stays as it was',
          what: '`for w in words` takes the Vec and hands out each `String` by value. Each `w` is dropped at the end of its turn.',
          why: 'This task is about moves, so we kept it. Lesson 1.7 uses `for w in &words`, which borrows the Vec and is the usual way to read a list.' },
        { name: '`format!("{} words, {} bytes", count, bytes)`',
          what: '`format!` builds the answer as a new `String`.',
          why: 'The function promises to return a `String`. `println!` would print the text and return nothing.' },
      ],
      hints: [
        'Read the compiler error for each attempt. It names the line where the value moved and the line where it was used after.',
        'For `make_pair`, one of the two slots can take `word` itself. The other needs its own copy.',
        'For `describe`, the only thing you need from `words` after the loop is its length. You can read the length **before** the loop moves the Vec.',
        { code: rs`
fn describe(words: Vec<String>) -> String {
    let count = words.len();
    // the loop from the comment, unchanged
    format!("{} words, {} bytes", count, bytes)
}` },
      ],
      after: [
        'Order matters in `vec![word.clone(), word]`: the clone happens first, while `word` is still yours. `vec![word, word.clone()]` would move first and then fail.',
        { note: 'In the next lesson you will loop with `for w in &words`, which looks at the Vec without taking it. That is the usual fix.' },
      ],
    },
    {
      type: 'task', id: 't-return', kind: 'build', title: 'Return ownership from a function',
      file: 'p1_06b_return.rs',
      blocks: [
        'A function that takes a value by move can change it and hand it back. Write two of them:',
        { list: [
          '`exclaim(s)` adds `!` to the end of `s` and returns it.',
          '`push_twice(v, x)` pushes `x` onto `v` two times and returns `v`.',
        ] },
        'The tests also check that you returned the **same** heap block you were given and did not build a new String. Moving costs nothing, while building a copy costs an allocation.',
      ],
      newHere: [
        { name: '`let s = exclaim(s);` in `main`', what: 'The call moves `s` into the function. The result moves back out into a **new** variable named `s`, which is shadowing (lesson 1.3).' },
        { name: '`Vec<i32>` and `vec![1, 2]`', what: '`Vec<i32>` is a growable list of `i32` numbers, built with the `vec!` macro (lesson 1.5).' },
        { name: '`String::with_capacity(16)` in the tests', what: 'It makes an empty String that already owns room for 16 bytes (lesson 1.5). Adding a few characters then never needs a bigger block. If the block moved, the address check would fail even for a correct answer.' },
        { name: '`let before = s.as_ptr();` in the tests', what: '`before` holds the address of the heap bytes before the call. The test then checks the address is unchanged, which proves your function changed the String it was given.' },
      ],
      starter: rs`
// Ownership, part 2: giving ownership back. main is your playground.
fn main() {
    let s = String::from("hello");
    let s = exclaim(s);
    println!("{s}");

    let v = vec![1, 2];
    let v = push_twice(v, 7);
    println!("{:?}", v);
}

// Add '!' to the end of s and give it back.
fn exclaim(s: String) -> String {
    todo!()
}

// Push x onto v two times and give v back.
fn push_twice(v: Vec<i32>, x: i32) -> Vec<i32> {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn exclaim_adds_an_exclamation_mark() {
        assert_eq!(exclaim(String::from("hi")), "hi!", "exclaim(\"hi\") should be hi!");
    }

    #[test]
    fn exclaim_reuses_the_same_heap_block() {
        let mut s = String::with_capacity(16);
        s.push_str("hi");
        let before = s.as_ptr();
        let s = exclaim(s);
        assert_eq!(s.as_ptr(), before, "exclaim should change the String it was given (push onto it), not build a new one");
    }

    #[test]
    fn push_twice_adds_two_copies() {
        assert_eq!(push_twice(vec![1], 5), vec![1, 5, 5], "push_twice([1], 5) should be [1, 5, 5]");
        assert_eq!(push_twice(Vec::new(), 0), vec![0, 0], "push_twice([], 0) should be [0, 0]");
    }

    #[test]
    fn push_twice_reuses_the_same_heap_block() {
        let mut v = Vec::with_capacity(16);
        v.push(1);
        let before = v.as_ptr();
        let v = push_twice(v, 2);
        assert_eq!(v.as_ptr(), before, "push_twice should push onto the Vec it was given, not build a new one");
    }
`,
      solution: rs`
// Ownership, part 2: giving ownership back. main is your playground.
fn main() {
    let s = String::from("hello");
    let s = exclaim(s);
    println!("{s}");

    let v = vec![1, 2];
    let v = push_twice(v, 7);
    println!("{:?}", v);
}

// Add '!' to the end of s and give it back.
fn exclaim(mut s: String) -> String {
    s.push('!');
    s
}

// Push x onto v two times and give v back.
fn push_twice(mut v: Vec<i32>, x: i32) -> Vec<i32> {
    v.push(x);
    v.push(x);
    v
}
`,
      why: [
        { name: '`fn exclaim(mut s: String)`',
          what: '`mut` in front of a parameter makes it changeable inside the function, like `let mut`.',
          why: 'The function owns `s`, but the compiler refuses the `push` without `mut`. Writing `let mut s = s;` as the first line has the same effect. The parameter form is shorter.' },
        { name: '`s.push(\'!\')`',
          what: '`push` adds one `char` to the end. Text in single quotes is a `char`, one character.',
          why: '`s.push_str("!")` does the same with a `&str`, and `push` fits a single character. `format!("{s}!")` gives the right text in a new heap block, and the test checks for that.' },
        { name: '`s` as the last line',
          what: '`s` on the last line returns the String to the caller. The move copies its 24 stack bytes and leaves the heap bytes where they are.',
          why: 'Moving out costs nothing extra. This is how a function gives ownership back.' },
        { name: 'Two `v.push(x)` lines',
          what: '`x` is an `i32`, which is Copy. Each push copies the number, and `x` stays usable.',
          why: 'Two lines say "twice" more plainly than a loop. `for _ in 0..2 { v.push(x); }` works too, and would be the better choice for a larger count.' },
      ],
      hints: [
        'The function owns `s` now, so it may change it. But you have to mark a parameter as changeable first.',
        'Write `mut` before the parameter name: `fn exclaim(mut s: String) -> String`.',
        'Push, then return the parameter as the last expression. `format!("{s}!")` would also give the right text, but it allocates a new String, and the heap-block test will catch that.',
        { code: rs`
fn push_twice(mut v: Vec<i32>, x: i32) -> Vec<i32> {
    v.push(x);
    // one more line, then return v
}` },
      ],
      after: [
        'Notice that `x` was used twice without any trouble. Passing an `i32` copies it, and the next section explains why.',
      ],
    },
    {
      type: 'read', id: 'copy-clone', title: 'Copy, Clone, and why there is no garbage collector',
      blocks: [
        'This compiles, even though it looks like the move example:',
        { code: rs`
let a: i32 = 5;
let b = a;
println!("{a} {b}");`, run: true, wrap: true },
        'An `i32` is 4 bytes on the stack and owns nothing on the heap. Copying those 4 bytes gives a complete, independent value, so there is no danger of a double free. Types like this are **Copy**: assignment copies them and the old name stays usable.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="Left: copying an i32 duplicates 4 bytes on the stack, both usable. Right: clone of a String allocates a new heap block and copies the bytes, giving two owners of two separate blocks">
  <text x="20" y="20" class="t">Copy: i32</text>
  <rect x="20" y="36" width="110" height="34" rx="3" class="ok"/><text x="32" y="58" class="mono">a: 5</text>
  <rect x="20" y="100" width="110" height="34" rx="3" class="ok"/><text x="32" y="122" class="mono">b: 5</text>
  <path class="arrow-o" d="M75 70 V98"/>
  <text x="20" y="160" class="lbl">4 bytes copied, both usable,</text>
  <text x="20" y="176" class="lbl">nothing on the heap</text>
  <text x="240" y="20" class="t">Clone: String</text>
  <rect x="240" y="36" width="170" height="34" rx="3" class="ok"/><text x="252" y="58" class="mono">a: ptr | 5 | 5</text>
  <rect x="240" y="100" width="170" height="34" rx="3" class="ok"/><text x="252" y="122" class="mono">b: ptr | 5 | 5</text>
  <rect x="470" y="36" width="150" height="34" rx="3" class="box"/><text x="482" y="58" class="mono">h e l l o</text>
  <rect x="470" y="100" width="150" height="34" rx="3" class="hot"/><text x="482" y="122" class="mono">h e l l o</text>
  <path class="arrow" d="M410 53 H468"/><path class="arrow" d="M410 117 H468"/>
  <path class="arrow-o" d="M545 70 V98"/><text x="555" y="89" class="lbl">copy bytes</text>
  <text x="240" y="160" class="lbl">a new allocation and a byte copy:</text>
  <text x="240" y="176" class="lbl">two owners of two separate blocks</text>
</svg>`, caption: 'Copy is a cheap, automatic stack copy. Clone is an explicit deep copy that allocates.' },
        { table: { head: ['Kind', 'Examples', 'What `let b = a;` does'], rows: [
          ['Copy', '`i32`, `u8`, `f64`, `bool`, `char`, `usize`', 'copies the bytes, `a` still usable'],
          ['Move', '`String`, `Vec<T>`, anything that owns heap memory', 'moves ownership, `a` is unusable'],
        ] } },
        'When you want a second independent String or Vec, call `.clone()`. Rust makes you write it out because it costs an allocation and a copy of all the bytes.',
        { h: 'Why Rust needs no garbage collector' },
        'Languages handle freeing in one of three ways:',
        { table: { head: ['Approach', 'Who frees', 'Cost'], rows: [
          ['Manual (C)', 'you call `free`', 'easy to forget (leak) or do twice (crash, security bugs)'],
          ['Garbage collector (Java, Go, Python)', 'a runtime that scans memory for unreachable values', 'extra CPU and memory, pauses at unpredictable times'],
          ['Ownership (Rust)', 'the compiler inserts the free where the owner\'s scope ends', 'nothing at run time, because the rules are checked when compiling'],
        ] } },
        { mem: 'There is no hidden runtime. The free that the compiler inserts at a closing brace is the same call a careful C programmer would write by hand. For a database this means no garbage collector pause in the middle of a query, and memory goes back as soon as a page or row buffer is no longer needed.', title: 'What the compiler writes for you' },
        { pg: 'Postgres is written in C, so it cannot rely on ownership. It uses **memory contexts** instead: every allocation belongs to a context (per query, per row, per transaction), and the whole context is freed at once when that work ends. This also ties freeing to a scope, but Postgres builds it by hand.' },
      ],
    },
    {
      type: 'quiz', id: 'check-copy',
      questions: [
        { id: 'q-copy', q: 'What does this print?', wrap: true, code: rs`
let a = 'x';
let b = a;
println!("{a}{b}");`,
          choices: ['`xx`', 'It does not compile: `a` was moved', '`x`'], answer: 0,
          explain: 'A `char` is a small fixed-size value with nothing on the heap, so it is Copy. `a` is still usable after `let b = a;`.' },
        { id: 'q-clone', q: 'What does this print?', wrap: true, code: rs`
let a = String::from("hi");
let mut b = a.clone();
b.push('!');
println!("{a} {b}");`,
          choices: ['`hi! hi!`', '`hi hi!`', 'It does not compile'], answer: 1,
          explain: '`clone` made a separate heap block for `b`. Changing `b` does not touch `a`\'s bytes.' },
        { id: 'q-gc', q: 'When does Rust free a String\'s heap memory?', choices: ['When a garbage collector finds it unreachable', 'When its owner goes out of scope, at a point the compiler decides', 'Only when you call `free`'], answer: 1,
          explain: 'The compiler knows where each owner\'s scope ends and inserts the drop there. Nothing runs in the background.' },
      ],
    },
    {
      type: 'task', id: 't-clone', kind: 'build', title: 'Choose clone or move',
      file: 'p1_06c_clone.rs',
      blocks: [
        'Write `history(start, edits)`: it returns every version of a text as it is edited. Each edit adds one `+` to the end.',
        { code: rs`
history(String::from("a"), 3)  ==  ["a", "a+", "a++", "a+++"]`, file: 'what the tests want' },
        'You keep changing one current String, and the list must keep a snapshot of each version. Think about which pushes need a `clone` and which can **move**. Clone only where you must. The tests check that the last version is the very String you were given.',
      ],
      newHere: [
        { name: '`fn history(start: String, edits: u32) -> Vec<String>`', what: '`history` takes ownership of `start` and a count `edits`. It returns a list of Strings that the caller will own.' },
        { name: '`for _ in 0..edits`', what: 'This loop runs `edits` times. `_` means you do not need the counter (lesson 1.4).' },
        { name: '`versions[2]` in the tests', what: '`versions[2]` is the third element. Indexes start at 0.' },
        { name: '`String::with_capacity(32)` in the tests', what: 'It gives the start text room for 32 bytes. Adding `+` then never moves the heap block, so the test can compare addresses fairly.' },
      ],
      starter: rs`
// Ownership, part 3: clone or move? main is your playground.
fn main() {
    let versions = history(String::from("select"), 3);
    println!("{:?}", versions);
}

// Return every version of the text: start, then start with one '+' added,
// and so on, edits times. history("a", 2) is ["a", "a+", "a++"].
fn history(start: String, edits: u32) -> Vec<String> {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn no_edits_gives_just_the_start() {
        assert_eq!(history(String::from("a"), 0), vec!["a"], "history(\"a\", 0) should be [\"a\"]");
    }

    #[test]
    fn three_edits_give_four_versions() {
        assert_eq!(history(String::from("a"), 3), vec!["a", "a+", "a++", "a+++"], "history(\"a\", 3) should be [\"a\", \"a+\", \"a++\", \"a+++\"]");
    }

    #[test]
    fn the_last_version_is_moved_not_cloned() {
        let mut start = String::with_capacity(32);
        start.push_str("a");
        let ptr = start.as_ptr();
        let versions = history(start, 2);
        assert_eq!(versions[2].as_ptr(), ptr, "the last version should be the String you were given, moved into the list (clone only the snapshots before it)");
    }
`,
      solution: rs`
// Ownership, part 3: clone or move? main is your playground.
fn main() {
    let versions = history(String::from("select"), 3);
    println!("{:?}", versions);
}

// Return every version of the text: start, then start with one '+' added,
// and so on, edits times. history("a", 2) is ["a", "a+", "a++"].
fn history(start: String, edits: u32) -> Vec<String> {
    let mut current = start;
    let mut versions = Vec::new();
    for _ in 0..edits {
        versions.push(current.clone());
        current.push('+');
    }
    versions.push(current);
    versions
}
`,
      why: [
        { name: '`let mut current = start;`',
          what: 'This moves `start` into a new changeable variable. No bytes on the heap are copied.',
          why: '`fn history(mut start: String, ...)` would work the same way. We picked `current` because the name says "the version being edited".' },
        { name: '`let mut versions = Vec::new();`',
          what: '`Vec::new()` makes an empty Vec with no heap block yet. Rust works out the element type from the `push` calls below.',
          why: '`Vec::with_capacity(edits as usize + 1)` would allocate once up front and avoid regrowing. We kept the simpler form because the list is small here.' },
        { name: '`versions.push(current.clone())` inside the loop',
          what: 'This stores a copy of the current text as a snapshot.',
          why: 'The loop edits `current` again after this line. Pushing `current` itself would move it into the list, and the next `push(\'+\')` would not compile.' },
        { name: 'Snapshot first, then `current.push(\'+\')`',
          what: 'Each turn saves the version and then edits it.',
          why: 'This order makes the first element the untouched start text, which is what the tests expect.' },
        { name: '`versions.push(current)` after the loop',
          what: 'This moves the last version into the list.',
          why: 'Nothing uses `current` after this line, so it can move and save one clone. The test checks that the last element is the String you were given.' },
      ],
      hints: [
        'Keep one changeable String, `current`, and one Vec of versions. Edit `current` in a loop.',
        'Inside the loop you still need `current` after you store it, so the store must be a `clone`.',
        'After the loop you no longer need `current` at all. So the final version can be moved into the list, no clone.',
        { code: rs`
let mut current = start;
let mut versions = Vec::new();
for _ in 0..edits {
    // snapshot, then edit
}
versions.push(current);
versions` },
      ],
      after: [
        'As a rule of thumb, clone when you need the value **and** something else needs its own copy. Move when you are done with it. The compiler tells you when a move is not allowed, so start without clones and add them only where it complains.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-rule', q: 'State the ownership rule, and what happens at the end of an owner\'s scope.', a: 'Each value has exactly one owner. When the owner goes out of scope, the value is dropped and its heap memory is freed (in reverse order of creation).' },
        { id: 'r-move', q: 'Draw what `let b = a;` does when `a` is a String. Why can `a` not be used afterwards?', draw: true,
          a: 'The 24 stack bytes (ptr, len, cap) are copied into `b`. The heap block itself is not copied. Both would point to the same block, so if both were usable it would be freed twice. Rust marks `a` as moved.' },
        { id: 'r-copy-clone', q: 'What is the difference between Copy and Clone?', a: 'Copy types (`i32`, `bool`, `char`...) live entirely on the stack and are copied automatically on assignment. Clone is an explicit `.clone()` that makes a deep copy, allocating new heap memory for types like String and Vec.' },
        { id: 'r-gc', q: 'Why does Rust not need a garbage collector?', a: 'The compiler knows where every owner\'s scope ends and inserts the free there. There is no runtime scanning memory, so no pauses and no extra memory, and no double frees or forgotten frees like in C.' },
        { id: 'r-raii', q: 'What is RAII? Give an example other than memory.', a: 'Resource acquisition is initialization: a value owns a resource and releases it when dropped. A `File` closes its file descriptor when it goes out of scope, and a lock guard unlocks its lock.' },
      ],
    },
  ],
};
