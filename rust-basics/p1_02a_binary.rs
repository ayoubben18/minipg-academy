fn main() {
    println!("13 in binary is {}", to_binary(13));
    println!("242 in hex is {}", to_hex(242));
    println!("is bit 2 of 13 set? {}", bit_is_set(13, 2));
}

// The byte as exactly 8 binary digits, like "00001101".
fn to_binary(byte: u8) -> String {
    format!("{:08b}", byte)
}

// The byte as exactly 2 lower-case hex digits, like "0f" or "f2".
fn to_hex(byte: u8) -> String {
    format!("{:02x}", byte)
}

// Is bit number "bit" (0 is the rightmost) a 1?
fn bit_is_set(byte: u8, bit: u8) -> bool {
    (byte >> bit) & 1 == 1
}
