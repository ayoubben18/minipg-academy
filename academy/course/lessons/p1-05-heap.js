const rs = String.raw;

export default {
  goal: 'Understand why some data lives on the heap, see String and Vec as a pointer, a length and a capacity, and watch a Vec grow.',
  sections: [
    {
      type: 'read', id: 'why-heap', title: 'When data needs the heap',
      blocks: [
        'This program reads one line from you. When the program is compiled, nobody knows how many bytes that line will need.',
        { code: rs`
use std::io;

fn main() {
    let mut line = String::new();
    io::stdin().read_line(&mut line).expect("could not read");
    println!("you typed {} bytes", line.len());
}`, run: true, stdin: 'hello heap\n' },
        { terms: [
          ['`use std::io;`', '`use` brings the standard library\'s input and output part, `io`, into scope. The code can then write `io::stdin()` instead of `std::io::stdin()`.'],
          ['`String::new()`', '`String::new()` makes a new, empty `String`. The `let mut` lets the next line add text to it.'],
          ['`io::stdin().read_line(&mut line)`', '`stdin()` is the program\'s standard input, the keyboard here. `.read_line` reads one line, newline included, and adds it to `line`. `&mut line` lets it change `line` without taking it over (lesson 1.7).'],
          ['`.expect("could not read")`', '`.expect` stops the program with this message if reading failed (lesson 1.3).'],
          ['`line.len()`', '`len` gives the length of the text in bytes.'],
        ] },
        'It could be 3 bytes or 3 million. A stack frame has a **fixed size** that the compiler works out in advance (lesson 1.4), so the text cannot live in the frame.',
        'The text goes on the **heap**, a big region of memory where a program can ask for a block of any size while it runs and give it back when it is done.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="The stack holds fixed-size frames. A variable in main's frame holds the address of a block on the heap, which was asked for at run time">
  <text x="20" y="20" class="lbl">stack: fixed-size frames, grows and shrinks with calls</text>
  <rect x="20" y="30" width="220" height="70" rx="3" class="frame"/>
  <text x="32" y="50" class="lbl">frame of main</text>
  <rect x="32" y="58" width="196" height="30" rx="3" class="hot"/>
  <text x="44" y="78" class="mono">line: address 0x6000...</text>
  <rect x="20" y="110" width="220" height="40" rx="3" class="ghost"/>
  <text x="130" y="135" text-anchor="middle" class="lbl">free stack space</text>
  <text x="340" y="20" class="lbl">heap: blocks of any size, any order</text>
  <rect x="340" y="30" width="90" height="34" rx="3" class="box"/><text x="385" y="52" text-anchor="middle" class="lbl">in use</text>
  <rect x="440" y="30" width="180" height="34" rx="3" class="ghost"/><text x="530" y="52" text-anchor="middle" class="lbl">free</text>
  <rect x="340" y="76" width="200" height="34" rx="3" class="hot"/><text x="440" y="98" text-anchor="middle" class="mono">h e l l o _ h e a p</text>
  <rect x="550" y="76" width="70" height="34" rx="3" class="box"/><text x="585" y="98" text-anchor="middle" class="lbl">in use</text>
  <rect x="340" y="122" width="280" height="34" rx="3" class="ghost"/><text x="480" y="144" text-anchor="middle" class="lbl">free</text>
  <path class="arrow" d="M228 73 C 290 73, 290 93, 338 93"/>
  <text x="20" y="185" class="lbl">the frame stores a fixed-size address, and the bytes sit on the heap</text>
</svg>`, caption: 'The variable on the stack has a fixed size, because it holds only an address. The text it points to can be any size.' },
        'Data also goes on the heap when it must **outlive** the function that made it, because a frame is gone when the function returns. It goes there too when it is too big for the stack (often 8 MB in total).',
        { terms: [
          ['heap', 'The heap is a region of memory for blocks whose size or lifetime is only known at run time.'],
          ['allocate', 'To allocate is to ask for a block of heap memory of some size and get back its address.'],
          ['free', 'To free is to give a block back so it can be reused.'],
          ['pointer', 'A pointer is a value that holds a memory address.'],
        ] },
        { mem: 'A piece of code called the **allocator** manages the heap. When you need 10 bytes, it finds a free block, marks it used and returns its address. If it runs out, it asks the operating system for more memory with a system call (`mmap` or `brk` on Linux and macOS). Allocating is much slower than pushing a stack frame, because the allocator has to search for a block, keep records and sometimes call the OS.', title: 'Who hands out heap memory' },
        'You can see the difference in the addresses. `{:p}` prints an address. `&x` means "the address of `x`" (lesson 1.7 covers it). `.as_ptr()` gives the address of the heap bytes of a String.',
        { code: rs`
let x: i32 = 7;
let s = String::from("hi");
println!("x lives at        {:p}  (stack)", &x);
println!("s itself lives at {:p}  (stack)", &s);
println!("s's bytes live at {:p}  (heap)", s.as_ptr());`, run: true, wrap: true },
        'The two stack addresses are close together. The heap address is somewhere else entirely.',
      ],
    },
    {
      type: 'read', id: 'layout', title: 'String and Vec: pointer, length, capacity',
      blocks: [
        'A `String` is three numbers on the stack, and its bytes on the heap.',
        { code: rs`
let mut s = String::with_capacity(8);
s.push_str("hello");
println!("len = {}, capacity = {}", s.len(), s.capacity());
println!("a String is {} bytes on the stack", std::mem::size_of::<String>());`, run: true, wrap: true },
        '`String::with_capacity(8)` makes an empty `String` that already owns room for 8 bytes. `s.push_str("hello")` adds text to the end. `s.len()` is the number of bytes in use, and `s.capacity()` is the room the block has.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="A String on the stack is three 8-byte fields: pointer, length 5, capacity 8. The pointer leads to an 8-byte heap block holding h e l l o and three unused bytes">
  <text x="20" y="20" class="lbl">stack (24 bytes)</text>
  <rect x="20" y="30" width="80" height="44" rx="3" class="hot"/><text x="60" y="50" text-anchor="middle" class="mono">ptr</text><text x="60" y="66" text-anchor="middle" class="lbl">8 bytes</text>
  <rect x="100" y="30" width="80" height="44" rx="3" class="box"/><text x="140" y="50" text-anchor="middle" class="mono">len 5</text><text x="140" y="66" text-anchor="middle" class="lbl">8 bytes</text>
  <rect x="180" y="30" width="80" height="44" rx="3" class="box"/><text x="220" y="50" text-anchor="middle" class="mono">cap 8</text><text x="220" y="66" text-anchor="middle" class="lbl">8 bytes</text>
  <text x="20" y="92" class="mono">s: String</text>
  <text x="330" y="20" class="lbl">heap (8 bytes asked for)</text>
  <rect x="330" y="30" width="36" height="44" class="ok"/><text x="348" y="57" text-anchor="middle" class="mono">h</text>
  <rect x="366" y="30" width="36" height="44" class="ok"/><text x="384" y="57" text-anchor="middle" class="mono">e</text>
  <rect x="402" y="30" width="36" height="44" class="ok"/><text x="420" y="57" text-anchor="middle" class="mono">l</text>
  <rect x="438" y="30" width="36" height="44" class="ok"/><text x="456" y="57" text-anchor="middle" class="mono">l</text>
  <rect x="474" y="30" width="36" height="44" class="ok"/><text x="492" y="57" text-anchor="middle" class="mono">o</text>
  <rect x="510" y="30" width="36" height="44" class="ghost"/>
  <rect x="546" y="30" width="36" height="44" class="ghost"/>
  <rect x="582" y="30" width="36" height="44" class="ghost"/>
  <path class="arrow" d="M60 74 V120 H310 V52 H328"/>
  <path class="arrow-b" d="M330 100 H508"/><text x="420" y="116" text-anchor="middle" class="lbl blue">len: bytes in use</text>
  <path class="arrow-o" d="M330 140 H616"/><text x="474" y="158" text-anchor="middle" class="lbl">capacity: bytes owned</text>
</svg>`, caption: 'Length is how much you use. Capacity is how much room the heap block has. Pushing more needs no new allocation until length reaches capacity.' },
        'A `Vec<T>` (a growable list of `T`) has the same shape, except that its length and capacity count elements instead of bytes. A `String` is a `Vec<u8>` inside, with the promise that the bytes are valid text.',
        { code: rs`
let mut v: Vec<i32> = Vec::new();
println!("empty: len {}, capacity {}", v.len(), v.capacity());
v.push(10);
v.push(20);
v.push(30);
println!("after 3 pushes: len {}, capacity {}", v.len(), v.capacity());
println!("v = {:?}, v[1] = {}", v, v[1]);
println!("a Vec is {} bytes on the stack", std::mem::size_of::<Vec<i32>>());`, run: true, wrap: true },
        { terms: [
          ['`Vec<i32>`', 'This is a Vec whose elements are `i32` numbers. The type inside `< >` says what the list holds.'],
          ['`Vec::new()`', '`Vec::new()` makes an empty Vec.'],
          ['`v.push(10)`', '`push` adds 10 to the end of the list.'],
          ['`v[1]`', '`v[1]` is the second element, 20, because positions start at 0.'],
        ] },
        'An empty `Vec::new()` or `String::new()` has capacity 0, because it has not allocated anything yet. The first push allocates.',
        { mem: 'For a `Vec<i32>` with capacity 4, the heap block is 4 times 4 = 16 bytes. `v[1]` is found with arithmetic: start address + 1 times 4 bytes. So indexing a Vec is fast. It takes one addition and one memory read, with no searching.', title: 'Indexing is arithmetic' },
        { note: '`{:?}` prints a value in its debug form, like `[10, 20, 30]` for a Vec. Plain `{}` only works for types that have a "for humans" form, and a Vec does not.' },
      ],
    },
    {
      type: 'quiz', id: 'check-layout',
      questions: [
        { id: 'q-size', q: 'How many bytes does this print?', wrap: true, code: rs`
println!("{}", std::mem::size_of::<String>());`,
          choices: ['`8`', '`24`', 'It depends on the text'], answer: 1,
          explain: 'A String on the stack is always a pointer, a length and a capacity: three 8-byte numbers on a 64-bit machine. The text is on the heap, so its size does not change the 24.' },
        { id: 'q-len-cap', q: 'What does this print?', wrap: true, code: rs`
let mut s = String::with_capacity(10);
s.push_str("abc");
println!("{} {}", s.len(), s.capacity());`,
          choices: ['`3 3`', '`10 10`', '`3 10`'], answer: 2,
          explain: '`with_capacity(10)` allocates room for 10 bytes up front. Three of them are in use, so length is 3 and capacity stays 10.' },
        { id: 'q-why-heap', q: 'Why can a String read from the keyboard not live entirely on the stack?', choices: ['The stack is read-only', 'Its size is only known while the program runs, and a frame has a size fixed at compile time', 'Strings are always too big for the stack'], answer: 1,
          explain: 'The compiler decides each frame size ahead of time. Data whose size is only known at run time goes on the heap, and the frame keeps a fixed-size pointer to it.' },
        { id: 'q-empty', q: 'How many heap bytes does `Vec::<i32>::new()` allocate?', choices: ['0', '4', '16'], answer: 0,
          explain: 'An empty Vec has capacity 0 and no heap block at all. The first `push` allocates.' },
      ],
    },
    {
      type: 'task', id: 't-string', kind: 'build', title: 'Build a String',
      file: 'p1_05a_string.rs',
      newHere: [
        { name: '`c: char`', what: '`c` holds one character, written in single quotes like `\'=\'` (lesson 1.3).' },
        { name: '`n: usize`', what: '`usize` is the unsigned integer type Rust uses for sizes and counts in memory. It is 8 bytes on a 64-bit machine (lesson 1.2).' },
        { name: '`String::new()` and `String::with_capacity(n)`', what: 'Both make an empty `String`. `new` allocates nothing yet, and `with_capacity` allocates room for at least `n` bytes at once.' },
        { name: '`s.push_str("text")` and `s.push(\'x\')`', what: '`push_str` adds a piece of text to the end. `push` adds one `char`. Both change `s`, so `s` must be declared with `let mut`.' },
        { name: '`g.len()` and `g.capacity()`', what: '`len` gives the bytes in use and `capacity` the bytes of room, as in the reading above. `main` and the tests print and check them.' },
        { name: '`assert!(..., "it was {}", s.capacity())`', what: 'A test message can have placeholders, filled from the values after it, like `println!`. The message then shows the real capacity when the test fails.' },
      ],
      blocks: [
        'Write three small functions that build Strings piece by piece. Read the tests first, because they describe exactly what to build.',
        { list: [
          '`greeting(name)` returns `Hello, <name>!`.',
          '`repeat_char(c, n)` returns a String with the character `c` repeated `n` times.',
          '`empty_with_room(n)` returns an empty String that already owns room for at least `n` bytes.',
        ] },
        'Useful tools: `String::new()`, `String::with_capacity(n)`, `s.push_str("text")` adds text, `s.push(\'x\')` adds one character. A String you change must be declared with `let mut`.',
      ],
      starter: rs`
// The heap, part 1: building Strings. main is your playground.
fn main() {
    let g = greeting("minipg");
    println!("{g} (len {}, capacity {})", g.len(), g.capacity());
    println!("{}", repeat_char('=', 10));
    let room = empty_with_room(100);
    println!("len {}, capacity {}", room.len(), room.capacity());
}

// Return "Hello, " followed by name and "!".
fn greeting(name: &str) -> String {
    todo!()
}

// Return a String made of c repeated n times.
fn repeat_char(c: char, n: usize) -> String {
    todo!()
}

// Return an empty String (length 0) with capacity of at least n bytes.
fn empty_with_room(n: usize) -> String {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn greeting_wraps_the_name() {
        assert_eq!(greeting("minipg"), "Hello, minipg!", "greeting(\"minipg\") should be Hello, minipg!");
        assert_eq!(greeting(""), "Hello, !", "greeting(\"\") should be Hello, !");
    }

    #[test]
    fn repeat_char_repeats_n_times() {
        assert_eq!(repeat_char('=', 5), "=====", "repeat_char('=', 5) should be five = signs");
        assert_eq!(repeat_char('x', 1), "x", "repeat_char('x', 1) should be x");
    }

    #[test]
    fn repeat_char_zero_times_is_empty() {
        assert_eq!(repeat_char('x', 0), "", "repeat_char('x', 0) should be an empty String");
    }

    #[test]
    fn empty_with_room_is_empty_but_has_capacity() {
        let s = empty_with_room(100);
        assert_eq!(s.len(), 0, "the String should be empty (length 0)");
        assert!(s.capacity() >= 100, "capacity should be at least 100, it was {}", s.capacity());
    }
`,
      solution: rs`
// The heap, part 1: building Strings. main is your playground.
fn main() {
    let g = greeting("minipg");
    println!("{g} (len {}, capacity {})", g.len(), g.capacity());
    println!("{}", repeat_char('=', 10));
    let room = empty_with_room(100);
    println!("len {}, capacity {}", room.len(), room.capacity());
}

// Return "Hello, " followed by name and "!".
fn greeting(name: &str) -> String {
    let mut s = String::new();
    s.push_str("Hello, ");
    s.push_str(name);
    s.push('!');
    s
}

// Return a String made of c repeated n times.
fn repeat_char(c: char, n: usize) -> String {
    let mut s = String::new();
    for _ in 0..n {
        s.push(c);
    }
    s
}

// Return an empty String (length 0) with capacity of at least n bytes.
fn empty_with_room(n: usize) -> String {
    String::with_capacity(n)
}
`,
      why: [
        { name: '`let mut s = String::new();` then pushes',
          what: 'The code starts with an empty `String` and adds three pieces to its end. The first push allocates a heap block, and later pushes grow it if needed.',
          why: 'This lesson is about what happens on the heap, and pushing by hand shows each step. In everyday code, `format!("Hello, {name}!")` gives the same result in one line, as the note after the task says.' },
        { name: 'The `!` goes in with `push`',
          what: '`\'!\'` is a `char`, so it goes in with `push`. `push_str("!")` would add the same byte.',
          why: 'Both are correct. We used `push` because the thing we add is one character, and the code then says so.' },
        { name: '`s` on the last line',
          what: 'The last line returns the `String` to the caller without copying its heap block. The caller receives the pointer, length and capacity, and from then on it owns the block.',
          why: 'This handing over of a heap block is called a **move**. Lesson 1.6 is about it.' },
        { name: '`for _ in 0..n { s.push(c); }`',
          what: 'The loop pushes `c` exactly `n` times. When `n` is 0 the loop does not run, and the empty `String` comes back.',
          why: 'It uses only what you know so far, and Rust has a shorter form, `c.to_string().repeat(n)`. Starting with `String::with_capacity(n)` would avoid regrowing. We left it out to keep the code plain, and because one `char` can take up to 4 bytes, so `n` could be too small.' },
        { name: '`n: usize`',
          what: 'Counts and sizes of things in memory use `usize`.',
          why: '`with_capacity` takes a `usize`, so `n` can go in with no conversion.' },
        { name: '`String::with_capacity(n)`',
          what: 'It allocates at least `n` bytes and puts no text in them.',
          why: 'It is the function made for this job. Rust\'s documentation only promises room for at least `n` bytes, so the test checks for "at least" `n`.' },
      ],
      hints: [
        'Each function starts with an empty String, adds to it, then returns it as the last expression (no `;`).',
        'For `greeting`: start with `let mut s = String::new();`, then push three things: `"Hello, "`, the name, and the `\'!\'` character.',
        'For `repeat_char`: a `for _ in 0..n` loop runs `n` times. The `_` means you do not need the counter. Push `c` each time.',
        '`empty_with_room` is one line, using a constructor that allocates without adding any text.',
        { code: rs`
fn greeting(name: &str) -> String {
    let mut s = String::new();
    s.push_str("Hello, ");
    // two more pushes here
    s
}` },
      ],
      after: [
        'Run `main` and look at the capacity of the greeting. It can be bigger than the length, because the String grew while you pushed. The next sections show how.',
        { note: 'Rust also has `format!("Hello, {name}!")`, which builds a new String the same way `println!` prints. You will use it a lot. Pushing by hand shows you what it does underneath.' },
      ],
    },
    {
      type: 'task', id: 't-vec', kind: 'build', title: 'Build a Vec',
      file: 'p1_05b_vec.rs',
      newHere: [
        { name: '`-> Vec<u32>`', what: 'The function returns a Vec of `u32` numbers, a growable list on the heap (reading above).' },
        { name: '`v.push(x)`', what: '`push` adds `x` to the end of the Vec, which must be declared with `let mut`.' },
        { name: '`{:?}` in `main`', what: '`{:?}` prints the Vec in its debug form, like `[1, 4, 9]`.' },
        { name: '`vec![1, 4, 9, 16]` in the tests', what: '`vec!` is a macro that makes a Vec holding the listed values. The tests use it to write the expected answer.' },
        { name: '`Vec::<u32>::new()` in the tests', what: 'This makes an empty Vec of `u32`. The `::<u32>` names the element type, because an empty list gives Rust nothing to work it out from.' },
        { name: '`-=`', what: '`i -= 1` is short for `i = i - 1` (lesson 1.3).' },
      ],
      blocks: [
        'Now a list of numbers. Write two functions that build a `Vec<u32>` with `push`.',
        { list: [
          '`squares(n)` returns `[1, 4, 9, ..., n*n]`, so `squares(3)` is `[1, 4, 9]`.',
          '`countdown(n)` returns `[n, n-1, ..., 1]`, so `countdown(3)` is `[3, 2, 1]`.',
        ] },
        'Both return an empty Vec when `n` is 0.',
      ],
      starter: rs`
// The heap, part 2: building a Vec. main is your playground.
fn main() {
    let sq = squares(5);
    println!("{:?} len {} capacity {}", sq, sq.len(), sq.capacity());
    println!("{:?}", countdown(5));
}

// Return [1, 4, 9, ..., n*n].
fn squares(n: u32) -> Vec<u32> {
    todo!()
}

// Return [n, n-1, ..., 1].
fn countdown(n: u32) -> Vec<u32> {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn squares_of_one_to_four() {
        assert_eq!(squares(4), vec![1, 4, 9, 16], "squares(4) should be [1, 4, 9, 16]");
    }

    #[test]
    fn squares_of_zero_is_empty() {
        assert_eq!(squares(0), Vec::<u32>::new(), "squares(0) should be an empty Vec");
    }

    #[test]
    fn countdown_from_three() {
        assert_eq!(countdown(3), vec![3, 2, 1], "countdown(3) should be [3, 2, 1]");
    }

    #[test]
    fn countdown_from_zero_is_empty() {
        assert_eq!(countdown(0), Vec::<u32>::new(), "countdown(0) should be an empty Vec");
    }
`,
      solution: rs`
// The heap, part 2: building a Vec. main is your playground.
fn main() {
    let sq = squares(5);
    println!("{:?} len {} capacity {}", sq, sq.len(), sq.capacity());
    println!("{:?}", countdown(5));
}

// Return [1, 4, 9, ..., n*n].
fn squares(n: u32) -> Vec<u32> {
    let mut v = Vec::new();
    for i in 1..=n {
        v.push(i * i);
    }
    v
}

// Return [n, n-1, ..., 1].
fn countdown(n: u32) -> Vec<u32> {
    let mut v = Vec::new();
    let mut i = n;
    while i > 0 {
        v.push(i);
        i -= 1;
    }
    v
}
`,
      why: [
        { name: '`let mut v = Vec::new();` with no element type',
          what: 'Rust works out that `v` is a `Vec<u32>`, because the function returns `v` and promises a `Vec<u32>`.',
          why: 'The return type already says it, so repeating it adds nothing. The note after the task points this out.' },
        { name: '`for i in 1..=n { v.push(i * i); }`',
          what: 'The loop visits 1 to `n`, including `n`, and pushes each square.',
          why: '`1..n` would stop before `n`. For `n` above 65 535, `i * i` no longer fits in a `u32` and would panic. The tests stay far below that.' },
        { name: '`countdown` with `while i > 0`',
          what: '`i` starts at `n`, and the loop pushes it and lowers it by 1 until it reaches 0.',
          why: 'A range cannot count down, so `n..=1` is empty when `n` is bigger than 1. The `while` loop stops at 0 before subtracting, so a `u32` never goes below zero. The note after the task shows `(1..=n).rev()`, a range turned around.' },
        { name: 'Both start with `Vec::new()`',
          what: 'Both functions know the final length, `n`, before they start.',
          why: '`Vec::with_capacity(n as usize)` would allocate once and never regrow. We start with `Vec::new()` to keep the code close to the String task. The next section shows what that regrowing costs.' },
      ],
      hints: [
        'Same pattern as the String task: make an empty `Vec` with `let mut`, push in a loop, return it.',
        '`1..=n` is a range that includes `n` (plain `1..n` stops before `n`). Use it in a `for` loop for `squares`.',
        'For `countdown`, a `while` loop with a counter that starts at `n` and goes down by 1 works well. Stop when it reaches 0, so you never go below zero (a `u32` cannot be negative).',
        { code: rs`
fn squares(n: u32) -> Vec<u32> {
    let mut v = Vec::new();
    for i in 1..=n {
        // push something here
    }
    v
}` },
      ],
      after: [
        'You wrote `Vec::new()` without saying the element type. Rust worked it out from the return type `Vec<u32>`.',
        { note: 'For countdown you could also write `for i in (1..=n).rev()`. `rev` reverses the range. Iterators come in lesson 1.12.' },
      ],
    },
    {
      type: 'read', id: 'growth', title: 'What happens when a Vec is full',
      blocks: [
        'Push one element onto a Vec whose length equals its capacity. The block has no room left. Rust cannot count on the block growing in place, because the memory right after it may belong to something else. So `push` does this:',
        { steps: [
          'Allocate a new block, **twice** as big.',
          'Copy every existing element into the new block.',
          'Free the old block.',
          'Write the new element, and update the pointer and capacity on the stack.',
        ] },
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="A full Vec with capacity 4 gets a fifth push. A new block of 8 is allocated, the 4 elements are copied over, the old block is freed, and the pointer on the stack now points to the new block">
  <text x="20" y="20" class="lbl">stack</text>
  <rect x="20" y="30" width="60" height="36" rx="3" class="hot"/><text x="50" y="53" text-anchor="middle" class="mono">ptr</text>
  <rect x="80" y="30" width="60" height="36" rx="3" class="box"/><text x="110" y="53" text-anchor="middle" class="mono">len 5</text>
  <rect x="140" y="30" width="60" height="36" rx="3" class="box"/><text x="170" y="53" text-anchor="middle" class="mono">cap 8</text>
  <text x="250" y="20" class="lbl">old block (cap 4), freed</text>
  <rect x="250" y="30" width="40" height="36" class="ghost"/><text x="270" y="53" text-anchor="middle" class="mono">1</text>
  <rect x="290" y="30" width="40" height="36" class="ghost"/><text x="310" y="53" text-anchor="middle" class="mono">2</text>
  <rect x="330" y="30" width="40" height="36" class="ghost"/><text x="350" y="53" text-anchor="middle" class="mono">3</text>
  <rect x="370" y="30" width="40" height="36" class="ghost"/><text x="390" y="53" text-anchor="middle" class="mono">4</text>
  <text x="250" y="130" class="lbl">new block (cap 8)</text>
  <rect x="250" y="140" width="40" height="36" class="ok"/><text x="270" y="163" text-anchor="middle" class="mono">1</text>
  <rect x="290" y="140" width="40" height="36" class="ok"/><text x="310" y="163" text-anchor="middle" class="mono">2</text>
  <rect x="330" y="140" width="40" height="36" class="ok"/><text x="350" y="163" text-anchor="middle" class="mono">3</text>
  <rect x="370" y="140" width="40" height="36" class="ok"/><text x="390" y="163" text-anchor="middle" class="mono">4</text>
  <rect x="410" y="140" width="40" height="36" class="hot"/><text x="430" y="163" text-anchor="middle" class="mono">5</text>
  <rect x="450" y="140" width="40" height="36" class="ghost"/>
  <rect x="490" y="140" width="40" height="36" class="ghost"/>
  <rect x="530" y="140" width="40" height="36" class="ghost"/>
  <path class="arrow-o" d="M330 70 V136"/><text x="340" y="104" class="lbl">1. copy 4 elements</text>
  <path class="arrow" d="M50 66 V158 H248"/>
  <text x="430" y="196" text-anchor="middle" class="lbl">2. the new element goes in</text>
</svg>`, caption: 'Growing is the expensive moment, with a new allocation, a copy of every element and a free. Most pushes do none of this.' },
        'Watch it happen. This prints the capacity and the heap address every time they change:',
        { code: rs`
let mut v: Vec<u64> = Vec::new();
let mut cap = v.capacity();
for i in 0..40 {
    v.push(i);
    if v.capacity() != cap {
        cap = v.capacity();
        println!("len {:>2}  capacity {:>2}  block at {:p}", v.len(), cap, v.as_ptr());
    }
}`, run: true, wrap: true },
        '`!=` means "not equal", so the `if` runs only when the capacity changed. `{:>2}` prints a value right-aligned in 2 characters, which keeps the columns lined up. `v.as_ptr()` is the address of the heap block, as for a String.',
        { h: 'Why double, and what it costs' },
        'Because the capacity doubles, growing gets rarer as the Vec gets bigger. To push 1000 elements, the Vec grows only about 9 times. The copies add up to 4 + 8 + 16 + ... + 512, which is about 1000. So pushing `n` elements costs at most about `2n` element writes in total, a small constant per push on average. This is called **amortized** constant time. Some pushes are slow, and the average stays fast.',
        'If it grew by 1 each time instead, every push would copy everything: 1 + 2 + 3 + ... + 1000 is half a million copies.',
        'When you know the size in advance, ask for it up front with `Vec::with_capacity(n)` or `String::with_capacity(n)`. Then there is one allocation and no copying at all.',
        { mem: 'The waste has a limit. Just after a grow, half the block is empty, so a Vec uses at most about twice the memory it needs. The allocator can sometimes extend a block in place (`realloc`) when the memory after it is free, and then nothing is copied. You saw this if two lines above printed the same address.', title: 'Memory left over, and a shortcut' },
        { pg: 'Postgres faces the same problem when it builds text or arrays of unknown size. Its `StringInfo` buffer (in `src/common/stringinfo.c`) starts at 1024 bytes and doubles when it is full, like a Vec.' },
      ],
    },
    {
      type: 'task', id: 't-growth', kind: 'build', title: 'Watch capacity grow',
      file: 'p1_05c_growth.rs',
      newHere: [
        { name: '`-> Vec<usize>`', what: 'The functions return a list of capacities. `v.capacity()` gives a `usize`, so the list holds `usize` values.' },
        { name: '`Vec::with_capacity(n)`', what: 'This makes an empty Vec with room for at least `n` elements, like `String::with_capacity`.' },
        { name: '`!=`', what: '`!=` means "not equal". `v.capacity() != cap` is `true` when the capacity changed.' },
        { name: '`steps[i]` and `steps[steps.len() - 1]` in the tests', what: '`steps[i]` is the element at position `i`, counting from 0. `steps.len() - 1` is the position of the last element.' },
        { name: '`for i in 1..steps.len()` in the tests', what: 'The loop visits positions 1 up to the last one. The test compares each capacity with the one before it, at `i - 1`.' },
      ],
      blocks: [
        'Measure growth yourself. Write two functions that push the numbers `0` to `n - 1` onto a `Vec<u64>`, and return a list of every **new** capacity seen right after a push.',
        { list: [
          '`growth_steps(n)` starts from `Vec::new()`. For 20 pushes you should see something like `[4, 8, 16, 32]`.',
          '`growth_steps_reserved(n)` starts from `Vec::with_capacity(n)`. It should return an empty list, because the Vec never grows.',
        ] },
        'The tests check the pattern instead of exact numbers. Each new capacity is double the one before, and 1000 pushes grow only a few times.',
      ],
      starter: rs`
// The heap, part 3: watching a Vec grow. main is your playground.
fn main() {
    println!("from empty:    {:?}", growth_steps(100));
    println!("with capacity: {:?}", growth_steps_reserved(100));
}

// Push 0..n onto a Vec that starts empty.
// Return every new capacity, in order, each time it changes after a push.
fn growth_steps(n: u64) -> Vec<usize> {
    todo!()
}

// Same, but start with Vec::with_capacity(n).
fn growth_steps_reserved(n: u64) -> Vec<usize> {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn no_pushes_means_no_growth() {
        assert_eq!(growth_steps(0), Vec::<usize>::new(), "with 0 pushes the capacity never changes");
    }

    #[test]
    fn the_first_push_allocates() {
        let steps = growth_steps(1);
        assert_eq!(steps.len(), 1, "one push onto an empty Vec should change the capacity once, got {:?}", steps);
        assert!(steps[0] >= 1, "after the first push the capacity should be at least 1");
    }

    #[test]
    fn each_growth_doubles_the_capacity() {
        let steps = growth_steps(1000);
        assert!(steps.len() >= 2, "1000 pushes should grow the Vec several times, got {:?}", steps);
        for i in 1..steps.len() {
            assert_eq!(steps[i], steps[i - 1] * 2, "each new capacity should be double the one before: {:?}", steps);
        }
        assert!(steps[steps.len() - 1] >= 1000, "the last capacity must hold all 1000 elements: {:?}", steps);
    }

    #[test]
    fn a_thousand_pushes_grow_only_a_few_times() {
        let steps = growth_steps(1000);
        assert!(steps.len() <= 12, "doubling should need about 8 to 10 grows for 1000 pushes, got {}", steps.len());
    }

    #[test]
    fn reserving_up_front_means_no_growth() {
        assert_eq!(growth_steps_reserved(1000), Vec::<usize>::new(), "with_capacity(1000) should never need to grow for 1000 pushes");
    }
`,
      solution: rs`
// The heap, part 3: watching a Vec grow. main is your playground.
fn main() {
    println!("from empty:    {:?}", growth_steps(100));
    println!("with capacity: {:?}", growth_steps_reserved(100));
}

// Push 0..n onto a Vec that starts empty.
// Return every new capacity, in order, each time it changes after a push.
fn growth_steps(n: u64) -> Vec<usize> {
    let mut v: Vec<u64> = Vec::new();
    let mut steps = Vec::new();
    let mut cap = v.capacity();
    for i in 0..n {
        v.push(i);
        if v.capacity() != cap {
            cap = v.capacity();
            steps.push(cap);
        }
    }
    steps
}

// Same, but start with Vec::with_capacity(n).
fn growth_steps_reserved(n: u64) -> Vec<usize> {
    let mut v: Vec<u64> = Vec::with_capacity(n as usize);
    let mut steps = Vec::new();
    let mut cap = v.capacity();
    for i in 0..n {
        v.push(i);
        if v.capacity() != cap {
            cap = v.capacity();
            steps.push(cap);
        }
    }
    steps
}
`,
      why: [
        { name: '`let mut v: Vec<u64> = Vec::new();` with a type',
          what: 'This Vec has its element type written out.',
          why: '`v` is never returned, so Rust cannot learn its type from the return type. It could work it out from the pushes of `i`, a `u64`. Writing it makes the element size, 8 bytes, plain to see.' },
        { name: 'Two Vecs',
          what: '`v` is the Vec we watch. `steps` records the capacities we see.',
          why: 'Pushing into `steps` changes `steps`, and that has no effect on `v`, so the measurement does not disturb what it measures.' },
        { name: '`let mut cap = v.capacity();` before the loop',
          what: '`cap` holds the last capacity seen. After each push, a different value means the Vec has grown.',
          why: 'Recording only the changes gives a short list like `[4, 8, 16, 32]` instead of one number per push.' },
        { name: '`Vec::with_capacity(n as usize)`',
          what: '`with_capacity` takes a `usize`, and `n` is a `u64`, so `as usize` converts it.',
          why: 'On a 64-bit machine both are 8 bytes, so nothing is lost. The function takes a `u64` so it matches the values it pushes.' },
        { name: 'The same loop twice',
          what: 'The two functions differ only in how `v` starts.',
          why: 'Sharing the loop would mean passing a Vec into a function, which needs lessons 1.6 and 1.7. The note after the task comes back to this.' },
        { name: 'What the tests check',
          what: 'The tests check that each capacity doubles, with no exact numbers.',
          why: 'Rust\'s documentation does not promise how a Vec grows. Today it starts at 4 for small elements and doubles, and a future version may differ. So the tests leave the starting size open.' },
      ],
      hints: [
        'You need two Vecs: the one you push numbers onto, and the one you record capacities in.',
        'Remember the capacity before the loop in a `let mut cap`. After each push, compare `v.capacity()` with it. When they differ, record the new one and update `cap`.',
        'The example program in the section above does almost exactly this, but prints instead of recording.',
        '`Vec::with_capacity` takes a `usize`, but `n` is a `u64`. Convert with `n as usize`.',
        { code: rs`
fn growth_steps(n: u64) -> Vec<usize> {
    let mut v: Vec<u64> = Vec::new();
    let mut steps = Vec::new();
    let mut cap = v.capacity();
    for i in 0..n {
        v.push(i);
        // compare, record, update
    }
    steps
}` },
      ],
      after: [
        'The two functions are almost the same code. That is fine for now. Once you know how to pass a Vec into a function (next two lessons), you could share it.',
        { mem: 'Every number in `growth_steps(1000)` is a moment where the allocator ran, about 1000 elements were copied at most, and an old block was freed. `growth_steps_reserved` did one allocation in total.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-why-heap', q: 'Give two reasons data goes on the heap instead of the stack.', a: 'Its size is only known at run time (a frame size is fixed at compile time), or it must outlive the function that created it. A third reason is that it is too big for the stack.' },
        { id: 'r-layout', q: 'Draw a `String` holding "hi" with capacity 4. What is on the stack, and what is on the heap?', draw: true,
          a: 'Stack: three 8-byte fields, ptr, len 2, cap 4 (24 bytes). Heap: a 4-byte block holding `h`, `i` and two unused bytes. The ptr holds the address of the block.' },
        { id: 'r-grow', q: 'What happens, step by step, when you push onto a full Vec?', a: 'A new block twice as big is allocated, the old elements are copied into it, the old block is freed, the new element is written, and ptr and capacity on the stack are updated.' },
        { id: 'r-amortized', q: 'Why does doubling make pushing cheap on average, and how do you avoid growth entirely?', a: 'Grows get rarer as the Vec gets bigger, so n pushes cost at most about 2n copies in total. If you know the size, use `Vec::with_capacity(n)` (or `String::with_capacity`) to allocate once.' },
      ],
    },
  ],
};
