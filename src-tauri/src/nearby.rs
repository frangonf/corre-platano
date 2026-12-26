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
/// Keeps an unauthenticated connection from holding the listener for long.
const HANDSHAKE: Duration = Duration::from_secs(3);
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
    fn connect(
        stream: TcpStream,
        initiator: bool,
        key: &[u8; 32],
        limit: Duration,
    ) -> ResultOf<Self> {
        stream.set_read_timeout(Some(limit))?;
        stream.set_write_timeout(Some(limit))?;
        stream.set_nodelay(true)?;
        let mut wire = Socket {
            stream,
            until: Instant::now() + limit,
        };
        let noise = snow::Builder::new("Noise_NNpsk0_25519_ChaChaPoly_BLAKE2s".parse()?)
            .prologue(b"CorrePlatano originals and optional annotations v2")?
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
        wire.stream.set_read_timeout(Some(TIMEOUT))?;
        wire.stream.set_write_timeout(Some(TIMEOUT))?;
        wire.until = Instant::now() + Duration::from_secs(300);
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
    fn send_notes(&mut self, storage: &LibraryStorage) -> ResultOf<()> {
        for offer in note_offers(storage)? {
            let data = serde_json::to_vec(&offer)?;
            self.send(&(data.len() as u32).to_be_bytes())?;
            for part in data.chunks(CHUNK) {
                self.send(part)?
            }
        }
        self.send(b"done")
    }
    fn read_notes(&mut self, storage: &LibraryStorage) -> ResultOf<Vec<Review>> {
        let mut offers = vec![];
        let mut seen = std::collections::HashSet::new();
        loop {
            let field = self.read()?;
            if field == b"done" {
                return review_offers(storage, offers);
            }
            let size = u32::from_be_bytes(field.as_slice().try_into()?) as usize;
            if size == 0 || size > 61000 || seen.len() >= 100 {
                return Err("annotation limit".into());
            }
            let mut data = Vec::with_capacity(size);
            while data.len() < size {
                let part = self.read()?;
                if part.len() != (size - data.len()).min(CHUNK) {
                    return Err("invalid annotation chunk".into());
                }
                data.extend_from_slice(&part);
            }
            let offer: Offer = serde_json::from_slice(&data)?;
            let Offer {
                hash,
                ordinal,
                values,
            } = &offer;
            if hash.len() != 64
                || !hash.bytes().all(|c| c.is_ascii_hexdigit())
                || *ordinal < 0
                || values.rpe.is_some_and(|r| !(0..=10).contains(&r))
                || values
                    .note
                    .as_ref()
                    .is_some_and(|v| v.chars().count() > 10_000 || v.trim().is_empty())
                || !seen.insert((hash.clone(), *ordinal))
            {
                return Err("invalid annotation".into());
            }
            offers.push(offer);
        }
    }
    fn send_originals(&mut self, storage: &LibraryStorage) -> ResultOf<(usize, bool)> {
        let hashes = shareable_originals(storage)?;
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
        let known = known_originals(storage)?;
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
            if known.contains(hash) {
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
// Release the database before network waits so the journal stays usable.
fn note_offers(storage: &LibraryStorage) -> ResultOf<Vec<Offer>> {
    let db = storage.connection()?;
    let mut stmt = db.prepare(
        "SELECT s.original_sha256,s.session_ordinal,a.note,a.session_rpe
 FROM activities a JOIN source_sessions s ON a.selected_source_session_id=s.id
 WHERE a.library_status='active' AND a.duplicate_status='clear'
 AND (a.note IS NOT NULL OR a.session_rpe IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id=a.id)
 ORDER BY s.start_time_utc DESC,a.id LIMIT 100",
    )?;
    let offers = stmt
        .query_map([], |r| {
            Ok(Offer {
                hash: r.get(0)?,
                ordinal: r.get(1)?,
                values: Values {
                    note: r.get(2)?,
                    rpe: r.get(3)?,
                },
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(offers)
}
fn review_offers(storage: &LibraryStorage, offers: Vec<Offer>) -> ResultOf<Vec<Review>> {
    use rusqlite::OptionalExtension as _;
    let db = storage.connection()?;
    let mut find = db.prepare(
        "SELECT a.id,a.row_revision,s.local_date,s.sport,a.note,a.session_rpe
 FROM activities a JOIN source_sessions s ON a.selected_source_session_id=s.id
 WHERE a.library_status='active' AND a.duplicate_status='clear'
 AND s.original_sha256=?1 AND s.session_ordinal=?2
 AND NOT EXISTS(SELECT 1 FROM activity_removals r WHERE r.activity_id=a.id)",
    )?;
    let mut reviews = vec![];
    for Offer {
        hash,
        ordinal,
        values,
    } in offers
    {
        let row = find
            .query_row(rusqlite::params![hash, ordinal], |r| {
                let local = Values {
                    note: r.get(4)?,
                    rpe: r.get(5)?,
                };
                let proposed = Values {
                    note: values.note.or_else(|| local.note.clone()),
                    rpe: values.rpe.or(local.rpe),
                };
                Ok(Review {
                    activity_id: r.get(0)?,
                    revision: r.get(1)?,
                    day: r.get(2)?,
                    sport: r.get(3)?,
                    local,
                    proposed,
                })
            })
            .optional()?;
        if let Some(row) = row
            && row.proposed != row.local
        {
            reviews.push(row)
        }
    }
    Ok(reviews)
}
fn shareable_originals(storage: &LibraryStorage) -> ResultOf<Vec<String>> {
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
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(hashes)
}
fn known_originals(storage: &LibraryStorage) -> ResultOf<std::collections::HashSet<String>> {
    let db = storage.connection()?;
    let mut statement = db.prepare("SELECT sha256 FROM original_files")?;
    let hashes = statement
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(hashes)
}
struct Received {
    files: Vec<(String, Vec<u8>)>,
    more: bool,
}
#[derive(Debug, serde::Serialize, serde::Deserialize, PartialEq)]
struct Values {
    note: Option<String>,
    rpe: Option<i64>,
}
#[derive(serde::Serialize, serde::Deserialize)]
struct Offer {
    hash: String,
    ordinal: i64,
    values: Values,
}
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Review {
    activity_id: String,
    revision: i64,
    day: String,
    sport: String,
    local: Values,
    proposed: Values,
}
#[derive(Debug, serde::Serialize)]
pub struct Summary {
    annotations: bool,
    reviews: Vec<Review>,
    sent: usize,
    received: usize,
    more: bool,
}

fn sync(
    mut peer: Peer,
    client: bool,
    storage: &LibraryStorage,
    queue: &ImportQueue,
    annotations: bool,
) -> ResultOf<Summary> {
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
    peer.send(&[u8::from(annotations)])?;
    let shared = match peer.read()?.as_slice() {
        [0] => false,
        [1] => annotations,
        _ => return Err("invalid options".into()),
    };
    let reviews = if !shared {
        vec![]
    } else if client {
        peer.send_notes(storage)?;
        peer.read_notes(storage)?
    } else {
        let reviews = peer.read_notes(storage)?;
        peer.send_notes(storage)?;
        reviews
    };
    Ok(Summary {
        annotations: shared,
        reviews,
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
    annotations: bool,
) -> ResultOf<Summary> {
    let target = Zeroizing::new(target);
    if !host {
        let (addr, code) = target.trim().split_once('/').ok_or("missing code")?;
        let address: SocketAddrV4 = addr.parse()?;
        if !permitted(*address.ip()) || address.port() < 1024 {
            return Err("invalid peer".into());
        }
        let key = derive(code)?;
        let stream = TcpStream::connect_timeout(&address.into(), TIMEOUT)?;
        let peer = Peer::connect(stream, true, &key, TIMEOUT)?;
        return sync(peer, true, storage, queue, annotations);
    }
    let ip: Ipv4Addr = target.trim().parse()?;
    if !permitted(ip) {
        return Err("select a private network".into());
    }
    let server = TcpListener::bind((ip, 0))?;
    let mut bytes = Zeroizing::new([0u8; 16]);
    getrandom::fill(bytes.as_mut()).map_err(|_| "randomness unavailable")?;
    let code = Zeroizing::new(bytes.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let key = derive(&code)?;
    invitation.send(format!("{}/{}", server.local_addr()?, code.as_str()))?;
    let peer = await_peer(server, &key)?;
    sync(peer, false, storage, queue, annotations)
}

/// Waits for a peer that knows the invitation. Anything else on the network may
/// connect first, so a failed handshake must not use the invitation up.
fn await_peer(server: TcpListener, key: &[u8; 32]) -> ResultOf<Peer> {
    server.set_nonblocking(true)?;
    let start = Instant::now();
    while start.elapsed() < WAIT && !STOP.load(SeqCst) {
        match server.accept() {
            Ok((stream, addr)) => {
                if !matches!(addr.ip(),std::net::IpAddr::V4(v) if permitted(v)) {
                    continue;
                }
                stream.set_nonblocking(false)?;
                if let Ok(peer) = Peer::connect(stream, false, key, HANDSHAKE) {
                    return Ok(peer);
                }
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

// An invitation authorizes just the current library. Reject replacement during
// an exchange (including the wait for a peer) without locking SQLite.
pub(crate) fn begin_sync_or_restore() -> Result<impl Drop, String> {
    if ACTIVE.swap(true, SeqCst) {
        return Err("Finish the nearby exchange or restore first".into());
    }
    Ok(Running)
}

#[tauri::command]
pub async fn sync_nearby(
    app: tauri::AppHandle,
    library: tauri::State<'_, LibraryRuntime>,
    target: String,
    host: bool,
    invitation: tauri::ipc::Channel<String>,
    annotations: bool,
) -> Result<Summary, String> {
    let guard = begin_sync_or_restore()?;
    STOP.store(false, SeqCst);
    let storage = library.storage.clone();
    let queue = library.imports.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let outcome = run(target, host, invitation, &storage, &queue, annotations)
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
    fn exchange(
        a: LibraryStorage,
        b: &LibraryStorage,
        code: u8,
        share: bool,
    ) -> (bool, Option<Summary>) {
        let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let addr = server.local_addr().unwrap();
        let host = std::thread::spawn(move || {
            let (stream, _) = server.accept().unwrap();
            Peer::connect(stream, false, &[7; 32], TIMEOUT)
                .and_then(|peer| sync(peer, false, &a, &ImportQueue::new(a.clone()), share))
                .is_ok()
        });
        let stream = TcpStream::connect(addr).unwrap();
        let result = Peer::connect(stream, true, &[code; 32], TIMEOUT)
            .and_then(|peer| sync(peer, true, b, &ImportQueue::new(b.clone()), true))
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
    fn unauthenticated_connections_do_not_use_up_an_invitation() {
        let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let addr = server.local_addr().unwrap();
        let host = std::thread::spawn(move || await_peer(server, &[7; 32]).is_ok());
        drop(TcpStream::connect(addr).unwrap());
        let connect = |key| {
            Peer::connect(TcpStream::connect(addr).unwrap(), true, &[key; 32], TIMEOUT).is_ok()
        };
        assert!(!connect(8));
        // Holds the listener without sending anything.
        let _silent = TcpStream::connect(addr).unwrap();
        assert!(connect(7));
        assert!(host.join().unwrap());
    }
    #[test]
    fn waiting_for_a_peer_excludes_restore_without_holding_the_database() {
        let tmp = tempfile::tempdir().unwrap();
        let storage = LibraryStorage::open(tmp.path(), "UTC").unwrap();
        let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let addr = server.local_addr().unwrap();
        let host = std::thread::spawn({
            let storage = storage.clone();
            move || {
                let _guard = begin_sync_or_restore().unwrap();
                let peer = await_peer(server, &[7; 32]).unwrap();
                sync(
                    peer,
                    false,
                    &storage,
                    &ImportQueue::new(storage.clone()),
                    true,
                )
                .is_ok()
            }
        });
        let mut peer =
            Peer::connect(TcpStream::connect(addr).unwrap(), true, &[7; 32], TIMEOUT).unwrap();
        // The answer proves that the host is inside the exchange, waiting for more.
        peer.send(&[b'a'; 64]).unwrap();
        assert_eq!(peer.read().unwrap(), b"want");
        drop(storage.checkpoint_for_replacement().unwrap());
        assert!(begin_sync_or_restore().is_err());
        drop(peer);
        assert!(!host.join().unwrap());
        let _restore = begin_sync_or_restore().unwrap();
        assert!(begin_sync_or_restore().is_err());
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
        let failed = exchange(a.clone(), &b, 8, true);
        assert!(!failed.0 && failed.1.is_none());
        assert!(!a.has_original(&sha256(second.as_bytes())).unwrap());
        let row = a.list_activities().unwrap().remove(0);
        a.update_activity_annotations(&row.id, row.row_revision, Some("local"), Some(7))
            .unwrap();
        let (ok, result) = exchange(a.clone(), &b, 7, false);
        assert!(ok);
        let result = result.unwrap();
        assert_eq!((result.sent, result.received, result.more), (1, 1, false));
        assert!(a.has_original(&sha256(second.as_bytes())).unwrap());
        assert!(b.has_original(&sha256(first.as_bytes())).unwrap());
        assert!(!b.has_original(&sha256(hidden.as_bytes())).unwrap());
        assert!(!result.annotations && result.reviews.is_empty());
        let (_, again) = exchange(a.clone(), &b, 7, true);
        let again = again.unwrap();
        assert_eq!((again.sent, again.received), (0, 0));
        assert!(again.annotations);
        assert_eq!(again.reviews.len(), 1);
        let review = &again.reviews[0];
        assert_eq!(review.proposed.note.as_deref(), Some("local"));
        assert_eq!(review.proposed.rpe, Some(7));
        assert!(
            b.activity_detail(&review.activity_id)
                .unwrap()
                .unwrap()
                .activity
                .note
                .is_none()
        );
        b.update_activity_annotations(&review.activity_id, review.revision, Some("my own"), None)
            .unwrap();
        assert!(
            b.update_activity_annotations(
                &review.activity_id,
                review.revision,
                Some("local"),
                Some(7)
            )
            .is_err()
        );
        let item = b
            .activity_detail(&review.activity_id)
            .unwrap()
            .unwrap()
            .activity;
        b.update_activity_annotations(&item.id, item.row_revision, Some("local"), Some(7))
            .unwrap();
        assert!(exchange(a, &b, 7, true).1.unwrap().reviews.is_empty());
    }
}
