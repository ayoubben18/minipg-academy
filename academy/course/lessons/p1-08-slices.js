const rs = String.raw;

export default {
  goal: 'See slices as a pointer plus a length, use &[T] and &str, and handle text as UTF-8 bytes without breaking characters.',
  sections: [
    {
      type: 'read', id: 'fat', title: 'A slice is a pointer and a length',
      blocks: [
        'Often you want to look at **part** of a list, such as the middle three elements or the first word of a line, without copying it. A **slice** is a reference to a run of elements inside something else.',
        { code: rs`
let v = vec![10, 20, 30, 40, 50];
let middle: &[i32] = &v[1..4];
println!("{:?}", middle);
println!("middle has {} elements, first is {}", middle.len(), middle[0]);`, run: true, wrap: true },
        '`1..4` is a **range**: from index 1 up to, not including, 4. `&v[1..4]` borrows elements 1, 2 and 3. Its type is `&[i32]`: "a slice of i32".',
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="The Vec v has ptr, len 5, cap 5 pointing to five heap elements. The slice middle has a ptr pointing to the second element and len 3, covering 20, 30, 40">
  <text x="20" y="20" class="lbl">stack</text>
  <rect x="20" y="30" width="210" height="34" rx="3" class="hot"/><text x="32" y="52" class="mono">v: ptr | len 5 | cap 5</text>
  <rect x="20" y="120" width="210" height="34" rx="3" class="lend"/><text x="32" y="142" class="mono">middle: ptr | len 3</text>
  <text x="20" y="176" class="lbl">16 bytes: address + length, no capacity</text>
  <text x="330" y="20" class="lbl">heap</text>
  <rect x="330" y="60" width="56" height="34" class="box"/><text x="358" y="82" text-anchor="middle" class="mono">10</text>
  <rect x="386" y="60" width="56" height="34" class="ok"/><text x="414" y="82" text-anchor="middle" class="mono">20</text>
  <rect x="442" y="60" width="56" height="34" class="ok"/><text x="470" y="82" text-anchor="middle" class="mono">30</text>
  <rect x="498" y="60" width="56" height="34" class="ok"/><text x="526" y="82" text-anchor="middle" class="mono">40</text>
  <rect x="554" y="60" width="56" height="34" class="box"/><text x="582" y="82" text-anchor="middle" class="mono">50</text>
  <rect x="384" y="56" width="172" height="42" class="window"/>
  <path class="arrow" d="M230 47 C 290 47, 300 77, 328 77"/>
  <path class="arrow-b" d="M230 137 C 330 137, 380 120, 395 100"/>
  <text x="414" y="120" class="lbl blue">the slice sees 3 elements</text>
</svg>`, caption: 'The slice points into the middle of the Vec\'s heap block and remembers how many elements it covers. Nothing is copied.' },
        'A plain reference like `&i32` is one address. A slice needs two numbers: where it starts and how long it is. A reference that carries extra data like this is called a **fat pointer**.',
        { code: rs`
use std::mem::size_of;

fn main() {
    println!("&i32:     {} bytes", size_of::<&i32>());
    println!("&[i32]:   {} bytes", size_of::<&[i32]>());
    println!("&str:     {} bytes", size_of::<&str>());
    println!("Vec<i32>: {} bytes", size_of::<Vec<i32>>());
}`, run: true },
        { terms: [
          ['`use std::mem::size_of;`', 'This brings `size_of` from the standard library\'s `mem` module into the file. Then you can write `size_of` instead of `std::mem::size_of`.'],
          ['`size_of::<&i32>()`', 'It gives the size of a type in bytes. `::<...>` names the type you ask about.'],
        ] },
        { h: 'Range shortcuts and &Vec to &[T]' },
        { table: { head: ['Range', 'Means'], rows: [
          ['`&v[1..4]`', 'indexes 1, 2, 3'],
          ['`&v[..2]`', 'from the start up to, not including, 2'],
          ['`&v[3..]`', 'from 3 to the end'],
          ['`&v[..]`', 'the whole thing'],
        ] } },
        'A function that takes `&[i32]` accepts a slice of a Vec, a whole Vec (`&v` turns into a slice automatically), or a fixed array. So when a function only reads, `&[T]` is a better parameter type than `&Vec<T>`.',
        { mem: 'Slicing outside the data panics, so it never reads someone else\'s memory. On a Vec of 5, `&v[2..9]` stops the program with "range end index 9 out of range". The length stored in the slice lets every index be checked.' },
      ],
    },
    {
      type: 'read', id: 'str', title: '&str: a slice of UTF-8 bytes',
      blocks: [
        'A `&str` is the same idea for text. It is a pointer and a length, pointing at bytes that are valid **UTF-8**. A slice of a String is a `&str`. So is every string literal.',
        { code: rs`
let s = String::from("select name from users");
let verb: &str = &s[0..6];
let table: &str = &s[17..];
println!("verb = {verb}, table = {table}");
let lit: &str = "hello"; // points into the program's own bytes
println!("{lit} is {} bytes", lit.len());`, run: true, wrap: true },
        { mem: 'A literal like `"hello"` is stored inside the compiled binary, in a read-only part of memory loaded with the program. The `&str` points straight at it, so there is no heap block and no allocation. Its full type is `&\'static str`, because it lives for the whole program.', title: 'Where literals live' },
        { h: 'A character can take several bytes' },
        'UTF-8 stores each character in 1 to 4 bytes. Plain English letters take 1 byte. Accented letters take 2. Most emoji take 4.',
        { code: rs`
let s = "héllo🦀";
println!("bytes: {}", s.len());
println!("chars: {}", s.chars().count());
println!("raw bytes: {:?}", s.as_bytes());`, run: true, wrap: true },
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="The text h é l l o crab laid out as 10 bytes: h is 1 byte, é is 2 bytes C3 A9, l l o are 1 byte each, the crab is 4 bytes F0 9F A6 80. Byte indexes 0 to 9 are shown under them">
  <text x="20" y="20" class="lbl">characters</text>
  <rect x="20" y="30" width="50" height="34" class="ok"/><text x="45" y="52" text-anchor="middle" class="mono">h</text>
  <rect x="70" y="30" width="100" height="34" class="hot"/><text x="120" y="52" text-anchor="middle" class="mono">é</text>
  <rect x="170" y="30" width="50" height="34" class="ok"/><text x="195" y="52" text-anchor="middle" class="mono">l</text>
  <rect x="220" y="30" width="50" height="34" class="ok"/><text x="245" y="52" text-anchor="middle" class="mono">l</text>
  <rect x="270" y="30" width="50" height="34" class="ok"/><text x="295" y="52" text-anchor="middle" class="mono">o</text>
  <rect x="320" y="30" width="200" height="34" class="hot"/><text x="420" y="52" text-anchor="middle" class="mono">🦀</text>
  <text x="20" y="90" class="lbl">bytes</text>
  <rect x="20" y="96" width="50" height="30" class="box"/><text x="45" y="116" text-anchor="middle" class="mono">68</text>
  <rect x="70" y="96" width="50" height="30" class="box"/><text x="95" y="116" text-anchor="middle" class="mono">C3</text>
  <rect x="120" y="96" width="50" height="30" class="box"/><text x="145" y="116" text-anchor="middle" class="mono">A9</text>
  <rect x="170" y="96" width="50" height="30" class="box"/><text x="195" y="116" text-anchor="middle" class="mono">6C</text>
  <rect x="220" y="96" width="50" height="30" class="box"/><text x="245" y="116" text-anchor="middle" class="mono">6C</text>
  <rect x="270" y="96" width="50" height="30" class="box"/><text x="295" y="116" text-anchor="middle" class="mono">6F</text>
  <rect x="320" y="96" width="50" height="30" class="box"/><text x="345" y="116" text-anchor="middle" class="mono">F0</text>
  <rect x="370" y="96" width="50" height="30" class="box"/><text x="395" y="116" text-anchor="middle" class="mono">9F</text>
  <rect x="420" y="96" width="50" height="30" class="box"/><text x="445" y="116" text-anchor="middle" class="mono">A6</text>
  <rect x="470" y="96" width="50" height="30" class="box"/><text x="495" y="116" text-anchor="middle" class="mono">80</text>
  <text x="45" y="146" text-anchor="middle" class="lbl">0</text><text x="95" y="146" text-anchor="middle" class="lbl">1</text><text x="145" y="146" text-anchor="middle" class="lbl">2</text>
  <text x="195" y="146" text-anchor="middle" class="lbl">3</text><text x="245" y="146" text-anchor="middle" class="lbl">4</text><text x="295" y="146" text-anchor="middle" class="lbl">5</text>
  <text x="345" y="146" text-anchor="middle" class="lbl">6</text><text x="395" y="146" text-anchor="middle" class="lbl">7</text><text x="445" y="146" text-anchor="middle" class="lbl">8</text><text x="495" y="146" text-anchor="middle" class="lbl">9</text>
  <text x="540" y="116" class="lbl">10 bytes</text><text x="540" y="52" class="lbl">6 chars</text>
  <text x="20" y="166" class="lbl">byte index: a slice must start and end on a character boundary (0, 1, 3, 4, 5, 6 or 10)</text>
</svg>`, caption: '`len()` counts bytes. `chars()` walks characters. They give different numbers for any text with accents or emoji.' },
        { h: 'Why you cannot write s[0]' },
        'Since characters have different sizes, "the character at index 3" cannot be found with one addition the way a Vec element can. So Rust does not let you index a string with a number:',
        { code: rs`
fn main() {
    let s = String::from("héllo");
    let c = s[0];
    println!("{c}");
}`, run: true, expect: 'compile-error' },
        'Slicing with a byte range is allowed, but only on character boundaries. Cutting `é` in half would make invalid UTF-8, so it panics at run time:',
        { code: rs`
let s = "héllo";
println!("{}", &s[0..1]); // "h": fine
println!("{}", &s[0..2]); // byte 2 is inside é: panic`, run: true, wrap: true, expect: 'panic' },
        { list: [
          '`s.len()` gives the number of bytes. It is fast because the length is stored in the slice.',
          '`s.chars()` gives the characters one by one. `s.chars().count()` must walk all the bytes.',
          '`s.as_bytes()` gives the raw bytes as a `&[u8]`, which is safe to index.',
          '`c.len_utf8()` says how many bytes a `char` takes in UTF-8.',
        ] },
        { pg: 'Postgres has the same split. `length(\'héllo\')` returns 5 characters, while `octet_length(\'héllo\')` returns 6 bytes. On disk, a `text` value is stored as a length header followed by its UTF-8 bytes.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-range', q: 'What does this print?', wrap: true, code: rs`
let v = vec![1, 2, 3, 4, 5];
println!("{:?}", &v[1..3]);`,
          choices: ['`[1, 2, 3]`', '`[2, 3]`', '`[2, 3, 4]`'], answer: 1,
          explain: 'A range includes the start and excludes the end. That gives indexes 1 and 2, which hold the values 2 and 3.' },
        { id: 'q-fat', q: 'How many bytes is a `&str` on a 64-bit machine?', choices: ['8', '16', '24'], answer: 1,
          explain: 'A `&str` is a fat pointer made of an 8-byte address and an 8-byte length. It has no capacity, because a slice cannot grow.' },
        { id: 'q-len', q: 'What does this print?', wrap: true, code: rs`
let s = "café";
println!("{} {}", s.len(), s.chars().count());`,
          choices: ['`4 4`', '`5 4`', '`4 5`'], answer: 1,
          explain: '`é` takes 2 bytes in UTF-8, so the text is 5 bytes but 4 characters.' },
        { id: 'q-slice-panic', q: 'What happens when this runs?', wrap: true, code: rs`
let s = "é!";
println!("{}", &s[0..1]);`, expect: 'panic',
          choices: ['It prints the first half of é', 'It prints `é`', 'It panics: byte 1 is not a character boundary'], answer: 2,
          explain: 'The slice would end in the middle of a 2-byte character, which is not valid UTF-8. Rust checks this and panics.' },
      ],
    },
    {
      type: 'task', id: 't-slice', kind: 'build', title: 'Slice a list',
      file: 'p1_08a_slice.rs',
      blocks: [
        'Write two functions that take a slice `&[i32]`. The second one also **returns** a slice, which is a view into the caller\'s data with nothing copied.',
        { list: [
          '`sum(v)` returns the sum of the numbers.',
          '`trim_ends(v)` returns the slice without its first and last element. With fewer than 2 elements, it returns an empty slice.',
        ] },
        'In `main`, one function accepts a Vec, an array and a part of a Vec, because all three can be seen as `&[i32]`.',
      ],
      newHere: [
        { name: '`let a = [10, 20, 30];`', what: '`[10, 20, 30]` is an **array**, a list with a fixed length. Its type `[i32; 3]` means three `i32`s, so the length is part of the type. It lives in the stack frame and cannot grow.' },
        { name: '`sum(&v)`, `sum(&a)`, `sum(&v[1..3])`', what: 'All three give a `&[i32]`. Rust turns `&Vec<i32>` and `&[i32; 3]` into a slice for you when the function asks for one.' },
        { name: '`fn trim_ends(v: &[i32]) -> &[i32]`', what: 'The function takes a slice and returns a slice. Rust assumes the returned slice points into `v`, because `v` is the only reference that comes in. So the result stays valid as long as the caller\'s data does.' },
        { name: '`sum(&[1, 2, 3])` and `sum(&[])` in the tests', what: '`[1, 2, 3]` is an array written in place, and `&` lends it as a slice. `&[]` is a slice of an empty array.' },
        { name: '`&[] as &[i32]` in the tests', what: '`as` tells the compiler which type a value should be. An empty list gives no element to guess from, so the test says it is a slice of `i32`.' },
        { name: '`v[1..].as_ptr()` in the tests', what: 'It is the address of element 1 of `v`. The test checks that your slice starts at that address, which proves it points into `v` and copies nothing.' },
      ],
      starter: rs`
// Slices, part 1: &[T]. main is your playground.
fn main() {
    let v = vec![1, 2, 3, 4, 5];
    let a = [10, 20, 30];
    println!("sum of v: {}", sum(&v));
    println!("sum of a: {}", sum(&a));
    println!("sum of v[1..3]: {}", sum(&v[1..3]));
    println!("trim_ends(v): {:?}", trim_ends(&v));
}

// Sum of all numbers.
fn sum(v: &[i32]) -> i32 {
    todo!()
}

// v without its first and last element. Empty if v has fewer than 2.
fn trim_ends(v: &[i32]) -> &[i32] {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn sum_adds_a_slice() {
        assert_eq!(sum(&[1, 2, 3]), 6, "1 + 2 + 3 should be 6");
        assert_eq!(sum(&[]), 0, "the sum of an empty slice is 0");
    }

    #[test]
    fn sum_works_on_part_of_a_vec() {
        let v = vec![1, 2, 3, 4, 5];
        assert_eq!(sum(&v[1..4]), 9, "2 + 3 + 4 should be 9");
    }

    #[test]
    fn trim_ends_drops_first_and_last() {
        assert_eq!(trim_ends(&[1, 2, 3, 4]), &[2, 3], "[1, 2, 3, 4] trimmed should be [2, 3]");
        assert_eq!(trim_ends(&[1, 2]), &[] as &[i32], "[1, 2] trimmed should be empty");
    }

    #[test]
    fn trim_ends_of_tiny_slices_is_empty() {
        assert_eq!(trim_ends(&[7]), &[] as &[i32], "[7] trimmed should be empty, not a panic");
        assert_eq!(trim_ends(&[]), &[] as &[i32], "[] trimmed should be empty, not a panic");
    }

    #[test]
    fn trim_ends_points_into_the_same_memory() {
        let v = vec![1, 2, 3, 4];
        let t = trim_ends(&v);
        assert_eq!(t.as_ptr(), v[1..].as_ptr(), "the result should be a view into v starting at index 1, not a copy");
    }
`,
      solution: rs`
// Slices, part 1: &[T]. main is your playground.
fn main() {
    let v = vec![1, 2, 3, 4, 5];
    let a = [10, 20, 30];
    println!("sum of v: {}", sum(&v));
    println!("sum of a: {}", sum(&a));
    println!("sum of v[1..3]: {}", sum(&v[1..3]));
    println!("trim_ends(v): {:?}", trim_ends(&v));
}

// Sum of all numbers.
fn sum(v: &[i32]) -> i32 {
    let mut total = 0;
    for x in v {
        total += *x;
    }
    total
}

// v without its first and last element. Empty if v has fewer than 2.
fn trim_ends(v: &[i32]) -> &[i32] {
    if v.len() < 2 {
        return &v[0..0];
    }
    &v[1..v.len() - 1]
}
`,
      why: [
        { name: '`&[i32]` as the parameter type',
          what: 'A slice is a pointer and a length.',
          why: 'With `&[i32]`, the same function accepts a Vec, an array or part of either. A `&Vec<i32>` parameter would only accept a whole Vec.' },
        { name: 'The loop in `sum`',
          what: '`for x in v` over a slice gives a `&i32` for each element, and `*x` reads the number.',
          why: 'It is the loop from `total` in lesson 1.7, since a slice loops exactly like a borrowed Vec.' },
        { name: '`if v.len() < 2 { return &v[0..0]; }`',
          what: 'This handles the short slices first and returns an empty slice.',
          why: '`v.len() - 1` on an empty slice would go below 0, which a `usize` cannot hold. Rust panics on that subtraction in a test or debug build. `return &[];` also compiles, but `&v[0..0]` keeps every answer pointing into `v`.' },
        { name: '`&v[1..v.len() - 1]`',
          what: 'The range starts at 1 and stops before the last index, because a range leaves out its end.',
          why: 'Slicing returns a view into the caller\'s data with nothing copied. The test checks the address.' },
      ],
      hints: [
        '`sum` is the same loop as `total` in the borrowing lesson. Looping over a slice works exactly like looping over a `&Vec`.',
        'For `trim_ends`, the elements you want start at index 1 and stop before index `v.len() - 1`.',
        'Watch out for short slices: with 0 elements, `v.len() - 1` would underflow (a `usize` cannot go below 0). Return early when `v.len() < 2`.',
        '`&v[0..0]` is an empty slice of `v`. It starts at 0 and covers nothing.',
        { code: rs`
fn trim_ends(v: &[i32]) -> &[i32] {
    if v.len() < 2 {
        return &v[0..0];
    }
    // the range from 1 to just before the last
}` },
      ],
      after: [
        'The returned slice borrows from `v`. The borrow checker makes sure the caller cannot drop or change `v` while the slice is still in use.',
      ],
    },
    {
      type: 'task', id: 't-word', kind: 'build', title: 'Find the first word',
      file: 'p1_08b_word.rs',
      blocks: [
        'The minipg parser will do something close to this task. It finds the first word of a line, such as the `select` in `select * from t`.',
        '`first_word(s)` returns the part of `s` before the first space. If there is no space, the whole text is one word. It returns a `&str` that points into `s`, so no new String is built.',
        'Work on bytes. `s.as_bytes()` gives a `&[u8]`, and a space is the byte `b\' \'`. A space is plain ASCII (1 byte), so the index where you find it is always a character boundary, and slicing there is safe even when the text has accents.',
      ],
      newHere: [
        { name: '`first_word(&line)` where `line` is a `String`', what: '`&line` is a `&String`, and the function asks for a `&str`. Rust turns a `&String` into a `&str` that covers the whole text, for free.' },
        { name: '`{word:?}`', what: '`{word:?}` prints `word` in its debug form. For text that adds quotes, so an empty word shows as `""`.' },
        { name: '`s.as_bytes()`', what: '`as_bytes()` gives the text\'s bytes as a `&[u8]` slice. Nothing is copied, and you may index it with a number.' },
        { name: '`b\' \'`', what: '`b\' \'` is a **byte literal**, the quoted letter as one `u8`. Here that is the space byte, 32.' },
      ],
      starter: rs`
// Slices, part 2: the first word. main is your playground.
fn main() {
    let line = String::from("select * from users");
    let word = first_word(&line);
    println!("first word: {word:?}");
    println!("first word of a literal: {:?}", first_word("insert into t"));
}

// The part of s before the first space, or all of s if there is no space.
fn first_word(s: &str) -> &str {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn stops_at_the_first_space() {
        assert_eq!(first_word("select * from users"), "select", "the first word of 'select * from users' is 'select'");
    }

    #[test]
    fn one_word_is_the_whole_text() {
        assert_eq!(first_word("vacuum"), "vacuum", "with no space, the whole text is the first word");
    }

    #[test]
    fn empty_text_gives_empty_word() {
        assert_eq!(first_word(""), "", "the first word of empty text is empty");
    }

    #[test]
    fn a_leading_space_gives_empty_word() {
        assert_eq!(first_word(" x"), "", "if the text starts with a space, the first word is empty");
    }

    #[test]
    fn works_with_non_ascii_text() {
        assert_eq!(first_word("héllo wörld"), "héllo", "accents take 2 bytes each, but the word is still 'héllo'");
    }

    #[test]
    fn returns_a_view_not_a_copy() {
        let s = String::from("select 1");
        assert_eq!(first_word(&s).as_ptr(), s.as_ptr(), "the word should point into the original text");
    }
`,
      solution: rs`
// Slices, part 2: the first word. main is your playground.
fn main() {
    let line = String::from("select * from users");
    let word = first_word(&line);
    println!("first word: {word:?}");
    println!("first word of a literal: {:?}", first_word("insert into t"));
}

// The part of s before the first space, or all of s if there is no space.
fn first_word(s: &str) -> &str {
    let bytes = s.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i] == b' ' {
            return &s[..i];
        }
    }
    s
}
`,
      why: [
        { name: 'Looking at bytes',
          what: 'The loop compares raw bytes with the space byte.',
          why: 'In UTF-8, every byte of a multi-byte character is 128 or more. So the value 32 only ever means a real space, on any text. The index you find is always a character boundary.' },
        { name: '`for i in 0..bytes.len()`',
          what: 'It loops over indexes.',
          why: 'You need the index `i` to cut the slice, so a loop over the bytes alone is not enough. Lesson 1.12 shows `.iter().enumerate()`, which gives the index and the byte together.' },
        { name: '`return &s[..i];`',
          what: 'It returns the text up to the space, as soon as the space is found.',
          why: 'The early `return` stops the loop at the first space. Later spaces do not matter.' },
        { name: '`s` after the loop',
          what: 'No space was found, so the whole text is the word.',
          why: '`s` is already a `&str` pointing at the right bytes, so it can be returned as it is.' },
        { name: '`first_word` returns a `&str`',
          what: 'The answer is a view into the caller\'s text.',
          why: 'Returning a `String` would allocate and copy the word each time. The parser calls this on every line, so a free view is better. The borrow checker stops the caller from changing the text while the view is in use.' },
      ],
      hints: [
        'Walk the bytes from the start. The first time you see a space, you know where the word ends.',
        'Get the bytes with `let bytes = s.as_bytes();`, then loop over indexes with `for i in 0..bytes.len()`. Compare `bytes[i] == b\' \'`.',
        'When you find the space at index `i`, the word is `&s[..i]`. Return it right away with `return`.',
        'If the loop finishes without finding a space, the whole of `s` is the word. `s` is already a `&str`, so return it as is.',
        { code: rs`
fn first_word(s: &str) -> &str {
    let bytes = s.as_bytes();
    for i in 0..bytes.len() {
        // found a space? return the slice before it
    }
    s
}` },
      ],
      after: [
        'Because the result borrows from `s`, this will not compile: `let w = first_word(&line); line.clear(); println!("{w}");`. Clearing would change the bytes `w` points at. The borrow checker protects slices the same way it protects any reference.',
        { note: 'The standard library has this built in: `s.split(\' \').next()` or `s.split_whitespace()`. You wrote it by hand to see that underneath it is a loop and a slice. You will meet those methods in lesson 1.12.' },
      ],
    },
    {
      type: 'task', id: 't-count', kind: 'build', title: 'Count bytes and characters',
      file: 'p1_08c_count.rs',
      blocks: [
        'Write three functions about the difference between bytes and characters.',
        { list: [
          '`byte_count(s)` returns how many bytes `s` takes.',
          '`char_count(s)` returns how many characters it has.',
          '`first_chars(s, n)` returns the first `n` **characters** of `s` as a slice. If `s` is shorter, it returns all of `s`. It must never panic, even on accents and emoji.',
        ] },
        '`first_chars` needs care. `&s[..n]` would cut by bytes and could land inside a character. Walk the characters with `for c in s.chars()` and add up their sizes with `c.len_utf8()` to find the right byte index to cut at.',
      ],
      newHere: [
        { name: '`for c in s.chars()`', what: '`s.chars()` is an **iterator**, a value that hands out items one at a time. The `for` loop asks it for the next character until none are left. Each `c` is a `char`.' },
        { name: '`char`', what: 'A `char` is one Unicode character. It always takes 4 bytes in memory, though the same character takes 1 to 4 bytes inside UTF-8 text.' },
        { name: '`c.len_utf8()`', what: '`c.len_utf8()` is the character\'s size in UTF-8. It is 1 for `h`, 2 for `é`, 4 for the crab.' },
        { name: '`break`', what: '`break` leaves the loop at once (lesson 1.3).' },
      ],
      starter: rs`
// Slices, part 3: bytes and characters. main is your playground.
fn main() {
    let s = "héllo🦀";
    println!("{s}: {} bytes, {} chars", byte_count(s), char_count(s));
    for n in 0..8 {
        println!("first {n}: {:?}", first_chars(s, n));
    }
}

// Number of bytes in s.
fn byte_count(s: &str) -> usize {
    todo!()
}

// Number of characters in s.
fn char_count(s: &str) -> usize {
    todo!()
}

// The first n characters of s (all of s if it is shorter). Never panics.
fn first_chars(s: &str, n: usize) -> &str {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn plain_text_has_as_many_bytes_as_chars() {
        assert_eq!(byte_count("hello"), 5, "hello is 5 bytes");
        assert_eq!(char_count("hello"), 5, "hello is 5 characters");
    }

    #[test]
    fn accents_and_emoji_take_more_bytes() {
        assert_eq!(byte_count("héllo🦀"), 10, "h(1) é(2) l(1) l(1) o(1) crab(4) is 10 bytes");
        assert_eq!(char_count("héllo🦀"), 6, "héllo🦀 is 6 characters");
    }

    #[test]
    fn first_chars_of_plain_text() {
        assert_eq!(first_chars("select", 3), "sel", "the first 3 characters of select are sel");
        assert_eq!(first_chars("select", 0), "", "the first 0 characters is empty");
    }

    #[test]
    fn first_chars_does_not_cut_a_character_in_half() {
        assert_eq!(first_chars("héllo", 2), "hé", "the first 2 characters of héllo are hé (3 bytes)");
        assert_eq!(first_chars("🦀🦀🦀", 1), "🦀", "the first character of three crabs is one crab (4 bytes)");
    }

    #[test]
    fn first_chars_longer_than_the_text_gives_all_of_it() {
        assert_eq!(first_chars("hé", 10), "hé", "asking for more characters than exist gives the whole text");
        assert_eq!(first_chars("", 3), "", "empty text stays empty");
    }
`,
      solution: rs`
// Slices, part 3: bytes and characters. main is your playground.
fn main() {
    let s = "héllo🦀";
    println!("{s}: {} bytes, {} chars", byte_count(s), char_count(s));
    for n in 0..8 {
        println!("first {n}: {:?}", first_chars(s, n));
    }
}

// Number of bytes in s.
fn byte_count(s: &str) -> usize {
    s.len()
}

// Number of characters in s.
fn char_count(s: &str) -> usize {
    let mut count = 0;
    for _ in s.chars() {
        count += 1;
    }
    count
}

// The first n characters of s (all of s if it is shorter). Never panics.
fn first_chars(s: &str, n: usize) -> &str {
    let mut end = 0;
    let mut taken = 0;
    for c in s.chars() {
        if taken == n {
            break;
        }
        end += c.len_utf8();
        taken += 1;
    }
    &s[..end]
}
`,
      why: [
        { name: '`s.len()` for `byte_count`',
          what: 'It reads the length stored in the slice.',
          why: 'It is one memory read, however long the text is.' },
        { name: 'A counting loop for `char_count`',
          what: 'The loop adds 1 for every character the iterator gives.',
          why: 'It shows that counting characters means walking all the bytes. Real code would use `s.chars().count()`, which does the same walk.' },
        { name: 'Two counters, `end` and `taken`',
          what: '`end` is the byte index to cut at. `taken` is how many characters you have passed.',
          why: 'The two numbers differ as soon as a character takes more than 1 byte. Both are `usize`, because `end` is an index and `taken` is compared with `n`.' },
        { name: '`if taken == n { break; }` at the top of the loop',
          what: 'It stops before adding a character you do not want.',
          why: 'Checking first makes `n = 0` give an empty slice. When the text is shorter than `n`, the loop ends on its own and `end` covers all of `s`.' },
        { name: '`&s[..end]`',
          what: 'This cuts the text at a byte index made only of whole characters.',
          why: '`end` is a sum of `len_utf8()` values, so it always lands on a character boundary and the slice never panics. `s.char_indices()` gives each character with its byte index and would make this shorter. Iterators come in lesson 1.12.' },
      ],
      hints: [
        '`byte_count` is one method call, because the length stored in the slice is a byte count.',
        'For `char_count`, loop with `for _ in s.chars()` and count. (Or use `s.chars().count()`.)',
        'For `first_chars`, keep two counters: `end`, the byte index where your slice will stop, and `taken`, how many characters you have passed. Stop when `taken == n`.',
        'Each character moves `end` forward by `c.len_utf8()` bytes, which can be more than 1. Then `&s[..end]` always ends on a character boundary.',
        { code: rs`
let mut end = 0;
let mut taken = 0;
for c in s.chars() {
    if taken == n {
        break;
    }
    // move end forward by this character's size, count it
}
&s[..end]` },
      ],
      after: [
        '`byte_count` reads one number, while `char_count` and `first_chars` walk the bytes one by one. This cost difference is why a database that stores text usually keeps lengths in bytes.',
        { mem: '`s.chars()` decodes UTF-8 as it goes. It reads the first byte, which says how many bytes the character has (a byte starting with `0` is 1 byte, `110` is 2, `1110` is 3, `11110` is 4), then reads that many. It allocates no new memory.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-fat', q: 'Draw a Vec of 5 numbers and the slice `&v[1..4]`. What does the slice store?', draw: true,
          a: 'The Vec stores ptr, len 5, cap 5 pointing to the heap block. The slice stores a pointer to element 1 and a length of 3 (16 bytes). It points into the same block, and nothing is copied.' },
        { id: 'r-str', q: 'What is a `&str`, and where can it point?', a: 'A pointer and a length over valid UTF-8 bytes. It can point into a String\'s heap block, or into the program binary for a literal (`&\'static str`).' },
        { id: 'r-bytes-chars', q: 'Why does `"é".len()` return 2, and why can you not write `s[0]` on a String?', a: 'UTF-8 stores é in 2 bytes and `len()` counts bytes. Characters have different sizes (1 to 4 bytes), so "character number i" cannot be found by arithmetic, and Rust does not allow indexing a string by a number.' },
        { id: 'r-boundary', q: 'When does slicing a `&str` panic, and how do you cut text safely?', a: 'When a range bound falls inside a multi-byte character, because the result would not be valid UTF-8. Cut at byte indexes you found by walking `chars()` and adding `len_utf8()`, or at ASCII bytes such as a space.' },
      ],
    },
  ],
};
