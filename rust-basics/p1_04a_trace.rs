// Trace this program by hand, then fill in the answers below.
fn main() {
    let result = ring_area(10, 4);
    println!("{result}");

    println!("deepest stack: {} frames", answer_deepest_stack());
    println!("times is called {} times", answer_times_calls());
    println!("frames as the second square starts: {}", answer_frames_at_second_square());
    println!("result: {}", answer_result());
}

fn ring_area(outer: u64, inner: u64) -> u64 {
    square(outer) - square(inner)
}

fn square(side: u64) -> u64 {
    times(side, side)
}

fn times(a: u64, b: u64) -> u64 {
    a * b
}

// At the deepest moment, how many frames are on the stack (count main)?
fn answer_deepest_stack() -> u32 {
    4
}

// How many times is times called in total?
fn answer_times_calls() -> u32 {
    2
}

// Just as square(inner) starts running, how many frames are on the stack?
fn answer_frames_at_second_square() -> u32 {
    3
}

// What does the program print first?
fn answer_result() -> u64 {
    84
}
