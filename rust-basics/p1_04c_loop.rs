fn main() {
    // the recursive versions are fine for small inputs
    println!("sum_to_rec(100) = {}", sum_to_rec(100));
    println!("fib_rec(20) = {}", fib_rec(20));

    println!("sum_to_loop(10_000_000) = {}", sum_to_loop(10_000_000));
    println!("fib_loop(90) = {}", fib_loop(90));
}

// 1 + 2 + ... + n, recursively. One frame per number: overflows for big n.
fn sum_to_rec(n: u64) -> u64 {
    if n == 0 { 0 } else { n + sum_to_rec(n - 1) }
}

// The nth Fibonacci number, recursively. About 2^n calls: hopeless for big n.
fn fib_rec(n: u32) -> u64 {
    if n < 2 { n as u64 } else { fib_rec(n - 1) + fib_rec(n - 2) }
}


// Same answer as sum_to_rec, with a loop.
fn sum_to_loop(n: u64) -> u64 {
    let mut sum = 0;
    for i in 1..=n {
        sum += i;
    }
    sum
}

// Same answer as fib_rec, with a loop.
fn fib_loop(n: u32) -> u64 {
    let mut prev = 0;
    let mut cur = 1;
    for _ in 0..n {
        let next = prev + cur;
        prev = cur;
        cur = next;
    }
    prev
}
