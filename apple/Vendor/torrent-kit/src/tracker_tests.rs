//! A torrent's trackers must not lead into the home (BUG 889). Everything here is on this computer: no torrent, no network.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use axum::http::StatusCode;

use crate::e2e_tests::ONE;
use crate::engine::{AddRequest, Engine, Options};

/// Counts who asks it for something.
#[derive(Clone, Default)]
struct Asked(Arc<AtomicUsize>);

impl Asked {
    fn count(&self) -> usize {
        self.0.load(Ordering::SeqCst)
    }

    async fn http(&self) -> u16 {
        let asked = self.clone();
        serve(
            "127.0.0.1",
            axum::Router::new().fallback(move || async move {
                asked.0.fetch_add(1, Ordering::SeqCst);
                StatusCode::NOT_FOUND
            }),
        )
        .await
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

async fn serve(host: &str, router: axum::Router) -> u16 {
    let listener = tokio::net::TcpListener::bind((host, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, router).await });
    port
}

/// Opens a torrent as the apps do and gives it two seconds.
async fn open(link: String, trackers: Vec<String>, home_is_fine: bool) {
    let _one = ONE.lock().await;
    let cache = tempfile::tempdir().unwrap();
    let engine = Engine::start(Options {
        cache_dir: cache.path().to_string_lossy().into_owned(),
        dht: false,
        allow_local_peers: home_is_fine,
        ..Default::default()
    })
    .await
    .unwrap();
    let request = AddRequest {
        link,
        trackers,
        timeout_seconds: Some(2),
        ..Default::default()
    };
    assert!(engine.add(request).await.is_err());
    engine.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_torrents_tracker_does_not_lead_into_the_home() {
    let hash = "b".repeat(40);
    let mut wrong = Vec::new();
    for start in [
        "http://127.0.0.1",
        "http://localhost",
        "http://2130706433",
        "http://[::ffff:127.0.0.1]",
        "udp://127.0.0.1",
        "udp://localhost",
    ] {
        for home_is_fine in [true, false] {
            let asked = Asked::default();
            let port = if start.starts_with("udp") {
                asked.udp().await
            } else {
                asked.http().await
            };
            let tracker = format!("{start}:{port}/announce");
            // One comes in the link, the next beside it.
            if start.contains("localhost") {
                open(hash.clone(), vec![tracker], home_is_fine).await;
            } else {
                let link = format!("magnet:?xt=urn:btih:{hash}&tr={tracker}");
                open(link, vec![], home_is_fine).await;
            }
            // Where home is fine it is asked, so this is a tracker that would work.
            if (asked.count() > 0) != home_is_fine {
                wrong.push(format!(
                    "{start}, home is fine: {home_is_fine}, asked {}",
                    asked.count()
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Files can also be named at a web address (a "web seed"). The engine doesn't use those, at home or elsewhere.
#[tokio::test(flavor = "multi_thread")]
async fn a_web_seed_is_never_asked() {
    let asked = Asked::default();
    let port = asked.http().await;
    let site = format!("http://127.0.0.1:{port}/a");
    let link = format!(
        "magnet:?xt=urn:btih:{}&tr=http://127.0.0.1:9/a&ws={site}&as={site}&xs={site}",
        "b".repeat(40)
    );
    open(link, vec![], true).await;
    assert_eq!(asked.count(), 0);
}

// Cut here for the engine from before.

/// `[::1]` plays the internet here and 127.0.0.1 the home.
fn outside(ip: std::net::IpAddr) -> bool {
    ip.is_ipv6()
}

async fn announce(tracker: String, tracker_may_be_at: Option<fn(std::net::IpAddr) -> bool>) {
    let folder = tempfile::tempdir().unwrap();
    let session = librqbit::Session::new_with_opts(
        folder.path().into(),
        librqbit::SessionOptions {
            disable_dht: true,
            tracker_may_be_at,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let link = format!("magnet:?xt=urn:btih:{}&tr={tracker}", "b".repeat(40));
    let opened = session.add_torrent(librqbit::AddTorrent::from_url(link), None);
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), opened).await;
    session.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_redirect_does_not_lead_into_the_home() {
    for name in ["127.0.0.1", "localhost"] {
        for checked in [false, true] {
            let home = Asked::default();
            let to = format!("http://{name}:{}/settings", home.http().await);
            let site = Asked::default();
            let seen = site.clone();
            let router = axum::Router::new().fallback(move || async move {
                seen.0.fetch_add(1, Ordering::SeqCst);
                axum::response::Redirect::temporary(&to)
            });
            let port = serve("::1", router).await;
            announce(
                format!("http://[::1]:{port}/announce"),
                checked.then_some(outside as _),
            )
            .await;
            assert!(site.count() > 0, "the site was never asked");
            assert_eq!(home.count() == 0, checked, "to {name}, checked: {checked}");
        }
    }
}

/// A tracker outside is asked as before, also one that sends on to another place outside.
#[tokio::test(flavor = "multi_thread")]
async fn a_tracker_outside_still_works() {
    for name in ["[::1]", "localhost"] {
        let last = Asked::default();
        let seen = last.clone();
        let router = axum::Router::new().fallback(move || async move {
            seen.0.fetch_add(1, Ordering::SeqCst);
            StatusCode::NOT_FOUND
        });
        let to = format!("http://{name}:{}/announce", serve("::1", router).await);
        let first = axum::Router::new()
            .fallback(move || async move { axum::response::Redirect::temporary(&to) });
        let port = serve("::1", first).await;
        announce(format!("http://{name}:{port}/announce"), Some(outside)).await;
        assert!(last.count() > 0, "{name}");
    }
}
