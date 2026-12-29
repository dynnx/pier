use super::*;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Router;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

type Answer = Arc<dyn Fn(&str, &HeaderMap) -> Response + Send + Sync>;

/// A pretend site that notes what it was sent.
#[derive(Clone)]
struct Site {
    url: String,
    seen: Arc<Mutex<Vec<(String, HeaderMap)>>>,
    answer: Answer,
}

async fn note(State(site): State<Site>, uri: Uri, headers: HeaderMap) -> Response {
    let asked = uri.path_and_query().unwrap().to_string();
    site.seen.lock().unwrap().push((asked.clone(), headers.clone()));
    (site.answer)(&asked, &headers)
}

impl Site {
    async fn start(answer: impl Fn(&str, &HeaderMap) -> Response + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        Self::on(listener, answer)
    }

    /// A second site. It has another name, since another port of the same home server is no other.
    async fn elsewhere(
        answer: impl Fn(&str, &HeaderMap) -> Response + Send + Sync + 'static,
    ) -> Self {
        let mut site = Self::start(answer).await;
        site.url = site.url.replace("127.0.0.1", "localhost");
        site
    }

    fn on(
        listener: TcpListener,
        answer: impl Fn(&str, &HeaderMap) -> Response + Send + Sync + 'static,
    ) -> Self {
        let site = Site {
            url: format!("http://{}", listener.local_addr().unwrap()),
            seen: Default::default(),
            answer: Arc::new(answer),
        };
        let app = Router::new().fallback(note).with_state(site.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        site
    }

    fn asked(&self) -> Vec<String> {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .map(|(path, _)| path.clone())
            .collect()
    }

    /// What it was sent under `name`, once for each request.
    fn sent(&self, name: &str) -> Vec<Option<String>> {
        let seen = self.seen.lock().unwrap();
        seen.iter()
            .map(|(_, h)| h.get(name).map(|v| v.to_str().unwrap().to_string()))
            .collect()
    }

    fn never_got_the_token(&self) {
        for name in ["authorization", "cookie", "x-made-up"] {
            assert!(
                self.sent(name).iter().all(Option::is_none),
                "{name} reached the second site"
            );
        }
    }
}

fn token() -> Headers {
    [
        ("Authorization", "Bearer made-up"),
        ("Cookie", "a=made-up"),
        ("X-Made-Up", "1"),
        ("Referer", "http://page.example/watch?id=made-up"),
        ("User-Agent", "Player"),
    ]
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .into()
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

fn to(url: &str) -> Response {
    (StatusCode::FOUND, [("location", url.to_string())]).into_response()
}

/// `size` bytes, each named by its place, of which only the asked ones are made.
fn film(size: u64, headers: &HeaderMap) -> Response {
    let range = headers
        .get("range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("bytes="));
    let Some((from, to)) = range.and_then(|r| r.split_once('-')) else {
        return (StatusCode::OK, [("content-type", "video/x-matroska")], "whole").into_response();
    };
    let from: u64 = from.parse().unwrap();
    let to = to.parse().unwrap_or(from + 99).min(size - 1);
    let body: Vec<u8> = (from..=to).map(|n| (n % 251) as u8).collect();
    let head = [
        ("content-type", "video/x-matroska".to_string()),
        ("content-range", format!("bytes {from}-{to}/{size}")),
    ];
    (StatusCode::PARTIAL_CONTENT, head, body).into_response()
}

#[tokio::test]
async fn harmless_headers_and_none_change_nothing() {
    let relay = ProxyState::start().await.unwrap();
    let url = "https://films.example/a.mkv";
    let plain: Headers = [
        ("User-Agent".to_string(), "Player".to_string()),
        ("Accept".into(), "*/*".into()),
    ]
    .into();
    assert_eq!(
        relay.guard(url, &Headers::new()),
        (url.to_string(), Headers::new())
    );
    assert_eq!(relay.guard(url, &plain), (url.to_string(), plain.clone()));
    assert_eq!(
        relay.guard("/films/a.mkv", &token()),
        ("/films/a.mkv".to_string(), token())
    );
    let (guarded, left) = relay.guard(url, &token());
    assert!(
        guarded.starts_with("http://127.0.0.1:") && guarded.ends_with("/a.mkv"),
        "{guarded}"
    );
    assert!(left.is_empty());
    assert_eq!(
        relay.guard(url, &token()).0,
        guarded,
        "the same video keeps its address"
    );
    assert_eq!(
        relay.guard(&guarded, &token()).0,
        guarded,
        "an address of the relay is not guarded again"
    );
    assert_eq!(relay.guarded_source(&guarded).as_deref(), Some(url));
    // Without a relay a video may fail to open, but no token goes anywhere.
    let (address, left) = ProxyState::placeholder().guard(url, &token());
    assert_eq!((address.as_str(), left.len()), (url, 1));
}

#[tokio::test]
async fn a_redirect_leaves_the_token_behind_also_when_seeking_past_4_gb() {
    const SIZE: u64 = 9_000_000_000;
    let second = Site::elsewhere(|_, headers| film(SIZE, headers)).await;
    let there = format!("{}/file/film.mkv", second.url);
    let first = Site::start(move |_, _| to(&there)).await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&format!("{}/play/film.mkv?x=1", first.url), &token());
    for from in [0u64, 5_000_000_000, 8_999_999_950, 42] {
        let answer = client()
            .get(&url)
            .header("range", format!("bytes={from}-"))
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 206);
        let end = (from + 99).min(SIZE - 1);
        assert_eq!(
            answer.headers()["content-range"],
            format!("bytes {from}-{end}/{SIZE}").as_str()
        );
        let body = answer.bytes().await.unwrap();
        assert_eq!(body[0], (from % 251) as u8);
    }
    assert_eq!(first.asked()[0], "/play/film.mkv?x=1");
    assert!(first
        .sent("authorization")
        .iter()
        .all(|v| v.as_deref() == Some("Bearer made-up")));
    second.never_got_the_token();
    assert!(second
        .sent("referer")
        .iter()
        .all(|v| v.as_deref() == Some("http://page.example/")));
    assert!(second
        .sent("user-agent")
        .iter()
        .all(|v| v.as_deref() == Some("Player")));
}

#[tokio::test]
async fn an_addon_that_names_headers_for_the_second_site_itself_still_works() {
    let second = Site::elsewhere(|_, headers| match headers.get("x-made-up") {
        Some(_) => film(500, headers),
        None => StatusCode::FORBIDDEN.into_response(),
    })
    .await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&format!("{}/film.mkv", second.url), &token());
    let answer = client()
        .get(&url)
        .header("range", "bytes=0-")
        .send()
        .await
        .unwrap();
    assert_eq!(answer.status(), 206);
    // A refusal is passed on as it is, so the player can tell why.
    let bare: Headers = [("Cookie".to_string(), "none".to_string())].into();
    let (url, _) = relay.guard(&format!("{}/film.mkv", second.url), &bare);
    assert_eq!(client().get(&url).send().await.unwrap().status(), 403);
}

/// The addresses a playlist names, as a player reads them.
fn named(playlist: &str, at: &str) -> Vec<String> {
    let base = reqwest::Url::parse(at).unwrap();
    playlist
        .split(['\n', '"'])
        .map(str::trim)
        .filter(|line| line.contains('/') && !line.starts_with('#'))
        .map(|line| base.join(line).unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn pieces_and_keys_of_a_playlist_on_another_site_do_not_get_the_token() {
    let second = Site::elsewhere(|path, _| format!("second {path}").into_response()).await;
    let away = second.url.clone();
    let first = Site::start(move |path, _| {
        // Neither the outer list nor the inner one says what it is by its name or its type.
        let text = |body: String| {
            let head = [
                ("content-type", "application/octet-stream"),
                ("content-range", "bytes 0-9/10"),
            ];
            (StatusCode::PARTIAL_CONTENT, head, body).into_response()
        };
        match path {
            "/list?id=1" => text("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\ninner/video?q=1\n".into()),
            "/inner/video?q=1" => text(format!(
                "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"{away}/key\"\n#EXTINF:4,\nown%2Fpart.ts\n\
                 #EXTINF:4,\n{away}/part-2.ts?s=1\n"
            )),
            other => format!("first {other}").into_response(),
        }
    })
    .await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&format!("{}/list?id=1", first.url), &token());
    let get = |url: String| async move {
        let answer = client()
            .get(url)
            .header("range", "bytes=0-")
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 200);
        assert!(
            answer.headers().get("content-range").is_none(),
            "a rewritten list has a size of its own"
        );
        answer.text().await.unwrap()
    };
    let outer = get(url.clone()).await;
    assert!(
        !outer.contains("CODECS"),
        "nothing is made up for the player: {outer}"
    );
    let inner = named(&outer, &url);
    assert_eq!(inner.len(), 1, "{outer}");
    let parts = named(&get(inner[0].clone()).await, &inner[0]);
    assert_eq!(parts.len(), 3);
    let mut bodies = Vec::new();
    for part in parts {
        bodies.push(client().get(part).send().await.unwrap().text().await.unwrap());
    }
    assert_eq!(
        bodies,
        [
            "second /key",
            "first /inner/own%2Fpart.ts",
            "second /part-2.ts?s=1"
        ]
    );
    assert!(first.sent("cookie").iter().all(Option::is_some));
    second.never_got_the_token();
}

#[tokio::test]
async fn a_home_server_on_another_port_of_itself_gets_the_token() {
    let second = Site::elsewhere(|_, headers| film(500, headers)).await;
    let away = format!("{}/away", second.url);
    // Ports 8096 and 8920 of one computer.
    let other_port = Site::start(move |path, headers| match path {
        "/moved" => to(&away),
        _ => film(500, headers),
    })
    .await;
    let port = other_port.url.clone();
    let first = Site::start(move |path, _| to(&format!("{port}{path}"))).await;
    let relay = ProxyState::start().await.unwrap();
    for (path, there) in [("/film.mkv", &other_port), ("/moved", &second)] {
        let (url, _) = relay.guard(&format!("{}{path}", first.url), &token());
        let answer = client().get(&url).header("range", "bytes=0-9").send().await.unwrap();
        assert_eq!(answer.status(), 206);
        assert_eq!(there.asked().len(), 1);
    }
    assert!(first.sent("x-made-up").iter().all(Option::is_some));
    assert_eq!(other_port.sent("x-made-up"), [Some("1".to_string()), Some("1".into())]);
    second.never_got_the_token();
    // A subtitle on that other port is the film's own site as well.
    let film_url = format!("{}/film.mkv", first.url);
    let beside = relay.guard_beside(&format!("{}/en.vtt", other_port.url), &token(), &film_url);
    client().get(beside).header("range", "bytes=0-9").send().await.unwrap();
    assert_eq!(other_port.sent("x-made-up").last().unwrap().as_deref(), Some("1"));
}

#[tokio::test]
async fn a_key_in_the_address_of_a_subtitle_is_not_named_to_the_next_site() {
    // An .srt, since a .vtt is only ready for casting once FFmpeg has converted it, and a computer
    // that builds Pier may have no FFmpeg.
    let text = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";
    let second = Site::elsewhere(move |_, _| ([("content-type", "text/plain")], text).into_response()).await;
    let away = format!("{}/en.srt", second.url);
    let first = Site::start(move |_, _| to(&away)).await;
    let url = format!("{}/en.srt?key=made-up", first.url);
    let file = crate::mpv::sub_download(url.clone(), None, None, None).await.unwrap();
    let _ = std::fs::remove_file(file);
    let dir = std::env::temp_dir().join(format!("pier-subs-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let cast = crate::cast_subs::download_remote(&url, None, "utf-8", &dir).await;
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(cast.is_some());
    assert_eq!(second.sent("referer"), vec![Some(format!("{}/", first.url)); 2]);
}

#[tokio::test]
async fn parts_of_a_dash_video_are_found_from_its_own_place() {
    let site = Site::start(|path, _| path.to_string().into_response()).await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&format!("{}/a/b/film.mpd?t=1", site.url), &token());
    let part = reqwest::Url::parse(&url)
        .unwrap()
        .join("../c/part%20-1.m4s?n=2")
        .unwrap();
    assert_eq!(
        client().get(&url).send().await.unwrap().text().await.unwrap(),
        "/a/b/film.mpd?t=1"
    );
    assert_eq!(
        client().get(part).send().await.unwrap().text().await.unwrap(),
        "/a/c/part%20-1.m4s?n=2"
    );
    assert!(site.sent("cookie").iter().all(Option::is_some));
}

#[tokio::test]
async fn a_site_that_is_away_for_a_moment_or_slow_is_waited_for() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&format!("http://{address}/film.mkv"), &token());
    let asked = tokio::spawn(async move {
        client()
            .get(&url)
            .header("range", "bytes=0-")
            .send()
            .await
            .unwrap()
            .status()
    });
    tokio::time::sleep(Duration::from_millis(900)).await;
    let _site = Site::on(TcpListener::bind(address).await.unwrap(), |_, headers| {
        std::thread::sleep(Duration::from_secs(2));
        film(500, headers)
    });
    assert_eq!(asked.await.unwrap(), 206);
}

#[tokio::test]
async fn a_film_paused_for_hours_goes_on_where_it_was() {
    let site = Site::start(|_, headers| film(100_000, headers)).await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&format!("{}/film.mkv", site.url), &token());
    client()
        .get(&url)
        .header("range", "bytes=0-")
        .send()
        .await
        .unwrap()
        .bytes()
        .await
        .unwrap();
    if let Some(long_ago) = Instant::now().checked_sub(Duration::from_secs(10 * 3600)) {
        for session in relay.guards.lock().values_mut() {
            session.last_used = long_ago;
        }
    }
    relay.gc_idle().await;
    let on = client()
        .get(&url)
        .header("range", "bytes=50000-")
        .send()
        .await
        .unwrap();
    assert_eq!(on.headers()["content-range"], "bytes 50000-50099/100000");
}

/// A site that sends `answer` and then hangs up.
async fn hangs_up_after(answer: String) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let site = format!("http://{}/film.mkv", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (mut line, _) = listener.accept().await.unwrap();
        let _ = line.read(&mut [0; 2048]).await;
        let _ = line.write_all(answer.as_bytes()).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
    });
    site
}

#[tokio::test]
async fn a_connection_that_breaks_is_seen_as_broken() {
    let part = "only this much of the film";
    let site = hangs_up_after(format!("HTTP/1.1 200 OK\r\ncontent-length: 1000\r\n\r\n{part}")).await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&site, &token());
    let answer = client().get(&url).send().await.unwrap();
    assert_eq!(answer.content_length(), Some(1000));
    assert!(
        answer.bytes().await.is_err(),
        "the player asks again from there, and must know it has to"
    );
}

#[tokio::test]
async fn a_break_within_the_first_bytes_is_not_taken_for_the_end() {
    let site = hangs_up_after("HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n4\r\nfilm\r\n".into()).await;
    let relay = ProxyState::start().await.unwrap();
    let (url, _) = relay.guard(&site, &token());
    let whole = match client().get(&url).send().await {
        Ok(answer) => answer.bytes().await,
        Err(broken) => Err(broken),
    };
    assert!(whole.is_err(), "taken for a whole film: {whole:?}");
}

/// What the relay answers `peer` for this address. Asked for without a real connection from the
/// network, for which the Mac's firewall would want the user's word.
async fn answers(relay: &ProxyState, url: &str, peer: [u8; 4]) -> u16 {
    let mut from = axum::http::Extensions::new();
    from.insert(axum::extract::ConnectInfo(std::net::SocketAddr::from((peer, 40_000))));
    let path = reqwest::Url::parse(url).unwrap().path().to_string();
    let (kind, rest) = path[1..].split_once('/').unwrap();
    let (id, name) = rest.split_once('/').unwrap_or((rest, ""));
    let (state, id) = (State(relay.clone()), id.to_string());
    let answer = if kind == "p" {
        let names = axum::extract::Path((id, name.to_string()));
        super::super::handle_playlist(state, names, from, HeaderMap::new(), path.parse().unwrap()).await
    } else {
        let method = axum::http::Method::GET;
        super::super::handle_stream(state, axum::extract::Path(id), method, from, HeaderMap::new()).await
    };
    answer.status().as_u16()
}

#[tokio::test]
async fn nobody_on_the_network_can_use_the_relay_with_the_token() {
    const HERE: [u8; 4] = [127, 0, 0, 1];
    const RECEIVER: [u8; 4] = [192, 168, 1, 40];
    let site = Site::start(|_, headers| film(500, headers)).await;
    let relay = ProxyState::start().await.unwrap();
    let film_url = format!("{}/film.mkv", site.url);
    let args = |url: &str| {
        serde_json::from_value::<super::super::RegisterArgs>(
            serde_json::json!({ "url": url, "headers": token(), "targetHost": "192.168.1.40" }),
        )
        .unwrap()
    };
    let film_here = relay.guard(&film_url, &token()).0;
    let parts_here = relay.guard(&format!("{}/a.mpd", site.url), &token()).0;
    let own = relay.register(args(&film_url)).await.url;
    for url in [film_here, parts_here, own] {
        assert_eq!(answers(&relay, &url, HERE).await, 200, "{url}");
        let before = site.asked().len();
        assert_eq!(answers(&relay, &url, RECEIVER).await, 404, "{url}");
        assert_eq!(site.asked().len(), before);
    }

    // A receiver a video is cast to may ask for that video, and for nothing else at its site.
    let cast = relay.register_cast(args(&film_url)).await.url;
    assert_eq!(answers(&relay, &cast, RECEIVER).await, 200);
    let list = relay
        .register_cast(args(&format!("{}/a/list.m3u8", site.url)))
        .await
        .url;
    assert_eq!(answers(&relay, &list, RECEIVER).await, 200);
    let before = site.asked().len();
    let coded = URL_SAFE_NO_PAD.encode(format!("{}/account", site.url));
    for other in ["account".to_string(), format!("~/{coded}/x"), format!("~/guess/{coded}/x")] {
        let url = list.replace("list.m3u8", &other);
        assert_eq!(answers(&relay, &url, RECEIVER).await, 404, "{url}");
    }
    assert_eq!(site.asked().len(), before, "none of these reached the site");
}

#[tokio::test]
async fn a_subtitle_elsewhere_does_not_get_the_films_token() {
    let site = Site::start(|_, _| "WEBVTT".into_response()).await;
    let other = Site::elsewhere(|_, _| "WEBVTT".into_response()).await;
    let relay = ProxyState::start().await.unwrap();
    let film = format!("{}/film.mkv", site.url);
    let (own, away) = (format!("{}/en.vtt", site.url), format!("{}/en.vtt", other.url));
    for url in [&own, &away] {
        let open = relay.guard_beside(url, &token(), &film);
        assert_eq!(
            client().get(open).send().await.unwrap().text().await.unwrap(),
            "WEBVTT"
        );
        assert_eq!(&relay.guard_beside(url, &Headers::new(), &film), url);
    }
    assert_eq!(site.sent("cookie"), [Some("a=made-up".to_string())]);
    other.never_got_the_token();
    assert_eq!(relay.guard_beside("/tmp/en.srt", &token(), &film), "/tmp/en.srt");
}

#[tokio::test]
async fn old_addresses_make_room_but_never_one_that_is_playing() {
    let relay = ProxyState::start().await.unwrap();
    let (playing, _) = relay.guard("https://films.example/first.mkv", &token());
    let held = relay.guards.lock().values().next().unwrap().streaming.clone();
    for n in 0..MOST + 20 {
        relay.guard(&format!("https://films.example/{n}.mkv"), &token());
    }
    assert_eq!(relay.guards.lock().len(), MOST);
    assert!(relay.guarded_source(&playing).is_some());
    drop(held);
}

struct NamedRelay;
impl Drop for NamedRelay {
    fn drop(&mut self) {
        *RELAY.write().unwrap() = None;
    }
}

fn run(program: &str, args: &[&str]) -> std::process::Output {
    let run = std::process::Command::new(program)
        .args(args)
        .output()
        .expect("starts");
    assert!(
        run.status.success(),
        "{program}: {}",
        String::from_utf8_lossy(&run.stderr)
    );
    run
}

/// The real programs, against pretend sites: a film that is redirected, and a locked playlist whose
/// parts and key are on the second site.
#[tokio::test(flavor = "multi_thread")]
async fn ffmpeg_and_mpv_play_through_the_relay() {
    let on_path = |name: &str| std::process::Command::new(name).arg("--version").output().is_ok();
    if crate::transcode::locate_ffprobe().is_none() || !on_path("ffmpeg") {
        eprintln!("no FFmpeg; skipping");
        return;
    }
    let root = std::env::var_os("HARBOR_TEST_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = root.join(format!("pier-guard-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let files = dir.clone();
    let slips = Arc::new(AtomicUsize::new(0));
    let counted = slips.clone();
    let second = Site::elsewhere(move |path, headers| {
        if headers.contains_key("cookie") {
            counted.fetch_add(1, Ordering::Relaxed);
        }
        let Ok(bytes) = std::fs::read(files.join(path.trim_start_matches('/'))) else {
            return StatusCode::NOT_FOUND.into_response();
        };
        let from = headers.get("range").and_then(|v| v.to_str().ok());
        let ends = from.and_then(|r| r.strip_prefix("bytes=")?.split_once('-'));
        let from = ends
            .and_then(|(a, _)| a.parse::<usize>().ok())
            .unwrap_or(0)
            .min(bytes.len() - 1);
        let to = ends
            .and_then(|(_, b)| b.parse::<usize>().ok())
            .unwrap_or(bytes.len() - 1)
            .min(bytes.len() - 1);
        let range = format!("bytes {from}-{to}/{}", bytes.len());
        (
            StatusCode::PARTIAL_CONTENT,
            [("content-range", range)],
            bytes[from..=to].to_vec(),
        )
            .into_response()
    })
    .await;
    let away = second.url.clone();
    let lists = dir.clone();
    let first = Site::start(move |path, headers| match headers.get("cookie") {
        None => StatusCode::UNAUTHORIZED.into_response(),
        Some(_) if path.ends_with(".m3u8") => {
            let list = std::fs::read_to_string(lists.join(path.trim_start_matches('/'))).unwrap();
            ([("content-type", "application/vnd.apple.mpegurl")], list).into_response()
        }
        Some(_) => to(&format!("{away}{path}")),
    })
    .await;

    let at = |name: &str| dir.join(name).to_string_lossy().into_owned();
    let source = [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=320x180:r=25:d=20",
        "-f",
        "lavfi",
        "-i",
        "sine=d=20",
    ];
    let film = at("film.mkv");
    run(
        "ffmpeg",
        &[&source[..], &["-c:v", "mpeg4", "-g", "25", "-c:a", "aac", &film]].concat(),
    );
    std::fs::write(dir.join("key"), [7u8; 16]).unwrap();
    std::fs::write(
        dir.join("key.info"),
        format!("{}/key\n{}\n", second.url, at("key")),
    )
    .unwrap();
    let (info, parts, list) = (at("key.info"), at("part-%d.ts"), at("list.m3u8"));
    let base = format!("{}/", second.url);
    run(
        "ffmpeg",
        &[
            "-v",
            "error",
            "-y",
            "-i",
            &film,
            "-c",
            "copy",
            "-hls_time",
            "4",
            "-hls_list_size",
            "0",
            "-hls_key_info_file",
            &info,
            "-hls_segment_filename",
            &parts,
            "-hls_base_url",
            &base,
            &list,
        ],
    );

    let relay = ProxyState::start().await.unwrap();
    use_relay(&relay);
    let _named = NamedRelay;
    for name in ["film.mkv", "list.m3u8"] {
        let url = format!("{}/{name}", first.url);
        let probe = crate::cast_transcode::probe(&url, &token()).await.unwrap();
        assert!(
            (19.0..22.0).contains(&probe.duration),
            "{name} lasts {}",
            probe.duration
        );
        assert!(probe.video.is_some() && probe.audio.len() == 1, "{name}");
        if !on_path("mpv") {
            continue;
        }
        let (open, left) = relay.guard(&url, &token());
        assert!(left.is_empty());
        let played = tokio::task::spawn_blocking(move || {
            run(
                "mpv",
                &[
                    "--no-config",
                    "--vo=null",
                    "--ao=null",
                    "--untimed",
                    "--start=12",
                    "--length=3",
                    "--ytdl=no",
                    "--term-playing-msg=at=${=time-pos} of=${=duration}",
                    &open,
                ],
            )
        })
        .await
        .unwrap();
        let said = String::from_utf8_lossy(&played.stdout).into_owned();
        assert!(said.contains("of=20") || said.contains("of=19"), "{name}: {said}");
    }
    assert_eq!(slips.load(Ordering::Relaxed), 0);
    second.never_got_the_token();
    assert!(second.asked().iter().any(|p| p == "/key") && second.asked().iter().any(|p| p == "/part-3.ts"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A relay to which the sites of a test are outside the home, under a name of their own.
async fn relay_outside() -> (ProxyState, Arc<Mutex<Vec<crate::home_way::Stopped>>>) {
    let here = std::net::SocketAddr::from(([127, 0, 0, 1], 0));
    let client = reqwest::Client::builder()
        .resolve("films.invalid", here)
        .resolve("store.invalid", here);
    let relay = ProxyState::start_with(client).await.unwrap();
    let told = Arc::new(Mutex::new(Vec::new()));
    let note = told.clone();
    relay.home().tell_with(move |stop| note.lock().unwrap().push(stop));
    relay.home().say(vec![], vec![]);
    (relay, told)
}

fn outside(site: &Site, host: &str) -> String {
    site.url.replace("127.0.0.1", host)
}

fn place_of(site: &Site) -> String {
    site.url.trim_start_matches("http://").to_string()
}

async fn part(url: &str, from: u64) -> reqwest::Response {
    let request = client().get(url).header("range", format!("bytes={from}-"));
    request.send().await.unwrap()
}

fn cast_of(url: &str) -> crate::stream_proxy::RegisterArgs {
    serde_json::from_value(serde_json::json!({ "url": url })).unwrap()
}

#[tokio::test]
async fn a_site_that_sends_the_player_home_after_a_harmless_check_is_stopped() {
    let device = Site::start(|_, headers| film(500, headers)).await;
    let there = format!("{}/film.mkv", device.url);
    let asked = AtomicUsize::new(0);
    let site = Site::start(move |_, headers| match asked.fetch_add(1, Ordering::SeqCst) {
        0 => film(500, headers),
        _ => to(&there),
    })
    .await;
    let (relay, told) = relay_outside().await;
    let film_url = format!("{}/film.mkv", outside(&site, "films.invalid"));
    let (url, _) = relay.guard(&film_url, &Headers::new());
    assert_ne!(url, film_url, "mpv may not open it itself");
    assert_eq!(part(&url, 0).await.status(), 206);
    assert!(told.lock().unwrap().is_empty());
    assert_eq!(part(&url, 100).await.status(), 502);
    assert!(device.asked().is_empty(), "nothing reached the device");
    let stop = told.lock().unwrap()[0].clone();
    assert_eq!((stop.url, stop.address), (film_url.clone(), place_of(&device)));
    assert!(url.contains(&stop.relay));

    // A yes counts from the next request on, and so does a server that was set up in Pier.
    relay.home().say(vec![], vec![place_of(&device)]);
    assert_eq!(part(&url, 100).await.status(), 206);
    relay.home().say(vec![], vec![]);
    assert_eq!(part(&url, 200).await.status(), 502, "a yes can be taken back");
    relay.home().say(vec![device.url.clone()], vec![]);
    assert_eq!(part(&url, 100).await.status(), 206);
}

#[tokio::test]
async fn videos_at_home_and_channels_from_a_list_are_opened_directly() {
    let (relay, _) = relay_outside().await;
    let direct = |url: &str| relay.guard(url, &Headers::new()).0 == url;
    assert!(direct("http://192.168.1.5:8096/film.mkv"));
    assert!(direct("http://127.0.0.1:3000/stream/film"));
    assert!(!direct("https://films.example/channel.m3u8"));
    relay.home().leave_alone("https://films.example/channel.m3u8");
    assert!(direct("https://films.example/channel.m3u8"));
    // With a token it goes through the relay as before, and is not looked at either.
    let device = Site::start(|_, headers| film(500, headers)).await;
    let there = format!("{}/film", device.url);
    let site = Site::start(move |_, _| to(&there)).await;
    let channel = format!("{}/channel", outside(&site, "films.invalid"));
    relay.home().leave_alone(&channel);
    let (url, _) = relay.guard(&channel, &token());
    assert_eq!(part(&url, 0).await.status(), 206);
}

#[tokio::test]
async fn a_jump_goes_straight_to_where_the_redirects_ended() {
    let store = Site::start(|_, headers| film(9000, headers)).await;
    let there = format!("{}/film.mkv", outside(&store, "store.invalid"));
    let site = Site::start(move |_, _| to(&there)).await;
    let (relay, _) = relay_outside().await;
    let film_url = format!("{}/film.mkv", outside(&site, "films.invalid"));
    for headers in [Headers::new(), token()] {
        let before = site.asked().len();
        let (url, _) = relay.guard(&film_url, &headers);
        for from in [0, 5000, 42] {
            let answer = part(&url, from).await;
            assert_eq!(answer.status(), 206);
            assert_eq!(answer.bytes().await.unwrap()[0], (from % 251) as u8);
        }
        assert_eq!(site.asked().len() - before, 1);
    }
    store.never_got_the_token();
}

#[tokio::test]
async fn a_link_that_works_once_is_asked_for_anew_at_each_jump() {
    let used = Mutex::new(std::collections::HashSet::new());
    let store = Site::start(move |path, headers| {
        if used.lock().unwrap().insert(path.to_string()) {
            film(9000, headers)
        } else {
            StatusCode::GONE.into_response()
        }
    })
    .await;
    let there = outside(&store, "store.invalid");
    let links = AtomicUsize::new(0);
    let site =
        Site::start(move |_, _| to(&format!("{there}/{}", links.fetch_add(1, Ordering::SeqCst))))
            .await;
    let (relay, _) = relay_outside().await;
    let film_url = format!("{}/film.mkv", outside(&site, "films.invalid"));
    let (url, _) = relay.guard(&film_url, &Headers::new());
    for from in [0, 5000, 42, 7000] {
        assert_eq!(part(&url, from).await.status(), 206);
    }
    assert_eq!(site.asked().len(), 4);
    assert_eq!(store.asked().len(), 5, "the old link is tried once more only");
}

#[tokio::test]
async fn a_playlist_or_dash_file_that_names_a_device_outright_is_stopped() {
    let device = Site::start(|_, headers| film(500, headers)).await;
    let home = device.url.clone();
    let site = Site::start(move |path, headers| match path {
        "/list.m3u8" => format!("#EXTM3U\n#EXTINF:4,\n/own.ts\n#EXTINF:4,\n{home}/part.ts\n")
            .into_response(),
        "/film.mpd" => format!(
            "<MPD xmlns=\"http://www.w3.org/2001/XMLSchema-instance\">\
             <BaseURL>{home}/parts/</BaseURL></MPD>"
        )
        .into_response(),
        "/own.mpd" => "<MPD><BaseURL>parts/</BaseURL></MPD>".into_response(),
        _ => film(500, headers),
    })
    .await;
    let (relay, told) = relay_outside().await;
    let at = outside(&site, "films.invalid");
    let (list, _) = relay.guard(&format!("{at}/list.m3u8"), &Headers::new());
    let parts = named(&client().get(&list).send().await.unwrap().text().await.unwrap(), &list);
    assert_eq!(parts.len(), 2);
    assert_eq!(part(&parts[0], 0).await.status(), 206);
    assert_eq!(part(&parts[1], 0).await.status(), 502);
    let (dash, _) = relay.guard(&format!("{at}/film.mpd"), &Headers::new());
    assert_eq!(client().get(&dash).send().await.unwrap().status(), 502);
    assert_eq!(told.lock().unwrap().len(), 2);
    let (own, _) = relay.guard(&format!("{at}/own.mpd"), &Headers::new());
    let own = client().get(&own).send().await.unwrap();
    assert_eq!(own.status(), 200);
    assert!(own.text().await.unwrap().contains("parts/"));
    assert!(device.asked().is_empty());
}

#[tokio::test]
async fn a_cast_is_stopped_too_but_never_one_from_a_home_server_that_was_set_up() {
    let device = Site::start(|_, headers| film(500, headers)).await;
    let there = format!("{}/film.mkv", device.url);
    let site = Site::start(move |_, _| to(&there)).await;
    let (relay, told) = relay_outside().await;
    let film_url = format!("{}/film.mkv", outside(&site, "films.invalid"));
    // The TV is on the network, so its address is taken back to this computer.
    let here = |url: String| {
        let path = url.splitn(4, '/').nth(3).unwrap().to_string();
        format!("http://127.0.0.1:{}/{path}", relay.port)
    };
    let cast = here(relay.register_cast(cast_of(&film_url)).await.url);
    assert_eq!(part(&cast, 0).await.status(), 502);
    assert!(device.asked().is_empty());
    assert!(told.lock().unwrap().is_empty(), "the question is not for a TV");

    relay.home().say(vec![device.url.clone()], vec![]);
    assert_eq!(part(&cast, 0).await.status(), 206, "a site that leads to the own server");
    let own = here(relay.register_cast(cast_of(&format!("{}/film.mkv", device.url))).await.url);
    assert_eq!(part(&own, 0).await.status(), 206, "the own server itself");
}

#[tokio::test]
async fn reading_ahead_before_the_player_opens_is_looked_at_as_well() {
    let device = Site::start(|_, headers| film(500, headers)).await;
    let there = format!("{}/film.mkv", device.url);
    let site = Site::start(move |_, _| to(&there)).await;
    let (relay, told) = relay_outside().await;
    let mut args = cast_of(&format!("{}/film.mkv", outside(&site, "films.invalid")));
    args.prebuffer_bytes = Some(1);
    relay.register(args).await;
    for _ in 0..100 {
        if !told.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(told.lock().unwrap().len(), 1);
    assert!(device.asked().is_empty());
}

#[tokio::test]
async fn a_video_without_a_secret_that_cannot_be_reached_fails_at_once() {
    let (relay, _) = relay_outside().await;
    // Nobody there, and somebody whose secure connection is no good.
    let dead = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let dead_at = dead.local_addr().unwrap().port();
    drop(dead);
    let bad = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let bad_at = bad.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = bad.accept().await {
            let _ = stream.write_all(b"no certificate here\r\n\r\n").await;
        }
    });
    for url in [
        format!("http://films.invalid:{dead_at}/film.mkv"),
        format!("https://films.invalid:{bad_at}/film.mkv"),
        format!("http://films.invalid:{dead_at}/film.mpd"),
    ] {
        let (through, _) = relay.guard(&url, &Headers::new());
        assert_ne!(through, url);
        let answer = tokio::time::timeout(Duration::from_secs(3), part(&through, 0)).await;
        assert_eq!(answer.expect("no waiting").status(), 502, "{url}");
    }
}

#[tokio::test]
async fn a_video_that_has_answered_is_waited_for_when_it_goes_away() {
    let (relay, _) = relay_outside().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let first = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let _ = stream.read(&mut [0; 4096]).await;
        let answer = "HTTP/1.1 206 P\r\ncontent-range: bytes 0-0/500\r\ncontent-length: 1\r\nconnection: close\r\n\r\nx";
        stream.write_all(answer.as_bytes()).await.unwrap();
    });
    let film_url = format!("http://films.invalid:{}/film.mkv", address.port());
    let (url, _) = relay.guard(&film_url, &Headers::new());
    assert_eq!(part(&url, 0).await.bytes().await.unwrap().len(), 1);
    first.await.unwrap();
    let asked = tokio::spawn(async move { part(&url, 1).await.status() });
    tokio::time::sleep(Duration::from_millis(900)).await;
    let _site = Site::on(TcpListener::bind(address).await.unwrap(), |_, headers| film(500, headers));
    assert_eq!(asked.await.unwrap(), 206);
}

#[tokio::test]
async fn parts_that_a_dash_video_names_in_full_are_looked_at_too() {
    let device = Site::start(|_, headers| film(500, headers)).await;
    let home = format!("{}/part.m4s", device.url);
    let store = Site::start(move |path, headers| match path {
        "/v/home.m4s" => to(&home),
        _ => film(500, headers),
    })
    .await;
    let there = outside(&store, "store.invalid");
    let text = format!(
        "<MPD xmlns=\"http://www.w3.org/2001/XMLSchema-instance\"><BaseURL>{there}/v/</BaseURL>\
         <BaseURL>{there}</BaseURL><SegmentTemplate media=\"{there}/v/$Number%05d$.m4s?a=1&amp;b=2\"/></MPD>"
    );
    let site = Site::start(move |_, _| text.clone().into_response()).await;
    let (relay, told) = relay_outside().await;
    let film_url = format!("{}/film.mpd", outside(&site, "films.invalid"));
    let (dash, _) = relay.guard(&film_url, &token());
    let answer = client().get(&dash).send().await.unwrap();
    let length = answer.content_length();
    let written = answer.text().await.unwrap();
    assert_eq!(length, Some(written.len() as u64));
    assert!(!written.contains("store.invalid"), "{written}");
    assert!(written.contains("xmlns=\"http://www.w3.org/2001/XMLSchema-instance\""));
    assert!(written.contains("/v/$Number%05d$.m4s?a=1&amp;b=2\""));
    let mut bases = written.split("<BaseURL>").skip(1).map(|b| b.split('<').next().unwrap());
    let (parts, root) = (bases.next().unwrap(), bases.next().unwrap());
    assert!(parts.ends_with("/v/") && root.ends_with('/'));
    assert_eq!(part(&format!("{parts}1.m4s?a=1"), 0).await.status(), 206);
    assert_eq!(part(&format!("{root}2.m4s"), 0).await.status(), 206);
    assert_eq!(store.asked(), ["/v/1.m4s?a=1", "/2.m4s"]);
    store.never_got_the_token();
    assert_eq!(part(&format!("{parts}home.m4s"), 0).await.status(), 502);
    assert!(device.asked().is_empty());
    let told = told.lock().unwrap();
    assert_eq!(told.len(), 1);
    assert_eq!(told[0].url, film_url, "the page knows which video it is about");
    assert!(dash.contains(&told[0].relay));
    let made_up = parts.replace("/~site/", "/~site/x");
    assert_eq!(part(&format!("{made_up}1.m4s"), 0).await.status(), 404);
    // What a film asks for that is no secret, its parts get as well.
    let named = Headers::from([("Referer".to_string(), "http://films.example/".to_string())]);
    let (dash, _) = relay.guard(&film_url, &named);
    let written = client().get(&dash).send().await.unwrap().text().await.unwrap();
    let parts = written.split("<BaseURL>").nth(1).unwrap().split('<').next().unwrap();
    assert_eq!(part(&format!("{parts}3.m4s"), 0).await.status(), 206);
    assert_eq!(store.sent("referer").last().unwrap().as_deref(), Some("http://films.example/"));
}

#[tokio::test]
async fn a_dash_video_that_was_sent_elsewhere_finds_its_parts_there() {
    let store = Site::start(|path, headers| match path {
        "/v/plain.mpd" => "<MPD a=\"b\"><Period><SegmentTemplate media=\"$Number$.m4s\"/></Period></MPD>".into_response(),
        "/v/own.mpd" => "<MPD><BaseURL> hd/</BaseURL><Period/></MPD>".into_response(),
        "/v/root.mpd" => "<MPD><BaseURL>/hd/</BaseURL><Period/></MPD>".into_response(),
        "/v/hd/1.m4s" | "/hd/1.m4s" | "/v/1.m4s" => film(500, headers),
        _ => axum::http::StatusCode::NOT_FOUND.into_response(),
    })
    .await;
    let there = outside(&store, "store.invalid");
    let site = Site::start(move |path, _| to(&format!("{there}/v{path}"))).await;
    let (relay, _) = relay_outside().await;
    for (name, asked) in [("plain", "/v/1.m4s"), ("own", "/v/hd/1.m4s"), ("root", "/hd/1.m4s")] {
        let (dash, _) = relay.guard(&format!("{}/{name}.mpd", outside(&site, "films.invalid")), &Headers::new());
        let written = client().get(&dash).send().await.unwrap().text().await.unwrap();
        let base = written.split("<BaseURL>").nth(1).unwrap().split('<').next().unwrap().trim();
        assert_eq!(part(&format!("{base}1.m4s"), 0).await.status(), 206, "{written}");
        assert_eq!(store.asked().last().unwrap(), asked);
    }
}
