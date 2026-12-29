//! What the streaming server answers, and to whom. Everything here stays on this computer.

use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use axum::body::Body;
use axum::http::StatusCode;
use axum::response::Redirect;
use axum::routing::get;
use futures_util::{stream, StreamExt};
use reqwest::Method;

use super::address_key::{guard, AddressKey};
use super::*;

type MayBeAt = fn(IpAddr) -> bool;

const HASH: &str = "00112233445566778899aabbccddeeff00112233";

struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("pier-address-{}", uuid::Uuid::new_v4())))
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn quiet_session(folder: &Folder, tracker_may_be_at: Option<MayBeAt>) -> Arc<Session> {
    std::fs::create_dir_all(&folder.0).unwrap();
    Session::new_with_opts(
        folder.0.clone(),
        SessionOptions {
            disable_dht: true,
            tracker_may_be_at,
            ..Default::default()
        },
    )
    .await
    .unwrap()
}

async fn serve(at: &str, router: axum::Router) -> u16 {
    let listener = tokio::net::TcpListener::bind((at, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, router).await });
    port
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

async fn assert_refused(answer: reqwest::Response, what: &str) {
    assert_eq!(answer.status(), 403, "{what}");
    assert_eq!(answer.headers()["referrer-policy"], "no-referrer", "{what}");
    for name in answer.headers().keys() {
        assert!(
            [
                "referrer-policy",
                "content-length",
                "transfer-encoding",
                "date"
            ]
            .contains(&name.as_str()),
            "{what} says {name}"
        );
    }
    assert!(answer.bytes().await.unwrap().is_empty(), "{what}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_the_key_opens_the_streaming_server() {
    let folder = Folder::new();
    let session = quiet_session(&folder, None).await;
    let key = AddressKey::for_this_run();
    let right = key.get();
    let port = serve(
        "127.0.0.1",
        stream_route::router(session.clone(), key.clone()),
    )
    .await;
    let client = client();
    let ask = |method: Method, path: String, host: &str| {
        client
            .request(method, format!("http://127.0.0.1:{port}{path}"))
            .header("host", host)
            .header("origin", "http://pier.example:8787")
            .header("access-control-request-method", "GET")
            .header("content-type", "application/json")
            .send()
    };
    let hosts = [
        format!("127.0.0.1:{port}"),
        format!("192.168.1.5:{port}"),
        format!("my-mac.local:{port}"),
        format!("my-mac.tail1234.ts.net:{port}"),
        "someone-elses.example".to_string(),
    ];

    let mut wrong = right.clone().into_bytes();
    wrong[25] = if wrong[25] == b'a' { b'b' } else { b'a' };
    let wrong = String::from_utf8(wrong).unwrap();
    for start in [
        String::new(),
        "/".into(),
        format!("/{wrong}"),
        format!("/{}", &right[1..]),
        format!("/{right}a"),
        format!("//{right}"),
        format!("/stream/{right}"),
    ] {
        for (method, path) in [
            (Method::GET, "/health".to_string()),
            (Method::GET, "/settings".into()),
            (Method::OPTIONS, "/settings".into()),
            (Method::OPTIONS, format!("/{HASH}/create")),
            (Method::POST, format!("/{HASH}/create")),
            (Method::GET, format!("/{HASH}/0")),
            (Method::HEAD, format!("/{HASH}/0")),
            (Method::GET, format!("/stream/{HASH}/0")),
            (Method::GET, "/nothing/like/this".into()),
        ] {
            for host in &hosts {
                let what = format!("{method} {start}{path} at {host}");
                let answer = ask(method.clone(), format!("{start}{path}"), host)
                    .await
                    .unwrap();
                assert_refused(answer, &what).await;
            }
        }
    }
    assert_eq!(session.with_torrents(|all| all.count()), 0);

    for host in &hosts {
        for (method, path, status) in [
            (Method::GET, "/health", 200),
            (Method::GET, "/settings", 200),
            (Method::OPTIONS, "/settings", 204),
            (Method::GET, "/nothing/like/this", 404),
        ] {
            let answer = ask(method.clone(), format!("/{right}{path}"), host)
                .await
                .unwrap();
            let headers = answer.headers();
            assert_eq!(answer.status(), status, "{method} {path} at {host}");
            assert_eq!(
                headers["access-control-allow-origin"],
                "http://pier.example:8787"
            );
            assert_eq!(headers["vary"], "Origin");
            assert_eq!(headers["referrer-policy"], "no-referrer");
            assert!(!headers.contains_key("access-control-allow-credentials"));
        }
    }
    // A phone may start what was typed with a capital letter.
    let typed = format!("/{}/health", right.to_ascii_uppercase());
    let answer = ask(Method::GET, typed, &hosts[0]).await.unwrap();
    assert_eq!(answer.text().await.unwrap(), "ok");

    key.replace(AddressKey::for_this_run().get());
    let old = ask(Method::GET, format!("/{right}/health"), &hosts[0])
        .await
        .unwrap();
    assert_refused(old, "the address from before").await;
    let new = ask(Method::GET, format!("/{}/health", key.get()), &hosts[0])
        .await
        .unwrap();
    assert_eq!(new.status(), 200);
    session.stop().await;
}

#[tokio::test]
async fn a_new_address_ends_what_the_old_one_is_sending() {
    let key = AddressKey::for_this_run();
    let endless = || async {
        let first = stream::iter([Ok::<_, std::io::Error>("first")]);
        Body::from_stream(first.chain(stream::pending()))
    };
    let router = axum::Router::new()
        .route("/{key}/endless", get(endless))
        .layer(axum::middleware::from_fn_with_state(key.clone(), guard));
    let port = serve("127.0.0.1", router).await;
    let mut answer = client()
        .get(format!("http://127.0.0.1:{port}/{}/endless", key.get()))
        .send()
        .await
        .unwrap();
    assert_eq!(answer.chunk().await.unwrap().unwrap(), "first");
    let more = timeout(Duration::from_millis(300), answer.chunk()).await;
    assert!(more.is_err(), "it ended by itself");
    key.replace(AddressKey::for_this_run().get());
    let end = timeout(Duration::from_secs(5), answer.chunk()).await;
    assert!(!matches!(end.expect("still open"), Ok(Some(_))));
}

/// Counts who asks it for something.
#[derive(Clone, Default)]
struct Asked(Arc<AtomicUsize>);

impl Asked {
    fn count(&self) -> usize {
        self.0.load(Ordering::SeqCst)
    }

    async fn http(&self) -> u16 {
        let asked = self.clone();
        let router = axum::Router::new().fallback(move || async move {
            asked.0.fetch_add(1, Ordering::SeqCst);
            StatusCode::NOT_FOUND
        });
        serve("127.0.0.1", router).await
    }

    async fn udp(&self) -> u16 {
        let socket = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = socket.local_addr().unwrap().port();
        let asked = self.clone();
        tokio::spawn(async move {
            while socket.recv_from(&mut [0; 64]).await.is_ok() {
                asked.0.fetch_add(1, Ordering::SeqCst);
            }
        });
        port
    }
}

/// Opens a torrent that names `tracker` and gives it three seconds.
async fn open_with(tracker: String, tracker_may_be_at: Option<MayBeAt>) {
    let folder = Folder::new();
    let session = quiet_session(&folder, tracker_may_be_at).await;
    let magnet = trackers::embed_into_magnet(&build_magnet(HASH), &[tracker]);
    let opened = session.add_torrent(AddTorrent::from_url(magnet.as_str()), None);
    let _ = timeout(Duration::from_secs(3), opened).await;
    session.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_torrents_tracker_does_not_lead_into_the_home() {
    let cases = [
        "http://127.0.0.1",
        "http://localhost",
        "udp://127.0.0.1",
        "udp://localhost",
    ];
    futures_util::future::join_all(cases.map(|start| async move {
        for guarded in [false, true] {
            let asked = Asked::default();
            let port = if start.starts_with("udp") {
                asked.udp().await
            } else {
                asked.http().await
            };
            let may_be_at: MayBeAt = trackers::may_be_at;
            open_with(
                format!("{start}:{port}/announce"),
                guarded.then_some(may_be_at),
            )
            .await;
            // Without the check it is asked, so this is a tracker that would work.
            assert_eq!(asked.count() == 0, guarded, "{start}, checked: {guarded}");
        }
    }))
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_redirect_does_not_lead_into_the_home() {
    // [::1] plays the site outside here, 127.0.0.1 the home.
    fn outside(ip: IpAddr) -> bool {
        ip.is_ipv6()
    }
    futures_util::future::join_all(["127.0.0.1", "localhost"].map(|name| async move {
        for guarded in [false, true] {
            let home = Asked::default();
            let to = format!("http://{name}:{}/settings", home.http().await);
            let site = Asked::default();
            let seen = site.clone();
            let router = axum::Router::new().fallback(move || async move {
                seen.0.fetch_add(1, Ordering::SeqCst);
                Redirect::temporary(&to)
            });
            let port = serve("::1", router).await;
            let may_be_at: MayBeAt = outside;
            open_with(
                format!("http://[::1]:{port}/announce"),
                guarded.then_some(may_be_at),
            )
            .await;
            assert!(site.count() > 0, "the site was never asked");
            assert_eq!(home.count() == 0, guarded, "to {name}, checked: {guarded}");
        }
    }))
    .await;
}
