use age::{Decryptor, Encryptor, scrypt, secrecy::SecretString};
use std::io::{self, Read, Write};

// Both ends cap scrypt memory for mobile devices. Read the entire authenticated
// stream into private staging before opening the database or replacing files.
const COST: u8 = 16;
pub fn secret(value: String) -> Result<SecretString, String> {
    let valid = value.trim().chars().count() >= 12 && value.len() <= 1024;
    let pass = SecretString::from(value);
    if valid {
        Ok(pass)
    } else {
        Err("Invalid backup passphrase length".into())
    }
}
fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Could not verify encrypted backup",
    )
}
pub fn seal(mut input: impl Read, output: impl Write, pass: SecretString) -> io::Result<()> {
    let mut recipient = scrypt::Recipient::new(pass);
    recipient.set_work_factor(COST);
    let encryptor =
        Encryptor::with_recipients(std::iter::once(&recipient as _)).map_err(|_| invalid())?;
    let mut writer = encryptor.wrap_output(output)?;
    io::copy(&mut input, &mut writer)?;
    writer.finish()?.flush()
}
pub fn open(input: impl Read, pass: SecretString) -> io::Result<impl Read> {
    let decryptor = Decryptor::new(input).map_err(|_| invalid())?;
    let mut id = scrypt::Identity::new(pass);
    id.set_max_work_factor(COST);
    decryptor
        .decrypt(std::iter::once(&id as _))
        .map_err(|_| invalid())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_empty_and_short_secrets() {
        assert!(secret("            ".into()).is_err());
        assert!(secret("12345678901".into()).is_err());
        assert!(secret("a".repeat(1025)).is_err());
    }
    #[test]
    fn authenticated_stream_requires_complete_input_and_matching_secret() {
        let key = || secret("synthetic passphrase".into()).unwrap();
        let original = b"private library data".repeat(9000);
        let mut sealed = Vec::new();
        seal(&original[..], &mut sealed, key()).unwrap();
        assert!(!sealed.windows(7).any(|s| s == b"private"));
        let decode = |bytes: &[u8], pass| -> io::Result<Vec<u8>> {
            let mut out = vec![];
            open(bytes, pass)?.read_to_end(&mut out)?;
            Ok(out)
        };
        assert_eq!(decode(&sealed, key()).unwrap(), original);
        assert!(decode(&sealed, secret("a different passphrase".into()).unwrap()).is_err());
        assert!(decode(&sealed[..sealed.len() - 1], key()).is_err());
        sealed[70000] ^= 1;
        assert!(decode(&sealed, key()).is_err());
        assert!(decode(&original, key()).is_err());
    }
}
