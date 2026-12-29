//! Attacks of a separate tester, against the made-up GitHub.
use super::*;
#[test]
fn g1_made_public_in_the_middle_of_a_visit_gets_nothing_more() {
    let world = World::new();
    let hub = Hub::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    pc.save("a", "0");
    pc.now("").unwrap();
    pc.connect(&hub);
    hub.set(|s| s.offline = true);
    for i in 0..5 {
        for f in 0..70 {
            pc.save(&format!("f{f}"), &format!("private {i} {f}"));
        }
        pc.now("").unwrap();
    }
    pc.wait_github();
    hub.set(|s| {
        s.offline = false;
        s.asked.clear();
        s.trick = Some(Box::new(|r| r.public = true));
    });
    pc.fake.clock.fetch_add(3_600_000, Ordering::Relaxed);
    pc.visit();
    let asked = hub.set(|s| s.asked.clone());
    let first = asked.iter().position(|a| a.starts_with("PATCH")).unwrap();
    let after = asked[first + 1..]
        .iter()
        .filter(|a| a.starts_with("POST") || a.starts_with("PATCH"))
        .count();
    println!(
        "state {:?} {:?}; sent after it became public: {after}",
        pc.github().state,
        pc.github().problem
    );
    assert_eq!(
        after, 0,
        "files go on into a public repository until the visit ends"
    );
    let shown = pc.github();
    assert_eq!(
        (shown.state, shown.problem.as_deref()),
        (SaveGithubState::NotOurs, Some("save_public"))
    );
}
#[test]
fn g1b_public_between_two_files_stops_within_one_small_batch() {
    for after in [0, 1, 7, 25, 61, 62] {
        let world = World::new();
        let hub = Hub::new();
        let pc = world.pc("one");
        pc.library(&[quest()]);
        pc.save("a", "0");
        pc.now("").unwrap();
        pc.connect(&hub);
        hub.set(|s| s.offline = true);
        for f in 0..70 {
            pc.save(&format!("f{f}"), &format!("private {f}"));
        }
        pc.now("").unwrap();
        pc.wait_github();
        let records = hub.records();
        hub.set(|s| {
            s.offline = false;
            s.asked.clear();
            s.open_after = Some(after);
        });
        pc.fake.clock.fetch_add(3_600_000, Ordering::Relaxed);
        pc.visit();
        let made = |a: &&String| a.starts_with("POST") || a.starts_with("PATCH");
        let count = hub.set(|s| s.asked.iter().filter(made).count());
        assert!(count <= after as usize + 10, "{after}: {count}");
        assert_eq!(pc.github().problem.as_deref(), Some("save_public"));
        // No backup is seen there before it is complete.
        assert!(hub.records() == records, "{after}");
        // Private again: the rest goes by itself.
        hub.set(|s| s.open_after = None);
        hub.repo(|repo| repo.public = false);
        pc.fake.clock.fetch_add(3_600_000, Ordering::Relaxed);
        pc.visit();
        assert_eq!(hub.records(), records + 1);
    }
}
#[test]
fn g2_the_sign_in_is_nowhere_but_in_its_file() {
    let world = World::new();
    let hub = Hub::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    pc.save("a", "0");
    pc.now("").unwrap();
    pc.connect(&hub);
    let shown = serde_json::to_string(&pc.app.overview(&pc.me)).unwrap();
    assert!(!shown.contains("gho_secret"));
    let kid = SaveProfile {
        child: true,
        ..who("kid")
    };
    let shown = serde_json::to_string(&pc.app.overview(&kid)).unwrap();
    assert!(!shown.contains("Dynnx-Test"));
    assert!(pc.app.connect_github(&kid).is_err() && pc.app.disconnect_github(&kid).is_err());
    let with: Vec<_> = all(&world.0)
        .into_iter()
        .filter(|p| {
            p.is_file() && String::from_utf8_lossy(&fs::read(p).unwrap()).contains("gho_secret")
        })
        .collect();
    assert_eq!(with.len(), 1, "{with:?}");
    assert!(with[0].ends_with("github.json"));
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(
        fs::metadata(&with[0]).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(hub.set(|s| s.asked.iter().all(|a| !a.contains("gho_secret"))));
}
#[test]
fn g3_only_on_github_is_no_reason_to_have_none_here() {
    let world = World::new();
    let hub = Hub::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for pc in [&one, &two] {
        pc.save("a", "same");
        pc.library(&[quest()]);
    }
    one.now("").unwrap();
    one.connect(&hub);
    two.connect(&hub);
    two.pass(600);
    two.app.disconnect_github(&two.me).unwrap();
    two.pass(7200);
    assert_eq!(
        two.list().total,
        1,
        "disconnected: no backup here, none made"
    );
}
#[test]
fn g4_check_notices_what_is_gone_on_github_and_brings_it_again() {
    let world = World::new();
    let hub = Hub::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    pc.save("a", "precious");
    pc.now("").unwrap();
    pc.connect(&hub);
    let path = format!(
        "{FOLDER}/{}",
        crate::github::contents(&files::digest(b"precious")).unwrap()
    );
    let check = || {
        let own = SaveTarget {
            game_id: Some("steam:100".into()),
            key: None,
            owner: None,
        };
        pc.app.check(&pc.me, &own, "").unwrap()
    };
    assert!(check().unchecked.is_empty());
    hub.repo(|repo| {
        let mut files = repo.files();
        files.remove(&path).unwrap();
        let tree = repo.tree(files);
        repo.head = repo.commit(tree, vec![repo.head.clone()]);
    });
    pc.visit();
    assert_eq!(check().unchecked, ["github"]);
    pc.wait_github();
    assert!(hub.repo(|repo| repo.files().contains_key(&path)));
    assert!(check().unchecked.is_empty());
}
