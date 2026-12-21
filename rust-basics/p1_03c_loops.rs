fn main() {
    println!("1 + ... + 100 = {}", sum_to(100));
    println!("8192 has {} digits", digits(8192));
    println!("first power of two >= 5000 is {}", first_power_of_two_at_least(5000));
}

// 1 + 2 + ... + n. Use for.
fn sum_to(n: u64) -> u64 {
    let mut sum = 0;
    for i in 1..=n{
        sum += i;
    }
    sum
}

// How many decimal digits n has. digits(0) is 1. Use while.
fn digits(n: u64) -> u32 {
    let mut temp = 1;
    let mut n_copy = n / 10;

    while n_copy > 0 {
        temp += 1;
        n_copy  /= 10
    }

    temp
}

// The smallest power of two (1, 2, 4, 8, ...) that is >= n. Use loop.
fn first_power_of_two_at_least(n: u64) -> u64 {
    let mut p = 1;
    loop {
        if p >= n {
            break p;
        }

        p *= 2;
    };
}
