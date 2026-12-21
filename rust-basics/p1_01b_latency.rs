
fn main() {
    println!("{}", describe("register", 0));
    println!("{}", describe("L1 cache", 1));
    println!("{}", describe("RAM", 100));
    println!("{}", describe("SSD", 100_000));
    println!("{}", describe("hard disk", 10_000_000));
    println!("if 1 ns were 1 s, a hard disk read would take {} hours", as_human_hours(10_000_000));
}

// One line of the table, like "RAM: 100 ns".
fn describe(name: &str, ns: u64) -> String {
    format!("{name}: {ns} ns")
}

// If 1 ns lasted 1 second, how many whole hours is ns?
// There are 3600 seconds in an hour. Round down.
fn as_human_hours(ns: u64) -> u64 {
    ns / 3600
}
