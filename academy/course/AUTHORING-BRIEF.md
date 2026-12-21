# Brief for lesson authors (shared by every agent writing lessons)

You are writing lessons for **minipg academy**, a local app that teaches one learner Rust,
low-level programming (memory, disk, the OS) and database internals by building a small
Postgres clone ("minipg") step by step. Root: the folder that contains `academy/`.

Read these first, in this order:
1. `academy/PLAN.md` - who the learner is, the code philosophy, the behaviour contract.
2. `academy/course/FORMAT.md` - the exact lesson module format and writing style. Follow it exactly.
3. `academy/course/index.js` - the full syllabus: every lesson's id, title, file, summary and planned steps.
4. The exemplar lessons: `academy/course/lessons/p0-02-tools.js` (practice-file lesson) and
   `academy/course/lessons/p3-01-repl.js` (minipg lesson). Match their depth, tone and shape.

The learner: new to Rust, knows a little low-level programming and a little Postgres internals.
Visual: wants a diagram for each important idea, short text, concrete examples before rules.
Wants to understand *why* before coding, and to understand what happens in memory and on disk,
not just Rust syntax. Slow pace on purpose; thoroughness over speed. No AI help in the app: the
hints you write are their only help, so make them good (nudge first, then more concrete).

Rules:
- Write only the lesson files you are assigned, in `academy/course/lessons/<file from index.js>`.
  Do not edit the app (`public/`, `server.js`, `lib/`), `index.js`, `chain.js`, `FORMAT.md`, or
  the learner's folders `minipg/` and `rust-basics/`. Use your own temp folders for experiments.
- Only use Rust ideas taught in earlier lessons (check index.js summaries), or introduce them
  briefly where needed.
- Each lesson: 2-4 read sections with at least one SVG diagram each for the key ideas, at least
  one `mem` callout, runnable examples, a quiz (3-5 questions), tasks as listed in the lesson's
  planned steps (you may adjust titles slightly), 3-5 hints per task, and a recall section (3-5).
- Every lesson must pass: `node academy/tools/verify.js <lesson-id>` (run from the root).
  Fix until it prints "all good". The verifier compiles every runnable example and quiz,
  checks starters fail and solutions pass, and checks the minipg chain.
- rustc/cargo are 1.99, edition 2024. Standard library only.
- When done, reply with: the files you wrote, the final verifier summary line for each lesson,
  and any decision or concern the course owner should know (keep it short).
