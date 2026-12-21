# Brief: rewrite lesson prose so it reads like a person wrote it

You are editing existing lessons of minipg academy (a local app that teaches Rust, memory and
disk, and database internals). Root: the folder containing `academy/`. The lessons are already
correct; your job is the prose only.

Read first:
0. `~/.claude/skills/holy-grail-of-writing/SKILL.md`: the main standard. Follow its five rules,
   remove its patterns, and run its "Before you send" checklist on every lesson before you finish.
1. `academy/course/FORMAT.md`, section "Writing style": the standard and the banned patterns.
2. `~/.claude/skills/communicate/SKILL.md` and `~/.claude/skills/ghostwriter/references/tells.md`:
   the fuller standard (point first, one idea per sentence, example before rule, plain words,
   no machine tells). Use plain tell-free prose; there is no voice profile for this.

Change only prose: paragraph strings, section and task titles, captions, `note`/`mem`/`pg`/
`philosophy`/`deep` text, quiz questions, choices that are plain sentences, `explain`, recall
`q` and `a`, hints written as text, `after` text, `goal`, `intro`, and visible text inside SVG
diagrams (labels only; keep coordinates, and keep labels short enough to fit where they are).

Never change: code (`code`, `starter`, `tests`, `solution` and everything inside `rs`
strings), test names, ids, `answer` indices, the order of `choices`, file names, `file`/`focus`/
`tryInput`, or the number of hints. Quiz choices must keep their meaning so the answer index
stays right. Keep every fact, number and qualification; "may" stays "may". Keep exact
Postgres names, messages and paths. Keep markdown (`code`, **bold**) working.

Remove: contrast framing ("it's not X, it's Y", "X, not Y.", "not just X but Y"); slogans and
short fragments added for rhythm; rhetorical questions answered next; filler ("on purpose",
"really", "simply", "just", "the key idea", "beats", "here's the thing", "in other words");
groups of three for rhythm; colons or semicolons used for drama; saying a thing twice, recaps,
moralising asides; em dashes (use a full stop, comma or parentheses). Rewrite a passage with
several tells from its meaning instead of patching words. Keep sentences short and parseable on
first read; do not compress into noun stacks.

Process per lesson: read the whole file, rewrite, then run
`node academy/tools/verify.js <lesson-id>` from the root. It must print "all good". Also run
`grep -n "—" <file>` and make sure no em dash remains in prose.

Only edit the files you are assigned. Report briefly: files changed, verifier result, anything
you were unsure about.
