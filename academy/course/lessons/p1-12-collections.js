const rs = String.raw;

const A_STARTER = rs`
// Count words with a HashMap. main is your playground.
use std::collections::HashMap;

fn main() {
    let counts = word_counts("the cat saw The dog and the bird");
    println!("{counts:?}");
    println!("the: {}", count_of(&counts, "the"));
    println!("fish: {}", count_of(&counts, "fish"));
}

// How many times each word appears. Words are split on whitespace and
// lowercased, so "The" and "the" are the same word.
fn word_counts(text: &str) -> HashMap<String, usize> {
    todo!()
}

// The count for one word, or 0 if it never appeared.
fn count_of(counts: &HashMap<String, usize>, word: &str) -> usize {
    todo!()
}
`;

const A_SOLUTION = rs`
// Count words with a HashMap. main is your playground.
use std::collections::HashMap;

fn main() {
    let counts = word_counts("the cat saw The dog and the bird");
    println!("{counts:?}");
    println!("the: {}", count_of(&counts, "the"));
    println!("fish: {}", count_of(&counts, "fish"));
}

// How many times each word appears. Words are split on whitespace and
// lowercased, so "The" and "the" are the same word.
fn word_counts(text: &str) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for word in text.split_whitespace() {
        let count = counts.entry(word.to_lowercase()).or_insert(0);
        *count += 1;
    }
    counts
}

// The count for one word, or 0 if it never appeared.
fn count_of(counts: &HashMap<String, usize>, word: &str) -> usize {
    match counts.get(word) {
        Some(n) => *n,
        None => 0,
    }
}
`;

const A_TESTS = rs`
    #[test]
    fn counts_each_word() {
        let c = word_counts("a b a c a");
        assert_eq!(c.get("a"), Some(&3), "\"a\" appears 3 times");
        assert_eq!(c.get("b"), Some(&1), "\"b\" appears once");
        assert_eq!(c.len(), 3, "there are 3 different words: a, b, c");
    }

    #[test]
    fn upper_and_lower_case_are_the_same_word() {
        let c = word_counts("The the THE");
        assert_eq!(c.get("the"), Some(&3), "The, the and THE should all count as \"the\"");
        assert_eq!(c.len(), 1, "only one key, the lowercase \"the\"");
    }

    #[test]
    fn empty_text_has_no_words() {
        assert!(word_counts("   ").is_empty(), "text with only spaces should give an empty map");
    }

    #[test]
    fn count_of_a_missing_word_is_zero() {
        let c = word_counts("one two two");
        assert_eq!(count_of(&c, "two"), 2, "\"two\" appears twice");
        assert_eq!(count_of(&c, "three"), 0, "a word that never appeared has count 0");
    }
`;

const B_STARTER = rs`
// Iterators and closures. main is your playground.
struct User {
    name: String,
    age: u32,
}

fn main() {
    let users = vec![
        User { name: "ada".to_string(), age: 36 },
        User { name: "tim".to_string(), age: 12 },
        User { name: "grace".to_string(), age: 45 },
    ];
    println!("{:?}", doubled(&[1, 2, 3]));
    println!("{:?}", adult_names(&users));
    println!("{}", total_age(&users));
    println!("{}", count_older_than(&users, 40));
}

// Every number times two, in the same order.
fn doubled(nums: &[i32]) -> Vec<i32> {
    todo!()
}

// The names of users aged 18 or more, in the same order.
fn adult_names(users: &[User]) -> Vec<String> {
    todo!()
}

// The sum of all ages.
fn total_age(users: &[User]) -> u32 {
    todo!()
}

// How many users are strictly older than min_age.
fn count_older_than(users: &[User], min_age: u32) -> usize {
    todo!()
}
`;

const B_SOLUTION = rs`
// Iterators and closures. main is your playground.
struct User {
    name: String,
    age: u32,
}

fn main() {
    let users = vec![
        User { name: "ada".to_string(), age: 36 },
        User { name: "tim".to_string(), age: 12 },
        User { name: "grace".to_string(), age: 45 },
    ];
    println!("{:?}", doubled(&[1, 2, 3]));
    println!("{:?}", adult_names(&users));
    println!("{}", total_age(&users));
    println!("{}", count_older_than(&users, 40));
}

// Every number times two, in the same order.
fn doubled(nums: &[i32]) -> Vec<i32> {
    nums.iter().map(|n| n * 2).collect()
}

// The names of users aged 18 or more, in the same order.
fn adult_names(users: &[User]) -> Vec<String> {
    users
        .iter()
        .filter(|u| u.age >= 18)
        .map(|u| u.name.clone())
        .collect()
}

// The sum of all ages.
fn total_age(users: &[User]) -> u32 {
    users.iter().map(|u| u.age).sum()
}

// How many users are strictly older than min_age.
fn count_older_than(users: &[User], min_age: u32) -> usize {
    users.iter().filter(|u| u.age > min_age).count()
}
`;

const B_TESTS = rs`
    fn people() -> Vec<User> {
        vec![
            User { name: "ada".to_string(), age: 36 },
            User { name: "tim".to_string(), age: 12 },
            User { name: "grace".to_string(), age: 45 },
            User { name: "sam".to_string(), age: 18 },
        ]
    }

    #[test]
    fn doubled_doubles_each_number() {
        assert_eq!(doubled(&[1, -2, 3]), vec![2, -4, 6], "each number should be multiplied by 2, in order");
        assert_eq!(doubled(&[]), Vec::<i32>::new(), "nothing in, nothing out");
    }

    #[test]
    fn adult_names_keeps_18_and_over_in_order() {
        assert_eq!(adult_names(&people()), vec!["ada".to_string(), "grace".to_string(), "sam".to_string()], "tim is 12 and should be left out; sam is exactly 18 and stays");
    }

    #[test]
    fn total_age_adds_every_age() {
        assert_eq!(total_age(&people()), 111, "36 + 12 + 45 + 18 = 111");
        assert_eq!(total_age(&[]), 0, "the sum of nothing is 0");
    }

    #[test]
    fn count_older_than_uses_the_given_age() {
        assert_eq!(count_older_than(&people(), 40), 1, "only grace is older than 40");
        assert_eq!(count_older_than(&people(), 18), 2, "older than 18 means strictly more: ada and grace, not sam");
        assert_eq!(count_older_than(&people(), 100), 0, "nobody is older than 100");
    }
`;

const C_STARTER = rs`
// Sort and search, and count the work. main is your playground.
fn main() {
    let ids = sorted(&[42, 7, 19, 3, 25]);
    println!("{ids:?}");

    let big: Vec<u32> = (1..=1_000_000).collect();
    let (found, steps) = linear_search(&big, 999_999);
    println!("linear: {found:?} after {steps} steps");
    let (found, steps) = binary_search(&big, 999_999);
    println!("binary: {found:?} after {steps} steps");
}

// A sorted copy, smallest first. The input is not changed.
fn sorted(ids: &[u32]) -> Vec<u32> {
    todo!()
}

// Look at each element from the start. Return (index of target, elements looked at).
// Not found: (None, ids.len()).
fn linear_search(ids: &[u32], target: u32) -> (Option<usize>, usize) {
    todo!()
}

// ids must be sorted. Halve the range each step.
// Return (index of target, number of times you looked at a middle element).
fn binary_search(ids: &[u32], target: u32) -> (Option<usize>, usize) {
    todo!()
}
`;

const C_SOLUTION = rs`
// Sort and search, and count the work. main is your playground.
fn main() {
    let ids = sorted(&[42, 7, 19, 3, 25]);
    println!("{ids:?}");

    let big: Vec<u32> = (1..=1_000_000).collect();
    let (found, steps) = linear_search(&big, 999_999);
    println!("linear: {found:?} after {steps} steps");
    let (found, steps) = binary_search(&big, 999_999);
    println!("binary: {found:?} after {steps} steps");
}

// A sorted copy, smallest first. The input is not changed.
fn sorted(ids: &[u32]) -> Vec<u32> {
    let mut copy = ids.to_vec();
    copy.sort();
    copy
}

// Look at each element from the start. Return (index of target, elements looked at).
// Not found: (None, ids.len()).
fn linear_search(ids: &[u32], target: u32) -> (Option<usize>, usize) {
    let mut steps = 0;
    for (i, id) in ids.iter().enumerate() {
        steps += 1;
        if *id == target {
            return (Some(i), steps);
        }
    }
    (None, steps)
}

// ids must be sorted. Halve the range each step.
// Return (index of target, number of times you looked at a middle element).
fn binary_search(ids: &[u32], target: u32) -> (Option<usize>, usize) {
    let mut low = 0;           // first index that might hold target
    let mut high = ids.len();  // one past the last index that might hold it
    let mut steps = 0;
    while low < high {
        let mid = low + (high - low) / 2;
        steps += 1;
        if ids[mid] == target {
            return (Some(mid), steps);
        } else if ids[mid] < target {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    (None, steps)
}
`;

const C_TESTS = rs`
    #[test]
    fn sorted_returns_a_sorted_copy() {
        let original = [42, 7, 19, 3];
        assert_eq!(sorted(&original), vec![3, 7, 19, 42], "the copy should be sorted smallest first");
        assert_eq!(original, [42, 7, 19, 3], "the input should not change");
    }

    #[test]
    fn linear_search_finds_and_counts() {
        let ids = [5, 8, 13, 21];
        assert_eq!(linear_search(&ids, 5), (Some(0), 1), "the first element is found after looking at 1 element");
        assert_eq!(linear_search(&ids, 21), (Some(3), 4), "the last element is found after looking at all 4");
        assert_eq!(linear_search(&ids, 9), (None, 4), "a missing value means looking at every element");
    }

    #[test]
    fn binary_search_finds_every_element() {
        let ids: Vec<u32> = (1..=1000).collect();
        for target in [1, 2, 500, 999, 1000] {
            let (found, _) = binary_search(&ids, target);
            assert_eq!(found, Some((target - 1) as usize), "{target} is at index {}", target - 1);
        }
    }

    #[test]
    fn binary_search_reports_missing_values() {
        let ids = [10, 20, 30, 40];
        assert_eq!(binary_search(&ids, 25).0, None, "25 is not in the list");
        assert_eq!(binary_search(&ids, 5).0, None, "5 is smaller than everything");
        assert_eq!(binary_search(&ids, 99).0, None, "99 is larger than everything");
        assert_eq!(binary_search(&[], 1), (None, 0), "an empty list needs no steps");
    }

    #[test]
    fn binary_search_needs_about_log2_n_steps() {
        let ids: Vec<u32> = (1..=1_000_000).collect();
        for target in [1, 500_000, 999_999, 1_000_000, 0, 2_000_000] {
            let (_, steps) = binary_search(&ids, target);
            assert!(steps <= 20, "a million elements should need at most 20 halvings, but finding {target} took {steps} steps");
        }
        let (_, linear_steps) = linear_search(&ids, 1_000_000);
        assert_eq!(linear_steps, 1_000_000, "a linear search for the last of a million looks at all of them");
    }
`;

export default {
  goal: 'Store and find data with Vec and HashMap, transform it with iterators and closures, and see how much faster it is to jump to the answer than to scan every item.',
  sections: [
    {
      type: 'read', id: 'hashmap', title: 'HashMap: find a value by its key',
      blocks: [
        'A `Vec` finds things by position, as in `v[3]`. Often you want to find a value by a **key** instead, such as the row for user `ada` or the count for the word `the`. A `HashMap<K, V>` stores pairs of key and value and finds a value from its key.',
        { code: rs`
use std::collections::HashMap;

fn main() {
    let mut ages: HashMap<String, u32> = HashMap::new();
    ages.insert("ada".to_string(), 36);
    ages.insert("grace".to_string(), 45);
    ages.insert("ada".to_string(), 37);    // same key: replaces 36

    println!("{:?}", ages.get("ada"));      // Some(37)
    println!("{:?}", ages.get("linus"));    // None
    println!("{} people", ages.len());

    // count with entry: get the slot for a key, inserting 0 if it is new
    let mut counts: HashMap<char, u32> = HashMap::new();
    for c in "banana".chars() {
        *counts.entry(c).or_insert(0) += 1;
    }
    println!("{counts:?}");
}`, run: true },
        { terms: [
          ['`use std::collections::HashMap;`', 'makes the short name `HashMap` work in this file. The type lives in the standard library module `std::collections`.'],
          ['`HashMap<String, u32>`', 'a map with `String` keys and `u32` values'],
          ['`HashMap::new()`', 'an empty map'],
          ['`ages.insert(key, value)`', 'stores the pair. If the key is already there, the new value replaces the old one.'],
          ['`ages.len()`', 'how many keys the map holds'],
          ['`"banana".chars()`', 'the characters one by one, as in lesson 1.8. Each `c` is a `char`.'],
        ] },
        '`get` returns an `Option`, because the key might not be there. A missing key gives `None`, so there is no null and no crash. `entry(key).or_insert(0)` returns a `&mut` to the value for that key, and creates the value first if needed. The `*` in front writes through that reference.',
        { svg: `<svg viewBox="0 0 640 220" role="img" aria-label="The key ada goes through the hash function and becomes a number, 5 modulo 8 is slot 5. The map jumps straight to slot 5 of its bucket array on the heap, where ada and 37 are stored">
  <rect x="10" y="40" width="90" height="40" class="hot"/><text x="55" y="65" text-anchor="middle" class="mono">"ada"</text>
  <rect x="140" y="30" width="120" height="60" class="box"/><text x="200" y="56" text-anchor="middle" class="t">hash</text><text x="200" y="76" text-anchor="middle" class="lbl">key to a number</text>
  <path class="arrow" d="M100 60 H138"/>
  <text x="290" y="56" class="mono">8130...5</text><text x="290" y="76" class="lbl">mod 8 = 5</text>
  <path class="arrow" d="M260 60 H282"/>
  <text x="200" y="125" class="lbl">heap: an array of slots</text>
  <rect x="200" y="135" width="50" height="40" class="box"/><rect x="250" y="135" width="50" height="40" class="box"/>
  <rect x="300" y="135" width="50" height="40" class="box"/><text x="325" y="160" text-anchor="middle" class="mono">grace</text>
  <rect x="350" y="135" width="50" height="40" class="box"/><rect x="400" y="135" width="50" height="40" class="box"/>
  <rect x="450" y="135" width="80" height="40" class="ok"/><text x="490" y="160" text-anchor="middle" class="mono">ada 37</text>
  <rect x="530" y="135" width="50" height="40" class="box"/><rect x="580" y="135" width="50" height="40" class="box"/>
  <text x="225" y="192" text-anchor="middle" class="lbl">0</text><text x="490" y="192" text-anchor="middle" class="lbl">5</text><text x="605" y="192" text-anchor="middle" class="lbl">7</text>
  <path class="arrow-o" d="M370 65 C450 65 490 90 490 133"/>
  <text x="10" y="212" class="lbl">the hash gives the slot, so the cost does not grow with the number of keys</text>
</svg>`, caption: 'A hash function turns the key into a slot number, and the lookup jumps straight to that slot.' },
        { mem: 'Like a `Vec`, a `HashMap` keeps its slots in one array on the heap and grows by allocating a bigger array and moving everything over. When two keys land on the same slot (a **collision**), the map probes nearby slots. Because the order of slots comes from the hash, iterating over a map gives keys in no useful order, and the order can change between runs.' },
        { pg: 'Postgres often builds hash tables in memory. It uses them for `GROUP BY`, in a hash aggregate (the same pattern as counting words). It also uses them for joins. A hash join builds a table from one side, then probes it with each row of the other side. You will see `HashAggregate` and `Hash Join` in `EXPLAIN` output.' },
      ],
    },
    {
      type: 'read', id: 'iterators', title: 'Iterators and closures',
      blocks: [
        'You have written loops like "go through the list, keep some, change them, collect the result". Iterators say the same thing as a chain of steps:',
        { code: rs`
fn main() {
    let prices = vec![12, 250, 7, 99, 400];

    let big_with_tax: Vec<i32> = prices
        .iter()                     // give me each price (a &i32)
        .filter(|p| **p > 50)       // keep the ones over 50
        .map(|p| p * 120 / 100)     // add 20% tax
        .collect();                 // build a new Vec

    let total: i32 = prices.iter().sum();
    let limit = 100;
    let cheap = prices.iter().filter(|p| **p < limit).count();

    println!("{big_with_tax:?}  total {total}  cheap {cheap}");
}`, run: true },
        '`|p| p * 120 / 100` is a **closure**: a small function without a name, written inline. The part between the bars is its parameter. A closure can use variables from around it, like `limit` above. This is called **capturing**.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="An iterator pipeline. The Vec 12, 250, 7, 99, 400 feeds iter, then filter, then map, then collect. Collect pulls one item at a time through the chain; 12 and 7 stop at filter, the rest are changed by map and land in the new Vec">
  <rect x="10" y="40" width="110" height="44" class="box"/><text x="65" y="60" text-anchor="middle" class="mono">prices</text><text x="65" y="76" text-anchor="middle" class="lbl">12 250 7 99 400</text>
  <rect x="150" y="40" width="80" height="44" class="box"/><text x="190" y="67" text-anchor="middle" class="mono">iter</text>
  <rect x="260" y="40" width="100" height="44" class="box"/><text x="310" y="60" text-anchor="middle" class="mono">filter</text><text x="310" y="76" text-anchor="middle" class="lbl">p &gt; 50</text>
  <rect x="390" y="40" width="100" height="44" class="box"/><text x="440" y="60" text-anchor="middle" class="mono">map</text><text x="440" y="76" text-anchor="middle" class="lbl">p * 1.2</text>
  <rect x="520" y="40" width="110" height="44" class="hot"/><text x="575" y="60" text-anchor="middle" class="mono">collect</text><text x="575" y="76" text-anchor="middle" class="lbl">300 118 480</text>
  <path class="arrow" d="M120 62 H148"/><path class="arrow" d="M230 62 H258"/><path class="arrow" d="M360 62 H388"/><path class="arrow" d="M490 62 H518"/>
  <path class="arrow-b" d="M575 100 V130 H190 V100"/>
  <text x="380" y="150" text-anchor="middle" class="lbl">collect asks for the next item, and each step asks the one before it</text>
  <text x="310" y="180" text-anchor="middle" class="lbl">12 and 7 stop at filter. No temporary list is built between the steps</text>
</svg>`, caption: 'Items flow one at a time. The final step asks for each item, and each step before it hands over its next one.' },
        { terms: [
          ['iterator', 'Something with a `next()` method that returns `Some(item)` until it returns `None`. `for` loops use one underneath.'],
          ['adapter', 'A step that wraps an iterator into a new one: `map`, `filter`, `enumerate`. Adapters do nothing on their own.'],
          ['consumer', 'A step that runs the chain to the end and produces a result: `collect`, `sum`, `count`, `for`.'],
          ['closure', 'An inline function, `|x| x + 1`, that can use variables from where it is written.'],
        ] },
        { mem: 'Iterators are **lazy**. `prices.iter().map(...)` on its own does no work, and only a consumer starts pulling items. The compiler then turns the whole chain into one loop that is as fast as a hand-written one, with no extra `Vec`s between steps. `.iter()` hands out references (`&i32`), so the filter sees `&&i32` and writes `**p`. `.map(|p| p * 2)` works because arithmetic on a reference dereferences it for you.' },
        { note: '`collect` can build many kinds of collection, so it needs to know which one you want. Say it in the variable type (`let v: Vec<i32> = ...`) or the function\'s return type.', title: 'Why collect needs a type' },
      ],
    },
    {
      type: 'quiz', id: 'check',
      questions: [
        { id: 'q-get', q: 'What does this print?', wrap: true, code: rs`
use std::collections::HashMap;
let mut m = HashMap::new();
m.insert("a", 1);
m.insert("a", 2);
println!("{:?} {:?}", m.get("a"), m.get("b"));`, choices: ['`Some(1) None`', '`Some(2) None`', '`2 0`'], answer: 1,
          explain: 'Inserting an existing key replaces its value. `get` returns an `Option<&V>`. It gives `Some(&2)` for "a" (printed as `Some(2)`) and `None` for a missing key.' },
        { id: 'q-chain', q: 'What does this print?', wrap: true, code: rs`
let v = vec![1, 2, 3, 4, 5, 6];
let s: i32 = v.iter().filter(|x| **x % 2 == 0).map(|x| x * 10).sum();
println!("{s}");`, choices: ['`210`', '`120`', '`90`'], answer: 1,
          explain: 'filter keeps 2, 4 and 6. map makes 20, 40 and 60. sum gives 120.' },
        { id: 'q-lazy', q: 'What does this print?', wrap: true, code: rs`
let v = vec![1, 2, 3];
let mut calls = 0;
let _doubled = v.iter().map(|x| { calls += 1; x * 2 });
println!("{calls}");`, choices: ['`3`', '`0`', 'It does not compile'], answer: 1,
          explain: 'Iterators are lazy. Nothing pulled items through `map`, so the closure never ran. (Without the `let`, the compiler would warn that an unused `map` does nothing.)' },
        { id: 'q-capture', q: 'In `v.iter().filter(|x| **x > min)`, where does `min` come from?', choices: ['It is a parameter of the closure', 'The closure captures it from the surrounding function', 'It is a built-in name'], answer: 1,
          explain: 'The only parameter is `x`. `min` is a variable in scope where the closure is written. The closure borrows it.' },
      ],
    },
    {
      type: 'task', id: 't-words', kind: 'build', title: 'Count words with a HashMap',
      file: 'p1_12a_words.rs',
      blocks: [
        'Count how often each word appears, ignoring upper and lower case. This is the same pattern as `SELECT word, count(*) ... GROUP BY word`.',
        { code: rs`
word_counts("the cat saw The dog")   // {"the": 2, "cat": 1, "saw": 1, "dog": 1}
count_of(&counts, "fish")            // 0`, file: 'what the tests expect' },
      ],
      newHere: [
        { name: '`use std::collections::HashMap;`', what: '`use std::collections::HashMap;` makes the short name `HashMap` work in this file. The type lives in the standard library module `std::collections`. Lesson 1.13 explains `use` in full.' },
        { name: '`HashMap<String, usize>`', what: '`HashMap<String, usize>` is a map with `String` keys and `usize` values. The angle brackets hold the key type, then the value type.' },
        { name: '`HashMap::new()`', what: '`HashMap::new()` makes an empty map. It allocates nothing until you insert the first pair.' },
        { name: '`text.split_whitespace()`', what: '`text.split_whitespace()` gives the words of `text` one at a time. It skips any run of spaces, tabs or newlines. You used it in lesson 1.10, and a `for` loop can walk it directly.' },
        { name: '`word.to_lowercase()`', what: '`"The".to_lowercase()` gives a new `String`, `"the"`. Every letter becomes lower case, and the original text does not change.' },
        { name: '`counts.entry(key).or_insert(0)`', what: '`counts.entry(key).or_insert(0)` finds the slot for `key` and puts `0` there if the key is new. It gives you a `&mut` to the value, as in the read section.' },
        { name: '`counts.get(word)`', what: '`counts.get(word)` looks up a key and returns an `Option<&usize>`. You get `Some` with a reference to the value, or `None` if the key is missing.' },
        { name: '`Some(&3)` in the tests', what: 'The tests compare with `Some(&3)`, a reference to the number 3. That is because `get` returns a reference inside the `Option`.' },
        { name: '`c.len()` and `.is_empty()`', what: '`len` counts the keys in the map. `is_empty` is `true` when there are none.' },
        { name: '`"\\"a\\" appears 3 times"`', what: 'Inside a Rust string, `\\"` is a double quote that does not end the string. The message prints as `"a" appears 3 times`.' },
      ],
      why: [
        { name: '`counts` has no type written',
          what: 'The compiler works out the key and value types from how `counts` is used and from the return type `HashMap<String, usize>`.',
          why: 'Writing `HashMap<String, usize>` twice would add nothing. Rust code usually writes types where they help the reader, such as on function signatures, and leaves local variables to inference.' },
        { name: 'The key is `word.to_lowercase()`',
          what: 'Each word becomes a new owned `String` in lower case, and the map stores that `String` as the key.',
          why: 'The map must own its keys, because it keeps them after `word_counts` returns and `text` may be gone. Lowercasing makes new text anyway, so an owned `String` costs nothing extra here.' },
        { name: 'Counting with `entry(...).or_insert(0)`',
          what: '`entry` finds the slot for the key once. The same work with `get` and `insert` hashes the key and searches twice.',
          why: 'We use `entry` because it is shorter and does one lookup. It is the usual way to count with a map in Rust.',
          blocks: [{ code: rs`
// the longer way: two lookups
let key = word.to_lowercase();
let old = match counts.get(&key) {
    Some(n) => *n,
    None => 0,
};
counts.insert(key, old + 1);` }] },
        { name: '`*count += 1`',
          what: '`count` is a `&mut usize`, a reference to the value inside the map. The `*` follows the reference, so `+= 1` changes the number stored in the map.',
          why: 'Without `*`, Rust would try to add 1 to the reference itself, which is a compile error. Lesson 1.7 showed this `*` for writing through a `&mut`.' },
        { name: 'The counts are `usize`',
          what: '`usize` is the integer type Rust uses for sizes and counts of things in memory, such as `len()`.',
          why: 'A count of words is a count of things in memory, so `usize` matches `len()` and needs no conversion. `u32` would also work. This is a convention.' },
        { name: '`count_of` matches on `counts.get(word)`',
          what: 'In `Some(n) => *n`, `n` is a `&usize` and `*n` copies the number out of the map. `None` gives `0`.',
          why: 'We use `match` because lesson 1.10 taught it. A shorter form you will meet is `counts.get(word).copied().unwrap_or(0)`, which does the same thing.' },
        { name: 'Looking up a `String` key with a `&str`',
          what: '`counts.get(word)` works with `word: &str`, even though the keys are `String`s.',
          why: 'A `HashMap` lets you look up a key by a borrowed view of it. That saves making a new `String` for every lookup. The trait that allows this is called `Borrow`, and you do not need its details here.' },
      ],
      starter: A_STARTER, tests: A_TESTS, solution: A_SOLUTION,
      hints: [
        'Make an empty map with `let mut counts = HashMap::new();`, fill it in a loop, and return it at the end.',
        '`text.split_whitespace()` gives the words. `word.to_lowercase()` gives a new lowercase `String`, which is the key type you need.',
        'The counting line is the one from the read section: `*counts.entry(key).or_insert(0) += 1;`.',
        { code: rs`
for word in text.split_whitespace() {
    let count = counts.entry(word.to_lowercase()).or_insert(0);
    // add one through the reference
}` },
        '`count_of`: `counts.get(word)` gives an `Option<&usize>`. `match` it: `Some(n) => *n`, `None => 0`. (You can look up a `String` key with a `&str`.)',
      ],
    },
    {
      type: 'task', id: 't-iter', kind: 'build', title: 'Transform with map and filter',
      file: 'p1_12b_iter.rs',
      blocks: [
        'Write each of the four functions as one iterator chain, without `for` loops. Each chain starts with `.iter()` and ends with a consumer: `collect`, `sum` or `count`.',
      ],
      newHere: [
        { name: '`doubled(&[1, 2, 3])`', what: '`&[1, 2, 3]` borrows the array `[1, 2, 3]` as a slice `&[i32]`. Lesson 1.8 showed that arrays, `Vec`s and parts of them can all be passed as a slice.' },
        { name: '`.iter()`, `.map(...)`, `.filter(...)`', what: '`iter` hands out a reference to each item, as in the read section. `map` changes each item with a closure. `filter` keeps the items for which the closure returns `true`.' },
        { name: '`.collect()`, `.sum()`, `.count()`', what: 'These consumers from the read section run the chain. `collect` builds a collection and `sum` adds the items. `count` says how many items came through, as a `usize`.' },
        { name: '`|u| u.age >= 18`', what: '`|u| u.age >= 18` is a closure with one parameter `u`. Here `u` is a reference to a `User`, and `u.age` reads its field through the reference.' },
        { name: '`fn people()` in the tests', what: '`fn people()` is a helper function without `#[test]`. The tests call it to get the same four users each time. Only functions marked `#[test]` run as tests.' },
        { name: '`Vec::<i32>::new()` in the tests', what: '`Vec::<i32>::new()` makes an empty `Vec<i32>`. The `::<i32>` names the item type, because an empty `Vec` gives the compiler nothing to infer it from. This `::<...>` syntax is called the **turbofish**.' },
      ],
      why: [
        { name: '`nums.iter().map(|n| n * 2).collect()`',
          what: '`n` is a `&i32`. Arithmetic works on a reference to a number, so `n * 2` gives an `i32`. `collect` builds a `Vec<i32>` because that is the return type.',
          why: 'One chain says "double each and collect" in one line. The `for` loop below does the same work with a mutable `Vec` you manage yourself. The compiler turns both into the same machine code.',
          blocks: [{ code: rs`
let mut out = Vec::new();
for n in nums {
    out.push(n * 2);
}
out` }] },
        { name: '`filter` before `map` in `adult_names`',
          what: 'The chain first keeps the users aged 18 or more, then turns each kept user into a name.',
          why: 'The order matters. `filter` needs the age, and after `map` only the name is left. Filtering first also means we copy only the names we keep.' },
        { name: '`u.name.clone()`',
          what: '`u.name.clone()` makes a new `String` with a copy of the name\'s bytes.',
          why: 'The users are borrowed (`&[User]`), so we cannot move a name out of them, and the function promises owned `String`s. Returning `Vec<&str>` would avoid the copy. Its signature would need **lifetime annotations** (marks like `\'a` that say how long a reference stays valid), which this course has not covered yet.' },
        { name: '`users.iter().map(|u| u.age).sum()`',
          what: '`u.age` is a `u32`, which is copied out of the user. `sum` adds them, and the return type `u32` tells it which type to produce.',
          why: '`sum` on an empty list gives `0`, which is what the test for `&[]` expects. A hand-written loop needs a `total` variable to get the same result.' },
        { name: '`filter(|u| u.age > min_age).count()`',
          what: 'The closure uses `min_age`, a parameter of the outer function. This is capturing. `count` returns a `usize`, which matches the return type.',
          why: 'We count instead of collecting and taking `len()`, because counting builds no `Vec` at all.' },
        { name: '`&[User]` as the parameter type',
          what: 'Each function takes `&[User]`, a slice of users.',
          why: 'A `&Vec<User>` parameter would refuse the empty array `&[]` that the tests pass. A slice accepts a `Vec`, an array and part of either.' },
      ],
      starter: B_STARTER, tests: B_TESTS, solution: B_SOLUTION,
      hints: [
        '`doubled`: `nums.iter().map(|n| n * 2).collect()`. The return type `Vec<i32>` tells `collect` what to build.',
        '`adult_names`: first `filter` (keep `u.age >= 18`), then `map` to the name. The users are borrowed, so make an owned copy of the name with `u.name.clone()`.',
        '`total_age`: `map` each user to its age, then `.sum()`.',
        '`count_older_than`: the closure can use `min_age` directly, because closures capture variables around them.',
        { code: rs`
fn count_older_than(users: &[User], min_age: u32) -> usize {
    users.iter().filter(|u| /* compare */).count()
}` },
      ],
      after: [
        'A database executor works the same way. Rows flow one at a time through a filter (the `WHERE`), then a projection (the column list). In part 12, minipg\'s executor will be built from iterators that pull rows.',
      ],
    },
    {
      type: 'read', id: 'cost', title: 'The cost of finding things',
      blocks: [
        'Three ways to find user 999,999 among a million:',
        { list: [
          '**Linear scan**: look at every element from the start until you find it. Up to 1,000,000 looks.',
          '**Binary search** on a sorted list: look at the middle, throw away the half that cannot contain it, repeat. About 20 looks, because 2 to the power 20 is about a million.',
          '**Hash lookup**: hash the key, jump to its slot. About 1 look, however big the map is.',
        ] },
        { svg: `<svg viewBox="0 0 640 230" role="img" aria-label="Bar chart of steps to find one item. With a thousand items: scan 1000, binary search 10, hash about 1. With a million items: scan a million, binary search 20, hash about 1. The scan bar runs off the chart">
  <text x="10" y="20" class="t">steps to find one item</text>
  <text x="10" y="55" class="lbl">n = 1,000</text>
  <text x="120" y="55" class="mono">scan</text><rect x="190" y="40" width="40" height="22" class="err"/><text x="240" y="56" class="mono">1,000</text>
  <text x="120" y="83" class="mono">binary</text><rect x="190" y="70" width="4" height="22" class="box"/><text x="204" y="86" class="mono">10</text>
  <text x="120" y="111" class="mono">hash</text><rect x="190" y="98" width="2" height="22" class="ok"/><text x="204" y="114" class="mono">~1</text>
  <text x="10" y="155" class="lbl">n = 1,000,000</text>
  <text x="120" y="155" class="mono">scan</text><rect x="190" y="140" width="440" height="22" class="err"/><text x="400" y="156" text-anchor="middle" class="mono">1,000,000 (bar 1000 times longer than above)</text>
  <text x="120" y="183" class="mono">binary</text><rect x="190" y="170" width="8" height="22" class="box"/><text x="208" y="186" class="mono">20</text>
  <text x="120" y="211" class="mono">hash</text><rect x="190" y="198" width="2" height="22" class="ok"/><text x="204" y="214" class="mono">~1</text>
</svg>`, caption: 'When the data grows 1000 times, the scan gets 1000 times slower and binary search takes 10 more steps. The hash lookup stays the same.' },
        'People write this with **big-O** notation: how the work grows as the number of items `n` grows. It ignores constant factors and keeps only the shape.',
        { table: { head: ['Method', 'Big-O', 'n = 1,000', 'n = 1,000,000', 'Needs'], rows: [
          ['linear scan', 'O(n)', '1,000', '1,000,000', 'nothing'],
          ['binary search', 'O(log n)', '10', '20', 'sorted data'],
          ['hash lookup', 'O(1)', '~1', '~1', 'a hash table, exact keys only'],
        ] } },
        'Each method has a cost. Sorting costs O(n log n) once. A hash table uses extra memory and only answers "equal to this key". It cannot answer "between 10 and 20" or "in order". Binary search on sorted data answers ranges too, which is why databases prefer it in their indexes.',
        { mem: 'The step count leaves out one thing. A scan reads memory in order, and the CPU handles that well because it fetches the next bytes before you ask. A hash lookup jumps to a random place. On a small list, a scan can be faster than a hash map. Past a few hundred items, the step count decides.' },
        { pg: 'This is the difference between a **sequential scan** and an **index scan** in Postgres. Without an index, `SELECT * FROM users WHERE id = 42` reads every row of the table. With an index on `id`, Postgres walks a **B-tree**, a sorted structure that works like binary search spread across disk pages. A million rows then take 3 or 4 page reads instead of thousands. You will build one in part 10.', title: 'Why indexes exist' },
        { terminal: 'postgres=# EXPLAIN SELECT * FROM users WHERE id = 42;   -- no index\n Seq Scan on users  (cost=0.00..18334.00 rows=1 width=40)\n   Filter: (id = 42)\n\npostgres=# EXPLAIN SELECT * FROM users WHERE id = 42;   -- with a primary key\n Index Scan using users_pkey on users  (cost=0.42..8.44 rows=1 width=40)\n   Index Cond: (id = 42)' },
      ],
    },
    {
      type: 'task', id: 't-search', kind: 'build', title: 'Sort and search',
      file: 'p1_12c_search.rs',
      blocks: [
        'Write a linear search and a binary search that both count their steps, so you can see the difference with your own numbers. Press **Run** when they pass: `main` searches a million ids both ways.',
        { svg: `<svg viewBox="0 0 640 150" role="img" aria-label="Binary search for 70 in 10 20 30 40 50 60 70 80. Step 1 looks at the middle, 50, which is too small, so low moves past it. Step 2 looks at 70 and finds it">
  <text x="10" y="20" class="lbl">find 70</text>
  <rect x="100" y="30" width="60" height="34" class="ghost"/><text x="130" y="52" text-anchor="middle" class="mono">10</text>
  <rect x="160" y="30" width="60" height="34" class="ghost"/><text x="190" y="52" text-anchor="middle" class="mono">20</text>
  <rect x="220" y="30" width="60" height="34" class="ghost"/><text x="250" y="52" text-anchor="middle" class="mono">30</text>
  <rect x="280" y="30" width="60" height="34" class="ghost"/><text x="310" y="52" text-anchor="middle" class="mono">40</text>
  <rect x="340" y="30" width="60" height="34" class="hot"/><text x="370" y="52" text-anchor="middle" class="mono">50</text>
  <rect x="400" y="30" width="60" height="34" class="box"/><text x="430" y="52" text-anchor="middle" class="mono">60</text>
  <rect x="460" y="30" width="60" height="34" class="ok"/><text x="490" y="52" text-anchor="middle" class="mono">70</text>
  <rect x="520" y="30" width="60" height="34" class="box"/><text x="550" y="52" text-anchor="middle" class="mono">80</text>
  <text x="370" y="85" text-anchor="middle" class="lbl">step 1: mid = 4, 50 &lt; 70, so low = 5</text>
  <path class="arrow-b" d="M400 100 H580"/><text x="490" y="120" text-anchor="middle" class="lbl">step 2: range is 5..8, mid = 6, found 70</text>
  <text x="100" y="140" class="lbl">dashed: thrown away after step 1, never looked at</text>
</svg>`, caption: 'Each step looks at the middle of what is left and throws away half.' },
      ],
      newHere: [
        { name: '`(1..=1_000_000).collect()`', what: '`1..=1_000_000` is a range, and a range is also an iterator. It gives every number from 1 to 1,000,000, and `collect` puts them into the `Vec<u32>` named in the `let`. The `_` in numbers only makes them readable.' },
        { name: '`(Option<usize>, usize)`', what: '`(Option<usize>, usize)` is a tuple type, which carries two values together. The first is the index if found, and the second is the step count. Lesson 1.10 used tuples for pairs.' },
        { name: '`let (found, steps) = ...`', what: '`let (found, steps) = ...` splits a returned tuple into two variables in one line, as in lesson 1.11.' },
        { name: '`ids.to_vec()`', what: '`ids.to_vec()` makes a new `Vec` holding a copy of every element of the slice. It allocates on the heap.' },
        { name: '`v.sort()`', what: '`v.sort()` sorts a `Vec` in place, smallest first. It changes the `Vec` itself, so the variable must be `mut`.' },
        { name: '`ids.iter().enumerate()`', what: '`ids.iter().enumerate()` gives pairs such as `(0, &first)` and `(1, &second)`. `for (i, id) in ...` splits each pair.' },
        { name: '`ids[mid]`', what: '`ids[mid]` reads the element at index `mid`. The index must be a `usize`, and an index past the end panics.' },
        { name: '`binary_search(&ids, 25).0` in the tests', what: '`.0` reads the first value of a tuple, `.1` the second. Here it is the `Option` part.' },
        { name: '`let (_, steps) = ...` in the tests', what: '`_` in a pattern means "I do not need this value". The test keeps only the step count.' },
        { name: '`(target - 1) as usize` in the tests', what: '`target` is a `u32` and indexes are `usize`. `as usize` converts it, as in lesson 1.2.' },
      ],
      why: [
        { name: '`let mut copy = ids.to_vec(); copy.sort();`',
          what: 'We copy the input into a new `Vec`, sort the copy, and return it.',
          why: 'The input is borrowed as `&[u32]`, which is read-only, and the test checks that it does not change. The other choice, `fn sorted(ids: &mut [u32])`, would sort the caller\'s data in place. It costs no copy, but it is a different promise from "a sorted copy".' },
        { name: '`sorted` uses `sort`',
          what: '`sort` keeps equal elements in their original order. `sort_unstable` may reorder equal elements and is often a little faster.',
          why: 'For plain numbers you cannot tell equal elements apart, so both give the same answer. We use `sort` because its name is the obvious one.' },
        { name: '`for (i, id) in ids.iter().enumerate()`',
          what: 'Each round gets the index `i` and a reference `id` to the element. `*id == target` follows the reference to compare the number.',
          why: 'We need the index for the answer and the element for the comparison. `enumerate` gives both. A loop `for i in 0..ids.len()` with `ids[i]` would work too, but adds an index lookup.' },
        { name: '`return (Some(i), steps);` inside the loop',
          what: '`return` leaves the function at once with that value.',
          why: 'Once the target is found, there is nothing left to do. The last line `(None, steps)` runs only when the loop ends without finding it.' },
        { name: '`low` and `high` as a half-open range',
          what: '`low` is the first index that might hold the target. `high` is one past the last. The range is empty when `low == high`.',
          why: 'The other common style keeps `high` as the last index and sets `high = mid - 1`. Indexes are `usize`, which cannot go below 0, so `mid - 1` panics when `mid` is 0. The half-open style only ever sets `high = mid`, so it never subtracts.' },
        { name: 'The middle is `low + (high - low) / 2`',
          what: 'It gives the same index as `(low + high) / 2`.',
          why: '`low + high` can overflow when both are huge. This was a real bug in many libraries, including Java\'s, found in 2006. With a 64-bit `usize` it cannot happen for real data, so here the safe form is a habit.' },
        { name: 'Writing `binary_search` by hand',
          what: 'Slices already have `ids.binary_search(&target)`, which returns the index or where the target would go.',
          why: 'We wrote our own to count steps and to see how halving works. In real code you would use the built-in one.' },
      ],
      starter: C_STARTER, tests: C_TESTS, solution: C_SOLUTION,
      hints: [
        '`sorted`: make an owned copy with `ids.to_vec()`, then call `.sort()` on it (it sorts in place, so the copy must be `mut`), and return it.',
        '`linear_search`: keep a `steps` counter. `for (i, id) in ids.iter().enumerate()` gives each index with its element. Add one step per element, and return `(Some(i), steps)` as soon as `*id == target`.',
        '`binary_search` keeps a range of indexes that might still hold the target: `low` (first possible) and `high` (one past the last possible). Start with `0` and `ids.len()`, and loop `while low < high`. When the range is empty, the target is not there.',
        'Each round: `let mid = low + (high - low) / 2;`, add one step, then compare `ids[mid]` with `target`. Equal: found. Smaller: the target is to the right, so `low = mid + 1`. Larger: it is to the left, so `high = mid`.',
        { code: rs`
while low < high {
    let mid = low + (high - low) / 2;
    steps += 1;
    if ids[mid] == target {
        return (Some(mid), steps);
    }
    // move low or high
}
(None, steps)` },
      ],
      after: [
        'Binary search needs twenty steps for a million items. A B-tree index uses the same halving idea, but each step reads a whole page with hundreds of keys, so it divides by hundreds instead of 2. That is how Postgres finds one row among billions in a handful of disk reads.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-hashmap', q: 'Draw how a HashMap finds the value for a key.', draw: true,
          a: 'The key goes through a hash function, which gives a number. That number (modulo the table size) picks a slot in an array on the heap. The map jumps straight to that slot and checks the key there. It never walks through the other entries.' },
        { id: 'r-lazy', q: 'What does "iterators are lazy" mean, and what starts the work?', a: 'Adapters like `map` and `filter` only describe the steps. They run nothing on their own. A consumer (`collect`, `sum`, `count`, a `for` loop) pulls items one at a time through the whole chain.' },
        { id: 'r-closure', q: 'What is a closure, and what does capturing mean?', a: 'An inline unnamed function like `|x| x * 2`. Capturing means it can use variables from the scope where it is written, like `min_age` in a filter.' },
        { id: 'r-bigo', q: 'Finding one item among a million: how many steps for a scan, a binary search and a hash lookup? What does each need?', a: 'Scan: up to 1,000,000, O(n), needs nothing. Binary search: about 20, O(log n), needs sorted data. Hash lookup: about 1, O(1), needs a hash table and only answers exact keys.' },
        { id: 'r-index', q: 'What is the difference between a sequential scan and an index scan in Postgres?', a: 'A sequential scan reads every row of the table (O(n)). An index scan walks a sorted B-tree to the matching rows in a few page reads (O(log n)), but the index costs space and must be updated on every write.' },
      ],
    },
  ],
};
