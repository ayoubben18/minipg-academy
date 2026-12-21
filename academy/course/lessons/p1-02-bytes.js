const rs = String.raw;

export default {
  goal: 'See numbers the way memory stores them: bits, bytes, binary and hex, Rust\'s integer types and their sizes, negative numbers, and what happens when a number runs out of room.',
  sections: [
    {
      type: 'read', id: 'bits', title: 'Bits, bytes, binary',
      blocks: [
        'Memory stores bits, and each bit is 0 or 1. Eight bits make a **byte**, the smallest piece of memory that has its own address. Here is the byte that holds the number 13.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="Eight boxes holding the bits 0 0 0 0 1 1 0 1. Under each box its place value: 128, 64, 32, 16, 8, 4, 2, 1. The ones under 8, 4 and 1 are highlighted and add up to 13">
  <g>
    <rect x="40" y="30" width="60" height="44" rx="3" class="box"/><text x="70" y="58" text-anchor="middle" class="mono">0</text><text x="70" y="94" text-anchor="middle" class="lbl">128</text>
    <rect x="105" y="30" width="60" height="44" rx="3" class="box"/><text x="135" y="58" text-anchor="middle" class="mono">0</text><text x="135" y="94" text-anchor="middle" class="lbl">64</text>
    <rect x="170" y="30" width="60" height="44" rx="3" class="box"/><text x="200" y="58" text-anchor="middle" class="mono">0</text><text x="200" y="94" text-anchor="middle" class="lbl">32</text>
    <rect x="235" y="30" width="60" height="44" rx="3" class="box"/><text x="265" y="58" text-anchor="middle" class="mono">0</text><text x="265" y="94" text-anchor="middle" class="lbl">16</text>
    <rect x="300" y="30" width="60" height="44" rx="3" class="hot"/><text x="330" y="58" text-anchor="middle" class="mono">1</text><text x="330" y="94" text-anchor="middle" class="lbl">8</text>
    <rect x="365" y="30" width="60" height="44" rx="3" class="hot"/><text x="395" y="58" text-anchor="middle" class="mono">1</text><text x="395" y="94" text-anchor="middle" class="lbl">4</text>
    <rect x="430" y="30" width="60" height="44" rx="3" class="box"/><text x="460" y="58" text-anchor="middle" class="mono">0</text><text x="460" y="94" text-anchor="middle" class="lbl">2</text>
    <rect x="495" y="30" width="60" height="44" rx="3" class="hot"/><text x="525" y="58" text-anchor="middle" class="mono">1</text><text x="525" y="94" text-anchor="middle" class="lbl">1</text>
  </g>
  <text x="40" y="20" class="lbl">bit 7 (high)</text><text x="555" y="20" text-anchor="end" class="lbl">bit 0 (low)</text>
  <text x="297" y="130" text-anchor="middle" class="t">8 + 4 + 1 = 13</text>
</svg>`, caption: 'Each place is worth twice the place to its right. A byte goes from 0000 0000 (0) to 1111 1111 (255).' },
        'This is **binary**, or base 2. It works like the decimal numbers you know, except that each place is worth 2 times the place to its right (in decimal it is 10 times). With 8 bits there are 2 to the power 8 = 256 patterns, so one byte holds 0 to 255.',
        { h: 'Hex, a shorter way to write bytes' },
        'Long rows of bits are hard to read, so programmers write bytes in **hexadecimal** (base 16). One hex digit is exactly 4 bits, so one byte is always exactly 2 hex digits. The digits go 0 to 9, then a to f for 10 to 15.',
        { svg: `<svg viewBox="0 0 640 120" role="img" aria-label="The byte 1111 0010 split into two halves of four bits. 1111 is hex f, 0010 is hex 2, so the byte is 0xf2, which is 242">
  <rect x="60" y="20" width="200" height="40" rx="3" class="lend"/><text x="160" y="46" text-anchor="middle" class="mono">1111</text>
  <rect x="270" y="20" width="200" height="40" rx="3" class="lend"/><text x="370" y="46" text-anchor="middle" class="mono">0010</text>
  <path class="arrow" d="M160 60 V82"/><path class="arrow" d="M370 60 V82"/>
  <text x="160" y="102" text-anchor="middle" class="mono">f (15)</text><text x="370" y="102" text-anchor="middle" class="mono">2</text>
  <text x="520" y="46" class="t mono">0xf2</text><text x="520" y="70" class="lbl">= 15 x 16 + 2</text><text x="520" y="88" class="lbl">= 242</text>
</svg>`, caption: 'Split a byte into two halves of 4 bits. Each half is one hex digit.' },
        'Rust can write numbers and print them in any of these bases. `0b` starts a binary literal, `0x` a hex one. In `println!`, `{:b}` prints binary and `{:x}` prints hex.',
        { code: rs`
fn main() {
    let n = 242;
    println!("decimal {n}");
    println!("binary  {:b}", n);
    println!("hex     {:x}", n);
    println!("same number: {}", 0b1111_0010 == 0xf2);
    println!("padded to 8 bits: {:08b}", 13);
}`, run: true },
        { terms: [
          ['`{:b}`, `{:x}`', 'Each is a placeholder with a **format code** after the colon. `b` prints the value in binary and `x` in lower-case hex. `{}` alone prints decimal.'],
          ['`{:08b}`', 'With `{:08b}`, 13 prints as `00001101`. The `8` asks for at least 8 characters, and the `0` fills the empty places with zeros.'],
          ['`0b1111_0010 == 0xf2`', '`==` compares two values. It gives `true` when they are equal and `false` when not. Both results have the type `bool`, which holds only `true` or `false`.'],
        ] },
        { mem: 'When you open a file in a hex viewer, you see its bytes as pairs of hex digits, like `00 00 00 00 a8 2f 00 01`. A Postgres page on disk looks the same. By the end of the course you will read minipg\'s own data files that way.' },
      ],
    },
    {
      type: 'read', id: 'types', title: 'Integer types and their sizes',
      blocks: [
        'One byte only counts to 255. For bigger numbers, use several bytes side by side. Rust names each integer type by its sign and its number of bits.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="Boxes of 1, 2, 4 and 8 bytes for u8, u16, u32 and u64, with the largest value each can hold">
  <text x="10" y="36" class="mono">u8</text><rect x="70" y="20" width="60" height="26" rx="2" class="hot"/><text x="400" y="38" class="lbl">1 byte, 0 to 255</text>
  <text x="10" y="76" class="mono">u16</text><rect x="70" y="60" width="60" height="26" rx="2" class="hot"/><rect x="130" y="60" width="60" height="26" rx="2" class="hot"/><text x="400" y="78" class="lbl">2 bytes, 0 to 65 535</text>
  <text x="10" y="116" class="mono">u32</text><rect x="70" y="100" width="60" height="26" rx="2" class="lend"/><rect x="130" y="100" width="60" height="26" rx="2" class="lend"/><rect x="190" y="100" width="60" height="26" rx="2" class="lend"/><rect x="250" y="100" width="60" height="26" rx="2" class="lend"/><text x="400" y="118" class="lbl">4 bytes, 0 to about 4.3 billion</text>
  <text x="10" y="156" class="mono">u64</text>
  <rect x="70" y="140" width="38" height="26" rx="2" class="ok"/><rect x="108" y="140" width="38" height="26" rx="2" class="ok"/><rect x="146" y="140" width="38" height="26" rx="2" class="ok"/><rect x="184" y="140" width="38" height="26" rx="2" class="ok"/><rect x="222" y="140" width="38" height="26" rx="2" class="ok"/><rect x="260" y="140" width="38" height="26" rx="2" class="ok"/><rect x="298" y="140" width="38" height="26" rx="2" class="ok"/><rect x="336" y="140" width="38" height="26" rx="2" class="ok"/>
  <text x="400" y="158" class="lbl">8 bytes, 0 to about 18 billion billion</text>
  <text x="10" y="192" class="lbl">each box is one byte. The i versions use the same bytes and allow negatives</text>
</svg>`, caption: 'Every extra byte multiplies the range by 256.' },
        { table: { head: ['Type', 'Bytes', 'Range'], rows: [
          ['`u8` / `i8`', '1', '0 to 255 / -128 to 127'],
          ['`u16` / `i16`', '2', '0 to 65 535 / -32 768 to 32 767'],
          ['`u32` / `i32`', '4', '0 to 4 294 967 295 / about plus or minus 2.1 billion'],
          ['`u64` / `i64`', '8', '0 to about 1.8 x 10^19 / about plus or minus 9.2 x 10^18'],
          ['`usize`', '8 on a 64-bit machine', 'the size of a memory address; used for lengths and indexes'],
        ] } },
        '`u` means unsigned (zero and up), `i` means signed (can be negative). When you write `let x = 5;` without a type, Rust picks `i32`. You can ask for the size of any type, and for its limits.',
        { code: rs`
fn main() {
    println!("u8  is {} byte,  max {}", std::mem::size_of::<u8>(), u8::MAX);
    println!("u16 is {} bytes, max {}", std::mem::size_of::<u16>(), u16::MAX);
    println!("i32 is {} bytes, min {}", std::mem::size_of::<i32>(), i32::MIN);
    println!("u64 is {} bytes, max {}", std::mem::size_of::<u64>(), u64::MAX);
    let page_size: u16 = 8192;
    println!("a Postgres page is {page_size} bytes");
}`, run: true },
        { terms: [
          ['`std::mem::size_of::<u8>()`', '`size_of` returns a type\'s size in bytes and comes from Rust\'s standard library, the code that comes with Rust. `std::mem::` is its path, and each `::` steps one level down, from library `std` to its part `mem`. `::<u8>` says which type to measure.'],
          ['`u8::MAX`, `i32::MIN`', 'These are constants that belong to each number type, its largest and smallest value. `::` again reaches inside the type.'],
          ['`let page_size: u16 = 8192;`', 'A colon after the name gives the variable a type. Without it, Rust picks a type from how you use the value, and `i32` for a plain number.'],
        ] },
        { mem: 'Sizes add up on disk. If a table has a billion rows and one column is a `u64` where a `u16` would do, that is 6 GB of zeros on disk, read into memory on every scan. Postgres has `smallint` (2 bytes), `integer` (4) and `bigint` (8) for exactly this reason.' },
        { h: 'Negative numbers: two\'s complement' },
        'An `i8` uses the same 8 bits as a `u8`, but the top bit counts as **minus 128** instead of plus 128. This is called **two\'s complement**, and every modern CPU uses it.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="The byte 1111 1111. Read as u8 it is 255. Read as i8 the top bit is worth minus 128, so it is minus 128 plus 127, which is minus 1">
  <rect x="40" y="20" width="60" height="40" rx="3" class="err"/><text x="70" y="46" text-anchor="middle" class="mono">1</text>
  <rect x="105" y="20" width="420" height="40" rx="3" class="box"/><text x="315" y="46" text-anchor="middle" class="mono">1   1   1   1   1   1   1</text>
  <text x="70" y="80" text-anchor="middle" class="lbl">-128 in i8</text><text x="70" y="94" text-anchor="middle" class="lbl">+128 in u8</text>
  <text x="315" y="80" text-anchor="middle" class="lbl">64 + 32 + 16 + 8 + 4 + 2 + 1 = 127</text>
  <text x="40" y="128" class="t">as u8: 128 + 127 = 255</text>
  <text x="330" y="128" class="t">as i8: -128 + 127 = -1</text>
</svg>`, caption: 'The same bits mean a different number under a different type. The type tells the CPU how to read them.' },
        { code: rs`
fn main() {
    let x: i8 = -1;
    println!("{x} is stored as {:08b}", x);
    let y: i8 = -128;
    println!("{y} is stored as {:08b}", y);
    println!("{} as a u8 is {}", x, x as u8);
}`, run: true },
        { note: '`x as u8` reinterprets the value as another type. Here it keeps the same 8 bits, so -1 becomes 255. `as` never complains, so use it with care.' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-binary', q: 'What does this print?', wrap: true, code: rs`
println!("{}", 0b0000_0110);`,
          choices: ['`110`', '`6`', '`3`'], answer: 1,
          explain: 'The 1s are in the places worth 4 and 2. 4 + 2 = 6. `println!` with `{}` prints in decimal.' },
        { id: 'q-hex', q: 'What does this print?', wrap: true, code: rs`
println!("{}", 0xff);`,
          choices: ['`255`', '`256`', '`15`'], answer: 0,
          explain: '`0xff` is 15 x 16 + 15 = 255, the largest value one byte can hold.' },
        { id: 'q-size', q: 'What does this print?', wrap: true, code: rs`
println!("{}", std::mem::size_of::<u32>());`,
          choices: ['`32`', '`4`', '`8`'], answer: 1,
          explain: '`size_of` counts bytes, and the 32 in `u32` counts bits. 32 bits divided by 8 is 4 bytes.' },
        { id: 'q-twos', q: 'What does this print?', wrap: true, code: rs`
let x: i8 = -1;
println!("{}", x as u8);`,
          choices: ['`1`', '`-1`', '`255`'], answer: 2,
          explain: '-1 in an `i8` is stored as 1111 1111. Read as a `u8`, those same bits are 255.' },
      ],
    },
    {
      type: 'task', id: 't-binary', kind: 'build', title: 'Show a byte in binary',
      file: 'p1_02a_binary.rs',
      newHere: [
        { name: '`byte: u8`', what: 'The argument is a `u8`, one byte that holds 0 to 255. This is the type a raw byte from a file has.' },
        { name: '`-> bool`', what: '`bool` is the type with two values, `true` and `false`. `bit_is_set` answers a yes-or-no question, so it returns one.' },
        { name: '`format!` with a format code', what: '`format!` builds a `String` (lesson 1.1). It accepts the same codes as `println!`, like `{:08b}` from the reading above.' },
        { name: '`>>` (shift right)', what: '`13 >> 2` moves every bit of 13 two places to the right. The two lowest bits fall off, and zeros come in on the left. Each shift by one halves the number, rounding down.' },
        { name: '`&` (bitwise and)', what: '`a & b` compares the two numbers bit by bit and keeps a 1 only where both have a 1. `x & 1` therefore keeps only the lowest bit of `x`.' },
        { name: '`assert!(...)` in the tests', what: '`assert!` works like `assert_eq!`, with one value instead of two. The test fails if the value is `false`, and the text after the comma is the failure message.' },
        { name: '`!` before a value', what: '`!true` is `false` and `!false` is `true`, so `assert!(!x)` checks that `x` is `false`. This `!` is the "not" operator, unrelated to the `!` of a macro.' },
      ],
      blocks: [
        'Write three small functions that look at a byte the way memory does. Read the tests first.',
        { list: [
          '`to_binary(13)` gives `"00001101"`. It always has 8 digits.',
          '`to_hex(242)` gives `"f2"`. It always has 2 digits, in lower case.',
          '`bit_is_set(13, 2)` is `true`, because bit 2 (worth 4) of 13 is a 1. Bit 0 is the rightmost one.',
        ] },
        'For the last one you need two new operators. `>>` shifts the bits right, dropping the ones that fall off. `&` keeps only the bits that are 1 in both numbers.',
        { svg: `<svg viewBox="0 0 640 140" role="img" aria-label="13 is 0000 1101. Shift right by 2 gives 0000 0011. AND with 1 keeps only the last bit, which is 1, so bit 2 is set">
  <text x="10" y="30" class="mono">13</text><text x="140" y="30" class="mono">0000 1101</text>
  <text x="10" y="64" class="mono">13 &gt;&gt; 2</text><text x="140" y="64" class="mono">0000 0011</text><text x="300" y="64" class="lbl">every bit moves 2 places right</text>
  <text x="10" y="98" class="mono">... &amp; 1</text><text x="140" y="98" class="mono">0000 0001</text><text x="300" y="98" class="lbl">only the lowest bit survives</text>
  <rect x="215" y="82" width="22" height="24" rx="2" class="window"/>
  <text x="10" y="130" class="lbl">the result is 1, so bit 2 of 13 is set</text>
</svg>`, caption: 'Shift the bit you want down to position 0, then mask everything else away.' },
        { code: rs`
fn main() {
    println!("{}", 13 >> 2);
    println!("{}", 3 & 1);
    println!("{}", 3 == 1);
}`, run: true },
      ],
      starter: rs`
fn main() {
    println!("13 in binary is {}", to_binary(13));
    println!("242 in hex is {}", to_hex(242));
    println!("is bit 2 of 13 set? {}", bit_is_set(13, 2));
}

// The byte as exactly 8 binary digits, like "00001101".
fn to_binary(byte: u8) -> String {
    todo!()
}

// The byte as exactly 2 lower-case hex digits, like "0f" or "f2".
fn to_hex(byte: u8) -> String {
    todo!()
}

// Is bit number "bit" (0 is the rightmost) a 1?
fn bit_is_set(byte: u8, bit: u8) -> bool {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn thirteen_in_binary_has_eight_digits() {
        assert_eq!(to_binary(13), "00001101", "to_binary(13) should be 00001101, padded to 8 digits");
    }

    #[test]
    fn zero_and_255_in_binary() {
        assert_eq!(to_binary(0), "00000000", "to_binary(0) should be eight zeros");
        assert_eq!(to_binary(255), "11111111", "to_binary(255) should be eight ones");
    }

    #[test]
    fn hex_is_two_lower_case_digits() {
        assert_eq!(to_hex(242), "f2", "to_hex(242) should be f2");
        assert_eq!(to_hex(15), "0f", "to_hex(15) should be 0f, with a leading zero");
        assert_eq!(to_hex(0), "00", "to_hex(0) should be 00");
    }

    #[test]
    fn bit_two_of_thirteen_is_set() {
        assert!(bit_is_set(13, 2), "13 is 00001101, so bit 2 (worth 4) is set");
    }

    #[test]
    fn bit_one_of_thirteen_is_not_set() {
        assert!(!bit_is_set(13, 1), "13 is 00001101, so bit 1 (worth 2) is not set");
    }

    #[test]
    fn the_top_bit_of_128_is_set() {
        assert!(bit_is_set(128, 7), "128 is 10000000, so bit 7 is set");
        assert!(!bit_is_set(127, 7), "127 is 01111111, so bit 7 is not set");
    }
`,
      solution: rs`
fn main() {
    println!("13 in binary is {}", to_binary(13));
    println!("242 in hex is {}", to_hex(242));
    println!("is bit 2 of 13 set? {}", bit_is_set(13, 2));
}

// The byte as exactly 8 binary digits, like "00001101".
fn to_binary(byte: u8) -> String {
    format!("{:08b}", byte)
}

// The byte as exactly 2 lower-case hex digits, like "0f" or "f2".
fn to_hex(byte: u8) -> String {
    format!("{:02x}", byte)
}

// Is bit number "bit" (0 is the rightmost) a 1?
fn bit_is_set(byte: u8, bit: u8) -> bool {
    (byte >> bit) & 1 == 1
}
`,
      why: [
        { name: '`format!("{:08b}", byte)`',
          what: 'This writes `byte` in binary, at least 8 characters wide, with zeros in front.',
          why: 'Rust already knows how to write a number in binary, so we let it. You could build the 8 digits yourself with a loop and the shift trick from `bit_is_set`. That is more code doing the same thing.' },
        { name: '`format!("{:02x}", byte)`',
          what: '15 becomes `0f`. The code writes `byte` in lower-case hex, at least 2 characters wide, with a zero in front when needed.',
          why: 'The width of 2 makes every byte take the same space, which is how hex viewers line bytes up. Lower case is what the tests ask for. `{:02X}` with a capital X would give `0F`.' },
        { name: '`(byte >> bit) & 1 == 1`',
          what: 'The shift moves the wanted bit down to position 0, and `& 1` keeps only that bit. Comparing with 1 gives the `bool` the function returns.',
          why: 'Rust works out `&` before `==`, so this reads as `((byte >> bit) & 1) == 1`. The brackets around the shift are optional too, because `>>` comes before `&`. We wrote them so you do not need to remember that order.' },
        { name: 'The `<<` form',
          what: '`1 << bit` (shift left) moves a single 1 up to the wanted bit. Then `&` leaves a non-zero number only if `byte` has a 1 there.',
          why: 'It is another common form of the same test.',
          blocks: [{ code: rs`
// the same test, written the other way round
byte & (1 << bit) != 0` }] },
        { name: '`bit: u8`',
          what: 'The bit number goes from 0 to 7, so a `u8` is plenty.',
          why: 'Rust lets you shift by any integer type, so the small type costs nothing. Shifting a `u8` by 8 or more makes no sense, and a debug build panics if you try. No test asks for that.' },
      ],
      hints: [
        '`format!` takes the same `{:...}` codes as `println!`, and returns the text as a `String`.',
        'In the lesson, `{:08b}` printed binary padded with zeros to 8 digits. Hex works the same way with `x` and a width of 2.',
        'For `bit_is_set`: shift `byte` right by `bit` places, so the bit you care about lands in position 0. Then `& 1` keeps only that bit.',
        { code: rs`
fn to_binary(byte: u8) -> String {
    format!("{:08b}", byte)
}

fn bit_is_set(byte: u8, bit: u8) -> bool {
    (byte >> bit) & 1 == ...
}` },
      ],
      after: [
        'Shifting and masking is how low-level code packs several small facts into one byte. Postgres does it in every row header: one 2-byte field, `t_infomask`, holds 16 yes/no flags, such as "this row has null values".',
      ],
    },
    {
      type: 'task', id: 't-types', kind: 'build', title: 'Pick the right integer type',
      file: 'p1_02b_types.rs',
      newHere: [
        { name: '`type Byte = i64;`', what: 'A **type alias** makes `Byte` a second name for `i64`. It makes no new type, so everywhere the code says `Byte`, Rust reads `i64`. The task text above shows it too.' },
        { name: '`let b: Byte = 200;`', what: 'This makes a variable `b` of type `Byte`. The `: Byte` after the name states the type, as with `let page_size: u16` in the reading.' },
        { name: '`std::mem::size_of::<Byte>()`', what: '`size_of` gives the size of the type in bytes, as in the reading above. With an alias, it measures the type behind it.' },
        { name: '`use std::mem::size_of;` in the tests', what: '`use` brings a name into scope, so the code can write `size_of` instead of the full path `std::mem::size_of`.' },
        { name: '`Byte::MIN as i128`', what: '`Byte::MIN` is the smallest value of the type. `as i128` converts it to an `i128`, a 16-byte signed integer big enough to hold the limits of every type in this file.' },
        { name: '`>=` and `<=`', what: '`>=` means "greater than or equal to" and `<=` means "less than or equal to". They give a `bool`, which `assert!` checks.' },
      ],
      blocks: [
        'A **type alias** gives a type a second name: `type Port = u16;` means "wherever I write `Port`, I mean `u16`". In the file every alias is `i64`. That type can hold every value here, and it wastes space.',
        'Change each alias to the **smallest** integer type that fits its description. The tests check the size, the sign, and that the largest real value fits.',
        { table: { head: ['Alias', 'What it holds'], rows: [
          ['`Byte`', 'one raw byte from a file'],
          ['`Port`', 'a network port, 0 to 65 535 (Postgres listens on 5432)'],
          ['`Celsius`', 'an outside temperature, -90 to 60'],
          ['`RowCount`', 'rows in a table, up to 10 billion'],
        ] } },
      ],
      starter: rs`
// Change each i64 to the smallest integer type that fits.
type Byte = i64;     // one raw byte from a file
type Port = i64;     // 0 to 65 535
type Celsius = i64;  // -90 to 60
type RowCount = i64; // 0 to 10 billion

fn main() {
    let b: Byte = 200;
    let p: Port = 5432;
    let t: Celsius = -40;
    let rows: RowCount = 10_000_000_000;
    println!("byte {b}: {} bytes", std::mem::size_of::<Byte>());
    println!("port {p}: {} bytes", std::mem::size_of::<Port>());
    println!("temperature {t}: {} bytes", std::mem::size_of::<Celsius>());
    println!("rows {rows}: {} bytes", std::mem::size_of::<RowCount>());
}
`,
      tests: rs`
    use std::mem::size_of;

    #[test]
    fn a_byte_is_one_unsigned_byte() {
        assert_eq!(size_of::<Byte>(), 1, "Byte should take 1 byte");
        assert_eq!(Byte::MIN as i128, 0, "Byte should be unsigned (a raw byte is never negative)");
    }

    #[test]
    fn a_port_fits_in_two_bytes() {
        assert_eq!(size_of::<Port>(), 2, "Port should take 2 bytes");
        assert_eq!(Port::MIN as i128, 0, "Port should be unsigned");
        assert!(Port::MAX as i128 >= 65_535, "Port must hold 65 535");
    }

    #[test]
    fn a_temperature_is_signed_and_small() {
        assert_eq!(size_of::<Celsius>(), 1, "Celsius should take 1 byte (-90 to 60 fits)");
        assert!(Celsius::MIN as i128 <= -90, "Celsius must hold -90, so it needs a sign");
        assert!(Celsius::MAX as i128 >= 60, "Celsius must hold 60");
    }

    #[test]
    fn a_row_count_holds_ten_billion() {
        assert!(RowCount::MAX as i128 >= 10_000_000_000, "RowCount must hold 10 billion");
        assert_eq!(RowCount::MIN as i128, 0, "RowCount should be unsigned (no table has -3 rows)");
        assert_eq!(size_of::<RowCount>(), 8, "RowCount should take 8 bytes (4 bytes stops at about 4.3 billion)");
    }
`,
      solution: rs`
// Change each i64 to the smallest integer type that fits.
type Byte = u8;     // one raw byte from a file
type Port = u16;    // 0 to 65 535
type Celsius = i8;  // -90 to 60
type RowCount = u64; // 0 to 10 billion

fn main() {
    let b: Byte = 200;
    let p: Port = 5432;
    let t: Celsius = -40;
    let rows: RowCount = 10_000_000_000;
    println!("byte {b}: {} bytes", std::mem::size_of::<Byte>());
    println!("port {p}: {} bytes", std::mem::size_of::<Port>());
    println!("temperature {t}: {} bytes", std::mem::size_of::<Celsius>());
    println!("rows {rows}: {} bytes", std::mem::size_of::<RowCount>());
}
`,
      why: [
        { name: '`type Byte = u8;`',
          what: 'A raw byte is 0 to 255, which is exactly the range of a `u8`.',
          why: 'Rust code that reads files always handles bytes as `u8`.' },
        { name: '`type Port = u16;`',
          what: 'A port goes from 0 to 65 535, which is exactly the range of a `u16`.',
          why: 'It is never negative and needs 2 bytes. Rust\'s own network code stores ports as `u16` too.' },
        { name: '`type Celsius = i8;`',
          what: 'An `i8` holds -128 to 127, and -90 to 60 fits inside.',
          why: 'The value can be negative, so it needs a signed type, and one byte is enough. This is a size exercise, and real weather code usually stores temperatures in a number type with decimals.' },
        { name: '`type RowCount = u64;`',
          what: 'A `u32` stops at about 4.3 billion, so 10 billion needs the next size, the 8-byte `u64`.',
          why: 'Rust has no 5-byte or 6-byte integer. The sizes go 1, 2, 4, 8, 16 bytes, so 8 is the smallest that fits.' },
        { name: 'The type aliases',
          what: 'Each alias names what the number means, such as `Port`, and sets its size in one place.',
          why: 'If a port ever needed a different type, you would change one line and every use would follow. The cost is that Rust still accepts a `Celsius` where a `Byte` is expected, if both are `u8`. A struct (lesson 1.9) makes a type of its own, which Rust keeps apart from every other type.' },
        { name: 'When the smallest type matters',
          what: 'In this exercise we always picked the smallest type that fits.',
          why: 'Size matters most for data stored many times, like a column in a billion rows. For a single variable in a function, the saving is a few bytes. Rust code there often uses `i32`, `u64` or `usize` for simplicity.' },
      ],
      hints: [
        'For each alias, ask whether it can be negative (then `i`, else `u`) and how big it can get.',
        'A byte is 0 to 255, which matches one type exactly. A port goes up to 65 535, which is the max of a 2-byte unsigned type.',
        '-90 to 60 fits in -128 to 127. 10 billion is more than a `u32` can hold (about 4.3 billion), so it needs the next size up.',
        'If you pick a type that is too small, the compiler reports an error in `main`. try `type Port = u8;` and read the "literal out of range" error.',
      ],
      after: [
        'Rust checks literals against their type at compile time, so `let p: u8 = 5432;` fails to compile. Values computed while the program runs can still overflow, and that comes next.',
      ],
    },
    {
      type: 'read', id: 'overflow', title: 'Overflow: when a number runs out of room',
      blocks: [
        'A `u8` holds up to 255. The sum 250 + 10 is 260, which needs 9 bits, and a `u8` has only 8.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="250 plus 10 in binary needs a ninth bit. The ninth bit falls off the end of the byte, leaving 0000 0100, which is 4">
  <text x="20" y="30" class="mono">  1111 1010</text><text x="260" y="30" class="lbl">250</text>
  <text x="20" y="54" class="mono">+ 0000 1010</text><text x="260" y="54" class="lbl">10</text>
  <path class="arrow" d="M20 64 H230"/>
  <rect x="6" y="74" width="24" height="26" rx="2" class="err"/><text x="18" y="92" text-anchor="middle" class="mono">1</text>
  <rect x="34" y="74" width="196" height="26" rx="2" class="box"/><text x="40" y="92" class="mono">0000 0100</text>
  <text x="260" y="92" class="lbl">the 9th bit has nowhere to go</text>
  <text x="20" y="130" class="t">wrapped result: 4</text>
  <text x="20" y="152" class="lbl">the CPU sets an overflow flag, and Rust decides what happens next</text>
</svg>`, caption: 'This is called overflow. The hardware drops the extra bit.' },
        'In C, overflow quietly gives a wrong number, and that has caused many security bugs. In a Rust debug build, arithmetic that overflows **panics** (stops the program with an error) instead of carrying on with a wrong value. A **debug build** is the default kind that `cargo run` and `cargo test` make while you develop. A release build (`cargo build --release`) is faster, and by default it skips this check and wraps around.',
        { code: rs`
fn add(a: u8, b: u8) -> u8 {
    a + b
}

fn main() {
    let total = add(250, 10);
    println!("{total}");
}`, run: true, expect: 'panic' },
        'A crash is safer than a wrong answer. Often, though, you want to choose what happens. Every integer type has methods for that. A **method** is a function that belongs to a type, and you call it with a dot after a value: `a.checked_add(10)` calls `checked_add` on `a`. In the table, `250u8` is the number 250 with its type written after it.',
        { table: { head: ['Method', '250u8 + 10', 'Use it when'], rows: [
          ['`checked_add`', '`None`', 'overflow is an error you want to handle'],
          ['`saturating_add`', '`255`', 'stopping at the limit is fine (a volume knob)'],
          ['`wrapping_add`', '`4`', 'wrapping around is what you want (counters, hashes)'],
        ] } },
        { code: rs`
fn main() {
    let a: u8 = 250;
    println!("{:?}", a.checked_add(10));
    println!("{:?}", a.checked_add(5));
    println!("{}", a.saturating_add(10));
    println!("{}", a.wrapping_add(10));
}`, run: true },
        '`checked_add` returns an **Option**: either `Some(value)` when it worked, or `None` when it would overflow. `{:?}` prints it in a debugging form. Options get their own lesson (lesson 1.10). For now, remember the two shapes.',
        { mem: 'Overflow is a real database bug. Postgres row ids within a table, transaction ids, and page numbers all have fixed sizes. Postgres transaction ids are 32 bits, and a busy database can use 4 billion of them. "Transaction id wraparound" is a famous Postgres problem, and `VACUUM` exists partly to prevent it.' },
      ],
    },
    {
      type: 'task', id: 't-overflow', kind: 'build', title: 'Catch overflow before it happens',
      file: 'p1_02c_overflow.rs',
      newHere: [
        { name: '`Option<u32>`', what: '`Option<u32>` holds either `Some(number)` or `None`. The `<u32>` says what kind of value sits inside the `Some`. The note below and the reading above say more.' },
        { name: '`Some(81_920)` and `None` in the tests', what: 'These are the two shapes an `Option` can take. You write them directly, and `assert_eq!` can compare them like numbers.' },
        { name: '`{:?}` in `main`', what: '`{:?}` prints a value in its debug form. An `Option` has no plain form for `{}`, so `main` uses `{:?}` to show `Some(81920)` or `None`.' },
        { name: '`pages.checked_mul(page_size)`', what: 'The dot calls the method `checked_mul` on `pages`, with `page_size` as its argument. `checked_mul` multiplies and returns `None` if the result does not fit.' },
        { name: '`saturating_add`, `wrapping_add`', what: 'These are two more methods from the table in the reading. `saturating_add` stops at the largest value. `wrapping_add` goes round to 0 and keeps counting.' },
      ],
      blocks: [
        'Each of the three functions handles overflow in a different way. The test names say which behaviour each one needs.',
        { list: [
          '`file_size(pages, page_size)`: total bytes, as a `u32`. If it does not fit, return `None`. Use `checked_mul`, the multiply version of `checked_add`.',
          '`turn_up(volume, step)`: a volume from 0 to 255 that stops at the top.',
          '`next_slot(slot)`: a ring of 256 slots, numbered 0 to 255. After 255 comes 0.',
        ] },
        { note: '`Option<u32>` in a return type means "either `Some` with a `u32` inside, or `None`". The tests compare with `Some(8192)` and `None` directly.' },
      ],
      starter: rs`
fn main() {
    println!("{:?}", file_size(10, 8192));
    println!("{:?}", file_size(1_000_000, 8192));
    println!("{}", turn_up(250, 10));
    println!("{}", next_slot(255));
}

// pages * page_size, or None if the result does not fit in a u32.
fn file_size(pages: u32, page_size: u32) -> Option<u32> {
    todo!()
}

// Turn the volume up by step, but never past 255.
fn turn_up(volume: u8, step: u8) -> u8 {
    todo!()
}

// The slot after this one. After 255 comes 0.
fn next_slot(slot: u8) -> u8 {
    todo!()
}
`,
      tests: rs`
    #[test]
    fn small_files_have_a_size() {
        assert_eq!(file_size(10, 8192), Some(81_920), "10 pages of 8192 bytes is Some(81920)");
    }

    #[test]
    fn huge_files_do_not_fit_in_a_u32() {
        assert_eq!(file_size(1_000_000, 8192), None, "8.192 billion does not fit in a u32, so None");
    }

    #[test]
    fn zero_pages_is_zero_bytes() {
        assert_eq!(file_size(0, 8192), Some(0), "0 pages is Some(0)");
    }

    #[test]
    fn volume_goes_up_normally() {
        assert_eq!(turn_up(100, 10), 110, "100 turned up by 10 is 110");
    }

    #[test]
    fn volume_stops_at_the_top() {
        assert_eq!(turn_up(250, 10), 255, "250 turned up by 10 should stop at 255");
        assert_eq!(turn_up(255, 255), 255, "the top stays the top");
    }

    #[test]
    fn slots_count_up() {
        assert_eq!(next_slot(7), 8, "the slot after 7 is 8");
    }

    #[test]
    fn slots_wrap_around_after_255() {
        assert_eq!(next_slot(255), 0, "the slot after 255 is 0");
    }
`,
      solution: rs`
fn main() {
    println!("{:?}", file_size(10, 8192));
    println!("{:?}", file_size(1_000_000, 8192));
    println!("{}", turn_up(250, 10));
    println!("{}", next_slot(255));
}

// pages * page_size, or None if the result does not fit in a u32.
fn file_size(pages: u32, page_size: u32) -> Option<u32> {
    pages.checked_mul(page_size)
}

// Turn the volume up by step, but never past 255.
fn turn_up(volume: u8, step: u8) -> u8 {
    volume.saturating_add(step)
}

// The slot after this one. After 255 comes 0.
fn next_slot(slot: u8) -> u8 {
    slot.wrapping_add(1)
}
`,
      why: [
        { name: '`pages.checked_mul(page_size)`',
          what: '`checked_mul` returns exactly the `Option<u32>` that the function promises.',
          why: 'The function must be able to say "this does not fit". A plain `pages * page_size` would panic in a debug build and give a wrong, wrapped number in a release build.' },
        { name: '`file_size` returns an `Option`',
          what: 'The function could return 0 or `u32::MAX` to mean "too big".',
          why: 'A special number can be mistaken for a real answer. Zero pages is a real answer of 0 bytes, as one test checks. With `Option`, the caller must look at `None` and decide, and lesson 1.10 shows how.' },
        { name: '`volume.saturating_add(step)`',
          what: '`saturating_add` adds and stops at 255 if the sum would be larger.',
          why: 'For a volume, "as loud as it goes" is the right answer to "turn it up past the top". You could write an `if` that checks first, but the method says the intent in one word and cannot get the edge case wrong.' },
        { name: '`slot.wrapping_add(1)`',
          what: '`wrapping_add(1)` adds 1, and 255 + 1 becomes 0.',
          why: 'A ring of 256 slots is exactly what wrapping arithmetic on a `u8` does. Writing `wrapping_` also tells the reader that going round is intended.' },
      ],
      hints: [
        'Each function is one line, a method call on the first argument. The table in the reading section lists the three methods.',
        '`file_size` must be able to say "does not fit", which is `None`. Which method returns an `Option`?',
        '`turn_up` stops at the limit (saturating). `next_slot` goes round in a circle (wrapping).',
        { code: rs`
fn file_size(pages: u32, page_size: u32) -> Option<u32> {
    pages.checked_mul(page_size)
}

fn turn_up(volume: u8, step: u8) -> u8 {
    volume.______(step)
}` },
      ],
      after: [
        'minipg will use `checked_` arithmetic wherever a number comes from outside (a file, a query). Bad input then becomes an error message instead of a crash or, worse, a wrong page read from disk.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-byte', q: 'Draw the byte 0000 0101 with the value of each bit place. What number is it, and what is it in hex?', draw: true,
          a: 'Places from left: 128, 64, 32, 16, 8, 4, 2, 1. The 1s are at 4 and 1, so it is 5. In hex: 0000 is 0, 0101 is 5, so 0x05.' },
        { id: 'r-sizes', q: 'How many bytes are `u8`, `u16`, `u32`, `u64`? Roughly how far can each count?', a: '1, 2, 4, 8 bytes. 255; 65 535; about 4.3 billion; about 18 billion billion. The `i` versions hold roughly half of that range on each side of zero.' },
        { id: 'r-twos', q: 'Why is the `i8` value -1 stored as 1111 1111?', a: 'In two\'s complement the top bit is worth -128 instead of +128. 1111 1111 is -128 + 127 = -1. The same bits read as a `u8` are 255.' },
        { id: 'r-overflow', q: 'What are the three ways to add without panicking on overflow, and when would you use each?', a: '`checked_add` returns `None` on overflow (treat it as an error). `saturating_add` stops at the max (volume, progress). `wrapping_add` goes round to 0 (counters, ring buffers, hashes). Plain `+` panics in a debug build.' },
      ],
    },
  ],
};
