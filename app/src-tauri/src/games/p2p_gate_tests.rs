use super::*;
use crate::games::p2p_gate::SwarmPolicy;

fn policy(open: bool, agreed: &[&str]) -> SwarmPolicy {
    SwarmPolicy {
        open,
        agreed: agreed.iter().map(|hash| hash.to_string()).collect(),
    }
}
/// A manager as Pier starts it, before the window has said anything.
fn untold(root: &Path) -> Arc<Torrents> {
    let queue = Queue::load(root.join("queue"), Vec::new(), |_| {}).unwrap();
    Torrents::new_with_queue(root.join("state"), Arc::new(|_| {}), queue, Arc::new(Bandwidth::default()), Arc::default()).unwrap()
}
async fn status(manager: &Torrents, id: &str, wanted: Status) -> TorrentRecord {
    tokio::time::timeout(Duration::from_secs(25), async {
        loop {
            let row = manager.list("alice").unwrap().into_iter().find(|row| row.id == id).unwrap();
            if row.status == wanted {
                return row;
            }
            assert_ne!(row.status, Status::Failed, "{:?}", row.error);
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn nothing_joins_a_swarm_before_the_window_says_so() {
    let root = root();
    let manager = untold(&root);
    let magnet = format!("magnet:?xt=urn:btih:{}", "a".repeat(40));
    let review = |source: String| manager.inspect("alice".into(), source, uuid::Uuid::new_v4().to_string());
    assert_eq!(review(magnet).await.unwrap_err(), "torrent_blocked");

    // A torrent file is read from the disk, which asks nobody anything.
    let source = root.join("local.torrent");
    fs::write(&source, fake("content.bin")).unwrap();
    let plan = review(source.to_string_lossy().into_owned()).await.unwrap();
    let start = |name: &str| manager.start(request("alice", &plan, &root, name));
    assert_eq!(start("refused").await.unwrap_err(), "torrent_blocked");
    assert!(!root.join("refused").exists());
    assert!(manager.list("alice").unwrap().is_empty());
    assert!(manager.jobs.lock().unwrap().is_empty());

    // A yes counts for its own torrent only, however the hash is written.
    manager.gate.set(policy(false, &[&"b".repeat(40)]));
    assert_eq!(start("refused").await.unwrap_err(), "torrent_blocked");
    manager.gate.set(policy(false, &[&plan.info_hash.to_uppercase()]));
    let record = start("agreed").await.unwrap();
    manager.action("alice".into(), record.id, "pause".into()).await.unwrap();
}

#[tokio::test]
async fn what_was_in_the_list_before_a_restart_stays_out_of_the_swarm() {
    let root = root();
    let before = untold(&root);
    before.gate.set(policy(true, &[]));
    let plan = before.prepare("alice", fake("content.bin"), vec![]).unwrap();
    let record = before.start(request("alice", &plan, &root, "kept")).await.unwrap();
    before.action("alice".into(), record.id.clone(), "pause".into()).await.unwrap();
    drop(before);

    let manager = untold(&root);
    let resume = || manager.action("alice".into(), record.id.clone(), "resume".into());
    assert_eq!(resume().await.unwrap_err(), "torrent_blocked");
    assert_eq!(manager.list("alice").unwrap()[0].status, Status::Paused);
    assert!(manager.jobs.lock().unwrap().is_empty());
    // Removing it from the list and ordering it still work.
    manager.gate.set(policy(true, &[]));
    resume().await.unwrap();
    manager.gate.set(policy(false, &[]));
    status(&manager, &record.id, Status::Paused).await;
    manager.action("alice".into(), record.id.clone(), "remove".into()).await.unwrap();
    assert!(Path::new(&record.destination).exists());
}

#[tokio::test]
async fn a_review_that_is_running_ends_with_the_yes() {
    let root = root();
    let manager = untold(&root);
    let hash = "a".repeat(40);
    // A tracker that never answers, so the review keeps looking.
    let silent = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let tracker = silent.local_addr().unwrap();
    manager.gate.set(policy(false, &[&hash]));
    let running = tokio::spawn({
        let manager = manager.clone();
        async move {
            let source = format!("magnet:?xt=urn:btih:{hash}&tr=udp://{tracker}/announce");
            manager.inspect("alice".into(), source, uuid::Uuid::new_v4().to_string()).await
        }
    });
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(!running.is_finished());
    manager.gate.set(policy(false, &[]));
    let ended = tokio::time::timeout(Duration::from_secs(5), running).await.unwrap().unwrap();
    assert_eq!(ended.unwrap_err(), "torrent_canceled");
    assert!(manager.plans.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_switch_stops_what_runs_and_what_waits_and_keeps_the_files() {
    let root = root();
    let source = root.join("source");
    fs::create_dir(&source).unwrap();
    let bytes: Vec<u8> = (0..8 * 1024 * 1024 + 137).map(|i| ((i * 37 + i / 53) % 251) as u8).collect();
    fs::write(source.join("world.dat"), &bytes).unwrap();
    let metadata = librqbit::create_torrent(&source, librqbit::CreateTorrentOptions { piece_length: Some(32 * 1024), ..Default::default() })
        .await
        .unwrap()
        .as_bytes()
        .unwrap()
        .to_vec();
    let seed = Session::new_with_opts(source.clone(), SessionOptions { disable_dht: true, disable_dht_persistence: true, listen_port_range: Some(45100..45900), ..Default::default() }).await.unwrap();
    let shared = seed
        .add_torrent(AddTorrent::from_bytes(metadata.clone()), Some(AddTorrentOptions { output_folder: Some(source.to_string_lossy().into_owned()), overwrite: true, disable_trackers: true, ..Default::default() }))
        .await
        .unwrap()
        .into_handle()
        .unwrap();
    shared.wait_until_initialized().await.unwrap();
    let peer: SocketAddr = format!("127.0.0.1:{}", seed.tcp_listen_port().unwrap()).parse().unwrap();

    let manager = untold(&root);
    manager.gate.set(policy(true, &[]));
    let running = manager.prepare("alice", metadata, vec![peer]).unwrap();
    let running = manager.start(request("alice", &running, &root, "running")).await.unwrap();
    tokio::time::timeout(Duration::from_secs(25), async {
        while manager.list("alice").unwrap()[0].received == 0 {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap();
    let plan = manager.prepare("alice", fake("content.bin"), vec![]).unwrap();
    let other = manager.start(request("alice", &plan, &root, "other")).await.unwrap();

    // A yes for one torrent doesn't keep the other one going.
    manager.gate.set(policy(false, &[&running.info_hash]));
    status(&manager, &other.id, Status::Paused).await;
    assert_eq!(manager.list("alice").unwrap().iter().find(|row| row.id == running.id).unwrap().status, Status::Downloading);

    manager.gate.set(policy(false, &[]));
    let stopped = status(&manager, &running.id, Status::Paused).await;
    assert_eq!(stopped.peers, 0);
    assert!(stopped.received > 0 && stopped.received < stopped.total_bytes);
    assert!(fs::metadata(Path::new(&running.destination).join("world.dat")).unwrap().len() > 0);
    tokio::time::timeout(Duration::from_secs(5), async {
        while shared.stats().live.is_some_and(|live| live.snapshot.peer_stats.live > 0) {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("nobody is connected any more");
    assert_eq!(manager.action("alice".into(), running.id.clone(), "resume".into()).await.unwrap_err(), "torrent_blocked");

    manager.gate.set(policy(false, &[&running.info_hash]));
    manager.known_peers.lock().unwrap().insert(running.id.clone(), vec![peer]);
    manager.action("alice".into(), running.id.clone(), "resume".into()).await.unwrap();
    status(&manager, &running.id, Status::Complete).await;
    assert_eq!(fs::read(Path::new(&running.destination).join("world.dat")).unwrap(), bytes);
    seed.stop().await;
}
