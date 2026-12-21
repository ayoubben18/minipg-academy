fn main() {
    println!("larger of 3 and 9: {}", larger(3, 9));
    println!("distance from 10 to 3: {}", distance(10, 3));
    println!("a 5000-byte file is size {}", size_class(5000));
}

// The larger of a and b.
fn larger(a: i64, b: i64) -> i64 {
    if a > b {a} else {b}
}

// How far apart a and b are, never negative.
fn distance(a: u64, b: u64) -> u64 {
    if a > b { a - b } else {
        b-a
    }
}

// 'S' below 1024 bytes, 'M' below 1_048_576, 'L' otherwise.
fn size_class(bytes: u64) -> char {
    if bytes < 1024 { 'S' } else if bytes <  1_048_576 { 'M' } else {
        'L'
    }
}
