use std::{
    fmt::Write as _,
    fs,
    io::{self, Read as _},
    path::PathBuf,
};

use sha2::{Digest, Sha256};

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RetainedOriginal {
    pub sha256: String,
    pub bytes: usize,
    pub storage_name: String,
    pub duplicate: bool,
}

pub struct OriginalStore {
    root: PathBuf,
    max_bytes: usize,
}

impl OriginalStore {
    pub fn new(root: impl Into<PathBuf>, max_bytes: usize) -> Self {
        Self {
            root: root.into(),
            max_bytes,
        }
    }

    pub fn retain_reader(&self, reader: &mut impl io::Read) -> io::Result<RetainedOriginal> {
        let mut bytes = Vec::new();
        reader
            .take(self.max_bytes as u64 + 1)
            .read_to_end(&mut bytes)?;
        self.retain(&bytes)
    }

    pub fn retain(&self, bytes: &[u8]) -> io::Result<RetainedOriginal> {
        if bytes.len() > self.max_bytes {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "FIT file exceeds the configured input limit",
            ));
        }

        if bytes.len() < 12 || !matches!(bytes[0], 12 | 14) || &bytes[8..12] != b".FIT" {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "selected content is not a FIT file",
            ));
        }
        let header_bytes = usize::from(bytes[0]);
        let data_bytes = u32::from_le_bytes(bytes[4..8].try_into().expect("four-byte FIT size"));
        let expected_bytes = header_bytes
            .checked_add(data_bytes as usize)
            .and_then(|length| length.checked_add(2));
        if expected_bytes != Some(bytes.len()) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "FIT file length does not match its header",
            ));
        }

        fs::create_dir_all(&self.root)?;

        let digest = Sha256::digest(bytes);
        let mut sha256 = String::with_capacity(digest.len() * 2);
        for byte in digest {
            write!(&mut sha256, "{byte:02x}").expect("writing to a string cannot fail");
        }
        let storage_name = format!("{sha256}.fit");
        let destination = self.root.join(&storage_name);
        let duplicate = destination.exists();

        if !duplicate {
            let temporary = self.root.join(format!(".{sha256}.tmp"));
            fs::write(&temporary, bytes)?;
            fs::rename(temporary, &destination)?;
        }

        Ok(RetainedOriginal {
            sha256,
            bytes: bytes.len(),
            storage_name,
            duplicate,
        })
    }
}
