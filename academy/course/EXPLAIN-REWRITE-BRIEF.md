# Brief: make the task explanations easy to read

The learner says the new explanations are hard to read. Rewrite them to
`~/.claude/skills/holy-grail-of-writing/SKILL.md`. Read that file first, in full.

## What to rewrite

In your lesson files only:
- every `newHere` and `why` entry on every task (`name`, `what`, `why`)
- the `terms` blocks and explaining sentences that follow code examples in `read` sections

Leave everything else alone: code, `starter`, `tests`, `solution`, `hints`, ids, quizzes, recall.
Keep every fact. Add none. Each entry must come out shorter or the same length.

## What is wrong now, and the fix

1. **Fragments.** "Builds a struct." "Walks every element through a reference." "Asks the compiler
   to write `.clone()`." Every `what` opens with a full sentence that names the thing and says what
   it is: "`#[derive(Clone)]` asks the compiler to write `.clone()` for you."
2. **Contrast names.** "`FrameId` and not `&Page` from `fetch_page`", "`String` as the return type,
   and not `&str`". A name is a short label for the thing: "`fetch_page` returns a `FrameId`".
   Put the alternative in `why`.
3. **Too much in one place.** `what` is at most 3 sentences; `why` at most 3. One idea per sentence,
   25 words or fewer. If an entry needs more, the extra goes in a code block in `blocks`, or it is
   a second entry.
4. **Overlap.** When `what` and `why` say the same thing, keep it once. When a `newHere` entry and
   a `why` entry on the same task explain the same thing, the `why` keeps only the reason.
   Merge entries that explain the same symbol. Drop an entry that only repeats an earlier lesson
   with no new fact, or shrink it to one line: "`?` passes the error up (lesson 1.11)."
5. **Lesson references.** Always "lesson 1.2", never "lesson p1-02" or "p1-02".
6. **Example before rule.** When a short value or call shows the idea, lead with it: "`7 / 2` is
   `3`. Division on whole numbers drops the remainder."
7. **The `why` answers why.** It names the alternative and the reason we did not pick it, or says
   honestly that it is a convention or a simplification. It never restates what the code does.

## Before and after

Before:
- name: `` `FrameId` and not `&Page` from `fetch_page` ``
- what: "The caller gets an index and asks for the bytes with `page(frame)`."
- why: "A `&Page` returned from `fetch_page` would keep the whole pool borrowed until the caller
  dropped it. No other `fetch_page` could run meanwhile, since it needs `&mut self`. An index
  borrows nothing."

After:
- name: `` `fetch_page` returns a `FrameId` ``
- what: "`fetch_page` gives back the frame's index. You read the bytes with `page(frame)`."
- why: "Returning a `&Page` would keep the whole pool borrowed while you hold it. Every other
  `fetch_page` call needs `&mut self`, so none could run. An index borrows nothing."

Before: what: "Walks every element through a reference."
After: what: "`for x in v` runs the loop body once per element, with `x` pointing at it."

## Done means

`node academy/tools/verify.js --quick <your lesson ids>` prints "all good". If you touched any
code block, run the full verify for that lesson too. Then search your files for ` — `, `just `,
`simply`, `really`, ` not ` in names, and "lesson p". Report in two or three lines.
