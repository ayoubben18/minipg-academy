export default {
  goal: 'See the loop every lesson follows, where your code lives, and how to get unstuck without asking anyone.',
  sections: [
    {
      type: 'read', id: 'loop', title: 'The loop',
      blocks: [
        'Every lesson follows the same loop. You understand an idea, check yourself, build a small piece, and later pull it back out of memory.',
        { svg: `<svg viewBox="0 0 640 170" role="img" aria-label="Understand, then check, then build with tests, then refactor, then recall, and back to understand for the next lesson">
  <rect x="10" y="40" width="110" height="50" rx="3" class="box"/><text x="65" y="70" text-anchor="middle" class="t">Understand</text>
  <rect x="140" y="40" width="100" height="50" rx="3" class="box"/><text x="190" y="70" text-anchor="middle" class="t">Check</text>
  <rect x="260" y="40" width="120" height="50" rx="3" class="hot"/><text x="320" y="64" text-anchor="middle" class="t">Build</text><text x="320" y="80" text-anchor="middle" class="lbl">until tests pass</text>
  <rect x="400" y="40" width="110" height="50" rx="3" class="lend"/><text x="455" y="70" text-anchor="middle" class="t">Refactor</text>
  <rect x="530" y="40" width="100" height="50" rx="3" class="ok"/><text x="580" y="70" text-anchor="middle" class="t">Recall</text>
  <path class="arrow" d="M120 65 H138"/><path class="arrow" d="M240 65 H258"/><path class="arrow" d="M380 65 H398"/><path class="arrow" d="M510 65 H528"/>
  <path class="arrow" d="M580 92 V130 H65 V94"/>
  <text x="320" y="150" text-anchor="middle" class="lbl">next lesson, and your review deck days later</text>
  <text x="455" y="30" text-anchor="middle" class="lbl">some steps</text>
</svg>`, caption: 'Refactor steps come every few lessons, when the code needs a better shape.' },
        { terms: [
          ['Understand', 'You read a short explanation, see a diagram, and run code you can change. What happens in memory and on disk comes first.'],
          ['Check', 'Quick questions come before the details. A wrong guess first helps you remember the right answer.'],
          ['Build', 'You write a small step of real code. Tests tell you what is broken.'],
          ['Refactor', 'Change the shape of the code without changing what it does. The same tests prove nothing broke.'],
          ['Recall', 'Answer from memory, then check. Those questions come back days later in Review.'],
        ] },
      ],
    },
    {
      type: 'read', id: 'where', title: 'Where you write code',
      blocks: [
        'The editor on the right is always there. It holds two projects. Switch between them at its top left.',
        { svg: `<svg viewBox="0 0 640 190" role="img" aria-label="Two folders: rust-basics with one practice file per task, and minipg, the database that grows">
  <rect x="10" y="10" width="290" height="170" rx="3" class="frame"/>
  <text x="24" y="36" class="t mono">rust-basics/</text>
  <text x="24" y="60" class="lbl">parts 0 to 2</text>
  <rect x="24" y="74" width="262" height="26" rx="3" class="box"/><text x="34" y="92" class="mono">p0_02_first.rs</text>
  <rect x="24" y="106" width="262" height="26" rx="3" class="box"/><text x="34" y="124" class="mono">p1_02a_binary.rs</text>
  <text x="34" y="156" class="lbl">one small file per task</text>
  <rect x="330" y="10" width="300" height="170" rx="3" class="frame"/>
  <text x="344" y="36" class="t mono">minipg/</text>
  <text x="344" y="60" class="lbl">part 3 to the end: one codebase</text>
  <rect x="344" y="74" width="120" height="26" rx="3" class="hot"/><text x="354" y="92" class="mono">src/</text>
  <rect x="474" y="74" width="140" height="26" rx="3" class="box"/><text x="484" y="92" class="mono">tests/</text>
  <text x="354" y="124" class="lbl">you write src/</text>
  <text x="484" y="124" class="lbl">the course writes tests/</text>
  <text x="344" y="156" class="lbl">grows step by step, like a real project</text>
</svg>` },
        'Press **Open in the editor** on a task and the right file opens. **Run tests** saves your files and runs the tests for that task. The results show at the bottom of the editor: green for passing, red with a message for failing.',
        { note: 'Both are normal folders next to this app. You can open them in VS Code or run `cargo test` in a terminal whenever you want. `cargo test` is the command that runs a project\'s tests, and lesson 0.2 shows it. The app picks up your changes.' },
      ],
    },
    {
      type: 'read', id: 'stuck', title: 'When you are stuck',
      blocks: [
        'This app has no AI helper. When you are stuck, try these in order:',
        { steps: [
          'Read the failing test. Its name and message say what should happen.',
          'Read the first compiler error from the top. A compiler error is the message Rust prints when it cannot turn your code into a program. The `help:` lines often say the fix.',
          'Open one hint. Then try again before opening the next.',
          '**Compare with the solution** shows our code next to yours. Use it last, then close it and write the code yourself.',
          '**Start over** puts the code back to the start of the step. Your files are backed up first.',
        ] },
        { philosophy: 'This course has no deadline, so take the time you need. One step a day that you understand teaches you more than ten steps you copied.', title: 'The pace' },
      ],
    },
    {
      type: 'quiz', id: 'check', title: 'Check yourself',
      intro: 'These questions join your review deck. Answer them honestly. A wrong answer only means the card comes back sooner.',
      questions: [
        { id: 'q-minipg', q: 'Which folder holds the database you build from part 3 onwards?', choices: ['`rust-basics/`', '`minipg/`', 'Both, a little in each'], answer: 1,
          explain: '`minipg/` is one cargo project that grows for the rest of the course. `rust-basics/` holds the small practice files of parts 0 to 2.' },
        { id: 'q-stuck', q: 'A test fails and you do not know why. What do you do first?', choices: ['Open the solution', 'Read the test name and its failure message', 'Start over'], answer: 1,
          explain: 'The test says what should happen and what happened instead. Open hints after that, and the solution last.' },
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-loop', q: 'Name the five parts of the lesson loop, in order.', a: 'Understand, check, build (until the tests pass), refactor (some steps), recall.' },
        { id: 'r-refactor', q: 'What is a refactor, and how do you know you did not break anything?', a: 'Changing the shape of the code (files, names, types) without changing what it does. The same tests keep passing.' },
      ],
    },
  ],
};
