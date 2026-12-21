const rs = String.raw;

export default {
  goal: 'See the stack: how every function call gets a frame, why each frame\'s size is fixed before the program runs, why that makes the stack fast, and how deep recursion runs out of it.',
  sections: [
    {
      type: 'read', id: 'frames', title: 'Every call gets a frame',
      blocks: [
        'Run this. `&a` means "the address of `a`" (references get their own lesson, lesson 1.7), and `{:p}` prints an address in hex.',
        { code: rs`
fn inner() {
    let c: u64 = 3;
    println!("inner:  c = {c} at {:p}", &c);
}

fn middle() {
    let b: u64 = 2;
    println!("middle: b = {b} at {:p}", &b);
    inner();
}

fn main() {
    let a: u64 = 1;
    println!("main:   a = {a} at {:p}", &a);
    middle();
}`, run: true },
        'Each address is a little **lower** than the one before. On one run here they went `...760`, `...6f0`, `...680`, 112 bytes apart. Every function you call puts its variables right below its caller\'s.',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="The stack while inner runs: main's frame at the top with a equals 1, middle's frame below with b equals 2, inner's frame at the bottom with c equals 3. The stack pointer points at the bottom of inner's frame. Addresses go down as the stack grows">
  <text x="40" y="18" class="lbl">high addresses</text>
  <rect x="40" y="26" width="300" height="56" rx="3" class="box"/><text x="54" y="48" class="t">main</text><text x="54" y="70" class="mono">a = 1</text><text x="326" y="48" text-anchor="end" class="lbl">frame 1</text>
  <rect x="40" y="86" width="300" height="56" rx="3" class="box"/><text x="54" y="108" class="t">middle</text><text x="54" y="130" class="mono">b = 2, return address</text><text x="326" y="108" text-anchor="end" class="lbl">frame 2</text>
  <rect x="40" y="146" width="300" height="56" rx="3" class="hot"/><text x="54" y="168" class="t">inner</text><text x="54" y="190" class="mono">c = 3, return address</text><text x="326" y="168" text-anchor="end" class="lbl">running now</text>
  <rect x="40" y="206" width="300" height="30" rx="3" class="ghost"/><text x="190" y="226" text-anchor="middle" class="lbl">free stack space</text>
  <path class="arrow-o" d="M440 202 H346"/><text x="450" y="198" class="mono">stack pointer</text><text x="450" y="216" class="lbl">a CPU register</text>
  <path class="arrow" d="M380 40 V230"/><text x="390" y="140" class="lbl">grows down</text>
</svg>`, caption: 'The call stack while `inner` runs. When `inner` returns, its frame is forgotten.' },
        { terms: [
          ['stack', 'The stack is a region of the process\'s memory, used last in, first out, like a stack of plates.'],
          ['frame', 'A frame is the slice of stack that one function call uses. It holds the local variables, the arguments that do not fit in registers, and the **return address**, where to jump back to at the end.'],
          ['stack pointer', 'The stack pointer is a CPU register that holds the address of the current bottom of the stack.'],
        ] },
        { steps: [
          '`main` calls `middle`. The CPU saves the return address and moves the stack pointer down by the size of `middle`\'s frame.',
          '`middle` calls `inner`, and the same happens one frame lower.',
          '`inner` returns. The stack pointer moves back up, and the CPU jumps to the saved return address inside `middle`.',
          '`middle` returns the same way. Only `main`\'s frame is left.',
        ] },
        { mem: 'When a frame is "freed", nothing is erased. The stack pointer moves back up, and the old bytes sit there until the next call writes over them. That is why freeing stack memory costs nothing.' },
      ],
    },
    {
      type: 'read', id: 'fixed', title: 'Fixed sizes, and why the stack is fast',
      blocks: [
        'For the stack to work this way, `rustc` must know the size of every frame **before the program runs**. It does, because every local variable has a type, and every type here has a fixed size.',
        { code: rs`
fn area(width: u32, height: u32) -> u64 {
    let w: u64 = width as u64;   // 8 bytes
    let h: u64 = height as u64;  // 8 bytes
    let flag: bool = w > h;      // 1 byte
    let unit: u8 = 1;            // 1 byte
    if flag { w * h * unit as u64 } else { h * w }
}`, file: 'every local has a known size' },
        '`width as u64` converts the `u32` argument to a `u64` (lesson 1.2), so the product of two widths has room. `w > h` gives a `bool`. In `w * h * unit as u64`, Rust applies `as` before `*`, so only `unit` is converted.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="The frame of area: 8 bytes for w, 8 for h, 1 for flag, 1 for unit, some padding and the return address. Entering the function moves the stack pointer down by the frame size in one instruction">
  <text x="20" y="20" class="lbl">area's frame, laid out by the compiler</text>
  <rect x="20" y="30" width="160" height="40" rx="2" class="hot"/><text x="100" y="55" text-anchor="middle" class="mono">w: 8</text>
  <rect x="180" y="30" width="160" height="40" rx="2" class="hot"/><text x="260" y="55" text-anchor="middle" class="mono">h: 8</text>
  <rect x="340" y="30" width="30" height="40" rx="2" class="lend"/><text x="355" y="55" text-anchor="middle" class="mono">1</text>
  <rect x="370" y="30" width="30" height="40" rx="2" class="lend"/><text x="385" y="55" text-anchor="middle" class="mono">1</text>
  <rect x="400" y="30" width="80" height="40" rx="2" class="ghost"/><text x="440" y="55" text-anchor="middle" class="lbl">padding</text>
  <rect x="480" y="30" width="140" height="40" rx="2" class="box"/><text x="550" y="55" text-anchor="middle" class="lbl">return address</text>
  <text x="20" y="104" class="mono">sub sp, sp, #48</text><text x="220" y="104" class="lbl">entering area: one instruction reserves the whole frame</text>
  <text x="20" y="134" class="mono">add sp, sp, #48</text><text x="220" y="134" class="lbl">leaving area: one instruction frees it</text>
  <text x="20" y="162" class="lbl">the compiler picks the exact sizes and order, and they never change at run time</text>
</svg>`, caption: 'Reserving and freeing a frame is one subtraction and one addition on the stack pointer.' },
        'Fixed sizes are what make the stack fast:',
        { list: [
          '**Reserving is one instruction.** There is no search for free space, because the space is always right below the current frame.',
          '**Freeing is one instruction.** The pointer moves back up, and there is nothing to track or clean.',
          '**It is almost always in the cache.** The top of the stack was just used, so the CPU still has it in L1 cache, about 1 ns away (lesson 1.1).',
        ] },
        'The stack has a limit. It only holds things whose size is known at compile time, and only for as long as the function runs. The compiler cannot know the size of text typed by a user, a list that grows or a table loaded from disk. Those go on the **heap**, which is the next lesson.',
        { mem: 'Each thread gets its own stack, of a fixed size chosen when the thread starts. On macOS and Linux the main thread\'s stack is usually 8 MB. Threads Rust starts itself, including the ones that run your tests, get 2 MB by default.' },
        { pg: 'Postgres also has a stack limit for its own recursion, the `max_stack_depth` setting (2 MB by default). A deeply nested query, like thousands of `(((...)))`, is refused with `ERROR:  stack depth limit exceeded`, and the server keeps running.', title: 'Postgres checks its stack too' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-frames', q: 'While `c` runs, how many frames are on the stack?', code: rs`
fn c() -> u32 { 3 }
fn b() -> u32 { c() + 2 }
fn a() -> u32 { b() + 1 }

fn main() {
    println!("{}", a());
}`,
          choices: ['1', '3', '4'], answer: 2,
          explain: '`main` called `a`, which called `b`, which called `c`. None of them has returned yet, so there are four frames: `main`, `a`, `b`, `c`.' },
        { id: 'q-free', q: 'A function returns. What happens to its frame\'s bytes?', choices: ['They are set to zero', 'Nothing. The stack pointer moves back up and the bytes are written over later', 'The garbage collector frees them'], answer: 1,
          explain: 'Freeing a frame is one addition to the stack pointer. The old bytes stay until a later call reuses the space.' },
        { id: 'q-size', q: 'Why must the size of every local variable be known at compile time?', choices: ['So the compiler can reserve the whole frame with one stack pointer move', 'So the program uses less disk space', 'It does not need to be known'], answer: 0,
          explain: 'The frame size is baked into the machine code as a constant. Data whose size is only known at run time has to live on the heap.' },
        { id: 'q-result', q: 'What does this print?', code: rs`
fn c() -> u32 { 3 }
fn b() -> u32 { c() + 2 }
fn a() -> u32 { b() * 10 }

fn main() {
    println!("{}", a());
}`,
          choices: ['`32`', '`50`', '`23`'], answer: 1,
          explain: '`c` returns 3, `b` returns 3 + 2 = 5, `a` returns 5 x 10 = 50. Results travel back up the stack, innermost first.' },
      ],
    },
    {
      type: 'task', id: 't-trace', kind: 'build', title: 'Trace a call stack',
      file: 'p1_04a_trace.rs',
      newHere: [
        { name: 'Functions that call functions', what: '`ring_area` calls `square`, and `square` calls `times`. A call waits until the called function returns, then carries on with its result. Each waiting call keeps its frame on the stack.' },
        { name: '`square(outer) - square(inner)`', what: 'Rust runs the left call first, then the right one, then subtracts. Two calls in one line still happen one after the other.' },
        { name: '`fn answer_deepest_stack() -> u32`', what: '`answer_deepest_stack` takes no arguments and returns a `u32`. Its body is your answer as a bare number, like `7`, with no `;`.' },
        { name: '`answer_result(), ring_area(10, 4)` in the tests', what: 'The last test calls the real program and compares its answer with yours. Pressing **Run** shows you the same number.' },
      ],
      blocks: [
        'This task is done on paper first. The file contains a small program. Trace it by hand: draw the stack each time a function is called or returns.',
        { code: rs`
fn main() {
    let result = ring_area(10, 4);
    println!("{result}");
}

fn ring_area(outer: u64, inner: u64) -> u64 {
    square(outer) - square(inner)
}

fn square(side: u64) -> u64 {
    times(side, side)
}

fn times(a: u64, b: u64) -> u64 {
    a * b
}` },
        'Then put your answers in the four `answer_` functions. Each one returns a number. Count `main` as a frame.',
        { svg: `<svg viewBox="0 0 640 140" role="img" aria-label="Template for tracing: a row of stack snapshots over time, each a column of frames, with main at the top">
  <text x="20" y="18" class="lbl">draw one column per moment, with time going right</text>
  <rect x="20" y="28" width="90" height="26" rx="2" class="box"/><text x="65" y="46" text-anchor="middle" class="mono">main</text>
  <rect x="130" y="28" width="90" height="26" rx="2" class="box"/><text x="175" y="46" text-anchor="middle" class="mono">main</text>
  <rect x="130" y="56" width="90" height="26" rx="2" class="hot"/><text x="175" y="74" text-anchor="middle" class="mono">ring_area</text>
  <rect x="240" y="28" width="90" height="26" rx="2" class="box"/><text x="285" y="46" text-anchor="middle" class="mono">main</text>
  <rect x="240" y="56" width="90" height="26" rx="2" class="box"/><text x="285" y="74" text-anchor="middle" class="mono">ring_area</text>
  <rect x="240" y="84" width="90" height="26" rx="2" class="hot"/><text x="285" y="102" text-anchor="middle" class="mono">?</text>
  <text x="360" y="60" class="lbl">keep going until main is alone again</text>
</svg>`, caption: 'The first three moments. Finish the drawing yourself.' },
      ],
      starter: rs`
// Trace this program by hand, then fill in the answers below.
fn main() {
    let result = ring_area(10, 4);
    println!("{result}");

    println!("deepest stack: {} frames", answer_deepest_stack());
    println!("times is called {} times", answer_times_calls());
    println!("frames as the second square starts: {}", answer_frames_at_second_square());
    println!("result: {}", answer_result());
}

fn ring_area(outer: u64, inner: u64) -> u64 {
    square(outer) - square(inner)
}

fn square(side: u64) -> u64 {
    times(side, side)
}

fn times(a: u64, b: u64) -> u64 {
    a * b
}

// At the deepest moment, how many frames are on the stack (count main)?
fn answer_deepest_stack() -> u32 {
    todo!()
}

// How many times is times called in total?
fn answer_times_calls() -> u32 {
    todo!()
}

// Just as square(inner) starts running, how many frames are on the stack?
fn answer_frames_at_second_square() -> u32 {
    todo!()
}

// What does the program print first?
fn answer_result() -> u64 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn the_deepest_stack_has_the_right_number_of_frames() {
        assert_eq!(answer_deepest_stack(), 4, "count every function that has been called but has not returned yet, at the deepest point, including main");
    }

    #[test]
    fn times_is_called_the_right_number_of_times() {
        assert_eq!(answer_times_calls(), 2, "count each call of square, and how many times each one calls times");
    }

    #[test]
    fn the_first_square_is_gone_when_the_second_starts() {
        assert_eq!(answer_frames_at_second_square(), 3, "by the time square(inner) starts, the first square call has returned and its frame is gone");
    }

    #[test]
    fn the_result_matches_running_it() {
        assert_eq!(answer_result(), ring_area(10, 4), "the answer should be what ring_area(10, 4) returns: work it out by hand, then press Run to check");
    }
`,
      solution: rs`
// Trace this program by hand, then fill in the answers below.
fn main() {
    let result = ring_area(10, 4);
    println!("{result}");

    println!("deepest stack: {} frames", answer_deepest_stack());
    println!("times is called {} times", answer_times_calls());
    println!("frames as the second square starts: {}", answer_frames_at_second_square());
    println!("result: {}", answer_result());
}

fn ring_area(outer: u64, inner: u64) -> u64 {
    square(outer) - square(inner)
}

fn square(side: u64) -> u64 {
    times(side, side)
}

fn times(a: u64, b: u64) -> u64 {
    a * b
}

// At the deepest moment, how many frames are on the stack (count main)?
fn answer_deepest_stack() -> u32 {
    4
}

// How many times is times called in total?
fn answer_times_calls() -> u32 {
    2
}

// Just as square(inner) starts running, how many frames are on the stack?
fn answer_frames_at_second_square() -> u32 {
    3
}

// What does the program print first?
fn answer_result() -> u64 {
    84
}
`,
      why: [
        { name: '`4` frames at the deepest point',
          what: 'Inside `times`, four calls are waiting or running: `main`, `ring_area`, `square` and `times`. Each frame stays on the stack until its function returns.',
          why: 'We left the calls that `println!` makes out of the count, to keep the drawing small. A release build may also copy a tiny function like `times` into its caller, and then it gets no frame. The count here is for the plain debug build.' },
        { name: '`2` calls of `times`',
          what: '`ring_area` calls `square` twice, and each `square` calls `times` once.',
          why: 'Calls add up along every path. Counting them by hand is how you later spot code that does the same work twice.' },
        { name: '`3` frames as the second `square` starts',
          what: 'The stack holds `main`, `ring_area` and the new `square`. The first `square` and its `times` have already returned.',
          why: 'A returned frame is gone, even though its bytes are still in memory until a new frame writes over them.' },
        { name: '`84`',
          what: '`square(10)` is 100, `square(4)` is 16, and 100 - 16 is 84.',
          why: 'The results travel back up the stack: `times` hands its product to `square`, and `square` hands it to `ring_area`.' },
        { name: 'Answers as functions',
          what: 'Each answer is a tiny function that returns a number.',
          why: 'A test can only check code, so the course turned each paper answer into a function. `u32` fits the counts, and `u64` matches the type `ring_area` returns, so the last test can compare the two.' },
      ],
      hints: [
        'Draw `main` alone. Then add one box each time a function is called, and cross the bottom box out each time one returns. Every question is answered by your drawing.',
        '`ring_area` calls `square` twice, one after the other. The first `square` (and its `times`) must return before the second can start.',
        'The deepest moment is inside `times`. Which functions are waiting above it at that moment?',
        'For the result: `square(10)` is 100 and `square(4)` is 16. If in doubt about any answer, add `println!` lines inside the functions and press Run.',
      ],
      after: [
        'A debugger shows this same drawing and calls it the **backtrace**. When a Rust program panics, `RUST_BACKTRACE=1` prints the frames that were on the stack at that moment, innermost first.',
      ],
    },
    {
      type: 'read', id: 'recursion', title: 'Recursion, and running out of stack',
      blocks: [
        'A function may call itself, and that is called **recursion**. It works because each call gets its own frame, with its own copy of the arguments.',
        { code: rs`
fn factorial(n: u64) -> u64 {
    if n == 0 {
        1
    } else {
        n * factorial(n - 1)
    }
}

fn main() {
    println!("3! = {}", factorial(3));
    println!("20! = {}", factorial(20));
}`, run: true },
        '`n!` (said "n factorial") is the maths name for 1 x 2 x ... x n, so `3!` is 6. In the code, `factorial` calls `factorial` again with `n - 1`, until `n` reaches 0.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="factorial(3) calls factorial(2), which calls factorial(1), which calls factorial(0). Four frames stack up, each with its own n. Then the answers come back up: 1, 1, 2, 6">
  <rect x="40" y="20" width="220" height="38" rx="3" class="box"/><text x="54" y="44" class="mono">main</text>
  <rect x="40" y="62" width="220" height="38" rx="3" class="box"/><text x="54" y="86" class="mono">factorial  n = 3</text>
  <rect x="40" y="104" width="220" height="38" rx="3" class="box"/><text x="54" y="128" class="mono">factorial  n = 2</text>
  <rect x="40" y="146" width="220" height="38" rx="3" class="box"/><text x="54" y="170" class="mono">factorial  n = 1</text>
  <rect x="40" y="188" width="220" height="38" rx="3" class="hot"/><text x="54" y="212" class="mono">factorial  n = 0</text>
  <path class="arrow-b" d="M300 207 V165"/><text x="312" y="190" class="lbl blue">returns 1</text>
  <path class="arrow-b" d="M300 165 V123"/><text x="312" y="148" class="lbl blue">1 x 1 = 1</text>
  <path class="arrow-b" d="M300 123 V81"/><text x="312" y="106" class="lbl blue">2 x 1 = 2</text>
  <path class="arrow-b" d="M300 81 V39"/><text x="312" y="64" class="lbl blue">3 x 2 = 6</text>
  <text x="450" y="110" class="lbl">four copies of n, one per frame</text>
  <text x="450" y="128" class="lbl">the n == 0 case stops the descent</text>
</svg>`, caption: 'The stack grows one frame per call until the base case, then unwinds with the answers.' },
        'Every recursive function needs a **base case** (an input where it answers without calling itself, like `n == 0` above). Without one, it never stops.',
        'Even with a base case, a deep recursion needs one frame per level. A million levels at 100 bytes each is 100 MB, much more than an 8 MB stack.',
        { code: rs`
fn depth(n: u64) -> u64 {
    if n == 0 { 0 } else { 1 + depth(n - 1) }
}

fn main() {
    println!("{}", depth(1_000));        // fine: 1000 frames
    println!("{}", depth(100_000_000));  // 100 million frames
}` },
        { terminal: `1000

thread 'main' has overflowed its stack
fatal runtime error: stack overflow, aborting` },
        'That is a **stack overflow**. Below the stack the OS keeps a **guard page**, memory marked as forbidden. When the stack pointer walks into it, the CPU raises a fault and the OS stops the process. You cannot catch it the way you can catch a panic. The process is aborted.',
        { mem: 'The guard page makes this safe. Without it, a runaway stack would quietly write over whatever memory sits below it. C programs can have that bug, and Rust promises yours will not.' },
      ],
    },
    {
      type: 'task', id: 't-recursion', kind: 'build', title: 'Write a recursive function',
      file: 'p1_04b_recursion.rs',
      newHere: [
        { name: 'A function that calls itself', what: 'A function that calls itself is recursive, as in the reading above. Each call gets its own frame with its own copy of the arguments.' },
        { name: '`exp: u32` next to `base: u64`', what: 'The two arguments have different types. The base can be large, and the exponent is a small count.' },
        { name: '`n % 10` and `n / 10`', what: 'For 8192, `n % 10` is 2, the last digit, and `n / 10` is 819, the number without its last digit. `%` gives the remainder (lesson 1.3).' },
        { name: 'Base case', what: 'The base case is the input where the function answers directly, without calling itself. The table above gives it for each function.' },
      ],
      blocks: [
        'Write each function by calling itself on a smaller input. For each one, first decide the base case, then how one step shrinks the problem.',
        { table: { head: ['Function', 'Base case', 'Smaller problem'], rows: [
          ['`power(base, exp)`', '`exp == 0` gives 1', '`base` times `power(base, exp - 1)`'],
          ['`sum_digits(n)`', '`n < 10` gives the digit itself', 'last digit `n % 10`, plus the digits of `n / 10`'],
          ['`count_halvings(n)`', '`n <= 1` gives 0', 'one halving, plus the halvings of `n / 2`'],
        ] } },
        { note: 'Use recursion here, even though loops would work. The tests cannot tell the difference, and the next task builds on these functions.' },
      ],
      starter: rs`
fn main() {
    println!("2 to the 10 is {}", power(2, 10));
    println!("the digits of 8192 add up to {}", sum_digits(8192));
    println!("8192 halves {} times to reach 1", count_halvings(8192));
}

// base multiplied by itself exp times. power(x, 0) is 1.
fn power(base: u64, exp: u32) -> u64 {
    todo!()
}

// The sum of the decimal digits of n. sum_digits(8192) is 8 + 1 + 9 + 2 = 20.
fn sum_digits(n: u64) -> u64 {
    todo!()
}

// How many times can you halve n (rounding down) before it is 1 or less?
fn count_halvings(n: u64) -> u32 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn powers_of_two() {
        assert_eq!(power(2, 10), 1024, "2 to the 10 should be 1024");
        assert_eq!(power(2, 13), 8192, "2 to the 13 should be 8192");
    }

    #[test]
    fn anything_to_the_zero_is_one() {
        assert_eq!(power(7, 0), 1, "power(7, 0) should be 1");
    }

    #[test]
    fn powers_of_ten() {
        assert_eq!(power(10, 3), 1000, "power(10, 3) should be 1000");
    }

    #[test]
    fn digit_sums() {
        assert_eq!(sum_digits(8192), 20, "8 + 1 + 9 + 2 should be 20");
        assert_eq!(sum_digits(7), 7, "a single digit is its own sum");
        assert_eq!(sum_digits(0), 0, "sum_digits(0) should be 0");
        assert_eq!(sum_digits(1_000_001), 2, "1 + 0 + ... + 1 should be 2");
    }

    #[test]
    fn halvings() {
        assert_eq!(count_halvings(1), 0, "1 needs no halving");
        assert_eq!(count_halvings(8), 3, "8, 4, 2, 1 is 3 halvings");
        assert_eq!(count_halvings(8192), 13, "8192 halves 13 times to reach 1");
        assert_eq!(count_halvings(10), 3, "10, 5, 2, 1 is 3 halvings");
    }
`,
      solution: rs`
fn main() {
    println!("2 to the 10 is {}", power(2, 10));
    println!("the digits of 8192 add up to {}", sum_digits(8192));
    println!("8192 halves {} times to reach 1", count_halvings(8192));
}

// base multiplied by itself exp times. power(x, 0) is 1.
fn power(base: u64, exp: u32) -> u64 {
    if exp == 0 {
        1
    } else {
        base * power(base, exp - 1)
    }
}

// The sum of the decimal digits of n. sum_digits(8192) is 8 + 1 + 9 + 2 = 20.
fn sum_digits(n: u64) -> u64 {
    if n < 10 {
        n
    } else {
        n % 10 + sum_digits(n / 10)
    }
}

// How many times can you halve n (rounding down) before it is 1 or less?
fn count_halvings(n: u64) -> u32 {
    if n <= 1 {
        0
    } else {
        1 + count_halvings(n / 2)
    }
}
`,
      why: [
        { name: '`if exp == 0 { 1 } else { base * power(base, exp - 1) }`',
          what: 'Anything to the power 0 is 1. Otherwise multiply `base` once and let a smaller call do the rest.',
          why: 'It follows the maths definition line by line, which makes it easy to check. `exp - 1` is safe because the `else` branch only runs when `exp` is at least 1.' },
        { name: '`exp: u32`',
          what: 'The exponent is a `u32`, while the base and the result are `u64`.',
          why: 'We matched Rust\'s own `base.pow(exp)` method, which also takes a `u32` exponent. With a base of 2 or more, an exponent of 64 already overflows a `u64`, so a bigger exponent type would add nothing. `power(10, 20)` already overflows and panics.' },
        { name: '`sum_digits`: base case `n < 10`',
          what: 'A number below 10 is a single digit, so it is its own sum.',
          why: 'This one check also covers 0. A base case of `n == 0` giving 0 works too, and adds one extra call per number.' },
        { name: '`count_halvings`: base case `n <= 1`',
          what: 'At 1 or 0 there is nothing left to halve, so the answer is 0.',
          why: 'Testing `n <= 1` instead of `n == 1` also stops at 0. Otherwise `count_halvings(0)` would call itself on 0 forever and overflow the stack. Rust also has `n.ilog2()` for this, which panics on 0.' },
        { name: 'All three use recursion',
          what: 'All three could be loops.',
          why: 'The task is practice for recursion. These three stay shallow: `power` goes as deep as the exponent, and the other two lose a digit or half the number each call.' },
      ],
      hints: [
        'Every function has the same shape as `factorial` in the reading: `if base_case { answer } else { one step combined with a call on a smaller input }`.',
        'The table gives the base case and the smaller problem for each function. Turn each row into an `if ... else`.',
        '`n % 10` is the last digit of `n`. `n / 10` is `n` with its last digit removed.',
        { code: rs`
fn power(base: u64, exp: u32) -> u64 {
    if exp == 0 {
        1
    } else {
        base * power(base, exp - 1)
    }
}

fn count_halvings(n: u64) -> u32 {
    if n <= 1 { ... } else { ... }
}` },
      ],
      after: [
        'How deep did these go? `power(2, 13)` uses 14 frames, `count_halvings(8192)` 14. Recursion that halves its input stays shallow even for huge inputs. For the same reason, the B-tree you will build later is only a few levels deep for millions of rows.',
      ],
    },
    {
      type: 'task', id: 't-loop', kind: 'build', title: 'Turn recursion into a loop',
      file: 'p1_04c_loop.rs',
      newHere: [
        { name: '`if n < 2 { n as u64 } else { ... }` on one line', what: 'This `if` expression fits on one line. `n` is a `u32`, and `as u64` converts it so both branches give a `u64` (lesson 1.2).' },
        { name: '`2^n` in a comment', what: 'Comments often write "2 to the power n" as `2^n`. In Rust code, `^` means something else (bitwise exclusive or), so this only works in comments.' },
        { name: 'Fibonacci numbers', what: 'The Fibonacci numbers are 0, 1, 1, 2, 3, 5, 8 and so on, where each is the sum of the two before it. The note above has the details.' },
        { name: '`for _ in 0..n`', what: '`for _ in 0..n` runs exactly `n` times. The `_` in place of a name means the body does not use the loop counter.' },
        { name: '`for n in 0..=50` inside a test', what: 'A test can loop like any function. This one checks 51 inputs in one test.' },
        { name: '`{n}` in the test messages', what: '`assert_eq!` messages use the same placeholders as `println!`. A failure message names the exact input that broke.' },
      ],
      blocks: [
        'The file has two recursive functions that give correct answers and do not scale. `sum_to_rec(10_000_000)` overflows the stack. `fib_rec(90)` would take thousands of years, because each call makes two more calls.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Recursive fib(5) calls fib(4) and fib(3); fib(4) calls fib(3) and fib(2) again; the same values are computed many times. The loop version walks forward keeping only two numbers">
  <text x="20" y="18" class="lbl">fib_rec(5): the same work again and again</text>
  <rect x="120" y="26" width="70" height="24" rx="2" class="box"/><text x="155" y="43" text-anchor="middle" class="mono">f(5)</text>
  <rect x="50" y="66" width="70" height="24" rx="2" class="box"/><text x="85" y="83" text-anchor="middle" class="mono">f(4)</text>
  <rect x="190" y="66" width="70" height="24" rx="2" class="err"/><text x="225" y="83" text-anchor="middle" class="mono">f(3)</text>
  <rect x="10" y="106" width="70" height="24" rx="2" class="err"/><text x="45" y="123" text-anchor="middle" class="mono">f(3)</text>
  <rect x="90" y="106" width="70" height="24" rx="2" class="box"/><text x="125" y="123" text-anchor="middle" class="mono">f(2)</text>
  <rect x="170" y="106" width="70" height="24" rx="2" class="box"/><text x="205" y="123" text-anchor="middle" class="mono">f(2)</text>
  <rect x="250" y="106" width="70" height="24" rx="2" class="box"/><text x="285" y="123" text-anchor="middle" class="mono">f(1)</text>
  <path class="arrow" d="M140 50 L95 64"/><path class="arrow" d="M170 50 L215 64"/>
  <path class="arrow" d="M75 90 L50 104"/><path class="arrow" d="M95 90 L120 104"/>
  <path class="arrow" d="M215 90 L205 104"/><path class="arrow" d="M235 90 L280 104"/>
  <text x="20" y="155" class="lbl">and so on: about 2 to the n calls</text>
  <text x="380" y="18" class="lbl">fib_loop: walk forward</text>
  <text x="380" y="50" class="mono">prev  cur</text>
  <text x="380" y="74" class="mono">  0    1</text>
  <text x="380" y="96" class="mono">  1    1</text>
  <text x="380" y="118" class="mono">  1    2</text>
  <text x="380" y="140" class="mono">  2    3   ...</text>
  <text x="380" y="162" class="lbl">two variables, n steps, one frame</text>
</svg>`, caption: 'The loop keeps only what it needs for the next step, in one frame.' },
        'Write `sum_to_loop` and `fib_loop`. They give the same answers and use one frame, however big `n` is. The tests run them on inputs the recursive versions cannot handle.',
        { note: 'The Fibonacci numbers are 0, 1, 1, 2, 3, 5, 8, 13 and so on. Each is the sum of the two before. `fib(0)` is 0 and `fib(1)` is 1.' },
      ],
      starter: rs`
fn main() {
    // the recursive versions are fine for small inputs
    println!("sum_to_rec(100) = {}", sum_to_rec(100));
    println!("fib_rec(20) = {}", fib_rec(20));

    println!("sum_to_loop(10_000_000) = {}", sum_to_loop(10_000_000));
    println!("fib_loop(90) = {}", fib_loop(90));
}

// 1 + 2 + ... + n, recursively. One frame per number: overflows for big n.
fn sum_to_rec(n: u64) -> u64 {
    if n == 0 { 0 } else { n + sum_to_rec(n - 1) }
}

// The nth Fibonacci number, recursively. About 2^n calls: hopeless for big n.
fn fib_rec(n: u32) -> u64 {
    if n < 2 { n as u64 } else { fib_rec(n - 1) + fib_rec(n - 2) }
}

// Same answer as sum_to_rec, with a loop.
fn sum_to_loop(n: u64) -> u64 {
    todo!()
}

// Same answer as fib_rec, with a loop.
fn fib_loop(n: u32) -> u64 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn sum_matches_the_recursive_version_on_small_inputs() {
        for n in 0..=50 {
            assert_eq!(sum_to_loop(n), sum_to_rec(n), "sum_to_loop({n}) should equal sum_to_rec({n})");
        }
    }

    #[test]
    fn sum_handles_ten_million_without_overflowing_the_stack() {
        assert_eq!(sum_to_loop(10_000_000), 50_000_005_000_000, "sum_to_loop(10_000_000) should be 50000005000000");
    }

    #[test]
    fn fib_matches_the_recursive_version_on_small_inputs() {
        for n in 0..=20 {
            assert_eq!(fib_loop(n), fib_rec(n), "fib_loop({n}) should equal fib_rec({n})");
        }
    }

    #[test]
    fn fib_of_90_is_fast() {
        assert_eq!(fib_loop(90), 2_880_067_194_370_816_120, "fib_loop(90) should be 2880067194370816120");
    }
`,
      solution: rs`
fn main() {
    // the recursive versions are fine for small inputs
    println!("sum_to_rec(100) = {}", sum_to_rec(100));
    println!("fib_rec(20) = {}", fib_rec(20));

    println!("sum_to_loop(10_000_000) = {}", sum_to_loop(10_000_000));
    println!("fib_loop(90) = {}", fib_loop(90));
}

// 1 + 2 + ... + n, recursively. One frame per number: overflows for big n.
fn sum_to_rec(n: u64) -> u64 {
    if n == 0 { 0 } else { n + sum_to_rec(n - 1) }
}

// The nth Fibonacci number, recursively. About 2^n calls: hopeless for big n.
fn fib_rec(n: u32) -> u64 {
    if n < 2 { n as u64 } else { fib_rec(n - 1) + fib_rec(n - 2) }
}

// Same answer as sum_to_rec, with a loop.
fn sum_to_loop(n: u64) -> u64 {
    let mut sum = 0;
    for i in 1..=n {
        sum += i;
    }
    sum
}

// Same answer as fib_rec, with a loop.
fn fib_loop(n: u32) -> u64 {
    let mut prev = 0;
    let mut cur = 1;
    for _ in 0..n {
        let next = prev + cur;
        prev = cur;
        cur = next;
    }
    prev
}
`,
      why: [
        { name: '`sum_to_loop` with `for i in 1..=n`',
          what: '`sum_to_loop` is the same code as `sum_to` in lesson 1.3. One variable holds the running total.',
          why: 'The recursive version keeps each number waiting in its own frame until the end. The loop adds each number at once, so it needs one frame for any `n`.' },
        { name: '`fib_loop` keeps two numbers',
          what: '`prev` and `cur` hold two neighbours in the list. Each round moves both one place forward.',
          why: 'Each Fibonacci number needs only the two before it, so the loop keeps those two and forgets the rest, in `n` steps. The recursive version recomputes the same numbers again and again, about 2 to the power `n` calls.' },
        { name: '`let next = prev + cur;` before the two assignments',
          what: 'The new sum is saved first. Then `prev` takes the old `cur`, and `cur` takes the sum.',
          why: 'Assignments happen one after the other, so writing `prev = cur;` first would lose the old `prev` before you add it. Rust also lets you assign both at once, which some people find clearer. The brackets group two values into a **tuple**, a small fixed group of values.',
          blocks: [{ code: rs`
(prev, cur) = (cur, prev + cur);` }] },
        { name: '`fib_loop` returns `prev`',
          what: 'After `n` rounds, `prev` holds fib(n) and `cur` holds fib(n + 1).',
          why: 'For `n = 0` the loop never runs, and `prev` is 0, which is fib(0). The cost is that `cur` runs one number ahead, so `n = 93` needs fib(94), which overflows a `u64`. The tests stop at 90.' },
        { name: '`n: u32` in, `u64` out',
          what: 'The position in the list is small, and the Fibonacci number at that position grows fast.',
          why: 'fib(90) is about 2.9 billion billion, so the result needs a `u64`. We kept the argument types the recursive versions already had, so the tests can compare the two.' },
      ],
      hints: [
        'The recursion keeps its "work so far" spread across many frames. A loop keeps it in a `let mut` variable instead.',
        '`sum_to_loop` is the same as `sum_to` from the last lesson.',
        'For `fib_loop`, keep two variables, the previous number and the current one, starting at 0 and 1. In each step, the new current is their sum, and the old current becomes the previous.',
        'Run the steps by hand for `n = 3`: after 0, 1, 2, 3 steps, which variable holds fib(n)? `for _ in 0..n` repeats exactly `n` times (the `_` means "I do not need the counter").',
        { code: rs`
fn fib_loop(n: u32) -> u64 {
    let mut prev = 0;
    let mut cur = 1;
    for _ in 0..n {
        let next = prev + cur;
        ...
    }
    prev
}` },
      ],
      after: [
        'Recursion reads well for problems that branch and stay shallow (trees, which you will build later). For a long straight line of steps, use a loop. Rust does not promise to turn recursion into a loop for you.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-frames', q: 'Draw the stack while `inner` runs, if `main` calls `middle` and `middle` calls `inner`. Mark the stack pointer and which way the stack grows.', draw: true,
          a: 'Three frames: `main` at the top (high address), `middle` below it, `inner` at the bottom. The stack pointer register points at the bottom of `inner`\'s frame. The stack grows toward lower addresses.' },
        { id: 'r-frame-contents', q: 'What is in a frame?', a: 'The function\'s local variables, arguments that did not fit in registers, and the return address (where to jump back to in the caller).' },
        { id: 'r-fast', q: 'Give three reasons the stack is fast.', a: 'Reserving a frame is one instruction (move the stack pointer down). Freeing it is one instruction (move it back up). The top of the stack is almost always in the CPU cache. This only works because every frame\'s size is known at compile time.' },
        { id: 'r-overflow', q: 'What is a stack overflow, and how do you avoid one?', a: 'Each call adds a frame. Too many nested calls (deep recursion) use up the stack (often 8 MB, 2 MB for spawned threads). The stack pointer hits the guard page and the process is aborted. Avoid it by using a loop for long chains of steps and keeping recursion for shallow problems.' },
      ],
    },
  ],
};
