// Change each i64 to the smallest integer type that fits.
type Byte = u8;     // one raw byte from a file
type Port = u16;     // 0 to 65 535
type Celsius = i8;  // -90 to 60
type RowCount = u64; // 0 to 10 billion

fn main() {
    let b: Byte = 200;
    let p: Port = 5432;
    let t: Celsius = -40;
    let rows: RowCount = 10_000_000_000;
    println!("byte {b}: {} bytes", std::mem::size_of::<Byte>());
    println!("port {p}: {} bytes", std::mem::size_of::<Port>());
    println!("temperature {t}: {} bytes", std::mem::size_of::<Celsius>());
    println!("rows {rows}: {} bytes", std::mem::size_of::<RowCount>());
}
