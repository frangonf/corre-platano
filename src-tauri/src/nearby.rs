use crate::{
    commands::fit_ingress::{MAX_FIT_BYTES, read_fit_reader},
    import::{
        fit::sha256,
        queue::{ImportJobStatus, ImportQueue},
    },
    library::LibraryRuntime,
    storage::{DatasetRevisionEvent, LibraryStorage},
};
use sha2::{Digest, Sha256};
use std::{
    io::{ErrorKind, Read, Write},
    net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::{Duration, Instant},
};
use tauri::Emitter as _;
use zeroize::Zeroizing;
type ResultOf<T> = Result<T, Box<dyn std::error::Error>>;
const CHUNK: usize = 48 * 1024;
const MAX_BATCH: usize = 64 * 1024 * 1024;
const MAX_FILES: usize = 128;
const MAX_CATALOG: usize = 50_000;
const WAIT: Duration = Duration::from_secs(120);
const TIMEOUT: Duration = Duration::from_secs(12);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

fn permitted(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_loopback()
}
fn derive(code: &str) -> ResultOf<Zeroizing<[u8; 32]>> {
    if code.len() != 32 || !code.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("invalid invitation".into());
    }
    Ok(Zeroizing::new(
        Sha256::digest(code.to_ascii_lowercase()).into(),
    ))
}
struct Socket {
    stream: TcpStream,
    until: Instant,
}
impl Socket {
    fn check(&self) -> ResultOf<()> {
        if STOP.load(SeqCst) || Instant::now() >= self.until {
            return Err("exchange stopped".into());
        }
        Ok(())
    }
    fn write(&mut self, bytes: &[u8]) -> ResultOf<()> {
        self.check()?;
        self.stream
            .write_all(&u16::try_from(bytes.len())?.to_be_bytes())?;
        self.stream.write_all(bytes)?;
        Ok(())
    }
    fn exact(&mut self, mut buf: &mut [u8]) -> ResultOf<()> {
        while !buf.is_empty() {
            self.check()?;
            let n = self.stream.read(buf)?;
            if n == 0 {
                return Err("closed".into());
            }
            buf = &mut buf[n..]
        }
        Ok(())
    }
    fn read(&mut self) -> ResultOf<Vec<u8>> {
        self.check()?;
        let mut header = [0; 2];
        self.exact(&mut header)?;
        let size = u16::from_be_bytes(header) as usize;
        if size == 0 || size > CHUNK + 128 {
            return Err("frame size".into());
        }
        let mut bytes = vec![0; size];
        self.exact(&mut bytes)?;
        Ok(bytes)
    }
}
struct Peer {
    wire: Socket,
    crypto: snow::TransportState,
}
impl Peer {
    fn connect(stream: TcpStream, initiator: bool, key: &[u8; 32]) -> ResultOf<Self> {
        stream.set_read_timeout(Some(TIMEOUT))?;
        stream.set_write_timeout(Some(TIMEOUT))?;
        stream.set_nodelay(true)?;
        let mut wire = Socket {
            stream,
            until: Instant::now() + Duration::from_secs(300),
        };
        let noise = snow::Builder::new("Noise_NNpsk0_25519_ChaChaPoly_BLAKE2s".parse()?)
            .prologue(b"CorrePlatano originals v1")?
            .psk(0, key)?;
        let mut exchange = if initiator {
            noise.build_initiator()?
        } else {
            noise.build_responder()?
        };
        let mut buf = [0; 256];
        for send in [initiator, !initiator] {
            if send {
                let n = exchange.write_message(&[], &mut buf)?;
                wire.write(&buf[..n])?
            } else if exchange.read_message(&wire.read()?, &mut buf)? != 0 {
                return Err("handshake payload".into());
            }
        }
        Ok(Self {
            wire,
            crypto: exchange.into_transport_mode()?,
        })
    }
    fn send(&mut self, bytes: &[u8]) -> ResultOf<()> {
        let mut frame = vec![0; bytes.len() + 16];
        let n = self.crypto.write_message(bytes, &mut frame)?;
        self.wire.write(&frame[..n])
    }
    fn read(&mut self) -> ResultOf<Vec<u8>> {
        let frame = self.wire.read()?;
        let mut data = vec![0; frame.len()];
        let n = self.crypto.read_message(&frame, &mut data)?;
        data.truncate(n);
        Ok(data)
    }
    fn send_originals(&mut self, storage: &LibraryStorage) -> ResultOf<(usize, bool)> {
        // Exclude files that would also disclose a removed or unselected session.
        let db = storage.connection()?;
        let mut statement = db.prepare(
            "SELECT s.original_sha256 FROM source_sessions s
 LEFT JOIN activities a ON a.selected_source_session_id=s.id AND a.library_status='active'
 LEFT JOIN activity_removals r ON r.activity_id=a.id
 GROUP BY s.original_sha256 HAVING COUNT(*)=COUNT(a.id) AND COUNT(r.activity_id)=0
 ORDER BY s.original_sha256 LIMIT 50001",
        )?;
        let hashes = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if hashes.len() > MAX_CATALOG {
            return Err("catalog limit".into());
        }
        let mut sent = 0;
        let mut total = 0;
        for hash in hashes {
            if hash.len() != 64 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
                return Err("invalid digest".into());
            }
            self.send(hash.as_bytes())?;
            match self.read()?.as_slice() {
                b"have" => continue,
                b"want" => {}
                _ => return Err("invalid request".into()),
            }
            let file = storage.originals_path().join(format!("{hash}.fit"));
            let data = read_fit_reader(&mut std::fs::File::open(file)?)?;
            if sha256(&data) != hash {
                return Err("original changed".into());
            }
            if sent >= MAX_FILES || total + data.len() > MAX_BATCH {
                self.send(b"more")?;
                return Ok((sent, true));
            }
            self.send(&(data.len() as u32).to_be_bytes())?;
            for part in data.chunks(CHUNK) {
                self.send(part)?
            }
            sent += 1;
            total += data.len();
        }
        self.send(b"done")?;
        Ok((sent, false))
    }
    fn receive(&mut self, storage: &LibraryStorage) -> ResultOf<Received> {
        let mut files = vec![];
        let mut total = 0;
        let db = storage.connection()?;
        let mut exists =
            db.prepare("SELECT EXISTS(SELECT 1 FROM original_files WHERE sha256=?1)")?;
        let mut seen = std::collections::HashSet::new();
        loop {
            let offer = self.read()?;
            if offer == b"done" {
                return Ok(Received { files, more: false });
            }
            let hash = std::str::from_utf8(&offer)?;
            if hash.len() != 64
                || !hash.bytes().all(|c| c.is_ascii_hexdigit())
                || !seen.insert(hash.to_owned())
                || seen.len() > MAX_CATALOG
            {
                return Err("invalid offer".into());
            }
            if exists.query_row([hash], |r| r.get::<_, bool>(0))? {
                self.send(b"have")?;
                continue;
            }
            self.send(b"want")?;
            let field = self.read()?;
            if field == b"more" {
                return Ok(Received { files, more: true });
            }
            let size = u32::from_be_bytes(field.as_slice().try_into()?) as usize;
            if size == 0
                || size > MAX_FIT_BYTES
                || files.len() >= MAX_FILES
                || total + size > MAX_BATCH
            {
                return Err("batch limit".into());
            }
            let mut data = Vec::with_capacity(size);
            while data.len() < size {
                let part = self.read()?;
                if part.len() != (size - data.len()).min(CHUNK) {
                    return Err("unexpected chunk".into());
                }
                data.extend_from_slice(&part)
            }
            if sha256(&data) != hash {
                return Err("checksum".into());
            }
            total += size;
            files.push((format!("{hash}.fit"), data))
        }
    }
}
struct Received {
    files: Vec<(String, Vec<u8>)>,
    more: bool,
}
#[derive(Debug, serde::Serialize)]
pub struct Summary {
    sent: usize,
    received: usize,
    more: bool,
}

fn sync(
    stream: TcpStream,
    client: bool,
    key: &[u8; 32],
    storage: &LibraryStorage,
    queue: &ImportQueue,
) -> ResultOf<Summary> {
    let mut peer = Peer::connect(stream, client, key)?;
    // The responder waits for the initiator's first authenticated transport
    // message before exposing any inventory. Replayed handshakes cannot read it.
    let ((sent, more), incoming) = if client {
        (peer.send_originals(storage)?, peer.receive(storage)?)
    } else {
        let incoming = peer.receive(storage)?;
        (peer.send_originals(storage)?, incoming)
    };
    peer.wire.check()?;
    let received = incoming.files.len();
    peer.wire
        .stream
        .set_read_timeout(Some(Duration::from_secs(90)))?;
    if received > 0 {
        let job = queue.enqueue_bytes(incoming.files)?;
        queue.run_job(job.id, |_| {})?;
        if queue
            .job(job.id)?
            .is_none_or(|j| j.status != ImportJobStatus::Completed)
        {
            return Err("import failed".into());
        }
    }
    peer.send(b"ok")?;
    if peer.read()? != b"ok" {
        return Err("peer did not complete".into());
    }
    Ok(Summary {
        sent,
        received,
        more: more || incoming.more,
    })
}

fn run(
    target: String,
    host: bool,
    invitation: tauri::ipc::Channel<String>,
    storage: &LibraryStorage,
    queue: &ImportQueue,
) -> ResultOf<Summary> {
    let _lease = storage.connection()?;
    let target = Zeroizing::new(target);
    if !host {
        let (addr, code) = target.trim().split_once('/').ok_or("missing code")?;
        let address: SocketAddrV4 = addr.parse()?;
        if !permitted(*address.ip()) || address.port() < 1024 {
            return Err("invalid peer".into());
        }
        let key = derive(code)?;
        let stream = TcpStream::connect_timeout(&address.into(), TIMEOUT)?;
        return sync(stream, true, &key, storage, queue);
    }
    let ip: Ipv4Addr = target.trim().parse()?;
    if !permitted(ip) {
        return Err("select a private network".into());
    }
    let server = TcpListener::bind((ip, 0))?;
    server.set_nonblocking(true)?;
    let mut bytes = Zeroizing::new([0u8; 16]);
    getrandom::fill(bytes.as_mut()).map_err(|_| "randomness unavailable")?;
    let code = Zeroizing::new(bytes.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let key = derive(&code)?;
    invitation.send(format!("{}/{}", server.local_addr()?, code.as_str()))?;
    let start = Instant::now();
    while start.elapsed() < WAIT && !STOP.load(SeqCst) {
        match server.accept() {
            Ok((stream, addr)) => {
                drop(server);
                if !matches!(addr.ip(),std::net::IpAddr::V4(v) if permitted(v)) {
                    return Err("private addresses only".into());
                }
                stream.set_nonblocking(false)?;
                return sync(stream, false, &key, storage, queue);
            }
            Err(err) if err.kind() == ErrorKind::WouldBlock => {
                std::thread::park_timeout(Duration::from_millis(100))
            }
            Err(err) => return Err(err.into()),
        }
    }
    Err("expired".into())
}
#[tauri::command]
pub fn stop_nearby() {
    STOP.store(true, SeqCst)
}
struct Running;
impl Drop for Running {
    fn drop(&mut self) {
        ACTIVE.store(false, SeqCst)
    }
}

#[tauri::command]
pub async fn sync_nearby(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    target: String,
    host: bool,
    invitation: tauri::ipc::Channel<String>,
) -> Result<Summary, String> {
    if ACTIVE.swap(true, SeqCst) {
        return Err("Sync in progress".into());
    }
    STOP.store(false, SeqCst);
    let storage = library.storage.clone();
    let queue = library.imports.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = Running;
        let outcome = run(target, host, invitation, &storage, &queue)
            .map_err(|_| "Could not finish nearby exchange".to_string());
        if let Ok(dataset_revision) = storage.dataset_revision() {
            let _ = app.emit(
                "library-dataset-changed",
                DatasetRevisionEvent { dataset_revision },
            );
        }
        outcome
    })
    .await
    .map_err(|_| "Exchange stopped".to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::service::FitImportService;
    fn exchange(a: LibraryStorage, b: &LibraryStorage, code: u8) -> (bool, Option<Summary>) {
        let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let addr = server.local_addr().unwrap();
        let host = std::thread::spawn(move || {
            let (stream, _) = server.accept().unwrap();
            sync(stream, false, &[7; 32], &a, &ImportQueue::new(a.clone())).is_ok()
        });
        let result = sync(
            TcpStream::connect(addr).unwrap(),
            true,
            &[code; 32],
            b,
            &ImportQueue::new(b.clone()),
        )
        .ok();
        (host.join().unwrap(), result)
    }
    #[test]
    fn rejects_public_endpoints_and_weak_invitations() {
        assert!(!permitted(Ipv4Addr::UNSPECIFIED));
        assert!(!permitted(Ipv4Addr::new(8, 8, 8, 8)));
        assert!(permitted(Ipv4Addr::new(192, 168, 0, 3)));
        assert!(derive("1234").is_err());
    }
    #[test]
    fn paired_workouts_sync_both_ways_and_retries_are_idempotent() {
        let tmp = tempfile::tempdir().unwrap();
        let a = LibraryStorage::open(&tmp.path().join("a"), "UTC").unwrap();
        let b = LibraryStorage::open(&tmp.path().join("b"), "UTC").unwrap();
        let make = |day| {
            format!(
                r#"<gpx><trk><type>walking</type><trkseg><trkpt lat="42" lon="-8"><time>2026-03-{day}T08:00:00Z</time></trkpt><trkpt lat="42.001" lon="-8"><time>2026-03-{day}T08:01:00Z</time></trkpt></trkseg></trk></gpx>"#
            )
        };
        let hidden = make(12);
        let removed = FitImportService::new(a.clone())
            .import_bytes("removed.gpx", hidden.as_bytes())
            .unwrap();
        a.remove_activity(&removed.activity_ids[0]).unwrap();
        let first = make(10);
        let second = make(11);
        FitImportService::new(a.clone())
            .import_bytes("a.gpx", first.as_bytes())
            .unwrap();
        FitImportService::new(b.clone())
            .import_bytes("b.gpx", second.as_bytes())
            .unwrap();
        let failed = exchange(a.clone(), &b, 8);
        assert!(!failed.0 && failed.1.is_none());
        assert!(!a.has_original(&sha256(second.as_bytes())).unwrap());
        let (ok, result) = exchange(a.clone(), &b, 7);
        assert!(ok);
        let result = result.unwrap();
        assert_eq!((result.sent, result.received, result.more), (1, 1, false));
        assert!(a.has_original(&sha256(second.as_bytes())).unwrap());
        assert!(b.has_original(&sha256(first.as_bytes())).unwrap());
        assert!(!b.has_original(&sha256(hidden.as_bytes())).unwrap());
        let (_, again) = exchange(a, &b, 7);
        let again = again.unwrap();
        assert_eq!((again.sent, again.received), (0, 0))
    }
}
