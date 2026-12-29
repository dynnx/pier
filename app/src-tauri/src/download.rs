use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{Manager, State};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

use crate::{tape, tv_disk};

pub struct DownloadState {
    tasks: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl DownloadState {
    pub fn new() -> Self {
        Self {
            tasks: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DownloadEvent {
    /// `path` when the file gets another name than the one asked for.
    Started {
        total: Option<u64>,
        resumed: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        path: Option<String>,
    },
    /// Nothing moves for now: "playing" or "network".
    Waiting {
        reason: &'static str,
    },
    /// A film that comes in pieces: how much of its length is here.
    Length {
        received: u64,
        seconds: f64,
        whole: f64,
    },
    Progress {
        received: u64,
        total: Option<u64>,
    },
    Done {
        received: u64,
    },
    Error {
        message: String,
    },
    Canceled {
        received: u64,
    },
}

enum DownloadEnd {
    Canceled(u64),
    Failed(String),
    /// The connection broke. What is on disk stays and the rest can follow.
    Broken(String),
    /// A video is being watched: let go of the network and the disk.
    Held,
    /// Not a file but a playlist of pieces.
    Playlist,
    /// The answer does not follow what is on disk. That stays, and the next try asks for the
    /// whole file and compares the two.
    Changed(String),
}

/// On a TV a download goes slowly, stands aside for what is being watched and
/// never fills the storage. Everywhere it tries again by itself.
const ON_TV: bool = cfg!(target_os = "android");
const RETRY_AFTER: [u64; 8] = [2, 4, 8, 15, 30, 60, 60, 60];
const STALLED: Duration = Duration::from_secs(45);

struct Patience {
    tv: bool,
    connect: Duration,
    stalled: Duration,
    /// The built-in torrent engine may wait for someone to share for as long as it takes.
    torrents_wait: bool,
    /// How long one second of `RETRY_AFTER` lasts, so that a test need not wait minutes.
    second: Duration,
}

const PATIENCE: Patience = Patience {
    tv: ON_TV,
    connect: Duration::from_secs(20),
    stalled: STALLED,
    torrents_wait: !ON_TV,
    second: Duration::from_secs(1),
};

/// What a server says about a file, to see that the rest comes from the same one.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Facts {
    total: Option<u64>,
    etag: Option<String>,
    modified: Option<String>,
}

impl Facts {
    fn of(resp: &reqwest::Response, total: Option<u64>) -> Self {
        let text = |name| {
            let value = resp.headers().get(name)?.to_str().ok()?;
            Some(value.to_string())
        };
        Self {
            total,
            etag: text(reqwest::header::ETAG),
            modified: text(reqwest::header::LAST_MODIFIED),
        }
    }

    fn differ(&self, other: &Self) -> bool {
        fn apart<T: PartialEq>(a: &Option<T>, b: &Option<T>) -> bool {
            a.is_some() && b.is_some() && a != b
        }
        apart(&self.total, &other.total)
            || apart(&self.etag, &other.etag)
            || apart(&self.modified, &other.modified)
    }
}

/// The facts about every part on disk, so that they outlive the app. Nothing here is a link.
#[derive(Clone, Serialize, Deserialize)]
struct Noted {
    /// Other servers name the same file differently, so the names only count for this link.
    link: u64,
    facts: Facts,
}

static NOTES: Mutex<()> = Mutex::new(());

fn read_notes(file: &Path) -> HashMap<String, Noted> {
    std::fs::read(file)
        .ok()
        .and_then(|text| serde_json::from_slice(&text).ok())
        .unwrap_or_default()
}

fn note(file: &Path, part: &str, noted: Option<Noted>) {
    let _one = NOTES.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let mut notes = read_notes(file);
    notes.retain(|part, _| Path::new(part).exists());
    match noted {
        Some(noted) => notes.insert(part.to_string(), noted),
        None => notes.remove(part),
    };
    let next = file.with_extension("new");
    let saved = serde_json::to_vec(&notes)
        .map_err(std::io::Error::from)
        .and_then(|text| std::fs::write(&next, text))
        .and_then(|()| std::fs::rename(&next, file));
    if let Err(e) = saved {
        eprintln!("[harbor::download] could not note the file: {e}");
    }
}

/// The link without its query, where only the key changes.
fn link_mark(url: &str) -> u64 {
    let mut mark = DefaultHasher::new();
    url.split(['?', '#']).next().hash(&mut mark);
    mark.finish()
}

fn recall(file: Option<&Path>, part: &str, url: &str) -> Facts {
    let Some(noted) = file.and_then(|file| read_notes(file).remove(part)) else {
        return Facts::default();
    };
    if noted.link == link_mark(url) {
        noted.facts
    } else {
        Facts {
            total: noted.facts.total,
            ..Facts::default()
        }
    }
}

/// This much of the end of what is on disk is asked for again with every rest, and compared: names
/// and sizes alone don't prove that the rest comes from the same file.
const OVERLAP: u64 = 256 * 1024;
/// A server that never sends that much at a time is asked for less of it, but not for less than this.
const LEAST_OVERLAP: u64 = 16 * 1024;

/// An answer of which less than one part in this many is new gets nowhere: a server whose portions
/// are a byte longer than what is compared would send the film a byte at a time.
const WORTH_IT: u64 = 8;

/// What the tries of one download learn from each other.
struct Known {
    facts: Facts,
    overlap: u64,
    /// How much the last answer held, and whether enough of that was new.
    came: u64,
    passed: bool,
    /// How many answers in a row brought next to nothing new.
    fell_short: u32,
    /// A rest that never says how long the file is brought nothing new. The next try asks from
    /// where the part ends: only a server with nothing behind that place has sent it all.
    ask_beyond: bool,
    /// Where an empty answer came although the film says that it goes on.
    empty_at: Option<u64>,
    /// The next try asks from the first byte and compares that with what is on disk.
    ask_whole: bool,
    /// The server refuses every rest, so each try has to ask for the whole file.
    no_rests: bool,
    /// What was on disk turned out to be another file and had to go. That happens once.
    thrown: bool,
    /// And then it was another file again.
    changes_on: bool,
}

impl Known {
    fn new(facts: Facts) -> Self {
        Self {
            facts,
            overlap: OVERLAP,
            came: 0,
            passed: true,
            fell_short: 0,
            ask_beyond: false,
            empty_at: None,
            ask_whole: false,
            no_rests: false,
            thrown: false,
            changes_on: false,
        }
    }

    /// How much to compare this time, after what the last answer held.
    fn next_overlap(&mut self) -> u64 {
        let came = std::mem::take(&mut self.came);
        if self.passed {
            self.fell_short = 0;
            if came >= 2 * OVERLAP {
                self.overlap = OVERLAP;
            }
        } else if came > 0 {
            // Once may be chance.
            self.fell_short += 1;
            if self.fell_short > 1 {
                self.overlap = (came / 2).clamp(LEAST_OVERLAP, OVERLAP);
            }
        }
        self.passed = true;
        self.overlap
    }
}

const ENDED_EARLY: &str = "the connection ended early";

const EMIT_INTERVAL_MS: u128 = 250;
const EMIT_BYTES: u64 = 4 * 1024 * 1024;
const MIN_VIDEO_BYTES: u64 = 512 * 1024;
const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

fn total_from_content_range(value: &str) -> Option<u64> {
    value
        .rsplit('/')
        .next()
        .and_then(|s| s.trim().parse::<u64>().ok())
}

/// How far a "bytes 500-999/1000" answer goes: here 1000.
fn end_from_content_range(value: &str) -> Option<u64> {
    let (_, rest) = value.trim().strip_prefix("bytes")?.split_once('-')?;
    let last: u64 = rest.split('/').next()?.trim().parse().ok()?;
    last.checked_add(1)
}

/// The first byte a "bytes 500-999/1000" answer holds.
fn start_from_content_range(value: &str) -> Option<u64> {
    let (from, _) = value.trim().strip_prefix("bytes")?.split_once('-')?;
    from.trim().parse().ok()
}

fn content_range(resp: &reqwest::Response) -> Option<&str> {
    resp.headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|h| h.to_str().ok())
}

#[tauri::command]
pub async fn download_start(
    app: tauri::AppHandle,
    state: State<'_, DownloadState>,
    id: String,
    url: String,
    dest: String,
    headers: Option<HashMap<String, String>>,
    on_event: Channel<DownloadEvent>,
    media_kind: Option<String>,
) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    state
        .tasks
        .lock()
        .unwrap()
        .insert(id.clone(), cancel.clone());

    let headers = headers.unwrap_or_default();
    let audio = media_kind.as_deref() == Some("audio");
    let notes = app.path().app_local_data_dir().ok();
    let notes = notes.map(|dir| dir.join("download-parts.json"));
    let outcome = run_patiently(
        &url,
        &dest,
        &headers,
        &cancel,
        &on_event,
        audio,
        &PATIENCE,
        notes.as_deref(),
    )
    .await;
    state.tasks.lock().unwrap().remove(&id);

    match outcome {
        Ok(()) => Ok(()),
        Err(DownloadEnd::Canceled(received)) => {
            let _ = on_event.send(DownloadEvent::Canceled { received });
            Ok(())
        }
        Err(DownloadEnd::Held | DownloadEnd::Playlist) => Ok(()),
        Err(
            DownloadEnd::Failed(message)
            | DownloadEnd::Broken(message)
            | DownloadEnd::Changed(message),
        ) => {
            let _ = on_event.send(DownloadEvent::Error {
                message: message.clone(),
            });
            Err(message)
        }
    }
}

#[tauri::command]
pub fn download_cancel(state: State<'_, DownloadState>, id: String) {
    if let Some(flag) = state.tasks.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

async fn size_of(path: &str) -> u64 {
    tokio::fs::metadata(path).await.map_or(0, |m| m.len())
}

#[allow(clippy::too_many_arguments)]
async fn run_patiently(
    url: &str,
    dest: &str,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    audio: bool,
    patience: &Patience,
    notes: Option<&Path>,
) -> Result<(), DownloadEnd> {
    let part = format!("{dest}.part");
    let mut tries = 0;
    // Starting over counts by itself: what comes in after it is no progress that wipes it out.
    let mut restarts = 0;
    let mut furthest = u64::MAX;
    let mut got_some = false;
    let mut known = Known::new(recall(notes, &part, url));
    loop {
        if patience.tv && tv_disk::held() {
            let _ = on_event.send(DownloadEvent::Waiting { reason: "playing" });
            while tv_disk::held() {
                if cancel.load(Ordering::Relaxed) {
                    return Err(DownloadEnd::Canceled(size_of(&part).await));
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }
        let before = size_of(&part).await;
        furthest = furthest.min(before);
        got_some |= before > 0;
        let thrown = known.thrown;
        let end = run_download(
            url, dest, headers, cancel, on_event, audio, patience, notes, &mut known,
        )
        .await;
        let (message, over) = match end {
            Err(DownloadEnd::Held) => continue,
            Err(DownloadEnd::Playlist) => {
                return save_playlist(url, dest, headers, cancel, on_event).await
            }
            Err(DownloadEnd::Broken(message)) => (message, known.thrown && !thrown),
            Err(DownloadEnd::Changed(message)) => (message, true),
            other => return other,
        };
        let now = size_of(&part).await;
        // On a computer a source that never gave anything is told at once, so another can be picked.
        got_some |= now > 0;
        if !patience.tv && !got_some {
            return Err(DownloadEnd::Failed(message));
        }
        if over {
            furthest = now;
        } else if now > furthest {
            furthest = now;
            if known.passed {
                tries = 0;
            }
        }
        let count = if over { &mut restarts } else { &mut tries };
        let Some(wait) = RETRY_AFTER.get(*count).filter(|_| !known.changes_on) else {
            eprintln!("[harbor::download] gave up for now: {message}");
            return Err(DownloadEnd::Failed(if patience.tv {
                tape::record::OFFLINE.into()
            } else {
                message
            }));
        };
        *count += 1;
        let _ = on_event.send(DownloadEvent::Waiting { reason: "network" });
        tokio::select! {
            _ = wait_cancelled(cancel) => return Err(DownloadEnd::Canceled(size_of(&part).await)),
            _ = tokio::time::sleep(patience.second * *wait as u32) => {}
        }
    }
}

/// A film served as a playlist of pieces becomes one file and its own list.
async fn save_playlist(
    url: &str,
    dest: &str,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
) -> Result<(), DownloadEnd> {
    let main = std::path::Path::new(dest).with_extension("m3u8");
    let _ = on_event.send(DownloadEvent::Started {
        total: None,
        resumed: 0,
        path: Some(main.to_string_lossy().into_owned()),
    });
    let source = tape::record::Source {
        url: url.to_string(),
        headers: headers.clone(),
    };
    let received = std::sync::atomic::AtomicU64::new(0);
    let report = |p: tape::record::Progress| {
        received.store(p.bytes, Ordering::Relaxed);
        let _ = on_event.send(DownloadEvent::Length {
            received: p.bytes,
            seconds: p.seconds,
            whole: p.whole.unwrap_or(0.0),
        });
    };
    let mut tries = 0;
    loop {
        let before = received.load(Ordering::Relaxed);
        let end = tape::record::run(&source, &main, true, cancel, &report).await;
        let now = received.load(Ordering::Relaxed);
        if cancel.load(Ordering::Relaxed) {
            return Err(DownloadEnd::Canceled(now));
        }
        match end {
            Ok(()) => {
                let _ = on_event.send(DownloadEvent::Done { received: now });
                return Ok(());
            }
            Err(message) if message != tape::record::OFFLINE => {
                return Err(DownloadEnd::Failed(message))
            }
            Err(message) => {
                if now > before {
                    tries = 0;
                }
                let Some(wait) = RETRY_AFTER.get(tries) else {
                    return Err(DownloadEnd::Failed(message));
                };
                tries += 1;
                let _ = on_event.send(DownloadEvent::Waiting { reason: "network" });
                tokio::select! {
                    _ = wait_cancelled(cancel) => return Err(DownloadEnd::Canceled(now)),
                    _ = tokio::time::sleep(Duration::from_secs(*wait)) => {}
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_download(
    url: &str,
    dest: &str,
    headers: &HashMap<String, String>,
    cancel: &Arc<AtomicBool>,
    on_event: &Channel<DownloadEvent>,
    audio: bool,
    patience: &Patience,
    notes: Option<&Path>,
    known: &mut Known,
) -> Result<(), DownloadEnd> {
    let tv = patience.tv;
    let part = format!("{}.part", dest);

    if let Some(parent) = std::path::Path::new(dest).parent() {
        if !parent.as_os_str().is_empty() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| DownloadEnd::Failed(format!("create folder: {}", e)))?;
        }
    }

    let start_byte = match tokio::fs::metadata(&part).await {
        Ok(meta) => meta.len(),
        Err(_) => 0,
    };

    let mut client = reqwest::Client::builder()
        .user_agent(BROWSER_UA)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(patience.connect);
    if !(patience.torrents_wait && url.starts_with("http://127.0.0.1:")) {
        client = client.read_timeout(patience.stalled);
    }
    let client = client
        .build()
        .map_err(|e| DownloadEnd::Failed(format!("client: {}", e)))?;
    let has = |name: &str| headers.keys().any(|k| k.eq_ignore_ascii_case(name));
    let mut req = client.get(url);
    if !has("accept") {
        req = req.header(reqwest::header::ACCEPT, "*/*");
    }
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let beyond = std::mem::take(&mut known.ask_beyond) && start_byte > 0;
    let overlap = if beyond { 0 } else { known.next_overlap() };
    let asked = if known.ask_whole || known.no_rests {
        0
    } else {
        start_byte.saturating_sub(overlap)
    };
    if asked > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={}-", asked));
        // A changed file is then sent whole instead of its rest.
        let strong = |tag: &&String| !tag.starts_with("W/");
        if let Some(etag) = known.facts.etag.as_ref().filter(strong) {
            req = req.header(reqwest::header::IF_RANGE, etag.as_str());
        }
    } else if !has("range") {
        req = req.header(reqwest::header::RANGE, "bytes=0-");
    }
    eprintln!(
        "[harbor::download] GET {} resume-from={}",
        log_host(url),
        asked
    );
    let resp = tokio::select! {
        biased;
        _ = wait_cancelled(cancel) => return Err(DownloadEnd::Canceled(start_byte)),
        r = crate::http_redirect::send_for_video(&client, req, headers, url) =>
            r.map_err(|e| DownloadEnd::Broken(format!("request: {e}")))?,
    };
    let status = resp.status();
    eprintln!(
        "[harbor::download] status={} content-length={:?}",
        status.as_u16(),
        resp.content_length()
    );

    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && asked > 0 {
        let whole = content_range(&resp).and_then(total_from_content_range);
        if beyond && whole.unwrap_or(start_byte) == start_byte {
            return finish(&part, dest, start_byte, None, audio, notes, on_event).await;
        }
        // What was asked for is here already, so this never says that the file is complete.
        known.ask_whole = true;
        known.no_rests = whole.is_none();
        return Err(DownloadEnd::Changed("HTTP 416".into()));
    }
    if !status.is_success() {
        eprintln!(
            "[harbor::download] upstream rejected: HTTP {}",
            status.as_u16()
        );
        let message = format!("HTTP {}", status.as_u16());
        let passes = status.is_server_error() || matches!(status.as_u16(), 408 | 425 | 429);
        return Err(if passes {
            DownloadEnd::Broken(message)
        } else {
            DownloadEnd::Failed(message)
        });
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let declared = resp.content_length();
    eprintln!(
        "[harbor::download] content-type={} content-length={:?}",
        content_type, declared
    );
    if tv && !audio && (content_type.contains("mpegurl") || is_playlist(url)) {
        return Err(DownloadEnd::Playlist);
    }
    let partial = status == reqwest::StatusCode::PARTIAL_CONTENT;
    // Where this answer starts: a server may send more than the rest, or always the whole file.
    let from = if partial {
        content_range(&resp)
            .and_then(start_from_content_range)
            .unwrap_or(asked)
    } else {
        0
    };
    let non_video = content_type.starts_with("text/")
        || content_type.contains("html")
        || content_type.contains("json")
        || content_type.contains("xml");
    if beyond && !partial && !non_video && declared == Some(0) {
        // Asked for what follows, and that is nothing. The film may know better. When it is the
        // same again, it is taken as it is.
        if known.empty_at != Some(start_byte) && film_goes_on(&part).await {
            known.empty_at = Some(start_byte);
            return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
        }
        return finish(&part, dest, start_byte, None, audio, notes, on_event).await;
    }
    if non_video
        || (audio && (content_type.contains("mpegurl") || content_type.contains("dash+xml")))
        // The rest of a film may be small, the whole of it not.
        || declared
            .map(|n| from + n < if audio { 1024 } else { 65_536 })
            .unwrap_or(false)
    {
        let body = resp.text().await.unwrap_or_default();
        let snippet: String = body.chars().take(500).collect();
        eprintln!(
            "[harbor::download] NON-VIDEO response ({} bytes): {}",
            body.len(),
            snippet
        );
        return Err(DownloadEnd::Failed(format!(
            "source returned a {} page, not the video: {}",
            if content_type.is_empty() {
                "small"
            } else {
                content_type.as_str()
            },
            snippet.chars().take(160).collect::<String>()
        )));
    }

    let total = if partial {
        content_range(&resp).and_then(total_from_content_range)
    } else {
        declared
    };
    let facts = Facts::of(&resp, total);
    let other = known.facts.differ(&facts);
    // A rest that starts later than asked leaves less to compare, or nothing.
    if from > asked || (from > 0 && other) {
        known.ask_whole = true;
        return Err(DownloadEnd::Changed(ENDED_EARLY.into()));
    }
    // An answer may leave out what an earlier one said about the same file.
    let facts = if other || start_byte == 0 {
        facts
    } else {
        Facts {
            total: facts.total.or(known.facts.total),
            etag: facts.etag.or(known.facts.etag.clone()),
            modified: facts.modified.or(known.facts.modified.clone()),
        }
    };
    let total = facts.total;
    // Without a size, this answer still says how far it goes itself.
    let mut promised = total.or(declared.map(|rest| from + rest));
    if beyond && partial && promised.is_none() {
        // The bytes it names are there, also when the line drops before the first of them.
        promised = content_range(&resp).and_then(end_from_content_range);
    }
    // When such a server just closes the line, that may be the end or not. It can be asked
    // for more, if it knows how to send a rest.
    let has = |name, value: &str| {
        let found = resp.headers().get(name).and_then(|v| v.to_str().ok());
        found.is_some_and(|v| v.to_ascii_lowercase().contains(value))
    };
    let open_end = total.is_none()
        && (partial
            || resp.version() < reqwest::Version::HTTP_2
                && has(reqwest::header::ACCEPT_RANGES, "bytes")
                && !has(reqwest::header::TRANSFER_ENCODING, "chunked"));
    // Such an end is said, and not only a line that closes.
    let clear_end = resp.version() >= reqwest::Version::HTTP_2
        || has(reqwest::header::TRANSFER_ENCODING, "chunked");
    let learn = |known: &mut Known| {
        known.facts = facts.clone();
        known.ask_whole = false;
        if let Some(file) = notes {
            let link = link_mark(url);
            let facts = facts.clone();
            note(file, &part, Some(Noted { link, facts }));
        }
    };

    // Up to here the file is on disk. What the server sends of that again is compared, not
    // written, so a line that drops once more costs nothing.
    let mut kept = start_byte;
    let mut at = from;
    if tv {
        // Without a size there must at least be room for something.
        let place = Path::new(dest);
        let mut more = total.map_or(64 * 1024 * 1024, |t| t.saturating_sub(kept));
        if url.starts_with("http://127.0.0.1:") && !tv_disk::is_removable(place) {
            // A torrent keeps up to this much of the same film beside the copy.
            more += more.min(1536 * 1024 * 1024);
        }
        if let Some(why) = tv_disk::refuses(place, total.unwrap_or(0), more) {
            return Err(DownloadEnd::Failed(why.into()));
        }
    }
    let opened = |e: std::io::Error| DownloadEnd::Failed(format!("open: {}", e));
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(&part)
        .await
        .map_err(opened)?;
    file.seek(SeekFrom::Start(kept)).await.map_err(opened)?;
    let mut old = if at < kept {
        let mut old = tokio::fs::File::open(&part).await.map_err(opened)?;
        old.seek(SeekFrom::Start(at)).await.map_err(opened)?;
        Some(old)
    } else {
        if !beyond {
            learn(known);
        }
        None
    };
    let mut writer = tokio::io::BufWriter::with_capacity(1 << 20, file);

    let _ = on_event.send(DownloadEvent::Started {
        total,
        resumed: kept,
        path: None,
    });

    let mut stream = resp.bytes_stream();
    let mut last = Instant::now();
    let mut since: u64 = 0;
    let mut unsynced: u64 = 0;
    loop {
        // A server that cannot continue in the middle keeps its connection open
        // and waits; from any other the rest is asked for later.
        while tv && tv_disk::held() {
            if partial || cancel.load(Ordering::Relaxed) {
                let _ = writer.flush().await;
                return Err(DownloadEnd::Held);
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        let next = tokio::select! {
            biased;
            _ = wait_cancelled(cancel) => {
                let _ = writer.flush().await;
                return Err(DownloadEnd::Canceled(at.max(kept)));
            }
            n = stream.next() => n,
        };
        let Some(chunk) = next else { break };
        let bytes = match chunk {
            Ok(bytes) => bytes,
            Err(e) => {
                let _ = writer.flush().await;
                return Err(DownloadEnd::Broken(format!("stream: {}", e.without_url())));
            }
        };
        if tv {
            tokio::time::sleep(tv_disk::pace(bytes.len() as u64)).await;
        }
        let mut new = &bytes[..];
        if beyond && from == start_byte && !new.is_empty() {
            // There is more. Nothing in this answer can be compared, so it is not added.
            return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
        }
        if let Some(disk) = &mut old {
            let mut there = vec![0; bytes.len().min((kept - at) as usize)];
            disk.read_exact(&mut there).await.map_err(opened)?;
            let same = there.iter().zip(new).take_while(|(a, b)| a == b).count();
            at += same as u64;
            new = &new[same..];
            if same < there.len() {
                if known.thrown {
                    known.changes_on = true;
                    return Err(DownloadEnd::Changed(ENDED_EARLY.into()));
                }
                if from > 0 {
                    // What lies before this answer was not compared.
                    known.ask_whole = true;
                    return Err(DownloadEnd::Changed(ENDED_EARLY.into()));
                }
                // Really another file: only what both have in common stays.
                let file = writer.get_mut();
                file.set_len(at).await.map_err(opened)?;
                file.seek(SeekFrom::Start(at)).await.map_err(opened)?;
                kept = at;
                known.thrown = true;
            }
            if at == kept {
                old = None;
                learn(known);
            }
        }
        writer
            .write_all(new)
            .await
            .map_err(|e| DownloadEnd::Failed(tv_disk::write_problem(&e)))?;
        unsynced += bytes.len() as u64;
        if tv && unsynced >= tv_disk::SYNC_EVERY {
            unsynced = 0;
            let problem = |e: std::io::Error| DownloadEnd::Failed(tv_disk::write_problem(&e));
            writer.flush().await.map_err(problem)?;
            writer.get_ref().sync_data().await.map_err(problem)?;
            if !tv_disk::fits(std::path::Path::new(dest), tv_disk::SYNC_EVERY) {
                return Err(DownloadEnd::Failed(tv_disk::FULL.into()));
            }
        }
        at += new.len() as u64;
        known.came = at - from;
        known.passed = old.is_none() && (at - kept) * WORTH_IT >= known.came;
        since += bytes.len() as u64;
        // The page saves its list with every report, so a TV gets fewer of them.
        let often = if tv { 1000 } else { EMIT_INTERVAL_MS };
        if last.elapsed().as_millis() >= often || (!tv && since >= EMIT_BYTES) {
            let _ = on_event.send(DownloadEvent::Progress {
                received: at.max(kept),
                total,
            });
            last = Instant::now();
            since = 0;
        }
    }

    writer
        .flush()
        .await
        .map_err(|e| DownloadEnd::Failed(tv_disk::write_problem(&e)))?;
    if beyond && !partial && declared.is_none() && at == 0 {
        // The same empty answer as above, from a server that names no size. When only the line
        // closed, it has to happen twice.
        drop(writer);
        if known.empty_at != Some(start_byte) && (!clear_end || film_goes_on(&part).await) {
            known.empty_at = Some(start_byte);
            return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
        }
        return finish(&part, dest, start_byte, None, audio, notes, on_event).await;
    }
    // Less than was here already: either this file is shorter, or the line dropped.
    let shorter = old.is_some() && promised == Some(at) && !open_end;
    if shorter && from > 0 {
        // What lies before this answer was not compared.
        known.ask_whole = true;
        return Err(DownloadEnd::Changed(ENDED_EARLY.into()));
    }
    if shorter {
        writer.get_mut().set_len(at).await.map_err(opened)?;
    }
    drop(writer);
    let received = at;
    if promised.is_some_and(|expected| received < expected) || (old.is_some() && !shorter) {
        return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
    }
    // That may be the end or not, so the rest is asked for.
    if open_end && received > start_byte {
        return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
    }
    // A server that sends portions may just have sent as much as was compared, or always stops at
    // this place. Whether anything follows is only seen from there. One that then starts earlier
    // and ends here again has nothing more either.
    if open_end && partial && !beyond {
        known.ask_beyond = true;
        known.overlap = (known.came / 2).max(1);
        return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
    }
    // Here only the closed line says that this is all, and it closes the same way when it drops.
    // The film may know better. When it stops at the same place again, it is taken as it is.
    if !open_end && promised.is_none() && received > start_byte {
        if film_goes_on(&part).await {
            return Err(DownloadEnd::Broken(ENDED_EARLY.into()));
        }
    }
    if audio && total.is_some_and(|expected| expected != received) {
        return Err(DownloadEnd::Failed(
            "audio download was incomplete".to_string(),
        ));
    }
    finish(&part, dest, received, total, audio, notes, on_event).await
}

/// Whether the film says itself that there is more of it than what is on disk.
async fn film_goes_on(part: &str) -> bool {
    let film = PathBuf::from(part);
    tokio::task::spawn_blocking(move || crate::film_length::goes_on(&film))
        .await
        .unwrap_or(false)
}

/// The part is the whole film: it gets its real name.
async fn finish(
    part: &str,
    dest: &str,
    received: u64,
    total: Option<u64>,
    audio: bool,
    notes: Option<&Path>,
    on_event: &Channel<DownloadEvent>,
) -> Result<(), DownloadEnd> {
    if received < if audio { 1024 } else { MIN_VIDEO_BYTES } {
        eprintln!(
            "[harbor::download] refusing {} bytes (not a video file)",
            received
        );
        let _ = tokio::fs::remove_file(part).await;
        return Err(DownloadEnd::Failed(format!(
            "source returned only {} bytes, not the video (try a different source)",
            received
        )));
    }

    tokio::fs::rename(part, dest)
        .await
        .map_err(|e| DownloadEnd::Failed(format!("rename: {}", e)))?;
    if let Some(file) = notes {
        note(file, part, None);
    }

    eprintln!("[harbor::download] done {} bytes -> {}", received, dest);
    let _ = on_event.send(DownloadEvent::Progress { received, total });
    let _ = on_event.send(DownloadEvent::Done { received });
    Ok(())
}

fn is_playlist(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|u| u.path().to_ascii_lowercase().ends_with(".m3u8"))
}

async fn wait_cancelled(cancel: &Arc<AtomicBool>) {
    while !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

fn log_host(url: &str) -> String {
    match url.split_once("://") {
        Some((scheme, rest)) => format!("{}://{}/…", scheme, rest.split('/').next().unwrap_or("")),
        None => url.chars().take(48).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const QUICK: Patience = Patience {
        tv: false,
        connect: Duration::from_secs(5),
        stalled: Duration::from_millis(300),
        torrents_wait: false,
        second: Duration::from_millis(1),
    };

    /// What the pretend server does with one request, given where the asker wants to start.
    type Answer = Box<dyn Fn(u64) -> Reply + Send + Sync>;
    struct Reply {
        head: String,
        body: Vec<u8>,
        /// Says nothing more and keeps the line open.
        silent: bool,
    }

    fn film(seed: u8) -> Vec<u8> {
        (0..900_000u32).map(|i| (i % 251) as u8 ^ seed).collect()
    }

    fn part_of(film: &[u8], from: u64, send: usize, etag: &str) -> Reply {
        let rest = &film[from as usize..];
        let status = if from > 0 {
            "206 Partial Content"
        } else {
            "200 OK"
        };
        let mut head = format!(
            "HTTP/1.1 {status}\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\netag: {etag}\r\n",
            rest.len()
        );
        if from > 0 {
            head += &format!(
                "content-range: bytes {from}-{}/{}\r\n",
                film.len() - 1,
                film.len()
            );
        }
        Reply {
            head,
            body: rest[..send.min(rest.len())].to_vec(),
            silent: false,
        }
    }

    fn only(status: &str) -> Reply {
        let head = format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\n");
        Reply {
            head,
            body: Vec::new(),
            silent: false,
        }
    }

    /// Answers each request with the next one; the last one also answers all that follow.
    async fn serve(answers: Vec<Answer>) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/film.mp4", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let seen = asked.clone();
        tokio::spawn(async move {
            for turn in 0.. {
                let (mut line, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    let mut byte = [0];
                    if line.read(&mut byte).await.unwrap_or(0) == 0 {
                        break;
                    }
                    request.push(byte[0]);
                }
                let request = String::from_utf8_lossy(&request).to_lowercase();
                let from = request
                    .split("range: bytes=")
                    .nth(1)
                    .and_then(|r| r.split('-').next()?.parse().ok())
                    .unwrap_or(0);
                seen.lock().unwrap().push(request);
                let reply = answers[turn.min(answers.len() - 1)](from);
                tokio::spawn(async move {
                    let head = format!("{}connection: close\r\n\r\n", reply.head);
                    let _ = line.write_all(head.as_bytes()).await;
                    let _ = line.write_all(&reply.body).await;
                    let _ = line.flush().await;
                    if reply.silent {
                        std::future::pending::<()>().await;
                    }
                });
            }
        });
        (url, asked)
    }

    struct Place(std::path::PathBuf);
    impl Place {
        fn new(name: &str) -> Self {
            let base = std::env::var_os("HARBOR_TEST_ROOT")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(std::env::temp_dir);
            let dir = base.join(format!("harbor-download-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn dest(&self) -> String {
            self.0.join("film.mp4").to_string_lossy().into_owned()
        }
        fn part(&self) -> String {
            format!("{}.part", self.dest())
        }
        fn notes(&self) -> PathBuf {
            self.0.join("notes.json")
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    async fn download(
        url: &str,
        place: &Place,
        cancel: &Arc<AtomicBool>,
    ) -> Result<(), DownloadEnd> {
        let quiet = Channel::new(|_| Ok(()));
        let none = HashMap::new();
        run_patiently(
            url,
            &place.dest(),
            &none,
            cancel,
            &quiet,
            false,
            &QUICK,
            Some(&place.notes()),
        )
        .await
    }

    /// For a site called "localhost": Windows tries ::1 first and is refused only after 2 seconds.
    const LOCALHOST: Patience = Patience {
        stalled: Duration::from_secs(6),
        ..QUICK
    };

    const GIVES_UP: Duration = Duration::from_secs(20);

    async fn finishes(url: &str, place: &Place) -> Result<(), DownloadEnd> {
        let go = Arc::new(AtomicBool::new(false));
        tokio::time::timeout(GIVES_UP, download(url, place, &go))
            .await
            .expect("the download hangs")
    }

    #[tokio::test]
    async fn a_dropped_line_and_a_silent_server_do_not_end_a_download() {
        let place = Place::new("drops");
        let (url, asked) = serve(vec![
            Box::new(|from| part_of(&film(0), from, 360_000, "\"a\"")),
            Box::new(|from| Reply {
                silent: true,
                ..part_of(&film(0), from, OVERLAP as usize + 50_000, "\"a\"")
            }),
            Box::new(|_| only("503 Busy")),
            Box::new(|from| part_of(&film(0), from, usize::MAX, "\"a\"")),
        ])
        .await;
        assert!(finishes(&url, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 4);
        let from = |held: u64| format!("range: bytes={}-", held - OVERLAP);
        assert!(asked[1].contains(&from(360_000)) && asked[1].contains("if-range: \"a\""));
        assert!(asked[3].contains(&from(410_000)));
    }

    #[tokio::test]
    async fn the_token_stays_behind_when_the_file_is_on_another_site() {
        let headers: HashMap<String, String> = [
            ("Authorization", "Bearer made-up"),
            ("X-Made-Up", "made-up"),
            ("Referer", "http://page.example/watch?id=made-up"),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .into();
        // The second time the file there is another one, of the same size.
        let (there, second) = serve(vec![
            Box::new(|from| part_of(&film(0), from, 360_000, "\"a\"")),
            Box::new(|from| part_of(&film(9), from, usize::MAX, "\"b\"")),
        ])
        .await;
        // By another name: at home, another port of the same name is still the same site.
        let there = there.replace("127.0.0.1", "localhost");
        let (url, first) = serve(vec![Box::new(move |_| {
            only(&format!("302 Found\r\nlocation: {there}"))
        })])
        .await;
        let place = Place::new("elsewhere");
        let go = Arc::new(AtomicBool::new(false));
        let quiet = Channel::new(|_| Ok(()));
        let dest = place.dest();
        let run = run_patiently(&url, &dest, &headers, &go, &quiet, false, &LOCALHOST, None);
        assert!(tokio::time::timeout(GIVES_UP, run)
            .await
            .expect("hangs")
            .is_ok());
        assert!(
            std::fs::read(place.dest()).unwrap() == film(9),
            "never two files in one"
        );
        let first = first.lock().unwrap();
        assert!(first.iter().all(|asked| asked.contains("bearer made-up")));
        // Asked for again, so that it can be compared, also where the file is.
        let again = format!("range: bytes={}-", 360_000 - OVERLAP);
        let second = second.lock().unwrap();
        assert!(
            second.iter().all(|asked| !asked.contains("made-up")),
            "{second:?}"
        );
        assert!(second[0].contains("referer: http://page.example/\r\n"));
        assert!(first[1].contains(&again) && second[1].contains(&again));
        let allowed = [
            "get",
            "host",
            "accept",
            "accept-encoding",
            "user-agent",
            "range",
            "referer",
        ];
        for asked in second.iter() {
            for line in asked.lines().filter(|line| !line.is_empty()) {
                let name = line.split([':', ' ']).next().unwrap();
                assert!(allowed.contains(&name), "{line}");
            }
        }
    }

    #[tokio::test]
    async fn a_key_in_the_address_stays_behind_when_the_file_is_on_another_site() {
        let (there, second) =
            serve(vec![Box::new(|from| part_of(&film(0), from, usize::MAX, "\"a\""))]).await;
        // By another name: at home, another port of the same name is still the same site.
        let there = there.replace("127.0.0.1", "localhost");
        let (url, _) = serve(vec![Box::new(move |_| {
            only(&format!("302 Found\r\nlocation: {there}"))
        })])
        .await;
        let place = Place::new("keyed");
        let (url, dest, none) = (format!("{url}?key=made-up"), place.dest(), HashMap::new());
        let go = Arc::new(AtomicBool::new(false));
        let quiet = Channel::new(|_| Ok(()));
        let run = run_patiently(&url, &dest, &none, &go, &quiet, false, &LOCALHOST, None);
        assert!(tokio::time::timeout(GIVES_UP, run).await.expect("hangs").is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
        let second = second.lock().unwrap();
        assert!(!second.is_empty(), "the other site was never asked");
        assert!(second.iter().all(|asked| !asked.contains("made-up")), "{second:?}");
    }

    #[tokio::test]
    async fn a_part_that_is_no_part_of_this_file_starts_over() {
        // Longer than the file, shorter, and shorter with a server that names no size.
        for (name, held, size) in [
            ("longer", 1_000_000, "content-range: bytes */900000\r\n"),
            ("cut", 700_000, "content-range: bytes */900000\r\n"),
            ("unnamed", 700_000, ""),
        ] {
            let place = Place::new(name);
            std::fs::write(place.part(), vec![7u8; held]).unwrap();
            let (url, _) = serve(vec![
                Box::new(move |_| Reply {
                    head: format!("HTTP/1.1 416 No\r\ncontent-length: 0\r\n{size}"),
                    body: Vec::new(),
                    silent: false,
                }),
                Box::new(|from| part_of(&film(0), from, usize::MAX, "\"a\"")),
            ])
            .await;
            assert!(finishes(&url, &place).await.is_ok(), "{name}");
            assert!(std::fs::read(place.dest()).unwrap() == film(0), "{name}");
        }
    }

    #[tokio::test]
    async fn a_whole_part_is_finished_without_asking_for_it_again() {
        let place = Place::new("whole");
        std::fs::write(place.part(), film(0)).unwrap();
        let (url, asked) = serve(vec![Box::new(|from| {
            part_of(&film(0), from, usize::MAX, "\"a\"")
        })])
        .await;
        assert!(finishes(&url, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 1);
        assert!(asked[0].contains(&format!("range: bytes={}-", 900_000 - OVERLAP)));
    }

    #[tokio::test]
    async fn a_file_that_changes_halfway_is_not_put_together_from_two() {
        let place = Place::new("changed");
        let mut longer = film(9);
        longer.extend([1; 5000]);
        let (url, _) = serve(vec![
            Box::new(|from| part_of(&film(0), from, 400_000, "\"a\"")),
            Box::new(move |from| part_of(&longer, from, usize::MAX, "\"b\"")),
        ])
        .await;
        assert!(finishes(&url, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap()[..900_000] == film(9));
    }

    /// What became of it: the end, how much is on disk, how many requests it took.
    async fn ends(name: &str, answers: Vec<Answer>) -> (Result<(), DownloadEnd>, Place, usize) {
        let place = Place::new(name);
        let (url, asked) = serve(answers).await;
        let end = finishes(&url, &place).await;
        let count = asked.lock().unwrap().len();
        (end, place, count)
    }

    fn from_zero(film: &[u8], send: usize) -> Reply {
        Reply {
            head: format!(
                "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {0}\r\ncontent-range: bytes 0-{1}/{0}\r\n",
                film.len(),
                film.len() - 1
            ),
            body: film[..send.min(film.len())].to_vec(),
            silent: false,
        }
    }

    #[tokio::test]
    async fn starting_over_ends_and_keeps_what_is_here() {
        let cases: Vec<(&str, Answer)> = vec![
            (
                "416",
                Box::new(|from| match from {
                    0 => part_of(&film(0), 0, 400_000, "\"a\""),
                    _ => only("416 No"),
                }),
            ),
            ("zero", Box::new(|_| from_zero(&film(0), 400_000))),
            ("none", Box::new(|_| part_of(&film(0), 0, 400_000, "\"a\""))),
            (
                "elsewhere",
                Box::new(|from| match from {
                    0 => part_of(&film(0), 0, 400_000, "\"a\""),
                    _ => part_of(&film(0), 500_000, 100, "\"a\""),
                }),
            ),
        ];
        for (name, answer) in cases {
            let (end, place, count) = ends(name, vec![answer]).await;
            assert!(matches!(end, Err(DownloadEnd::Failed(_))), "{name}");
            assert!(count <= 1 + 2 * RETRY_AFTER.len() + 1, "{name}: {count}");
            assert!(
                std::fs::read(place.part()).unwrap() == film(0)[..400_000],
                "{name}"
            );
        }
    }

    #[tokio::test]
    async fn a_file_that_is_another_one_each_time_ends_too() {
        // Every answer is a different film and comes a little further than the last.
        let turn = std::sync::atomic::AtomicUsize::new(1);
        let answer: Answer = Box::new(move |_| {
            let turn = turn.fetch_add(1, Ordering::Relaxed);
            from_zero(&film(turn as u8), 100_000 + turn * 1000)
        });
        let (end, _, count) = ends("other", vec![answer]).await;
        assert!(matches!(end, Err(DownloadEnd::Failed(_))));
        assert!(count <= RETRY_AFTER.len() + 2, "{count}");
    }

    #[tokio::test]
    async fn a_server_that_never_answers_the_same_way_twice_ends_too() {
        // Another file, a part of another file, no such part, the start again, a wrong place: each
        // a little further than before, so that some of it looks like progress.
        let turn = std::sync::atomic::AtomicUsize::new(0);
        let answer: Answer = Box::new(move |from| {
            let turn = turn.fetch_add(1, Ordering::Relaxed);
            let film = film(turn as u8);
            let mark = format!("\"{turn}\"");
            let further = 100_000 + turn * 1000;
            let rest = (film.len() - from as usize).saturating_sub(1);
            match turn % 5 {
                0 => part_of(&film, 0, further, &mark),
                1 => part_of(&film, from, rest.min(1000), &mark),
                2 => only("416 No"),
                3 => from_zero(&film, further),
                _ => part_of(&film, 500_000, 100, &mark),
            }
        });
        let (end, _, count) = ends("never-the-same", vec![answer]).await;
        assert!(matches!(end, Err(DownloadEnd::Failed(_))));
        let most = (RETRY_AFTER.len() + 1) * (RETRY_AFTER.len() + 1);
        assert!(count <= most, "{count}");
    }

    #[tokio::test]
    async fn starting_over_waits_longer_each_time() {
        let place = Place::new("waits");
        let (url, _) = serve(vec![Box::new(|from| match from {
            0 => part_of(&film(0), 0, 400_000, "\"a\""),
            _ => part_of(&film(0), 500_000, 100, "\"a\""),
        })])
        .await;
        let none = HashMap::new();
        let quiet = Channel::new(|_| Ok(()));
        let go = Arc::new(AtomicBool::new(false));
        let slower = Patience {
            second: Duration::from_millis(5),
            ..QUICK
        };
        let dest = place.dest();
        let began = Instant::now();
        let run = run_patiently(&url, &dest, &none, &go, &quiet, false, &slower, None);
        let end = tokio::time::timeout(GIVES_UP, run).await.expect("hangs");
        assert!(matches!(end, Err(DownloadEnd::Failed(_))));
        let all: u64 = RETRY_AFTER.iter().sum();
        assert!(began.elapsed() >= Duration::from_millis(5) * all as u32);
    }

    #[tokio::test]
    async fn a_server_that_only_sends_the_whole_file_still_gets_there() {
        for (name, refuses) in [("whole-only", false), ("whole-416", true)] {
            let answer = |send: usize| -> Answer {
                Box::new(move |from| {
                    if refuses && from > 0 {
                        return only("416 No");
                    }
                    part_of(&film(0), 0, send, "\"a\"")
                })
            };
            let (end, place, _) = ends(
                name,
                vec![
                    answer(400_000),
                    answer(200_000),
                    answer(600_000),
                    answer(usize::MAX),
                ],
            )
            .await;
            assert!(end.is_ok(), "{name}");
            assert!(std::fs::read(place.dest()).unwrap() == film(0), "{name}");
        }
    }

    #[tokio::test]
    async fn a_file_that_became_shorter_is_cut_to_its_size() {
        let place = Place::new("shorter");
        std::fs::write(place.part(), film(0)).unwrap();
        let (url, _) = serve(vec![Box::new(|from| match from {
            0 => from_zero(&film(0)[..800_000], usize::MAX),
            _ => Reply {
                head: "HTTP/1.1 416 No\r\ncontent-length: 0\r\ncontent-range: bytes */800000\r\n"
                    .into(),
                body: Vec::new(),
                silent: false,
            },
        })])
        .await;
        assert!(finishes(&url, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0)[..800_000]);
    }

    /// Stops at 400,000 bytes, as when the app is closed.
    async fn half(place: &Place, url: &str) {
        let go = Arc::new(AtomicBool::new(false));
        let stop = go.clone();
        let part = place.part();
        tokio::spawn(async move {
            while size_of(&part).await < 400_000 {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
            stop.store(true, Ordering::Relaxed);
        });
        let slow = Patience {
            second: Duration::from_secs(3600),
            ..QUICK
        };
        let quiet = Channel::new(|_| Ok(()));
        let (none, dest, notes) = (HashMap::new(), place.dest(), place.notes());
        let run = run_patiently(url, &dest, &none, &go, &quiet, false, &slow, Some(&notes));
        let end = tokio::time::timeout(GIVES_UP, run).await.expect("hangs");
        assert!(matches!(end, Err(DownloadEnd::Canceled(400_000))));
    }

    fn with(mut reply: Reply, header: &str) -> Reply {
        reply.head = reply.head.replace("etag: none\r\n", header);
        reply
    }

    #[tokio::test]
    async fn a_file_that_changed_while_the_app_was_closed_is_not_mixed() {
        // The new one is as long, and the same where the old part ends: only its name tells.
        let mut newer = film(0);
        newer[1000..2000].fill(1);
        for (name, old, new) in [
            ("etag", "etag: \"a\"\r\n", "etag: \"b\"\r\n"),
            ("weak", "etag: W/\"a\"\r\n", "etag: W/\"b\"\r\n"),
            (
                "date",
                "last-modified: Mon, 01 Jan 2024 00:00:00 GMT\r\n",
                "last-modified: Tue, 02 Jan 2024 00:00:00 GMT\r\n",
            ),
        ] {
            let place = Place::new(name);
            let after = newer.clone();
            let (url, _) = serve(vec![
                Box::new(move |from| with(part_of(&film(0), from, 400_000, "none"), old)),
                Box::new(move |from| with(part_of(&after, from, usize::MAX, "none"), new)),
            ])
            .await;
            half(&place, &url).await;
            assert!(finishes(&url, &place).await.is_ok(), "{name}");
            assert!(std::fs::read(place.dest()).unwrap() == newer, "{name}");
            assert!(read_notes(&place.notes()).is_empty(), "{name}");
        }
    }

    #[tokio::test]
    async fn the_same_file_goes_on_after_the_app_was_closed() {
        let place = Place::new("goes-on");
        let (url, asked) = serve(vec![
            Box::new(|from| part_of(&film(0), from, 400_000, "\"a\"")),
            Box::new(|from| part_of(&film(0), from, usize::MAX, "\"a\"")),
        ])
        .await;
        half(&place, &url).await;
        assert!(finishes(&url, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 2);
        assert!(asked[1].contains(&format!("range: bytes={}-", 400_000 - OVERLAP)));
        assert!(asked[1].contains("if-range: \"a\""));
    }

    #[tokio::test]
    async fn a_file_without_a_name_is_compared_where_the_part_ends() {
        for (name, seed, requests) in [("same", 0, 1), ("another", 9, 2)] {
            let place = Place::new(name);
            std::fs::write(place.part(), &film(0)[..400_000]).unwrap();
            let (url, asked) = serve(vec![Box::new(move |from| {
                with(part_of(&film(seed), from, usize::MAX, "none"), "")
            })])
            .await;
            assert!(finishes(&url, &place).await.is_ok(), "{name}");
            assert!(std::fs::read(place.dest()).unwrap() == film(seed), "{name}");
            let asked = asked.lock().unwrap();
            assert_eq!(asked.len(), requests, "{name}");
            assert!(asked[0].contains(&format!("range: bytes={}-", 400_000 - OVERLAP)));
        }
    }

    #[tokio::test]
    async fn a_name_and_a_size_do_not_prove_that_the_rest_is_of_the_same_file() {
        let date = "last-modified: Mon, 01 Jan 2024 00:00:00 GMT\r\n";
        for (name, old, new) in [
            ("nothing-any-more", "etag: \"a\"\r\n", ""),
            ("a-date", "etag: \"a\"\r\n", date),
            ("weak-same", "etag: W/\"a\"\r\n", "etag: W/\"a\"\r\n"),
            ("strong-same", "etag: \"a\"\r\n", "etag: \"a\"\r\n"),
        ] {
            let answers: Vec<Answer> = vec![
                Box::new(move |from| with(part_of(&film(0), from, 400_000, "none"), old)),
                Box::new(move |from| with(part_of(&film(9), from, usize::MAX, "none"), new)),
            ];
            let (end, place, count) = ends(name, answers).await;
            assert!(end.is_ok(), "{name}");
            assert!(std::fs::read(place.dest()).unwrap() == film(9), "{name}");
            assert_eq!(count, 3, "{name}");
        }
    }

    #[tokio::test]
    async fn a_film_that_changes_again_after_starting_over_is_given_up() {
        let answers: Vec<Answer> = vec![
            Box::new(|from| part_of(&film(0), from, 400_000, "\"a\"")),
            Box::new(|from| part_of(&film(9), from, usize::MAX, "\"a\"")),
            Box::new(|from| part_of(&film(9), from, 500_000, "\"a\"")),
            Box::new(|from| part_of(&film(5), from, usize::MAX, "\"a\"")),
        ];
        let (end, place, count) = ends("again", answers).await;
        assert!(matches!(end, Err(DownloadEnd::Failed(_))));
        assert!(std::fs::read(place.part()).unwrap() == film(9)[..500_000]);
        assert_eq!(count, 4);
    }

    #[tokio::test]
    async fn a_rest_that_starts_where_the_part_ends_is_not_taken_unseen() {
        let answers: Vec<Answer> = vec![
            Box::new(|from| part_of(&film(0), from, 400_000, "\"a\"")),
            Box::new(|from| {
                let from = if from > 0 { 400_000 } else { 0 };
                part_of(&film(9), from, usize::MAX, "\"a\"")
            }),
        ];
        let (end, place, _) = ends("later", answers).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(9));
    }

    #[tokio::test]
    async fn a_416_never_means_that_the_film_is_complete() {
        for tv in [false, true] {
            for size in ["", "content-range: bytes */600000\r\n"] {
                let place = Place::new("no-proof");
                let (url, asked) = serve(vec![Box::new(move |from| match from {
                    // In chunks, without a size and without the last chunk.
                    0 => {
                        let mut body = format!("{:x}\r\n", 600_000).into_bytes();
                        body.extend(&film(0)[..600_000]);
                        Reply {
                            head: "HTTP/1.1 200 OK\r\ncontent-type: video/mp4\r\ntransfer-encoding: chunked\r\n".into(),
                            body,
                            silent: false,
                        }
                    }
                    _ => only(&format!("416 No\r\n{size}").trim_end().to_string()),
                })])
                .await;
                let quiet = Channel::new(|_| Ok(()));
                let (none, dest) = (HashMap::new(), place.dest());
                let go = Arc::new(AtomicBool::new(false));
                let patience = Patience { tv, ..QUICK };
                let run = run_patiently(&url, &dest, &none, &go, &quiet, false, &patience, None);
                let end = tokio::time::timeout(GIVES_UP, run).await.expect("hangs");
                assert!(matches!(end, Err(DownloadEnd::Failed(_))), "tv {tv} {size}");
                assert!(std::fs::read(place.part()).unwrap() == film(0)[..600_000]);
                assert!(asked.lock().unwrap().len() <= 2 * RETRY_AFTER.len() + 2);
            }
        }
    }

    #[tokio::test]
    async fn another_link_to_the_same_file_goes_on() {
        let place = Place::new("link");
        let (first, _) = serve(vec![Box::new(|from| {
            part_of(&film(0), from, 400_000, "\"a\"")
        })])
        .await;
        half(&place, &first).await;
        let (second, asked) = serve(vec![Box::new(|from| {
            part_of(&film(0), from, usize::MAX, "\"b\"")
        })])
        .await;
        assert!(finishes(&second, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    /// A rest that does not say how long the file is, and stops after `send`.
    fn sizeless(from: u64, send: usize) -> Reply {
        let film = film(0);
        let rest = &film[from as usize..];
        Reply {
            head: format!(
                "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-range: bytes {from}-899999/*\r\n"
            ),
            body: rest[..send.min(rest.len())].to_vec(),
            silent: false,
        }
    }

    #[tokio::test]
    async fn a_rest_without_a_size_that_stops_is_not_the_end() {
        let known: Answer = Box::new(|from| part_of(&film(0), from, 400_000, "\"a\""));
        let stops: Answer = Box::new(|from| sizeless(from, 300_000));
        let (end, place, _) = ends("rest", vec![known, stops]).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
    }

    #[tokio::test]
    async fn a_file_that_never_has_a_size_is_asked_for_more_until_it_ends() {
        let answer: Answer = Box::new(|from| sizeless(from, 350_000));
        let (end, place, _) = ends("sizeless", vec![answer]).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
    }

    #[tokio::test]
    async fn a_server_that_sends_the_file_in_portions_is_asked_for_all_of_them() {
        let answer: Answer = Box::new(|from| {
            let (film, end) = (film(0), (from as usize + 200_000).min(900_000));
            Reply {
                head: format!(
                    "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\ncontent-range: bytes {from}-{}/900000\r\n",
                    end - from as usize,
                    end - 1
                ),
                body: film[from as usize..end].to_vec(),
                silent: false,
            }
        });
        let (end, place, _) = ends("portions", vec![answer]).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
    }

    #[tokio::test]
    async fn portions_without_a_size_are_never_taken_for_the_end() {
        // Also portions that end exactly where the part on disk ends.
        for send in [
            70_000,
            200_000,
            OVERLAP as usize / 2,
            OVERLAP as usize,
            300_000,
        ] {
            let answer: Answer = Box::new(move |from| sizeless(from, send));
            let (end, place, _) = ends("sizeless-portions", vec![answer]).await;
            assert!(end.is_ok(), "{send}");
            assert!(std::fs::read(place.dest()).unwrap() == film(0), "{send}");
        }
    }

    /// Portions that all end at whole multiples of `long`, without a size. `after` is what the
    /// server says to someone who asks from behind the end.
    fn blocks(from: u64, long: usize, after: &str) -> Reply {
        let (film, from) = (film(0), from as usize);
        if from >= film.len() {
            return Reply {
                head: after.into(),
                body: Vec::new(),
                silent: false,
            };
        }
        let end = ((from / long + 1) * long).min(film.len());
        Reply {
            head: format!(
                "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\ncontent-range: bytes {from}-{}/*\r\n",
                end - from,
                end - 1
            ),
            body: film[from..end].to_vec(),
            silent: false,
        }
    }

    #[tokio::test]
    async fn portions_that_end_at_fixed_places_never_make_a_cut_film() {
        for long in [530_000, 600_000] {
            let place = Place::new("blocks");
            std::fs::write(place.dest(), film(9)).unwrap();
            let (url, asked) = serve(vec![Box::new(move |from| blocks(from, long, ""))]).await;
            let end = finishes(&url, &place).await;
            assert!(matches!(end, Err(DownloadEnd::Failed(_))), "{long}");
            assert!(
                std::fs::read(place.dest()).unwrap() == film(9),
                "{long}: the earlier film is gone"
            );
            assert!(std::fs::read(place.part()).unwrap() == film(0)[..long]);
            assert!(asked.lock().unwrap().len() <= 2 * RETRY_AFTER.len() + 2);
        }
    }

    /// Servers that always start at the first byte, or refuse every rest, and never give a size.
    #[tokio::test]
    async fn a_whole_film_without_a_size_or_a_rest_is_finished() {
        for refuses in [false, true] {
            let answer: Answer = Box::new(move |from| {
                if refuses && from > 0 {
                    return only("416 No");
                }
                let body = film(0);
                Reply {
                    head: format!(
                        "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\ncontent-range: bytes 0-{}/*\r\n",
                        body.len(),
                        body.len() - 1
                    ),
                    body,
                    silent: false,
                }
            });
            let (end, place, count) = ends("no-rest", vec![answer]).await;
            assert!(end.is_ok(), "refuses {refuses}");
            assert!(std::fs::read(place.dest()).unwrap() == film(0));
            assert!(count <= 5, "refuses {refuses}: {count} requests");
        }
    }

    #[tokio::test]
    async fn a_film_without_a_size_ends_where_the_server_has_no_more() {
        for after in [
            "HTTP/1.1 416 No\r\ncontent-length: 0\r\n",
            "HTTP/1.1 416 No\r\ncontent-length: 0\r\ncontent-range: bytes */900000\r\n",
            "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\n",
            "HTTP/1.1 200 OK\r\ncontent-type: video/mp4\r\ncontent-length: 0\r\n",
            "HTTP/1.1 200 OK\r\ncontent-length: 0\r\n",
            "HTTP/1.1 204 No Content\r\n",
        ] {
            let place = Place::new("no-more");
            let (url, _) = serve(vec![Box::new(move |from| blocks(from, 900_000, after))]).await;
            assert!(finishes(&url, &place).await.is_ok(), "{after}");
            assert!(std::fs::read(place.dest()).unwrap() == film(0), "{after}");
            assert!(!std::path::Path::new(&place.part()).exists());
        }
    }

    /// The whole film from the first byte, without a word about its size or about rests.
    fn just_closes(film: &[u8], send: usize) -> Reply {
        Reply {
            head: "HTTP/1.1 200 OK\r\ncontent-type: video/mp4\r\n".into(),
            body: film[..send.min(film.len())].to_vec(),
            silent: false,
        }
    }

    /// A film that says how long it is: one MP4 box after the other.
    fn boxed(long: u32) -> Vec<u8> {
        let mut film = film(0);
        film[..8].copy_from_slice(b"\0\0\0\x20ftyp");
        film[32..36].copy_from_slice(&(long - 32).to_be_bytes());
        film[36..40].copy_from_slice(b"mdat");
        film
    }

    /// BUG 103. Over TLS a Mac and Windows take even a reset for the end.
    #[tokio::test]
    async fn a_closed_line_is_not_the_end_when_the_film_says_there_is_more() {
        let answers = [600_000, 700_000, usize::MAX]
            .map(|send| -> Answer { Box::new(move |_| just_closes(&boxed(900_000), send)) });
        let (end, place, count) = ends("own-length", answers.into()).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == boxed(900_000));
        assert_eq!(count, 3);
    }

    /// An empty answer can be a slip of the server too.
    #[tokio::test]
    async fn an_empty_answer_is_asked_for_again_when_the_film_says_there_is_more() {
        let up_to = |long: u32, end: usize| -> Answer {
            Box::new(move |from| {
                let (film, from) = (boxed(long), from as usize);
                if from >= end {
                    return only("200 OK");
                }
                Reply {
                    head: format!(
                        "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\ncontent-range: bytes {from}-{}/*\r\n",
                        end - from,
                        end - 1
                    ),
                    body: film[from..end].to_vec(),
                    silent: false,
                }
            })
        };
        let slips = vec![
            up_to(900_000, 600_000),
            up_to(900_000, 600_000),
            up_to(900_000, 600_000),
            up_to(900_000, 900_000),
        ];
        let (end, place, _) = ends("slip", slips).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == boxed(900_000));
        // One that is wrong about itself is still finished.
        let (end, place, _) = ends("slip-wrong", vec![up_to(5_000_000, 900_000)]).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == boxed(5_000_000));
    }

    /// The same from a server that names no size: an empty list of pieces, or just a closed line.
    #[tokio::test]
    async fn an_empty_answer_without_a_size_is_the_end_too() {
        let chunked = "transfer-encoding: chunked\r\n";
        for (say, body) in [(chunked, &b"0\r\n\r\n"[..]), ("", &b""[..])] {
            let up_to = |long: u32, end: usize| -> Answer {
                Box::new(move |from| {
                    let (film, from) = (boxed(long), from as usize);
                    if from >= end {
                        return Reply {
                            head: format!("HTTP/1.1 200 OK\r\ncontent-type: video/mp4\r\n{say}"),
                            body: body.to_vec(),
                            silent: false,
                        };
                    }
                    Reply {
                        head: format!(
                            "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\ncontent-range: bytes {from}-{}/*\r\n",
                            end - from,
                            end - 1
                        ),
                        body: film[from..end].to_vec(),
                        silent: false,
                    }
                })
            };
            let (end, place, _) = ends("no-size", vec![up_to(900_000, 900_000)]).await;
            assert!(end.is_ok(), "{say}");
            assert!(std::fs::read(place.dest()).unwrap() == boxed(900_000));
            // A slip in the middle is still asked for again.
            let slips = vec![
                up_to(900_000, 600_000),
                up_to(900_000, 600_000),
                up_to(900_000, 600_000),
                up_to(900_000, 900_000),
            ];
            let (end, place, _) = ends("no-size-slip", slips).await;
            assert!(end.is_ok(), "{say}");
            assert!(std::fs::read(place.dest()).unwrap() == boxed(900_000));
        }
    }

    /// Nothing is refused that could be had before: such a film is fetched once more at most.
    #[tokio::test]
    async fn a_film_that_always_stops_at_the_same_place_is_taken_as_it_is() {
        let answer: Answer = Box::new(|_| just_closes(&boxed(5_000_000), usize::MAX));
        let (end, place, count) = ends("own-wrong", vec![answer]).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == boxed(5_000_000));
        assert_eq!(count, 2);
        // And one that says nothing about itself, or is whole, is finished at once.
        for whole in [film(0), boxed(900_000)] {
            let answer: Answer = Box::new(move |_| just_closes(&whole, usize::MAX));
            let (end, _, count) = ends("own-none", vec![answer]).await;
            assert!(end.is_ok());
            assert_eq!(count, 1);
        }
    }

    /// Portions of `send` bytes from wherever they are asked for.
    fn portions(from: u64, send: usize, size: &str) -> Reply {
        let (film, from) = (film(0), from as usize);
        if from >= film.len() {
            return only("416 No");
        }
        let end = (from + send).min(film.len());
        Reply {
            head: format!(
                "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-length: {}\r\ncontent-range: bytes {from}-{}/{size}\r\n",
                end - from,
                end - 1
            ),
            body: film[from..end].to_vec(),
            silent: false,
        }
    }

    #[tokio::test]
    async fn portions_a_little_longer_than_what_is_compared_come_to_an_end() {
        for size in ["*", "900000"] {
            for more in [1, 2, 100, 5_000] {
                let send = OVERLAP as usize + more;
                let answer: Answer = Box::new(move |from| portions(from, send, size));
                let (end, place, count) = ends("little-more", vec![answer]).await;
                assert!(end.is_ok(), "{send} of {size}");
                assert!(std::fs::read(place.dest()).unwrap() == film(0));
                assert!(count <= 16, "{send} of {size}: {count} requests");
            }
        }
    }

    #[tokio::test]
    async fn portions_that_never_bring_more_than_a_byte_are_given_up() {
        let send = LEAST_OVERLAP as usize + 1;
        let first: Answer = Box::new(|from| portions(from, 400_000, "900000"));
        let answer: Answer = Box::new(move |from| portions(from, send, "900000"));
        let (end, place, count) = ends("one-byte", vec![first, answer]).await;
        assert!(matches!(end, Err(DownloadEnd::Failed(_))));
        let held = std::fs::read(place.part()).unwrap();
        assert!(held == film(0)[..held.len()]);
        assert!(count <= 40, "{count} requests");
    }

    /// Asked for what follows, these don't say that there is nothing: a page without words, and
    /// bytes that are named but don't come.
    #[tokio::test]
    async fn an_empty_answer_that_is_not_the_end_never_makes_a_film() {
        for after in [
            "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 0\r\n",
            "HTTP/1.1 206 Partial Content\r\ncontent-type: video/mp4\r\ncontent-range: bytes 900000-999999/*\r\n",
        ] {
            let place = Place::new("not-the-end");
            std::fs::write(place.dest(), film(9)).unwrap();
            let (url, _) = serve(vec![Box::new(move |from| blocks(from, 900_000, after))]).await;
            assert!(finishes(&url, &place).await.is_err(), "{after}");
            assert!(std::fs::read(place.dest()).unwrap() == film(9), "{after}");
            assert!(std::fs::read(place.part()).unwrap() == film(0), "{after}");
        }
    }

    #[tokio::test]
    async fn a_download_with_little_left_is_finished() {
        let place = Place::new("little");
        std::fs::write(place.part(), &film(0)[..899_000]).unwrap();
        let (url, asked) = serve(vec![Box::new(|from| {
            part_of(&film(0), from, usize::MAX, "\"a\"")
        })])
        .await;
        assert!(finishes(&url, &place).await.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_line_that_drops_every_few_bytes_still_brings_the_film() {
        let answer: Answer = Box::new(|from| part_of(&film(0), from, 30_000, "\"a\""));
        let (end, place, _) = ends("few", vec![answer]).await;
        assert!(end.is_ok());
        assert!(std::fs::read(place.dest()).unwrap() == film(0));
    }

    #[tokio::test]
    async fn a_small_page_instead_of_the_film_is_still_refused() {
        let page: Answer = Box::new(|_| Reply {
            head: "HTTP/1.1 200 OK\r\ncontent-length: 5\r\n".into(),
            body: b"sorry".to_vec(),
            silent: false,
        });
        let first: Answer = Box::new(|from| part_of(&film(0), from, 400_000, "\"a\""));
        let (end, place, count) = ends("page", vec![first, page]).await;
        assert!(matches!(end, Err(DownloadEnd::Failed(m)) if m.contains("sorry")));
        assert_eq!(count, 2);
        assert_eq!(std::fs::metadata(place.part()).unwrap().len(), 400_000);
    }

    #[tokio::test]
    async fn stopping_while_it_waits_ends_it_and_keeps_the_part() {
        let place = Place::new("stop");
        let (url, _) = serve(vec![
            Box::new(|from| part_of(&film(0), from, 400_000, "\"a\"")),
            Box::new(|_| only("503 Busy")),
        ])
        .await;
        let stop = Arc::new(AtomicBool::new(false));
        let slow = Patience {
            second: Duration::from_secs(3600),
            ..QUICK
        };
        let told = stop.clone();
        let waits = Channel::new(move |event| {
            if matches!(&event, tauri::ipc::InvokeResponseBody::Json(j) if j.contains("waiting")) {
                told.store(true, Ordering::Relaxed);
            }
            Ok(())
        });
        let none = HashMap::new();
        let dest = place.dest();
        let run = run_patiently(&url, &dest, &none, &stop, &waits, false, &slow, None);
        let end = tokio::time::timeout(GIVES_UP, run)
            .await
            .expect("it still waits");
        assert!(matches!(end, Err(DownloadEnd::Canceled(400_000))));
        assert_eq!(std::fs::metadata(place.part()).unwrap().len(), 400_000);
    }

    #[tokio::test]
    async fn a_source_without_the_file_is_told_at_once() {
        for status in ["404 Gone", "503 Busy"] {
            let place = Place::new(&status[..3]);
            let (url, asked) = serve(vec![Box::new(move |_| only(status))]).await;
            let end = finishes(&url, &place).await;
            assert!(
                matches!(end, Err(DownloadEnd::Failed(m)) if m == format!("HTTP {}", &status[..3]))
            );
            assert_eq!(asked.lock().unwrap().len(), 1, "{status}");
        }
    }
}
