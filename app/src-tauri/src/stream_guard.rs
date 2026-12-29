//! Keeps the headers a video comes with at the site they were meant for.
//!
//! mpv and FFmpeg send the headers they were given to every address they end up at: after a
//! redirect, and for the pieces, keys and subtitles a playlist names. For a header that says who is
//! asking (a token, a cookie, any name we don't know) they therefore open an address of this relay,
//! which follows redirects itself and drops such headers on another site.
//!
//! Every other video from outside the home goes this way as well: the relay looks at each redirect
//! and stops before a device in the home that nobody has allowed (see [crate::home_way]). Videos at
//! home and channels from the viewer's own lists are opened directly, unless their headers forbid it.

use super::{playlist_parts, Audience, ProxyState, Session, TranscodeProfile};
use crate::home_way::Opener;
use crate::http_redirect::{headers_elsewhere, only_harmless, same_video_site};
use axum::body::{Body, Bytes};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use futures_util::{StreamExt, TryStreamExt};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

/// Far more than are ever open at once: a film with its previews, its sound and its subtitles.
const MOST: usize = 256;
/// How long an upstream that can't be reached is tried again, as mpv and FFmpeg do themselves when
/// they open an address directly. Below mpv's own limit of 60 s.
const REACH_FOR: Duration = Duration::from_secs(45);
/// Marks a path that starts with the site of something a DASH description names.
pub(super) const NAMED_SITE: &str = "~site";
/// The largest playlist that is read and rewritten.
const PLAYLIST_MAX: usize = 32 * 1024 * 1024;

/// The guarded addresses. They have no end time: a film paused overnight goes on in the morning.
#[derive(Clone, Default)]
pub(super) struct Guards(Arc<Mutex<HashMap<String, Session>>>);

impl Guards {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Session>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(super) fn touch(&self, id: &str) -> Option<Session> {
        let mut map = self.lock();
        let session = map.get_mut(id)?;
        session.last_used = Instant::now();
        Some(session.clone())
    }

    /// The id for this address with these headers, the same one each time it is asked for.
    fn hold(&self, url: &str, base: Option<String>, headers: HashMap<String, String>) -> String {
        let mut map = self.lock();
        if let Some((id, session)) = map.iter_mut().find(|(_, s)| s.url == url && s.headers == headers) {
            session.last_used = Instant::now();
            return id.clone();
        }
        while map.len() >= MOST {
            let idle = map
                .iter()
                .filter(|(_, s)| Arc::strong_count(&s.streaming) == 1)
                .min_by_key(|(_, s)| s.last_used)
                .map(|(id, _)| id.clone());
            let Some(id) = idle else { break };
            map.remove(&id);
        }
        let id = Uuid::new_v4().to_string();
        map.insert(
            id.clone(),
            Session {
                audience: Audience::Guarded,
                url: url.to_string(),
                audio_url: None,
                base_url: base,
                headers,
                transcode: false,
                profile: TranscodeProfile::default(),
                burn_sub: None,
                prebuffer: None,
                last_used: Instant::now(),
                streaming: Default::default(),
                cast: None,
                cancel: Default::default(),
                current_response: Default::default(),
                end: Default::default(),
                reached: Default::default(),
            },
        );
        id
    }
}

impl Session {
    /// Whether to go on trying when `url` can't be reached. A video that is only here to be looked at
    /// fails at once when it never answered, as it would without the relay, so that the player can go
    /// on to the next source.
    pub(super) fn waits_for(&self, url: &str) -> bool {
        !only_harmless(&self.headers)
            || (url == self.url && self.reached.load(std::sync::atomic::Ordering::Relaxed))
    }
}

type Headers = HashMap<String, String>;

fn harmless(headers: &Headers) -> Headers {
    headers
        .iter()
        .filter(|(name, _)| crate::http_redirect::safe_cross_origin_header(name))
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect()
}

/// The headers that can be sent. What belongs to one connection is the relay's own business.
fn sendable(headers: &Headers) -> Headers {
    headers
        .iter()
        .filter(|(name, value)| {
            !matches!(
                name.to_ascii_lowercase().as_str(),
                "connection"
                    | "keep-alive"
                    | "te"
                    | "trailer"
                    | "transfer-encoding"
                    | "upgrade"
                    | "content-length"
            ) && axum::http::HeaderName::from_bytes(name.as_bytes()).is_ok()
                && axum::http::HeaderValue::from_str(value).is_ok()
        })
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect()
}

impl ProxyState {
    /// What a player opens for `url`: the address itself when its headers may go anywhere and it
    /// can't lead into the home unseen, and otherwise one of this relay, with no headers left for
    /// the player to send.
    pub(crate) fn guard(&self, url: &str, headers: &Headers) -> (String, Headers) {
        if !crate::cast_transcode::is_http(url)
            || (only_harmless(headers) && !self.home.watches(url))
            || url.starts_with(&format!("http://127.0.0.1:{}/", self.port))
        {
            return (url.to_string(), headers.clone());
        }
        self.relayed(url, headers)
    }

    fn relayed(&self, url: &str, headers: &Headers) -> (String, Headers) {
        let parsed = reqwest::Url::parse(url.trim()).ok().filter(|_| self.port != 0);
        let Some(parsed) = parsed else {
            // Better a video that doesn't open than a token at a site it isn't for.
            return (url.to_string(), harmless(headers));
        };
        let address = parsed.as_str();
        let headers = sendable(headers);
        // The parts of a DASH video are named from its own place, so it keeps its whole path.
        if parsed.path().to_ascii_lowercase().ends_with(".mpd") {
            let site = &address[..address.len() - parsed[url::Position::BeforePath..].len()];
            let id = self.guards.hold(address, Some(site.to_string()), headers);
            let path = &parsed[url::Position::BeforePath..url::Position::AfterQuery];
            return (
                format!("http://127.0.0.1:{}/p/{id}{path}", self.port),
                Headers::new(),
            );
        }
        let name = playlist_parts(address)
            .map(|(_, last, _)| last)
            .filter(|n| n.len() < 200);
        let name = name.map(|n| n.split('#').next().unwrap_or("").to_string());
        let id = self.guards.hold(address, None, headers);
        let name = name
            .filter(|n| !n.is_empty())
            .map(|n| format!("/{n}"))
            .unwrap_or_default();
        (
            format!("http://127.0.0.1:{}/s/{id}{name}", self.port),
            Headers::new(),
        )
    }

    /// The address of a subtitle for the video at `film`, opened by the player that plays it. It
    /// gets the video's headers on the video's own site only.
    pub(crate) fn guard_beside(&self, url: &str, headers: &Headers, film: &str) -> String {
        let (Ok(own), Ok(of)) = (reqwest::Url::parse(url), reqwest::Url::parse(film)) else {
            return url.to_string();
        };
        if !crate::cast_transcode::is_http(url) {
            return url.to_string();
        }
        if only_harmless(headers) {
            return self.guard(url, &Headers::new()).0;
        }
        if same_video_site(&of, &own) {
            return self.guard(url, headers).0;
        }
        self.relayed(url, &headers_elsewhere(headers, &own)).0
    }

    /// A DASH description from `there` in which everything it names leads through this relay, as if
    /// the player had been sent to `there` itself. Of an address only the site is changed: what
    /// follows can be a pattern that the player fills in. A server set up in Pier stays as it is.
    pub(super) fn guard_named(
        &self,
        text: &str,
        named: &[(usize, reqwest::Url)],
        id: &str,
        there: &reqwest::Url,
        moved: bool,
    ) -> String {
        let site = |url: &reqwest::Url| {
            let site = &url[..url::Position::BeforePath];
            let (mark, coded) = (super::mark(&self.secret, id, site), URL_SAFE_NO_PAD.encode(site));
            format!("http://127.0.0.1:{}/p/{id}/{NAMED_SITE}/{mark}/{coded}", self.port)
        };
        let mut edits = Vec::new();
        for (at, url) in named {
            let rest = &text[*at..];
            let host = ["https://", "http://", "//"]
                .iter()
                .find_map(|start| rest.starts_with(start).then_some(start.len()));
            let end = host.map_or(0, |host| {
                rest[host..]
                    .find(|c: char| c.is_whitespace() || matches!(c, '/' | '?' | '#' | '<' | '"' | '\''))
                    .map_or(rest.len(), |n| host + n)
            });
            if host.is_some() && !self.home.watches(url.as_str()) {
                continue;
            }
            let slash = if rest[end..].starts_with('/') { "" } else { "/" };
            edits.push((*at, at + end, site(url) + slash));
        }
        if moved {
            // Names without a site count from where the description came from in the end.
            let place = there.path().rsplit_once('/').map_or("", |(place, _)| place);
            let place = format!("{}{}/", site(there), place.replace('&', "&amp;"));
            let top = &text[..text.find("<Period").unwrap_or(text.len())];
            let base = top.find("<BaseURL").and_then(|at| Some(at + top[at..].find('>')? + 1));
            if let Some(at) = base {
                let at = at + text[at..].len() - text[at..].trim_start().len();
                if named.iter().all(|(other, _)| *other != at) {
                    edits.push((at, at, place));
                }
            } else if let Some(at) = top.find("<MPD").and_then(|at| Some(at + top[at..].find('>')? + 1)) {
                edits.push((at, at, format!("<BaseURL>{place}</BaseURL>")));
            }
        }
        edits.sort_by_key(|(at, ..)| *at);
        let mut out = String::with_capacity(text.len());
        let mut done = 0;
        for (from, to, with) in edits {
            out.push_str(&text[done..from]);
            out.push_str(&with);
            done = to;
        }
        out.push_str(&text[done..]);
        out
    }

    /// The address behind `~site/<mark>/<site>/<path>`, the form [Self::guard_named] writes.
    pub(super) fn on_named_site(&self, written: &str, id: &str) -> Option<String> {
        let mut parts = written.strip_prefix(NAMED_SITE)?.strip_prefix('/')?.splitn(3, '/');
        let (mark, coded, path) = (parts.next()?, parts.next()?, parts.next()?);
        let site = String::from_utf8(URL_SAFE_NO_PAD.decode(coded).ok()?).ok()?;
        (super::mark(&self.secret, id, &site) == mark).then(|| format!("{site}/{path}"))
    }

    /// The address behind a guarded one.
    pub(crate) fn guarded_source(&self, url: &str) -> Option<String> {
        let rest = url.strip_prefix(&format!("http://127.0.0.1:{}/", self.port))?;
        let id = rest
            .strip_prefix("s/")
            .or_else(|| rest.strip_prefix("p/"))?
            .split('/')
            .next()?;
        self.guards.lock().get(id).map(|session| session.url.clone())
    }
}

static RELAY: RwLock<Option<ProxyState>> = RwLock::new(None);

/// Names the relay that the players and FFmpeg runs of this app go through.
pub fn use_relay(state: &ProxyState) {
    *RELAY.write().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(state.clone());
}

fn relay() -> Option<ProxyState> {
    RELAY
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

/// [ProxyState::guard] with the app's relay. Without one only harmless headers stay.
pub(crate) fn guarded(url: &str, headers: &Headers) -> (String, Headers) {
    match relay() {
        Some(relay) => relay.guard(url, headers),
        None if crate::cast_transcode::is_http(url) => (url.to_string(), harmless(headers)),
        None => (url.to_string(), headers.clone()),
    }
}

pub(crate) fn guarded_source(url: &str) -> Option<String> {
    relay()?.guarded_source(url)
}

#[derive(Serialize)]
pub struct GuardedAddress {
    url: String,
    headers: Headers,
}

/// What mpv opens for a video. With `film` it is a subtitle for the video at that address.
#[tauri::command]
pub fn playback_guard(
    url: String,
    headers: Option<Headers>,
    film: Option<String>,
    state: tauri::State<'_, ProxyState>,
) -> GuardedAddress {
    let headers = headers.unwrap_or_default();
    match film {
        Some(film) => GuardedAddress {
            url: state.guard_beside(&url, &headers, &film),
            headers: Headers::new(),
        },
        None => {
            let (url, headers) = state.guard(&url, &headers);
            GuardedAddress { url, headers }
        }
    }
}

/// Sends a request, tried again for a while when the address can't be reached and `patient` says so.
pub(super) async fn send(
    opener: &Opener,
    request: reqwest::RequestBuilder,
    patient: bool,
) -> Result<reqwest::Response, &'static str> {
    let started = Instant::now();
    let mut wait = Duration::from_millis(500);
    loop {
        let again = request
            .try_clone()
            .filter(|_| patient && started.elapsed() + wait < REACH_FOR);
        let Some(again) = again else {
            return opener.send(request).await;
        };
        match opener.send(again).await {
            Err("upstream request failed") => tokio::time::sleep(wait).await,
            answer => return answer,
        }
        wait = (wait * 2).min(Duration::from_secs(8));
    }
}

/// An answer whose first bytes may have been read, to see whether it is a playlist: many sites give
/// one without saying so in its name or its type.
pub(super) struct Peeked {
    response: reqwest::Response,
    first: Vec<reqwest::Result<Bytes>>,
    playlist: bool,
}

impl Peeked {
    pub(super) fn unread(response: reqwest::Response) -> Self {
        Self {
            response,
            first: Vec::new(),
            playlist: false,
        }
    }

    pub(super) async fn read(response: reqwest::Response) -> Self {
        let mut peeked = Self::unread(response);
        let from_start = match peeked.response.status().as_u16() {
            200 => true,
            206 => peeked
                .response
                .headers()
                .get("content-range")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.trim().starts_with("bytes 0-")),
            _ => false,
        };
        let mut head = Vec::new();
        while from_start && head.len() < 16 {
            let Some(chunk) = peeked.response.chunk().await.transpose() else {
                break;
            };
            // Kept as well: reading on after an error would look like the end of the film.
            let broken = chunk.is_err();
            if let Ok(bytes) = &chunk {
                head.extend_from_slice(&bytes[..bytes.len().min(64)]);
            }
            peeked.first.push(chunk);
            if broken {
                break;
            }
        }
        peeked.playlist = String::from_utf8_lossy(&head)
            .trim_start_matches(['\u{feff}', ' ', '\r', '\n', '\t'])
            .starts_with("#EXTM3U");
        peeked
    }

    pub(super) fn is_playlist(&self) -> bool {
        self.playlist
    }

    pub(super) fn is_success(&self) -> bool {
        self.response.status().is_success()
    }

    pub(super) fn url(&self) -> &reqwest::Url {
        self.response.url()
    }

    pub(super) async fn bytes(mut self) -> Result<Vec<u8>, String> {
        let mut whole = Vec::new();
        for chunk in self.first {
            whole.extend_from_slice(&chunk.map_err(|e| e.without_url().to_string())?);
        }
        while let Some(chunk) = self
            .response
            .chunk()
            .await
            .map_err(|e| e.without_url().to_string())?
        {
            whole.extend_from_slice(&chunk);
            if whole.len() > PLAYLIST_MAX {
                return Err("playlist too large".into());
            }
        }
        Ok(whole)
    }

    pub(super) fn into_response(self) -> reqwest::Response {
        self.response
    }

    pub(super) fn into_body(self) -> Body {
        let first = futures_util::stream::iter(self.first);
        Body::from_stream(first.chain(self.response.bytes_stream()).map_err(std::io::Error::other))
    }
}

#[cfg(test)]
#[path = "stream_guard_tests.rs"]
mod tests;
