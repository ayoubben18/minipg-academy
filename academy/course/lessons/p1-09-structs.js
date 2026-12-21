const rs = String.raw;

const A_STARTER = rs`
// A struct groups values that belong together. main is your playground.
#[derive(Debug)]
struct User {
    id: u32,
    name: String,
    active: bool,
}

fn main() {
    let mut ada = make_user(7, "ada");
    println!("{ada:?}");
    println!("{}", describe(&ada));
    deactivate(&mut ada);
    println!("{}", describe(&ada));
}

// Build a User with this id and name. New users start active.
fn make_user(id: u32, name: &str) -> User {
    todo!()
}

// "user 7: ada (active)" or "user 7: ada (inactive)"
fn describe(user: &User) -> String {
    todo!()
}

// Turn the user's active flag off.
fn deactivate(user: &mut User) {
    todo!()
}
`;

const A_SOLUTION = rs`
// A struct groups values that belong together. main is your playground.
#[derive(Debug)]
struct User {
    id: u32,
    name: String,
    active: bool,
}

fn main() {
    let mut ada = make_user(7, "ada");
    println!("{ada:?}");
    println!("{}", describe(&ada));
    deactivate(&mut ada);
    println!("{}", describe(&ada));
}

// Build a User with this id and name. New users start active.
fn make_user(id: u32, name: &str) -> User {
    User {
        id,
        name: name.to_string(),
        active: true,
    }
}

// "user 7: ada (active)" or "user 7: ada (inactive)"
fn describe(user: &User) -> String {
    let state = if user.active { "active" } else { "inactive" };
    format!("user {}: {} ({})", user.id, user.name, state)
}

// Turn the user's active flag off.
fn deactivate(user: &mut User) {
    user.active = false;
}
`;

const A_TESTS = rs`
    #[test]
    fn make_user_fills_every_field() {
        let u = make_user(7, "ada");
        assert_eq!(u.id, 7, "make_user(7, \"ada\") should set id to 7");
        assert_eq!(u.name, "ada", "make_user(7, \"ada\") should set name to \"ada\"");
        assert!(u.active, "a new user should start active (active: true)");
    }

    #[test]
    fn describe_an_active_user() {
        let u = make_user(7, "ada");
        assert_eq!(describe(&u), "user 7: ada (active)", "describe should print the id, the name and (active)");
    }

    #[test]
    fn deactivate_changes_the_user_in_place() {
        let mut u = make_user(3, "linus");
        deactivate(&mut u);
        assert!(!u.active, "after deactivate, active should be false");
        assert_eq!(describe(&u), "user 3: linus (inactive)", "an inactive user should be described with (inactive)");
    }
`;

const B_STARTER = rs`
// A tiny in-memory table, with methods. main is your playground.
struct Table {
    name: String,
    rows: Vec<String>,
}

impl Table {
    // An associated function (no self): Table::new("users")
    fn new(name: &str) -> Table {
        todo!()
    }

    // Read only: borrow the table.
    fn name(&self) -> &str {
        todo!()
    }

    // Read only: how many rows.
    fn len(&self) -> usize {
        todo!()
    }

    // Changes the table: borrow it mutably and push the row.
    fn insert(&mut self, row: &str) {
        todo!()
    }

    // Consumes the table and hands back its rows.
    fn into_rows(self) -> Vec<String> {
        todo!()
    }
}

fn main() {
    let mut t = Table::new("users");
    t.insert("ada");
    t.insert("linus");
    println!("{} has {} rows", t.name(), t.len());
    let rows = t.into_rows();
    println!("{rows:?}");
}
`;

const B_SOLUTION = rs`
// A tiny in-memory table, with methods. main is your playground.
struct Table {
    name: String,
    rows: Vec<String>,
}

impl Table {
    // An associated function (no self): Table::new("users")
    fn new(name: &str) -> Table {
        Table {
            name: name.to_string(),
            rows: Vec::new(),
        }
    }

    // Read only: borrow the table.
    fn name(&self) -> &str {
        &self.name
    }

    // Read only: how many rows.
    fn len(&self) -> usize {
        self.rows.len()
    }

    // Changes the table: borrow it mutably and push the row.
    fn insert(&mut self, row: &str) {
        self.rows.push(row.to_string());
    }

    // Consumes the table and hands back its rows.
    fn into_rows(self) -> Vec<String> {
        self.rows
    }
}

fn main() {
    let mut t = Table::new("users");
    t.insert("ada");
    t.insert("linus");
    println!("{} has {} rows", t.name(), t.len());
    let rows = t.into_rows();
    println!("{rows:?}");
}
`;

const B_TESTS = rs`
    #[test]
    fn new_table_has_its_name_and_no_rows() {
        let t = Table::new("users");
        assert_eq!(t.name(), "users", "Table::new(\"users\").name() should be \"users\"");
        assert_eq!(t.len(), 0, "a new table should have 0 rows");
    }

    #[test]
    fn insert_adds_one_row_each_time() {
        let mut t = Table::new("users");
        t.insert("ada");
        assert_eq!(t.len(), 1, "after one insert, len() should be 1");
        t.insert("linus");
        assert_eq!(t.len(), 2, "after two inserts, len() should be 2");
    }

    #[test]
    fn into_rows_gives_the_rows_back_in_order() {
        let mut t = Table::new("users");
        t.insert("ada");
        t.insert("linus");
        assert_eq!(t.into_rows(), vec!["ada".to_string(), "linus".to_string()], "into_rows should return the rows in insert order");
    }
`;

const C_STARTER = rs`
// Measure structs. main is your playground: try size_of on anything.
use std::mem::{align_of, offset_of, size_of};

// #[repr(C)] keeps the fields in the order you write them, like C does.
// Without it, Rust is free to reorder fields to save space.

#[allow(dead_code)] // the fields are only measured here, never read
#[repr(C)]
struct Loose {
    a: u8,
    b: u32,
    c: u8,
    d: u16,
}

// Same four fields. Reorder them so the struct is 8 bytes, not 12.
#[allow(dead_code)]
#[repr(C)]
struct Tight {
    a: u8,
    b: u32,
    c: u8,
    d: u16,
}

// The first 24 bytes of every Postgres page. Fix the order so it matches
// Postgres: lsn, checksum, flags, lower, upper, special, pagesize_version, prune_xid.
#[allow(dead_code)]
#[repr(C)]
struct PageHeader {
    checksum: u16,
    lsn: u64,
    flags: u16,
    prune_xid: u32,
    lower: u16,
    upper: u16,
    special: u16,
    pagesize_version: u16,
}

fn main() {
    println!("Loose: {} bytes, align {}", size_of::<Loose>(), align_of::<Loose>());
    println!("Tight: {} bytes, align {}", size_of::<Tight>(), align_of::<Tight>());
    println!("PageHeader: {} bytes", size_of::<PageHeader>());
    println!("prune_xid starts at byte {}", offset_of!(PageHeader, prune_xid));
}
`;

const C_SOLUTION = rs`
// Measure structs. main is your playground: try size_of on anything.
use std::mem::{align_of, offset_of, size_of};

// #[repr(C)] keeps the fields in the order you write them, like C does.
// Without it, Rust is free to reorder fields to save space.

#[allow(dead_code)] // the fields are only measured here, never read
#[repr(C)]
struct Loose {
    a: u8,
    b: u32,
    c: u8,
    d: u16,
}

// Same four fields. Reorder them so the struct is 8 bytes, not 12.
#[allow(dead_code)]
#[repr(C)]
struct Tight {
    b: u32,
    d: u16,
    a: u8,
    c: u8,
}

// The first 24 bytes of every Postgres page. Fix the order so it matches
// Postgres: lsn, checksum, flags, lower, upper, special, pagesize_version, prune_xid.
#[allow(dead_code)]
#[repr(C)]
struct PageHeader {
    lsn: u64,
    checksum: u16,
    flags: u16,
    lower: u16,
    upper: u16,
    special: u16,
    pagesize_version: u16,
    prune_xid: u32,
}

fn main() {
    println!("Loose: {} bytes, align {}", size_of::<Loose>(), align_of::<Loose>());
    println!("Tight: {} bytes, align {}", size_of::<Tight>(), align_of::<Tight>());
    println!("PageHeader: {} bytes", size_of::<PageHeader>());
    println!("prune_xid starts at byte {}", offset_of!(PageHeader, prune_xid));
}
`;

const C_TESTS = rs`
    use std::mem::{align_of, offset_of, size_of};

    #[test]
    fn loose_is_twelve_bytes_because_of_padding() {
        assert_eq!(size_of::<Loose>(), 12, "Loose is given: u8, u32, u8, u16 in that order is 12 bytes. Do not change Loose");
    }

    #[test]
    fn tight_has_no_padding() {
        assert_eq!(size_of::<Tight>(), 8, "Tight has 1 + 4 + 1 + 2 = 7 bytes of data; with the right order it fits in 8");
        assert_eq!(align_of::<Tight>(), 4, "Tight still contains a u32, so it is still aligned to 4");
    }

    #[test]
    fn page_header_is_24_bytes_like_postgres() {
        assert_eq!(size_of::<PageHeader>(), 24, "the Postgres page header is exactly 24 bytes; your order adds padding");
    }

    #[test]
    fn page_header_fields_sit_where_postgres_puts_them() {
        assert_eq!(offset_of!(PageHeader, lsn), 0, "lsn should be the first field, at byte 0");
        assert_eq!(offset_of!(PageHeader, checksum), 8, "checksum should come right after the 8-byte lsn, at byte 8");
        assert_eq!(offset_of!(PageHeader, lower), 12, "lower should be at byte 12 (after checksum and flags)");
        assert_eq!(offset_of!(PageHeader, prune_xid), 20, "prune_xid should be the last field, at byte 20");
    }
`;

// Byte-grid helper for the layout diagrams: one row of 4-byte-wide cells.
// cells: [label, class, widthInBytes]
function grid(y, cells, unit = 36, x0 = 110) {
  let x = x0;
  let out = '';
  for (const [label, cls, w] of cells) {
    out += `<rect x="${x}" y="${y}" width="${w * unit}" height="34" class="${cls}"/>`;
    if (label) out += `<text x="${x + (w * unit) / 2}" y="${y + 22}" text-anchor="middle" class="mono">${label}</text>`;
    x += w * unit;
  }
  return out;
}
function ruler(y, n, unit = 36, x0 = 110) {
  let out = '';
  for (let i = 0; i <= n; i += 1) out += `<text x="${x0 + i * unit}" y="${y}" text-anchor="middle" class="lbl">${i}</text>`;
  return out;
}

export default {
  goal: 'Group data into structs, give them methods, and see exactly how their fields sit in memory: size, alignment and padding.',
  sections: [
    {
      type: 'read', id: 'structs', title: 'A struct is its fields, side by side',
      blocks: [
        'A table in a database has columns. Each column has a name, a type width and a flag that says whether it may be null. A **struct** groups values like these under one name.',
        { code: rs`
#[derive(Debug)]
struct Column {
    name: String,
    width: u32,
    nullable: bool,
}

fn main() {
    let id = Column {
        name: String::from("id"),
        width: 4,
        nullable: false,
    };
    println!("{} is {} bytes wide", id.name, id.width);
    println!("{id:?}");
}`, run: true },
        'You read a field with a dot: `id.name`. `#[derive(Debug)]` asks the compiler to write the code that prints the whole struct with `{:?}`. You will see `derive` a lot. For now, read it as "make this printable for debugging".',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="A Column value on the stack holds the three fields next to each other. The name field is a String whose pointer leads to the bytes i d on the heap">
  <text x="10" y="20" class="lbl">stack: the variable id, 32 bytes</text>
  <rect x="10" y="30" width="230" height="40" class="hot"/><text x="22" y="55" class="mono">name: ptr | cap 2 | len 2</text>
  <rect x="240" y="30" width="110" height="40" class="box"/><text x="252" y="55" class="mono">width: 4</text>
  <rect x="350" y="30" width="140" height="40" class="box"/><text x="362" y="55" class="mono">nullable: false</text>
  <text x="125" y="88" text-anchor="middle" class="lbl">24 bytes</text><text x="295" y="88" text-anchor="middle" class="lbl">4 bytes</text><text x="420" y="88" text-anchor="middle" class="lbl">1 byte (+3 padding)</text>
  <path class="arrow" d="M40 70 V140 H98"/>
  <text x="100" y="125" class="lbl">heap</text>
  <rect x="100" y="130" width="80" height="30" class="box"/><text x="140" y="150" text-anchor="middle" class="mono">i d</text>
</svg>`, caption: 'The struct is the three fields placed next to each other. Only the String reaches out to the heap.' },
        { mem: 'A struct adds no header, hidden pointer or type tag of its own. In Java or Python every object lives on the heap behind a pointer and has a header. A Rust struct is only its fields, and it sits on the stack if the variable is on the stack. `Column` is 24 (String) + 4 (u32) + 1 (bool) = 29 bytes of data, rounded up to 32. The next section explains the rounding.' },
        'Ownership works field by field. `id` owns the `Column`, the `Column` owns its `String`, and the `String` owns the heap bytes. When `id` goes out of scope, everything is dropped, inside out.',
        { note: 'When a variable has the same name as a field, you can write it once: `Column { name, width, nullable: false }` means `name: name, width: width`.', title: 'Shorthand' },
      ],
    },
    {
      type: 'read', id: 'methods', title: 'Methods: functions that belong to a type',
      blocks: [
        'An `impl` block attaches functions to a struct. The first parameter says how the method gets the value: borrowed to read, borrowed to change, or taken.',
        { code: rs`
struct Counter {
    hits: u32,
}

impl Counter {
    fn new() -> Counter {            // no self: an associated function
        Counter { hits: 0 }
    }
    fn get(&self) -> u32 {           // borrows: read only
        self.hits
    }
    fn hit(&mut self) {              // borrows mutably: can change it
        self.hits += 1;
    }
    fn finish(self) -> u32 {         // takes ownership: the counter is used up
        self.hits
    }
}

fn main() {
    let mut c = Counter::new();
    c.hit();
    c.hit();
    println!("hits so far: {}", c.get());
    let total = c.finish();
    println!("final: {total}");
    // c.get();  // error: c was moved into finish
}`, run: true },
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="Three kinds of method receivers. A shared borrow of self lends the value for reading, a mutable borrow lends it for writing, and self moves the value into the method">
  <rect x="10" y="20" width="120" height="44" class="hot"/><text x="70" y="47" text-anchor="middle" class="mono">c: Counter</text>
  <rect x="10" y="80" width="120" height="44" class="hot"/><text x="70" y="107" text-anchor="middle" class="mono">c: Counter</text>
  <rect x="10" y="140" width="120" height="44" class="ghost"/><text x="70" y="167" text-anchor="middle" class="mono">c (moved)</text>
  <path class="arrow-b" d="M130 42 H300"/><text x="215" y="35" text-anchor="middle" class="mono">&amp;self</text>
  <path class="arrow-b" d="M130 102 H300"/><text x="215" y="95" text-anchor="middle" class="mono">&amp;mut self</text>
  <path class="arrow-o" d="M130 162 H300"/><text x="215" y="155" text-anchor="middle" class="mono">self</text>
  <rect x="302" y="20" width="140" height="44" class="lend"/><text x="372" y="47" text-anchor="middle" class="mono">get()</text>
  <rect x="302" y="80" width="140" height="44" class="lend"/><text x="372" y="107" text-anchor="middle" class="mono">hit()</text>
  <rect x="302" y="140" width="140" height="44" class="hot"/><text x="372" y="167" text-anchor="middle" class="mono">finish()</text>
  <text x="460" y="47" class="lbl">many readers, c still yours</text>
  <text x="460" y="107" class="lbl">one writer, c still yours</text>
  <text x="460" y="167" class="lbl">c is gone afterwards</text>
</svg>`, caption: 'The same borrowing rules you already know, written as the first parameter.' },
        { terms: [
          ['method', 'A function in an `impl` block whose first parameter is some form of `self`. You call it with a dot, as in `c.hit()`.'],
          ['associated function', 'A function in an `impl` block with no `self`. You call it with `::`, as in `Counter::new()`. A constructor is called `new` by convention, but the name has no special meaning.'],
          ['`Self`', 'Inside an `impl`, `Self` is another name for the type. `fn new() -> Self` is the same as `fn new() -> Counter`.'],
        ] },
        { mem: '`c.hit()` is a normal function call with the address of `c` as its first argument, the same as `Counter::hit(&mut c)`. At run time there is no method table to look up, because the compiler knows exactly which function to call.' },
        'Choose the receiver by what the method needs: `&self` to read, `&mut self` to change, `self` when the method turns the value into something else (like `into_rows` later, or `finish` here).',
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-receiver', q: 'A method adds a row to a table. Which first parameter should it take?', choices: ['`self`', '`&self`', '`&mut self`'], answer: 2,
          explain: 'It changes the table but the caller keeps it afterwards, so it borrows it mutably. `self` would consume the table.' },
        { id: 'q-moved', q: 'What happens here?', code: rs`
struct Ticket { n: u32 }
impl Ticket {
    fn redeem(self) -> u32 { self.n }
}
fn main() {
    let t = Ticket { n: 5 };
    let a = t.redeem();
    let b = t.redeem();
    println!("{a} {b}");
}`, expect: 'compile-error',
          choices: ['It prints `5 5`', 'It does not compile: the first `redeem` moved `t`', 'It panics at the second call'], answer: 1,
          explain: '`redeem(self)` takes ownership. After the first call `t` is moved, so the second call is a use after move, caught at compile time.' },
        { id: 'q-assoc', q: 'How do you call `fn new() -> Counter` defined in `impl Counter`?', choices: ['`Counter.new()`', '`Counter::new()`', '`new Counter()`'], answer: 1,
          explain: 'It has no `self`, so it is an associated function, called on the type with `::`.' },
      ],
    },
    {
      type: 'task', id: 't-struct', kind: 'build', title: 'Define and use a struct',
      file: 'p1_09a_struct.rs',
      blocks: [
        'The file defines a `User` struct. Write three functions that build one, read one and change one. Notice how each function takes the user: by value, by `&`, by `&mut`.',
        'Read the tests first. They show the exact text `describe` must return.',
      ],
      newHere: [
        { name: '`struct User { id: u32, name: String, active: bool }`', what: 'It defines a type `User` with three named fields. Every `User` value holds all three.' },
        { name: '`#[derive(Debug)]`', what: 'It asks the compiler to write the code that prints a `User` with `{:?}`. That is what makes `println!("{ada:?}")` in `main` work.' },
        { name: '`let mut ada` and `deactivate(&mut ada)`', what: '`main` lends `ada` for changing, so `ada` must be declared with `let mut`. `describe(&ada)` lends it for reading only.' },
        { name: '`u.id`, `u.name`, `u.active` in the tests', what: 'A dot followed by a field name reads that field of the struct.' },
        { name: '`assert!(!u.active, ...)` in the tests', what: '`!true` is `false`. `!` in front of a `bool` flips it, so this checks that `active` is `false`.' },
      ],
      starter: A_STARTER, tests: A_TESTS, solution: A_SOLUTION,
      why: [
        { name: '`User { id, name: name.to_string(), active: true }`',
          what: 'This builds the struct by giving every field a value. `id` alone is shorthand for `id: id`.',
          why: 'Rust has no default values for fields, so every field must be written out. That way a `User` is never half filled in.' },
        { name: '`name.to_string()`',
          what: 'It turns the borrowed `&str` into an owned `String` with the same text.',
          why: 'The field is a `String`, so the struct owns its name. `String::from(name)` gives the same result. `.to_string()` reads well after a variable name, and you will see both forms.' },
        { name: '`User` stores `name` as a `String`',
          what: 'The struct owns its text.',
          why: 'A `&str` field would borrow text owned by someone else. Rust would then need extra annotations to prove the text outlives the user. Owning the data keeps the struct simple to pass around.' },
        { name: '`let state = if user.active { "active" } else { "inactive" };`',
          what: 'This `if` expression picks one of two words (lesson 1.3).',
          why: 'Picking the word first means one `format!` call. Two separate `format!` calls would repeat the rest of the text.' },
        { name: 'Three ways to take a `User`',
          what: '`make_user` returns an owned `User`. `describe` takes `&User`. `deactivate` takes `&mut User`.',
          why: 'Each function asks for exactly what it needs. `describe` only reads, so it borrows. `deactivate` changes one field, so it borrows mutably and `user.active = false;` writes through the reference.' },
      ],
      hints: [
        'To build a struct, write its name and every field in braces: `User { id: ..., name: ..., active: ... }`. Every field must be given.',
        '`name` arrives as `&str` but the field is a `String`. Turn it into an owned `String` with `name.to_string()`. The `id` parameter has the same name as the field, so `id,` alone is enough.',
        'For `describe`, pick the word first with an `if` expression, then build the text with `format!`, which works like `println!` but returns a `String`.',
        { code: rs`
fn describe(user: &User) -> String {
    let state = if user.active { "active" } else { "inactive" };
    format!("user {}: {} ({})", /* three things */)
}` },
        '`deactivate` gets `&mut User`, so you can assign to a field through it: `user.active = ...;`.',
      ],
      after: [
        '`make_user` returns a new owned value, `describe` only needs to look, and `deactivate` changes the user in place. The next task moves these functions inside an `impl` block.',
      ],
    },
    {
      type: 'task', id: 't-methods', kind: 'build', title: 'Add methods',
      file: 'p1_09b_methods.rs',
      blocks: [
        'Here is a small `Table` that keeps rows as strings in a `Vec`. Fill in its associated function `new` and its four methods. The methods use different receivers, so you practise each kind.',
        { code: rs`
let mut t = Table::new("users");
t.insert("ada");
t.len();        // 1
t.into_rows();  // vec!["ada"], and t is gone`, file: 'how it is used' },
      ],
      newHere: [
        { name: '`impl Table { ... }`', what: 'These are the functions that belong to `Table`, as in the "Methods" section above.' },
        { name: '`&self`, `&mut self`, `self`', what: 'A method\'s first parameter says whether it borrows the table to read, borrows it to change, or takes it.' },
        { name: '`Table::new("users")` and `t.insert("ada")`', what: '`::` calls a function on the type itself. A dot calls a method on a value, and Rust passes the value as `self`.' },
        { name: '`rows: Vec<String>`', what: '`rows` is a list of owned Strings. The table owns the Vec, and the Vec owns each String.' },
        { name: '`fn into_rows(self)`', what: 'Methods whose names start with `into_` take `self` by convention. Calling one uses the value up, so you cannot use the table after it.' },
      ],
      starter: B_STARTER, tests: B_TESTS, solution: B_SOLUTION,
      why: [
        { name: '`Table { name: name.to_string(), rows: Vec::new() }` in `new`',
          what: 'It builds a table with its own copy of the name and an empty list.',
          why: '`Vec::new()` does not allocate until the first row arrives, so an empty table costs only its 48 bytes on the stack.' },
        { name: '`fn name(&self) -> &str` returns `&self.name`',
          what: '`&self.name` is a `&String`. Rust turns it into a `&str` because the return type asks for one.',
          why: 'Returning a `String` would mean `self.name.clone()`, an allocation on every call. With `&str` the caller gets a view and nothing is copied. It is the usual type for read-only text, and it hides that the table stores a `String`.' },
        { name: '`self.rows.len()`',
          what: 'It asks the Vec for its length.',
          why: 'The Vec already tracks its length, so the table does not need its own counter.' },
        { name: '`self.rows.push(row.to_string())`',
          what: 'It copies the text into a new `String` and stores it in the table.',
          why: 'The table must own its rows, because the caller\'s text may be gone later. Taking `row: &str` lets callers pass a literal like `"ada"` directly.' },
        { name: '`into_rows(self)` with the body `self.rows`',
          what: 'It moves the Vec out of the table. The rest of the table, the name, is dropped when the method ends.',
          why: 'No row is copied. A `&self` version would have to return `self.rows.clone()`, which copies every row.' },
        { name: 'A struct with methods',
          what: 'The name and the rows live together in one value.',
          why: 'Two loose variables could get out of step, and every function would need both. Later, minipg keeps the fields private, and the methods become the only way in.' },
      ],
      hints: [
        'Inside a method, `self` is the table. Reach its fields with `self.name` and `self.rows`.',
        '`new` builds the struct like in the last task. An empty `Vec` is `Vec::new()`.',
        '`name(&self) -> &str` lends out a view of the name with `&self.name` (a `&String` turns into a `&str` automatically here).',
        '`len` asks the `Vec`: `self.rows.len()`. `insert` pushes an owned copy: `self.rows.push(row.to_string())`.',
        '`into_rows(self)` owns the table, so it can move the `Vec` out. The body is `self.rows`. The rest of the table (the name) is dropped when the method ends.',
      ],
      after: [
        'minipg will use the same shape, a `Table` whose data stays private behind its methods. In part 5 the rows become real values, and later bytes on pages.',
      ],
    },
    {
      type: 'read', id: 'layout', title: 'Size, alignment and padding',
      blocks: [
        'Run this and look at the first two numbers. Both structs have the same fields in a different order.',
        { code: rs`
use std::mem::size_of;

#[allow(dead_code)]
#[repr(C)]
struct Loose { a: u8, b: u32, c: u8, d: u16 }

#[allow(dead_code)]
#[repr(C)]
struct Tight { b: u32, d: u16, a: u8, c: u8 }

fn main() {
    println!("Loose: {} bytes", size_of::<Loose>());
    println!("Tight: {} bytes", size_of::<Tight>());
    println!("u8 {}, u16 {}, u32 {}, u64 {}", size_of::<u8>(), size_of::<u16>(), size_of::<u32>(), size_of::<u64>());
    println!("String {}, &str {}, Vec<u8> {}", size_of::<String>(), size_of::<&str>(), size_of::<Vec<u8>>());
}`, run: true },
        '`size_of::<T>()` gives the size of a type in bytes. The `::<T>` part says which type you are asking about. The data in both structs is 1 + 4 + 1 + 2 = 8 bytes, yet `Loose` takes 12.',
        '`#[allow(dead_code)]` turns off the warning about fields that are never read, because these structs are only measured. `#[repr(C)]` is explained below.',
        { h: 'Alignment' },
        'The CPU reads memory fastest in aligned chunks. A `u32` should start at an address that is a multiple of 4, a `u16` at a multiple of 2, a `u64` at a multiple of 8. That number is the type\'s **alignment**. To keep every field aligned, the compiler inserts unused bytes called **padding**.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Byte grid. Loose: a at byte 0, three padding bytes, b at bytes 4 to 7, c at byte 8, one padding byte, d at bytes 10 and 11, total 12. Tight: b at 0 to 3, d at 4 and 5, a at 6, c at 7, total 8">
  <text x="10" y="18" class="lbl">byte</text>${ruler(18, 12)}
  <text x="10" y="52" class="t">Loose</text>
  ${grid(30, [['a', 'hot', 1], ['', 'ghost', 3], ['b: u32', 'hot', 4], ['c', 'hot', 1], ['', 'ghost', 1], ['d: u16', 'hot', 2]])}
  <text x="164" y="84" text-anchor="middle" class="lbl">padding</text><text x="416" y="84" text-anchor="middle" class="lbl">pad</text>
  <text x="560" y="52" class="lbl">12 bytes</text>
  <text x="10" y="132" class="t">Tight</text>
  ${grid(110, [['b: u32', 'ok', 4], ['d: u16', 'ok', 2], ['a', 'ok', 1], ['c', 'ok', 1]])}
  <text x="560" y="132" class="lbl">8 bytes</text>
  <text x="10" y="185" class="lbl">Loose: b must start at a multiple of 4, so bytes 1 to 3 are wasted. d must start at a multiple of 2, so byte 9 is wasted.</text>
  <text x="10" y="205" class="lbl">Tight: biggest alignment first, and every field lands on a legal address with nothing in between.</text>
</svg>`, caption: 'Dashed cells are padding: memory the struct occupies but never uses.' },
        { terms: [
          ['alignment', 'The number an address must be a multiple of for this type. A struct\'s alignment is the largest alignment of its fields.'],
          ['padding', 'Unused bytes inserted between fields (or at the end) to keep every field aligned.'],
          ['offset', 'Where a field starts, counted in bytes from the start of the struct. `std::mem::offset_of!(Loose, b)` gives 4.'],
        ] },
        'Structs get padding at the end too. A struct\'s size is always a multiple of its alignment, so every element in an array of them stays aligned. That is why `Column` earlier was 32 bytes instead of 29.',
        { mem: '`#[repr(C)]` tells Rust to lay out fields exactly in the order written, like C. Without it (the default), Rust may **reorder fields** to remove padding, so a plain `struct Loose { a: u8, b: u32, c: u8, d: u16 }` is 8 bytes. You need `repr(C)` when the exact layout matters, for example when talking to C code or matching a format someone else defined.' },
        { pg: 'Postgres is written in C, so its on-disk structs have exactly this problem. Every 8 KB page starts with a 24-byte `PageHeaderData` (in `src/include/storage/bufpage.h`): `pd_lsn` (8 bytes), then six 2-byte fields, then `pd_prune_xid` (4 bytes). The order is chosen so there is no padding at all. Rows on disk are padded the same way, which is why experienced Postgres users put wide fixed-size columns (bigint, timestamp) before narrow ones.', title: 'The Postgres page header' },
      ],
    },
    {
      type: 'task', id: 't-layout', kind: 'build', title: 'Measure struct sizes',
      file: 'p1_09c_layout.rs',
      blocks: [
        'This task has two fixes and no new functions. First reorder the fields of `Tight` so it takes 8 bytes. Then reorder `PageHeader` so it matches the real Postgres page header, which is 24 bytes with each field at the offset the tests expect.',
        'Leave `Loose` alone, because it is the "before" picture. Press **Run** first to see the current sizes, then predict the new ones before you test.',
      ],
      newHere: [
        { name: '`use std::mem::{align_of, offset_of, size_of};`', what: 'This brings three names from the standard library\'s `mem` module into the file. The braces list several names from the same place.' },
        { name: '`#[allow(dead_code)]`', what: 'It turns off the compiler warning about fields that are never read. These structs exist only to be measured.' },
        { name: '`#[repr(C)]`', what: 'It tells Rust to keep the fields in the order you write them, as C does. You change the order by moving the lines.' },
        { name: '`align_of::<T>()`', what: 'It gives the alignment of a type, the number its address must be a multiple of.' },
        { name: '`offset_of!(PageHeader, prune_xid)`', what: 'This macro gives the byte where a field starts, counted from the start of the struct.' },
        { name: '`u16` and `u64`', what: '`u16` and `u64` are unsigned, 2 and 8 bytes (lesson 1.2).' },
      ],
      starter: C_STARTER, tests: C_TESTS, solution: C_SOLUTION,
      why: [
        { name: '`Tight { b: u32, d: u16, a: u8, c: u8 }`',
          what: 'The fields go from the largest alignment to the smallest.',
          why: 'Each field then starts at a multiple of its own size with no gaps: 4 bytes, then 2, then 1 and 1. Other orders reach 8 too, such as `b, a, c, d`. Largest first is the rule that always works.' },
        { name: 'The `PageHeader` order',
          what: '`lsn` (8 bytes) comes first, then six `u16`s (12 bytes), then `prune_xid` (4 bytes).',
          why: 'This is the order Postgres uses, and it has no padding at all. The tests check each offset, so the struct matches the real header byte for byte.' },
        { name: 'Keeping `#[repr(C)]`',
          what: 'The attribute stays on all three structs.',
          why: 'Without it, Rust reorders the fields itself, and `Loose` would also shrink to 8 bytes. The task would then show nothing. You need `repr(C)` whenever the order must match a format defined elsewhere.' },
      ],
      hints: [
        'With `#[repr(C)]` the fields stay in the order you write them. Padding appears whenever a field\'s start would not be a multiple of its size.',
        'Put the fields with the biggest alignment first, then smaller and smaller. For `Tight`, that means the `u32` first, then the `u16`, then the two `u8`s.',
        'For `PageHeader`, the comment above it lists the Postgres order. Count it out. lsn takes bytes 0 to 7, six `u16`s take 8 to 19, and the `u32` takes 20 to 23. That makes 24 bytes with no gaps.',
        { code: rs`
#[repr(C)]
struct PageHeader {
    lsn: u64,
    checksum: u16,
    flags: u16,
    // ... four more u16 fields, then prune_xid: u32
}` },
      ],
      after: [
        'This is why minipg will lay rows out by hand as bytes (part 6) instead of trusting a struct\'s memory. When you write the bytes yourself, you choose every offset, and the file on disk does not depend on the compiler.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-struct-mem', q: 'Draw a struct `{ name: String, id: u32 }` in memory. What does the struct itself contain, and what lives elsewhere?', draw: true,
          a: 'The struct is its fields side by side: the String\'s pointer, capacity and length (24 bytes) and the u32 (4 bytes), plus 4 bytes of end padding, 32 in total. The text bytes of the name live on the heap, and the String points to them. There is no header or hidden pointer.' },
        { id: 'r-receivers', q: 'Name the three kinds of `self` and when to use each.', a: '`&self` to read (shared borrow), `&mut self` to change in place (mutable borrow), `self` to consume the value and turn it into something else. No `self` at all makes an associated function like `new`.' },
        { id: 'r-padding', q: 'Why is a `repr(C)` struct of `u8, u32` 8 bytes and not 5?', a: 'The u32 must start at a multiple of 4, so 3 padding bytes go after the u8. The size is also rounded to a multiple of the alignment (4). 1 + 3 + 4 = 8.' },
        { id: 'r-reorder', q: 'How do you reduce padding, and when does Rust do it for you?', a: 'Order fields from largest alignment to smallest. Rust does it automatically for normal structs. With `#[repr(C)]` the written order is kept, so you must do it yourself (as Postgres does in C).' },
      ],
    },
  ],
};
