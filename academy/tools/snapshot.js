// Writes the minipg project as it is at the end (or start) of a task, so you can work on the
// next step in a real cargo project.
//   node academy/tools/snapshot.js p3-01                 end of the lesson's last task -> prints files
//   node academy/tools/snapshot.js p3-01 t-loop --start  start of a task
//   node academy/tools/snapshot.js p3-01 --out /tmp/x    write the files (src, tests, Cargo.toml) into a folder
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadCourse } from '../course/index.js';
import { snapshot, minipgTasks } from '../course/chain.js';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args[outIdx + 1] : null;
const start = args.includes('--start');
const [lessonId, taskArg] = args.filter((a, i) => !a.startsWith('--') && i !== outIdx + 1 || (outIdx < 0 && !a.startsWith('--')));
const course = await loadCourse();
const tasks = minipgTasks(course).filter(({ lesson }) => lesson.id === lessonId);
if (!tasks.length) { console.error(`No written minipg tasks in ${lessonId}`); process.exit(1); }
const taskId = taskArg && !taskArg.startsWith('--') ? taskArg : tasks.at(-1).task.id;
const snap = snapshot(course, lessonId, taskId);
const state = start ? { files: snap.start.files, tests: snap.start.tests } : { files: snap.end.files, tests: snap.testsForTask };
const all = { ...state.files, ...state.tests };
if (!out) {
  for (const [f, c] of Object.entries(all)) console.log(`${f} (${c.split('\n').length} lines)`);
} else {
  for (const [f, c] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(out, f)), { recursive: true });
    await writeFile(path.join(out, f), c);
  }
  console.log(`Wrote ${Object.keys(all).length} files to ${out} (${start ? 'start' : 'end'} of ${lessonId}/${taskId})`);
}
