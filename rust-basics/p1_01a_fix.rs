// main is your playground: Run calls it.
fn main() {
    println!("RAM is {} times slower than L1 cache", slowdown(100, 1));
    println!("an SSD is {} times slower than RAM", slowdown(100_000, 100));
}

// How many times slower is slow_ns than fast_ns?
// slowdown(100, 1) is 100.
fn slowdown(slow_ns: u64, fast_ns: u64) -> u64 {
    slow_ns / fast_ns
}
