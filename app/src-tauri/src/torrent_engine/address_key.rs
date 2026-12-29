//! The secret part of the streaming server's address. Everything a server is asked for starts with
//! it, also from this computer: a web page open here can send requests to it as well.

use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use tauri::{AppHandle, Manager};
use tokio_util::sync::CancellationToken;

const KEY_FILE: &str = "streaming-server-address.txt";
/// 128 random bits, five in each letter.
const KEY_LEN: usize = 26;
/// No l, o, 0 or 1: on another device it may have to be typed.
const LETTERS: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";

/// The key in force. What is still being sent under a key ends when that key is replaced.
pub struct AddressKey {
    now: Mutex<(String, CancellationToken)>,
}

impl AddressKey {
    pub(super) fn new(key: String) -> Arc<Self> {
        Arc::new(Self {
            now: Mutex::new((key, CancellationToken::new())),
        })
    }

    /// For the player's own server, whose address lasts no longer than the app runs.
    pub(super) fn for_this_run() -> Arc<Self> {
        Self::new(new_key())
    }

    pub fn get(&self) -> String {
        self.now.lock().unwrap().0.clone()
    }

    pub(super) fn replace(&self, key: String) {
        let mut now = self.now.lock().unwrap();
        now.1.cancel();
        *now = (key, CancellationToken::new());
    }

    /// Says until when an answer may go on, if `given` is the key.
    fn check(&self, given: &str) -> Option<CancellationToken> {
        let now = self.now.lock().unwrap();
        same(&given.to_ascii_lowercase(), &now.0).then(|| now.1.clone())
    }
}

/// Takes as long for a key that is nearly right as for any other.
fn same(given: &str, key: &str) -> bool {
    given.len() == key.len()
        && given
            .bytes()
            .zip(key.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

fn new_key() -> String {
    // The bytes of a v4 UUID are random, apart from the two that hold its version and variant.
    let mut random = Vec::with_capacity(28);
    for _ in 0..2 {
        let id = uuid::Uuid::new_v4();
        let bytes = id.as_bytes();
        random.extend([&bytes[..6], &bytes[7..8], &bytes[9..]].concat());
    }
    let bits = random[..16]
        .iter()
        .fold(0u128, |bits, byte| (bits << 8) | u128::from(*byte));
    (0..KEY_LEN)
        .map(|at| char::from(LETTERS[((bits >> (at * 5)) & 31) as usize]))
        .collect()
}

fn is_key(text: &str) -> bool {
    text.len() == KEY_LEN && text.bytes().all(|b| LETTERS.contains(&b))
}

/// Written beside it first, so a crash leaves the old key or the new one, never half of one.
fn save(path: &Path, key: &str) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("txt.tmp");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp)?;
    file.write_all(key.as_bytes())?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)
}

fn load_or_create(path: &Path) -> String {
    if let Some(key) = std::fs::read_to_string(path)
        .ok()
        .map(|text| text.trim().to_string())
        .filter(|text| is_key(text))
    {
        return key;
    }
    let key = new_key();
    if let Err(error) = save(path, &key) {
        eprintln!("[torrent-engine] could not save the streaming server's address: {error}");
    }
    key
}

fn key_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(KEY_FILE))
        .map_err(|error| error.to_string())
}

/// The key for other devices. It is kept on this computer only, outside everything that Pier backs
/// up or syncs.
pub fn home(app: &AppHandle) -> Arc<AddressKey> {
    static HOME: OnceLock<Arc<AddressKey>> = OnceLock::new();
    HOME.get_or_init(|| match key_path(app) {
        Ok(path) => AddressKey::new(load_or_create(&path)),
        Err(_) => AddressKey::for_this_run(),
    })
    .clone()
}

/// Makes the address other devices have useless, also for what they are playing right now.
pub fn replace_home(app: &AppHandle) -> Result<(), String> {
    let key = new_key();
    save(&key_path(app)?, &key).map_err(|error| error.to_string())?;
    home(app).replace(key);
    Ok(())
}

/// Stands before everything the server does. The key alone decides, wherever a question comes from:
/// the names a computer has at home can't all be told from those of a site outside.
pub(super) async fn guard(
    State(key): State<Arc<AddressKey>>,
    request: Request,
    next: Next,
) -> Response {
    let given = request.uri().path().split('/').nth(1).unwrap_or_default();
    let mut response = match key.check(given) {
        None => StatusCode::FORBIDDEN.into_response(),
        Some(until) => {
            let origin = request.headers().get(header::ORIGIN).cloned();
            let mut response = if request.method() == Method::OPTIONS {
                StatusCode::NO_CONTENT.into_response()
            } else {
                tokio::select! {
                    response = next.run(request) => response,
                    _ = until.cancelled() => StatusCode::FORBIDDEN.into_response(),
                }
            }
            .map(|body| {
                Body::from_stream(body.into_data_stream().take_until(until.cancelled_owned()))
            });
            if let Some(origin) = origin {
                let_the_page_read(response.headers_mut(), origin);
            }
            response
        }
    };
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

fn let_the_page_read(headers: &mut HeaderMap, origin: HeaderValue) {
    headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    for (name, value) in [
        ("access-control-allow-methods", "GET, HEAD, POST"),
        ("access-control-allow-headers", "content-type, range"),
        ("access-control-allow-private-network", "true"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_long_random_and_never_looks_like_a_torrent() {
        let keys: std::collections::HashSet<_> = (0..200).map(|_| new_key()).collect();
        assert_eq!(keys.len(), 200);
        assert!(keys.iter().all(|key| is_key(key) && key.len() * 5 >= 128));
        // Every place varies, so no bits are lost on the way.
        for at in 0..KEY_LEN - 1 {
            let letters: std::collections::HashSet<_> =
                keys.iter().map(|key| key.as_bytes()[at]).collect();
            assert!(letters.len() > 16, "letter {at} hardly varies");
        }
    }

    #[test]
    fn the_key_stays_the_same_between_starts_and_a_broken_file_is_replaced() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = dir.join("data").join(KEY_FILE);
        let first = load_or_create(&path);
        assert_eq!(load_or_create(&path), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(
                mode & 0o077,
                0,
                "other people on this computer can read the key"
            );
        }
        std::fs::write(&path, "half a k").unwrap();
        let second = load_or_create(&path);
        assert!(is_key(&second) && second != first);
        assert_eq!(load_or_create(&path), second);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_log_never_shows_the_key() {
        let key = new_key();
        for text in [
            format!("opening http://192.168.1.5:11470/{key}/settings"),
            format!("GET /{key}/stream/abc/0 HTTP/1.1"),
            format!("path /{key} refused"),
        ] {
            assert!(!crate::log_privacy::scrub(&text).contains(&key), "{text}");
        }
    }
}
