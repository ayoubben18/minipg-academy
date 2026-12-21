// The heap, part 3: watching a Vec grow. main is your playground.
fn main() {
    println!("from empty:    {:?}", growth_steps(100));
    println!("with capacity: {:?}", growth_steps_reserved(100));
}

// Push 0..n onto a Vec that starts empty.
// Return every new capacity, in order, each time it changes after a push.
fn growth_steps(n: u64) -> Vec<usize> {
    let mut v : Vec<u64> = Vec::new();
    let mut toReturn: Vec<usize> = Vec::new();
    let mut cap = v.capacity();
    for i in 0..n {
        v.push(i);
        if v.capacity() != cap {
            cap = v.capacity();
            toReturn.push(cap);
        }
    }
    toReturn
}

// Same, but start with Vec::with_capacity(n).
fn growth_steps_reserved(n: u64) -> Vec<usize> {
    let mut v : Vec<u64> = Vec::with_capacity(n as usize);
    let mut toReturn: Vec<usize> = Vec::new();
    let mut cap = v.capacity();
    for i in 0..n {
        v.push(i);
        if v.capacity() != cap {
            cap = v.capacity();
            toReturn.push(cap);
        }
    }
    toReturn
}
