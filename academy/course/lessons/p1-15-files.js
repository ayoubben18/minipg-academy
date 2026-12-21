const rs = String.raw;

export default {
  goal: 'Understand how a write travels from your program through the OS to the disk, and write, read and append files with the right buffering and syncing.',
  sections: [
    {
      type: 'read', id: 'syscalls', title: 'Your program cannot touch the disk',
      blocks: [
        'Press Run. This program writes a file into the temporary folder and reads it back.',
        { code: rs`
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::AsRawFd;

fn main() -> std::io::Result<()> {
    let path = std::env::temp_dir().join(format!("hello_{}.txt", std::process::id()));

    let mut f = File::create(&path)?;
    println!("file descriptor: {}", f.as_raw_fd());
    f.write_all(b"hello disk\n")?;
    drop(f); // closes the file

    let mut text = String::new();
    File::open(&path)?.read_to_string(&mut text)?;
    print!("read back: {text}");

    std::fs::remove_file(&path)?;
    Ok(())
}`, run: true },
        { terms: [
          ['`use std::io::{Read, Write};`', 'imports two names from one module. `Read` and `Write` are traits, and their methods (`read_to_string`, `write_all`) work only when the trait is imported.'],
          ['`fn main() -> std::io::Result<()>`', '`main` can return a `Result`. Then `?` works inside it. If `main` returns an `Err`, the program prints the error and exits with a failure code.'],
          ['`std::env::temp_dir().join(...)`', 'the system\'s temporary folder, with a file name added to the path. The result is a `PathBuf`, an owned file path.'],
          ['`std::process::id()`', 'the number the OS gave this process. Putting it in the file name keeps two runs from using the same file.'],
          ['`f.as_raw_fd()`', 'the file descriptor number inside the `File`. It needs `use std::os::fd::AsRawFd`, which works on Linux and macOS.'],
          ['`b"hello disk\\n"`', 'a byte string: the bytes of the text, with no UTF-8 check. The note below says more.'],
          ['`drop(f)`', 'drops `f` now, before the end of its scope, as in lesson 1.6. For a `File`, that closes it.'],
          ['`File::open(&path)?.read_to_string(&mut text)?`', 'opens the file and reads all of it into `text`. Each step can fail, so each has a `?`.'],
          ['`print!`', 'like `println!` without the newline at the end. The text already ends with one.'],
          ['`Ok(())`', 'the `Ok` value carrying `()`, the unit value that means "nothing to return". `main` returns it when all went well.'],
        ] },
        'Your process runs in **user space**, where it can use only its own memory and the CPU. Disks, the network and the terminal belong to the **kernel**, the core of the operating system. To use them, your program asks the kernel with a **system call** (syscall), a special CPU instruction that jumps into kernel code and back.',
        { svg: `<svg viewBox="0 0 640 250" role="img" aria-label="Your process calls File create, which makes the open system call; the kernel adds an entry to the process file descriptor table at index 3 pointing to an open file, which points to the file on disk; later write and read calls pass the number 3">
  <text x="20" y="20" class="lbl">user space: your process</text>
  <rect x="20" y="28" width="600" height="60" rx="3" class="frame"/>
  <rect x="35" y="40" width="160" height="36" rx="3" class="box"/><text x="115" y="63" text-anchor="middle" class="mono">File::create(p)</text>
  <rect x="230" y="40" width="170" height="36" rx="3" class="box"/><text x="315" y="63" text-anchor="middle" class="mono">f.write_all(b"..")</text>
  <rect x="435" y="40" width="170" height="36" rx="3" class="hot"/><text x="520" y="63" text-anchor="middle" class="mono">f: File { fd: 3 }</text>
  <line x1="20" y1="105" x2="620" y2="105" class="ghost"/>
  <text x="625" y="100" text-anchor="end" class="lbl">system call boundary</text>
  <path class="arrow" d="M115 76 V128"/><text x="122" y="122" class="lbl">open()</text>
  <path class="arrow" d="M315 76 V128"/><text x="322" y="122" class="lbl">write(3, ...)</text>
  <text x="20" y="145" class="lbl">kernel</text>
  <rect x="40" y="152" width="160" height="80" rx="3" class="box"/><text x="50" y="170" class="lbl">fd table of this process</text>
  <text x="50" y="190" class="mono">0 stdin  1 stdout</text><text x="50" y="208" class="mono">2 stderr</text><text x="50" y="226" class="mono">3 hello.txt</text>
  <rect x="260" y="170" width="150" height="45" rx="3" class="lend"/><text x="335" y="190" text-anchor="middle" class="mono">open file</text><text x="335" y="207" text-anchor="middle" class="lbl">position, mode</text>
  <rect x="470" y="170" width="150" height="45" rx="3" class="ok"/><text x="545" y="190" text-anchor="middle" class="mono">hello.txt</text><text x="545" y="207" text-anchor="middle" class="lbl">the file (inode)</text>
  <path class="arrow" d="M200 222 C230 222 230 195 258 195"/><path class="arrow" d="M410 192 H468"/>
</svg>`, caption: 'A file descriptor is a number. The kernel keeps the state of the open file, and your File holds only the number.' },
        { terms: [
          ['system call', 'a request from your program to the kernel: `open`, `read`, `write`, `close`, `fsync`'],
          ['file descriptor (fd)', 'a small integer naming an open file in your process. 0, 1, 2 are stdin, stdout, stderr, so your first file usually gets 3'],
          ['`File`', 'Rust\'s owner of one fd. When the `File` is dropped, Rust calls `close` for you'],
        ] },
        { table: { head: ['Rust', 'System call underneath'], rows: [
          ['`File::create(p)`', '`open(p, write | create | truncate)`'],
          ['`File::open(p)`', '`open(p, read only)`'],
          ['`f.write(buf)`', '`write(fd, buf, len)`'],
          ['`f.read(buf)`', '`read(fd, buf, len)`'],
          ['`drop(f)`', '`close(fd)`'],
          ['`f.sync_all()`', '`fsync(fd)`'],
        ] } },
        'Every file operation can fail (no such file, no permission, disk full), so every one returns `io::Result<...>`. You will use `?` a lot. `main` itself can return `io::Result<()>`, so `?` works there too.',
        { note: '`b"hello"` is a byte string. Its type is `&[u8; 5]`, which is a different type from `&str`. Files hold bytes, so `write_all` takes bytes. A `&str` gives its bytes with `.as_bytes()`.' },
      ],
    },
    {
      type: 'read', id: 'buffering', title: 'Buffering: fewer, bigger system calls',
      blocks: [
        'Each system call costs time. The CPU switches into the kernel, checks your arguments, does the work and switches back. This takes roughly a microsecond, about as long as a few thousand ordinary instructions. Writing a file one short line at a time makes one syscall per line.',
        { svg: `<svg viewBox="0 0 640 200" role="img" aria-label="Without a buffer, each of five small writes becomes its own write system call. With a BufWriter, the small writes collect in an 8 kilobyte buffer in your process, and one write system call sends them all">
  <text x="20" y="20" class="lbl">without a buffer</text>
  <rect x="20" y="30" width="60" height="26" rx="3" class="box"/><rect x="90" y="30" width="60" height="26" rx="3" class="box"/><rect x="160" y="30" width="60" height="26" rx="3" class="box"/><rect x="230" y="30" width="60" height="26" rx="3" class="box"/><rect x="300" y="30" width="60" height="26" rx="3" class="box"/>
  <path class="arrow-o" d="M50 56 L470 80"/><path class="arrow-o" d="M120 56 L470 80"/><path class="arrow-o" d="M190 56 L470 80"/><path class="arrow-o" d="M260 56 L470 80"/><path class="arrow-o" d="M330 56 L470 80"/>
  <rect x="475" y="60" width="145" height="40" rx="3" class="err"/><text x="547" y="85" text-anchor="middle" class="mono">5 syscalls</text>
  <text x="20" y="125" class="lbl">with BufWriter</text>
  <rect x="20" y="135" width="60" height="26" rx="3" class="box"/><rect x="90" y="135" width="60" height="26" rx="3" class="box"/><rect x="160" y="135" width="60" height="26" rx="3" class="box"/>
  <path class="arrow" d="M220 148 H258"/>
  <rect x="260" y="130" width="160" height="36" rx="3" class="hot"/><text x="340" y="153" text-anchor="middle" class="mono">8 KiB buffer</text>
  <text x="340" y="185" text-anchor="middle" class="lbl">in your process memory</text>
  <path class="arrow" d="M420 148 H473"/>
  <rect x="475" y="128" width="145" height="40" rx="3" class="ok"/><text x="547" y="153" text-anchor="middle" class="mono">1 syscall</text>
</svg>`, caption: 'A buffer uses a little memory and saves many trips into the kernel.' },
        'A `BufWriter` wraps a `File` and keeps an 8 KiB buffer in your memory. Small writes only copy bytes into the buffer. When it fills up, or when you call `flush()`, it sends the whole buffer with one `write` syscall.',
        { code: rs`
use std::fs::File;
use std::io::{BufRead, BufReader, BufWriter, Write};

fn main() -> std::io::Result<()> {
    let path = std::env::temp_dir().join(format!("lines_{}.txt", std::process::id()));

    let mut w = BufWriter::new(File::create(&path)?);
    for i in 1..=3 {
        writeln!(w, "row {i}")?; // into the buffer, no syscall yet
    }
    w.flush()?; // now one write() syscall sends all three lines

    let r = BufReader::new(File::open(&path)?);
    for line in r.lines() {
        println!("got: {}", line?);
    }
    std::fs::remove_file(&path)?;
    Ok(())
}`, run: true },
        '`BufReader` does the same for reading. One `read` syscall fetches a big chunk, then `lines()` hands it out line by line from memory. `writeln!` works on anything that implements the `Write` trait, the same way `write!` worked on a formatter in lesson 1.14.',
        { mem: 'When a `BufWriter` is dropped it tries to flush, but it has no way to report an error from `drop`, so a failed write would be lost silently. Always call `flush()` yourself and handle its `Result`.', title: 'Flush explicitly' },
      ],
    },
    {
      type: 'read', id: 'durability', title: 'Where your bytes are after a write',
      blocks: [
        'When `write` returns, your bytes are usually in the kernel\'s memory and **not yet on the disk**. Follow one write down the layers.',
        { svg: `<svg viewBox="0 0 640 300" role="img" aria-label="Four layers: your BufWriter buffer in process memory; the OS page cache in kernel memory; the disk's own write cache; and the platter or flash cells. flush moves bytes from the first to the second. sync_all, which is fsync, pushes them through the disk cache to the platter or flash">
  <rect x="20" y="15" width="300" height="50" rx="3" class="hot"/><text x="35" y="37" class="t">your buffer (BufWriter)</text><text x="35" y="55" class="lbl">process memory</text>
  <rect x="20" y="90" width="300" height="50" rx="3" class="box"/><text x="35" y="112" class="t">OS page cache</text><text x="35" y="130" class="lbl">kernel memory, 4 KiB pages of the file</text>
  <rect x="20" y="165" width="300" height="50" rx="3" class="box"/><text x="35" y="187" class="t">disk write cache</text><text x="35" y="205" class="lbl">memory inside the drive</text>
  <rect x="20" y="240" width="300" height="50" rx="3" class="ok"/><text x="35" y="262" class="t">platter or flash cells</text><text x="35" y="280" class="lbl">survives power loss</text>
  <path class="arrow-o" d="M170 65 V88"/><text x="180" y="82" class="lbl">flush() = write()</text>
  <path class="arrow" d="M170 140 V163"/><path class="arrow" d="M170 215 V238"/>
  <text x="180" y="157" class="lbl">the kernel, when it chooses</text>
  <path class="arrow-b" d="M330 115 C380 115 380 265 330 265"/><text x="390" y="185" class="lbl blue">sync_all() = fsync():</text><text x="390" y="202" class="lbl blue">push it all the way down</text><text x="390" y="219" class="lbl blue">and wait until it is there</text>
  <text x="390" y="40" class="lbl">lost if your process crashes</text>
  <text x="390" y="115" class="lbl">survives a process crash,</text><text x="390" y="130" class="lbl">lost if the machine loses power</text>
</svg>`, caption: 'flush gets bytes out of your program. Only sync_all gets them onto something that survives a power cut.' },
        { table: { head: ['Your bytes are in', 'Process crashes', 'Power is cut'], rows: [
          ['your `BufWriter` buffer', 'lost', 'lost'],
          ['the OS page cache (after `flush`)', 'safe', 'lost'],
          ['the disk (after `sync_all`)', 'safe', 'safe'],
        ] } },
        'The **page cache** is the kernel keeping recently used parts of files in RAM. Writes land there and return at once. The kernel writes them to disk later, usually within about 30 seconds. Reads of recently used data come from there too, which is why reading the same file twice is much faster the second time.',
        '`sync_all()` calls `fsync`. This tells the kernel to send this file\'s dirty pages to the drive and tells the drive to empty its own cache, then waits. It is slow (from about a tenth of a millisecond on a fast SSD to 10 ms on a spinning disk), so databases call it only when they must.',
        { mem: 'There are three copies of your data in flight: your buffer, the kernel\'s page cache, the drive\'s cache. Each layer makes writes fast by delaying them. A database that promises "committed means saved" must push through all of them with `fsync` at commit time.', title: 'Three caches between you and the disk' },
        { pg: 'Postgres writes every change to its write-ahead log (WAL) first, and `fsync`s the WAL when you `COMMIT`. That is the moment your data becomes durable. The setting `synchronous_commit = off` skips the wait. Commits get faster, but the last few transactions can vanish in a crash. In 2018 the Postgres project found ("fsyncgate") that after a failed `fsync`, Linux could drop the dirty pages and report success the next time. Postgres now stops instead of retrying.' },
        { deep: [
          '`sync_data()` (`fdatasync`) is a cheaper version. It skips metadata such as the modification time, but still syncs the file size if it changed.',
          'Creating a new file also changes its directory. For the new file\'s name to survive a crash, you must `fsync` the directory as well. Databases do this when they create a file.',
          'Some drives report that their cache is empty when it is not. Server drives have capacitors so their cache survives a power cut. This is why databases test on real hardware.',
        ], title: 'Deeper: the fine print of fsync' },
      ],
    },
    {
      type: 'quiz', id: 'check-files',
      questions: [
        { id: 'q-fd', q: 'A program opens its first file. Which file descriptor does it usually get, and why?', choices: ['0, the first number', '3, because 0, 1 and 2 are already stdin, stdout and stderr', 'A random large number'], answer: 1,
          explain: 'The kernel hands out the lowest free number. Every process starts with 0, 1 and 2 open, so the first file gets 3.' },
        { id: 'q-flush', q: 'You `writeln!` into a `BufWriter`, call `flush()`, and then the power is cut. Is the line on disk?', choices: ['Yes, flush writes to disk', 'Not necessarily: flush only moved it to the OS page cache', 'No, flush does nothing for files'], answer: 1,
          explain: '`flush` makes a `write` syscall, which puts the bytes in the kernel\'s page cache. Only `sync_all` (fsync) waits for them to reach the drive.' },
        { id: 'q-syscalls', q: 'You write 1000 lines of 20 bytes each through a `BufWriter` with an 8 KiB buffer, then flush. About how many `write` syscalls happen?', choices: ['1000', 'About 3', '1'], answer: 1,
          explain: 'The 20 000 bytes fill the 8192-byte buffer twice, and each full buffer is sent. Then `flush` sends the rest. About 3 syscalls instead of 1000.' },
        { id: 'q-crash', q: 'Your program calls `flush()` but not `sync_all()`, then the program itself crashes (the machine keeps running). Is the data safe?', choices: ['Yes, it is in the page cache and the kernel will write it', 'No, it was in your process memory', 'Only if the file was closed'], answer: 0,
          explain: 'The page cache belongs to the kernel, so a crash of your process does not lose it. Only losing the whole machine would.' },
      ],
    },
    {
      type: 'task', id: 't-write', kind: 'build', title: 'Write a file',
      file: 'p1_15a_write.rs',
      blocks: [
        'Write `write_lines`: create (or overwrite) the file at `path`, write each line followed by `\\n`, and return how many bytes you wrote in total.',
        'Use a `BufWriter`, and call `flush()` at the end so that any error is reported. Your `main` writes into the system temp folder, which is safe to play in.',
      ],
      newHere: [
        { name: '`use std::io::{self, BufWriter, Write};`', what: 'This line imports three names from `std::io`. `self` imports the module `io` itself, so you can write `io::Result`. `Write` is the trait that gives `write_all` and `flush`.' },
        { name: '`use std::path::Path;` and `path: &Path`', what: 'A `Path` is a file path. `&Path` is a borrowed one, the way `&str` is borrowed text.' },
        { name: '`io::Result<usize>`', what: '`io::Result<usize>` is short for `Result<usize, io::Error>`. `io::Error` is the standard error type for anything the OS reports, such as a missing folder.' },
        { name: '`lines: &[&str]`', what: '`lines` is a slice of string slices, a borrowed list of borrowed lines.' },
        { name: '`fn main() -> io::Result<()>` and `Ok(())`', what: '`main` can return a `Result`, as in the read section. That lets `main` use `?`.' },
        { name: '`path.display()`', what: '`path.display()` gives a printable view of a `Path`. A `Path` cannot go straight into `{}`, because a path on disk does not have to be valid UTF-8.' },
        { name: '`std::fs::read_to_string(&path)`', what: '`std::fs::read_to_string` opens a file, reads it all into a `String` and closes it, in one call.' },
        { name: '`PathBuf` in the tests', what: 'A `PathBuf` is an owned path, the way `String` is owned text. A `&PathBuf` works wherever a `&Path` is expected.' },
        { name: '`let _ = std::fs::remove_file(&p);` in the tests', what: 'This line deletes a leftover file from an earlier run. `let _ =` ignores the `Result`, because a missing file is fine here.' },
        { name: '`.expect("...")`, `.is_err()`, `std::fs::metadata(&p).len()` in the tests', what: '`expect` opens an `Ok` and panics with your message on `Err`. `is_err` is `true` for an `Err`. `metadata(...).len()` asks the OS for the file size.' },
      ],
      why: [
        { name: '`BufWriter::new(File::create(path)?)`',
          what: '`File::create` opens the file for writing, creating it or cutting it to zero length. The `?` passes any error up. `BufWriter` wraps the file in an 8 KiB buffer.',
          why: 'Each line is two small writes. Without the buffer, each one would be its own syscall. With it, they all leave in one or a few.' },
        { name: '`let mut w`',
          what: 'The writer is declared `mut`.',
          why: 'Writing changes the buffer, so `write_all` and `flush` borrow the writer mutably. Rust only allows that on a `mut` variable.' },
        { name: '`w.write_all(line.as_bytes())?`',
          what: '`write_all` keeps writing until every byte is written. `as_bytes` gives the bytes of the text.',
          why: '`write` may write only part of the bytes and returns how many it wrote. You would have to loop yourself. `write_all` does that loop for you.' },
        { name: '`w.write_all(b"\\n")?`',
          what: 'This writes the one newline byte. `b"\\n"` is a byte string, a `&[u8; 1]`.',
          why: 'Files take bytes, so a byte string fits directly. `writeln!(w, "{line}")?` would also work and write both parts at once.' },
        { name: '`total += line.len() + 1`',
          what: 'Adds the line\'s length in bytes plus one for the newline. `total` starts at `0`, and the return type makes it a `usize`.',
          why: 'We count while we write, so there is no need to ask the OS for the size afterwards. `len()` counts bytes, which is what the file stores.' },
        { name: '`w.flush()?` before `Ok(total)`',
          what: '`flush` sends whatever is left in the buffer to the OS, and passes any error up.',
          why: 'A `BufWriter` also flushes when dropped, but it cannot report an error then. Flushing ourselves means a failed write reaches the caller as an `Err`.' },
        { name: '`&Path` as the parameter type',
          what: 'The function takes a borrowed path.',
          why: 'A `&str` does not say "this is a file path", and the type does. Callers can pass `&PathBuf`. The standard library goes further with `impl AsRef<Path>`, which also accepts `&str`, but we keep the simpler type.' },
      ],
      starter: rs`
use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;

// Create or overwrite the file at path. Write each line followed by "\n".
// Return the total number of bytes written (newlines included).
fn write_lines(path: &Path, lines: &[&str]) -> io::Result<usize> {
    todo!()
}

fn main() -> io::Result<()> {
    let path = std::env::temp_dir().join("p1_15a_users.txt");
    let n = write_lines(&path, &["1,alice", "2,bob"])?;
    println!("wrote {n} bytes to {}", path.display());
    print!("{}", std::fs::read_to_string(&path)?);
    Ok(())
}
`,
      tests: rs`
    use std::path::PathBuf;

    fn temp_path(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("academy_p1_15a_{}_{}.txt", std::process::id(), name));
        let _ = std::fs::remove_file(&p);
        p
    }

    #[test]
    fn writes_each_line_with_a_newline() {
        let p = temp_path("lines");
        write_lines(&p, &["1,alice", "2,bob"]).expect("write_lines should succeed");
        let text = std::fs::read_to_string(&p).expect("the file should exist after write_lines");
        assert_eq!(text, "1,alice\n2,bob\n", "the file should hold each line followed by a newline");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn returns_the_number_of_bytes_written() {
        let p = temp_path("count");
        let n = write_lines(&p, &["ab", "cde"]).expect("write_lines should succeed");
        assert_eq!(n, 7, "ab plus newline is 3 bytes, cde plus newline is 4: 7 in total");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn writing_again_replaces_the_old_content() {
        let p = temp_path("overwrite");
        write_lines(&p, &["one", "two", "three"]).expect("first write_lines should succeed");
        write_lines(&p, &["new"]).expect("second write_lines should succeed");
        let text = std::fs::read_to_string(&p).expect("the file should exist");
        assert_eq!(text, "new\n", "a second write_lines should replace the file, not add to it");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn no_lines_makes_an_empty_file() {
        let p = temp_path("empty");
        let n = write_lines(&p, &[]).expect("write_lines should succeed");
        assert_eq!(n, 0, "writing no lines should write 0 bytes");
        let len = std::fs::metadata(&p).expect("the file should still be created").len();
        assert_eq!(len, 0, "the file should exist and be empty");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn a_missing_folder_is_an_error_not_a_panic() {
        let p = std::env::temp_dir().join("academy_no_such_folder_p1_15a").join("x.txt");
        assert!(write_lines(&p, &["x"]).is_err(), "writing into a folder that does not exist should return Err");
    }
`,
      solution: rs`
use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;

// Create or overwrite the file at path. Write each line followed by "\n".
// Return the total number of bytes written (newlines included).
fn write_lines(path: &Path, lines: &[&str]) -> io::Result<usize> {
    let mut w = BufWriter::new(File::create(path)?);
    let mut total = 0;
    for line in lines {
        w.write_all(line.as_bytes())?;
        w.write_all(b"\n")?;
        total += line.len() + 1;
    }
    w.flush()?;
    Ok(total)
}

fn main() -> io::Result<()> {
    let path = std::env::temp_dir().join("p1_15a_users.txt");
    let n = write_lines(&path, &["1,alice", "2,bob"])?;
    println!("wrote {n} bytes to {}", path.display());
    print!("{}", std::fs::read_to_string(&path)?);
    Ok(())
}
`,
      hints: [
        '`File::create(path)?` opens the file for writing, creating it or cutting an existing one to zero length. Wrap it in `BufWriter::new(...)`. The writer must be `mut` to write into it.',
        'Write each line with `w.write_all(line.as_bytes())?` and then the newline with `w.write_all(b"\\n")?`. Or use `writeln!(w, "{line}")?`, which does both.',
        'Count as you go: each line adds `line.len() + 1` bytes (`len` is in bytes, which is what a file counts).',
        { code: rs`
fn write_lines(path: &Path, lines: &[&str]) -> io::Result<usize> {
    let mut w = BufWriter::new(File::create(path)?);
    let mut total = 0;
    for line in lines {
        // write the line and its newline, add to total
    }
    w.flush()?;
    Ok(total)
}` },
      ],
      after: [
        'Each `?` passes an OS error up to the caller, and the caller decides what to do. This follows the "errors are values" rule from minipg\'s philosophy.',
      ],
    },
    {
      type: 'task', id: 't-read', kind: 'build', title: 'Read it back',
      file: 'p1_15b_read.rs',
      blocks: [
        'Now the other direction. Write `read_lines`, which returns every line of a file without its newline, and `file_size`, which asks the OS for the size in bytes without reading the file.',
        'A missing file must come back as an `Err` instead of causing a panic. Its error kind is `io::ErrorKind::NotFound`, which is how the OS reports "no such file".',
      ],
      newHere: [
        { name: '`use std::io::{self, BufRead, BufReader};`', what: '`BufReader` is the reading buffer from the read section. `BufRead` is the trait that gives it the `lines()` method. A trait\'s methods work only when the trait is imported.' },
        { name: '`io::Result<Vec<String>>` and `io::Result<u64>`', what: 'These results carry a list of lines or a size on success. On failure, they carry an `io::Error`.' },
        { name: '`std::fs::write(&path, "...")`', what: '`std::fs::write` creates or overwrites a file with the given text in one call. `main` and the tests use it to make a file to read.' },
        { name: '`Path::new("/no/such/file")`', what: '`Path::new` turns a `&str` into a `&Path` without copying.' },
        { name: '`Err(e) => println!("error: {e} (kind {:?})", e.kind())`', what: 'An `io::Error` prints a message with `{}`. `e.kind()` returns an `io::ErrorKind`, an enum such as `NotFound` or `PermissionDenied`.' },
        { name: '`.expect_err("...")` in the tests', what: '`expect_err` is the opposite of `expect`. It gives you the error from an `Err`, and panics with your message if the result was `Ok`.' },
        { name: '`std::io::ErrorKind::NotFound`', what: '`NotFound` is the `ErrorKind` variant for "no such file or directory".' },
      ],
      why: [
        { name: '`BufReader::new(File::open(path)?)`',
          what: '`File::open` opens the file read-only. A missing file gives an `Err` with kind `NotFound`, and `?` returns it to the caller.',
          why: 'The test wants that exact error kind, and `?` passes the OS error up unchanged.' },
        { name: '`for line in reader.lines()`',
          what: 'Each item is an `io::Result<String>`: one line with its `\\n` removed (and a `\\r` before it, if there is one).',
          why: 'Reading can fail halfway, for example on bytes that are not UTF-8. So every line comes wrapped in a `Result`.' },
        { name: '`lines.push(line?)`',
          what: '`line?` takes the `String` out of the `Ok`, or returns the error from `read_lines`.',
          why: 'This is the loop you already know. `reader.lines().collect()` into an `io::Result<Vec<String>>` does the same in one line, but how `collect` builds a `Result` needs more explaining.' },
        { name: '`read_lines` uses a `BufReader`',
          what: '`read_to_string` loads the whole file into memory at once. `BufReader` reads 8 KiB at a time.',
          why: 'For this small file either is fine. On a 10 GB file, `BufReader` keeps memory use small. We use it so you learn the pattern that scales.' },
        { name: '`Ok(std::fs::metadata(path)?.len())`',
          what: '`metadata` makes one `stat` syscall, which returns facts about the file without reading its content. `.len()` is the size in bytes.',
          why: 'The size is stored with the file, so asking for it is fast whatever the file size. Reading the file to count bytes would take time proportional to its size.' },
        { name: '`u64` for the size',
          what: 'File sizes are `u64` on every platform.',
          why: 'A file can be larger than 4 GB, which is more than a `u32` holds. `usize` is for sizes in memory, and a file on disk is not limited by memory.' },
      ],
      starter: rs`
use std::fs::File;
use std::io::{self, BufRead, BufReader};
use std::path::Path;

// Every line of the file, without the trailing newline.
fn read_lines(path: &Path) -> io::Result<Vec<String>> {
    todo!()
}

// The size of the file in bytes, from its metadata (do not read the file).
fn file_size(path: &Path) -> io::Result<u64> {
    todo!()
}

fn main() -> io::Result<()> {
    let path = std::env::temp_dir().join("p1_15b_users.txt");
    std::fs::write(&path, "1,alice\n2,bob\n3,carol\n")?;
    for line in read_lines(&path)? {
        println!("line: {line}");
    }
    println!("{} bytes", file_size(&path)?);
    match read_lines(Path::new("/no/such/file")) {
        Ok(_) => println!("unexpected"),
        Err(e) => println!("error: {e} (kind {:?})", e.kind()),
    }
    Ok(())
}
`,
      tests: rs`
    use std::path::PathBuf;

    fn temp_file(name: &str, content: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("academy_p1_15b_{}_{}.txt", std::process::id(), name));
        std::fs::write(&p, content).expect("the test could not create its file");
        p
    }

    #[test]
    fn reads_every_line_without_newlines() {
        let p = temp_file("lines", "1,alice\n2,bob\n");
        let lines = read_lines(&p).expect("read_lines should succeed on an existing file");
        assert_eq!(lines, vec!["1,alice".to_string(), "2,bob".to_string()], "read_lines should give each line without its newline");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn an_empty_file_has_no_lines() {
        let p = temp_file("empty", "");
        let lines = read_lines(&p).expect("read_lines should succeed on an empty file");
        assert!(lines.is_empty(), "an empty file should give no lines");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn a_last_line_without_newline_is_still_read() {
        let p = temp_file("nolast", "a\nb");
        let lines = read_lines(&p).expect("read_lines should succeed");
        assert_eq!(lines, vec!["a".to_string(), "b".to_string()], "the last line should be read even without a newline after it");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn file_size_counts_bytes() {
        let p = temp_file("size", "caf\u{e9}\n");
        assert_eq!(file_size(&p).expect("file_size should succeed"), 6, "caf + a 2-byte accented e + newline is 6 bytes");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn a_missing_file_is_not_found() {
        let p = std::env::temp_dir().join("academy_p1_15b_this_file_does_not_exist.txt");
        let err = read_lines(&p).expect_err("read_lines of a missing file should return Err");
        assert_eq!(err.kind(), std::io::ErrorKind::NotFound, "the error kind should be NotFound");
        let err = file_size(&p).expect_err("file_size of a missing file should return Err");
        assert_eq!(err.kind(), std::io::ErrorKind::NotFound, "the error kind should be NotFound");
    }
`,
      solution: rs`
use std::fs::File;
use std::io::{self, BufRead, BufReader};
use std::path::Path;

// Every line of the file, without the trailing newline.
fn read_lines(path: &Path) -> io::Result<Vec<String>> {
    let reader = BufReader::new(File::open(path)?);
    let mut lines = Vec::new();
    for line in reader.lines() {
        lines.push(line?);
    }
    Ok(lines)
}

// The size of the file in bytes, from its metadata (do not read the file).
fn file_size(path: &Path) -> io::Result<u64> {
    Ok(std::fs::metadata(path)?.len())
}

fn main() -> io::Result<()> {
    let path = std::env::temp_dir().join("p1_15b_users.txt");
    std::fs::write(&path, "1,alice\n2,bob\n3,carol\n")?;
    for line in read_lines(&path)? {
        println!("line: {line}");
    }
    println!("{} bytes", file_size(&path)?);
    match read_lines(Path::new("/no/such/file")) {
        Ok(_) => println!("unexpected"),
        Err(e) => println!("error: {e} (kind {:?})", e.kind()),
    }
    Ok(())
}
`,
      hints: [
        '`File::open(path)?` opens for reading. If the file is missing, the `?` returns the `NotFound` error to the caller, which is what the test wants.',
        'Wrap the file in `BufReader::new(...)`. `reader.lines()` is an iterator of `io::Result<String>`, one per line, with the newline already removed.',
        'Each item can fail (for example invalid UTF-8), so unwrap it with `?` inside the loop: `lines.push(line?);`. (A shortcut you may meet later: `reader.lines().collect()` can collect into an `io::Result<Vec<String>>` directly.)',
        '`std::fs::metadata(path)?` asks the OS for the file\'s information with one `stat` syscall, without reading the content. `.len()` on it is the size in bytes.',
        { code: rs`
fn read_lines(path: &Path) -> io::Result<Vec<String>> {
    let reader = BufReader::new(File::open(path)?);
    let mut lines = Vec::new();
    for line in reader.lines() {
        // push the line, passing any error up
    }
    Ok(lines)
}` },
      ],
      after: [
        '`file_size` did not read any of the content, because the size is stored in the file\'s metadata (its inode). minipg will use the file size to know how many pages a table has.',
      ],
    },
    {
      type: 'task', id: 't-append', kind: 'build', title: 'Append and flush',
      file: 'p1_15c_append.rs',
      blocks: [
        'A log only grows. You add to the end and never rewrite the start. That is how Postgres\' WAL works. Write two functions:',
        { list: [
          '`append_line` adds one line and makes it durable with `sync_all()` before returning. This is the slow, safe "commit" path.',
          '`append_batch` adds many lines through one `BufWriter`, flushes once and syncs once. Databases make many commits cheap this way, by grouping them and paying for one fsync.',
        ] },
        'Both create the file if it does not exist. Open the file with `OpenOptions`, because `File::create` would erase it.',
      ],
      newHere: [
        { name: '`use std::fs::{File, OpenOptions};`', what: 'This line imports `File` and `OpenOptions` from the module `std::fs`.' },
        { name: '`-> io::Result<File>`', what: '`open_for_append` gives back the opened `File` itself, or an error.' },
        { name: '`io::Result<()>`', what: '`io::Result<()>` carries nothing on success, only "it worked". On failure it carries an `io::Error`.' },
        { name: '`OpenOptions`', what: '`OpenOptions` lets you say exactly how to open a file, as the hints show. You start with `OpenOptions::new()`, switch options on, then call `.open(path)`.' },
        { name: '`f.sync_all()`', what: '`f.sync_all()` calls `fsync` and waits until the file\'s data is on the disk, as in the read section.' },
        { name: '`w.get_ref()`', what: '`w.get_ref()` gives a `&File`, a reference to the file inside a `BufWriter`.' },
        { name: '`.unwrap()` in the tests', what: '`.unwrap()` opens an `Ok` and panics on `Err`. In a test, a panic is a failure, which is what you want there.' },
        { name: '`drop(open_for_append(&p).expect(...))` in the tests', what: 'This line opens the file and closes it at once. It checks that opening alone does not change the file.' },
      ],
      why: [
        { name: '`OpenOptions::new().append(true).create(true).open(path)`',
          what: 'Each call switches one option on and hands the options back, so the calls chain. `.open` makes the `open` syscall with those flags.',
          why: '`File::create` always cuts the file to zero length, which would erase the log. `OpenOptions` lets us ask for "add at the end, create if missing" instead. The last call already returns an `io::Result<File>`, so the function needs no `?` or `Ok`.' },
        { name: 'The file opens in append mode',
          what: 'With `append(true)`, the kernel moves to the end of the file before every write.',
          why: 'Even if another program adds to the same file, each write still lands at the end. This matches a log, which only grows.' },
        { name: '`f.write_all(format!("{line}\\n").as_bytes())?`',
          what: 'The line gets its newline first and is written with one call.',
          why: 'A `File` has no buffer, so every `write_all` is a syscall. One call per line halves the syscalls, and the line reaches the kernel together with its newline.' },
        { name: '`f.sync_all()` as the last line',
          what: '`sync_all` waits for the data to reach the disk. It returns an `io::Result<()>`, which becomes the function\'s return value.',
          why: 'This is the slow, safe commit. When `append_line` returns `Ok`, the line survives a power cut. No `?` is needed, because the function returns the same type.' },
        { name: 'No `BufWriter` in `append_line`',
          what: '`append_line` writes to the `File` directly.',
          why: 'It makes one write. A buffer only helps when it gathers many small writes into one.' },
        { name: '`BufWriter`, `writeln!`, one `flush`, one `sync_all` in `append_batch`',
          what: 'The lines collect in the buffer. `flush` sends them to the OS, and `sync_all` waits for the disk once.',
          why: 'One `fsync` for the whole batch is far cheaper than one per line. Databases group commits this way.' },
        { name: '`w.get_ref().sync_all()`',
          what: '`sync_all` is a method on `File`. `get_ref` reaches the `File` inside the `BufWriter`. `sync_all` only needs a `&File`.',
          why: 'Another choice is `w.into_inner()?`, which flushes, takes the `File` back out of the writer, and then you call `sync_all` on it. We use `get_ref` after an explicit `flush` so each step shows.' },
      ],
      starter: rs`
use std::fs::{File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::Path;

// Open the file for appending, creating it if it is missing.
fn open_for_append(path: &Path) -> io::Result<File> {
    todo!()
}

// Add one line (plus "\n") at the end, then make it durable with sync_all.
fn append_line(path: &Path, line: &str) -> io::Result<()> {
    todo!()
}

// Add many lines through one BufWriter. Flush once, then sync once.
fn append_batch(path: &Path, lines: &[&str]) -> io::Result<()> {
    todo!()
}

fn main() -> io::Result<()> {
    let path = std::env::temp_dir().join("p1_15c_wal.log");
    let _ = std::fs::remove_file(&path);
    append_line(&path, "BEGIN")?;
    append_batch(&path, &["INSERT 1", "INSERT 2", "INSERT 3"])?;
    append_line(&path, "COMMIT")?;
    print!("{}", std::fs::read_to_string(&path)?);
    Ok(())
}
`,
      tests: rs`
    use std::path::PathBuf;

    fn temp_path(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("academy_p1_15c_{}_{}.log", std::process::id(), name));
        let _ = std::fs::remove_file(&p);
        p
    }

    #[test]
    fn append_line_creates_a_missing_file() {
        let p = temp_path("create");
        append_line(&p, "first").expect("append_line should create the file");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "first\n", "the new file should hold the line and a newline");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn append_line_keeps_what_was_there() {
        let p = temp_path("keep");
        std::fs::write(&p, "old\n").unwrap();
        append_line(&p, "new").expect("append_line should succeed");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "old\nnew\n", "append_line should add at the end, not replace the file");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn appends_happen_in_order() {
        let p = temp_path("order");
        append_line(&p, "BEGIN").unwrap();
        append_batch(&p, &["a", "b"]).expect("append_batch should succeed");
        append_line(&p, "COMMIT").unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "BEGIN\na\nb\nCOMMIT\n", "lines should appear in the order they were appended");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn append_batch_creates_a_missing_file() {
        let p = temp_path("batch");
        append_batch(&p, &["x", "y", "z"]).expect("append_batch should create the file");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "x\ny\nz\n", "the batch should be written, one line each");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn open_for_append_does_not_truncate() {
        let p = temp_path("notrunc");
        std::fs::write(&p, "keep me\n").unwrap();
        drop(open_for_append(&p).expect("open_for_append should succeed"));
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "keep me\n", "just opening for append should not change the file");
        let _ = std::fs::remove_file(&p);
    }
`,
      solution: rs`
use std::fs::{File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::Path;

// Open the file for appending, creating it if it is missing.
fn open_for_append(path: &Path) -> io::Result<File> {
    OpenOptions::new().append(true).create(true).open(path)
}

// Add one line (plus "\n") at the end, then make it durable with sync_all.
fn append_line(path: &Path, line: &str) -> io::Result<()> {
    let mut f = open_for_append(path)?;
    f.write_all(format!("{line}\n").as_bytes())?;
    f.sync_all()
}

// Add many lines through one BufWriter. Flush once, then sync once.
fn append_batch(path: &Path, lines: &[&str]) -> io::Result<()> {
    let mut w = BufWriter::new(open_for_append(path)?);
    for line in lines {
        writeln!(w, "{line}")?;
    }
    w.flush()?;
    w.get_ref().sync_all()
}

fn main() -> io::Result<()> {
    let path = std::env::temp_dir().join("p1_15c_wal.log");
    let _ = std::fs::remove_file(&path);
    append_line(&path, "BEGIN")?;
    append_batch(&path, &["INSERT 1", "INSERT 2", "INSERT 3"])?;
    append_line(&path, "COMMIT")?;
    print!("{}", std::fs::read_to_string(&path)?);
    Ok(())
}
`,
      hints: [
        '`OpenOptions::new()` starts with every option off. Turn on the ones you need with chained calls, then `.open(path)`. `.append(true)` makes every write go to the end, and `.create(true)` makes the file if it is missing.',
        'In `append_line`, build the whole line with its newline first (`format!("{line}\\n")`) and write it with one `write_all`. Then `f.sync_all()` returns an `io::Result<()>`, which is what the function returns.',
        'In `append_batch`, wrap the opened file in a `BufWriter` and `writeln!` each line. Then call `flush()`. Without it, the bytes are still in your buffer and `sync_all` would sync nothing.',
        'To call `sync_all` you need the `File` inside the `BufWriter`. `w.get_ref()` gives you a reference to it.',
        { code: rs`
fn append_batch(path: &Path, lines: &[&str]) -> io::Result<()> {
    let mut w = BufWriter::new(open_for_append(path)?);
    for line in lines {
        writeln!(w, "{line}")?;
    }
    // 1. get the bytes out of your buffer
    // 2. make them durable
}` },
      ],
      after: [
        'Flush before you sync. Syncing first would push an empty page cache to disk while your lines still sat in the buffer. Postgres follows the same order at every `COMMIT`. It writes the WAL records, then `fsync`s the WAL file, then replies `COMMIT`.',
      ],
    },
    {
      type: 'recall', id: 'recall',
      questions: [
        { id: 'r-syscall', q: 'What is a system call, and what is a file descriptor?', a: 'A system call is a request from your program to the kernel (open, read, write, close, fsync), the only way to reach the disk. A file descriptor is the small integer the kernel gives back from `open` to name that open file in your process. 0, 1 and 2 are stdin, stdout and stderr.' },
        { id: 'r-layers', q: 'Draw the layers a write passes through on its way to the disk, and mark what `flush` and `sync_all` do.', draw: true, a: 'Your buffer (BufWriter, process memory) then the OS page cache (kernel memory) then the drive\'s write cache then the platter or flash. `flush` moves bytes from your buffer to the page cache with a `write` syscall. `sync_all` (fsync) pushes them all the way down and waits.' },
        { id: 'r-buf', q: 'Why use `BufWriter`, and what must you remember to do?', a: 'Each write syscall costs about a microsecond. A buffer gathers small writes into few big syscalls. Call `flush()` and handle its result, because drop flushes silently and loses errors.' },
        { id: 'r-crash', q: 'After `flush` but before `sync_all`: what survives a process crash, and what survives a power cut?', a: 'The data survives a process crash, because it is in the kernel\'s page cache. It can be lost in a power cut, because the page cache is RAM. Only after `sync_all` is it safe from both.' },
        { id: 'r-pg', q: 'When does Postgres call fsync, and why there?', a: 'At `COMMIT`, on the write-ahead log. Once the WAL record is on disk, the transaction can be replayed after a crash, so the commit is durable. Data pages can be written later.' },
      ],
    },
  ],
};
