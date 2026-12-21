fn main() {
    println!("2 to the 10 is {}", power(2, 10));
    println!("the digits of 8192 add up to {}", sum_digits(8192));
    println!("8192 halves {} times to reach 1", count_halvings(8192));
}

// base multiplied by itself exp times. power(x, 0) is 1.
fn power(base: u64, exp: u32) -> u64 {
    if exp == 0 { 1 } else { base * power(base, exp-1) }
}

// The sum of the decimal digits of n. sum_digits(8192) is 8 + 1 + 9 + 2 = 20.
fn sum_digits(n: u64) -> u64 {
    if n == 0 { 0 } else { n%10 + sum_digits(n/10) }
}

// How many times can you halve n (rounding down) before it is 1 or less?
fn count_halvings(n: u64) -> u32 {
    if n > 1 { 0 } else { 1 + count_halvings(n/2) }
}
