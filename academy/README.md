# minipg academy

A local app that teaches Rust, what happens in memory and on disk, and database internals by
building a small Postgres (`../minipg`) one tested step at a time.

Start it: `./start.command` in the folder above (or `node academy/server.js`). It opens
http://localhost:4242.

The editor's autocomplete and hover docs come from rust-analyzer, the same tool VS Code uses.
Install it once with `rustup component add rust-analyzer`. Without it the editor still works,
with no suggestions.

- `PLAN.md`: the course plan, code philosophy and the behaviour minipg's tests check.
- `course/index.js`: every lesson. `course/lessons/`: the written lessons. `course/FORMAT.md`: how to write one.
- `tools/verify.js`: checks lessons compile, starters fail and solutions pass (`node academy/tools/verify.js [lesson or part ids]`).
- `tools/snapshot.js`: writes the minipg project as it is at any step.
- Your progress is in `progress.json`, on this computer only. Practice files go in `../rust-basics/`.

The app has no AI helper. When you are stuck, each step has hints and a side-by-side comparison with the solution.
