# How to write a lesson

Read `../PLAN.md` first (who the learner is, the code philosophy, the behaviour contract).
The lesson list is `index.js`. Each lesson with a `file` is a module in `lessons/`. Look at
`lessons/p0-02-tools.js` (a practice-file lesson) and `lessons/p3-01-repl.js` (a minipg lesson)
before writing one: copy their shape.

Check every lesson with the verifier before calling it done:

```
node academy/tools/verify.js p1-04          # one lesson
node academy/tools/verify.js p3 p4          # whole parts
node academy/tools/verify.js                # everything
```

## The module

```js
const rs = String.raw;   // ALWAYS use rs`...` for Rust code, so \n and \\ stay as written

export default {
  goal: 'One sentence: what you will understand and build.',
  sections: [ /* read, quiz, task, recall */ ],
};
```

`String.raw` keeps backslashes, so `\n` inside `rs` strings is the two characters Rust needs
in a string literal; for real line breaks, write real line breaks. In `rs` strings, `${` still starts an interpolation, so
write Rust's `{` freely but never `${`. For SVG strings use plain template literals and
avoid backslashes entirely.

## Sections

Every section has a unique `id` inside the lesson (short, kebab-case).

| type     | fields                                                            |
|----------|-------------------------------------------------------------------|
| `read`   | `id`, `title`, `blocks`                                           |
| `quiz`   | `id`, `title?`, `intro?`, `questions: [quiz question]`            |
| `task`   | see below                                                         |
| `recall` | `id`, `title?`, `questions: [{ id, q, a, draw?, svg?, code? }]`   |

A good lesson: 2 to 4 `read` sections (one idea each), a `quiz` after the first idea or two,
then tasks, interleaved with more reading where a new idea is needed, and one `recall` at the
end (3 to 5 questions). Lessons without code (`ws: null`) have no tasks.

### Blocks (the content of read sections, tasks, hints and `after`)

- `'A paragraph.'` Supports `` `code` ``, `**bold**`, `[text](https://...)`. Nothing else.
- `{ h: 'A small heading' }`
- `{ svg: '<svg ...>...</svg>', caption: 'What to look at.' }` (see Diagrams)
- `{ code: rs`...` }` a highlighted, read-only snippet. Add `file: 'src/main.rs'` to label it.
- `{ code: rs`...`, run: true }` an editable snippet with a Run button. It must be a whole
  program with `fn main`, or add `wrap: true` to have the code placed inside `fn main`.
  Add `stdin: 'text'` to give it input. Add `expect: 'compile-error'` if it is meant to fail
  (the verifier checks that it does), or `expect: 'panic'`.
- `{ terminal: 'minipg=> select\n...' }` what a terminal shows.
- `{ note: '...', title?: '...' }` a side remark.
- `{ mem: '...', title?: '...' }` **what happens in memory or on disk.** Use one in nearly
  every lesson: the learner wants the low-level picture, not only Rust.
- `{ pg: '...', title?: '...' }` how real Postgres does this (file names, structs, numbers).
- `{ philosophy: '...', title?: '...' }` the code style rule we follow here and why.
- `{ deep: [blocks], title: '...' }` an optional deeper dive, collapsed.
- `{ list: ['...'] }`, `{ steps: ['...'] }` bullet and numbered lists.
- `{ terms: [['term', 'definition'], ...] }` vocabulary.
- `{ table: { head: ['a', 'b'], rows: [['1', '2']] } }`

### Quiz questions

```js
{ id: 'q-print', q: 'What does this print?', wrap: true, code: rs`
let a = 5;
println!("{a}");`,
  choices: ['`5`', 'It does not compile', '`a`'], answer: 0,
  explain: 'Why, in one or two sentences.' }
```

`code` is optional. If present it must compile and run (with `wrap: true` when it's only the
body of `main`), unless `expect: 'compile-error'` or `expect: 'panic'` is set. A "Run it and
see" button appears after answering. Set `runnable: false` for code that is not Rust.
Questions feed the review deck, so make them stand alone.

### Tasks

Common fields:

```js
{ type: 'task', id: 't-echo', kind: 'build' /* or 'refactor' */, title: 'Print the prompt',
  blocks: [ /* what to do and why, which tests to read; short */ ],
  hints: [ 'a nudge', 'more specific', { code: rs`...` } /* the shape, not the full answer */ ],
  after: [ /* optional: shown once the tests pass; a takeaway or a look ahead */ ] }
```

Hints: 3 to 5, going from a nudge to the shape of the code. The last hint may show most of
the code but should leave one or two lines for the learner. A hint can be a string or an
array of blocks.

**Practice-file tasks** (lessons with `ws: 'basics'`):

```js
file: 'p1_04_stack.rs',          // created in rust-basics/ from `starter` the first time
starter: rs`...`,                // compiles, has a fn main to play in, and FAILS the tests
tests: rs`
    #[test]
    fn adds_two_numbers() {
        assert_eq!(add(2, 3), 5, "add(2, 3) should be 5");
    }
`,                               // test fns only; they are placed in mod academy_tests { use super::*; ... }
solution: rs`...`,               // the whole file; passes the tests
```

Several tasks in one lesson can share a file only if each task's starter is the previous
task's solution; usually give each task its own file (`p1_04a_frames.rs`, `p1_04b_recursion.rs`).
Starters must compile (use `todo!()` for bodies) so the first test run shows failing tests,
not compiler errors. Test names are shown to the learner with `_` turned into spaces, so name
them as sentences: `fn empty_input_gives_zero()`. Always give asserts a message that says what
should have happened in plain English.

**minipg tasks** (lessons with `ws: 'minipg'`):

```js
tests: { 'tests/repl.rs': rs`mod common; ...` },  // test files this task adds or replaces
solution: { 'src/main.rs': rs`...` },             // every source file that changes, in full
remove: ['src/old.rs'],                           // optional: source files the step deletes
removeTests: ['tests/old.rs'],                    // optional: course test files no longer used
focus: 'src/main.rs',                             // the file the editor opens
tryInput: 'select\n\\q\n',                        // optional: prefilled input for the Run tab
```

The codebase is a chain. The start of a task is the solution of the task before it (across
lessons, in course order), starting from `cargo new` (see `chain.js`). Tests accumulate: a
task's test run includes every test file from earlier tasks (a file with the same path
replaces the earlier one). So:

- A new step's tests must fail on the previous solution and pass on this one.
- Every earlier test must still pass on this solution. If behaviour changes on purpose,
  replace the old test file (same path) with an updated one, and say so in the lesson.
- Refactor tasks change the structure, not the behaviour. They usually add a small test that
  pins the new structure (for example a unit test in `tests/` that calls `minipg::meta::parse`
  from the library), so they still fail on the previous code.
- Integration tests start the real binary through `tests/common/mod.rs` (`common::run(input)`,
  `common::run_with_args(args, input)`, `common::temp_db(name)`). Every test file that uses it
  starts with `mod common;`. Library tests can `use minipg::...` once `src/lib.rs` exists.
- Keep tests deterministic and fast (no sleeps, each test uses its own `temp_db`).
- Solutions use only the standard library, no `unsafe`, and follow PLAN.md's philosophy.
  They compile without warnings.

### Explaining tasks

Every task explains itself to a reader with zero Rust knowledge. See `p0-02-tools.js`.

```js
newHere: [  // shown before the learner starts: what they will read or need, not yet explained
  { name: '`todo!()`', what: 'A macro that means "not written yet". ...' },
],
why: [      // shown once the tests pass or the solution is opened: every decision in the solution
  { name: '`String::from("Hello, minipg")`', what: 'What it is and does.', why: 'Why we chose it over the alternative.',
    blocks: [{ code: rs`...` }] },  // optional
],
```

The verifier requires at least one `why` entry on every task.

## Writing style

The learner reads a little at a time and learns best from pictures and examples.

- Short paragraphs: 1 to 3 sentences. One idea per section.
- Example before rule: show the code or the picture, then name the idea.
- A diagram for every important idea: memory layouts, the call stack, pages on disk, the
  query's path. The diagram shows how things connect, not decoration.
- Sentence case everywhere. No all-caps labels. No emojis. No exclamation marks.
- Define a term the first time, in a few words.
- Say what happens in memory and on disk, and how Postgres does it, whenever it applies.
- Plain words: "use", not "leverage". Talk to the learner as "you".
- Each build step is small: 5 to 30 lines of change.

The full standard is `~/.claude/skills/holy-grail-of-writing/SKILL.md`: the first sentence
answers the question, one concrete example carries the idea, one idea per sentence (25 words
or fewer), every term suits a newcomer, and the text says what something costs. Write the way a
person explains something to a friend at the next desk. Point first, one
idea per sentence, an example before the rule, plain words. Avoid these patterns. They make
the text read as machine-written:

- Contrast framing: "It's not X, it's Y", "X, not Y.", "not just X but Y". Say the positive thing.
- Slogans and short fragments added for rhythm: "Same tests, better shape.", "No magic.",
  "That's it."
- A rhetorical question answered in the next sentence. State the answer.
- Filler words: "on purpose", "really", "simply", "just", "clearly", "the key idea",
  "here's the thing", "in other words", "powerful", "elegant", "seamless", "magic", "beats".
- Fancy verbs: "leverage", "encode", "enlist", "harness", "empower". Use "use", "show", "make".
- Groups of three added for rhythm, and colons or semicolons used for drama. Write two plain
  sentences.
- Saying the same thing twice, recaps, and moralising asides.
- Em dashes. Use a full stop, a comma or parentheses.

Before: "Simple first. We don't design for problems we don't have yet. Small steps beat big ones."
After: "We start with one `main` function and split it up when a new feature makes it hard to read."

## Diagrams

Inline SVG strings with a `viewBox` and no fixed width/height (they scale to the column,
about 640 units wide is a good size). Use the shared classes, so they work in light and
dark mode, and never hard-code colours:

- shapes: `box` (neutral), `hot` (the thing in focus, rust orange), `ok` (green),
  `err` (red), `lend` (blue, borrowed/reference), `ghost` (dashed outline, gone or future),
  `frame` (dashed group outline), `window` (blue outline highlight)
- text: default sans, `t` (bold), `mono` (code), `lbl` (small muted label), `lbl blue`
- arrows: `<path class="arrow" d="..."/>` (ink), `arrow-b` (blue), `arrow-o` (orange); the
  arrowheads are added automatically
- add `role="img" aria-label="..."` describing the picture

Example:

```js
svg: `<svg viewBox="0 0 640 120" role="img" aria-label="A variable on the stack points to bytes on the heap">
  <text x="10" y="20" class="lbl">stack</text>
  <rect x="10" y="30" width="180" height="60" class="hot" rx="3"/>
  <text x="22" y="56" class="mono">s: String</text>
  <text x="22" y="76" class="mono">ptr | len 5 | cap 5</text>
  <path class="arrow" d="M190 60 H330"/>
  <text x="340" y="20" class="lbl">heap</text>
  <rect x="340" y="40" width="200" height="40" class="box" rx="3"/>
  <text x="352" y="65" class="mono">h e l l o</text>
</svg>`
```
