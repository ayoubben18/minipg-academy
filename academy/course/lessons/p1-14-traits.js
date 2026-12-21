const rs = String.raw;

export default {
  goal: 'Describe shared behaviour with traits, use the standard ones (Display, Debug, From, Default), write your own, and see what generics and dyn do in memory.',
  sections: [
    {
      type: 'read', id: 'traits', title: 'A trait is a promise of behaviour',
      blocks: [
        'You have used `println!("{}", x)` for numbers and strings. Try it with your own struct:',
        { code: rs`
struct Point {
    x: i32,
    y: i32,
}

fn main() {
    let p = Point { x: 1, y: 2 };
    println!("{}", p);
}`, run: true, expect: 'compile-error' },
        'The error says `Point doesn\'t implement std::fmt::Display`. `{}` works only for types that know how to show themselves to a user. Rust writes that promise as a **trait**, a named set of methods that a type can implement.',
        { code: rs`
use std::fmt;

struct Point {
    x: i32,
    y: i32,
}

impl fmt::Display for Point {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "({}, {})", self.x, self.y)
    }
}

fn main() {
    let p = Point { x: 1, y: 2 };
    println!("{}", p);
    let text = p.to_string(); // free, because Point is Display
    println!("{} bytes", text.len());
}`, run: true },
        '`impl Display for Point` fills in the one method the trait asks for. `write!` works like `format!`, but writes into the formatter `f`. Once `Point` is `Display`, everything built on `Display` works: `{}`, `format!`, `.to_string()`.',
        { terms: [
          ['`use std::fmt;`', 'brings the module `fmt` into scope, so you can write `fmt::Display` instead of `std::fmt::Display`'],
          ['`impl fmt::Display for Point { ... }`', 'implements the trait `Display` for the type `Point`. The block holds the methods the trait asks for.'],
          ['`f: &mut fmt::Formatter`', 'the place the text goes. `println!` creates it and hands it to your `fmt`.'],
          ['`fmt::Result`', 'what `fmt` returns: `Ok(())` when writing worked, as in lesson 1.11'],
        ] },
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="The Display trait declares fmt; Point, Value and i64 each implement it; code like println and to_string works with any type that implements it">
  <rect x="230" y="15" width="180" height="50" rx="3" class="hot"/><text x="320" y="37" text-anchor="middle" class="t">trait Display</text><text x="320" y="55" text-anchor="middle" class="mono">fn fmt(&amp;self, f)</text>
  <rect x="40" y="110" width="140" height="40" rx="3" class="box"/><text x="110" y="135" text-anchor="middle" class="mono">impl for Point</text>
  <rect x="250" y="110" width="140" height="40" rx="3" class="box"/><text x="320" y="135" text-anchor="middle" class="mono">impl for Value</text>
  <rect x="460" y="110" width="140" height="40" rx="3" class="box"/><text x="530" y="135" text-anchor="middle" class="mono">impl for i64</text>
  <path class="arrow" d="M110 108 L260 67"/><path class="arrow" d="M320 108 V67"/><path class="arrow" d="M530 108 L380 67"/>
  <text x="440" y="35" class="lbl">println!("{}"), format!,</text><text x="440" y="50" class="lbl">to_string() use only this</text>
</svg>`, caption: 'Many types can implement the same trait. Code written against the trait works with every one of them.' },
        { h: 'Four traits you will use often' },
        { table: { head: ['Trait', 'What it promises', 'How you get it'], rows: [
          ['`Debug`', 'a programmer view, for `{:?}`', '`#[derive(Debug)]`'],
          ['`Display`', 'a user view, for `{}`', 'write `impl fmt::Display` by hand'],
          ['`From<T>`', 'build this type from a `T`, and get `.into()` too', 'write `impl From<T>`'],
          ['`Default`', 'a sensible empty or zero value', '`#[derive(Default)]` or write it'],
        ] } },
        'The next example uses a **tuple struct**, `struct PageNo(u32);`. It is a struct whose fields have no names, only positions. You read the first field with `p.0`. A one-field tuple struct gives a plain number its own type, so a `PageNo` cannot be mixed up with a row count.',
        { code: rs`
#[derive(Debug, Default)]
struct Stats {
    rows: u64,
    pages: u64,
}

struct PageNo(u32);

impl From<u32> for PageNo {
    fn from(n: u32) -> PageNo {
        PageNo(n)
    }
}

fn main() {
    let s = Stats::default();
    println!("{:?}", s);
    let p: PageNo = 7.into(); // into() comes free with From
    println!("page {}", p.0);
    println!("{}", s.rows + s.pages);
}`, run: true },
        'Implementing `From<u32> for PageNo` also gives you `Into<PageNo> for u32`, so `7.into()` works wherever a `PageNo` is expected. You saw `?` turn errors into your error type. That conversion uses `From` too.',
        { terms: [
          ['`#[derive(Debug, Default)]`', 'asks the compiler to write both traits. The derived `Default` sets every field to its own default, which is `0` for numbers.'],
          ['`Stats::default()`', 'calls the `default` function of the `Default` trait for `Stats`'],
          ['`impl From<u32> for PageNo`', 'implements `From` with `u32` filled in. `From<T>` is a trait with a type parameter, explained in the next section.'],
          ['`fn from(n: u32) -> PageNo`', 'the one method `From` asks for. It takes the `u32` and builds a `PageNo`.'],
        ] },
      ],
    },
    {
      type: 'read', id: 'generics', title: 'Generics: one function, many types',
      blocks: [
        'Here is a function that works for any type that is `Display`:',
        { code: rs`
use std::fmt::Display;

fn show_row<T: Display>(cells: &[T]) -> String {
    let mut out = String::new();
    for (i, c) in cells.iter().enumerate() {
        if i > 0 {
            out.push_str(" | ");
        }
        out.push_str(&c.to_string());
    }
    out
}

fn main() {
    println!("{}", show_row(&[1, 2, 3]));
    println!("{}", show_row(&["alice", "bob"]));
}`, run: true },
        { terms: [
          ['`String::new()` and `out.push_str(...)`', 'an empty `String`, and adding text to its end, as in lesson 1.5'],
          ['`cells.iter().enumerate()`', 'gives `(index, item)` pairs, as in lesson 1.12'],
          ['`&c.to_string()`', '`to_string` makes a new `String`, and `&` lends it to `push_str` as a `&str`'],
        ] },
        '`T` is a **type parameter**, a placeholder for a type. `T: Display` is a **trait bound**. It means "any `T`, as long as it implements `Display`". Without the bound, the compiler would refuse `c.to_string()`, because it could not be sure that every `T` has that method.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="The generic function show_row of T is compiled into two separate copies: one for i32 and one for str, each calling the right fmt directly">
  <rect x="20" y="60" width="200" height="50" rx="3" class="hot"/><text x="120" y="82" text-anchor="middle" class="mono">show_row&lt;T: Display&gt;</text><text x="120" y="100" text-anchor="middle" class="lbl">one source function</text>
  <path class="arrow" d="M220 75 L330 40"/><path class="arrow" d="M220 95 L330 130"/>
  <text x="250" y="90" class="lbl">compiler copies</text>
  <rect x="335" y="15" width="285" height="50" rx="3" class="box"/><text x="350" y="37" class="mono">show_row::&lt;i32&gt;</text><text x="350" y="55" class="lbl">calls i32's fmt directly</text>
  <rect x="335" y="105" width="285" height="50" rx="3" class="box"/><text x="350" y="127" class="mono">show_row::&lt;&amp;str&gt;</text><text x="350" y="145" class="lbl">calls str's fmt directly</text>
</svg>`, caption: 'Generics are filled in at compile time. Each type used gets its own machine code.' },
        { mem: 'This is called **monomorphization**. For every type you call a generic function with, the compiler writes a separate copy of the machine code with that type filled in. Calls are direct and can be inlined, so generics are as fast as hand-written code. The cost is a bigger binary and longer compiles.', title: 'One copy per type' },
        'You can also put the bound in a `where` clause, which reads better when there are several: `fn show_row<T>(cells: &[T]) -> String where T: Display`. Structs can be generic too. `Vec<T>` and `Option<T>` are generic types from the standard library.',
      ],
    },
    {
      type: 'quiz', id: 'check-traits',
      questions: [
        { id: 'q-display', q: 'What does this print?', code: rs`
use std::fmt;

struct Oid(u32);

impl fmt::Display for Oid {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "oid {}", self.0)
    }
}

fn main() {
    let o = Oid(16384);
    println!("[{}]", o.to_string());
}`,
          choices: ['`[16384]`', '`[oid 16384]`', 'It does not compile: `Oid` has no `to_string`'], answer: 1,
          explain: 'Any type that implements `Display` gets `to_string` for free, and it uses your `fmt`. So it prints `[oid 16384]`.' },
        { id: 'q-bound', q: 'Why does this not compile?', code: rs`
fn biggest<T>(items: &[T]) -> &T {
    let mut best = &items[0];
    for x in items {
        if x > best {
            best = x;
        }
    }
    best
}

fn main() {
    println!("{}", biggest(&[3, 9, 4]));
}`, expect: 'compile-error',
          choices: ['Slices cannot hold generic types', '`T` has no bound, so the compiler cannot know that `>` works for it', '`&items[0]` moves the first item'], answer: 1,
          explain: 'Comparing needs the `PartialOrd` trait. With `T: PartialOrd` the function compiles, because now every `T` promises to support `>`.' },
        { id: 'q-into', q: 'You wrote `impl From<u32> for PageNo`. Which line now also works?', choices: ['`let n: u32 = PageNo(3).into();`', '`let p: PageNo = 3u32.into();`', 'Neither, you must write `impl Into` too'], answer: 1,
          explain: 'The standard library gives you `Into` for free in the same direction as your `From`, from `u32` into `PageNo`. It does not give you the other direction.' },
        { id: 'q-mono', q: 'A generic function is called with `i32`, `u64` and `String`. How many copies of its machine code are in the binary?', choices: ['1', '3', 'It depends on the run'], answer: 1,
          explain: 'Monomorphization makes one copy per concrete type, at compile time.' },
      ],
    },
    {
      type: 'task', id: 't-display', kind: 'build', title: 'Implement Display, From and Default',
      file: 'p1_14a_display.rs',
      blocks: [
        'A minipg table cell holds a `Value`: an integer, some text, or SQL `NULL`. Make it print the way `psql` shows cells, and make it easy to build.',
        { table: { head: ['Value', 'Shows as'], rows: [
          ['`Value::Int(42)`', '`42`'],
          ['`Value::Text("alice")`', '`alice` (no quotes)'],
          ['`Value::Null`', 'nothing at all, an empty cell as in `psql`'],
        ] } },
        'Then write `From<i64>`, `From<&str>` and `Default` (the default value is `Null`). Debug is already derived, so you can compare `{:?}` and `{}` when you press **Run**.',
      ],
      newHere: [
        { name: '`enum Value { Int(i64), Text(String), Null }`', what: '`Value` is an enum like the ones in lesson 1.10. `Int` carries an `i64`, a signed 64-bit integer, and `Text` carries a `String`. `Null` carries nothing.' },
        { name: '`impl fmt::Display for Value`', what: 'This block implements the `Display` trait, as in the read section. You fill in `fmt`, which writes the text into `f` and returns a `fmt::Result`.' },
        { name: '`impl From<i64> for Value` and `impl From<&str> for Value`', what: 'These are two separate implementations of `From`, one for each input type. Each needs a `fn from` that builds a `Value`.' },
        { name: '`impl Default for Value`', what: 'This block implements `Default` by hand. Its one method, `fn default() -> Value`, takes no `self`, because it makes a new value from nothing.' },
        { name: '`Value::from(1)` and `Value::default()`', what: 'Both call a trait function with `::` on the type, the same way you call `String::from`.' },
        { name: '`for v in &row`', what: '`for v in &row` loops over the `Vec` by reference. Each `v` is a `&Value`, and `row` stays usable after the loop.' },
        { name: '`println!("{:?} shows as [{}]", v, v)`', what: 'This line prints the same value twice, once with `Debug` (`{:?}`) and once with your `Display` (`{}`).' },
        { name: '`let n: Value = 7.into();`', what: '`7.into()` uses your `From<i64>` in the other direction. The type on the `let` tells Rust what to convert into.' },
        { name: '`.to_string()` in the tests', what: 'Every `Display` type gets `to_string`. It runs your `fmt` and collects the text into a `String`.' },
      ],
      why: [
        { name: '`match self` in `fmt`',
          what: '`self` is a `&Value`. Each arm names one variant. In `Value::Int(n)`, `n` becomes a reference to the number inside.',
          why: 'Each variant prints differently, and `match` makes the compiler check that every variant has an arm. If you add a variant later, `fmt` stops compiling until you handle it.' },
        { name: '`write!(f, "{n}")` with no `;`',
          what: '`write!` writes into the formatter and returns a `fmt::Result`. That value is the arm\'s value, and so the function\'s return value.',
          why: 'A `;` after it would throw the result away and the arm would give `()`, which is the wrong type. Lesson 1.11 used the same shape.' },
        { name: '`Value::Null => Ok(())`',
          what: 'The `Null` arm writes nothing and reports success. `()` is the **unit** value, Rust\'s "nothing here".',
          why: '`psql` shows NULL as an empty cell. `fmt` must still return a `fmt::Result`, and `Ok(())` says "done, no error".' },
        { name: 'Writing `Display` by hand',
          what: 'You can derive `Debug`, but you must write `Display` yourself.',
          why: 'Rust cannot guess how users should see your type, such as whether text gets quotes or how NULL looks. You decide that in `fmt`.' },
        { name: 'Conversions use `From`',
          what: '`Value::from(5)` and `5.into()` both use the standard `From` trait.',
          why: 'A function like `new_int` would work, but `From` is the name every Rust programmer knows for conversions. It also brings `into()` for free, and lesson 1.11 showed that `?` uses `From` to convert errors.' },
        { name: '`Value::Text(s.to_string())`',
          what: '`s.to_string()` copies the borrowed `&str` into a new `String`.',
          why: '`Text` owns its `String`, so a `Value` can live on after the input text is gone. The copy is the price of that.' },
        { name: '`Default` by hand',
          what: 'Our `default` returns `Value::Null`.',
          why: 'For an enum, `#[derive(Default)]` also works if you mark one variant with `#[default]`. We wrote it by hand so you see the one method the trait asks for.' },
      ],
      starter: rs`
use std::fmt;

// One cell of a table.
#[derive(Debug, PartialEq)]
enum Value {
    Int(i64),
    Text(String),
    Null,
}

// How psql shows a cell: 42, alice, and nothing at all for NULL.
impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        todo!()
    }
}

// Value::from(42) or 42.into() gives Value::Int(42).
impl From<i64> for Value {
    fn from(n: i64) -> Value {
        todo!()
    }
}

// Value::from("alice") gives Value::Text("alice".to_string()).
impl From<&str> for Value {
    fn from(s: &str) -> Value {
        todo!()
    }
}

// A cell with nothing in it is NULL.
impl Default for Value {
    fn default() -> Value {
        todo!()
    }
}

fn main() {
    let row = vec![Value::from(1), Value::from("alice"), Value::default()];
    for v in &row {
        println!("{:?} shows as [{}]", v, v);
    }
    let n: Value = 7.into();
    println!("{n}");
}
`,
      tests: rs`
    #[test]
    fn an_int_shows_as_its_digits() {
        assert_eq!(Value::Int(42).to_string(), "42", "Value::Int(42) should show as 42");
        assert_eq!(Value::Int(-7).to_string(), "-7", "Value::Int(-7) should show as -7");
    }

    #[test]
    fn text_shows_without_quotes() {
        assert_eq!(Value::Text("alice".to_string()).to_string(), "alice", "Text should show the text itself, without quotes");
    }

    #[test]
    fn null_shows_as_an_empty_cell() {
        assert_eq!(Value::Null.to_string(), "", "Null should show as nothing, like an empty psql cell");
    }

    #[test]
    fn from_an_integer_makes_an_int() {
        assert_eq!(Value::from(5), Value::Int(5), "Value::from(5) should be Value::Int(5)");
        let v: Value = 9.into();
        assert_eq!(v, Value::Int(9), "9.into() should be Value::Int(9)");
    }

    #[test]
    fn from_a_str_makes_text() {
        assert_eq!(Value::from("bob"), Value::Text("bob".to_string()), "Value::from(\"bob\") should be Value::Text(\"bob\")");
    }

    #[test]
    fn the_default_value_is_null() {
        assert_eq!(Value::default(), Value::Null, "Value::default() should be Value::Null");
    }
`,
      solution: rs`
use std::fmt;

// One cell of a table.
#[derive(Debug, PartialEq)]
enum Value {
    Int(i64),
    Text(String),
    Null,
}

// How psql shows a cell: 42, alice, and nothing at all for NULL.
impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Value::Int(n) => write!(f, "{n}"),
            Value::Text(s) => write!(f, "{s}"),
            Value::Null => Ok(()),
        }
    }
}

// Value::from(42) or 42.into() gives Value::Int(42).
impl From<i64> for Value {
    fn from(n: i64) -> Value {
        Value::Int(n)
    }
}

// Value::from("alice") gives Value::Text("alice".to_string()).
impl From<&str> for Value {
    fn from(s: &str) -> Value {
        Value::Text(s.to_string())
    }
}

// A cell with nothing in it is NULL.
impl Default for Value {
    fn default() -> Value {
        Value::Null
    }
}

fn main() {
    let row = vec![Value::from(1), Value::from("alice"), Value::default()];
    for v in &row {
        println!("{:?} shows as [{}]", v, v);
    }
    let n: Value = 7.into();
    println!("{n}");
}
`,
      hints: [
        'Start with `From` and `Default`: each body is a single expression that builds the right variant.',
        'In `fmt`, `match self` and handle each variant. `write!(f, "{n}")` writes into the formatter and returns the `fmt::Result` you need.',
        'For `Null`, write nothing at all. The function still has to return a `fmt::Result`: `Ok(())` means "done, no error".',
        { code: rs`
fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
    match self {
        Value::Int(n) => write!(f, "{n}"),
        Value::Text(s) => /* like Int */,
        Value::Null => /* write nothing */,
    }
}` },
      ],
      after: [
        'minipg will have nearly the same `Value` enum. Its `Display` will print every cell of a `select` result, and `From` will turn parsed SQL literals into values.',
      ],
    },
    {
      type: 'task', id: 't-trait', kind: 'build', title: 'Write a trait',
      file: 'p1_14b_trait.rs',
      blocks: [
        'Now you write your own trait. `Storage` describes anything that can keep rows by id. Two different engines implement it. `ListStorage` scans a `Vec` (slow lookups, keeps insertion order) and `MapStorage` uses a `HashMap` (fast lookups).',
        { steps: [
          'Write the three methods of `Storage` for `ListStorage`. `put` with an id that is already there replaces its name.',
          'Write them for `MapStorage`.',
          'Write the generic function `load`, which puts many rows into any `Storage`.',
        ] },
        '`is_empty` has a body inside the trait, which makes it a **default method**. Both engines get it for free, because it only uses `len`.',
      ],
      newHere: [
        { name: '`trait Storage { ... }`', what: '`trait Storage { ... }` declares a trait. Each `fn` line ending in `;` is a method every implementing type must write. The trait lists signatures only.' },
        { name: '`fn is_empty(&self) -> bool { self.len() == 0 }`', what: '`is_empty` has a body inside the trait, so it is a **default method**. Types get it without writing it, and may replace it if they want.' },
        { name: '`&mut self` and `&self`', what: '`put` changes the store, so it borrows it mutably. `get` and `len` only read it. Lesson 1.9 showed these on methods.' },
        { name: '`Vec<(u32, String)>`', what: '`Vec<(u32, String)>` is a `Vec` of tuples. Each item is a pair of an id and a name.' },
        { name: '`HashMap<u32, String>`', what: '`HashMap<u32, String>` maps an id to a name, as in lesson 1.12.' },
        { name: '`impl Storage for ListStorage`', what: 'This block writes the trait\'s methods for one type, the same as `impl Display for Point`.' },
        { name: '`fn load<S: Storage>(store: &mut S, ...)`', what: '`load` is a generic function, as in the read section. `S` is any type that implements `Storage`. Inside, you can call only the methods `Storage` promises.' },
        { name: '`rows: &[(u32, &str)]`', what: '`rows` is a slice of pairs, each an id and a borrowed name.' },
        { name: '`mut s: S` in the test helper', what: '`mut` in front of a parameter lets the function change its own copy. `check_engine` owns `s`, so it can call `put` on it.' },
        { name: '`.map(|(id, _)| *id)` in the tests', what: 'In `|(id, _)|`, the closure parameter is a pattern. It splits each pair and ignores the name.' },
        { name: '`iter_mut()`, `find(...)` and `.cloned()`', what: '`iter_mut` hands out `&mut` references to the items. `find` returns the first item the closure accepts, as an `Option`. `cloned` turns an `Option<&String>` into an `Option<String>` by cloning the inside.' },
      ],
      why: [
        { name: '`self.rows.iter_mut().find(|(k, _)| *k == id)`',
          what: 'This walks the pairs with mutable references and stops at the first pair whose id matches. The result is an `Option<&mut (u32, String)>`.',
          why: 'We need to change the name in place when the id exists. A mutable reference lets us do that without removing and re-adding the pair, which keeps the insertion order.' },
        { name: '`Some((_, old)) => *old = name.to_string()`',
          what: 'The pattern pulls a `&mut String` named `old` out of the pair. `*old = ...` puts a new `String` there, and the old one is dropped.',
          why: 'The `*` writes through the reference into the `Vec`. Without it, you would only change the local variable `old`.' },
        { name: '`None => self.rows.push(...)`',
          what: 'A new id goes at the end of the `Vec`.',
          why: 'Pushing at the end keeps rows in the order they first arrived, which the order test checks.' },
        { name: '`.find(...).map(|(_, name)| name.clone())`',
          what: '`Option::map` changes the value inside a `Some` and leaves a `None` alone. Here it turns the found pair into a copy of its name.',
          why: 'It avoids a `match` with two arms when one arm only passes `None` along.' },
        { name: '`get` returns `Option<String>`',
          what: 'Both engines return a copy of the name.',
          why: 'Returning `Option<&str>` would avoid the copy, but a trait method that returns a reference needs lifetime annotations. We return an owned `String` to keep the trait simple. The cost is one copy per `get`.' },
        { name: '`self.rows.insert(id, name.to_string())`',
          what: '`insert` adds the pair, or replaces the name if the id is already there.',
          why: 'That is exactly the rule `put` asks for, so `MapStorage::put` is one line.' },
        { name: '`self.rows.get(&id).cloned()`',
          what: 'A `HashMap` looks keys up by reference, so `get` takes `&id`. `.cloned()` copies the `String` out of the `Option<&String>`.',
          why: '`.cloned()` is the short form of `.map(|name| name.clone())`.' },
        { name: '`for (id, name) in rows { store.put(*id, name); }`',
          what: 'Looping over a `&[(u32, &str)]` gives a reference to each pair, so `id` is a `&u32` and `name` is a `&&str`. `*id` copies the number. Rust follows the extra `&` on `name` for you when it is passed as a `&str`.',
          why: 'A `for` loop is clearest here, because each round does an action and builds nothing.' },
        { name: 'A generic `load<S: Storage>`',
          what: 'The compiler makes one copy of `load` for `ListStorage` and one for `MapStorage`.',
          why: 'Each call is direct and fast. The next section shows the other choice, `dyn Storage`, which decides at run time.' },
      ],
      starter: rs`
use std::collections::HashMap;

// Anything that can keep rows (an id and a name) by id.
trait Storage {
    // Store a row. If the id is already there, replace its name.
    fn put(&mut self, id: u32, name: &str);
    // The name stored for this id, if any.
    fn get(&self, id: u32) -> Option<String>;
    // How many rows are stored.
    fn len(&self) -> usize;
    // A default method: every Storage gets this for free.
    fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

// Rows in a Vec, in insertion order. Finding one means a scan: O(n).
struct ListStorage {
    rows: Vec<(u32, String)>,
}

// Rows in a HashMap. Finding one is O(1) on average.
struct MapStorage {
    rows: HashMap<u32, String>,
}

impl Storage for ListStorage {
    fn put(&mut self, id: u32, name: &str) {
        todo!()
    }
    fn get(&self, id: u32) -> Option<String> {
        todo!()
    }
    fn len(&self) -> usize {
        todo!()
    }
}

impl Storage for MapStorage {
    fn put(&mut self, id: u32, name: &str) {
        todo!()
    }
    fn get(&self, id: u32) -> Option<String> {
        todo!()
    }
    fn len(&self) -> usize {
        todo!()
    }
}

// Put every row into the store. Works for any type that implements Storage.
fn load<S: Storage>(store: &mut S, rows: &[(u32, &str)]) {
    todo!()
}

fn main() {
    let rows = [(1, "alice"), (2, "bob"), (1, "alicia")];

    let mut list = ListStorage { rows: Vec::new() };
    let mut map = MapStorage { rows: HashMap::new() };
    println!("empty at first: {} {}", list.is_empty(), map.is_empty());

    load(&mut list, &rows);
    load(&mut map, &rows);
    println!("list: {} rows, id 1 is {:?}", list.len(), list.get(1));
    println!("map:  {} rows, id 2 is {:?}", map.len(), map.get(2));
    println!("list order: {:?}", list.rows);
}
`,
      tests: rs`
    fn check_engine<S: Storage>(mut s: S, engine: &str) {
        assert!(s.is_empty(), "{engine}: a new store should be empty");
        s.put(1, "alice");
        s.put(2, "bob");
        assert_eq!(s.len(), 2, "{engine}: after two puts, len should be 2");
        assert_eq!(s.get(1), Some("alice".to_string()), "{engine}: get(1) should be alice");
        assert_eq!(s.get(2), Some("bob".to_string()), "{engine}: get(2) should be bob");
        assert_eq!(s.get(3), None, "{engine}: get(3) should be None, nothing stored there");
        assert!(!s.is_empty(), "{engine}: a store with rows should not be empty");
    }

    #[test]
    fn list_storage_puts_and_gets() {
        check_engine(ListStorage { rows: Vec::new() }, "ListStorage");
    }

    #[test]
    fn map_storage_puts_and_gets() {
        check_engine(MapStorage { rows: HashMap::new() }, "MapStorage");
    }

    #[test]
    fn putting_an_existing_id_replaces_the_name() {
        let mut list = ListStorage { rows: Vec::new() };
        list.put(1, "alice");
        list.put(1, "alicia");
        assert_eq!(list.len(), 1, "ListStorage: the same id twice should still be one row");
        assert_eq!(list.get(1), Some("alicia".to_string()), "ListStorage: the second put should replace the name");

        let mut map = MapStorage { rows: HashMap::new() };
        map.put(1, "alice");
        map.put(1, "alicia");
        assert_eq!(map.len(), 1, "MapStorage: the same id twice should still be one row");
        assert_eq!(map.get(1), Some("alicia".to_string()), "MapStorage: the second put should replace the name");
    }

    #[test]
    fn list_storage_keeps_insertion_order() {
        let mut list = ListStorage { rows: Vec::new() };
        list.put(3, "c");
        list.put(1, "a");
        list.put(3, "cc");
        let ids: Vec<u32> = list.rows.iter().map(|(id, _)| *id).collect();
        assert_eq!(ids, vec![3, 1], "ListStorage should keep rows in the order they were first put, replacing in place");
    }

    #[test]
    fn load_works_for_every_engine() {
        let rows = [(1, "a"), (2, "b"), (3, "c")];
        let mut list = ListStorage { rows: Vec::new() };
        load(&mut list, &rows);
        assert_eq!(list.len(), 3, "load should put all 3 rows into a ListStorage");
        let mut map = MapStorage { rows: HashMap::new() };
        load(&mut map, &rows);
        assert_eq!(map.len(), 3, "load should put all 3 rows into a MapStorage");
        assert_eq!(map.get(3), Some("c".to_string()), "after load, get(3) should be c");
    }
`,
      solution: rs`
use std::collections::HashMap;

// Anything that can keep rows (an id and a name) by id.
trait Storage {
    // Store a row. If the id is already there, replace its name.
    fn put(&mut self, id: u32, name: &str);
    // The name stored for this id, if any.
    fn get(&self, id: u32) -> Option<String>;
    // How many rows are stored.
    fn len(&self) -> usize;
    // A default method: every Storage gets this for free.
    fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

// Rows in a Vec, in insertion order. Finding one means a scan: O(n).
struct ListStorage {
    rows: Vec<(u32, String)>,
}

// Rows in a HashMap. Finding one is O(1) on average.
struct MapStorage {
    rows: HashMap<u32, String>,
}

impl Storage for ListStorage {
    fn put(&mut self, id: u32, name: &str) {
        match self.rows.iter_mut().find(|(k, _)| *k == id) {
            Some((_, old)) => *old = name.to_string(),
            None => self.rows.push((id, name.to_string())),
        }
    }
    fn get(&self, id: u32) -> Option<String> {
        self.rows.iter().find(|(k, _)| *k == id).map(|(_, name)| name.clone())
    }
    fn len(&self) -> usize {
        self.rows.len()
    }
}

impl Storage for MapStorage {
    fn put(&mut self, id: u32, name: &str) {
        self.rows.insert(id, name.to_string());
    }
    fn get(&self, id: u32) -> Option<String> {
        self.rows.get(&id).cloned()
    }
    fn len(&self) -> usize {
        self.rows.len()
    }
}

// Put every row into the store. Works for any type that implements Storage.
fn load<S: Storage>(store: &mut S, rows: &[(u32, &str)]) {
    for (id, name) in rows {
        store.put(*id, name);
    }
}

fn main() {
    let rows = [(1, "alice"), (2, "bob"), (1, "alicia")];

    let mut list = ListStorage { rows: Vec::new() };
    let mut map = MapStorage { rows: HashMap::new() };
    println!("empty at first: {} {}", list.is_empty(), map.is_empty());

    load(&mut list, &rows);
    load(&mut map, &rows);
    println!("list: {} rows, id 1 is {:?}", list.len(), list.get(1));
    println!("map:  {} rows, id 2 is {:?}", map.len(), map.get(2));
    println!("list order: {:?}", list.rows);
}
`,
      hints: [
        'Start with `MapStorage`, because a `HashMap` already does all three jobs. `insert` replaces an existing key, `get(&id)` gives an `Option<&String>`, and `len()` counts.',
        '`get` must return an owned `Option<String>`, but the map gives you `Option<&String>`. `.cloned()` turns `Option<&String>` into `Option<String>` by cloning the inside.',
        'For `ListStorage::put`, first look for the id: `self.rows.iter_mut().find(|(k, _)| *k == id)`. If you find it, you get a `&mut` to the pair and can overwrite the name. If not, `push` a new pair.',
        '`load` loops over the slice and calls `store.put(...)`. It knows only that `S` is a `Storage`, which is enough to call `put`. Iterating `&[(u32, &str)]` gives references to pairs, so use `*id`.',
        { code: rs`
fn put(&mut self, id: u32, name: &str) {
    match self.rows.iter_mut().find(|(k, _)| *k == id) {
        Some((_, old)) => *old = name.to_string(),
        None => /* add a new row */,
    }
}` },
      ],
      after: [
        'The two engines share one trait but have different costs. Code written against `Storage` works with either one. minipg uses this idea later. Its executor works with anything that gives rows, whether it scans a table or walks an index.',
      ],
    },
    {
      type: 'read', id: 'dyn', title: 'dyn Trait: choosing at run time',
      blocks: [
        'Generics pick the type at compile time. Sometimes you know the type only at run time, for example a list of different filters chosen from what the user typed. A `Vec` holds one type only, so you store them as `Box<dyn Filter>`, which means "a box holding some type that implements `Filter`".',
        { code: rs`
trait Filter {
    fn keep(&self, n: u32) -> bool;
}

struct Above(u32);
struct Even;

impl Filter for Above {
    fn keep(&self, n: u32) -> bool {
        n > self.0
    }
}

impl Filter for Even {
    fn keep(&self, n: u32) -> bool {
        n % 2 == 0
    }
}

fn main() {
    let filters: Vec<Box<dyn Filter>> = vec![Box::new(Above(3)), Box::new(Even)];
    for n in 1..=8 {
        if filters.iter().all(|f| f.keep(n)) {
            println!("{n} passes");
        }
    }
    println!("a Box<dyn Filter> is {} bytes", std::mem::size_of::<Box<dyn Filter>>());
    println!("a Box<Above> is {} bytes", std::mem::size_of::<Box<Above>>());
}`, run: true },
        { terms: [
          ['`struct Above(u32);`', 'a tuple struct with one field, read with `self.0`'],
          ['`struct Even;`', 'a **unit struct**: a type with no fields at all. It takes 0 bytes. It is useful when the type alone carries the meaning.'],
          ['`Box::new(x)`', 'moves `x` onto the heap and gives you a `Box`, a pointer that owns it. When the `Box` is dropped, the value is freed.'],
          ['`Vec<Box<dyn Filter>>`', 'a `Vec` of boxes, each holding some type that implements `Filter`. The type is written on the `let`, so Rust turns each `Box<Above>` or `Box<Even>` into a `Box<dyn Filter>`.'],
          ['`filters.iter().all(|f| f.keep(n))`', '`true` when every filter keeps `n`. It stops at the first filter that says no.'],
        ] },
        'The last two lines show that a `Box<dyn Filter>` is 16 bytes, twice a normal pointer. It is a **fat pointer**, made of one pointer to the data and one to a **vtable**, a small table of function pointers for that type.',
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="A Box dyn Filter is two pointers: a data pointer to the Above struct on the heap, and a vtable pointer to a static table holding drop, size, align and the address of Above's keep function">
  <text x="20" y="20" class="lbl">stack: Box&lt;dyn Filter&gt; (16 bytes)</text>
  <rect x="20" y="30" width="110" height="40" rx="3" class="hot"/><text x="75" y="55" text-anchor="middle" class="mono">data ptr</text>
  <rect x="130" y="30" width="110" height="40" rx="3" class="hot"/><text x="185" y="55" text-anchor="middle" class="mono">vtable ptr</text>
  <path class="arrow" d="M75 70 V140 H298"/>
  <text x="300" y="125" class="lbl">heap: the value</text>
  <rect x="300" y="135" width="130" height="35" rx="3" class="box"/><text x="365" y="157" text-anchor="middle" class="mono">Above(3)</text>
  <path class="arrow-b" d="M185 30 V15 H465 V28"/>
  <text x="470" y="20" class="lbl blue">vtable for Above as Filter</text>
  <rect x="460" y="30" width="170" height="130" rx="3" class="lend"/>
  <text x="472" y="52" class="mono">drop</text>
  <text x="472" y="76" class="mono">size: 4</text>
  <text x="472" y="100" class="mono">align: 4</text>
  <text x="472" y="124" class="mono">keep: 0x5f3a..</text>
  <text x="472" y="148" class="lbl">read-only, one per type</text>
  <text x="20" y="205" class="lbl">f.keep(n) means: load the vtable pointer, load the keep entry, call that address with the data pointer.</text>
</svg>`, caption: 'The data pointer says where the value is. The vtable pointer says which functions to call on it.' },
        { mem: 'The compiler makes one vtable per (type, trait) pair and puts it in the read-only part of the binary. A call through `dyn` is **dynamic dispatch**, decided at run time with two loads and an indirect jump. A generic call is **static dispatch**, a direct call decided at compile time and often inlined. `dyn` costs a little per call but keeps one copy of the code.', title: 'What a dyn call does' },
        { table: { head: ['', 'Generics `<T: Filter>`', '`dyn Filter`'], rows: [
          ['Chosen', 'at compile time', 'at run time'],
          ['Machine code', 'one copy per type', 'one copy'],
          ['A call', 'direct, can be inlined', 'through the vtable'],
          ['Mixed types in one Vec', 'no', 'yes'],
        ] } },
        { pg: 'Postgres is written in C, which has no traits, but it does the same by hand. Each executor node (a sequential scan, an index scan, a sort) stores a function pointer `ExecProcNode`. Asking any node for its next row is a call through that pointer, which works like a vtable with one entry.' },
      ],
    },
    {
      type: 'task', id: 't-dyn', kind: 'build', title: 'Use a trait object',
      file: 'p1_14c_dyn.rs',
      blocks: [
        'A `WHERE` clause can have several conditions. Model each one as a `Filter`, keep them in a `Vec<Box<dyn Filter>>`, and run them over some rows.',
        { steps: [
          'Implement `Filter` for `IdAbove` and `NameStartsWith`: `keep` decides whether a row stays, and `describe` gives the text from the comments.',
          'Write `apply`: the ids of the rows that every filter keeps, in row order.',
          'Write `explain`: each description in parentheses, joined by ` AND `, like the Filter line of `EXPLAIN` in Postgres. No filters at all gives `true`.',
        ] },
      ],
      newHere: [
        { name: '`trait Filter { fn keep(...); fn describe(...); }`', what: '`Filter` is a trait with two methods and no default methods. Each filter type must write both.' },
        { name: '`struct IdAbove(u32);` and `self.0`', what: '`IdAbove` is a tuple struct with one field. Inside a method, `self.0` reads that field.' },
        { name: '`Box<dyn Filter>`', what: '`Box<dyn Filter>` is a box holding some type that implements `Filter`, as in the read section. Calls on it go through the vtable.' },
        { name: '`filters: &[Box<dyn Filter>]`', what: '`filters` is a slice of boxed filters. The caller can pass a `&Vec<Box<dyn Filter>>`.' },
        { name: '`let filters: Vec<Box<dyn Filter>> = vec![Box::new(IdAbove(2)), ...]`', what: 'This `let` needs its type. Without it, Rust would see a `Box<IdAbove>` and a `Box<NameStartsWith>` and refuse to put two types in one `Vec`.' },
        { name: '`&rows()[1]` in the tests', what: '`&rows()[1]` calls `rows()`, takes the item at index 1, and borrows it. `keep` takes a `&Row`.' },
        { name: '`format!`, `starts_with`, `.all(...)` and `.join(...)`', what: '`format!` builds a `String`, and `a.starts_with(b)` checks the start of text. `all` is true when the closure is true for every item. `parts.join(" AND ")` glues a list of `String`s with the text between them.' },
      ],
      why: [
        { name: '`row.id > self.0`',
          what: 'It compares the row\'s id with the number stored in the filter.',
          why: 'The `bool` result is the last expression, so it is what `keep` returns.' },
        { name: '`format!("id > {}", self.0)`',
          what: '`format!` builds the description as a new `String`.',
          why: '`describe` returns an owned `String` because the text is built at run time from the filter\'s value.' },
        { name: '`row.name.starts_with(&self.0)`',
          what: '`self.0` is the `String` in the filter, and `&` lends it to `starts_with`.',
          why: '`starts_with` only reads the text, so it takes a borrowed one, such as a `&str` or a `&String`. The filter keeps its `String`.' },
        { name: '`filters.iter().all(|f| f.keep(row))` inside `filter`',
          what: 'Every filter checks each row. `f` is a `&Box<dyn Filter>`, and `f.keep(...)` reaches through the box to call the right `keep` through the vtable.',
          why: '`all` stops at the first filter that says no, like SQL `AND`. It is `true` for an empty list, so no filters keeps every row, as the test expects.' },
        { name: '`.map(|row| row.id)`',
          what: 'The `map` turns each kept row into its id. `id` is a `u32`, so it is copied out.',
          why: 'The function promises ids only, so we drop the rest of the row here.' },
        { name: '`if filters.is_empty() { return "true".to_string(); }`',
          what: '`explain` handles the empty case first and leaves the function.',
          why: 'Joining an empty list gives `""`, and the test wants `"true"`, as Postgres would print. Handling it first keeps the main path simple.' },
        { name: '`Vec<String>` and then `parts.join(" AND ")`',
          what: '`join` puts the separator between items, never before the first or after the last.',
          why: 'A loop with `push_str` would need to track whether it is on the first item to avoid a leading ` AND `. `join` does that for you.' },
        { name: 'The filters are boxed',
          what: 'Different filter types have different sizes. A `Vec` needs every item to be the same size.',
          why: 'A `Box` is always the same size, a fat pointer of 16 bytes, whatever is inside. That lets one `Vec` hold `IdAbove` and `NameStartsWith` side by side.' },
      ],
      starter: rs`
struct Row {
    id: u32,
    name: String,
}

trait Filter {
    // Should this row stay in the result?
    fn keep(&self, row: &Row) -> bool;
    // The condition as text, for EXPLAIN.
    fn describe(&self) -> String;
}

// Keeps rows whose id is greater than the number. Describes as: id > 2
struct IdAbove(u32);

// Keeps rows whose name starts with the text. Describes as: name LIKE 'a%'
struct NameStartsWith(String);

impl Filter for IdAbove {
    fn keep(&self, row: &Row) -> bool {
        todo!()
    }
    fn describe(&self) -> String {
        todo!()
    }
}

impl Filter for NameStartsWith {
    fn keep(&self, row: &Row) -> bool {
        todo!()
    }
    fn describe(&self) -> String {
        todo!()
    }
}

// The ids of the rows that every filter keeps, in row order.
fn apply(rows: &[Row], filters: &[Box<dyn Filter>]) -> Vec<u32> {
    todo!()
}

// "(id > 2) AND (name LIKE 'a%')". With no filters at all: "true".
fn explain(filters: &[Box<dyn Filter>]) -> String {
    todo!()
}

fn main() {
    let rows = vec![
        Row { id: 1, name: "alice".to_string() },
        Row { id: 2, name: "bob".to_string() },
        Row { id: 3, name: "anna".to_string() },
        Row { id: 4, name: "arthur".to_string() },
    ];
    let filters: Vec<Box<dyn Filter>> = vec![
        Box::new(IdAbove(2)),
        Box::new(NameStartsWith("a".to_string())),
    ];
    println!("Filter: {}", explain(&filters));
    println!("ids: {:?}", apply(&rows, &filters));
}
`,
      tests: rs`
    fn rows() -> Vec<Row> {
        vec![
            Row { id: 1, name: "alice".to_string() },
            Row { id: 2, name: "bob".to_string() },
            Row { id: 3, name: "anna".to_string() },
            Row { id: 4, name: "arthur".to_string() },
        ]
    }

    #[test]
    fn id_above_keeps_bigger_ids_only() {
        let f = IdAbove(2);
        assert!(!f.keep(&rows()[1]), "IdAbove(2) should not keep id 2");
        assert!(f.keep(&rows()[2]), "IdAbove(2) should keep id 3");
    }

    #[test]
    fn name_starts_with_checks_the_start() {
        let f = NameStartsWith("a".to_string());
        assert!(f.keep(&rows()[0]), "NameStartsWith(a) should keep alice");
        assert!(!f.keep(&rows()[1]), "NameStartsWith(a) should not keep bob");
    }

    #[test]
    fn filters_describe_themselves() {
        assert_eq!(IdAbove(2).describe(), "id > 2", "IdAbove(2) should describe itself as: id > 2");
        assert_eq!(NameStartsWith("a".to_string()).describe(), "name LIKE 'a%'", "NameStartsWith(a) should describe itself as: name LIKE 'a%'");
    }

    #[test]
    fn apply_keeps_rows_that_pass_every_filter() {
        let filters: Vec<Box<dyn Filter>> = vec![Box::new(IdAbove(2)), Box::new(NameStartsWith("a".to_string()))];
        assert_eq!(apply(&rows(), &filters), vec![3, 4], "id > 2 and name starting with a should keep ids 3 and 4");
    }

    #[test]
    fn apply_with_no_filters_keeps_everything() {
        let filters: Vec<Box<dyn Filter>> = Vec::new();
        assert_eq!(apply(&rows(), &filters), vec![1, 2, 3, 4], "with no filters, every row should be kept");
    }

    #[test]
    fn explain_joins_with_and() {
        let filters: Vec<Box<dyn Filter>> = vec![Box::new(IdAbove(2)), Box::new(NameStartsWith("a".to_string()))];
        assert_eq!(explain(&filters), "(id > 2) AND (name LIKE 'a%')", "explain should wrap each condition in parentheses and join with AND");
        let one: Vec<Box<dyn Filter>> = vec![Box::new(IdAbove(0))];
        assert_eq!(explain(&one), "(id > 0)", "one filter should be just that condition in parentheses");
    }

    #[test]
    fn explain_with_no_filters_is_true() {
        let none: Vec<Box<dyn Filter>> = Vec::new();
        assert_eq!(explain(&none), "true", "no filters should explain as: true");
    }
`,
      solution: rs`
struct Row {
    id: u32,
    name: String,
}

trait Filter {
    // Should this row stay in the result?
    fn keep(&self, row: &Row) -> bool;
    // The condition as text, for EXPLAIN.
    fn describe(&self) -> String;
}

// Keeps rows whose id is greater than the number. Describes as: id > 2
struct IdAbove(u32);

// Keeps rows whose name starts with the text. Describes as: name LIKE 'a%'
struct NameStartsWith(String);

impl Filter for IdAbove {
    fn keep(&self, row: &Row) -> bool {
        row.id > self.0
    }
    fn describe(&self) -> String {
        format!("id > {}", self.0)
    }
}

impl Filter for NameStartsWith {
    fn keep(&self, row: &Row) -> bool {
        row.name.starts_with(&self.0)
    }
    fn describe(&self) -> String {
        format!("name LIKE '{}%'", self.0)
    }
}

// The ids of the rows that every filter keeps, in row order.
fn apply(rows: &[Row], filters: &[Box<dyn Filter>]) -> Vec<u32> {
    rows.iter()
        .filter(|row| filters.iter().all(|f| f.keep(row)))
        .map(|row| row.id)
        .collect()
}

// "(id > 2) AND (name LIKE 'a%')". With no filters at all: "true".
fn explain(filters: &[Box<dyn Filter>]) -> String {
    if filters.is_empty() {
        return "true".to_string();
    }
    let parts: Vec<String> = filters.iter().map(|f| format!("({})", f.describe())).collect();
    parts.join(" AND ")
}

fn main() {
    let rows = vec![
        Row { id: 1, name: "alice".to_string() },
        Row { id: 2, name: "bob".to_string() },
        Row { id: 3, name: "anna".to_string() },
        Row { id: 4, name: "arthur".to_string() },
    ];
    let filters: Vec<Box<dyn Filter>> = vec![
        Box::new(IdAbove(2)),
        Box::new(NameStartsWith("a".to_string())),
    ];
    println!("Filter: {}", explain(&filters));
    println!("ids: {:?}", apply(&rows, &filters));
}
`,
      hints: [
        'Do the two `impl` blocks first. `self.0` is the number or text inside the tuple struct. `describe` is a `format!` that builds the text from the comment.',
        '`apply` is an iterator chain from the last lesson: go over the rows, `filter` to the ones where all filters keep the row, `map` to the id, `collect`.',
        'Inside the filter closure, `filters.iter().all(|f| f.keep(row))` asks each filter in turn. Each `f.keep` is a call through a vtable. `all` on an empty list is `true`, so no filters keeps every row.',
        'For `explain`, handle the empty case first and return `"true"`. Otherwise map each filter to `format!("({})", f.describe())`, collect into a `Vec<String>`, and call `.join(" AND ")`.',
        { code: rs`
fn apply(rows: &[Row], filters: &[Box<dyn Filter>]) -> Vec<u32> {
    rows.iter()
        .filter(|row| /* every filter keeps it */)
        .map(|row| row.id)
        .collect()
}` },
      ],
      after: [
        'A real query engine is built the same way. Its conditions are objects that share one trait, picked at run time from what the user typed. In Postgres, `EXPLAIN select * from t where id > 2 and name like \'a%\'` prints a `Filter:` line much like yours.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-trait', q: 'What is a trait, and what does `impl Display for Point` give you?', a: 'A trait is a named set of methods a type promises to have. Implementing `Display` (its `fmt` method) lets `Point` be used with `{}`, `format!` and `.to_string()`.' },
        { id: 'r-std', q: 'Name four standard traits and what each is for.', a: '`Debug`: programmer view for `{:?}`, usually derived. `Display`: user view for `{}`, written by hand. `From<T>`: build from a `T`, gives `.into()` for free. `Default`: a sensible empty value.' },
        { id: 'r-mono', q: 'What does the compiler do with `fn show<T: Display>(x: T)` when you call it with three types?', a: 'This is monomorphization. It makes three copies of the machine code, one per type, each calling that type\'s `fmt` directly. The calls are fast and the binary is bigger.' },
        { id: 'r-fat', q: 'Draw a `Box<dyn Filter>` in memory and say what a method call through it does.', draw: true, a: 'Two pointers (16 bytes): a data pointer to the value on the heap and a vtable pointer to a static table (drop, size, align, and one entry per method). A call loads the method address from the vtable and calls it with the data pointer. This is dynamic dispatch.' },
        { id: 'r-when', q: 'When would you use `dyn Trait` instead of a generic?', a: 'When the concrete type is only known at run time, or when you need values of different types in one collection, like `Vec<Box<dyn Filter>>`. Generics are for when the type is known at compile time and speed matters.' },
      ],
    },
  ],
};
