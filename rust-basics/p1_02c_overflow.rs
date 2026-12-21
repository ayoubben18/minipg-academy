fn main() {
    println!("{:?}", file_size(10, 8192));
    println!("{:?}", file_size(1_000_000, 8192));
    println!("{}", turn_up(250, 10));
    println!("{}", next_slot(255));
}

// pages * page_size, or None if the result does not fit in a u32.
fn file_size(pages: u32, page_size: u32) -> Option<u32> {
    pages.checked_mul(page_size)
}

// Turn the volume up by step, but never past 255.
fn turn_up(volume: u8, step: u8) -> u8 {
    volume.saturating_add(step)
}

// The slot after this one. After 255 comes 0.
fn next_slot(slot: u8) -> u8 {
    slot.wrapping_add(1)
}
