use axum::body::{to_bytes, Body};
use axum::extract::{Path, State};
#[cfg(target_os = "linux")]
use axum::http::{header, Method};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::get;
use axum::Router;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use futures_util::{StreamExt, TryStreamExt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::SocketAddr;
#[cfg(target_os = "linux")]
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
#[cfg(target_os = "linux")]
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::TcpListener;
use tokio::sync::{watch, RwLock};
use uuid::Uuid;

use crate::cast_hls::HlsState;
use crate::cast_transcode::CastJob;
use crate::home_way::{HomeRules, Opener};
use crate::transcode::{handle_transcode, TranscodeProfile};
#[path = "cast_audio.rs"]
mod cast_audio;
pub(crate) use cast_audio::{AudioCastFormat, AudioCastInput};
use cast_audio::AudioCastState;
#[path = "stream_guard.rs"]
pub(crate) mod stream_guard;

/// Who may ask for a session's data.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Audience {
    /// The app's own page.
    ThisComputer,
    /// A receiver on the network that a video is cast to.
    Network,
    /// A player or FFmpeg on this computer, for an address with headers of its own (see [stream_guard]).
    Guarded,
}

#[derive(Clone)]
struct Session {
    audience: Audience,
    url: String,
    audio_url: Option<String>,
    base_url: Option<String>,
    headers: HashMap<String, String>,
    transcode: bool,
    profile: TranscodeProfile,
    burn_sub: Option<(String, String)>,
    prebuffer: Option<watch::Receiver<PrebufferState>>,
    /// Refreshed by every request, so cleanup drops only sessions nobody fetches any more.
    last_used: Instant,
    /// Held by each response still sending this session's data; a stream played for hours is never dropped.
    streaming: Arc<()>,
    /// A cast conversion served as one continuous MPEG-TS response (DLNA).
    cast: Option<Arc<CastJob>>,
    /// Ends every response of this session when the cast is stopped or replaced.
    cancel: tokio_util::sync::CancellationToken,
    /// The response currently converting this cast stream (MPEG-TS), so a new request ends it.
    current_response: Arc<std::sync::Mutex<Option<tokio_util::sync::CancellationToken>>>,
    end: Arc<std::sync::Mutex<End>>,
    /// The video itself has answered before.
    reached: Arc<std::sync::atomic::AtomicBool>,
}

/// Where the redirects of a video end. A player that follows them itself also asks there for the
/// next part, instead of going the whole way again at each jump.
#[derive(Default)]
enum End {
    #[default]
    Unknown,
    At(String),
    /// It didn't answer a second time, as with links that count.
    NotAgain,
}

impl Session {
    fn end(&self) -> std::sync::MutexGuard<'_, End> {
        self.end.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[derive(Clone)]
#[cfg(target_os = "linux")]
struct LocalFile {
    path: PathBuf,
    created_at: Instant,
}

#[derive(Clone)]
enum PrebufferState {
    Loading,
    Ready(Arc<PreparedPrefix>),
    Failed,
}

struct PreparedPrefix {
    bytes: Vec<u8>,
    total_size: u64,
    response_headers: HeaderMap,
}

#[derive(Clone)]
pub struct ProxyState {
    sessions: Arc<RwLock<HashMap<String, Session>>>,
    #[cfg(target_os = "linux")]
    local_files: Arc<RwLock<HashMap<String, LocalFile>>>,
    port: u16,
    #[cfg(target_os = "linux")]
    local_port: u16,
    client: reqwest::Client,
    hls: HlsState,
    audio: AudioCastState,
    guards: stream_guard::Guards,
    home: HomeRules,
    /// Marks the addresses this relay wrote itself.
    secret: Arc<str>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RegisterResult {
    pub session_id: String,
    pub url: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields))]
#[serde(rename_all = "camelCase")]
pub struct RegisterArgs {
    pub url: String,
    #[serde(default)]
    pub audio_url: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub transcode: bool,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, type = "number"))]
    pub prebuffer_bytes: Option<usize>,
    #[serde(default)]
    pub profile: Option<TranscodeProfile>,
    #[serde(default)]
    pub target_host: Option<String>,
    #[serde(default)]
    pub burn_sub_path: Option<String>,
    #[serde(default)]
    pub burn_sub_style: Option<String>,
}

impl ProxyState {
    pub fn placeholder() -> Self {
        ProxyState {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            #[cfg(target_os = "linux")]
            local_files: Arc::new(RwLock::new(HashMap::new())),
            port: 0,
            #[cfg(target_os = "linux")]
            local_port: 0,
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                // Providers are frequently on the LAN (NzbDAV, media servers) while
                // VPN and proxy tools export HTTP(S)_PROXY for the public internet.
                // Every other Harbor HTTP client disables the environment proxy;
                // without this the relay fails for exactly those sources.
                .no_proxy()
                .build()
                .expect("proxy HTTP client"),
            hls: HlsState::new(),
            audio: AudioCastState::default(),
            guards: Default::default(),
            home: Default::default(),
            secret: new_secret(),
        }
    }

    pub async fn start() -> Result<Self, String> {
        Self::start_with(reqwest::Client::builder()).await
    }

    pub(crate) async fn start_with(client: reqwest::ClientBuilder) -> Result<Self, String> {
        let listener = TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], 0)))
            .await
            .map_err(|e| format!("bind failed: {}", e))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("local_addr: {}", e))?
            .port();
        #[cfg(target_os = "linux")]
        let (local_listener, local_port) =
            match TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await {
                Ok(listener) => {
                    let port = listener
                        .local_addr()
                        .map_err(|e| format!("local media local_addr: {e}"))?
                        .port();
                    (Some(listener), port)
                }
                Err(error) => {
                    eprintln!("[stream-proxy] local media bind failed: {error}");
                    (None, 0)
                }
            };
        let client = client
            .redirect(reqwest::redirect::Policy::none())
            .pool_idle_timeout(std::time::Duration::from_secs(60))
            // See ProxyState::placeholder: a LAN provider must not be routed
            // through an environment proxy meant for public traffic.
            .no_proxy()
            .build()
            .map_err(|e| format!("client build: {}", e))?;
        let hls = HlsState::new();
        let state = ProxyState {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            #[cfg(target_os = "linux")]
            local_files: Arc::new(RwLock::new(HashMap::new())),
            port,
            #[cfg(target_os = "linux")]
            local_port,
            client,
            hls: hls.clone(),
            audio: AudioCastState::default(),
            guards: Default::default(),
            home: Default::default(),
            secret: new_secret(),
        };
        let proxy_routes = Router::new()
            .route("/s/{id}", get(handle_stream).head(handle_stream))
            .route("/s/{id}/{name}", get(handle_named).head(handle_named))
            .route(
                "/p/{id}/{*path}",
                get(handle_playlist).head(handle_playlist),
            )
            .route("/health", get(handle_health))
            .with_state(state.clone());
        let app = proxy_routes.merge(crate::cast_hls::router(hls)).merge(state.audio.clone().router());
        #[cfg(target_os = "linux")]
        let local_media = Router::new()
            .route(
                "/trailer/{id}",
                get(handle_local_file).head(handle_local_file),
            )
            .with_state(state.clone());
        tokio::spawn(async move {
            let app = app.into_make_service_with_connect_info::<SocketAddr>();
            if let Err(e) = axum::serve(listener, app).await {
                eprintln!("[stream-proxy] server error: {}", e);
            }
        });
        #[cfg(target_os = "linux")]
        if let Some(local_listener) = local_listener {
            tokio::spawn(async move {
                if let Err(e) = axum::serve(local_listener, local_media).await {
                    eprintln!("[stream-proxy] local media server error: {e}");
                }
            });
        }
        Ok(state)
    }

    pub(crate) fn home(&self) -> &HomeRules {
        &self.home
    }

    fn opener(&self, session: &Session, id: &str) -> Opener {
        let guarded = session.audience == Audience::Guarded;
        Opener {
            client: self.client.clone(),
            origin: session.url.clone(),
            named: guarded && crate::http_redirect::only_harmless(&session.headers),
            home: self.home.clone(),
            // A TV has its own error, and nobody there to answer.
            relay: (session.audience != Audience::Network).then(|| id.to_string()),
        }
    }

    #[cfg(target_os = "linux")]
    pub async fn register_local_file(&self, path: PathBuf) -> Result<String, String> {
        if self.local_port == 0 {
            return Err("local media server is unavailable".to_string());
        }
        let path = tokio::fs::canonicalize(path)
            .await
            .map_err(|e| format!("local media path: {e}"))?;
        let metadata = tokio::fs::metadata(&path)
            .await
            .map_err(|e| format!("local media metadata: {e}"))?;
        if !metadata.is_file() {
            return Err("local media path is not a file".to_string());
        }
        let size = metadata.len();
        let id = Uuid::new_v4().to_string();
        self.local_files.write().await.insert(
            id.clone(),
            LocalFile {
                path,
                created_at: Instant::now(),
            },
        );
        let url = format!("http://127.0.0.1:{}/trailer/{}.mp4", self.local_port, id);
        eprintln!("[stream-proxy] serving local trailer bytes={size} url={url}");
        Ok(url)
    }

    pub async fn register(&self, args: RegisterArgs) -> RegisterResult {
        let id = Uuid::new_v4().to_string();
        if !args.transcode {
            if let Some((base, last_seg, query)) = split_playlist_url(&args.url) {
                let session = Session {
                    audience: Audience::ThisComputer,
                    url: args.url.clone(),
                    audio_url: None,
                    base_url: Some(base),
                    headers: args.headers,
                    transcode: false,
                    profile: args.profile.unwrap_or_default(),
                    burn_sub: None,
                    prebuffer: None,
                    last_used: Instant::now(),
                    streaming: Default::default(),
                    cast: None,
                    cancel: tokio_util::sync::CancellationToken::new(),
                    current_response: Default::default(),
                    end: Default::default(),
                    reached: Default::default(),
                };
                self.sessions.write().await.insert(id.clone(), session);
                let qs = query.map(|q| format!("?{}", q)).unwrap_or_default();
                let url = format!("http://127.0.0.1:{}/p/{}/{}{}", self.port, id, last_seg, qs);
                return RegisterResult {
                    session_id: id,
                    url,
                };
            }
        }
        let prebuffer = if !args.transcode {
            args.prebuffer_bytes
                .filter(|bytes| *bytes > 0)
                .map(|bytes| {
                    start_prebuffer(
                        Opener {
                            client: self.client.clone(),
                            origin: args.url.clone(),
                            named: false,
                            home: self.home.clone(),
                            relay: Some(id.clone()),
                        },
                        args.url.clone(),
                        args.headers.clone(),
                        bytes,
                    )
                })
        } else {
            None
        };
        let session = Session {
            audience: Audience::ThisComputer,
            url: args.url.clone(),
            audio_url: args.audio_url,
            base_url: None,
            headers: args.headers,
            transcode: args.transcode,
            profile: args.profile.unwrap_or_default(),
            burn_sub: None,
            prebuffer,
            last_used: Instant::now(),
            streaming: Default::default(),
            cast: None,
            cancel: tokio_util::sync::CancellationToken::new(),
            current_response: Default::default(),
            end: Default::default(),
            reached: Default::default(),
        };
        self.sessions.write().await.insert(id.clone(), session);
        let suffix = if args.transcode { ".ts" } else { "" };
        let url = format!("http://127.0.0.1:{}/s/{}{}", self.port, id, suffix);
        RegisterResult {
            session_id: id,
            url,
        }
    }

    pub async fn register_cast(&self, args: RegisterArgs) -> RegisterResult {
        let id = Uuid::new_v4().to_string();
        let host = args
            .target_host
            .as_deref()
            .and_then(reachable_ip_for)
            .or_else(lan_ip)
            .unwrap_or_else(|| "127.0.0.1".to_string());
        // Converted casts go through `register_cast_job`; a transcode requested here is served as
        // one MPEG-TS response.
        let burn_sub = args
            .burn_sub_path
            .clone()
            .map(|path| (path, args.burn_sub_style.clone().unwrap_or_default()));
        let playlist_parts = if args.transcode {
            None
        } else {
            split_playlist_url(&args.url)
        };
        if let Some((base, last_seg, query)) = playlist_parts {
            let session = Session {
                audience: Audience::Network,
                url: args.url.clone(),
                audio_url: None,
                base_url: Some(base),
                headers: args.headers,
                transcode: false,
                profile: args.profile.unwrap_or_default(),
                burn_sub: None,
                prebuffer: None,
                last_used: Instant::now(),
                streaming: Default::default(),
                cast: None,
                cancel: tokio_util::sync::CancellationToken::new(),
                current_response: Default::default(),
                end: Default::default(),
                reached: Default::default(),
            };
            self.sessions.write().await.insert(id.clone(), session);
            let qs = query.map(|q| format!("?{}", q)).unwrap_or_default();
            let url = format!("http://{}:{}/p/{}/{}{}", host, self.port, id, last_seg, qs);
            return RegisterResult {
                session_id: id,
                url,
            };
        }
        let session = Session {
            audience: Audience::Network,
            url: args.url.clone(),
            audio_url: args.audio_url,
            base_url: None,
            headers: args.headers,
            transcode: args.transcode,
            profile: args.profile.unwrap_or_default(),
            burn_sub,
            prebuffer: None,
            last_used: Instant::now(),
            streaming: Default::default(),
            cast: None,
            cancel: tokio_util::sync::CancellationToken::new(),
            current_response: Default::default(),
            end: Default::default(),
            reached: Default::default(),
        };
        self.sessions.write().await.insert(id.clone(), session);
        let suffix = if args.transcode { ".ts" } else { "" };
        let url = format!("http://{}:{}/s/{}{}", host, self.port, id, suffix);
        RegisterResult {
            session_id: id,
            url,
        }
    }

    /// The session a request asks for, marked as used so cleanup leaves it alone.
    async fn touch_session(&self, id: &str) -> Option<Session> {
        if let Some(session) = self.guards.touch(id) {
            return Some(session);
        }
        let mut map = self.sessions.write().await;
        let session = map.get_mut(id)?;
        session.last_used = Instant::now();
        Some(session.clone())
    }

    /// The video behind one of this relay's addresses, with the headers it is asked for with.
    pub(crate) async fn source_behind(&self, url: &str) -> Option<(String, HashMap<String, String>)> {
        let rest = url.strip_prefix(&format!("http://127.0.0.1:{}/", self.port))?;
        let rest = rest.strip_prefix("s/").or_else(|| rest.strip_prefix("p/"))?;
        let id = rest.split(['/', '.', '?']).next()?;
        let session = self.touch_session(id).await?;
        Some((session.url, session.headers))
    }

    pub async fn unregister(&self, session_id: &str) {
        self.sessions.write().await.remove(session_id);
    }

    /// Starts serving a cast conversion: an HLS event playlist, or one continuous MPEG-TS response
    /// for receivers (most DLNA TVs) that do not take HLS.
    pub async fn register_cast_job(&self, job: CastJob, target_host: &str, hls: bool) -> Result<RegisterResult, String> {
        let host = reachable_ip_for(target_host)
            .or_else(lan_ip)
            .unwrap_or_else(|| "127.0.0.1".to_string());
        if self.port == 0 {
            return Err("The cast server is not ready".into());
        }
        if hls {
            let id = self.hls.register_job(job).await?;
            let url = format!("http://{}:{}/cast/hls/{}/master.m3u8", host, self.port, id);
            eprintln!("[harbor::proxy] cast HLS session: {url}");
            return Ok(RegisterResult { session_id: id, url });
        }
        let id = format!("ts-{}", Uuid::new_v4());
        let session = Session {
            audience: Audience::Network,
            url: job.url.clone(),
            audio_url: None,
            base_url: None,
            headers: job.headers.clone(),
            transcode: true,
            profile: TranscodeProfile::default(),
            burn_sub: None,
            prebuffer: None,
            last_used: Instant::now(),
            streaming: Default::default(),
            cast: Some(Arc::new(job)),
            cancel: tokio_util::sync::CancellationToken::new(),
            current_response: Default::default(),
            end: Default::default(),
            reached: Default::default(),
        };
        self.sessions.write().await.insert(id.clone(), session);
        let url = format!("http://{}:{}/s/{}.ts", host, self.port, id);
        eprintln!("[harbor::proxy] cast MPEG-TS session: {url}");
        Ok(RegisterResult { session_id: id, url })
    }

    pub(crate) async fn register_audio_cast(&self, input: AudioCastInput) -> Result<RegisterResult, String> {
        let host = reachable_ip_for(&input.target_host).or_else(lan_ip)
            .ok_or("No network route to the speaker")?;
        if self.port == 0 { return Err("Speaker audio server is not ready".into()); }
        let session_id = self.audio.register(input).await?;
        let url = format!("http://{host}:{}/cast/audio/{session_id}", self.port);
        Ok(RegisterResult { session_id, url })
    }

    pub(crate) async fn audio_cast_input(&self, id: &str) -> Option<AudioCastInput> {
        self.audio.input(id).await
    }

    pub async fn stop_hls_session(&self, session_id: &str) -> bool {
        if session_id.starts_with("audio-") { return self.audio.stop(session_id).await; }
        if session_id.starts_with("ts-") {
            let removed = self.sessions.write().await.remove(session_id);
            if let Some(session) = removed.as_ref() {
                session.cancel.cancel();
            }
            return removed.is_some();
        }
        self.hls.stop_session(session_id).await
    }

    pub async fn stop_all_hls(&self) -> usize {
        self.audio.stop_all().await;
        {
            let mut map = self.sessions.write().await;
            map.retain(|_, session| {
                if session.cast.is_some() {
                    session.cancel.cancel();
                    return false;
                }
                true
            });
        }
        self.hls.stop_all().await
    }

    /// Marks the active cast's stream as in use. Casting status is polled every second while a cast
    /// runs, so a receiver paused for longer than the idle limit keeps its stream.
    pub async fn keep_alive(&self, session_id: &str) {
        if !session_id.starts_with("ts-") && !session_id.starts_with("audio-") {
            self.hls.touch_session(session_id).await;
        }
    }

    /// Marks what the player has open as used: a paused HLS film asks for nothing for hours.
    pub async fn keep_in_use(&self, ids: &[String]) {
        let mut map = self.sessions.write().await;
        for id in ids {
            if let Some(session) = map.get_mut(id) {
                session.last_used = Instant::now();
            }
        }
    }

    pub async fn gc_idle(&self) -> usize {
        const HLS_IDLE: Duration = Duration::from_secs(5 * 60);
        let now = Instant::now();
        let mut removed = {
            let mut map = self.sessions.write().await;
            let stale: Vec<String> = map
                .iter()
                .filter(|(_, s)| session_expired(s, now))
                .map(|(k, _)| k.clone())
                .collect();
            for k in &stale {
                // A response still streaming from it ends with it.
                if let Some(session) = map.remove(k) {
                    session.cancel.cancel();
                }
            }
            stale.len()
        };
        #[cfg(target_os = "linux")]
        {
            let mut map = self.local_files.write().await;
            let before = map.len();
            map.retain(|_, file| now.duration_since(file.created_at) <= PROXY_MAX_AGE);
            removed += before - map.len();
        }
        removed += self.hls.evict_idle(HLS_IDLE).await;
        removed += self.audio.gc().await;
        removed
    }
}

const PROXY_MAX_AGE: Duration = Duration::from_secs(3 * 60 * 60);

/// A relayed stream expires three hours after its last request and send; a cast conversion lasts as long as its cast.
fn session_expired(session: &Session, now: Instant) -> bool {
    session.cast.is_none()
        && Arc::strong_count(&session.streaming) == 1
        && now.duration_since(session.last_used) > PROXY_MAX_AGE
}

/// Keeps `session` alive for as long as `response` is still sending its body.
fn hold_while_streaming(session: &Session, response: Response) -> Response {
    let guard = session.streaming.clone();
    let (parts, body) = response.into_parts();
    let body = body.into_data_stream().map(move |chunk| {
        let _streaming = &guard;
        chunk
    });
    Response::from_parts(parts, Body::from_stream(body))
}

pub(crate) fn shutdown(app: &tauri::AppHandle) {
    use tauri::Manager;

    let state = app.state::<ProxyState>().inner().clone();
    tauri::async_runtime::block_on(async move {
        state.stop_all_hls().await;
    });
}

pub(crate) fn lan_ip() -> Option<String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let addr = socket.local_addr().ok()?;
    let ip = addr.ip();
    if ip.is_unspecified() || ip.is_loopback() {
        return None;
    }
    Some(ip.to_string())
}

/// Find the local interface IP that the OS would use to reach `target_host`.
/// Used so the URL we hand a cast device is on the same subnet as the device,
/// not the Tailscale/VPN interface that `lan_ip()` might pick up.
pub(crate) fn reachable_ip_for(target_host: &str) -> Option<String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    // DLNA passes the renderer as "ip:port"; read as a host name it fails to resolve and the VPN address wins.
    match target_host.parse::<std::net::SocketAddr>() {
        Ok(addr) => socket.connect(addr).ok()?,
        Err(_) => socket.connect((target_host, 1u16)).ok()?,
    }
    let addr = socket.local_addr().ok()?;
    let ip = addr.ip();
    if ip.is_unspecified() || ip.is_loopback() {
        return None;
    }
    Some(ip.to_string())
}

fn new_secret() -> Arc<str> {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()).into()
}

/// Only a cast may be asked for from another device. The relay listens on the whole network for
/// the receivers, and everything else it holds is for this computer alone.
fn may_ask(session: &Session, from: &axum::http::Extensions) -> bool {
    session.audience == Audience::Network
        || from
            .get::<axum::extract::ConnectInfo<SocketAddr>>()
            .is_some_and(|peer| peer.0.ip().to_canonical().is_loopback())
}

async fn handle_health() -> &'static str {
    "ok"
}

#[cfg(target_os = "linux")]
async fn handle_local_file(
    State(state): State<ProxyState>,
    Path(id_with_ext): Path<String>,
    method: Method,
    headers: HeaderMap,
) -> Response {
    let id = id_with_ext.trim_end_matches(".mp4");
    let path = {
        let files = state.local_files.read().await;
        match files.get(id) {
            Some(file) => file.path.clone(),
            None => return (StatusCode::NOT_FOUND, "trailer not found").into_response(),
        }
    };
    let mut file = match tokio::fs::File::open(&path).await {
        Ok(file) => file,
        Err(_) => return (StatusCode::NOT_FOUND, "trailer file missing").into_response(),
    };
    let len = match file.metadata().await {
        Ok(metadata) => metadata.len(),
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("trailer metadata: {error}"),
            )
                .into_response();
        }
    };
    let requested_range = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok());
    let (status, start, end) = match requested_range {
        Some(raw) => match parse_file_range(raw, len) {
            Some((start, end)) => (StatusCode::PARTIAL_CONTENT, start, end),
            None => {
                let mut response =
                    (StatusCode::RANGE_NOT_SATISFIABLE, Body::empty()).into_response();
                response.headers_mut().insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes */{len}")).unwrap(),
                );
                return response;
            }
        },
        None => (StatusCode::OK, 0, len),
    };
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return (StatusCode::INTERNAL_SERVER_ERROR, "trailer seek failed").into_response();
    }
    let content_len = end - start;
    let mut response_headers = HeaderMap::new();
    response_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    response_headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("video/mp4"));
    response_headers.insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&content_len.to_string()).unwrap(),
    );
    response_headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    response_headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Length, Content-Range, Accept-Ranges"),
    );
    if status == StatusCode::PARTIAL_CONTENT {
        response_headers.insert(
            header::CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {}-{}/{len}", start, end - 1)).unwrap(),
        );
    }
    if method == Method::HEAD {
        return (status, response_headers, Body::empty()).into_response();
    }
    let stream = tokio_util::io::ReaderStream::with_capacity(file.take(content_len), 64 * 1024);
    (status, response_headers, Body::from_stream(stream)).into_response()
}

#[cfg(any(target_os = "linux", test))]
fn parse_file_range(raw: &str, len: u64) -> Option<(u64, u64)> {
    if len == 0 {
        return None;
    }
    let spec = raw.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    if start.trim().is_empty() {
        let suffix = end.trim().parse::<u64>().ok()?.min(len);
        if suffix == 0 {
            return None;
        }
        return Some((len - suffix, len));
    }
    let start = start.trim().parse::<u64>().ok()?;
    if start >= len {
        return None;
    }
    let end = if end.trim().is_empty() {
        len
    } else {
        end.trim().parse::<u64>().ok()?.saturating_add(1).min(len)
    };
    (end > start).then_some((start, end))
}

fn split_playlist_url(url: &str) -> Option<(String, String, Option<String>)> {
    let (path_part, query) = match url.split_once('?') {
        Some((p, q)) => (p, Some(q.to_string())),
        None => (url, None),
    };
    let scheme_end = path_part.find("://")? + 3;
    let host_end = scheme_end + path_part[scheme_end..].find('/')?;
    let last_slash = path_part[host_end..].rfind('/').map(|i| i + host_end)?;
    let last_seg = &path_part[last_slash + 1..];
    if !last_seg.to_lowercase().ends_with(".m3u8") {
        return None;
    }
    let base = path_part[..last_slash].to_string();
    Some((base, last_seg.to_string(), query))
}

/** A manifest is a few kB, and only a text answer is ever buffered. */
const MANIFEST_PROBE_MAX: usize = 4 * 1024 * 1024;

/** Where a url's references are relative to, and the segment it names. Unlike [split_playlist_url]
 * this asks nothing of that segment: it is only used on an answer already known to be a manifest. */
fn playlist_parts(url: &str) -> Option<(String, String, Option<String>)> {
    let (path_part, query) = match url.split_once('?') {
        Some((p, q)) => (p, Some(q.to_string())),
        None => (url, None),
    };
    let scheme_end = path_part.find("://")? + 3;
    let host_end = scheme_end + path_part[scheme_end..].find('/')?;
    let last_slash = path_part[host_end..].rfind('/').map(|i| i + host_end)?;
    let last_seg = &path_part[last_slash + 1..];
    if last_seg.is_empty() {
        return None;
    }
    Some((path_part[..last_slash].to_string(), last_seg.to_string(), query))
}

/** True when a request names the manifest itself rather than something it refers to.
 *
 * A manifest whose url does not end in `.m3u8` is still served through the playlist route, and a
 * playlist is only read as HLS when its url or its content type says so. Everything else the
 * manifest names is left alone: segments are not manifests. */
fn names_the_manifest(session_url: &str, rest: &str) -> bool {
    playlist_parts(session_url)
        .map(|(_, last, _)| last == rest)
        .unwrap_or(false)
}

/** Serves a manifest from the playlist route when its url did not say it was one.
 *
 * Such a session was registered as a plain stream, and served as it stands its references resolve
 * against this proxy rather than the upstream, so playback stops at the first entry. */
async fn manifest_route(
    state: &ProxyState,
    session: &Session,
    id: &str,
    response: Response,
) -> Response {
    let Some((base, last, query)) = playlist_parts(&session.url) else {
        return response;
    };
    let qs = query.map(|q| format!("?{}", q)).unwrap_or_default();
    let route = || Redirect::temporary(&format!("/p/{}/{}{}", id, last, qs)).into_response();

    // Known to be a manifest already, so send it on rather than hand back the raw body.
    if session.base_url.is_some() {
        return route();
    }
    if response.status() != StatusCode::OK {
        return response;
    }
    let kind = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let declared = kind.contains("mpegurl");
    if !declared && !kind.starts_with("text/plain") {
        return response;
    }

    let (mut parts, body) = response.into_parts();
    let stated = parts
        .headers
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());
    if stated.map(|n| n > MANIFEST_PROBE_MAX).unwrap_or(false) {
        return Response::from_parts(parts, body);
    }
    let bytes = match to_bytes(body, MANIFEST_PROBE_MAX).await {
        Ok(bytes) => bytes,
        Err(_) => return (StatusCode::BAD_GATEWAY, "answer could not be read").into_response(),
    };
    // A manifest and an ordinary text answer both arrive as `text/plain`; the first line tells.
    if !declared {
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]);
        if !head.trim_start().starts_with("#EXTM3U") {
            // The read bytes are the body, so the stated length is replaced: it came from an
            // upstream that may have been compressed, and this is the decoded length.
            if let Ok(len) = HeaderValue::from_str(&bytes.len().to_string()) {
                parts.headers.insert("content-length", len);
            }
            return Response::from_parts(parts, Body::from(bytes));
        }
    }

    // Give the session the base its references are relative to, then send the client there.
    if let Some(held) = state.sessions.write().await.get_mut(id) {
        held.base_url = Some(base);
    }
    route()
}

fn guess_ct_from_url(url: &str) -> &'static str {
    let lower = url.split('?').next().unwrap_or(url).to_lowercase();
    if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
        return "video/mp4";
    }
    if lower.ends_with(".mkv") {
        return "video/x-matroska";
    }
    if lower.ends_with(".webm") {
        return "video/webm";
    }
    if lower.ends_with(".m3u8") {
        return "application/vnd.apple.mpegurl";
    }
    if lower.ends_with(".mpd") {
        return "application/dash+xml";
    }
    if lower.ends_with(".ts") {
        return "video/mp2t";
    }
    "video/mp4"
}

const PREBUFFER_MIN_BYTES: usize = 256 * 1024;
const PREBUFFER_MAX_BYTES: usize = 2 * 1024 * 1024;
const PREBUFFER_TIMEOUT: Duration = Duration::from_millis(2500);

fn start_prebuffer(
    opener: Opener,
    url: String,
    headers: HashMap<String, String>,
    requested_bytes: usize,
) -> watch::Receiver<PrebufferState> {
    let (tx, rx) = watch::channel(PrebufferState::Loading);
    let byte_limit = requested_bytes.clamp(PREBUFFER_MIN_BYTES, PREBUFFER_MAX_BYTES);
    tokio::spawn(async move {
        let state = match fetch_prebuffer_prefix(opener, &url, &headers, byte_limit).await {
            Ok(prefix) => {
                eprintln!(
                    "[harbor::proxy] playback prefix ready bytes={} total={}",
                    prefix.bytes.len(),
                    prefix.total_size
                );
                PrebufferState::Ready(Arc::new(prefix))
            }
            Err(reason) => {
                eprintln!("[harbor::proxy] playback prefix unavailable reason={reason}");
                PrebufferState::Failed
            }
        };
        tx.send_replace(state);
    });
    rx
}

async fn fetch_prebuffer_prefix(
    opener: Opener,
    url: &str,
    headers: &HashMap<String, String>,
    byte_limit: usize,
) -> Result<PreparedPrefix, &'static str> {
    let mut req = opener
        .client
        .get(url)
        .timeout(PREBUFFER_TIMEOUT)
        .header("range", format!("bytes=0-{}", byte_limit - 1));
    for (key, value) in headers {
        if key.eq_ignore_ascii_case("accept-encoding") || key.eq_ignore_ascii_case("range") {
            continue;
        }
        req = req.header(key, value);
    }
    let upstream = opener.send(req).await?;
    let status = upstream.status();
    if status != StatusCode::PARTIAL_CONTENT {
        return Err("range");
    }
    let total_size = upstream
        .headers()
        .get("content-range")
        .and_then(|value| value.to_str().ok())
        .and_then(content_range_total)
        .ok_or("size")?;
    if total_size == 0 {
        return Err("empty");
    }

    let mut response_headers = HeaderMap::new();
    for name in ["content-type", "etag", "last-modified", "cache-control"] {
        if let Some(value) = upstream.headers().get(name) {
            if let (Ok(name), Ok(value)) = (
                HeaderName::try_from(name),
                HeaderValue::from_bytes(value.as_bytes()),
            ) {
                response_headers.insert(name, value);
            }
        }
    }

    let total_capacity = usize::try_from(total_size).unwrap_or(usize::MAX);
    let mut bytes = Vec::with_capacity(byte_limit.min(total_capacity));
    let mut stream = upstream.bytes_stream();
    while bytes.len() < byte_limit {
        let Some(chunk) = stream.next().await else {
            break;
        };
        let chunk = chunk.map_err(|_| "body")?;
        let remaining = byte_limit - bytes.len();
        bytes.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
    }
    if bytes.is_empty() {
        return Err("empty");
    }
    Ok(PreparedPrefix {
        bytes,
        total_size,
        response_headers,
    })
}

fn content_range_total(value: &str) -> Option<u64> {
    let range = value.trim().strip_prefix("bytes ")?;
    let (bounds, total) = range.split_once('/')?;
    let (start, _) = bounds.split_once('-')?;
    if start != "0" {
        return None;
    }
    total.parse::<u64>().ok()
}

fn requested_prefix_len(headers: &HeaderMap, available: usize, total_size: u64) -> Option<usize> {
    let value = headers.get("range")?.to_str().ok()?.trim();
    let value = value.strip_prefix("bytes=")?;
    if value.contains(',') {
        return None;
    }
    let (start, end) = value.split_once('-')?;
    if start != "0" {
        return None;
    }
    let requested = if end.is_empty() {
        available
    } else {
        end.parse::<usize>().ok()?.saturating_add(1)
    };
    let representation_len = usize::try_from(total_size).unwrap_or(usize::MAX);
    let requested = requested.min(representation_len);
    (requested > 0 && requested <= available).then_some(requested)
}

fn prepared_prefix_response(session: &Session, headers: &HeaderMap) -> Option<Response> {
    let receiver = session.prebuffer.as_ref()?;
    // Prebuffering is an opportunistic fast path. The real player request must
    // never wait for it: if the prefix is not already complete, immediately
    // forward upstream below and let mpv own startup.
    let prepared = match receiver.borrow().clone() {
        PrebufferState::Ready(prefix) => prefix,
        PrebufferState::Loading | PrebufferState::Failed => return None,
    };
    let len = requested_prefix_len(headers, prepared.bytes.len(), prepared.total_size)?;
    let mut response_headers = prepared.response_headers.clone();
    response_headers.insert(
        HeaderName::from_static("content-length"),
        HeaderValue::from_str(&len.to_string()).ok()?,
    );
    response_headers.insert(
        HeaderName::from_static("content-range"),
        HeaderValue::from_str(&format!("bytes 0-{}/{}", len - 1, prepared.total_size)).ok()?,
    );
    response_headers.insert(
        HeaderName::from_static("accept-ranges"),
        HeaderValue::from_static("bytes"),
    );
    response_headers.insert(
        HeaderName::from_static("access-control-allow-origin"),
        HeaderValue::from_static("*"),
    );
    response_headers.insert(
        HeaderName::from_static("access-control-expose-headers"),
        HeaderValue::from_static("Content-Length, Content-Range"),
    );
    let mut response = Response::builder().status(StatusCode::PARTIAL_CONTENT);
    if let Some(out_headers) = response.headers_mut() {
        out_headers.extend(response_headers);
    }
    response
        .body(Body::from(prepared.bytes[..len].to_vec()))
        .ok()
}

/// Makes `token` the one response converting a cast stream and ends the previous one. A TV that
/// asks for the stream again (after a probe, a stall or its own retry) must not leave the earlier
/// conversion running: two FFmpeg processes would share the GPU encoder and the disk for nothing.
fn take_over_response(
    current: &std::sync::Mutex<Option<tokio_util::sync::CancellationToken>>,
    token: tokio_util::sync::CancellationToken,
) {
    let previous = current.lock().ok().and_then(|mut slot| slot.replace(token));
    if let Some(previous) = previous {
        previous.cancel();
    }
}

/// The start a DLNA `TimeSeekRange.dlna.org` request asks for: `npt=123.4-` or `npt=0:02:03.4-...`.
fn requested_npt_start(value: &str) -> Option<f64> {
    let start = value.trim().strip_prefix("npt=")?.split('-').next()?.trim();
    let mut total = 0.0;
    for part in start.split(':') {
        total = total * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(total).filter(|s| s.is_finite() && *s >= 0.0)
}

/// How far into a time-seekable cast stream the renderer asks to start, on its clock that reads zero at `seek_sec`.
fn time_seek_offset(request: &HeaderMap, job: &CastJob) -> Option<f64> {
    let left = job.duration_sec? - job.seek_sec;
    let asked = request
        .get("timeseekrange.dlna.org")
        .and_then(|v| v.to_str().ok())
        .and_then(requested_npt_start)?;
    (asked < left).then_some(asked)
}

/// No data and no length, like the live GET: a UE40H6400 reads `Content-Length: 0` as an empty file and fails the load.
fn unknown_length_body() -> Body {
    Body::from_stream(futures_util::stream::empty::<Result<axum::body::Bytes, std::io::Error>>())
}

type CastTsProcess = (tokio::process::Child, tokio_util::io::ReaderStream<Box<dyn tokio::io::AsyncRead + Send + Unpin>>);

/// Starts the conversion behind [`serve_cast_ts`] and returns it with its output.
fn spawn_cast_ts(
    ffmpeg: &std::path::Path,
    job: &CastJob,
    caps: &crate::cast_transcode::FfmpegCaps,
) -> Result<CastTsProcess, String> {
    let mut cmd = tokio::process::Command::new(ffmpeg);
    // The receiver's reading paces the conversion through the pipe, so no read-rate limit.
    cmd.args(job.input_args(false, caps))
        .args(&job.plan.output)
        .args(["-f", "mpegts", "-mpegts_flags", "+resend_headers+initial_discontinuity", "-muxdelay", "0", "pipe:1"]);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd.kill_on_drop(true)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    crate::proc_guard::configure_command(&mut cmd);
    let mut child = cmd.spawn().map_err(|error| format!("ffmpeg spawn failed: {error}"))?;
    crate::proc_guard::adopt(&child);
    eprintln!(
        "[harbor::proxy] cast MPEG-TS started seek={:.1} video={} audio={}",
        job.seek_sec, job.plan.summary.video, job.plan.summary.audio
    );
    if let Some(stderr) = crate::child_pipe::take_stderr(&mut child) {
        crate::cast_hls::watch_stderr(stderr, job.stats.clone(), "cast-ts");
    }
    let stdout = crate::child_pipe::take_stdout(&mut child).ok_or("ffmpeg stdout missing")?;
    Ok((child, tokio_util::io::ReaderStream::with_capacity(stdout, 64 * 1024)))
}

/// One continuous MPEG-TS response converted on the fly. A HEAD request (receivers probe before
/// they play) is answered without starting FFmpeg.
async fn serve_cast_ts(
    job: Arc<CastJob>,
    cancel: tokio_util::sync::CancellationToken,
    current: Arc<std::sync::Mutex<Option<tokio_util::sync::CancellationToken>>>,
    request: &HeaderMap,
    head: bool,
) -> Response {
    let mut headers = HeaderMap::new();
    // Only DLNA renderers get this stream, and MPEG-TS is video/mpeg to them.
    headers.insert("content-type", HeaderValue::from_static("video/mpeg"));
    headers.insert("cache-control", HeaderValue::from_static("no-cache"));
    headers.insert("transferMode.dlna.org", HeaderValue::from_static("Streaming"));
    // A TV remote seeks only a stream that offers time-seek (OP=10); FFmpeg then restarts at the asked time.
    headers.insert(
        "contentFeatures.dlna.org",
        HeaderValue::from_static(if job.duration_sec.is_some() {
            "DLNA.ORG_OP=10;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000"
        } else {
            "DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000"
        }),
    );
    headers.insert("access-control-allow-origin", HeaderValue::from_static("*"));
    let job = match (time_seek_offset(request, &job), job.duration_sec) {
        (Some(offset), Some(duration)) => {
            let left = duration - job.seek_sec;
            if let Ok(range) = HeaderValue::from_str(&format!("npt={offset:.3}-{left:.3}/{left:.3}")) {
                headers.insert("TimeSeekRange.dlna.org", range);
            }
            Arc::new(job.starting_later(offset))
        }
        _ => job,
    };
    if head {
        return (StatusCode::OK, headers, unknown_length_body()).into_response();
    }
    let Some(ffmpeg) = crate::transcode::locate_ffmpeg() else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "ffmpeg not found").into_response();
    };
    // Ends with the cast (the session token) or with the next request for this stream.
    let response = cancel.child_token();
    take_over_response(&current, response.clone());
    let caps = crate::cast_transcode::caps().await;
    let running = match spawn_cast_ts(&ffmpeg, &job, &caps) {
        Ok(running) => running,
        Err(error) => return (StatusCode::INTERNAL_SERVER_ERROR, error).into_response(),
    };
    // The stream owns the child: when the receiver disconnects or the cast is stopped, dropping the
    // body kills FFmpeg.
    let body = futures_util::stream::unfold(
        (running, job.on_processor(), caps, ffmpeg),
        |(mut running, mut software, caps, ffmpeg)| async move {
            loop {
                if let Some(chunk) = running.1.next().await {
                    // Once something was sent, starting over would repeat it.
                    software = None;
                    return Some((chunk, (running, software, caps, ffmpeg)));
                }
                let job = software.take()?;
                eprintln!("[harbor::proxy] conversion on the graphics card failed, using the processor");
                job.note_on_processor();
                running = spawn_cast_ts(&ffmpeg, &job, &caps)
                    .inspect_err(|error| eprintln!("[harbor::proxy] {error}"))
                    .ok()?;
            }
        },
    )
    .take_until(response.cancelled_owned());
    (StatusCode::OK, headers, Body::from_stream(body)).into_response()
}

/// The same as [handle_stream]; the name is there for players that judge a file by its ending.
async fn handle_named(
    state: State<ProxyState>,
    Path((id, _name)): Path<(String, String)>,
    method: axum::http::Method,
    from: axum::http::Extensions,
    headers: HeaderMap,
) -> Response {
    handle_stream(state, Path(id), method, from, headers).await
}

async fn handle_stream(
    State(state): State<ProxyState>,
    Path(id_with_ext): Path<String>,
    method: axum::http::Method,
    from: axum::http::Extensions,
    headers: HeaderMap,
) -> Response {
    let id = id_with_ext.trim_end_matches(".ts").to_string();
    let ua = headers
        .get("user-agent")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(no-ua)");
    let range = headers
        .get("range")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(no-range)");
    eprintln!("[harbor::proxy] req id={id} ua={ua} range={range}");
    let Some(session) = state.touch_session(&id).await.filter(|s| may_ask(s, &from)) else {
        return (StatusCode::NOT_FOUND, "session not found").into_response();
    };

    if let Some(job) = session.cast.clone() {
        return serve_cast_ts(job, session.cancel.clone(), session.current_response.clone(), &headers, method == axum::http::Method::HEAD).await;
    }

    if session.transcode {
        let response = handle_transcode(
            &session.url,
            session.audio_url.as_deref(),
            &session.headers,
            &session.profile,
            session.burn_sub.as_ref(),
        )
        .await;
        return hold_while_streaming(&session, response);
    }

    if let Some(response) = prepared_prefix_response(&session, &headers) {
        eprintln!("[harbor::proxy] served playback prefix id={id}");
        return response;
    }

    let response = forward_upstream(&state, &session, &id, &session.url, &headers, false).await;
    // A guarded playlist already came back with every address in it routed.
    let response = if session.audience == Audience::Guarded {
        response
    } else {
        manifest_route(&state, &session, &id, response).await
    };
    hold_while_streaming(&session, response)
}

/** Marks a path that carries the whole address of something a manifest names. */
const NAMED_TARGET: &str = "~";

/// The mark that says this relay wrote `url` into a playlist of session `id` itself.
fn mark(secret: &str, id: &str, url: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{secret}\n{id}\n{url}"));
    URL_SAFE_NO_PAD.encode(&digest[..15])
}

/** The address inside a `~/<mark>/<address>/<name>` path, the form [route_references] writes, with
 * `list` before the name for another list. An address with a wrong mark was made up by somebody
 * else, and is not fetched: it would be asked for with the source's headers. */
fn named_target(rest: &str, secret: &str, id: &str) -> Option<String> {
    let mut parts = rest.strip_prefix(NAMED_TARGET)?.strip_prefix('/')?.split('/');
    let (marked, coded) = (parts.next()?, parts.next()?);
    let bytes = URL_SAFE_NO_PAD.decode(coded).ok()?;
    let address = std::str::from_utf8(&bytes).ok()?;
    if mark(secret, id, address) != marked {
        return None;
    }
    let url = reqwest::Url::parse(address).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

/** Marks an address that a manifest names as another manifest, whatever its url or answer says. */
const NAMED_LIST: &str = "list";

fn names_a_list(rest: &str) -> bool {
    let parts: Vec<_> = rest.split('/').collect();
    matches!(parts[..], [NAMED_TARGET, _, _, NAMED_LIST, _])
}

fn is_playlist(body: &[u8]) -> bool {
    body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body).trim_ascii_start().starts_with(b"#EXTM3U")
}

/** Sends everything a manifest names through this session.
 *
 * A full address would otherwise be opened by the player itself, without the headers the source
 * asked for, and one that starts at the site's root would be looked for on this proxy. The last
 * part of the name is kept, since players judge a segment by its extension. */
fn route_references(body: &str, id: &str, secret: &str, manifest: &reqwest::Url) -> String {
    let routed = |reference: &str, is_list: bool| -> Option<String> {
        let url = manifest.join(reference.trim()).ok()?;
        if !matches!(url.scheme(), "http" | "https") {
            return None;
        }
        let name = url.path().rsplit('/').next().filter(|n| !n.is_empty());
        Some(format!(
            "/p/{id}/{NAMED_TARGET}/{}/{}{}/{}",
            mark(secret, id, url.as_str()),
            URL_SAFE_NO_PAD.encode(url.as_str()),
            if is_list { format!("/{NAMED_LIST}") } else { String::new() },
            name.unwrap_or("media")
        ))
    };
    let mut out = String::with_capacity(body.len() * 2);
    let mut list_follows = false;
    for line in body.split_inclusive('\n') {
        let text = line.trim_end();
        if text.is_empty() {
            out.push_str(line);
        } else if !text.starts_with('#') {
            let is_list = std::mem::take(&mut list_follows);
            out.push_str(&routed(text, is_list).unwrap_or_else(|| text.to_string()));
            out.push_str(&line[text.len()..]);
        } else {
            list_follows |= text.starts_with("#EXT-X-STREAM-INF:");
            let is_list = text.starts_with("#EXT-X-MEDIA:")
                || text.starts_with("#EXT-X-I-FRAME-STREAM-INF:");
            let start = text.find("URI=\"").map(|i| i + 5);
            let end = start.and_then(|i| text[i..].find('"').map(|n| n + i));
            match start.zip(end).and_then(|(a, b)| Some((a, b, routed(&text[a..b], is_list)?))) {
                Some((a, b, url)) => {
                    out.push_str(&line[..a]);
                    out.push_str(&url);
                    out.push_str(&line[b..]);
                }
                None => out.push_str(line),
            }
        }
    }
    out
}

async fn handle_playlist(
    State(state): State<ProxyState>,
    Path((id, rest)): Path<(String, String)>,
    from: axum::http::Extensions,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    let ua = headers
        .get("user-agent")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(no-ua)");
    let range = headers
        .get("range")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(no-range)");
    eprintln!("[harbor::proxy] playlist req id={id} path={rest} ua={ua} range={range}");
    let Some(session) = state.touch_session(&id).await.filter(|s| may_ask(s, &from)) else {
        return (StatusCode::NOT_FOUND, "session not found").into_response();
    };
    if rest.starts_with(&format!("{NAMED_TARGET}/")) {
        return match named_target(&rest, &state.secret, &id) {
            Some(target) => {
                // A guarded answer is looked at itself.
                let is_manifest = session.audience != Audience::Guarded && names_a_list(&rest);
                forward_upstream(&state, &session, &id, &target, &headers, is_manifest).await
            }
            None => (StatusCode::NOT_FOUND, "not named by the playlist").into_response(),
        };
    }
    let base = match session.base_url.as_deref() {
        Some(b) => b,
        None => return (StatusCode::NOT_FOUND, "not a playlist session").into_response(),
    };
    let is_manifest = session.audience != Audience::Guarded && names_the_manifest(&session.url, &rest);
    // Everything else a playlist names comes back marked, so nothing else is asked for here.
    if session.audience == Audience::Network && !session.headers.is_empty() && !is_manifest {
        return (StatusCode::NOT_FOUND, "not named by the playlist").into_response();
    }
    // As it was written: a decoded `%2F` or `%3F` would name something else.
    let written = uri.path().strip_prefix(&format!("/p/{id}/")).unwrap_or(&rest);
    let qs = uri.query().map(|q| format!("?{}", q)).unwrap_or_default();
    let upstream_url = if written.starts_with(&format!("{}/", stream_guard::NAMED_SITE)) {
        match state.on_named_site(written, &id) {
            Some(address) => address + &qs,
            None => return (StatusCode::NOT_FOUND, "not named by the description").into_response(),
        }
    } else {
        format!("{}/{}{}", base, written, qs)
    };
    forward_upstream(&state, &session, &id, &upstream_url, &headers, is_manifest).await
}

/// Some sites refuse a request that doesn't say where it ends, which is how mpv always asks. For
/// those the stream is fetched in pieces of this size and sent on as one.
const PIECE_BYTES: u64 = 8 * 1024 * 1024;

/// Where an open-ended request starts, or None for one that names its end.
fn open_ended_start(headers: &HeaderMap) -> Option<u64> {
    let Some(range) = headers.get("range") else {
        return Some(0);
    };
    range.to_str().ok()?.trim().strip_prefix("bytes=")?.strip_suffix('-')?.parse().ok()
}

fn piece_range(start: u64) -> String {
    format!("bytes={}-{}", start, start.saturating_add(PIECE_BYTES - 1))
}

/// The first piece from `start` on and the whole stream's size, when the site gives pieces.
async fn first_piece(
    opener: &Opener,
    request: reqwest::RequestBuilder,
    start: u64,
) -> Option<(reqwest::Response, u64)> {
    let request = request.header("range", piece_range(start));
    let piece = opener.send(request).await.ok()?;
    if piece.status() != StatusCode::PARTIAL_CONTENT {
        return None;
    }
    let range = piece.headers().get("content-range")?.to_str().ok()?;
    let total = range.rsplit('/').next()?.trim().parse::<u64>().ok()?;
    (range.trim().starts_with(&format!("bytes {start}-")) && total > start).then_some((piece, total))
}

/// `first`, then the pieces after it, each asked for only once the one before has been read.
fn joined_pieces(
    opener: Opener,
    request: reqwest::RequestBuilder,
    first: reqwest::Response,
    start: u64,
    total: u64,
) -> Body {
    let starts = (1..)
        .map(move |n: u64| start + n * PIECE_BYTES)
        .take_while(move |at| *at < total);
    let rest = futures_util::stream::iter(starts)
        .then(move |at| {
            let opener = opener.clone();
            let request = request.try_clone();
            async move {
                let request = request.ok_or_else(|| std::io::Error::other("request"))?;
                let request = request.header("range", piece_range(at));
                let piece = opener
                    .send(request)
                    .await
                    .map_err(std::io::Error::other)?;
                if piece.status() != StatusCode::PARTIAL_CONTENT {
                    return Err(std::io::Error::other("piece refused"));
                }
                Ok(piece.bytes_stream().map_err(std::io::Error::other))
            }
        })
        .try_flatten();
    Body::from_stream(first.bytes_stream().map_err(std::io::Error::other).chain(rest))
}

async fn forward_upstream(
    state: &ProxyState,
    session: &Session,
    id: &str,
    upstream_url: &str,
    headers: &HeaderMap,
    is_manifest: bool,
) -> Response {
    let opener = state.opener(session, id);
    let session_keys: std::collections::HashSet<String> =
        session.headers.keys().map(|k| k.to_lowercase()).collect();
    // NOTE: do NOT forward `accept-encoding` — reqwest manages compression
    // itself and rejects manual setting of this header (the noisy warning we
    // were seeing). The client gets the upstream encoding handled.
    let request = |address: &str| {
        let mut req = state.client.get(address);
        for forward in [
            "accept",
            "user-agent",
            "referer",
            "origin",
            "if-range",
            "if-none-match",
            "if-modified-since",
        ] {
            if session_keys.contains(forward) {
                continue;
            }
            if let Some(val) = headers.get(forward) {
                req = req.header(forward, val);
            }
        }
        for (k, v) in &session.headers {
            if k.to_lowercase() == "accept-encoding" {
                continue;
            }
            req = req.header(k, v);
        }
        req
    };
    // The range is added apart, so that the same request can be sent again with another.
    let own_range = session_keys.contains("range");
    let range = headers.get("range").filter(|_| !own_range);
    let ranged = |address: &str| match range {
        Some(range) => request(address).header("range", range),
        None => request(address),
    };
    let for_pieces = (!is_manifest && !own_range).then(|| request(upstream_url));

    let guarded = session.audience == Audience::Guarded;
    // Only for parts of the video itself: a playlist may be sent somewhere else each time.
    let of_film = guarded && range.is_some() && upstream_url == session.url;
    let known = match &*session.end() {
        End::At(end) if of_film => Some(end.clone()),
        _ => None,
    };
    let mut answer = None;
    if let Some(end) = known {
        answer = opener
            .send(ranged(&end))
            .await
            .ok()
            .filter(|there| there.status() == StatusCode::PARTIAL_CONTENT);
        if answer.is_none() {
            *session.end() = End::NotAgain;
        }
    }
    let patient = guarded && session.waits_for(upstream_url);
    let mut upstream = match answer {
        Some(there) => there,
        None => match stream_guard::send(&opener, ranged(upstream_url), patient).await {
            Ok(r) => r,
            Err(e) => {
                return (StatusCode::BAD_GATEWAY, format!("upstream error: {}", e)).into_response();
            }
        },
    };
    if upstream_url == session.url {
        session.reached.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    if of_film && upstream.status() == StatusCode::PARTIAL_CONTENT {
        let mut end = session.end();
        if matches!(*end, End::Unknown) && upstream.url().as_str() != session.url {
            *end = End::At(upstream.url().to_string());
        }
    }
    let mut pieces = None;
    if upstream.status() == StatusCode::FORBIDDEN {
        if let (Some(request), Some(start)) = (for_pieces, open_ended_start(headers)) {
            let first = request.try_clone();
            if let Some(first) = first {
                if let Some((piece, total)) =
                    first_piece(&opener, first, start).await
                {
                    upstream = piece;
                    pieces = Some((request, start, total));
                }
            }
        }
    }

    let status = if pieces.is_some() && headers.get("range").is_none() {
        StatusCode::OK
    } else {
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY)
    };
    let upstream_ct = upstream
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    let upstream_cr = upstream
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    let upstream_cl = upstream
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    eprintln!(
        "[harbor::proxy] upstream status={} ct={} content-range={} content-length={}",
        status, upstream_ct, upstream_cr, upstream_cl
    );
    let mut response_headers = HeaderMap::new();
    for forward in [
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "etag",
        "last-modified",
        "cache-control",
    ] {
        if let Some(val) = upstream.headers().get(forward) {
            if let (Ok(name), Ok(value)) = (
                HeaderName::try_from(forward),
                HeaderValue::from_bytes(val.as_bytes()),
            ) {
                response_headers.insert(name, value);
            }
        }
    }
    // Cast receivers reject `application/octet-stream` for video — force-set
    // a reasonable video MIME if the upstream is unhelpful. The URL extension
    // is the best hint we have.
    let needs_ct_override = response_headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.starts_with("application/octet-stream") || ct.starts_with("binary/"))
        .unwrap_or(true);
    // A player on this computer looks at the bytes; a wrong type would only mislead it.
    if needs_ct_override && !guarded {
        let ct = guess_ct_from_url(upstream_url);
        if let Ok(value) = HeaderValue::from_str(ct) {
            response_headers.insert(HeaderName::from_static("content-type"), value);
            eprintln!("[harbor::proxy] forced content-type={ct} (upstream was {upstream_ct})");
        }
    }
    if response_headers.get("accept-ranges").is_none() {
        response_headers.insert(
            HeaderName::from_static("accept-ranges"),
            HeaderValue::from_static("bytes"),
        );
    }
    response_headers.insert(
        HeaderName::from_static("access-control-allow-origin"),
        HeaderValue::from_static("*"),
    );
    response_headers.insert(
        HeaderName::from_static("access-control-allow-headers"),
        HeaderValue::from_static("Content-Type, Accept-Encoding, Range"),
    );
    response_headers.insert(
        HeaderName::from_static("access-control-expose-headers"),
        HeaderValue::from_static("Content-Length, Content-Range"),
    );

    let body_ct = response_headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let says_list = body_ct.contains("mpegurl")
        || upstream_url
            .split('?')
            .next()
            .unwrap_or("")
            .to_lowercase()
            .ends_with(".m3u8");
    let named_playlist = is_manifest || says_list;
    let is_dash = guarded
        && (body_ct.contains("dash+xml") || upstream_url
                .split('?')
                .next()
                .is_some_and(|path| path.to_lowercase().ends_with(".mpd")));
    let upstream = if guarded && !named_playlist && pieces.is_none() {
        stream_guard::Peeked::read(upstream).await
    } else {
        stream_guard::Peeked::unread(upstream)
    };

    if (named_playlist && upstream.is_success()) || upstream.is_playlist() {
        let looks_like_one = upstream.is_playlist();
        let manifest = upstream.url().clone();
        let original = match upstream.bytes().await {
            Ok(b) => b,
            Err(e) => {
                return (StatusCode::BAD_GATEWAY, format!("body read: {}", e)).into_response();
            }
        };
        // Some lists name a subtitle file where another list belongs. That goes on as it is.
        let is_list = says_list || looks_like_one || is_playlist(&original);
        let status = if is_list && status == StatusCode::PARTIAL_CONTENT { StatusCode::OK } else { status };
        let bytes = if is_list {
            // Rewritten, so its size and its parts are no longer the upstream's.
            for name in ["content-range", "accept-ranges", "etag", "last-modified"] {
                response_headers.remove(name);
            }
            response_headers.insert(
                HeaderName::from_static("cache-control"),
                HeaderValue::from_static("no-cache"),
            );
            response_headers.insert(
                HeaderName::from_static("content-type"),
                HeaderValue::from_static("application/x-mpegURL"),
            );
            let written = String::from_utf8_lossy(&original);
            // The names of the codecs are for receivers that ask for them; they are only a guess.
            let mut rewritten = if guarded { written.into_owned() } else { inject_hls_codecs(&written) };
            // Also for a stream without headers of its own: a TV would look for `/hls/1.ts` on this
            // proxy, and for everything else where the list was before it was moved.
            // And for a video whose way is looked at: a list can name a device in the home.
            if !guarded || !session.headers.is_empty() || state.home.watches(&session.url) {
                rewritten = route_references(&rewritten, id, &state.secret, &manifest);
            }
            rewritten.into_bytes()
        } else {
            original
        };
        response_headers.remove("content-length");
        response_headers.insert(
            HeaderName::from_static("content-length"),
            HeaderValue::from_str(&bytes.len().to_string()).unwrap(),
        );
        let mut resp = Response::builder().status(status);
        if let Some(h) = resp.headers_mut() {
            h.extend(response_headers);
        }
        return resp.body(Body::from(bytes)).unwrap_or_else(|_| {
            (StatusCode::INTERNAL_SERVER_ERROR, "response build failed").into_response()
        });
    }

    if is_dash && upstream.is_success() && state.home.watches(&session.url) {
        let there = upstream.url().clone();
        let description = match upstream.bytes().await {
            Ok(bytes) => bytes,
            Err(e) => {
                return (StatusCode::BAD_GATEWAY, format!("body read: {}", e)).into_response();
            }
        };
        let written = String::from_utf8_lossy(&description);
        let named = crate::home_way::named_in_dash(&written, &there);
        let mut looked_at = std::collections::HashSet::new();
        for (_, url) in &named {
            if looked_at.insert(crate::home_way::place(url)) && !opener.may_open(url).await {
                return (StatusCode::BAD_GATEWAY, "leads to a device in the home").into_response();
            }
        }
        let description = state.guard_named(&written, &named, id, &there, there.as_str() != upstream_url);
        // It may have come compressed, and this is what it says.
        response_headers.insert(
            HeaderName::from_static("content-length"),
            HeaderValue::from(description.len()),
        );
        let mut resp = Response::builder().status(status);
        if let Some(h) = resp.headers_mut() {
            h.extend(response_headers);
        }
        return resp.body(Body::from(description)).unwrap_or_else(|_| {
            (StatusCode::INTERNAL_SERVER_ERROR, "response build failed").into_response()
        });
    }

    let body = match pieces {
        Some((request, start, total)) => {
            response_headers.insert(
                HeaderName::from_static("content-length"),
                HeaderValue::from(total - start),
            );
            response_headers.remove("content-range");
            if status == StatusCode::PARTIAL_CONTENT {
                if let Ok(range) =
                    HeaderValue::from_str(&format!("bytes {start}-{}/{total}", total - 1))
                {
                    response_headers.insert(HeaderName::from_static("content-range"), range);
                }
            }
            joined_pieces(opener, request, upstream.into_response(), start, total)
        }
        None => upstream.into_body(),
    };
    let mut resp = Response::builder().status(status);
    if let Some(h) = resp.headers_mut() {
        h.extend(response_headers);
    }
    resp.body(body).unwrap_or_else(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "response build failed").into_response()
    })
}

fn inject_hls_codecs(body: &str) -> String {
    const CODECS: &str = "avc1.640029,mp4a.40.2";
    let mut out = String::with_capacity(body.len() + 64);
    for line in body.split_inclusive('\n') {
        if line.starts_with("#EXT-X-STREAM-INF:") && !line.contains("CODECS=") {
            let (tag, rest) = line.split_at("#EXT-X-STREAM-INF:".len());
            out.push_str(tag);
            out.push_str("CODECS=\"");
            out.push_str(CODECS);
            out.push_str("\",");
            out.push_str(rest);
        } else {
            out.push_str(line);
        }
    }
    out
}

#[tauri::command]
pub async fn proxy_register(
    args: RegisterArgs,
    state: tauri::State<'_, ProxyState>,
) -> Result<RegisterResult, String> {
    Ok(state.register(args).await)
}

#[tauri::command]
pub async fn proxy_unregister(
    session_id: String,
    state: tauri::State<'_, ProxyState>,
) -> Result<(), String> {
    state.unregister(&session_id).await;
    Ok(())
}

#[tauri::command]
pub async fn proxy_gc_idle(
    in_use: Option<Vec<String>>,
    state: tauri::State<'_, ProxyState>,
) -> Result<usize, String> {
    state.keep_in_use(&in_use.unwrap_or_default()).await;
    Ok(state.gc_idle().await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_renderer_given_as_ip_and_port_still_picks_the_route_to_it() {
        let Some(lan) = if_addrs::get_if_addrs()
            .unwrap_or_default()
            .into_iter()
            .find_map(|iface| match iface.ip() {
                std::net::IpAddr::V4(v4) if v4.is_private() => Some(v4.to_string()),
                _ => None,
            })
        else {
            return;
        };
        assert_eq!(reachable_ip_for(&format!("{lan}:7676")).as_deref(), Some(lan.as_str()));
        assert_eq!(reachable_ip_for(&lan).as_deref(), Some(lan.as_str()));
        assert_eq!(reachable_ip_for("not a host:7676"), None);
    }

    fn session_at(last_used: Instant, cast: Option<Arc<CastJob>>) -> Session {
        Session {
            audience: Audience::Network,
            url: "https://media.example/film.mkv".into(),
            audio_url: None,
            base_url: None,
            headers: HashMap::new(),
            transcode: cast.is_some(),
            profile: TranscodeProfile::default(),
            burn_sub: None,
            prebuffer: None,
            last_used,
            streaming: Default::default(),
            cast,
            cancel: tokio_util::sync::CancellationToken::new(),
            current_response: Default::default(),
            end: Default::default(),
            reached: Default::default(),
        }
    }

    #[test]
    fn a_new_request_for_a_cast_stream_ends_the_previous_conversion() {
        let session = tokio_util::sync::CancellationToken::new();
        let current = std::sync::Mutex::new(None);
        let first = session.child_token();
        take_over_response(&current, first.clone());
        assert!(!first.is_cancelled());
        let second = session.child_token();
        take_over_response(&current, second.clone());
        assert!(first.is_cancelled(), "the earlier FFmpeg stops");
        assert!(!second.is_cancelled());
        // Stopping the cast still ends whichever response is running.
        session.cancel();
        assert!(second.is_cancelled());
    }

    #[tokio::test]
    async fn a_head_for_a_cast_stream_declares_no_length() {
        use axum::body::HttpBody;
        let options = crate::cast_transcode::CastOptions::default();
        let plan = crate::cast_transcode::build_plan(
            &crate::cast_transcode::PlanInput {
                probe: None,
                options: &options,
                audio_ordinal: 0,
                burn_sub: None,
                burn_bitmap: None,
                force_video_encode: false,
                limits: Default::default(),
            },
            &Default::default(),
        );
        let job = Arc::new(CastJob {
            url: "https://media.example/film.mkv".into(),
            headers: HashMap::new(),
            seek_sec: 0.0,
            fast_seek: false,
            plan,
            stats: Default::default(),
            duration_sec: None,
        });
        let response = serve_cast_ts(job, Default::default(), Default::default(), &HeaderMap::new(), true).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.headers().get("content-length").is_none());
        assert_eq!(response.body().size_hint().exact(), None, "axum would otherwise send Content-Length: 0");
    }

    #[test]
    fn a_running_cast_stream_never_ages_out() {
        let Some(long_ago) = Instant::now().checked_sub(PROXY_MAX_AGE + Duration::from_secs(60)) else {
            return;
        };
        let options = crate::cast_transcode::CastOptions::default();
        let plan = crate::cast_transcode::build_plan(
            &crate::cast_transcode::PlanInput {
                probe: None,
                options: &options,
                audio_ordinal: 0,
                burn_sub: None,
                burn_bitmap: None,
                force_video_encode: false,
                limits: Default::default(),
            },
            &Default::default(),
        );
        let job = Arc::new(CastJob {
            url: "C:/Films/film.mkv".into(),
            headers: HashMap::new(),
            seek_sec: 0.0,
            fast_seek: false,
            plan,
            stats: Default::default(),
            duration_sec: None,
        });
        let now = Instant::now();
        assert!(session_expired(&session_at(long_ago, None), now), "a relayed stream still expires");
        assert!(!session_expired(&session_at(long_ago, Some(job)), now), "a cast stream lasts as long as its cast");
        assert!(!session_expired(&session_at(now, None), now));
    }

    #[tokio::test]
    async fn cleanup_keeps_a_relayed_stream_that_is_still_fetched_or_sending() {
        let Some(long_ago) = Instant::now().checked_sub(PROXY_MAX_AGE + Duration::from_secs(60)) else {
            return;
        };
        let state = ProxyState::placeholder();
        let sending = session_at(long_ago, None);
        let response = hold_while_streaming(&sending, (StatusCode::OK, "bytes").into_response());
        {
            let mut map = state.sessions.write().await;
            map.insert("idle".into(), session_at(long_ago, None));
            map.insert("fetched".into(), session_at(long_ago, None));
            map.insert("sending".into(), sending);
        }
        assert!(state.touch_session("fetched").await.is_some());
        state.gc_idle().await;
        {
            let map = state.sessions.read().await;
            assert!(!map.contains_key("idle"), "an abandoned session is dropped");
            assert!(map.contains_key("fetched"), "a request marks the session as used");
            assert!(map.contains_key("sending"), "a response still playing keeps its session");
        }
        drop(response);
        state.gc_idle().await;
        assert!(!state.sessions.read().await.contains_key("sending"), "once the response ends, idle time counts");
    }

    #[tokio::test]
    async fn cleanup_keeps_what_the_player_has_open_however_long_it_is_paused() {
        let Some(long_ago) = Instant::now().checked_sub(PROXY_MAX_AGE + Duration::from_secs(60)) else {
            return;
        };
        let state = ProxyState::placeholder();
        {
            let mut map = state.sessions.write().await;
            map.insert("paused".into(), session_at(long_ago, None));
            map.insert("closed".into(), session_at(long_ago, None));
        }
        state.keep_in_use(&["paused".into(), "unknown".into()]).await;
        state.gc_idle().await;
        let map = state.sessions.read().await;
        assert!(map.contains_key("paused"), "a paused film goes on");
        assert_eq!(map.len(), 1, "what nobody has open is dropped");
    }

    #[test]
    fn a_remote_seek_restarts_the_conversion_at_the_asked_time() {
        let options = crate::cast_transcode::CastOptions::default();
        let burn = ("C:/subs/film.srt".to_string(), "Fontsize=11".to_string());
        let plan = crate::cast_transcode::build_plan(
            &crate::cast_transcode::PlanInput {
                probe: None,
                options: &options,
                audio_ordinal: 0,
                burn_sub: Some(&burn),
                burn_bitmap: None,
                force_video_encode: true,
                limits: Default::default(),
            },
            &Default::default(),
        );
        let job = CastJob {
            url: "https://example.test/film.mkv".into(),
            headers: HashMap::new(),
            seek_sec: 600.0,
            fast_seek: false,
            plan,
            stats: Default::default(),
            duration_sec: Some(5400.0),
        };
        let asking = |value: &str| {
            let mut headers = HeaderMap::new();
            headers.insert("TimeSeekRange.dlna.org", HeaderValue::from_str(value).unwrap());
            headers
        };
        assert_eq!(time_seek_offset(&asking("npt=120-"), &job), Some(120.0));
        assert_eq!(time_seek_offset(&asking("npt=0:10:00.000-"), &job), Some(600.0));
        assert_eq!(time_seek_offset(&asking("npt=4800-"), &job), None, "past the end");
        assert_eq!(time_seek_offset(&asking("npt=now-"), &job), None);
        assert_eq!(time_seek_offset(&HeaderMap::new(), &job), None);
        let live = CastJob { duration_sec: None, ..job.clone() };
        assert_eq!(time_seek_offset(&asking("npt=120-"), &live), None);

        let later = job.starting_later(120.0);
        assert_eq!(later.seek_sec, 720.0);
        let vf = later.plan.output.iter().skip_while(|a| *a != "-vf").nth(1).unwrap();
        assert!(vf.starts_with("setpts=PTS+120/TB,") && vf.contains(",subtitles="), "{vf}");
        assert!(vf.ends_with(",setpts=PTS-STARTPTS"), "{vf}");
        assert_eq!(job.starting_later(0.0).plan.output, job.plan.output);
    }

    /// End to end with FFmpeg: set `HARBOR_TEST_CAST_CLIP` to a local clip of at least 70 s, with `ffmpeg`/`ffprobe` on `PATH`.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_tv_remote_seek_restarts_the_conversion_at_the_asked_time() {
        let Ok(clip) = std::env::var("HARBOR_TEST_CAST_CLIP") else {
            eprintln!("HARBOR_TEST_CAST_CLIP unset; skipping the FFmpeg time-seek check");
            return;
        };
        let state = ProxyState::start().await.expect("cast server");
        let probe = crate::cast_transcode::probe(&clip, &HashMap::new()).await.expect("ffprobe reads the clip");
        let start = 30.0;
        let left = probe.duration - start;
        assert!(left >= 40.0, "the clip lasts {}s; use one of at least 70 s", probe.duration);
        let options = crate::cast_transcode::CastOptions::default();
        let plan = crate::cast_transcode::build_plan(
            &crate::cast_transcode::PlanInput {
                probe: Some(&probe),
                options: &options,
                audio_ordinal: 0,
                burn_sub: None,
                burn_bitmap: None,
                force_video_encode: false,
                limits: Default::default(),
            },
            &crate::cast_transcode::caps().await,
        );
        let job = CastJob {
            url: clip,
            headers: HashMap::new(),
            seek_sec: start,
            fast_seek: false,
            plan,
            stats: Default::default(),
            duration_sec: Some(probe.duration),
        };
        let registered = state.register_cast_job(job, "127.0.0.1", false).await.expect("register");
        let client = reqwest::Client::new();
        let head = client.head(&registered.url).send().await.unwrap();
        assert!(head.headers()["contentfeatures.dlna.org"].to_str().unwrap().contains("OP=10;"));
        // Ask for the point 30 s before the end, on the renderer's clock that starts at `start`.
        let asked = left - 30.0;
        let get = client
            .get(&registered.url)
            .header("TimeSeekRange.dlna.org", format!("npt={asked}-"))
            .send()
            .await
            .unwrap();
        assert_eq!(get.status(), 200);
        let range = get.headers()["timeseekrange.dlna.org"].to_str().unwrap().to_string();
        assert!(range.starts_with(&format!("npt={asked:.3}-{left:.3}")), "{range}");
        let body = get.bytes().await.unwrap();
        assert_eq!(body[0], 0x47, "MPEG-TS sync byte");
        // 30 s remain after the seek; serving from the session start would leave `left` seconds.
        let span = pts_span_sec(&body).expect("PES timestamps in the stream");
        assert!((25.0..40.0).contains(&span), "the stream lasts {span}s, not the 30 s left after the seek");
        state.stop_hls_session(&registered.session_id).await;
    }

    /// Seconds between the first and last PES presentation timestamps in an MPEG-TS buffer.
    fn pts_span_sec(ts: &[u8]) -> Option<f64> {
        let mut first: Option<u64> = None;
        let mut last = 0u64;
        for packet in ts.chunks_exact(188) {
            if packet[0] != 0x47 || packet[1] & 0x40 == 0 {
                continue;
            }
            let mut i = 4;
            if packet[3] & 0x20 != 0 {
                i += 1 + packet[4] as usize;
            }
            let Some(pes) = packet.get(i..) else { continue };
            if pes.len() < 14 || pes[..3] != [0, 0, 1] || pes[7] & 0x80 == 0 {
                continue;
            }
            let p = &pes[9..14];
            let ticks = ((p[0] as u64 >> 1) & 0x07) << 30
                | (p[1] as u64) << 22
                | ((p[2] as u64) >> 1) << 15
                | (p[3] as u64) << 7
                | (p[4] as u64) >> 1;
            first.get_or_insert(ticks);
            last = last.max(ticks);
        }
        first.map(|f| last.saturating_sub(f) as f64 / 90_000.0)
    }

    #[test]
    fn register_args_accept_a_separate_audio_url() {
        let args: RegisterArgs = serde_json::from_value(serde_json::json!({
            "url": "https://media.example/video.m3u8",
            "audioUrl": "https://media.example/audio.m3u8",
            "headers": {},
            "transcode": true
        }))
        .unwrap();
        assert_eq!(
            args.audio_url.as_deref(),
            Some("https://media.example/audio.m3u8")
        );
        assert!(args.transcode);
    }

    #[test]
    fn parses_media_byte_ranges() {
        assert_eq!(parse_file_range("bytes=0-", 100), Some((0, 100)));
        assert_eq!(parse_file_range("bytes=10-19", 100), Some((10, 20)));
        assert_eq!(parse_file_range("bytes=-10", 100), Some((90, 100)));
        assert_eq!(parse_file_range("bytes=99-200", 100), Some((99, 100)));
    }

    #[test]
    fn rejects_invalid_media_byte_ranges() {
        assert_eq!(parse_file_range("bytes=100-", 100), None);
        assert_eq!(parse_file_range("bytes=20-10", 100), None);
        assert_eq!(parse_file_range("bytes=0-1,4-5", 100), None);
        assert_eq!(parse_file_range("items=0-1", 100), None);
    }

    #[test]
    fn parses_only_zero_based_content_ranges() {
        assert_eq!(content_range_total("bytes 0-1023/4096"), Some(4096));
        assert_eq!(content_range_total("bytes 1-1023/4096"), None);
        assert_eq!(content_range_total("bytes */4096"), None);
    }

    #[test]
    fn serves_only_ranges_fully_covered_by_the_prefix() {
        let mut headers = HeaderMap::new();
        headers.insert("range", HeaderValue::from_static("bytes=0-1"));
        assert_eq!(requested_prefix_len(&headers, 1024, 4096), Some(2));
        headers.insert("range", HeaderValue::from_static("bytes=0-2047"));
        assert_eq!(requested_prefix_len(&headers, 1024, 4096), None);
        headers.insert("range", HeaderValue::from_static("bytes=20-40"));
        assert_eq!(requested_prefix_len(&headers, 1024, 4096), None);
    }

    #[test]
    fn everything_a_manifest_names_comes_back_through_the_session() {
        let manifest = reqwest::Url::parse("https://site.test/a/list.m3u8?t=1").unwrap();
        let body = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"/key?k=1\",IV=0x1\n\
                    #EXT-X-KEY:METHOD=SAMPLE-AES,URI=\"skd://one\"\n#EXTINF:4,\nseg-1.ts\r\n\
                    #EXTINF:4,\nhttps://cdn.test/b/seg-2.ts?x=1\n";
        let out = route_references(body, "id", "secret", &manifest);
        let targets: Vec<_> = out
            .split(['\n', '"'])
            .filter_map(|part| part.trim().strip_prefix("/p/id/"))
            .map(|rest| (named_target(rest, "secret", "id").unwrap(), rest.rsplit('/').next().unwrap()))
            .collect();
        assert_eq!(
            targets,
            [
                ("https://site.test/key?k=1".to_string(), "key"),
                ("https://site.test/a/seg-1.ts".to_string(), "seg-1.ts"),
                ("https://cdn.test/b/seg-2.ts?x=1".to_string(), "seg-2.ts"),
            ]
        );
        assert!(out.contains("URI=\"skd://one\"") && out.contains("\",IV=0x1\n"));
        assert_eq!(out.lines().count(), body.lines().count());
        let named = |rest: &str| named_target(rest, "secret", "id");
        assert_eq!(named("seg-1.ts"), None);
        let written = |url: &str| format!("~/{}/{}/x", mark("secret", "id", url), URL_SAFE_NO_PAD.encode(url));
        assert_eq!(named(&written("file:///etc")), None);
        let own = written("https://site.test/a");
        assert!(named(&own).is_some());
        assert_eq!(named_target(&own, "secret", "other"), None, "another session's address");
        assert_eq!(named_target(&own, "guess", "id"), None);
        assert_eq!(named(&format!("~/{}/x", URL_SAFE_NO_PAD.encode("https://site.test/a"))), None);
    }

    #[test]
    fn a_list_named_by_a_list_is_marked_as_one() {
        let manifest = reqwest::Url::parse("https://site.test/a/master.m3u8").unwrap();
        let body = "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI=\"audio\"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n\
                    variant?q=1\n#EXTINF:4,\n/list/seg.ts\n";
        let out = route_references(body, "id", "secret", &manifest);
        let named: Vec<_> = out
            .split(['\n', '"'])
            .filter_map(|part| part.strip_prefix("/p/id/"))
            .map(|rest| (named_target(rest, "secret", "id").unwrap(), names_a_list(rest)))
            .collect();
        assert_eq!(
            named,
            [
                ("https://site.test/a/audio".to_string(), true),
                ("https://site.test/a/variant?q=1".to_string(), true),
                ("https://site.test/list/seg.ts".to_string(), false),
            ]
        );
        assert!(is_playlist(b"\xef\xbb\xbf#EXTM3U\n") && is_playlist(b"\n#EXTM3U"));
        assert!(!is_playlist(b"WEBVTT\n\n00:01.000 --> 00:02.000\nHi") && !is_playlist(b""));
        assert!(!names_a_list("list") && !names_a_list("~/mark/abc/list"));
    }

    /// A channel without headers of its own, sent on to another server that names its pieces from
    /// the root (BUG 437).
    #[tokio::test]
    async fn a_moved_list_without_headers_names_its_pieces_where_they_are() {
        let serve = |router: Router| async move {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let site = format!("http://{}", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
            site
        };
        let second = serve(Router::new().route(
            "/live/list.m3u8",
            get(|| async { "#EXTM3U\n#EXTINF:4,\n/hls/1.ts\n#EXTINF:4,\n2.ts\n" }),
        ))
        .await;
        let moved = format!("{second}/live/list.m3u8");
        let to = moved.clone();
        let first = serve(Router::new().route(
            "/list.m3u8",
            get(move || async move { Redirect::temporary(&to) }),
        ))
        .await;
        let state = ProxyState::placeholder();
        let mut session = session_at(Instant::now(), None);
        session.url = format!("{first}/list.m3u8");
        session.headers = HashMap::new();
        let url = session.url.clone();
        let response = forward_upstream(&state, &session, "id", &url, &HeaderMap::new(), true).await;
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let named: Vec<_> = std::str::from_utf8(&body)
            .unwrap()
            .lines()
            .filter_map(|line| named_target(line.strip_prefix("/p/id/")?, &state.secret, "id"))
            .collect();
        assert_eq!(named, [format!("{second}/hls/1.ts"), format!("{second}/live/2.ts")]);
    }

    /// A site that only answers requests naming their end, as BiliBili's servers do.
    async fn piecewise(headers: HeaderMap) -> Response {
        let data: Vec<u8> = (0..PIECE_BYTES + 5000).map(|n| (n % 251) as u8).collect();
        let range = headers.get("range").and_then(|v| v.to_str().ok()).unwrap_or("");
        let ends = range.strip_prefix("bytes=").and_then(|r| r.split_once('-'));
        let Some((from, to)) = ends.and_then(|(a, b)| Some((a.parse().ok()?, b.parse().ok()?))) else {
            return StatusCode::FORBIDDEN.into_response();
        };
        if headers.get("x-key").is_none() {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        let (from, to): (usize, usize) = (from, to);
        let to = to.min(data.len() - 1);
        (
            StatusCode::PARTIAL_CONTENT,
            [("content-range", format!("bytes {from}-{to}/{}", data.len()))],
            data[from..=to].to_vec(),
        )
            .into_response()
    }

    #[tokio::test]
    async fn a_site_that_refuses_open_ended_requests_is_read_in_pieces() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let site = format!("http://{}/video", listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, Router::new().route("/video", get(piecewise))).await.unwrap();
        });
        let state = ProxyState::placeholder();
        let mut session = session_at(Instant::now(), None);
        session.url = site.clone();
        session.headers = HashMap::from([("X-Key".to_string(), "k".to_string())]);
        let total = PIECE_BYTES + 5000;
        for (range, start, status) in [
            (None, 0, StatusCode::OK),
            (Some("bytes=0-"), 0, StatusCode::PARTIAL_CONTENT),
            (Some("bytes=777-"), 777, StatusCode::PARTIAL_CONTENT),
        ] {
            let mut asked = HeaderMap::new();
            if let Some(range) = range {
                asked.insert("range", HeaderValue::from_static(range));
            }
            let response = forward_upstream(&state, &session, "id", &site, &asked, false).await;
            assert_eq!(response.status(), status, "{range:?}");
            assert_eq!(response.headers()["content-length"], (total - start).to_string().as_str());
            let named = response.headers().get("content-range").map(|v| v.to_str().unwrap().to_string());
            assert_eq!(named, range.map(|_| format!("bytes {start}-{}/{total}", total - 1)));
            let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
            assert_eq!(body.len() as u64, total - start);
            assert!(body.iter().zip(start..).all(|(byte, at)| *byte == (at % 251) as u8));
        }
    }

    #[test]
    fn serves_the_manifest_itself_as_a_manifest() {
        let hidden = "https://pervl9.xtremestream.xyz/cdn/xs1.php?token=abc";
        assert!(names_the_manifest(hidden, "xs1.php"));
        assert!(!names_the_manifest(hidden, "1080243.html"));
        assert!(!names_the_manifest(hidden, "other.php"));

        let declared = "https://host.tld/a/master.m3u8";
        assert!(names_the_manifest(declared, "master.m3u8"));
        assert!(!names_the_manifest(declared, "seg1.ts"));

        assert!(!names_the_manifest("https://host.tld", "anything"));
    }
}

#[cfg(test)]
mod ipc_tests {
    use super::{RegisterArgs, RegisterResult};
    use crate::transcode::TranscodeProfile;
    use ts_rs::TS;

    #[test]
    fn export_bindings() {
        let cfg = ts_rs::Config::default();
        let decls = [
            RegisterArgs::decl(&cfg),
            RegisterResult::decl(&cfg),
            TranscodeProfile::decl(&cfg),
        ];
        crate::ipc_bindings::check("stream-proxy-ipc.ts", "src/stream_proxy.rs", &decls);
    }
}