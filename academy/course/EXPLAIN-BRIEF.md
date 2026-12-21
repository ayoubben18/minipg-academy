# Brief: explain every new thing and every decision

The learner asked: "Whenever you take a decision in the code, introduce something new, or set an
exercise, explain why and what it is. Treat me as if I have zero Rust knowledge." Their example:
in p0.2 they wanted to know why the solution uses `String::from` and not a `&str`, and what each
one is. `lessons/p0-02-tools.js` is now the model answer. Read its `newHere` and `why` fields
before you start, and match their depth and tone.

## What to add

Two fields on every task (see `FORMAT.md`, "Explaining tasks"):

- `newHere: [{ name, what, why? }]` shows before the learner starts. Cover every piece of syntax,
  type, macro, attribute, trait, library function or idea that the learner will **read** in this
  step (the starter code, the tests, the task text) or will **need to write**, and that has not
  been explained in an earlier lesson. Say what it is and what it does. Do not say where to put it
  or how to solve the task; the hints do that.
- `why: [{ name, what, why, blocks? }]` shows once the tests pass (or the learner opens the
  solution). Cover every decision in the solution: each new construct it uses, and each choice
  between alternatives. Examples: `String` against `&str`, `u32` against `usize`, a struct against
  loose variables, `?` against `match`, `Vec` against an array, `&self` against `self`, cloning,
  `Box<dyn Error>`, `BufReader`, why a function lives in this module, why a test is written this
  way, why a refactor gives this shape. Name the alternative and say why we did not pick it. Give
  a small code block in `blocks` when a comparison helps (plain `{ code: rs`...` }`, not runnable,
  unless you also check it runs).

Also check the `read` sections. Every code example that shows something new needs a sentence or a
`{ terms: [...] }` block right after it that explains each new piece. Add what is missing.

## How to find what is new

- Practice files (`ws: 'basics'`): read `starter`, `tests` and `solution`.
- minipg tasks: see exactly what the solution changes with
  `node academy/tools/snapshot.js <lesson> <task> --start --out /tmp/a` and
  `node academy/tools/snapshot.js <lesson> <task> --out /tmp/b`, then `diff -ru /tmp/a /tmp/b`.
  Use your own folders under your scratchpad, not shared ones.
- Before calling something "explained earlier", grep the earlier lessons (`grep -rn "thing"
  academy/course/lessons/`). If an earlier lesson explained it, a one-line reminder with the
  lesson number is enough ("`?` passes the error up, as in lesson 1.11"). If not, explain it fully
  here. A reader with zero Rust knowledge should never meet an unexplained symbol.

## Rules

- Change only the files of your lessons. Do not touch code, `starter`, `tests`, `solution`,
  `hints` or ids. Add `newHere`, `why`, and explanations in `read` sections. You may fix a
  sentence that is wrong.
- Write to `~/.claude/skills/holy-grail-of-writing/SKILL.md`: the first sentence answers, one
  idea per sentence, 25 words or fewer, plain words, define each term the first time. Never use
  contrast framing ("X, not Y"), em dashes, "just", "simply", "really", rhetorical questions,
  slogans or recaps. Talk to the learner as "you"; say "we" for the course's choices.
- Be honest about why. When a choice is a convention or a simplification for learning, say so.
  Never invent a reason.
- Entries are markdown strings: `code`, **bold**, links. In JS single-quoted strings escape `'`
  as `\'`.
- Order entries in the order the learner meets them in the code.

## Done means

`node academy/tools/verify.js <your lesson ids>` prints "all good" (it now requires a `why` on
every task). Report in a few lines: lessons done, how many entries added, anything you found
wrong in a lesson but did not change.
