// The heap, part 1: building Strings. main is your playground.
fn main() {
    let g = greeting("minipg");
    println!("{g} (len {}, capacity {})", g.len(), g.capacity());
    println!("{}", repeat_char('=', 10));
    let room = empty_with_room(100);
    println!("len {}, capacity {}", room.len(), room.capacity());
}

// Return "Hello, " followed by name and "!".
fn greeting(name: &str) -> String {
    format!("Hello, {}!", name)
}

// Return a String made of c repeated n times.
fn repeat_char(c: char, n: usize) -> String {
    let mut x = String::with_capacity(n);
    for _ in 0..n {
        x.push(c);
    }
    x

}

// Return an empty String (length 0) with capacity of at least n bytes.
fn empty_with_room(n: usize) -> String {
    String::with_capacity(n)
}
