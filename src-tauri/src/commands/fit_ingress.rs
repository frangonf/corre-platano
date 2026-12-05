use std::io::{self, Read as _};

pub(crate) const MAX_FIT_BYTES: usize = 32 * 1024 * 1024;

pub(crate) fn read_fit_reader(reader: &mut impl io::Read) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_FIT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_FIT_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "FIT file exceeds the configured input limit",
        ));
    }
    Ok(bytes)
}
