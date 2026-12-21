// The heap, part 2: building a Vec. main is your playground.
fn main() {
    let sq = squares(5);
    println!("{:?} len {} capacity {}", sq, sq.len(), sq.capacity());
    println!("{:?}", countdown(5));
}

// Return [1, 4, 9, ..., n*n].
fn squares(n: u32) -> Vec<u32> {
    let mut x : Vec<u32> = Vec::new();
    for i in 1..=n {
        x.push(i*i);
    }
    x
}

// Return [n, n-1, ..., 1].
fn countdown(n: u32) -> Vec<u32> {
    let mut x : Vec<u32> = Vec::new();
    for i in 0..n {
        x.push(n-i);
    }
    x
}
