const rs = String.raw;

export default {
  goal: 'Picture what your computer does with a program: the CPU, registers, memory and disk, how source becomes machine code, what a process is, and why Rust exists.',
  sections: [
    {
      type: 'read', id: 'parts', title: 'Three places data can live',
      blocks: [
        'A program spends its time fetching data, computing with it and putting the result somewhere. How fast that goes depends on where the data lives.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="The CPU holds registers and caches. It talks to RAM over a short path, and to the disk through the operating system over a much longer path">
  <rect x="10" y="20" width="200" height="180" rx="3" class="frame"/>
  <text x="24" y="42" class="t">CPU</text>
  <rect x="24" y="56" width="172" height="40" rx="3" class="hot"/><text x="110" y="74" text-anchor="middle" class="t">registers</text><text x="110" y="89" text-anchor="middle" class="lbl">about 16 slots of 8 bytes</text>
  <rect x="24" y="106" width="172" height="40" rx="3" class="box"/><text x="110" y="124" text-anchor="middle" class="t">caches L1, L2, L3</text><text x="110" y="139" text-anchor="middle" class="lbl">kilobytes to megabytes</text>
  <text x="110" y="180" text-anchor="middle" class="lbl">does the arithmetic</text>
  <rect x="270" y="60" width="160" height="70" rx="3" class="box"/><text x="350" y="88" text-anchor="middle" class="t">RAM (memory)</text><text x="350" y="108" text-anchor="middle" class="lbl">gigabytes, gone at power off</text>
  <rect x="490" y="60" width="140" height="70" rx="3" class="box"/><text x="560" y="88" text-anchor="middle" class="t">disk (SSD)</text><text x="560" y="108" text-anchor="middle" class="lbl">terabytes, kept</text>
  <path class="arrow" d="M210 95 H268"/><path class="arrow" d="M268 105 H212"/>
  <path class="arrow" d="M430 95 H488"/><path class="arrow" d="M488 105 H432"/>
  <text x="240" y="85" text-anchor="middle" class="lbl">~100 ns</text>
  <text x="460" y="85" text-anchor="middle" class="lbl">~100 000 ns</text>
</svg>`, caption: 'Storage closer to the CPU is faster and smaller. Only the disk keeps its data through a power cut.' },
        { terms: [
          ['CPU', 'The CPU is the processor. It runs instructions such as add these two numbers, load from that address, or jump there.'],
          ['register', 'A register is a tiny slot inside the CPU that holds one value (8 bytes on a 64-bit CPU). The CPU can only compute on values in registers.'],
          ['cache', 'The cache is small fast memory inside the CPU. It keeps copies of recently used RAM, so the next read is quick.'],
          ['RAM', 'RAM is main memory, billions of numbered bytes. Each number is an **address**. RAM is fast, and a reboot empties it.'],
          ['disk', 'A disk keeps data with the power off. An SSD is fast for a disk, and still a thousand times slower than RAM.'],
        ] },
        { h: 'How far apart the speeds are' },
        'The numbers are so far apart that they are hard to feel. Pretend one nanosecond (a billionth of a second) lasts one whole second.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Bar chart of latency on a log scale: register 0.3 ns, L1 cache 1 ns, RAM 100 ns, SSD read 100 microseconds, spinning disk 10 milliseconds">
  <text x="10" y="18" class="lbl">each step right is 10 times slower</text>
  <text x="10" y="50" class="mono">register</text><rect x="120" y="38" width="10" height="18" class="hot"/><text x="140" y="52" class="lbl">0.3 ns  (a heartbeat)</text>
  <text x="10" y="85" class="mono">L1 cache</text><rect x="120" y="73" width="40" height="18" class="box"/><text x="170" y="87" class="lbl">1 ns  (1 second)</text>
  <text x="10" y="120" class="mono">RAM</text><rect x="120" y="108" width="120" height="18" class="box"/><text x="250" y="122" class="lbl">100 ns  (under 2 minutes)</text>
  <text x="10" y="155" class="mono">SSD read</text><rect x="120" y="143" width="240" height="18" class="lend"/><text x="370" y="157" class="lbl">100 000 ns  (about a day)</text>
  <text x="10" y="190" class="mono">hard disk</text><rect x="120" y="178" width="320" height="18" class="err"/><text x="450" y="192" class="lbl">10 000 000 ns  (about 4 months)</text>
  <text x="10" y="220" class="lbl">in brackets: the same wait if 1 ns were 1 second</text>
</svg>`, caption: 'A trip to the SSD costs as much as about a thousand trips to RAM.' },
        { mem: 'This ladder is the reason databases are built the way they are. Postgres reads the disk in big 8 KB pages and keeps hot pages in RAM (its buffer pool), because every disk read it avoids saves the time of thousands of RAM reads. You will build both in minipg.' },
        'You can do this arithmetic in Rust. Run it and change the numbers.',
        { code: rs`
fn main() {
    let ram_ns = 100;
    let ssd_ns = 100_000;
    println!("one SSD read costs as much as {} RAM reads", ssd_ns / ram_ns);
}`, run: true },
        { note: '`let` gives a value a name. `100_000` is the same number as `100000`, and the `_` only makes it easier to read. `/` divides one number by another. `println!` fills several `{}` placeholders in order with the values after the text. Variables get their own lesson soon (lesson 1.3).' },
      ],
    },
    {
      type: 'read', id: 'machine', title: 'From source to machine code',
      blocks: [
        'The CPU runs machine code. Each instruction is a number a few bytes long, and it does one small thing. Here is a Rust function and roughly what `rustc` turns it into for an x86-64 CPU.',
        { code: rs`
fn add(a: i64, b: i64) -> i64 {
    a + b
}` },
        { code: rs`
add:
    lea  rax, [rdi + rsi]   ; rax = a + b  (a arrived in rdi, b in rsi)
    ret                     ; jump back to whoever called add` },
        { terms: [
          ['`a: i64, b: i64`', 'The function takes two inputs, called **arguments** or **parameters**. Each one has a name and a type after the colon.'],
          ['`i64`', 'An `i64` is a whole number stored in 64 bits (8 bytes), and it can be negative. Lesson 1.2 covers all the number types.'],
          ['`-> i64`', 'The function gives back an `i64`. The body `a + b` has no `;`, so its value is what the function returns (lesson 0.2).'],
          ['`;` in the assembly', 'In assembly, `;` starts a comment, like `//` in Rust.'],
        ] },
        'The function becomes two instructions. The arguments arrive in registers, and the answer leaves in the register `rax`. This text form is called **assembly**. The CPU reads the encoded bytes, like `48 8d 04 37 c3`.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="rustc reads main.rs, checks it, and writes machine code into a binary file. The OS loads the binary into RAM and the CPU runs its instructions one by one, moving values between RAM and registers">
  <rect x="10" y="20" width="110" height="46" rx="3" class="box"/><text x="65" y="40" text-anchor="middle" class="mono">main.rs</text><text x="65" y="57" text-anchor="middle" class="lbl">text</text>
  <rect x="160" y="20" width="110" height="46" rx="3" class="hot"/><text x="215" y="40" text-anchor="middle" class="t">rustc</text><text x="215" y="57" text-anchor="middle" class="lbl">check, translate</text>
  <rect x="310" y="20" width="130" height="46" rx="3" class="box"/><text x="375" y="40" text-anchor="middle" class="mono">main</text><text x="375" y="57" text-anchor="middle" class="lbl">binary on disk</text>
  <path class="arrow" d="M120 43 H158"/><path class="arrow" d="M270 43 H308"/>
  <path class="arrow" d="M375 66 V110"/><text x="385" y="92" class="lbl">the OS loads it</text>
  <rect x="290" y="112" width="170" height="74" rx="3" class="frame"/><text x="300" y="130" class="lbl">RAM</text>
  <text x="300" y="150" class="mono">48 8d 04 37 c3 ...</text><text x="300" y="172" class="lbl">instructions and data</text>
  <rect x="520" y="112" width="110" height="74" rx="3" class="ok"/><text x="575" y="140" text-anchor="middle" class="t">CPU</text><text x="575" y="160" text-anchor="middle" class="lbl">fetch, decode,</text><text x="575" y="174" text-anchor="middle" class="lbl">execute</text>
  <path class="arrow" d="M460 140 H518"/><path class="arrow" d="M518 160 H462"/>
</svg>`, caption: 'You compile once and run the binary as often as you like. It runs on machines without Rust installed.' },
        'This is called **ahead-of-time compilation**. Python and JavaScript work differently: another program (an interpreter or a virtual machine) reads your code while it runs, which costs time on every run.',
        { mem: 'Rust does its checking at compile time. The checks you will meet (types, ownership, borrowing) all happen inside `rustc`. Once the binary exists, nothing checks it while it runs. It is plain instructions, as fast as C.' },
        { deep: [
          'The CPU has a special register called the **instruction pointer**. It holds the address of the next instruction. The CPU repeats one loop forever. It fetches the bytes at that address, decodes them, executes them and moves the pointer on. A jump (like `ret`, or an `if`) writes a new address into the pointer.',
          'Different CPUs speak different machine code. An Apple M-series Mac uses ARM64, most PCs use x86-64. So you compile for a target, and the same Rust source becomes different bytes for each one.',
        ], title: 'The fetch, decode, execute loop' },
      ],
    },
    {
      type: 'read', id: 'process', title: 'Processes, and why Rust',
      blocks: [
        'When you run a binary, the operating system (macOS, Linux) creates a **process** (a running program with its own private memory). Two processes cannot read each other\'s memory, so a crash in one does not break the other.',
        { svg: `<svg viewBox="0 0 640 210" role="img" aria-label="A process's memory: the code at the bottom, then global data, then the heap growing up, free space, and the stack growing down from the top. The operating system sits outside and handles files and the screen">
  <text x="20" y="18" class="lbl">one process's memory (addresses go up)</text>
  <rect x="20" y="28" width="260" height="30" rx="3" class="hot"/><text x="32" y="48" class="t">stack</text><text x="270" y="48" text-anchor="end" class="lbl">grows down</text>
  <rect x="20" y="58" width="260" height="50" rx="3" class="ghost"/><text x="150" y="88" text-anchor="middle" class="lbl">free</text>
  <rect x="20" y="108" width="260" height="30" rx="3" class="lend"/><text x="32" y="128" class="t">heap</text><text x="270" y="128" text-anchor="end" class="lbl">grows up</text>
  <rect x="20" y="138" width="260" height="26" rx="3" class="box"/><text x="32" y="156" class="t">data</text><text x="270" y="156" text-anchor="end" class="lbl">constants, text</text>
  <rect x="20" y="164" width="260" height="26" rx="3" class="box"/><text x="32" y="182" class="t">code</text><text x="270" y="182" text-anchor="end" class="lbl">machine code</text>
  <rect x="400" y="60" width="220" height="80" rx="3" class="ok"/><text x="510" y="92" text-anchor="middle" class="t">operating system</text><text x="510" y="112" text-anchor="middle" class="lbl">files, network, screen</text>
  <path class="arrow" d="M280 100 H398"/><text x="340" y="92" text-anchor="middle" class="lbl">asks</text>
</svg>`, caption: 'The stack and the heap get a lesson each (lessons 1.4 and 1.5). For now, think of them as two different places for a program\'s data.' },
        'A process cannot touch the disk or the screen itself. It asks the OS with a **system call**: "open this file", "write these bytes to the terminal". `println!` ends with one of those.',
        { h: 'Why Rust' },
        'Most bugs that crash programs or let attackers in are memory bugs: reading memory after it was freed, writing past the end of a buffer, two threads changing the same thing at once. C and C++ let you write all of them.',
        { table: { head: ['Language', 'Who frees memory', 'Cost'], rows: [
          ['C, C++', 'you, by hand', 'fast, but memory bugs are easy'],
          ['Java, Go, Python', 'a garbage collector, while the program runs', 'safe, but pauses and extra memory'],
          ['Rust', 'the compiler decides, before the program runs', 'safe and fast, but the compiler is strict'],
        ] } },
        'A **garbage collector** is a helper that runs alongside your program, finds memory nobody uses any more, and frees it. Rust has none. Instead `rustc` works out at compile time exactly when each value can be freed, and refuses programs where that is unclear.',
        { philosophy: 'When `rustc` rejects your code, the error usually points at a real memory problem. Fixing it now is easier than debugging it at 3 a.m., so read the error as advice. In a database, one stray write can corrupt data on disk, and that is why we want a strict compiler.', title: 'Why a strict compiler helps' },
        { note: 'Postgres itself is written in C. Its authors are careful, and the code has decades of testing behind it. minipg gets the same low-level control with the compiler doing much of that checking for us.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-fastest', q: 'Which of these does the CPU read fastest?', choices: ['A value in RAM', 'A value in a register', 'A value on the SSD'], answer: 1,
          explain: 'Registers are inside the CPU itself, under a nanosecond away. RAM is about 100 ns away, the SSD about 100 000 ns.' },
        { id: 'q-ratio', q: 'What does this print?', wrap: true, code: rs`
let ram_ns = 100;
let ssd_ns = 100_000;
println!("{}", ssd_ns / ram_ns);`,
          choices: ['`10`', '`100`', '`1000`'], answer: 2,
          explain: '100 000 divided by 100 is 1000. The `_` in `100_000` is only there to help you read the number.' },
        { id: 'q-reboot', q: 'You restart the computer. What survives?', choices: ['What was in RAM', 'What was on the disk', 'What was in the registers'], answer: 1,
          explain: 'RAM, caches and registers all lose their contents without power. Only the disk keeps data, which is why a database must write to disk before it says "saved".' },
        { id: 'q-gc', q: 'How does Rust free memory?', choices: ['A garbage collector finds unused memory while the program runs', 'You call free by hand, like in C', 'The compiler works out where each value is freed, before the program runs'], answer: 2,
          explain: 'Rust has no garbage collector. `rustc` decides at compile time when each value is freed and inserts that code itself.' },
      ],
    },
    {
      type: 'task', id: 't-fix', kind: 'build', title: 'Fix a program that does not compile',
      file: 'p1_01a_fix.rs',
      newHere: [
        { name: '`fn slowdown(slow_ns: u64, fast_ns: u64) -> u64`', what: '`slowdown` takes two arguments. Each has a name, a colon and a type, and commas separate them. Calling `slowdown(100, 1)` gives `slow_ns` 100 and `fast_ns` 1, in that order.' },
        { name: '`u64`', what: '`u64` is a whole number type that uses 64 bits, or 8 bytes. The `u` means unsigned, so it is zero or more and never negative. It holds values up to about 18 billion billion, and lesson 1.2 shows all the number types.' },
        { name: '`let ratio = slow_ns / fast_ns`', what: '`let` makes a new variable called `ratio` that holds the result of the division. `7 / 2` is `3`, because `/` on whole numbers drops any remainder.' },
        { name: '`;` at the end of a line', what: 'A semicolon ends a **statement**, a line that does something, like creating a variable. A `let` line must always end with `;`.' },
        { name: '`"1"` and `1`', what: '`1` without quotes is a number. `"1"` in double quotes is text that happens to contain the digit 1. Rust treats them as different types and never turns one into the other by itself.' },
        { name: '`println!("... {} ...", slowdown(100, 1))`', what: 'Rust fills the `{}` placeholder with the value after the text. Here that is what `slowdown(100, 1)` returns, so Rust calls the function first and then prints.' },
        { name: '`100_000` in `main` and the tests', what: '`100_000` is the same number as `100000`. The `_` only makes it easier to read, and Rust ignores it.' },
      ],
      blocks: [
        'Someone wrote this function to compare two latencies. It does not compile. Run it here, read the first error, fix it, run again. There is more than one mistake, and `rustc` sometimes shows only the first one until you fix it.',
        { code: rs`
fn slowdown(slow_ns: u64, fast_ns: u64) -> u64 {
    let ratio = slow_ns / fast_ns
    ratio
}

fn main() {
    println!("RAM is {} times slower than L1 cache", slowdown(100, "1"));
}`, run: true, expect: 'compile-error' },
        'Once it runs, write the fixed `slowdown` into your file in place of `todo!()`, then press **Run tests**.',
        { note: '`u64` is a whole number type: unsigned (no minus sign), 64 bits. `slow_ns: u64` means "the argument `slow_ns` is a `u64`". `-> u64` means the function returns one. The next two lessons explain both.' },
      ],
      starter: rs`
// main is your playground: Run calls it.
fn main() {
    println!("RAM is {} times slower than L1 cache", slowdown(100, 1));
    println!("an SSD is {} times slower than RAM", slowdown(100_000, 100));
}

// How many times slower is slow_ns than fast_ns?
// slowdown(100, 1) is 100.
fn slowdown(slow_ns: u64, fast_ns: u64) -> u64 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn ram_is_100_times_slower_than_l1() {
        assert_eq!(slowdown(100, 1), 100, "slowdown(100, 1) should be 100");
    }

    #[test]
    fn ssd_is_1000_times_slower_than_ram() {
        assert_eq!(slowdown(100_000, 100), 1000, "slowdown(100_000, 100) should be 1000");
    }

    #[test]
    fn same_speed_is_a_slowdown_of_one() {
        assert_eq!(slowdown(7, 7), 1, "slowdown(7, 7) should be 1");
    }
`,
      solution: rs`
// main is your playground: Run calls it.
fn main() {
    println!("RAM is {} times slower than L1 cache", slowdown(100, 1));
    println!("an SSD is {} times slower than RAM", slowdown(100_000, 100));
}

// How many times slower is slow_ns than fast_ns?
// slowdown(100, 1) is 100.
fn slowdown(slow_ns: u64, fast_ns: u64) -> u64 {
    let ratio = slow_ns / fast_ns;
    ratio
}
`,
      why: [
        { name: 'The missing `;` after `let ratio = slow_ns / fast_ns`',
          what: 'Rust needs a `;` to know where one statement ends and the next begins. Without it, `rustc` reads `slow_ns / fast_ns ratio` as one line and stops with "expected `;`".',
          why: 'It is the first error the compiler shows, so you fix it first. Some later errors may only appear once this one is gone.' },
        { name: '`ratio` alone on the last line',
          what: 'The last line has no `;`, so the function returns the value in `ratio` (lesson 0.2).',
          why: 'We kept the original author\'s shape and only fixed the mistakes. A body of only `slow_ns / fast_ns` would return the same number. The extra variable gives the result a name, which can help a reader.',
          blocks: [{ code: rs`
fn slowdown(slow_ns: u64, fast_ns: u64) -> u64 {
    slow_ns / fast_ns      // same result, one line
}` }] },
        { name: '`main` passes `1` as a number',
          what: 'The second argument must be a `u64`, and `"1"` is text (a `&str`). The compiler reports "mismatched types" and points at the quotes.',
          why: 'Rust never converts text to a number on its own, because the text might not be a number. To get a number from text, you call `.parse()` yourself, which lesson 1.3 shows.' },
        { name: 'Latencies are `u64`',
          what: 'A latency in nanoseconds is a whole number and is never negative.',
          why: 'An unsigned type says that in the code. We picked 64 bits so the large numbers in this lesson (10 000 000 for a hard disk) fit with room to spare.' },
        { name: 'Whole-number division',
          what: '`slowdown(10, 3)` would be 3. `slow_ns / fast_ns` gives a whole number and drops the remainder.',
          why: 'Every test uses numbers that divide exactly, so the remainder never matters here. Dividing by zero would stop the program with a panic, an error that ends it. `slowdown(5, 0)` would do that, and no test calls it that way.' },
      ],
      hints: [
        'Read the first error\'s first line and its `-->` location. Then look right before the spot the `^` points at.',
        'The first error is "expected `;`". In Rust, a `let` line is a statement and must end with `;`.',
        'After that, the next error is "mismatched types": `"1"` in quotes is text, but `slowdown` wants a `u64`. Numbers are written without quotes.',
        { code: rs`
fn slowdown(slow_ns: u64, fast_ns: u64) -> u64 {
    let ratio = slow_ns / fast_ns;
    // the last line, without ;, is what the function returns
}` },
      ],
      after: [
        'You will do this more than anything else in Rust. Run, read the first error, fix it and run again. Fix one error at a time, because later errors are often caused by the first.',
      ],
    },
    {
      type: 'task', id: 't-print', kind: 'build', title: 'Change what it prints',
      file: 'p1_01b_latency.rs',
      newHere: [
        { name: '`format!("{name} is slow")`', what: '`format!` is a macro that builds text. It takes the same text and placeholders as `println!`, and it returns the result as a `String` instead of printing it.' },
        { name: '`{name}` inside the quotes', what: '`{name}` is a placeholder with a variable name in it, and Rust puts the value of `name` there. An empty `{}` takes the next value listed after the text instead.' },
        { name: '`name: &str`', what: 'The argument `name` is a `&str`, a view of text that lives somewhere else (lesson 0.2). When `main` calls `describe("RAM", 100)`, `name` points at the text `RAM` stored in the program.' },
        { name: '`describe("register", 0)`', what: 'This calls `describe` with a piece of text and a number. The function returns a `String`, and `println!("{}", ...)` prints it.' },
        { name: '`\\"RAM\\"` in the test messages', what: 'A backslash before a double quote puts a quote character inside text. The message then reads `describe("RAM", 100) should be ...`.' },
        { name: '`assert_eq!(describe(...), "RAM: 100 ns", ...)`', what: 'This line compares a `String` with text in quotes. Rust allows that and checks that both hold the same characters.' },
      ],
      blocks: [
        'Now make the latency table readable. `describe` should build one line of text, and `as_human_hours` should give the number of whole hours the wait would take if one nanosecond lasted one second.',
        '`format!` works like `println!`, except that it returns the text as a `String` instead of printing it.',
        { code: rs`
fn main() {
    let name = "disk";
    let line = format!("{name} is slow");
    println!("{line}");
}`, run: true },
        'Read the tests below the starter, fill in the two functions, and run the tests. Then press **Run** to see the table.',
        { mem: 'A `String` lives in memory you can grow (the heap, lesson 1.5). `"RAM"` in quotes is baked into the binary\'s data section, and `name: &str` is a view of such text. You do not need the details yet.' },
      ],
      starter: rs`
fn main() {
    println!("{}", describe("register", 0));
    println!("{}", describe("L1 cache", 1));
    println!("{}", describe("RAM", 100));
    println!("{}", describe("SSD", 100_000));
    println!("{}", describe("hard disk", 10_000_000));
    println!("if 1 ns were 1 s, a hard disk read would take {} hours", as_human_hours(10_000_000));
}

// One line of the table, like "RAM: 100 ns".
fn describe(name: &str, ns: u64) -> String {
    todo!()
}

// If 1 ns lasted 1 second, how many whole hours is ns?
// There are 3600 seconds in an hour. Round down.
fn as_human_hours(ns: u64) -> u64 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn describe_writes_name_then_nanoseconds() {
        assert_eq!(describe("RAM", 100), "RAM: 100 ns", "describe(\"RAM\", 100) should be exactly RAM: 100 ns");
    }

    #[test]
    fn describe_works_for_any_name() {
        assert_eq!(describe("SSD", 100_000), "SSD: 100000 ns", "describe(\"SSD\", 100_000) should be SSD: 100000 ns (no underscores when printed)");
    }

    #[test]
    fn an_ssd_read_is_about_a_day() {
        assert_eq!(as_human_hours(100_000), 27, "100 000 seconds is 27 whole hours");
    }

    #[test]
    fn a_hard_disk_read_is_months() {
        assert_eq!(as_human_hours(10_000_000), 2777, "10 000 000 seconds is 2777 whole hours");
    }

    #[test]
    fn short_waits_round_down_to_zero_hours() {
        assert_eq!(as_human_hours(100), 0, "100 seconds is less than an hour, so 0");
    }
`,
      solution: rs`
fn main() {
    println!("{}", describe("register", 0));
    println!("{}", describe("L1 cache", 1));
    println!("{}", describe("RAM", 100));
    println!("{}", describe("SSD", 100_000));
    println!("{}", describe("hard disk", 10_000_000));
    println!("if 1 ns were 1 s, a hard disk read would take {} hours", as_human_hours(10_000_000));
}

// One line of the table, like "RAM: 100 ns".
fn describe(name: &str, ns: u64) -> String {
    format!("{name}: {ns} ns")
}

// If 1 ns lasted 1 second, how many whole hours is ns?
// There are 3600 seconds in an hour. Round down.
fn as_human_hours(ns: u64) -> u64 {
    ns / 3600
}
`,
      why: [
        { name: '`format!("{name}: {ns} ns")`',
          what: '`format!` builds a new `String` from the template. `{name}` becomes the name, `{ns}` becomes the number in decimal, and every other character stays as it is.',
          why: '`describe` promises a `String`, and `format!` makes one in a single line. The other way is to start with an empty `String` and add pieces one by one. Lesson 1.5 does that so you can see what `format!` does underneath.' },
        { name: 'Names inside the braces',
          what: '`format!("{}: {} ns", name, ns)` gives the same text. Each `{}` takes the next value after the template.',
          why: 'We put the names inside the braces because the template then reads like the output. With many `{}`, it is easy to mix up their order. Both styles are common in Rust code.' },
        { name: '`name` is a `&str`',
          what: 'The function only reads the name to copy it into the new text. It does not keep it.',
          why: 'A `&str` argument lets callers pass a literal like `"RAM"` directly. With a `String` argument, every caller would first have to write `String::from("RAM")`. Lessons 1.6 and 1.7 explain the rule behind this choice.' },
        { name: '`ns / 3600`',
          what: '100 000 / 3600 is 27, though the exact answer is 27.7. 3600 is the number of seconds in an hour, and whole-number division drops the remainder.',
          why: 'The task asks for whole hours rounded down, which is what `/` on whole numbers gives. We wrote `3600` directly instead of naming it, because the comment above the function already says what it is.' },
      ],
      hints: [
        '`describe` returns a `String`, and `format!` makes a `String`. The test shows the exact text it wants.',
        'Inside `format!`, `{name}` puts the value of `name` into the text. Watch the colon and the space: `RAM: 100 ns`.',
        'For `as_human_hours`: `ns` stands for seconds here, so divide by the seconds in an hour. Dividing whole numbers in Rust always rounds down.',
        { code: rs`
fn describe(name: &str, ns: u64) -> String {
    format!("...")
}

fn as_human_hours(ns: u64) -> u64 {
    ns / ...
}` },
      ],
      after: [
        'Remember this table. Each step from register to cache, RAM, SSD and disk is much slower than the one before. Every design choice in minipg\'s storage layer comes back to it.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-ladder', q: 'Draw the ladder from registers to disk. Put a rough latency and a rough size on each step.', draw: true,
          a: 'Registers (under 1 ns, a few hundred bytes), L1 cache (~1 ns, tens of KB), RAM (~100 ns, gigabytes), SSD (~100 000 ns, terabytes). Each step down is slower and bigger. Only the disk survives a power cut.' },
        { id: 'r-compile', q: 'What does `rustc` turn your code into, and who runs the result?', a: 'Machine code, which is CPU instructions in a binary file. The OS loads the binary into memory as a process and the CPU runs it directly. It needs no interpreter and no Rust at run time.' },
        { id: 'r-process', q: 'What is a process, and how does it reach a file on disk?', a: 'A running program with its own private memory (code, data, heap, stack). It cannot touch the disk itself. It asks the operating system with a system call.' },
        { id: 'r-why-rust', q: 'Why can Rust be memory safe without a garbage collector?', a: 'The compiler works out at compile time when each value is freed and rejects programs where memory use is unclear. Nothing has to run beside the program to clean up.' },
      ],
    },
  ],
};
