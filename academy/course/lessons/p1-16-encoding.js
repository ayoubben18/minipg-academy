const rs = String.raw;

export default {
  goal: 'Turn numbers and records into bytes and back: byte order, fixed-size and variable-size fields, length prefixes, and decoding that never trusts its input.',
  sections: [
    {
      type: 'read', id: 'endianness', title: 'A number is four bytes, in some order',
      blocks: [
        'A file holds only bytes. To save a number you must decide which bytes to write, and in what order. Press Run.',
        { code: rs`
fn main() {
    let n: u32 = 0x01020304;
    println!("little endian: {:02x?}", n.to_le_bytes());
    println!("big endian:    {:02x?}", n.to_be_bytes());
    println!("this machine:  {:02x?}", n.to_ne_bytes());

    let back = u32::from_le_bytes([0x04, 0x03, 0x02, 0x01]);
    println!("back: {:#x}", back);
}`, run: true },
        { terms: [
          ['`0x01020304`', 'a number written in hex, as in lesson 1.2. Each pair of hex digits is one byte.'],
          ['`n.to_le_bytes()`', 'the bytes of `n` as an array, least significant byte first. `to_be_bytes` gives most significant first. `to_ne_bytes` gives this machine\'s own order.'],
          ['`[u8; 4]`', 'the type these methods return: an **array** of exactly 4 bytes. The length is part of the type, so the compiler knows it is always 4.'],
          ['`{:02x?}`', 'prints a list with `Debug` (the `?`), each number in hex (`x`), at least 2 digits wide with a leading zero (`02`)'],
          ['`u32::from_le_bytes([0x04, 0x03, 0x02, 0x01])`', 'the way back: builds a `u32` from 4 bytes in little-endian order'],
          ['`{:#x}`', 'prints in hex with a `0x` in front'],
        ] },
        'A `u32` is 4 bytes. **Little endian** stores the least significant byte first (the "little end"). **Big endian** stores the most significant byte first, the way you write numbers on paper.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="The number 0x01020304 stored in four bytes at addresses 0 to 3: little endian puts 04 03 02 01, big endian puts 01 02 03 04">
  <text x="20" y="25" class="mono">n = 0x01020304</text>
  <text x="20" y="45" class="lbl">01 is the most significant byte, 04 the least</text>
  <text x="200" y="75" class="lbl">address</text>
  <text x="285" y="75" text-anchor="middle" class="lbl">+0</text><text x="365" y="75" text-anchor="middle" class="lbl">+1</text><text x="445" y="75" text-anchor="middle" class="lbl">+2</text><text x="525" y="75" text-anchor="middle" class="lbl">+3</text>
  <text x="20" y="110" class="t">little endian</text><text x="20" y="127" class="lbl">x86, ARM, minipg files</text>
  <rect x="245" y="85" width="80" height="40" rx="3" class="hot"/><text x="285" y="110" text-anchor="middle" class="mono">04</text>
  <rect x="325" y="85" width="80" height="40" rx="3" class="box"/><text x="365" y="110" text-anchor="middle" class="mono">03</text>
  <rect x="405" y="85" width="80" height="40" rx="3" class="box"/><text x="445" y="110" text-anchor="middle" class="mono">02</text>
  <rect x="485" y="85" width="80" height="40" rx="3" class="box"/><text x="525" y="110" text-anchor="middle" class="mono">01</text>
  <text x="20" y="165" class="t">big endian</text><text x="20" y="182" class="lbl">network protocols</text>
  <rect x="245" y="140" width="80" height="40" rx="3" class="box"/><text x="285" y="165" text-anchor="middle" class="mono">01</text>
  <rect x="325" y="140" width="80" height="40" rx="3" class="box"/><text x="365" y="165" text-anchor="middle" class="mono">02</text>
  <rect x="405" y="140" width="80" height="40" rx="3" class="box"/><text x="445" y="165" text-anchor="middle" class="mono">03</text>
  <rect x="485" y="140" width="80" height="40" rx="3" class="hot"/><text x="525" y="165" text-anchor="middle" class="mono">04</text>
</svg>`, caption: 'Same number, same four bytes, opposite order. The reader must use the order the writer used.' },
        'Both orders work, as long as the writer and the reader use the same one. If you write little endian and read big endian, 1 becomes 16 777 216.',
        { mem: 'Your CPU (x86 or ARM) keeps integers in memory little endian, so `to_le_bytes` is a plain copy of the 4 bytes that are already there, and `to_ne_bytes` ("native") is the same thing on this machine. Picking little endian for minipg files costs nothing, and writing it down in the code (`le`) means a file still reads correctly on a big-endian machine.', title: 'Little endian is the native order' },
        { h: 'Doing it by hand' },
        '`to_le_bytes` uses ordinary integer operations. The lowest byte of a number is its lowest 8 bits, and `n as u8` keeps those. Shift right by 8 to bring the next byte down, and so on.',
        { code: rs`
let n: u32 = 0x01020304;
let b0 = n as u8;          // 0x04: the lowest 8 bits
let b1 = (n >> 8) as u8;   // 0x03
let b2 = (n >> 16) as u8;  // 0x02
let b3 = (n >> 24) as u8;  // 0x01
println!("{:02x} {:02x} {:02x} {:02x}", b0, b1, b2, b3);
let back = (b0 as u32) | (b1 as u32) << 8 | (b2 as u32) << 16 | (b3 as u32) << 24;
println!("{:#x}", back);`, run: true, wrap: true },
        'The way back needs two more bit operators. `x << 8` shifts the bits left by 8 places, which moves a byte up one position. `a | b` is **bitwise or**: each bit of the result is 1 if that bit is 1 in either number. The four shifted bytes never overlap, so `|` puts them side by side. Each byte is widened to `u32` with `as u32` before the shift, so there is room for the bits to move.',
        { pg: 'The Postgres wire protocol (how `psql` talks to the server) sends every integer big endian, the traditional "network byte order". Postgres data files on disk use the machine\'s native order, which is why you cannot copy a data directory between machines with different byte orders. minipg will use little endian on disk, and big endian when it speaks the wire protocol at the end of the course.' },
      ],
    },
    {
      type: 'quiz', id: 'check-endian',
      questions: [
        { id: 'q-le', q: 'What does this print?', wrap: true, code: rs`
let n: u16 = 0x1234;
println!("{:02x?}", n.to_le_bytes());`,
          choices: ['`[12, 34]`', '`[34, 12]`', '`[0x1234]`'], answer: 1,
          explain: 'Little endian puts the least significant byte, `0x34`, first.' },
        { id: 'q-mix', q: 'A file holds the bytes `01 00 00 00`. You read them with `u32::from_be_bytes`. What number do you get?', choices: ['1', '16 777 216 (0x01000000)', '256'], answer: 1,
          explain: 'Big endian treats the first byte as the most significant, so `01` lands in the top byte, giving `0x01000000`. The writer meant 1 in little endian, so the reader gets the wrong number.' },
        { id: 'q-shift', q: 'What is `(0xAABBCCDDu32 >> 16) as u8`?', choices: ['`0xAA`', '`0xBB`', '`0xCC`'], answer: 1,
          explain: 'Shifting right by 16 leaves `0xAABB`. `as u8` keeps the lowest 8 bits, which are `0xBB`.' },
      ],
    },
    {
      type: 'task', id: 't-numbers', kind: 'build', title: 'Encode a number as bytes',
      file: 'p1_16a_numbers.rs',
      blocks: [
        'Write the byte conversions **by hand**, with shifts and `as u8`, so you see how they work. (The tests compare your answers with the standard library\'s `to_le_bytes`.)',
        { steps: [
          '`u32_to_le`: a `u32` to its 4 bytes, least significant first.',
          '`u32_from_le`: the 4 bytes back to the `u32`.',
          '`u16_to_be`: a `u16` to its 2 bytes, most significant first.',
        ] },
        'The `hex` helper is already written, so `main` can show you the bytes.',
      ],
      newHere: [
        { name: '`fn hex(bytes: &[u8]) -> String`', what: '`hex` is a finished helper. It turns each byte into two hex digits with `format!("{b:02x}")`, collects them into a `Vec<String>`, and joins them with spaces.' },
        { name: '`[u8; 4]` and `[u8; 2]`', what: '`[u8; 4]` is an array type of exactly 4 bytes, and `[u8; 2]` of exactly 2. The length is part of the type, so a function returning `[u8; 4]` must return exactly four bytes.' },
        { name: '`b: [u8; 4]` and `b[0]`', what: '`u32_from_le` takes the array by value. `b[0]` reads its first byte, `b[3]` its last.' },
        { name: '`[1u32, 258, 0xDEADBEEF]`', what: '`[1u32, 258, 0xDEADBEEF]` is an array of numbers. The `u32` after `1` is a type suffix, so the whole array holds `u32`s. `0xDEADBEEF` is a hex literal.' },
        { name: '`{n:>10}`', what: '`{n:>10}` prints `n` right-aligned in a field 10 characters wide, so the numbers line up in a column.' },
        { name: '`>>`, `<<`, `|` and `as u8`', what: '`>>` shifts bits right and `<<` shifts them left, as in the read section. `|` combines bits, and `as u8` keeps the lowest 8 bits.' },
        { name: '`u32::MAX` and `5432u16.to_be_bytes()` in the tests', what: '`u32::MAX` is the largest `u32`, 4,294,967,295. The tests compare your arrays with the standard library\'s answers.' },
      ],
      why: [
        { name: '`[n as u8, (n >> 8) as u8, (n >> 16) as u8, (n >> 24) as u8]`',
          what: 'The function builds an array and returns it in one expression. Each item shifts the wanted byte down to the lowest 8 bits, and `as u8` keeps only those.',
          why: '`as u8` cuts off the higher bits, as lesson 1.2 showed. That cutting is exactly what we want here, so no masking with `& 0xff` is needed.' },
        { name: 'Each byte is widened before the shift',
          what: '`(b[1] as u32) << 8` turns the byte into a `u32` before it is shifted up.',
          why: 'A `u8` has only 8 bits. Shifting it left by 8 would push every bit out, and Rust treats a shift that large as an overflow and panics in debug builds. As a `u32`, the bits have room to move.' },
        { name: '`|` to combine the parts',
          what: 'Bitwise or puts the four shifted bytes together into one number.',
          why: 'The parts never share a bit, so `+` would give the same result. `|` says "combine bits", which is the intent, and it can never overflow.' },
        { name: 'No extra parentheses around `<<`',
          what: '`(b[1] as u32) << 8 | ...` works as written.',
          why: 'Rust does `<<` before `|`, so each part is shifted before the parts are combined.' },
        { name: '`[(n >> 8) as u8, n as u8]` for big endian',
          what: 'The high byte comes first, then the low byte.',
          why: 'Big endian is the same bytes in the opposite order. Only the order inside the array changes.' },
        { name: 'The functions return arrays',
          what: '`u32_to_le` returns a `[u8; 4]`, and `u16_to_be` returns a `[u8; 2]`.',
          why: 'A `Vec<u8>` would need a heap allocation. The size here is always the same, so an array fits, and its type promises the length. This matches what `to_le_bytes` returns.' },
      ],
      starter: rs`
// Shows bytes as hex pairs: [1, 255] -> "01 ff".
fn hex(bytes: &[u8]) -> String {
    let parts: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
    parts.join(" ")
}

// The 4 bytes of n, least significant byte first (little endian).
// Do it with >> and as u8, not with to_le_bytes.
fn u32_to_le(n: u32) -> [u8; 4] {
    todo!()
}

// The opposite: 4 little-endian bytes back to the number.
// Do it with as u32, << and |, not with from_le_bytes.
fn u32_from_le(b: [u8; 4]) -> u32 {
    todo!()
}

// The 2 bytes of n, most significant byte first (big endian).
fn u16_to_be(n: u16) -> [u8; 2] {
    todo!()
}

fn main() {
    for n in [1u32, 258, 0xDEADBEEF] {
        let bytes = u32_to_le(n);
        println!("{n:>10} -> {} -> {}", hex(&bytes), u32_from_le(bytes));
    }
    println!("5432 big endian: {}", hex(&u16_to_be(5432)));
}
`,
      tests: rs`
    #[test]
    fn one_is_a_one_then_three_zeros() {
        assert_eq!(u32_to_le(1), [1, 0, 0, 0], "1 in little endian should be [1, 0, 0, 0]");
    }

    #[test]
    fn u32_to_le_puts_the_lowest_byte_first() {
        assert_eq!(u32_to_le(0x01020304), [0x04, 0x03, 0x02, 0x01], "0x01020304 should become [04, 03, 02, 01]");
        assert_eq!(u32_to_le(258), [2, 1, 0, 0], "258 is 1 * 256 + 2, so [2, 1, 0, 0]");
    }

    #[test]
    fn u32_to_le_matches_the_standard_library() {
        for n in [0u32, 255, 256, 65535, 0xDEADBEEF, u32::MAX] {
            assert_eq!(u32_to_le(n), n.to_le_bytes(), "u32_to_le({n}) should equal {n}.to_le_bytes()");
        }
    }

    #[test]
    fn u32_from_le_reverses_u32_to_le() {
        assert_eq!(u32_from_le([0x04, 0x03, 0x02, 0x01]), 0x01020304, "[04, 03, 02, 01] should decode to 0x01020304");
        for n in [0u32, 1, 258, 0xDEADBEEF, u32::MAX] {
            assert_eq!(u32_from_le(n.to_le_bytes()), n, "decoding the bytes of {n} should give {n} back");
        }
    }

    #[test]
    fn u16_to_be_puts_the_highest_byte_first() {
        assert_eq!(u16_to_be(0x1234), [0x12, 0x34], "0x1234 in big endian should be [12, 34]");
        assert_eq!(u16_to_be(5432), 5432u16.to_be_bytes(), "u16_to_be(5432) should equal 5432.to_be_bytes()");
    }
`,
      solution: rs`
// Shows bytes as hex pairs: [1, 255] -> "01 ff".
fn hex(bytes: &[u8]) -> String {
    let parts: Vec<String> = bytes.iter().map(|b| format!("{b:02x}")).collect();
    parts.join(" ")
}

// The 4 bytes of n, least significant byte first (little endian).
// Do it with >> and as u8, not with to_le_bytes.
fn u32_to_le(n: u32) -> [u8; 4] {
    [n as u8, (n >> 8) as u8, (n >> 16) as u8, (n >> 24) as u8]
}

// The opposite: 4 little-endian bytes back to the number.
// Do it with as u32, << and |, not with from_le_bytes.
fn u32_from_le(b: [u8; 4]) -> u32 {
    (b[0] as u32) | (b[1] as u32) << 8 | (b[2] as u32) << 16 | (b[3] as u32) << 24
}

// The 2 bytes of n, most significant byte first (big endian).
fn u16_to_be(n: u16) -> [u8; 2] {
    [(n >> 8) as u8, n as u8]
}

fn main() {
    for n in [1u32, 258, 0xDEADBEEF] {
        let bytes = u32_to_le(n);
        println!("{n:>10} -> {} -> {}", hex(&bytes), u32_from_le(bytes));
    }
    println!("5432 big endian: {}", hex(&u16_to_be(5432)));
}
`,
      hints: [
        '`n as u8` keeps the lowest 8 bits of `n` and throws the rest away. That is byte 0 in little endian.',
        'To get the next byte, shift it down first: `(n >> 8) as u8`. Then `>> 16` and `>> 24`. Put the four results in an array literal `[a, b, c, d]`.',
        'Going back, widen each byte to `u32` before shifting it up (a `u8` shifted by 8 would overflow): `(b[1] as u32) << 8`. Combine the four parts with `|` (bitwise or). The parts never overlap.',
        'Big endian is the same idea in the other order: the high byte `(n >> 8) as u8` first, then `n as u8`.',
        { code: rs`
fn u32_to_le(n: u32) -> [u8; 4] {
    [n as u8, (n >> 8) as u8, /* two more */]
}

fn u32_from_le(b: [u8; 4]) -> u32 {
    (b[0] as u32) | (b[1] as u32) << 8 | /* two more */
}` },
      ],
      after: [
        'From here on, use `to_le_bytes` and `from_le_bytes`. They make the byte order clear in the code and compile to a plain copy.',
      ],
    },
    {
      type: 'read', id: 'records', title: 'Records: fixed and variable size',
      blocks: [
        'A row of a table is a **record**, several fields stored together. The example to put in a file is `id = 7, name = "bob"`.',
        'You cannot write the `String` itself. In memory a `String` is a pointer, a length and a capacity. The pointer is an address in this process that means nothing on disk or in the next run. You must write the **bytes of the text**.',
        { svg: `<svg viewBox="0 0 640 235" role="img" aria-label="In memory, the record holds id 7 and a String made of pointer, length and capacity pointing to the heap bytes b o b. Encoded, it becomes 4 bytes of id, 4 bytes of length 3, then the 3 name bytes: 11 bytes in a row">
  <text x="20" y="20" class="lbl">in memory: struct Record</text>
  <rect x="20" y="30" width="80" height="40" rx="3" class="box"/><text x="60" y="55" text-anchor="middle" class="mono">id: 7</text>
  <rect x="100" y="30" width="80" height="40" rx="3" class="box"/><text x="140" y="55" text-anchor="middle" class="mono">ptr</text>
  <rect x="180" y="30" width="70" height="40" rx="3" class="box"/><text x="215" y="55" text-anchor="middle" class="mono">len 3</text>
  <rect x="250" y="30" width="70" height="40" rx="3" class="box"/><text x="285" y="55" text-anchor="middle" class="mono">cap 3</text>
  <path class="arrow" d="M140 70 V95 H398"/>
  <text x="400" y="20" class="lbl">heap</text>
  <rect x="400" y="80" width="120" height="30" rx="3" class="box"/><text x="460" y="100" text-anchor="middle" class="mono">b o b</text>
  <text x="20" y="150" class="lbl">encoded: Vec&lt;u8&gt;, 11 bytes, no pointers</text>
  <rect x="20" y="160" width="200" height="40" rx="3" class="hot"/><text x="120" y="185" text-anchor="middle" class="mono">07 00 00 00</text>
  <rect x="220" y="160" width="200" height="40" rx="3" class="lend"/><text x="320" y="185" text-anchor="middle" class="mono">03 00 00 00</text>
  <rect x="420" y="160" width="150" height="40" rx="3" class="ok"/><text x="495" y="185" text-anchor="middle" class="mono">62 6f 62</text>
  <text x="120" y="220" text-anchor="middle" class="lbl">id: u32 LE, fixed 4</text>
  <text x="320" y="220" text-anchor="middle" class="lbl">name length: u32 LE</text>
  <text x="495" y="220" text-anchor="middle" class="lbl">name bytes (UTF-8)</text>
</svg>`, caption: 'Encoding replaces the pointer with the data it points to. The length goes first, so a reader knows where the name ends.' },
        { h: 'Fixed size and variable size' },
        'The `id` is **fixed size**: a `u32` is always 4 bytes, so the reader knows the id is bytes 0 to 4 without looking. The name is **variable size**: "bob" is 3 bytes, "alexandra" is 9. The reader needs to know where it stops, and there are two common ways to mark that.',
        { table: { head: ['Way', 'Looks like', 'Good', 'Bad'], rows: [
          ['terminator', '`62 6f 62 00`', 'simple', 'the text cannot contain a 0 byte, and finding the end means scanning'],
          ['**length prefix**', '`03 00 00 00 62 6f 62`', 'any bytes allowed, and a reader can jump past it', '4 extra bytes'],
        ] } },
        'C strings use a terminator. Almost every file format and protocol uses a length prefix, and so will minipg. Encoding with `Vec<u8>` is then three appends:',
        { code: rs`
fn main() {
    let id: u32 = 7;
    let name = "bob";

    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(&id.to_le_bytes());
    out.extend_from_slice(&(name.len() as u32).to_le_bytes());
    out.extend_from_slice(name.as_bytes());

    println!("{} bytes: {:02x?}", out.len(), out);
}`, run: true },
        { terms: [
          ['`out.extend_from_slice(&bytes)`', 'adds a copy of every byte of a slice to the end of the `Vec`. `&` turns the `[u8; 4]` array into a slice.'],
          ['`(name.len() as u32)`', '`len()` is a `usize`, which is 8 bytes on a 64-bit machine. The format stores the length in 4 bytes, so we convert it to `u32` first.'],
          ['`name.as_bytes()`', 'the UTF-8 bytes of the text, as a `&[u8]`. Nothing is copied until `extend_from_slice` copies them.'],
        ] },
        { mem: 'After encoding, the record is one flat run of bytes with no pointers inside. It can go to a file, over a network, or into an 8 KiB page, and come back unchanged in another process. Turning a value with pointers into a flat sequence of bytes is called **serialization**.', title: 'Flat bytes, no pointers' },
        { pg: 'A Postgres row on disk is a **heap tuple**. It has a 23-byte header (transaction ids, flags, a null bitmap), then the columns one after another. Fixed-size columns such as `integer` are stored as their 4 bytes, aligned. Variable-size columns such as `text` are stored as **varlena**, a length header (4 bytes, or 1 byte for short values) followed by the bytes. Your record uses the same layout on a small scale.' },
      ],
    },
    {
      type: 'task', id: 't-record', kind: 'build', title: 'Encode a record',
      file: 'p1_16b_record.rs',
      blocks: [
        'Encode a `Record` into bytes, with this layout. Every number is little endian.',
        { table: { head: ['Offset', 'Size', 'Field'], rows: [
          ['0', '4', '`id` as a `u32`'],
          ['4', '4', 'length of the name in **bytes**, as a `u32`'],
          ['8', 'that length', 'the name\'s UTF-8 bytes'],
        ] } },
        'Also write `encoded_len`, which returns how many bytes `encode` will produce without encoding anything. A page will use it to check whether a row fits.',
      ],
      newHere: [
        { name: '`impl Record { fn encoded_len(&self) ... fn encode(&self) ... }`', what: 'These are methods on `Record`, as in lesson 1.9. Both only read the record, so they take `&self`.' },
        { name: '`println!("{:02x?}", bytes)`', what: 'This line prints the `Vec<u8>` as a list of two-digit hex numbers, as in the read section.' },
        { name: '`b\'a\'` in the tests', what: '`b\'a\'` is 97, the number of the ASCII character `a`, as a `u8`. This is called a **byte literal**.' },
        { name: '`&r.encode()[0..4]` in the tests', what: '`&r.encode()[0..4]` encodes, then borrows the slice of bytes 0 to 3. The end, 4, is left out. The test compares it with `&[0x04, 0x03, 0x02, 0x01]`.' },
        { name: '`String::new()` in the tests', what: '`String::new()` gives an empty `String`, to test a record whose name has no bytes.' },
        { name: '`Vec::with_capacity(n)` and `out.extend_from_slice(...)`', what: '`with_capacity` makes an empty `Vec` with room for `n` items already allocated. `extend_from_slice` adds a copy of a slice\'s items to the end.' },
      ],
      why: [
        { name: '`4 + 4 + self.name.len()`',
          what: 'The size is two fixed 4-byte fields plus the name\'s length in bytes.',
          why: '`len()` counts bytes, and the file stores bytes. `chars().count()` would count characters and be wrong for `café`, as the test checks.' },
        { name: '`Vec::with_capacity(self.encoded_len())`',
          what: 'This allocates the exact size once.',
          why: '`Vec::new()` would also work, but it starts empty and grows as bytes arrive, copying its contents each time it grows (lesson 1.5). We know the final size, so we ask for it up front.' },
        { name: '`out.extend_from_slice(&self.id.to_le_bytes())`',
          what: '`to_le_bytes` gives a `[u8; 4]`. The `&` borrows it as a slice, which is what `extend_from_slice` takes.',
          why: 'We use `to_le_bytes` here because you wrote the same thing by hand in the last task. From now on the library version says the byte order in its name.' },
        { name: '`(self.name.len() as u32)`',
          what: '`as u32` converts the `usize` length into the 4-byte `u32` the format uses.',
          why: 'The size of `usize` depends on the machine, and a file format must be the same everywhere. `as` cuts off silently, so a name over 4 GB would get a wrong length, and we accept that here. `u32::try_from(len)` would report it as an error.' },
        { name: 'The length is a `u32`',
          what: 'The length field is 4 bytes.',
          why: 'A one-byte `u8` length would limit names to 255 bytes. Four bytes allow up to 4 GB. Postgres uses a 4-byte length header for long values too.' },
        { name: '`self.name.as_bytes()`',
          what: '`as_bytes` gives a `&[u8]` view of the name\'s bytes. `extend_from_slice` copies them into `out`.',
          why: 'A `String` is already UTF-8 bytes, so no conversion is needed. The view costs nothing.' },
      ],
      starter: rs`
struct Record {
    id: u32,
    name: String,
}

impl Record {
    // How many bytes encode() produces: 4 (id) + 4 (length) + the name bytes.
    fn encoded_len(&self) -> usize {
        todo!()
    }

    // [id: u32 LE][name length in bytes: u32 LE][name bytes]
    fn encode(&self) -> Vec<u8> {
        todo!()
    }
}

fn main() {
    let r = Record { id: 7, name: "bob".to_string() };
    let bytes = r.encode();
    println!("{} encodes to {} bytes (expected {}):", r.name, bytes.len(), r.encoded_len());
    println!("{:02x?}", bytes);
}
`,
      tests: rs`
    #[test]
    fn a_record_encodes_to_id_then_length_then_name() {
        let r = Record { id: 1, name: "ab".to_string() };
        assert_eq!(r.encode(), vec![1, 0, 0, 0, 2, 0, 0, 0, b'a', b'b'],
            "id 1, name ab should encode as [1,0,0,0] then [2,0,0,0] then the bytes of ab");
    }

    #[test]
    fn the_id_is_little_endian() {
        let r = Record { id: 0x01020304, name: String::new() };
        assert_eq!(&r.encode()[0..4], &[0x04, 0x03, 0x02, 0x01], "the id should be stored little endian, lowest byte first");
    }

    #[test]
    fn an_empty_name_still_has_a_length() {
        let r = Record { id: 9, name: String::new() };
        assert_eq!(r.encode(), vec![9, 0, 0, 0, 0, 0, 0, 0], "an empty name should encode as a length of 0 and no name bytes");
    }

    #[test]
    fn the_length_counts_bytes_not_characters() {
        let r = Record { id: 1, name: "caf\u{e9}".to_string() };
        let bytes = r.encode();
        assert_eq!(&bytes[4..8], &[5, 0, 0, 0], "caf plus an accented e is 4 characters but 5 bytes; the length should be 5");
        assert_eq!(bytes.len(), 13, "4 + 4 + 5 bytes should be 13 in total");
    }

    #[test]
    fn encoded_len_matches_encode() {
        for name in ["", "a", "alexandra", "caf\u{e9}"] {
            let r = Record { id: 3, name: name.to_string() };
            assert_eq!(r.encoded_len(), r.encode().len(), "encoded_len should equal encode().len() for the name {name:?}");
        }
    }
`,
      solution: rs`
struct Record {
    id: u32,
    name: String,
}

impl Record {
    // How many bytes encode() produces: 4 (id) + 4 (length) + the name bytes.
    fn encoded_len(&self) -> usize {
        4 + 4 + self.name.len()
    }

    // [id: u32 LE][name length in bytes: u32 LE][name bytes]
    fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.encoded_len());
        out.extend_from_slice(&self.id.to_le_bytes());
        out.extend_from_slice(&(self.name.len() as u32).to_le_bytes());
        out.extend_from_slice(self.name.as_bytes());
        out
    }
}

fn main() {
    let r = Record { id: 7, name: "bob".to_string() };
    let bytes = r.encode();
    println!("{} encodes to {} bytes (expected {}):", r.name, bytes.len(), r.encoded_len());
    println!("{:02x?}", bytes);
}
`,
      hints: [
        'Start with `encoded_len`: the two fixed parts are 4 bytes each, and `self.name.len()` is the name\'s length in bytes, which is what you need. The number of characters can be different.',
        'In `encode`, make an empty `Vec<u8>` and append to it. `out.extend_from_slice(&some_array)` appends all the bytes of an array or slice.',
        'The id is `self.id.to_le_bytes()`. The length is a `usize`, so convert it first: `(self.name.len() as u32).to_le_bytes()`. The name bytes are `self.name.as_bytes()`.',
        'Bonus: `Vec::with_capacity(self.encoded_len())` allocates the exact size once, so the Vec never has to grow (remember how Vec growth copies).',
        { code: rs`
fn encode(&self) -> Vec<u8> {
    let mut out = Vec::with_capacity(self.encoded_len());
    out.extend_from_slice(&self.id.to_le_bytes());
    // the length, as a u32 in little endian
    // the name bytes
    out
}` },
      ],
      after: [
        'minipg will do nearly the same in its "rows as bytes" lesson. A row becomes a `Vec<u8>`, and pages store those bytes.',
      ],
    },
    {
      type: 'read', id: 'decoding', title: 'Decoding: check every byte',
      blocks: [
        'Decoding walks the bytes with a position called the **offset**. It reads 4 bytes for the id, 4 for the length, then that many bytes for the name. Several records can sit back to back. After decoding one, the offset tells you where the next starts.',
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="Two encoded records back to back in one byte buffer. The decoder reads id, length and name of the first, which uses 11 bytes, then continues at offset 11 for the second">
  <text x="20" y="20" class="lbl">one buffer, two records</text>
  <rect x="20" y="30" width="80" height="36" rx="3" class="hot"/><text x="60" y="53" text-anchor="middle" class="mono">id 7</text>
  <rect x="100" y="30" width="80" height="36" rx="3" class="lend"/><text x="140" y="53" text-anchor="middle" class="mono">len 3</text>
  <rect x="180" y="30" width="80" height="36" rx="3" class="ok"/><text x="220" y="53" text-anchor="middle" class="mono">bob</text>
  <rect x="260" y="30" width="80" height="36" rx="3" class="hot"/><text x="300" y="53" text-anchor="middle" class="mono">id 8</text>
  <rect x="340" y="30" width="80" height="36" rx="3" class="lend"/><text x="380" y="53" text-anchor="middle" class="mono">len 5</text>
  <rect x="420" y="30" width="130" height="36" rx="3" class="ok"/><text x="485" y="53" text-anchor="middle" class="mono">alice</text>
  <text x="20" y="85" class="lbl">0</text><text x="100" y="85" class="lbl">4</text><text x="180" y="85" class="lbl">8</text><text x="260" y="85" class="lbl">11</text><text x="340" y="85" class="lbl">15</text><text x="420" y="85" class="lbl">19</text><text x="545" y="85" class="lbl">24</text>
  <path class="arrow-o" d="M60 110 H255"/><text x="60" y="128" class="lbl">decode: record 1, used 11 bytes</text>
  <path class="arrow-o" d="M300 150 H545"/><text x="300" y="168" class="lbl">decode(&amp;bytes[11..]): record 2, used 13</text>
</svg>`, caption: 'Decoding returns the record and how many bytes it used, so the caller can move on to the next one.' },
        'The bytes come from a file, and files get cut short by crashes or corrupted by bugs. A decoder must check everything before it reads it. Slicing past the end (for example `bytes[0..4]` on a 2-byte slice) **panics**. `bytes.get(0..4)` returns `None` instead, which you can turn into an error.',
        { code: rs`
fn read_u32(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at + 4)?; // None if there are not 4 bytes there
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn main() {
    let bytes = [7, 0, 0, 0, 3, 0];
    println!("{:?}", read_u32(&bytes, 0)); // Some(7)
    println!("{:?}", read_u32(&bytes, 4)); // None: only 2 bytes left
}`, run: true },
        { terms: [
          ['`bytes.get(at..at + 4)`', 'the 4 bytes starting at `at`, as an `Option<&[u8]>`. It is `None` when the range does not fit.'],
          ['`?` on the `Option`', 'returns `None` from `read_u32` at once, as in lesson 1.13'],
          ['`[b[0], b[1], b[2], b[3]]`', 'builds a `[u8; 4]` array from the slice, because `from_le_bytes` takes an array. The `get` above made sure all four indexes exist.'],
        ] },
        'The name bytes need one more check: they must be valid UTF-8 to become a `String`. `String::from_utf8(vec)` checks that and returns a `Result`.',
        { mem: 'Decoding copies bytes out of the buffer into a new `String` on the heap. Real databases often avoid that copy. They hand out a `&str` or `&[u8]` that points straight into the page in memory. You will see that idea again with the buffer pool.', title: 'Decoding copies' },
        { philosophy: 'Errors are values. A truncated or corrupt record is something you should expect on disk, so `decode` returns `Result` with its own error enum and never panics on bad input.', title: 'Never panic on bad input' },
      ],
    },
    {
      type: 'quiz', id: 'check-records',
      questions: [
        { id: 'q-len', q: 'How many bytes does the record `id = 1, name = "hello"` take in our format?', choices: ['9', '13', '17'], answer: 1,
          explain: '4 bytes of id, 4 bytes of length and 5 bytes of name make 13.' },
        { id: 'q-get', q: 'What does this print?', wrap: true, code: rs`
let bytes = [1u8, 2, 3];
println!("{:?}", bytes.get(1..5));`,
          choices: ['`Some([2, 3])`', '`None`', 'It panics'], answer: 1,
          explain: '`get` with a range returns `None` when the range goes past the end. `&bytes[1..5]` would panic instead.' },
        { id: 'q-pointer', q: 'Why can you not write the 24 bytes of a `String` value (pointer, length, capacity) to a file?', choices: ['They are too big', 'The pointer is a memory address that means nothing on disk or in another run', 'Rust does not allow writing structs'], answer: 1,
          explain: 'The text lives on the heap. The `String` only points to it. Encoding must copy the bytes the pointer points to, with a length in front.' },
      ],
    },
    {
      type: 'task', id: 't-decode', kind: 'build', title: 'Decode it back',
      file: 'p1_16c_decode.rs',
      blocks: [
        '`encode` is done (it is the solution of the last task). Write the way back, without ever panicking on bad bytes.',
        { steps: [
          '`read_u32`: the little-endian `u32` at offset `at`, or `None` if there are not 4 bytes there.',
          '`decode`: one record from the start of `bytes`, plus how many bytes it used. Not enough bytes is `TooShort`. A name that is not valid UTF-8 is `BadUtf8`.',
          '`decode_all`: every record in a buffer of records placed back to back.',
        ] },
      ],
      newHere: [
        { name: '`enum DecodeError { TooShort, BadUtf8 }`', what: '`DecodeError` is our own error type, with one variant per way decoding can fail. It derives `Debug` and `PartialEq` so tests can compare and print it.' },
        { name: '`Result<(Record, usize), DecodeError>`', what: 'The `Ok` holds a tuple of the record and the number of bytes it used. The `Err` holds a `DecodeError`.' },
        { name: '`Record { ... }.encode()`', what: '`Record { ... }.encode()` builds a record and calls a method on it at once, without a variable.' },
        { name: '`buf.extend(...)`', what: '`buf.extend(...)` adds every item of another collection to the end of the `Vec`. It takes that collection by value.' },
        { name: '`&buf[..6]`', what: '`&buf[..6]` is a slice of the first 6 bytes. `main` uses it to fake a record cut short by a crash.' },
        { name: '`Record { id, name: ... }` in the tests', what: '`id` alone means `id: id`, when a variable has the same name as the field. This is called field init shorthand.' },
        { name: '`bytes.get(range)` and `?` on `Option`', what: '`get` returns `None` where indexing would panic, and `?` returns that `None` early. Both come from the read section.' },
        { name: '`option.ok_or(err)`', what: '`option.ok_or(err)` turns an `Option` into a `Result`. `Some(x)` becomes `Ok(x)`, and `None` becomes `Err(err)`.' },
        { name: '`String::from_utf8(vec)`', what: '`String::from_utf8(vec)` turns a `Vec<u8>` into a `String` if the bytes are valid UTF-8. It returns a `Result`.' },
        { name: '`result.map_err(|_| ...)`', what: '`result.map_err(|_| ...)` replaces the error inside an `Err` with another one and leaves an `Ok` alone. `|_|` is a closure that ignores its argument.' },
      ],
      why: [
        { name: '`bytes.get(at..at.checked_add(4)?)?`',
          what: '`at.checked_add(4)` adds and gives `None` if the sum would not fit in a `usize`. The second `?` returns `None` if the range is past the end.',
          why: 'The hint version, `at + 4`, passes every test. With an absurd `at` close to the largest `usize`, `at + 4` would overflow and panic, and `checked_add` turns that case into `None` too. A decoder should not panic on any input.' },
        { name: '`u32::from_le_bytes([b[0], b[1], b[2], b[3]])`',
          what: 'This copies the four bytes of the slice into an array and builds the number.',
          why: '`from_le_bytes` takes a `[u8; 4]`, and `b` is a slice. Indexing is safe here because `get` already checked that `b` has 4 bytes. `b.try_into().unwrap()` is another way, which needs more explaining.' },
        { name: '`.ok_or(DecodeError::TooShort)?`',
          what: '`ok_or` turns the `None` from `read_u32` into `Err(TooShort)`, then `?` returns it.',
          why: '`read_u32` returns `Option`, but `decode` returns `Result`. The `?` on a `Result` needs a `Result`, so we convert first.' },
        { name: '`as usize` on the length',
          what: 'The length is stored as a `u32`. Ranges and indexes need a `usize`.',
          why: 'On a 64-bit machine every `u32` fits in a `usize`, so nothing is lost. `8 + len` cannot overflow there either.' },
        { name: '`bytes.get(8..end).ok_or(DecodeError::TooShort)?`',
          what: 'This gets the name\'s bytes, or `TooShort` if the buffer ends early.',
          why: 'A corrupt length of 4 billion gives a range far past the end. `get` returns `None` for it, so the decoder reports `TooShort` instead of crashing.' },
        { name: '`String::from_utf8(name_bytes.to_vec())`',
          what: '`to_vec` copies the bytes into a new `Vec<u8>`. `from_utf8` checks them and keeps that same heap block as the `String`.',
          why: 'The `String` must own its bytes, so one copy is needed. `std::str::from_utf8(name_bytes)` checks without copying, but you would then copy with `.to_string()` anyway.' },
        { name: '`.map_err(|_| DecodeError::BadUtf8)?`',
          what: '`map_err` replaces the standard UTF-8 error with our `BadUtf8`, then `?` returns it.',
          why: 'Callers then deal with one error type, `DecodeError`. The original error says where the bad byte was, which we do not need here, so `|_|` ignores it.' },
        { name: '`Ok((Record { id, name }, end))`',
          what: '`decode` returns the record and `end`, the number of bytes it used.',
          why: 'The caller needs the length to find the next record. Returning it with the record means the caller does not have to work it out again.' },
        { name: '`while at < bytes.len()` in `decode_all`',
          what: 'The loop decodes from `&bytes[at..]`, pushes the record, and moves `at` forward by the bytes used.',
          why: '`&bytes[at..]` cannot panic, because the loop runs only while `at` is inside the buffer. The `?` stops at the first broken record, so a half-written last record gives `TooShort`.' },
        { name: 'Errors are a `DecodeError` enum',
          what: 'Each failure is a variant.',
          why: 'A caller can `match` on a variant to decide what to do, and a test can compare it exactly. A message string can only be read.' },
      ],
      starter: rs`
#[derive(Debug, PartialEq)]
struct Record {
    id: u32,
    name: String,
}

#[derive(Debug, PartialEq)]
enum DecodeError {
    TooShort, // the bytes end before the record does
    BadUtf8,  // the name bytes are not valid UTF-8
}

impl Record {
    // [id: u32 LE][name length in bytes: u32 LE][name bytes]
    fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + self.name.len());
        out.extend_from_slice(&self.id.to_le_bytes());
        out.extend_from_slice(&(self.name.len() as u32).to_le_bytes());
        out.extend_from_slice(self.name.as_bytes());
        out
    }
}

// The little-endian u32 at offset at, or None if there are not 4 bytes there.
fn read_u32(bytes: &[u8], at: usize) -> Option<u32> {
    todo!()
}

// Decode one record from the start of bytes.
// Returns the record and how many bytes it used.
fn decode(bytes: &[u8]) -> Result<(Record, usize), DecodeError> {
    todo!()
}

// Decode every record in a buffer of records placed back to back.
fn decode_all(bytes: &[u8]) -> Result<Vec<Record>, DecodeError> {
    todo!()
}

fn main() {
    let mut buf = Record { id: 7, name: "bob".to_string() }.encode();
    buf.extend(Record { id: 8, name: "alice".to_string() }.encode());
    println!("{} bytes: {:02x?}", buf.len(), buf);

    match decode_all(&buf) {
        Ok(records) => {
            for r in records {
                println!("id {} name {}", r.id, r.name);
            }
        }
        Err(e) => println!("error: {e:?}"),
    }
    println!("cut short: {:?}", decode(&buf[..6]));
    println!("bad text:  {:?}", decode(&[1, 0, 0, 0, 1, 0, 0, 0, 0xff]));
}
`,
      tests: rs`
    fn rec(id: u32, name: &str) -> Record {
        Record { id, name: name.to_string() }
    }

    #[test]
    fn read_u32_reads_little_endian_at_an_offset() {
        let bytes = [0xff, 7, 0, 0, 0];
        assert_eq!(read_u32(&bytes, 1), Some(7), "the 4 bytes at offset 1 are 07 00 00 00, which is 7");
    }

    #[test]
    fn read_u32_past_the_end_is_none() {
        assert_eq!(read_u32(&[1, 2, 3], 0), None, "3 bytes are not enough for a u32");
        assert_eq!(read_u32(&[1, 2, 3, 4], 1), None, "from offset 1 only 3 bytes are left");
        assert_eq!(read_u32(&[], 10), None, "an offset past the end should be None, not a panic");
    }

    #[test]
    fn a_record_survives_the_round_trip() {
        let r = rec(42, "caf\u{e9}");
        let bytes = r.encode();
        assert_eq!(decode(&bytes), Ok((rec(42, "caf\u{e9}"), 13)), "decoding an encoded record should give the same record and 13 bytes used");
    }

    #[test]
    fn decode_uses_only_its_own_bytes() {
        let mut bytes = rec(1, "ab").encode();
        bytes.extend_from_slice(&[9, 9, 9]);
        assert_eq!(decode(&bytes), Ok((rec(1, "ab"), 10)), "decode should stop after the first record and say it used 10 bytes");
    }

    #[test]
    fn cut_short_bytes_are_too_short() {
        let bytes = rec(5, "hello").encode();
        assert_eq!(decode(&bytes[..3]), Err(DecodeError::TooShort), "3 bytes cannot even hold the id: TooShort");
        assert_eq!(decode(&bytes[..6]), Err(DecodeError::TooShort), "6 bytes cannot hold the length: TooShort");
        assert_eq!(decode(&bytes[..10]), Err(DecodeError::TooShort), "the name says 5 bytes but only 2 are there: TooShort");
    }

    #[test]
    fn a_huge_length_is_too_short_not_a_crash() {
        let bytes = [1, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, b'a'];
        assert_eq!(decode(&bytes), Err(DecodeError::TooShort), "a length of 4 billion with 1 byte present should be TooShort");
    }

    #[test]
    fn invalid_utf8_is_bad_utf8() {
        let bytes = [1, 0, 0, 0, 2, 0, 0, 0, 0xff, 0xfe];
        assert_eq!(decode(&bytes), Err(DecodeError::BadUtf8), "the name bytes ff fe are not UTF-8: BadUtf8");
    }

    #[test]
    fn decode_all_reads_records_back_to_back() {
        let mut bytes = rec(7, "bob").encode();
        bytes.extend(rec(8, "alice").encode());
        bytes.extend(rec(9, "").encode());
        assert_eq!(decode_all(&bytes), Ok(vec![rec(7, "bob"), rec(8, "alice"), rec(9, "")]), "decode_all should find all three records in order");
    }

    #[test]
    fn decode_all_of_nothing_is_empty() {
        assert_eq!(decode_all(&[]), Ok(Vec::new()), "no bytes should give no records");
    }

    #[test]
    fn decode_all_reports_a_cut_short_last_record() {
        let mut bytes = rec(7, "bob").encode();
        bytes.extend_from_slice(&[8, 0]);
        assert_eq!(decode_all(&bytes), Err(DecodeError::TooShort), "a half-written last record should be TooShort");
    }
`,
      solution: rs`
#[derive(Debug, PartialEq)]
struct Record {
    id: u32,
    name: String,
}

#[derive(Debug, PartialEq)]
enum DecodeError {
    TooShort, // the bytes end before the record does
    BadUtf8,  // the name bytes are not valid UTF-8
}

impl Record {
    // [id: u32 LE][name length in bytes: u32 LE][name bytes]
    fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + self.name.len());
        out.extend_from_slice(&self.id.to_le_bytes());
        out.extend_from_slice(&(self.name.len() as u32).to_le_bytes());
        out.extend_from_slice(self.name.as_bytes());
        out
    }
}

// The little-endian u32 at offset at, or None if there are not 4 bytes there.
fn read_u32(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at.checked_add(4)?)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

// Decode one record from the start of bytes.
// Returns the record and how many bytes it used.
fn decode(bytes: &[u8]) -> Result<(Record, usize), DecodeError> {
    let id = read_u32(bytes, 0).ok_or(DecodeError::TooShort)?;
    let len = read_u32(bytes, 4).ok_or(DecodeError::TooShort)? as usize;
    let end = 8 + len;
    let name_bytes = bytes.get(8..end).ok_or(DecodeError::TooShort)?;
    let name = String::from_utf8(name_bytes.to_vec()).map_err(|_| DecodeError::BadUtf8)?;
    Ok((Record { id, name }, end))
}

// Decode every record in a buffer of records placed back to back.
fn decode_all(bytes: &[u8]) -> Result<Vec<Record>, DecodeError> {
    let mut records = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        let (record, used) = decode(&bytes[at..])?;
        records.push(record);
        at += used;
    }
    Ok(records)
}

fn main() {
    let mut buf = Record { id: 7, name: "bob".to_string() }.encode();
    buf.extend(Record { id: 8, name: "alice".to_string() }.encode());
    println!("{} bytes: {:02x?}", buf.len(), buf);

    match decode_all(&buf) {
        Ok(records) => {
            for r in records {
                println!("id {} name {}", r.id, r.name);
            }
        }
        Err(e) => println!("error: {e:?}"),
    }
    println!("cut short: {:?}", decode(&buf[..6]));
    println!("bad text:  {:?}", decode(&[1, 0, 0, 0, 1, 0, 0, 0, 0xff]));
}
`,
      hints: [
        'Start with `read_u32`. `bytes.get(at..at + 4)` gives `Option<&[u8]>`, which is `None` when the range does not fit. With `?` you return `None` early. Then build the number from the four bytes with `u32::from_le_bytes([b[0], b[1], b[2], b[3]])`.',
        'In `decode`, turn each `Option` into your error with `.ok_or(DecodeError::TooShort)?`. The id is at offset 0, the length at offset 4. Convert the length to `usize` with `as usize` so you can use it in a range.',
        'The name is `bytes.get(8..8 + len)`, again `TooShort` if it does not fit. `String::from_utf8(name_bytes.to_vec())` checks the UTF-8. Replace its error with yours using `.map_err(|_| DecodeError::BadUtf8)?`. Return `Ok((record, 8 + len))`.',
        '`decode_all` keeps an offset `at`, starting at 0. While `at < bytes.len()`, decode from `&bytes[at..]`, push the record, and add the bytes used to `at`. A `?` stops at the first broken record.',
        { code: rs`
fn decode(bytes: &[u8]) -> Result<(Record, usize), DecodeError> {
    let id = read_u32(bytes, 0).ok_or(DecodeError::TooShort)?;
    let len = read_u32(bytes, 4).ok_or(DecodeError::TooShort)? as usize;
    let end = 8 + len;
    let name_bytes = /* the name, or TooShort */;
    let name = String::from_utf8(name_bytes.to_vec()).map_err(|_| DecodeError::BadUtf8)?;
    Ok((Record { id, name }, end))
}` },
      ],
      after: [
        'You wrote a small serialization format. Every database uses the same ideas: fixed-size fields at known offsets, variable fields with a length prefix, and a decoder that checks every byte. In minipg\'s "rows as bytes" part, a table row will be encoded the same way, then packed into 8 KiB pages the way Postgres packs heap tuples.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-endian', q: 'Draw how `0x01020304u32` is stored little endian and big endian. Which does your CPU use?', draw: true, a: 'Little endian: `04 03 02 01` (lowest byte first). Big endian: `01 02 03 04`. x86 and ARM are little endian. Network protocols (like Postgres\'s wire protocol) use big endian.' },
        { id: 'r-hand', q: 'How do you get byte 2 (counting from 0, the lowest) of a `u32` by hand?', a: '`(n >> 16) as u8`. The shift moves byte 2 down to the lowest 8 bits, and `as u8` keeps only those.' },
        { id: 'r-prefix', q: 'Why does a variable-size field need a length prefix, and what is the alternative?', a: 'The reader must know where the field ends. A length prefix says it up front, allows any bytes and lets you jump past the field. The alternative is a terminator such as a 0 byte, which forbids that byte in the data and needs a scan.' },
        { id: 'r-pointer', q: 'Why must encoding copy a `String`\'s bytes instead of writing the `String` struct?', a: 'The struct is a pointer, length and capacity. The pointer is a memory address that is meaningless on disk or in another process. Serialization writes the pointed-to bytes, usually with a length in front.' },
        { id: 'r-decode', q: 'What must a decoder check, and how does it avoid panics?', a: 'It checks that every field fits in the remaining bytes (else TooShort) and that text is valid UTF-8 (else BadUtf8). It reads with `get(range)`, which returns `None` where indexing would panic, and it returns a `Result`.' },
      ],
    },
  ],
};
