//! Finds out whether a video from a site outside the home sends the player on to a device in it.
//! Only the viewer can say whether that is meant, so the page asks once for each address.

use crate::http_redirect::{
    is_home, only_harmless, send_for_playback_watched, send_get_playback,
};
use futures_util::{stream, StreamExt};
use reqwest::{header, Client, RequestBuilder, Response, Url};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;

const AS_LONG_AS: Duration = Duration::from_secs(20);
/// How many names of what was set up are looked up at once.
const LOOK_UPS: usize = 16;
const PLAYER_USER_AGENT: &str = "VLC/3.0.20 LibVLC/3.0.20";

/// What the viewer has set up or said yes to, and what the way of one video ran into.
#[derive(Default)]
pub(crate) struct HomeWatch {
    /// Addresses of everything set up in Pier.
    named: Vec<Url>,
    /// `host:port` of what was allowed before.
    allowed: Vec<String>,
    found: Mutex<Option<String>>,
}

/// `host:port`, as it is shown and remembered.
pub(crate) fn place(url: &Url) -> Option<String> {
    Some(format!(
        "{}:{}",
        url.host_str()?,
        url.port_or_known_default()?
    ))
}

async fn at_home(url: &Url) -> bool {
    is_home(url) || crate::http_fetch::validate_not_home(url).await.is_err()
}

async fn addresses(url: Url) -> Vec<std::net::IpAddr> {
    let Some(host) = url.host_str() else {
        return Vec::new();
    };
    let host = host.trim_matches(['[', ']']).to_string();
    let port = url.port_or_known_default().unwrap_or(80);
    tokio::task::spawn_blocking(move || {
        use std::net::ToSocketAddrs;
        (host, port)
            .to_socket_addrs()
            .map(|found| found.map(|one| one.ip()).collect())
            .unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

impl HomeWatch {
    pub(crate) fn new(named: &[String], allowed: Vec<String>) -> Self {
        Self {
            named: named
                .iter()
                .filter_map(|one| Url::parse(one).ok())
                .collect(),
            allowed,
            found: Mutex::default(),
        }
    }

    /// One device in the home can run several servers. On this computer anything can, so there
    /// only the very port that was set up counts.
    async fn is_named(&self, next: &Url) -> bool {
        let port = next.port_or_known_default();
        let same_port = |one: &Url| one.port_or_known_default() == port;
        let there = addresses(next.clone()).await;
        let here = there.iter().any(|ip| ip.is_loopback());
        let named: Vec<Url> = self
            .named
            .iter()
            .filter(|one| !here || same_port(one))
            .cloned()
            .collect();
        if named.iter().any(|one| one.host_str() == next.host_str()) {
            return true;
        }
        // Side by side: one name nobody answers for must not use up the time of the others.
        let mut found = stream::iter(named)
            .map(addresses)
            .buffer_unordered(LOOK_UPS);
        while let Some(ips) = found.next().await {
            if ips.iter().any(|ip| there.contains(ip)) {
                return true;
            }
        }
        false
    }

    fn note(&self, place: Option<String>) {
        *self
            .found
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = place;
    }

    /// Whether going from `from` to `next` needs the viewer's word first.
    pub(crate) async fn stops(&self, from: &Url, next: &Url) -> bool {
        if !at_home(next).await || at_home(from).await {
            return false;
        }
        let Some(place) = place(next) else {
            return false;
        };
        if self.allowed.contains(&place) {
            return false;
        }
        // Noted before the look-ups: when the time runs out during them, the viewer is asked.
        self.note(Some(place));
        if self.is_named(next).await {
            self.note(None);
            return false;
        }
        true
    }

    fn found(self) -> Option<String> {
        self.found
            .into_inner()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// How many channels from the viewer's own lists are remembered.
const LISTED: usize = 50;

/// A video that was stopped on its way to a device in the home.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct Stopped {
    /// The video, as it was given to the relay.
    pub(crate) url: String,
    /// The relay's name for it, which is part of the address a player has.
    pub(crate) relay: String,
    /// `host:port` of the device.
    pub(crate) address: String,
}

type Tell = Box<dyn Fn(Stopped) + Send + Sync>;

/// What the page last said about the home. The relay asks it before every request it sends, not
/// only before the first: a site can answer that one harmlessly and send the next one home.
#[derive(Clone, Default)]
pub(crate) struct HomeRules(Arc<Said>);

#[derive(Default)]
struct Said {
    /// Everything set up in Pier, and what was allowed. Nothing is stopped before this is known.
    rules: RwLock<Option<(Vec<String>, Vec<String>)>>,
    /// Channels from lists the viewer added. They are never asked about.
    listed: Mutex<VecDeque<String>>,
    tell: OnceLock<Tell>,
}

fn plain(url: &str) -> String {
    Url::parse(url.trim()).map_or_else(|_| url.to_string(), |url| url.to_string())
}

impl HomeRules {
    pub(crate) fn say(&self, named: Vec<String>, allowed: Vec<String>) {
        *self
            .0
            .rules
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((named, allowed));
    }

    pub(crate) fn leave_alone(&self, channel: &str) {
        let channel = plain(channel);
        let mut listed = self
            .0
            .listed
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        listed.retain(|one| *one != channel);
        listed.push_back(channel);
        if listed.len() > LISTED {
            listed.pop_front();
        }
    }

    pub(crate) fn tell_with(&self, tell: impl Fn(Stopped) + Send + Sync + 'static) {
        let _ = self.0.tell.set(Box::new(tell));
    }

    fn watch(&self, url: &str) -> Option<HomeWatch> {
        let watch = {
            let rules = self
                .0
                .rules
                .read()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let (named, allowed) = rules.as_ref()?;
            HomeWatch::new(named, allowed.clone())
        };
        let url = plain(url);
        let listed = self
            .0
            .listed
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        (!listed.contains(&url)).then_some(watch)
    }

    /// Whether the way of this video has to be looked at, so that a player may not open it itself.
    pub(crate) fn watches(&self, url: &str) -> bool {
        Url::parse(url.trim()).is_ok_and(|url| !is_home(&url)) && self.watch(url).is_some()
    }
}

/// Sends the requests for one video of the relay, each of them looked at on its whole way.
#[derive(Clone)]
pub(crate) struct Opener {
    pub(crate) client: Client,
    /// The video's own address. Its headers are for that site.
    pub(crate) origin: String,
    /// Whether a site that sends on to another is named to it, see `send_for_playback_watched`.
    pub(crate) named: bool,
    pub(crate) home: HomeRules,
    /// The relay's name for the video, when the page is told of a stop.
    pub(crate) relay: Option<String>,
}

const LEADS_HOME: &str = "leads to a device in the home";

impl Opener {
    fn stopped(&self, watch: HomeWatch) {
        let (Some(address), Some(relay)) = (watch.found(), self.relay.clone()) else {
            return;
        };
        if let Some(tell) = self.home.0.tell.get() {
            tell(Stopped {
                url: self.origin.clone(),
                relay,
                address,
            });
        }
    }

    /// Whether something this video names may be opened: a playlist can name a device outright.
    pub(crate) async fn may_open(&self, next: &Url) -> bool {
        let (Some(watch), Ok(from)) = (self.home.watch(&self.origin), Url::parse(&self.origin))
        else {
            return true;
        };
        if from.host_str() == next.host_str() || !watch.stops(&from, next).await {
            return true;
        }
        self.stopped(watch);
        false
    }

    pub(crate) async fn send(&self, request: RequestBuilder) -> Result<Response, &'static str> {
        let Some(watch) = self.home.watch(&self.origin) else {
            return send_get_playback(&self.client, request, &self.origin).await;
        };
        let first = request.try_clone().and_then(|one| one.build().ok());
        if let Some(first) = first {
            if !self.may_open(first.url()).await {
                return Err(LEADS_HOME);
            }
        }
        let answer =
            send_for_playback_watched(&self.client, request, &self.origin, self.named, &watch)
                .await;
        if answer.is_err() {
            self.stopped(watch);
        }
        answer
    }
}

/// The addresses in a DASH description at `base` that name a site or start at its root, and where
/// they stand in it.
pub(crate) fn named_in_dash(text: &str, base: &Url) -> Vec<(usize, Url)> {
    text.char_indices()
        .filter(|(at, c)| {
            let rest = &text[*at..];
            *c == '/' || rest.starts_with("http://") || rest.starts_with("https://")
        })
        .filter(|(at, _)| {
            let before = text[..*at].trim_end();
            if before.ends_with('>') {
                return true;
            }
            // Name spaces and schemes look like addresses, and nobody opens them.
            let Some(name) = before.strip_suffix(['"', '\'']) else {
                return false;
            };
            let name = name.trim_end().trim_end_matches('=').trim_end();
            let name = name.rsplit(char::is_whitespace).next().unwrap_or("");
            matches!(
                name.to_ascii_lowercase().as_str(),
                "media" | "initialization" | "sourceurl" | "index" | "bitstreamswitching" | "xlink:href"
            )
        })
        .filter_map(|(at, _)| {
            let rest = &text[at..];
            let end = rest
                .find(|c: char| c.is_whitespace() || matches!(c, '<' | '"' | '\''))
                .unwrap_or(rest.len());
            Some((at, base.join(&rest[..end]).ok()?))
        })
        .filter(|(_, url)| matches!(url.scheme(), "http" | "https"))
        .collect()
}

fn client() -> Option<&'static Client> {
    static CLIENT: OnceLock<Option<Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(AS_LONG_AS)
                .build()
                .ok()
        })
        .as_ref()
}

/// `host:port` of the device in the home that the video at `url` leads to, when the viewer has to
/// be asked. A site that can't be reached is for the player to report.
async fn way(
    client: &Client,
    url: &str,
    headers: &HashMap<String, String>,
    watch: HomeWatch,
) -> Option<String> {
    let parsed = Url::parse(url).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || at_home(&parsed).await {
        return None;
    }
    let mut request = client.get(parsed).header(header::RANGE, "bytes=0-0");
    if !headers
        .keys()
        .any(|name| name.eq_ignore_ascii_case("user-agent"))
    {
        request = request.header(header::USER_AGENT, PLAYER_USER_AGENT);
    }
    for (name, value) in headers {
        if !name.eq_ignore_ascii_case("range") {
            request = request.header(name, value);
        }
    }
    let asked = send_for_playback_watched(client, request, url, only_harmless(headers), &watch);
    let _ = tokio::time::timeout(AS_LONG_AS, asked).await;
    watch.found()
}

/// Asked before a player opens a video. `url` may be one of the relay's own addresses.
#[tauri::command]
pub async fn playback_home_way(
    url: String,
    headers: Option<HashMap<String, String>>,
    named: Vec<String>,
    allowed: Vec<String>,
    state: tauri::State<'_, crate::stream_proxy::ProxyState>,
) -> Result<Option<String>, ()> {
    let behind = state.source_behind(&url).await;
    let (url, headers) = behind.unwrap_or((url, headers.unwrap_or_default()));
    let Some(client) = client() else {
        return Ok(None);
    };
    Ok(way(client, &url, &headers, HomeWatch::new(&named, allowed)).await)
}

/// Said before a video opens, for everything that goes through the relay from then on. `listed` is
/// a channel from a list the viewer added.
#[tauri::command]
pub fn playback_home_rules(
    app: tauri::AppHandle,
    named: Vec<String>,
    allowed: Vec<String>,
    listed: Option<String>,
    state: tauri::State<'_, crate::stream_proxy::ProxyState>,
) {
    let home = state.home();
    home.tell_with(move |stopped| {
        use tauri::Emitter;
        let _ = app.emit("playback://home-stop", stopped);
    });
    home.say(named, allowed);
    if let Some(channel) = listed {
        home.leave_alone(&channel);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    async fn stops(named: &[&str], allowed: &[&str], from: &str, next: &str) -> Option<String> {
        let named: Vec<_> = named.iter().map(|one| one.to_string()).collect();
        let watch = HomeWatch::new(&named, allowed.iter().map(|one| one.to_string()).collect());
        let stopped = watch.stops(&url(from), &url(next)).await;
        let found = watch.found();
        assert_eq!(stopped, found.is_some());
        found
    }

    const OUTSIDE: &str = "https://1.1.1.1/play";

    #[tokio::test]
    async fn only_a_way_from_outside_into_the_home_is_asked_about() {
        for (next, place) in [
            ("http://192.168.1.5:8080/film.mkv", "192.168.1.5:8080"),
            ("https://10.0.0.2/film.mkv", "10.0.0.2:443"),
            ("http://127.0.0.1:3000/film.mkv", "127.0.0.1:3000"),
            ("http://[fd00::5]:8080/film.mkv", "[fd00::5]:8080"),
        ] {
            assert_eq!(stops(&[], &[], OUTSIDE, next).await.as_deref(), Some(place));
        }
        assert_eq!(
            stops(&[], &[], OUTSIDE, "https://8.8.8.8/film.mkv").await,
            None
        );
        let from_home = "http://192.168.1.9:3000/play";
        assert_eq!(
            stops(&[], &[], from_home, "http://192.168.1.5:8080/f").await,
            None
        );
    }

    #[tokio::test]
    async fn a_yes_counts_for_that_address_and_port_only() {
        let yes = ["192.168.1.5:8080"];
        assert_eq!(
            stops(&[], &yes, OUTSIDE, "http://192.168.1.5:8080/f").await,
            None
        );
        for other in ["http://192.168.1.5:80/f", "http://192.168.1.6:8080/f"] {
            assert!(stops(&[], &yes, OUTSIDE, other).await.is_some(), "{other}");
        }
    }

    #[tokio::test]
    async fn a_server_set_up_in_pier_is_never_asked_about() {
        let named = [
            "http://192.168.1.5:8096",
            "http://127.0.0.1:3000/manifest.json",
        ];
        assert_eq!(
            stops(&named, &[], OUTSIDE, "http://192.168.1.5:8096/f").await,
            None
        );
        assert_eq!(
            stops(&named, &[], OUTSIDE, "http://192.168.1.5:8080/f").await,
            None
        );
        assert_eq!(
            stops(&named, &[], OUTSIDE, "http://127.0.0.1:3000/f").await,
            None
        );
        assert!(stops(&named, &[], OUTSIDE, "http://127.0.0.1:22/f")
            .await
            .is_some());
        assert!(stops(&named, &[], OUTSIDE, "http://192.168.1.6:8096/f")
            .await
            .is_some());
    }

    #[test]
    fn a_look_up_that_takes_too_long_still_asks() {
        // The only thread for look-ups is busy, so none of them ever answers.
        let runtime = tokio::runtime::Builder::new_current_thread()
            .max_blocking_threads(1)
            .enable_all()
            .build()
            .unwrap();
        let (free, busy) = std::sync::mpsc::channel::<()>();
        runtime.spawn_blocking(move || busy.recv());
        let watch = HomeWatch::new(&["http://jellyfin.lan:8096".to_string()], vec![]);
        let ended = runtime.block_on(async {
            let (from, next) = (url(OUTSIDE), url("http://192.168.1.5:8080/f"));
            tokio::time::timeout(Duration::from_millis(100), watch.stops(&from, &next)).await
        });
        drop(free);
        assert!(ended.is_err());
        assert_eq!(watch.found().as_deref(), Some("192.168.1.5:8080"));
    }

    #[tokio::test]
    async fn a_stopped_way_never_reaches_the_device() {
        use axum::{http::StatusCode, response::IntoResponse, routing::get, Router};
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;

        let hits = Arc::new(AtomicUsize::new(0));
        let seen = hits.clone();
        let device = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let place = device.local_addr().unwrap().to_string();
        let film = Router::new().route(
            "/film",
            get(move || {
                seen.fetch_add(1, Ordering::SeqCst);
                async { "film" }
            }),
        );
        let device = tokio::spawn(async move { axum::serve(device, film).await.unwrap() });
        let site = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let site_at = site.local_addr().unwrap();
        let to = format!("http://{place}/film");
        let play = Router::new()
            .route(
                "/play",
                get(move || async move { (StatusCode::FOUND, [("location", to)]).into_response() }),
            )
            .route("/file", get(|| async { "file" }));
        let site = tokio::spawn(async move { axum::serve(site, play).await.unwrap() });

        // The site has an outside address, and this client is told where that is.
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve("addon.invalid", site_at)
            .build()
            .unwrap();
        let play = format!("http://addon.invalid:{}/play", site_at.port());
        let file = format!("http://addon.invalid:{}/file", site_at.port());
        let none = HashMap::new();
        let go = |address: String, yes: Vec<String>| {
            let (client, none) = (client.clone(), none.clone());
            async move { way(&client, &address, &none, HomeWatch::new(&[], yes)).await }
        };

        let asked = go(play.clone(), vec![]).await;
        assert_eq!(asked, Some(place.clone()));
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        assert_eq!(go(play, vec![place]).await, None);
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert_eq!(go(file, vec![]).await, None);
        site.abort();
        device.abort();
    }
}
