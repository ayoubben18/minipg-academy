fn main() {
    println!("{} rows of 100 bytes fit in a page", rows_per_page(8192, 100));
    println!("a 20000-byte file needs {} pages", pages_needed(20_000, 8192));
}

// How many whole rows of row_size bytes fit in one page?
fn rows_per_page(page_size: u32, row_size: u32) -> u32 {
    page_size/row_size
}

// How many pages does a file of this many bytes need? Round up.
fn pages_needed(bytes: u64, page_size: u64) -> u64 {
    let mut init = bytes / page_size;
    if bytes % page_size != 0 {init + 1} else {
        init
    }
    
}
