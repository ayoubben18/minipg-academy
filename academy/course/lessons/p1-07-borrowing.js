const rs = String.raw;

export default {
  goal: 'Use references to read and change values without taking ownership, and understand the two borrowing rules and the bugs they prevent.',
  sections: [
    {
      type: 'read', id: 'refs', title: 'A reference is an address',
      blocks: [
        'In the last lesson, a function that only wanted to **look** at a String had to take it and give it back. A **reference** lets a function use a value while the caller keeps owning it.',
        { code: rs`
fn byte_len(s: &String) -> usize {
    s.len()
}

fn main() {
    let name = String::from("minipg");
    let n = byte_len(&name);
    println!("{name} has {n} bytes"); // name is still ours
}`, run: true },
        '`&name` makes a reference to `name`. The type `&String` means "a reference to a String". Making a reference is called **borrowing**. The function borrows the String, and the owner gets it back when the function ends.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="In main's frame, name is a String pointing to heap bytes. In byte_len's frame, s is an 8-byte reference holding the address of name on the stack">
  <text x="20" y="20" class="lbl">stack</text>
  <rect x="20" y="28" width="250" height="64" rx="4" class="frame"/>
  <text x="32" y="44" class="lbl">frame of main</text>
  <rect x="32" y="52" width="226" height="30" rx="3" class="hot"/><text x="44" y="72" class="mono">name: ptr | len 6 | cap 6</text>
  <rect x="20" y="110" width="250" height="64" rx="4" class="frame"/>
  <text x="32" y="126" class="lbl">frame of byte_len</text>
  <rect x="32" y="134" width="150" height="30" rx="3" class="lend"/><text x="44" y="154" class="mono">s: &amp;String</text>
  <path class="arrow-b" d="M182 149 C 300 149, 300 67, 260 67"/>
  <text x="300" y="120" class="lbl blue">8 bytes: the address of name</text>
  <text x="420" y="20" class="lbl">heap</text>
  <rect x="420" y="52" width="200" height="30" rx="3" class="box"/><text x="432" y="72" class="mono">m i n i p g</text>
  <path class="arrow" d="M258 60 C 330 40, 380 50, 418 62"/>
</svg>`, caption: 'The reference points at the owner itself. Nothing is copied, and nothing is freed when the reference goes away.' },
        { mem: 'A reference is an address, 8 bytes on a 64-bit machine. Creating one copies no data. When a reference goes out of scope, nothing is dropped, because a reference owns nothing. Only the owner frees memory.' },
        'To read the value a reference points to, you **dereference** it with `*`. For method calls and printing, Rust does this for you, which is why `s.len()` worked above.',
        { code: rs`
let x: i32 = 41;
let r: &i32 = &x;
let y = *r + 1; // follow the address, read 41, add 1
println!("x = {x}, r points to {r}, y = {y}");
println!("r holds the address {:p}", r);`, run: true, wrap: true },
        { h: 'Changing through a reference' },
        'A plain `&` reference is read-only. To change the value, borrow it with `&mut`. The owner must be `mut` too.',
        { code: rs`
fn add_semicolon(s: &mut String) {
    s.push(';');
}

fn main() {
    let mut sql = String::from("select 1");
    add_semicolon(&mut sql);
    println!("{sql}");
}`, run: true },
      ],
    },
    {
      type: 'read', id: 'rules', title: 'The two rules: many readers or one writer',
      blocks: [
        'At any moment, a value can have **either** any number of `&` references, **or** exactly one `&mut` reference, and never both at once. The part of the compiler that checks this is called the **borrow checker**.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Left: one value with three shared references reading it, allowed. Right: one value with a single mutable reference, allowed. Bottom: a mutable reference together with a shared reference is not allowed">
  <text x="20" y="20" class="t">Many readers: ok</text>
  <rect x="100" y="40" width="100" height="34" rx="3" class="hot"/><text x="150" y="62" text-anchor="middle" class="mono">v</text>
  <rect x="20" y="110" width="70" height="30" rx="3" class="lend"/><text x="55" y="130" text-anchor="middle" class="mono">&amp;v</text>
  <rect x="115" y="110" width="70" height="30" rx="3" class="lend"/><text x="150" y="130" text-anchor="middle" class="mono">&amp;v</text>
  <rect x="210" y="110" width="70" height="30" rx="3" class="lend"/><text x="245" y="130" text-anchor="middle" class="mono">&amp;v</text>
  <path class="arrow-b" d="M55 110 L120 76"/><path class="arrow-b" d="M150 110 V76"/><path class="arrow-b" d="M245 110 L180 76"/>
  <text x="340" y="20" class="t">One writer: ok</text>
  <rect x="380" y="40" width="100" height="34" rx="3" class="hot"/><text x="430" y="62" text-anchor="middle" class="mono">v</text>
  <rect x="380" y="110" width="100" height="30" rx="3" class="lend"/><text x="430" y="130" text-anchor="middle" class="mono">&amp;mut v</text>
  <path class="arrow-b" d="M430 110 V76"/>
  <rect x="520" y="110" width="100" height="30" rx="3" class="err"/><text x="570" y="130" text-anchor="middle" class="mono">&amp;v</text>
  <path class="arrow-b" d="M560 110 L470 76"/>
  <text x="570" y="160" text-anchor="middle" class="lbl">not while &amp;mut exists</text>
</svg>`, caption: 'Several readers can share a value. A writer needs it to itself.' },
        'These rules prevent a real bug. Run this and read the error.',
        { code: rs`
fn main() {
    let mut v = vec![1, 2, 3];
    let first = &v[0];   // a reference into v's heap block
    v.push(4);           // may move the whole block (lesson 1.5)
    println!("{first}");
}`, run: true, expect: 'compile-error' },
        'Remember how a Vec grows: when it is full, `push` allocates a new block, copies the elements and **frees the old block**. `first` would still hold the address of the old, freed block. Reading it would read garbage. In C this compiles and becomes a crash or a security hole.',
        { svg: `<svg viewBox="0 0 640 180" role="img" aria-label="first points into v's old heap block. push moves the elements into a new, bigger block and frees the old one, so first would point at freed memory">
  <text x="20" y="20" class="lbl">stack</text>
  <rect x="20" y="30" width="120" height="32" rx="3" class="hot"/><text x="32" y="51" class="mono">v: ptr ...</text>
  <rect x="20" y="110" width="120" height="32" rx="3" class="err"/><text x="32" y="131" class="mono">first: &amp;i32</text>
  <text x="260" y="20" class="lbl">old block, freed by push</text>
  <rect x="260" y="110" width="40" height="32" class="ghost"/><text x="280" y="131" text-anchor="middle" class="mono">1</text>
  <rect x="300" y="110" width="40" height="32" class="ghost"/><text x="320" y="131" text-anchor="middle" class="mono">2</text>
  <rect x="340" y="110" width="40" height="32" class="ghost"/><text x="360" y="131" text-anchor="middle" class="mono">3</text>
  <text x="400" y="20" class="lbl">new block</text>
  <rect x="400" y="30" width="40" height="32" class="ok"/><text x="420" y="51" text-anchor="middle" class="mono">1</text>
  <rect x="440" y="30" width="40" height="32" class="ok"/><text x="460" y="51" text-anchor="middle" class="mono">2</text>
  <rect x="480" y="30" width="40" height="32" class="ok"/><text x="500" y="51" text-anchor="middle" class="mono">3</text>
  <rect x="520" y="30" width="40" height="32" class="hot"/><text x="540" y="51" text-anchor="middle" class="mono">4</text>
  <path class="arrow" d="M140 46 H398"/>
  <path class="arrow-b" d="M140 126 H258"/>
  <text x="140" y="168" class="lbl">first still points at the old address: a dangling reference</text>
</svg>`, caption: 'Changing a value while someone holds a reference into it can free the memory they point to. That is why no `&mut` is allowed while `&` references exist.' },
        'The fix is to stop using the reference before you change the Vec, or to copy the value out first:',
        { code: rs`
let mut v = vec![1, 2, 3];
let first = v[0];   // an i32 is Copy: this copies the number, no reference
v.push(4);
println!("{first} {:?}", v);`, run: true, wrap: true },
        { note: 'A reference counts as alive until its **last use**, which can come before the end of the scope. So `let r = &v; println!("{r}"); v.push(1);` is fine, because `r` is finished before the push.', title: 'Borrows end at their last use' },
        { mem: 'The one-writer rule also lets the compiler generate faster code. If you hold a `&i32`, nothing else can change that integer while you use it, so the compiler can keep it in a CPU register instead of re-reading memory each time.' },
      ],
    },
    {
      type: 'quiz', id: 'check-rules',
      questions: [
        { id: 'q-two-readers', q: 'Does this compile?', wrap: true, code: rs`
let s = String::from("hi");
let a = &s;
let b = &s;
println!("{a} {b} {s}");`,
          choices: ['Yes, it prints `hi hi hi`', 'No: two references to the same String', 'No: `s` was moved into `a`'], answer: 0,
          explain: 'Any number of shared `&` references can exist at the same time. Borrowing never moves, so `s` is still usable too.' },
        { id: 'q-mut-and-read', q: 'Does this compile?', code: rs`
fn main() {
    let mut s = String::from("hi");
    let r = &s;
    s.push('!');
    println!("{r}");
}`, expect: 'compile-error',
          choices: ['Yes, it prints `hi!`', 'Yes, it prints `hi`', 'No: `s` is changed while `r` is still in use'], answer: 2,
          explain: '`push` needs a `&mut` borrow of `s`, but `r` is used afterwards, so a shared borrow is still alive. Push could reallocate and leave `r` dangling.' },
        { id: 'q-size', q: 'How many bytes is a `&String` on a 64-bit machine?', choices: ['8: one address', '24: like a String', 'As many as the text'], answer: 0,
          explain: 'A reference holds the address of the String. The String itself (24 bytes) stays where its owner keeps it.' },
        { id: 'q-last-use', q: 'Does this compile?', wrap: true, code: rs`
let mut v = vec![1];
let r = &v;
println!("{:?}", r);
v.push(2);
println!("{:?}", v);`,
          choices: ['Yes', 'No: `r` is still in scope during the push'], answer: 0,
          explain: 'A borrow lasts until its last use. `r` is last used in the first `println!`, so the push is allowed.' },
      ],
    },
    {
      type: 'task', id: 't-read', kind: 'build', title: 'Read through a reference',
      file: 'p1_07a_read.rs',
      blocks: [
        'Write two functions that only **read** their input, so they borrow it with `&`. The caller keeps ownership and can use the values afterwards (look at `main`).',
        { list: [
          '`total(v)` returns the sum of the numbers in `v`.',
          '`longest(words)` returns the length in bytes of the longest word, or 0 for an empty list.',
        ] },
        'Looping over a borrowed Vec with `for x in v` (where `v` is a `&Vec`) gives you a reference to each element. The elements themselves stay in the Vec.',
      ],
      newHere: [
        { name: '`total(&nums)`', what: '`&nums` lends `nums` to the function. The function gets an address, and `main` keeps ownership, so it can still print `nums` afterwards.' },
        { name: '`fn total(v: &Vec<i32>) -> i32`', what: '`&Vec<i32>` means "a reference to a Vec of `i32`". The function can read the Vec but cannot change it or drop it.' },
        { name: '`-> usize`', what: '`longest` returns a `usize`, the unsigned type Rust uses for lengths and indexes (lesson 1.2). `w.len()` gives a `usize`, so the answer has the same type.' },
        { name: '`for x in v` when `v` is a `&Vec`', what: 'Looping over a borrowed Vec gives a reference to each element, here a `&i32`. The elements stay in the Vec.' },
        { name: '`*x`', what: '`*x` follows the reference to its value. If `x` is a `&i32`, then `*x` is the `i32` itself.' },
        { name: '`total(&vec![3, 4, 5])` in the tests', what: 'It builds a Vec on that line and lends it to `total`. The Vec is dropped at the end of the line, once nothing uses it.' },
        { name: '`total(&Vec::new())` in the tests', what: 'This lends an empty Vec. Rust works out that it is a `Vec<i32>` from `total`\'s parameter type.' },
      ],
      starter: rs`
// Borrowing, part 1: reading through &. main is your playground.
fn main() {
    let nums = vec![3, 4, 5];
    let words = vec![String::from("select"), String::from("from"), String::from("t")];
    println!("total {}", total(&nums));
    println!("longest {}", longest(&words));
    println!("still mine: {:?} {:?}", nums, words);
}

// Sum of all numbers.
fn total(v: &Vec<i32>) -> i32 {
    todo!()
}

// Length in bytes of the longest word, 0 if there are none.
fn longest(words: &Vec<String>) -> usize {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn total_adds_all_numbers() {
        assert_eq!(total(&vec![3, 4, 5]), 12, "3 + 4 + 5 should be 12");
        assert_eq!(total(&vec![-2, 2]), 0, "-2 + 2 should be 0");
    }

    #[test]
    fn total_of_nothing_is_zero() {
        assert_eq!(total(&Vec::new()), 0, "the sum of an empty list is 0");
    }

    #[test]
    fn longest_finds_the_longest_word() {
        let words = vec![String::from("select"), String::from("from"), String::from("t")];
        assert_eq!(longest(&words), 6, "the longest of select, from, t is select: 6 bytes");
        assert_eq!(words.len(), 3, "the caller should still own the words afterwards");
    }

    #[test]
    fn longest_of_nothing_is_zero() {
        assert_eq!(longest(&Vec::new()), 0, "an empty list has no words, so 0");
    }
`,
      solution: rs`
// Borrowing, part 1: reading through &. main is your playground.
fn main() {
    let nums = vec![3, 4, 5];
    let words = vec![String::from("select"), String::from("from"), String::from("t")];
    println!("total {}", total(&nums));
    println!("longest {}", longest(&words));
    println!("still mine: {:?} {:?}", nums, words);
}

// Sum of all numbers.
fn total(v: &Vec<i32>) -> i32 {
    let mut sum = 0;
    for x in v {
        sum += *x;
    }
    sum
}

// Length in bytes of the longest word, 0 if there are none.
fn longest(words: &Vec<String>) -> usize {
    let mut best = 0;
    for w in words {
        if w.len() > best {
            best = w.len();
        }
    }
    best
}
`,
      why: [
        { name: '`&Vec<i32>` as the parameter',
          what: 'Both functions only read, so they borrow the list.',
          why: 'Taking `Vec<i32>` by value would move the list into the function and free it at the end. Then `main` could not print it. Lesson 1.8 shows `&[i32]`, which accepts even more kinds of lists.' },
        { name: '`for x in v`',
          what: 'The loop visits every element through a reference.',
          why: '`for i in 0..v.len()` with `v[i]` also works. `for x in v` is shorter and has no index that could go past the end.' },
        { name: '`sum += *x`',
          what: 'It reads the number `x` points at and adds it to `sum`.',
          why: 'Rust also accepts `sum += x`, because adding a `&i32` to an `i32` is allowed. We wrote `*x` so you can see the step where the address is followed.' },
        { name: '`let mut sum = 0;`',
          what: '`sum` is a running total starting at zero. Rust makes it an `i32`, because the function returns it.',
          why: 'For an empty list the loop never runs and the answer is 0, which the tests want.' },
        { name: 'A running maximum in `longest`',
          what: '`best` starts at 0 and grows each time a longer word turns up.',
          why: 'Starting at 0 also gives the right answer for an empty list. Lesson 1.12 shows a one-line form with iterators (`.map(...).max()`).' },
      ],
      hints: [
        'Both functions follow the same pattern: a running value that starts at 0, a `for` loop, and an update inside it.',
        'In `for x in v` with `v: &Vec<i32>`, `x` is a `&i32`, an address. Use `*x` to get the number. (Rust would also accept `sum += x` here, but writing `*x` shows what is going on.)',
        'In `longest`, each `w` is a `&String`. Calling `w.len()` works directly, because method calls dereference for you.',
        { code: rs`
fn total(v: &Vec<i32>) -> i32 {
    let mut sum = 0;
    for x in v {
        // add the number x points to
    }
    sum
}` },
      ],
      after: [
        'This is the fix promised in the ownership lesson. `for w in &words` loops without moving the Vec.',
        { mem: 'Calling `longest(&words)` passed one 8-byte address. No String was copied and nothing was freed when the function returned.' },
      ],
    },
    {
      type: 'task', id: 't-mut', kind: 'build', title: 'Change through &mut',
      file: 'p1_07b_mut.rs',
      blocks: [
        'These two functions change what they borrow. They return nothing, because the change happens in the caller\'s value, through the address.',
        { list: [
          '`add_suffix(s, suffix)` adds `suffix` to the end of `s`.',
          '`double_all(v)` multiplies every number in `v` by 2, in place.',
        ] },
        'To change an element through a reference, write through the address with `*`: `*x = 10;` means "store 10 at the place `x` points to".',
      ],
      newHere: [
        { name: '`fn add_suffix(s: &mut String, suffix: &str)`', what: 'The first parameter borrows a String with permission to change it. The second borrows text for reading. A literal like `"_pkey"` is already a `&str`.' },
        { name: 'No `->` in the signature', what: 'A function without `->` returns nothing. Rust writes "nothing" as `()`, the empty value, called **unit**.' },
        { name: '`add_suffix(&mut s, "_pkey")`', what: '`&mut s` lends `s` for changing. `s` must be declared with `let mut`, because the change happens to it.' },
        { name: '`let mut v: Vec<i32> = Vec::new();` in the tests', what: 'An empty Vec gives Rust no element to guess the type from. So the test writes the type out after the colon.' },
        { name: '`v.is_empty()` and `assert!` in the tests', what: '`is_empty()` returns `true` when the length is 0. `assert!(condition, "message")` fails the test when the condition is `false`.' },
        { name: '`*x = 10;`', what: '`*x = 10;` writes 10 into the place `x` points at. This works only when `x` is a `&mut` reference.' },
      ],
      starter: rs`
// Borrowing, part 2: changing through &mut. main is your playground.
fn main() {
    let mut s = String::from("users");
    add_suffix(&mut s, "_pkey");
    println!("{s}");

    let mut v = vec![1, 2, 3];
    double_all(&mut v);
    println!("{:?}", v);
}

// Add suffix to the end of s.
fn add_suffix(s: &mut String, suffix: &str) {
    todo!()
}

// Multiply every number in v by 2.
fn double_all(v: &mut Vec<i32>) {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn add_suffix_changes_the_callers_string() {
        let mut s = String::from("users");
        add_suffix(&mut s, "_pkey");
        assert_eq!(s, "users_pkey", "after add_suffix(&mut s, \"_pkey\") s should be users_pkey");
    }

    #[test]
    fn double_all_doubles_in_place() {
        let mut v = vec![1, -2, 3];
        let before = v.as_ptr();
        double_all(&mut v);
        assert_eq!(v, vec![2, -4, 6], "[1, -2, 3] doubled should be [2, -4, 6]");
        assert_eq!(v.as_ptr(), before, "double_all should change the numbers where they are, not build a new Vec");
    }

    #[test]
    fn double_all_on_empty_does_nothing() {
        let mut v: Vec<i32> = Vec::new();
        double_all(&mut v);
        assert!(v.is_empty(), "an empty Vec should stay empty");
    }
`,
      solution: rs`
// Borrowing, part 2: changing through &mut. main is your playground.
fn main() {
    let mut s = String::from("users");
    add_suffix(&mut s, "_pkey");
    println!("{s}");

    let mut v = vec![1, 2, 3];
    double_all(&mut v);
    println!("{:?}", v);
}

// Add suffix to the end of s.
fn add_suffix(s: &mut String, suffix: &str) {
    s.push_str(suffix);
}

// Multiply every number in v by 2.
fn double_all(v: &mut Vec<i32>) {
    for x in v {
        *x *= 2;
    }
}
`,
      why: [
        { name: '`s.push_str(suffix)`',
          what: '`push_str` appends the text to the caller\'s String, through the reference.',
          why: 'The String may need a bigger heap block. That is allowed, because a `&mut` borrow guarantees no one else is looking at the old block.' },
        { name: 'Returning nothing',
          what: 'Both functions change the value in place and return `()`.',
          why: 'Returning a new String or Vec would allocate fresh memory. The test on `double_all` checks the heap address to make sure the numbers were changed where they are.' },
        { name: '`for x in v` over a `&mut Vec<i32>`',
          what: 'Each `x` is a `&mut i32`, a reference that may change one element.',
          why: '`for i in 0..v.len() { v[i] *= 2; }` also works at the same speed. The `for x in v` form needs no index.' },
        { name: '`*x *= 2`',
          what: '`*x *= 2` means `*x = *x * 2`. `*=` multiplies the left side by the right side and stores the result there.',
          why: 'The `*` is required, because `x` is an address. You want to change the number stored at it.' },
      ],
      hints: [
        '`add_suffix` is one line that calls a String method you used in lesson 1.5.',
        'In `double_all`, `for x in v` where `v` is a `&mut Vec<i32>` gives you a `&mut i32` for each element.',
        'To change the number, write through the reference: `*x = *x * 2;` or the short form `*x *= 2;`.',
        'You can also loop over indexes with `for i in 0..v.len()` and change `v[i]`.',
        { code: rs`
fn double_all(v: &mut Vec<i32>) {
    for x in v {
        // write through x
    }
}` },
      ],
    },
    {
      type: 'read', id: 'dangling', title: 'Dangling references are impossible',
      blocks: [
        'A **dangling reference** points to memory that has already been freed. Rust rules them out at compile time. The simplest way to try is to return a reference to a local variable.',
        { code: rs`
fn make_name() -> &String {
    let s = String::from("minipg");
    &s
} // s is dropped here, its block freed

fn main() {
    let name = make_name();
    println!("{name}");
}`, run: true, expect: 'compile-error' },
        'The error says the function returns a borrowed value but there is nothing to borrow it from. `s` dies when the function returns, so a reference to it would point into a dead frame and a freed heap block. The fix is to return the `String` itself, which moves ownership out.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="make_name's frame holds s, which is dropped when the function returns. A reference returned to main would point into the gone frame">
  <text x="20" y="20" class="lbl">stack</text>
  <rect x="20" y="30" width="230" height="56" rx="4" class="frame"/>
  <text x="32" y="46" class="lbl">frame of main</text>
  <rect x="32" y="52" width="150" height="26" rx="3" class="err"/><text x="44" y="70" class="mono">name: &amp;String</text>
  <rect x="20" y="100" width="230" height="56" rx="4" class="ghost"/>
  <text x="32" y="116" class="lbl">frame of make_name, gone</text>
  <rect x="32" y="122" width="150" height="26" rx="3" class="ghost"/><text x="44" y="140" class="mono">s: String</text>
  <path class="arrow-b" d="M182 65 C 240 65, 240 135, 184 135"/>
  <text x="290" y="70" class="lbl">the reference would outlive its owner,</text>
  <text x="290" y="88" class="lbl">so the compiler refuses</text>
  <text x="290" y="135" class="mono">fn make_name() -&gt; String</text>
  <text x="290" y="153" class="lbl">the fix moves ownership out</text>
</svg>`, caption: 'A reference may never live longer than the value it points to.' },
        'The same rule applies inside one function. Here `x` lives in an inner scope that ends before the reference is used:',
        { code: rs`
fn main() {
    let r;
    {
        let x = 5;
        r = &x;
    } // x is gone here
    println!("{r}");
}`, run: true, expect: 'compile-error' },
        'The error, `x does not live long enough`, names both ends: where the borrow starts and where `x` is dropped while still borrowed.',
        { h: 'How to fix borrow checker errors' },
        { steps: [
          'Find the two uses that conflict. The error marks the borrow, the conflicting use, and the later use that keeps the borrow alive.',
          'Try to finish using the reference before the change, by moving lines around.',
          'Check whether you need a reference at all. You can copy a small value out (`let n = v[0];`), or take ownership of it (`v.remove(0)` gives you the element itself).',
          'Let the value move. Return an owned `String` in place of a `&String` to a local.',
          'As a last resort, call `.clone()` so the two uses share nothing.',
        ] },
        { mem: 'None of this costs anything at run time. A reference compiles to a plain address, exactly like a C pointer. All the checking happens in the compiler, which proves each address points to live memory for as long as it is used.' },
      ],
    },
    {
      type: 'task', id: 't-fix', kind: 'build', title: 'Fix a borrow checker error',
      file: 'p1_07c_fix.rs',
      blocks: [
        'Write `move_first_to_end(v)`: it takes the first word of the list and puts it at the end. `["a", "b", "c"]` becomes `["b", "c", "a"]`. An empty list stays empty.',
        'The comment in the file shows a first attempt. Run it here and read the error:',
        { code: rs`
fn move_first_to_end(v: &mut Vec<String>) {
    let first = &v[0];
    v.remove(0);
    v.push(first.clone());
}

fn main() {
    let mut v = vec![String::from("a"), String::from("b")];
    move_first_to_end(&mut v);
    println!("{:?}", v);
}`, run: true, expect: 'compile-error' },
        '`first` points at the element inside `v`. `v.remove(0)` changes `v` while `first` is still needed, and it removes the element that `first` points to. Write a version where no reference is alive during the change, without using `clone`.',
        { note: '`v.remove(i)` takes the element at index `i` out of the Vec, shifts the rest left by one, and **gives you the element**, which you now own.' },
      ],
      newHere: [
        { name: '`fn move_first_to_end(v: &mut Vec<String>)`', what: 'The function borrows the caller\'s list with permission to change it. It returns nothing.' },
        { name: '`v.remove(i)`', what: '`v.remove(i)` takes out the element at index `i`, shifts the rest left by one, and gives it to you to own. It panics if `i` is past the end.' },
        { name: '`return;`', what: '`return;` leaves a function that returns nothing, at once. Lesson 1.3 used `return value;`.' },
        { name: '`v[0].as_ptr()` and `v[1].as_ptr()` in the tests', what: '`as_ptr()` is the heap address of a String\'s bytes. The test compares it before and after, to check the same String moved to the end.' },
      ],
      starter: rs`
// Borrowing, part 3: fixing a borrow checker error. main is your playground.
fn main() {
    let mut v = vec![String::from("a"), String::from("b"), String::from("c")];
    move_first_to_end(&mut v);
    println!("{:?}", v);
}

// Move the first element to the end. An empty Vec stays empty.
// First attempt (does not compile: cannot borrow v as mutable
// because it is also borrowed as immutable):
//     let first = &v[0];
//     v.remove(0);
//     v.push(first.clone());
fn move_first_to_end(v: &mut Vec<String>) {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn first_word_goes_to_the_end() {
        let mut v = vec![String::from("a"), String::from("b"), String::from("c")];
        move_first_to_end(&mut v);
        assert_eq!(v, vec!["b", "c", "a"], "[a, b, c] should become [b, c, a]");
    }

    #[test]
    fn one_word_stays_the_same() {
        let mut v = vec![String::from("only")];
        move_first_to_end(&mut v);
        assert_eq!(v, vec!["only"], "a list of one word should not change");
    }

    #[test]
    fn an_empty_list_stays_empty() {
        let mut v: Vec<String> = Vec::new();
        move_first_to_end(&mut v);
        assert!(v.is_empty(), "an empty list should stay empty (and not panic)");
    }

    #[test]
    fn the_word_is_moved_not_cloned() {
        let mut v = vec![String::from("first"), String::from("b")];
        let ptr = v[0].as_ptr();
        move_first_to_end(&mut v);
        assert_eq!(v[1].as_ptr(), ptr, "the word at the end should be the same String, moved, not a clone");
    }
`,
      solution: rs`
// Borrowing, part 3: fixing a borrow checker error. main is your playground.
fn main() {
    let mut v = vec![String::from("a"), String::from("b"), String::from("c")];
    move_first_to_end(&mut v);
    println!("{:?}", v);
}

// Move the first element to the end. An empty Vec stays empty.
// First attempt (does not compile: cannot borrow v as mutable
// because it is also borrowed as immutable):
//     let first = &v[0];
//     v.remove(0);
//     v.push(first.clone());
fn move_first_to_end(v: &mut Vec<String>) {
    if v.is_empty() {
        return;
    }
    let first = v.remove(0);
    v.push(first);
}
`,
      why: [
        { name: '`if v.is_empty() { return; }` first',
          what: 'It stops early when there is nothing to move.',
          why: '`v.remove(0)` panics on an empty Vec, and the tests want an empty list to stay empty. Wrapping the rest in `if !v.is_empty() { ... }` works too. The early return keeps the main lines unindented.' },
        { name: '`let first = v.remove(0);`',
          what: 'It takes the first String out of the Vec. `first` owns it now.',
          why: 'After this line no reference into `v` is alive, so the next change to `v` is allowed. That fixes the borrow checker error without a `clone`.' },
        { name: '`v.push(first);`',
          what: 'It moves the String to the end of the Vec.',
          why: 'Its heap bytes stay where they were, which is what the address test checks.' },
        { name: 'What `remove(0)` costs',
          what: 'Removing the first element shifts every other element one place left.',
          why: 'For a short list that is cheap. `v.rotate_left(1)` does the whole job in one call and needs the same empty check. We used `remove` and `push` because they show ownership moving.' },
      ],
      hints: [
        'Handle the empty list first: `v[0]` or `v.remove(0)` on an empty Vec panics. `if v.is_empty() { return; }`',
        'The problem is holding a reference into `v` while changing `v`. Take the first element out of the Vec instead of borrowing it.',
        '`v.remove(0)` returns the element itself, an owned `String`. Once it is yours, no borrow of `v` is alive.',
        { code: rs`
if v.is_empty() {
    return;
}
let first = v.remove(0);
// one more line` },
      ],
      after: [
        'This is the most common way out of a borrow checker error. You stop holding a reference into a collection and take ownership of the piece you need.',
        { pg: 'Postgres has the same danger in C. A pointer to a tuple inside a shared buffer page is only valid while the page is **pinned**. Code that keeps the pointer after releasing the pin is a classic bug. In minipg, the borrow checker will enforce this kind of rule for you.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-what', q: 'What is a reference, in memory? What happens when it goes out of scope?', a: 'An address (8 bytes on a 64-bit machine) pointing to a value someone else owns. Nothing is dropped when it goes away, because it owns nothing.' },
        { id: 'r-rules', q: 'State the two borrowing rules.', a: 'At any moment a value has either any number of shared `&` references or exactly one `&mut` reference, never both. And a reference must never outlive the value it points to.' },
        { id: 'r-push', q: 'Draw why `let first = &v[0]; v.push(4); println!("{first}");` is rejected.', draw: true,
          a: '`first` holds an address inside v\'s heap block. If the Vec is full, push allocates a bigger block, copies the elements and frees the old one, so `first` would point to freed memory.' },
        { id: 'r-fix', q: 'Name three ways to fix a borrow checker error.', a: 'Finish using the reference before the change (reorder lines); copy or take ownership of the piece you need (`let n = v[0];`, `v.remove(0)`); return an owned value instead of a reference to a local; or, last, `.clone()`.' },
      ],
    },
  ],
};
