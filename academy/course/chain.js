// The minipg codebase grows task by task. This works out, for any task, the files the project
// should have at its start and at its end, and the tests that apply. Used by the app, the
// server and the verifier.

export const BASE_FILES = {
  'Cargo.toml': '[package]\nname = "minipg"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\n',
  'src/main.rs': 'fn main() {\n    println!("Hello, world!");\n}\n',
};

// Every test file the course has ever shipped, plus the shared helper.
export const COMMON_TEST = `// Shared helper for minipg's integration tests. The course keeps this file up to date.
#![allow(dead_code)]

use std::io::Write;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub struct Run {
    pub stdout: String,
    pub stderr: String,
    /// false if minipg was still running after 3 seconds and had to be stopped.
    pub finished: bool,
}

/// Starts minipg, types \`input\` into it, closes its input, and collects what it printed.
pub fn run(input: &str) -> Run {
    run_with_args(&[], input)
}

pub fn run_with_args(args: &[&str], input: &str) -> Run {
    let mut child = Command::new(env!("CARGO_BIN_EXE_minipg"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("could not start minipg");
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input.as_bytes());
    } // stdin is dropped here, which closes it: minipg sees end of input
    let start = Instant::now();
    let mut finished = true;
    while child.try_wait().expect("could not check on minipg").is_none() {
        if start.elapsed() > Duration::from_secs(3) {
            let _ = child.kill();
            finished = false;
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let out = child.wait_with_output().expect("could not read minipg's output");
    Run {
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        finished,
    }
}

/// A fresh, empty path for a database file inside the system temp folder.
pub fn temp_db(name: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let path = std::env::temp_dir().join(format!("minipg-test-{}-{}-{}.db", name, std::process::id(), nanos));
    let _ = std::fs::remove_file(&path);
    path.to_string_lossy().into_owned()
}
`;

export const BASE_TESTS = { 'tests/common/mod.rs': COMMON_TEST };

export function minipgTasks(course) {
  const out = [];
  for (const lesson of course.lessons) {
    if (!lesson.written) continue;
    for (const s of lesson.sections ?? []) {
      if (s.type === 'task' && (s.ws ?? lesson.ws) === 'minipg') out.push({ lesson, task: s });
    }
  }
  return out;
}

function apply(state, task) {
  const files = { ...state.files, ...(task.solution ?? {}) };
  for (const f of task.remove ?? []) delete files[f];
  return { files, tests: state.tests };
}

// { files, tests } at the start or end of a task. Tests at the start are the previous tests;
// tests "for" a task (what its Run tests button installs) are its own merged on top.
export function snapshot(course, lessonId, taskId) {
  let state = { files: { ...BASE_FILES }, tests: { ...BASE_TESTS } };
  for (const { lesson, task } of minipgTasks(course)) {
    const start = state;
    const tests = { ...state.tests, ...(task.tests ?? {}) };
    for (const f of task.removeTests ?? []) delete tests[f];
    const end = { ...apply(state, task), tests };
    if (lesson.id === lessonId && task.id === taskId) return { start, end, testsForTask: tests };
    state = end;
  }
  return null;
}

export function allCourseTestFiles(course) {
  const set = new Set(Object.keys(BASE_TESTS));
  for (const { task } of minipgTasks(course)) for (const f of Object.keys(task.tests ?? {})) set.add(f);
  return [...set];
}
