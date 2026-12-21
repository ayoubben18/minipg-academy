const rs = String.raw;

export default {
  goal: 'Write real functions: name values with let and mut, pass typed arguments, return results, and decide and repeat with if, loop, while and for.',
  sections: [
    {
      type: 'read', id: 'vars', title: 'Names for values: let, mut, shadowing',
      blocks: [
        'Run this, then try adding `count = 2;` on a new line before the `println!`.',
        { code: rs`
fn main() {
    let count = 1;
    println!("count is {count}");
}`, run: true },
        'It fails to compile. In Rust a variable cannot change unless you mark it. `let` gives a value a name, and the name is **immutable** (fixed) by default.',
        { code: rs`
fn main() {
    let count = 1;
    count = 2;
    println!("count is {count}");
}`, run: true, expect: 'compile-error' },
        'Add `mut` (mutable) when you mean to change it. Anyone who reads `let mut` (including you, a month later) then knows this value changes.',
        { code: rs`
fn main() {
    let mut count = 1;
    count = count + 1;
    count += 10;
    println!("count is {count}");
}`, run: true },
        '`count = count + 1;` reads the old value, adds 1, and stores the result back in `count`. `count += 10;` is a short way to write `count = count + 10;`. The same short forms exist for the other operators: `-=`, `*=`, `/=` and `%=`.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="let mut count reserves one 4-byte slot in main's stack memory. Each assignment overwrites the same slot: 1, then 2, then 12">
  <text x="20" y="22" class="lbl">main's memory</text>
  <rect x="20" y="32" width="200" height="110" rx="3" class="frame"/>
  <text x="34" y="62" class="mono">count: i32</text>
  <rect x="34" y="74" width="80" height="36" rx="3" class="hot"/><text x="74" y="98" text-anchor="middle" class="mono">12</text>
  <text x="130" y="98" class="lbl">4 bytes</text>
  <text x="270" y="50" class="mono">let mut count = 1;</text><text x="530" y="50" class="lbl">slot holds 1</text>
  <text x="270" y="82" class="mono">count = count + 1;</text><text x="530" y="82" class="lbl">same slot, 2</text>
  <text x="270" y="114" class="mono">count += 10;</text><text x="530" y="114" class="lbl">same slot, 12</text>
  <path class="arrow" d="M262 98 H118"/>
</svg>`, caption: 'A mutable variable is one place in memory whose contents get overwritten.' },
        { h: 'Shadowing' },
        'You can also write `let` again with the same name. That makes a **new** variable that hides the old one. The new one can even have a different type.',
        { code: rs`
fn main() {
    let input = "42";
    let input: u32 = input.parse().expect("not a number");
    let input = input * 2;
    println!("{input}");
}`, run: true },
        { mem: 'Each `let` makes a fresh value with its own space, so shadowing leaves the old value where it was. The compiler reuses the space when the old one is no longer used. That is why the type may change. `mut` keeps one place and one type.' },
        { note: '`.parse()` turns text into a number. It can fail (try `"4x2"`), so it returns a result you must handle. `.expect("...")` means "stop with this message if it failed". Lesson 1.11 does this properly.' },
      ],
    },
    {
      type: 'read', id: 'functions', title: 'Functions, expressions and statements',
      blocks: [
        'A function names its inputs with their types, and its output type after `->`. Rust never guesses these types, so the first line of a function (its **signature**) tells you exactly what goes in and what comes out.',
        { code: rs`
fn rows_per_page(page_size: u32, row_size: u32) -> u32 {
    page_size / row_size
}

fn main() {
    let n = rows_per_page(8192, 100);
    println!("{n} rows fit in a page");
}`, run: true },
        'The body has no `return` and no `;` on its last line. This is the most important rule in this lesson.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Two kinds of line. An expression like page_size / row_size produces a value. A statement like let n = 5 semicolon does something and produces nothing. Adding a semicolon to an expression turns it into a statement and throws the value away">
  <rect x="20" y="20" width="280" height="60" rx="3" class="ok"/>
  <text x="34" y="44" class="t">expression</text><text x="34" y="66" class="mono">page_size / row_size</text>
  <text x="290" y="66" text-anchor="end" class="lbl">gives a value</text>
  <rect x="340" y="20" width="280" height="60" rx="3" class="box"/>
  <text x="354" y="44" class="t">statement</text><text x="354" y="66" class="mono">let n = 5;</text>
  <text x="610" y="66" text-anchor="end" class="lbl">gives nothing, ()</text>
  <path class="arrow-o" d="M160 80 V120 H480 V84"/>
  <text x="320" y="140" text-anchor="middle" class="lbl">add a ; and the value is thrown away</text>
</svg>`, caption: 'The last expression of a block is the block\'s value. For a function body, that value is what the function returns.' },
        '`()` is called **unit**, the type that means "no value". A function without `->` returns `()`. Try putting a `;` after `page_size / row_size` above and read the error: "expected `u32`, found `()`".',
        'Blocks in `{ }` are expressions too, and so is `if`. That means `if` can produce a value, like the `? :` operator in other languages.',
        { code: rs`
fn main() {
    let free_bytes = 300;
    let row_size = 100;
    let fits = if row_size <= free_bytes { "fits" } else { "needs a new page" };
    println!("the row {fits}");

    let rows_left = {
        let space = free_bytes / row_size;
        space - 1
    };
    println!("{rows_left} more after this one");
}`, run: true },
        'Both branches of an `if` used as a value must have the same type. An `if` without `else` is only allowed when its value is `()`.',
        { mem: 'When a function returns a small value like a `u32`, the CPU puts it in a register (`rax` on x86-64, `x0` on ARM) and jumps back. The caller reads it from there, and no memory is used.' },
        { note: '`return value;` exists for leaving a function early, in the middle. At the end of a function, Rust style is to write the expression without `return`.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-mut', q: 'Does this compile?', wrap: true, expect: 'compile-error', code: rs`
let total = 0;
total = total + 5;
println!("{total}");`,
          choices: ['Yes, it prints `5`', 'No, `total` is not mutable', 'No, `total` has no type'], answer: 1,
          explain: '`let` without `mut` makes a variable that can be assigned only once. The fix is `let mut total = 0;`.' },
        { id: 'q-shadow', q: 'What does this print?', wrap: true, code: rs`
let x = 5;
let x = x * 2;
let x = x + 1;
println!("{x}");`,
          choices: ['`5`', '`11`', '`12`'], answer: 1,
          explain: 'Each `let` makes a new `x` from the previous one: 5, then 10, then 11.' },
        { id: 'q-semicolon', q: 'Why does this not compile?', expect: 'compile-error', code: rs`
fn double(n: u32) -> u32 {
    n * 2;
}

fn main() {
    println!("{}", double(4));
}`,
          choices: ['`n * 2` overflows', 'The `;` turns the last line into a statement, so the function returns `()` instead of `u32`', 'It needs `return`'], answer: 1,
          explain: 'With the `;`, the body ends with a statement and its value is `()`. Remove the `;` (or write `return n * 2;`).' },
        { id: 'q-if-value', q: 'What does this print?', wrap: true, code: rs`
let n = 7;
let kind = if n % 2 == 0 { "even" } else { "odd" };
println!("{kind}");`,
          choices: ['`even`', '`odd`', 'It does not compile'], answer: 1,
          explain: '`%` is the remainder. 7 % 2 is 1, so the `else` branch runs and its value, `"odd"`, goes into `kind`.' },
      ],
    },
    {
      type: 'task', id: 't-functions', kind: 'build', title: 'Write functions that return values',
      file: 'p1_03a_functions.rs',
      newHere: [
        { name: '`u32` and `u64` arguments', what: 'These are unsigned whole numbers of 4 and 8 bytes (lesson 1.2). `rows_per_page` uses `u32`, and `pages_needed` uses `u64` for its byte count.' },
        { name: '`/` on whole numbers', what: '`20_000 / 8192` is 2. Division on whole numbers drops the remainder.' },
        { name: '`%` (remainder)', what: '`a % b` is what is left over after dividing `a` by `b`. `20_000 % 8192` is 3616, the bytes that spill into a third page.' },
        { name: '`==` and `!=`', what: '`==` asks "equal?" and `!=` asks "not equal?". Both give a `bool`, which an `if` can test.' },
        { name: 'Brackets in arithmetic', what: '`(a + b) / c` adds first, then divides. Without brackets Rust does `*`, `/` and `%` before `+` and `-`, as in school maths.' },
      ],
      blocks: [
        'Two functions about pages, the unit Postgres stores everything in. Each body is one or two lines. Leave the `;` off the line you want to return.',
        { list: [
          '`rows_per_page(page_size, row_size)`: how many whole rows fit in a page.',
          '`pages_needed(bytes, page_size)`: how many pages a file of `bytes` needs. A partly filled page still counts as a whole page.',
        ] },
        { svg: `<svg viewBox="0 0 640 110" role="img" aria-label="20 000 bytes split into 8192-byte pages: two full pages and a third page only partly filled, so 3 pages are needed">
  <rect x="20" y="30" width="200" height="40" rx="3" class="hot"/><text x="120" y="55" text-anchor="middle" class="mono">8192</text>
  <rect x="225" y="30" width="200" height="40" rx="3" class="hot"/><text x="325" y="55" text-anchor="middle" class="mono">8192</text>
  <rect x="430" y="30" width="200" height="40" rx="3" class="ghost"/><rect x="430" y="30" width="88" height="40" rx="3" class="hot"/><text x="474" y="55" text-anchor="middle" class="mono">3616</text>
  <text x="20" y="22" class="lbl">20 000 bytes</text>
  <text x="20" y="96" class="lbl">20 000 / 8192 = 2 (rounded down), but the leftover needs a third page</text>
</svg>`, caption: 'Whole-number division rounds down. Here you need it to round up.' },
      ],
      starter: rs`
fn main() {
    println!("{} rows of 100 bytes fit in a page", rows_per_page(8192, 100));
    println!("a 20000-byte file needs {} pages", pages_needed(20_000, 8192));
}

// How many whole rows of row_size bytes fit in one page?
fn rows_per_page(page_size: u32, row_size: u32) -> u32 {
    todo!()
}

// How many pages does a file of this many bytes need? Round up.
fn pages_needed(bytes: u64, page_size: u64) -> u64 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn a_page_holds_81_rows_of_100_bytes() {
        assert_eq!(rows_per_page(8192, 100), 81, "8192 / 100 is 81 whole rows");
    }

    #[test]
    fn a_row_bigger_than_the_page_does_not_fit() {
        assert_eq!(rows_per_page(8192, 9000), 0, "a 9000-byte row does not fit in 8192 bytes");
    }

    #[test]
    fn an_exact_fit_needs_no_extra_page() {
        assert_eq!(pages_needed(16_384, 8192), 2, "16384 bytes is exactly 2 pages");
    }

    #[test]
    fn leftover_bytes_need_one_more_page() {
        assert_eq!(pages_needed(20_000, 8192), 3, "20000 bytes needs 3 pages: 2 full and 1 partial");
        assert_eq!(pages_needed(1, 8192), 1, "even 1 byte needs a page");
    }

    #[test]
    fn an_empty_file_needs_no_pages() {
        assert_eq!(pages_needed(0, 8192), 0, "0 bytes needs 0 pages");
    }
`,
      solution: rs`
fn main() {
    println!("{} rows of 100 bytes fit in a page", rows_per_page(8192, 100));
    println!("a 20000-byte file needs {} pages", pages_needed(20_000, 8192));
}

// How many whole rows of row_size bytes fit in one page?
fn rows_per_page(page_size: u32, row_size: u32) -> u32 {
    page_size / row_size
}

// How many pages does a file of this many bytes need? Round up.
fn pages_needed(bytes: u64, page_size: u64) -> u64 {
    (bytes + page_size - 1) / page_size
}
`,
      why: [
        { name: '`page_size / row_size`',
          what: 'The body is one division. It is the last expression, so it is the return value.',
          why: 'Whole-number division rounds down, so 81.92 rows becomes 81 whole rows, as the task asks. A `row_size` of 0 would panic with "attempt to divide by zero". No test does that, and a real database would refuse such a row size much earlier.' },
        { name: '`(bytes + page_size - 1) / page_size`',
          what: 'With 20 000 bytes, 20 000 + 8191 = 28 191, and 28 191 / 8192 = 3. Adding `page_size - 1` pushes any partial page over the next multiple, so the division rounds up. An exact fit stays where it is.',
          why: 'It is one line with no branch, and you will meet it in C code such as Postgres. The `if` version from the hints is easier to read the first time, and it is also correct.',
          blocks: [{ code: rs`
// the same answer with an if
let full = bytes / page_size;
if bytes % page_size == 0 { full } else { full + 1 }` }] },
        { name: 'The cost of the trick',
          what: '`bytes + page_size - 1` can overflow when `bytes` is close to `u64::MAX`.',
          why: 'No file comes close to 18 billion billion bytes, so we accept that here. The built-in `bytes.div_ceil(page_size)` has no such limit.' },
        { name: '`u32` for pages and rows, `u64` for bytes',
          what: 'A page is 8192 bytes, and a `u32` holds far more than that. A file can be larger than 4 GB, the most a `u32` can count in bytes.',
          why: 'We chose each type by the largest value it has to hold, as in lesson 1.2.' },
      ],
      hints: [
        '`rows_per_page` is one division. Rust\'s `/` on whole numbers already rounds down, which is what you want there.',
        'For `pages_needed`, you could use `if`: divide, then add one page if there is a remainder (`bytes % page_size != 0`).',
        'There is also a classic one-line trick for rounding up: add `page_size - 1` to `bytes` before dividing. Check it on 16 384, 20 000 and 0.',
        { code: rs`
fn pages_needed(bytes: u64, page_size: u64) -> u64 {
    let full = bytes / page_size;
    if bytes % page_size == 0 { full } else { ... }
}` },
      ],
      after: [
        'Rust also has a built-in for this: `bytes.div_ceil(page_size)`. Knowing the trick behind it helps when you read C code, like Postgres, which uses the add-then-divide form everywhere.',
      ],
    },
    {
      type: 'task', id: 't-if', kind: 'build', title: 'Use if as an expression',
      file: 'p1_03b_if.rs',
      newHere: [
        { name: '`if ... else if ... else` as a value', what: 'An `if` chain can produce a value, as in the reading above. Each branch ends with a value and no `;`, and the whole `if` takes the value of the branch that runs.' },
        { name: '`>` and `<`', what: '`>` means "greater than" and `<` means "less than". Both give a `bool`.' },
        { name: '`char` and `\'S\'`', what: '`char` is the type of one character. You write one in single quotes, like `\'S\'`. Double quotes, like `"S"`, make text (a `&str`), which is a different type.' },
        { name: '`i64` and `-5` in the tests', what: '`larger` takes signed numbers, so the tests can pass negative values like `-5`.' },
        { name: '`u64::MAX` in the tests', what: '`u64::MAX` is the largest `u64`, about 18 billion billion (lesson 1.2). The test uses it to check that `distance` never goes below zero.' },
      ],
      blocks: [
        'Write three functions. Make each body one `if` expression, with no `return`.',
        { list: [
          '`larger(a, b)`: the larger of two numbers.',
          '`distance(a, b)`: how far apart two numbers are, never negative. `distance(3, 10)` and `distance(10, 3)` are both 7.',
          '`size_class(bytes)`: `\'S\'` below 1024, `\'M\'` below 1 048 576 (1 MB), `\'L\'` otherwise. `\'S\'` in single quotes is a `char`, one character.',
        ] },
        'You can chain them. `if a { x } else if b { y } else { z }` is still one expression.',
      ],
      starter: rs`
fn main() {
    println!("larger of 3 and 9: {}", larger(3, 9));
    println!("distance from 10 to 3: {}", distance(10, 3));
    println!("a 5000-byte file is size {}", size_class(5000));
}

// The larger of a and b.
fn larger(a: i64, b: i64) -> i64 {
    todo!()
}

// How far apart a and b are, never negative.
fn distance(a: u64, b: u64) -> u64 {
    todo!()
}

// 'S' below 1024 bytes, 'M' below 1_048_576, 'L' otherwise.
fn size_class(bytes: u64) -> char {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn larger_picks_the_bigger_number() {
        assert_eq!(larger(3, 9), 9, "larger(3, 9) should be 9");
        assert_eq!(larger(9, 3), 9, "larger(9, 3) should be 9");
        assert_eq!(larger(-5, -2), -2, "larger(-5, -2) should be -2");
    }

    #[test]
    fn distance_is_the_same_both_ways() {
        assert_eq!(distance(3, 10), 7, "distance(3, 10) should be 7");
        assert_eq!(distance(10, 3), 7, "distance(10, 3) should be 7");
        assert_eq!(distance(4, 4), 0, "distance(4, 4) should be 0");
    }

    #[test]
    fn distance_never_underflows() {
        assert_eq!(distance(0, u64::MAX), u64::MAX, "distance(0, u64::MAX) should be u64::MAX, without overflowing");
    }

    #[test]
    fn small_medium_and_large_files() {
        assert_eq!(size_class(10), 'S', "10 bytes is S");
        assert_eq!(size_class(1023), 'S', "1023 bytes is still S");
        assert_eq!(size_class(1024), 'M', "1024 bytes is M");
        assert_eq!(size_class(1_048_575), 'M', "one byte under 1 MB is M");
        assert_eq!(size_class(1_048_576), 'L', "1 MB is L");
    }
`,
      solution: rs`
fn main() {
    println!("larger of 3 and 9: {}", larger(3, 9));
    println!("distance from 10 to 3: {}", distance(10, 3));
    println!("a 5000-byte file is size {}", size_class(5000));
}

// The larger of a and b.
fn larger(a: i64, b: i64) -> i64 {
    if a > b { a } else { b }
}

// How far apart a and b are, never negative.
fn distance(a: u64, b: u64) -> u64 {
    if a > b { a - b } else { b - a }
}

// 'S' below 1024 bytes, 'M' below 1_048_576, 'L' otherwise.
fn size_class(bytes: u64) -> char {
    if bytes < 1024 {
        'S'
    } else if bytes < 1_048_576 {
        'M'
    } else {
        'L'
    }
}
`,
      why: [
        { name: '`if a > b { a } else { b }`',
          what: 'The whole body is one `if` expression, and its value is the return value.',
          why: 'The task asks you to practise `if` as a value. In real code you would often write `a.max(b)`, a method every integer type has. When `a` and `b` are equal, either branch gives the right answer.' },
        { name: '`if a > b { a - b } else { b - a }`',
          what: 'Subtracts the smaller number from the larger one, so the result is never below zero.',
          why: 'A `u64` cannot be negative, so `3 - 10` would overflow and panic (lesson 1.2). Turning both into signed numbers would break for values above `i64::MAX`, and the `u64::MAX` test catches that. Rust also has `a.abs_diff(b)`, which does the same thing.' },
        { name: '`size_class` returns a `char`',
          what: 'A size class is one letter, and `char` holds exactly one character.',
          why: 'A `char` is 4 bytes and needs no heap memory. A `String` for one letter would be more work for the same answer.' },
        { name: 'The order of the `else if` checks',
          what: 'The chain tests `< 1024` first, then `< 1_048_576`, then falls through to `\'L\'`.',
          why: 'Each check only runs if the ones before it failed. Testing from smallest to largest means the second check does not need to repeat "and at least 1024".' },
      ],
      hints: [
        'The whole body of each function can be a single `if ... { } else { }`. Each branch ends with a value and no `;`.',
        '`distance` takes `u64`, which cannot be negative. `3 - 10` would overflow and panic. Decide which is larger first, then subtract the smaller from the larger.',
        'For `size_class`, check the smallest range first: `if bytes < 1024 { ... } else if ... { ... } else { ... }`.',
        { code: rs`
fn distance(a: u64, b: u64) -> u64 {
    if a > b { a - b } else { ... }
}` },
      ],
      after: [
        'Because `if` is an expression, Rust has no separate `? :` operator. You will use this shape constantly: `let x = if ... { ... } else { ... };`.',
      ],
    },
    {
      type: 'read', id: 'loops', title: 'Repeating: loop, while, for',
      blocks: [
        'Rust has three loops. All three compile to the same thing in machine code, a jump back to the top.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="A loop in machine code: the body runs, then a check, then either a jump back up to the body or a jump forward out of the loop">
  <rect x="40" y="20" width="220" height="40" rx="3" class="box"/><text x="150" y="45" text-anchor="middle" class="mono">i = 1</text>
  <rect x="40" y="80" width="220" height="40" rx="3" class="hot"/><text x="150" y="105" text-anchor="middle" class="mono">sum += i; i += 1</text>
  <rect x="40" y="140" width="220" height="40" rx="3" class="lend"/><text x="150" y="165" text-anchor="middle" class="mono">is i &lt;= n ?</text>
  <path class="arrow" d="M150 60 V78"/><path class="arrow" d="M150 120 V138"/>
  <path class="arrow-o" d="M40 160 H14 V100 H38"/><text x="10" y="92" class="lbl">yes, jump back</text>
  <path class="arrow" d="M260 160 H360"/><text x="370" y="164" class="mono">done</text><text x="275" y="152" class="lbl">no</text>
  <text x="420" y="60" class="lbl">in machine code a loop is only</text><text x="420" y="78" class="lbl">a compare and a conditional jump</text>
</svg>`, caption: 'The CPU has no "loop" instruction. A loop is a jump back to an earlier address.' },
        { table: { head: ['Loop', 'Use it when'], rows: [
          ['`loop { ... }`', 'you stop from inside with `break`, maybe with a value (`break x;`)'],
          ['`while cond { ... }`', 'you repeat while a condition holds'],
          ['`for x in range { ... }`', 'you go through a known range or collection (most common)'],
        ] } },
        { code: rs`
fn main() {
    // for: 1, 2, 3, 4 (the end of 1..5 is excluded; 1..=4 includes it)
    let mut sum = 0;
    for i in 1..=4 {
        sum += i;
    }
    println!("for:   {sum}");

    // while: halve until it reaches 1
    let mut n = 64;
    let mut halvings = 0;
    while n > 1 {
        n /= 2;
        halvings += 1;
    }
    println!("while: 64 halves {halvings} times");

    // loop with a value: the first power of two above 1000
    let mut p = 1;
    let first = loop {
        if p > 1000 {
            break p;
        }
        p *= 2;
    };
    println!("loop:  {first}");
}`, run: true },
        { terms: [
          ['`1..5` and `1..=4`', 'Both ranges give the whole numbers 1, 2, 3, 4. `1..5` leaves out its end, and `1..=4` includes it.'],
          ['`for i in 1..=4 { ... }`', 'The `for` loop runs its body once for each number in the range. Each time, `i` holds the current number.'],
          ['`while n > 1 { ... }`', '`while` checks the condition, runs the body if it is `true`, and checks again. It stops as soon as the condition is `false`.'],
          ['`n /= 2`, `p *= 2`', 'These are short forms of `n = n / 2` and `p = p * 2`.'],
          ['`loop { ... }`', '`loop` repeats its body until a `break` runs.'],
          ['`break p;`', '`break` leaves the loop at once. The value after `break` becomes the value of the whole `loop`, so `let first = loop { ... };` stores it.'],
        ] },
        { mem: 'A `for i in 1..=4` loop keeps `i` in a register while it runs. The range `1..=4` holds only two numbers, a start and an end. A loop over a billion numbers uses no more memory than a loop over four.' },
      ],
    },
    {
      type: 'task', id: 't-loops', kind: 'build', title: 'Loop with for and while',
      file: 'p1_03c_loops.rs',
      newHere: [
        { name: '`for`, `while`, `loop` and `break`', what: 'These are the three loops from the reading above. `break value;` leaves a `loop` and gives it that value.' },
        { name: '`let mut`', what: '`let mut` makes a variable you are allowed to change (start of this lesson). A loop needs one to keep its running total or counter between rounds.' },
        { name: '`+=`, `/=`, `*=`', what: '`sum += i` is short for `sum = sum + i`, and `/=` and `*=` work the same way.' },
        { name: '`-> u32` for `digits`', what: '`digits` takes a `u64` and returns a `u32`. The input and the output of a function can have different types.' },
      ],
      blocks: [
        'Use a different loop in each function, so you try all three.',
        { list: [
          '`sum_to(n)`: 1 + 2 + ... + n, with `for`.',
          '`digits(n)`: how many decimal digits `n` has, with `while` (divide by 10 until nothing is left). `digits(0)` is 1.',
          '`first_power_of_two_at_least(n)`: the smallest of 1, 2, 4, 8 ... that is `>= n`, with `loop` and `break`.',
        ] },
        { note: '`sum_to` also has a formula, n x (n + 1) / 2. Write the loop anyway, because you will need it in the next lesson.' },
      ],
      starter: rs`
fn main() {
    println!("1 + ... + 100 = {}", sum_to(100));
    println!("8192 has {} digits", digits(8192));
    println!("first power of two >= 5000 is {}", first_power_of_two_at_least(5000));
}

// 1 + 2 + ... + n. Use for.
fn sum_to(n: u64) -> u64 {
    todo!()
}

// How many decimal digits n has. digits(0) is 1. Use while.
fn digits(n: u64) -> u32 {
    todo!()
}

// The smallest power of two (1, 2, 4, 8, ...) that is >= n. Use loop.
fn first_power_of_two_at_least(n: u64) -> u64 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn sum_to_100_is_5050() {
        assert_eq!(sum_to(100), 5050, "1 + 2 + ... + 100 should be 5050");
    }

    #[test]
    fn sum_to_small_numbers() {
        assert_eq!(sum_to(0), 0, "sum_to(0) should be 0 (nothing to add)");
        assert_eq!(sum_to(1), 1, "sum_to(1) should be 1");
        assert_eq!(sum_to(4), 10, "1 + 2 + 3 + 4 should be 10");
    }

    #[test]
    fn digits_counts_decimal_digits() {
        assert_eq!(digits(7), 1, "7 has 1 digit");
        assert_eq!(digits(10), 2, "10 has 2 digits");
        assert_eq!(digits(8192), 4, "8192 has 4 digits");
        assert_eq!(digits(u64::MAX), 20, "u64::MAX has 20 digits");
    }

    #[test]
    fn zero_has_one_digit() {
        assert_eq!(digits(0), 1, "0 is written with 1 digit");
    }

    #[test]
    fn powers_of_two() {
        assert_eq!(first_power_of_two_at_least(1), 1, "1 is already a power of two");
        assert_eq!(first_power_of_two_at_least(5), 8, "the first power of two >= 5 is 8");
        assert_eq!(first_power_of_two_at_least(8), 8, "8 is already a power of two");
        assert_eq!(first_power_of_two_at_least(5000), 8192, "the first power of two >= 5000 is 8192");
    }
`,
      solution: rs`
fn main() {
    println!("1 + ... + 100 = {}", sum_to(100));
    println!("8192 has {} digits", digits(8192));
    println!("first power of two >= 5000 is {}", first_power_of_two_at_least(5000));
}

// 1 + 2 + ... + n. Use for.
fn sum_to(n: u64) -> u64 {
    let mut sum = 0;
    for i in 1..=n {
        sum += i;
    }
    sum
}

// How many decimal digits n has. digits(0) is 1. Use while.
fn digits(n: u64) -> u32 {
    let mut rest = n / 10;
    let mut count = 1;
    while rest > 0 {
        rest /= 10;
        count += 1;
    }
    count
}

// The smallest power of two (1, 2, 4, 8, ...) that is >= n. Use loop.
fn first_power_of_two_at_least(n: u64) -> u64 {
    let mut p = 1;
    loop {
        if p >= n {
            break p;
        }
        p *= 2;
    }
}
`,
      why: [
        { name: '`let mut sum = 0;` with no type',
          what: 'Rust works out that `sum` is a `u64`, because the function returns `sum` and promises a `u64`.',
          why: 'Writing `let mut sum: u64 = 0;` would also work. We left the type out because Rust can see it from the return type, which is the usual style.' },
        { name: '`for i in 1..=n`',
          what: 'The loop visits 1, 2, ... up to and including `n`. When `n` is 0, the range `1..=0` is empty and the body never runs, so `sum` stays 0.',
          why: '`for` fits when you know the range before the loop starts. It also cannot run forever or forget to update its counter, which can happen with `while`.' },
        { name: '`digits`: divide once before the loop',
          what: '`rest` starts at `n / 10` and `count` starts at 1. Every further division by 10 adds one digit.',
          why: 'Every number has at least one digit, including 0. Starting at 1 gives `digits(0) == 1` without a special case. A plain `while n > 0` loop would count 0 digits for 0.' },
        { name: '`u32` for the digit count',
          what: 'A `u64` has at most 20 decimal digits.',
          why: 'Any small unsigned type holds 20. We used `u32` because it is the type Rust\'s own integer methods use for counts like this.' },
        { name: '`loop { if p >= n { break p; } p *= 2; }` as the last line',
          what: 'The `loop` is the last expression of the function and has no `;` after it, so the value from `break p` is the return value.',
          why: 'The task asks for `loop`. A `while p < n { p *= 2; }` followed by `p` gives the same answer, and so does Rust\'s `n.next_power_of_two()`. For `n` above 2 to the power 63, `p *= 2` would overflow, and no test goes that high.' },
      ],
      hints: [
        'Each function needs a `let mut` variable that the loop updates, and returns it at the end (no `;`).',
        '`sum_to`: start `sum` at 0 and add each `i` in `1..=n`. When `n` is 0 the range is empty and the loop body never runs.',
        '`digits`: every `/ 10` removes one digit. Count how many times you can do that. To make `digits(0)` be 1, start the count at 1 and divide once before the loop.',
        '`first_power_of_two_at_least`: start at 1 and double until it is big enough. `loop` is an expression, so `loop { if ... { break p; } ... }` as the last line gives the function its value.',
        { code: rs`
fn digits(n: u64) -> u32 {
    let mut rest = n / 10;
    let mut count = 1;
    while rest > 0 {
        ...
    }
    count
}` },
      ],
      after: [
        'Postgres sizes many things in powers of two: 8 KB pages, buffer pool slots, hash table buckets. A power of two is cheap for the CPU, since multiplying or dividing by one is a single bit shift.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-mut-shadow', q: 'What is the difference between `let mut x` and writing `let x` twice?', a: '`let mut` makes one variable whose value you overwrite in place. Its type stays fixed. A second `let x` (shadowing) makes a new variable with the same name, which may have a different type. The old one is hidden.' },
        { id: 'r-expr', q: 'Draw or explain: what does a function return if its last line is `a + b` and what if it is `a + b;`?', draw: true, a: '`a + b` is an expression, so the function returns its value. `a + b;` is a statement. Its value is thrown away, and the body evaluates to `()`. If the signature says `-> u32`, the second does not compile.' },
        { id: 'r-if', q: 'What rules apply when you use `if` as a value?', a: 'There must be an `else`, and every branch must give a value of the same type. Each branch ends with an expression without `;`.' },
        { id: 'r-loops', q: 'Name the three loops and when to use each.', a: '`for` over a range or collection (most common). `while` when you repeat while a condition holds. `loop` when you stop from inside with `break`, which can also give the loop a value (`break p;`).' },
      ],
    },
  ],
};
