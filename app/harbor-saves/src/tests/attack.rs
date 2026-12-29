//! Attacks of a separate tester. Each says what has to hold.
use super::*;

pub fn vault(pc: &Pc) -> PathBuf {
    pc.fake
        .dir
        .join("pier/games/save-backups/save-backups")
        .join(FOLDER)
}
pub fn records(dir: &Path) -> Vec<PathBuf> {
    all(dir)
        .into_iter()
        .filter(|p| {
            p.is_file()
                && p.to_string_lossy().contains("/games/")
                && p.file_name().unwrap().to_string_lossy().len() > 70
        })
        .collect()
}
fn blobs(dir: &Path) -> Vec<PathBuf> {
    all(dir)
        .into_iter()
        .filter(|p| p.is_file() && p.to_string_lossy().contains("/files/"))
        .collect()
}
fn blob_of(dir: &Path, text: &str) -> PathBuf {
    let sha = files::digest(text.as_bytes());
    dir.join("files").join(&sha[..2]).join(sha)
}

// 1 --- two computers

#[test]
fn t01_steam_cloud_twin_keeps_an_own_backup_when_the_server_is_taken_away() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a", "same");
    two.save("a", "same");
    one.library(&[quest()]);
    two.library(&[quest()]);
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    let place = two.add_server(&world);
    two.pass(600);
    two.settle();
    println!(
        "two after adopting: {:?} local records {}",
        two.status().state,
        records(&vault(&two)).len()
    );
    two.app.remove_place(&two.me, &place.id).unwrap();
    two.pass(3600 * 3);
    println!(
        "two, server gone, 3 hours: {:?} backups {} local records {}",
        two.status().state,
        two.status().backups,
        records(&vault(&two)).len()
    );
    assert!(
        !records(&vault(&two)).is_empty(),
        "no backup on this computer, 3 hours with automatic on"
    );
}
#[test]
fn t02_both_offline_clock_15_hours_ahead_nothing_lost() {
    for ahead in [15 * 3600 * 1000u64, 0] {
        let world = World::new();
        let (one, two) = (world.pc("one"), world.pc("two"));
        one.fake.now.fetch_add(ahead, Ordering::Relaxed);
        one.save("a", "start");
        one.library(&[quest()]);
        one.add_server(&world);
        one.now("").unwrap();
        one.settle();
        two.library(&[quest()]);
        two.add_server(&world);
        assert_eq!(two.status().state, SaveState::NewerElsewhere);
        assert_eq!(two.load("a"), "-", "forced");
        two.restore(&two.status().other.unwrap().backup_id);
        two.settle();
        one.settle();
        // Off, both play three times.
        let away = world.0.join("away");
        fs::rename(world.server(), &away).unwrap();
        for round in 0..3 {
            one.save("a", &format!("one {round}"));
            one.now("").unwrap();
            two.save("a", &format!("two {round}"));
            two.now("").unwrap();
        }
        fs::rename(&away, world.server()).unwrap();
        for _ in 0..3 {
            one.pass(1200);
            two.pass(1200);
            one.settle();
            two.settle();
        }
        assert_eq!(
            (one.status().state, two.status().state),
            (SaveState::Conflict, SaveState::Conflict)
        );
        assert_eq!(
            (one.load("a"), two.load("a")),
            ("one 2".into(), "two 2".into())
        );
        for pc in [&one, &two] {
            assert_eq!(pc.list().total, 7, "ahead {ahead}: {:?}", pc.list());
        }
        // One keeps its own; the other must be offered it, and all stay.
        one.app.keep_mine(&one.me, "steam:100", "").unwrap();
        one.settle();
        two.settle();
        assert_eq!(one.status().state, SaveState::Safe);
        assert_eq!(two.status().state, SaveState::NewerElsewhere);
        assert_eq!(two.load("a"), "two 2");
        two.restore(&two.status().other.unwrap().backup_id);
        assert_eq!(two.load("a"), "one 2");
        two.settle();
        one.settle();
        assert_eq!(two.list().total, 7);
        for one in two.list().items {
            assert!(two
                .app
                .plan(&two.me, &own("steam:100"), &one.id, &[], "", "")
                .is_ok());
        }
    }
}
#[test]
fn t03_both_choose_mine_at_once() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a", "1");
    two.save("a", "2");
    for pc in [&one, &two] {
        pc.library(&[quest()]);
        pc.add_server(&world);
        pc.now("");
        pc.settle();
    }
    one.settle();
    assert_eq!(
        (one.status().state, two.status().state),
        (SaveState::Conflict, SaveState::Conflict)
    );
    let away = world.0.join("away");
    fs::rename(world.server(), &away).unwrap();
    one.app.keep_mine(&one.me, "steam:100", "").unwrap();
    two.app.keep_mine(&two.me, "steam:100", "").unwrap();
    fs::rename(&away, world.server()).unwrap();
    for _ in 0..3 {
        one.settle();
        two.settle();
    }
    println!("{:?} {:?}", one.status().state, two.status().state);
    assert_eq!((one.load("a"), two.load("a")), ("1".into(), "2".into()));
    assert_eq!(
        (one.status().state, two.status().state),
        (SaveState::Conflict, SaveState::Conflict)
    );
}
#[test]
fn t04_computer_without_the_list_still_meets_the_other() {
    // One backed up before it ever got the list (offline first start), a game without a Steam number.
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    fs::remove_file(one.fake.dir.join("pier/games/save-backups/list.json")).unwrap();
    let mut game = quest();
    game.id = "custom:1".into();
    game.name = "Old Test Quest".into();
    game.steam_id = None;
    let list = LIST.to_string() + "Old Test Quest:\n  alias: Test Quest\n";
    let bare = Service::open(
        Box::new(Handle(one.fake.clone())),
        &one.fake.dir.join("pier/games/save-backups"),
    )
    .unwrap();
    let one = Pc {
        app: bare,
        fake: one.fake.clone(),
        home: one.home.clone(),
        me: who("me"),
    };
    one.save("a", "x");
    one.library(&[game.clone()]);
    one.app
        .choose_folders(&one.me, "custom:1", &[one.saves().to_str().unwrap().into()])
        .unwrap();
    one.add_server(&world);
    one.app
        .backup(&one.me, "custom:1", "", "")
        .unwrap()
        .unwrap();
    one.settle();
    one.app.accept_list(&list, "\"2\"").unwrap();
    two.app.accept_list(&list, "\"2\"").unwrap();
    two.library(&[game]);
    two.add_server(&world);
    two.pass(1200);
    two.settle();
    println!(
        "keys {} / {}",
        one.status_of("custom:1").key,
        two.status_of("custom:1").key
    );
    assert_eq!(
        two.status_of("custom:1").state,
        SaveState::NewerElsewhere,
        "not offered"
    );
}
#[test]
fn t04b_the_list_joins_two_histories_and_loses_none() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    let mut game = quest();
    game.id = "custom:1".into();
    game.name = "Old Test Quest".into();
    game.steam_id = None;
    let own = own("custom:1");
    let list = LIST.to_string() + "Old Test Quest:\n  alias: Test Quest\n";
    two.app.accept_list(&list, "\"2\"").unwrap();
    // The first one's list is older and doesn't know this name.
    for (pc, text) in [(&one, "x"), (&two, "yy")] {
        pc.save("a", text);
        pc.library(std::slice::from_ref(&game));
        let dir = pc.saves().to_str().unwrap().to_string();
        pc.app.choose_folders(&pc.me, "custom:1", &[dir]).unwrap();
        pc.app.backup(&pc.me, "custom:1", "", "").unwrap().unwrap();
        pc.add_server(&world);
    }
    let round = || {
        for pc in [&one, &two, &one, &two] {
            pc.pass(1200);
            pc.settle();
        }
    };
    let state = |pc: &Pc| {
        let status = pc.status_of("custom:1");
        (status.state, status.backups)
    };
    round();
    assert_eq!(state(&one), (SaveState::Safe, 1), "without the list");
    one.app.accept_list(&list, "\"2\"").unwrap();
    round();
    assert_eq!(state(&one), (SaveState::Conflict, 2));
    assert_eq!(state(&two), (SaveState::Conflict, 2));
    let keys = |pc: &Pc| pc.status_of("custom:1").key;
    assert_ne!(keys(&one), keys(&two), "nothing is moved");
    one.app.keep_mine(&one.me, "custom:1", "").unwrap();
    round();
    assert_eq!(state(&one), (SaveState::Safe, 2));
    assert_eq!(state(&two), (SaveState::NewerElsewhere, 2));
    let id = two.status_of("custom:1").other.unwrap().backup_id;
    let plan = two.app.plan(&two.me, &own, &id, &[], "", "").unwrap();
    two.app.restore(&two.me, &plan.token, "").unwrap();
    assert_eq!(two.load("a"), "x");
    round();
    for pc in [&one, &two] {
        assert_eq!(state(pc).0, SaveState::Safe);
        let games = pc.app.elsewhere(&pc.me).unwrap().games;
        assert_eq!(games.len(), 1, "shown once: {games:?}");
        assert_eq!(games[0].game_id.as_deref(), Some("custom:1"));
        // Both can still go back to either of them.
        let all = pc.app.list(&pc.me, &own, 0, 100, "").unwrap();
        assert_eq!(all.total, 2);
        for one in &all.items {
            let plan = pc.app.plan(&pc.me, &own, &one.id, &[], "", "").unwrap();
            assert!(!plan.token.is_empty());
        }
    }
    // One made by the other, on the other's shelf, can be deleted here and is gone there too.
    one.save("a", "third");
    one.app
        .backup(&one.me, "custom:1", "", "")
        .unwrap()
        .unwrap();
    round();
    let all = one.app.list(&one.me, &own, 0, 100, "").unwrap();
    let theirs = all.items.iter().find(|one| one.device.name == "two");
    let id = theirs.unwrap().id.clone();
    one.app.delete(&one.me, &own, &id).unwrap();
    round();
    // Also right after a start.
    let (one, two) = (one.again(), two.again());
    for pc in [&one, &two] {
        let left = pc.app.list(&pc.me, &own, 0, 100, "").unwrap();
        assert!(left.items.iter().all(|one| one.id != id));
        assert_eq!(left.total, 2);
    }
}
#[test]
fn t05_storm_two_computers_write_deletes_and_visits_at_once() {
    let world = World::new();
    let pcs: Vec<Pc> = ["one", "two", "three"]
        .iter()
        .map(|n| world.pc(n))
        .collect();
    for pc in &pcs {
        pc.library(&[quest()]);
        pc.add_server(&world);
    }
    std::thread::scope(|t| {
        for (n, pc) in pcs.iter().enumerate() {
            t.spawn(move || {
                for i in 0..25 {
                    pc.save("a", &format!("{n} {i} {}", "x".repeat(i * 5000)));
                    pc.save("common", &format!("{}", i % 3));
                    pc.now("");
                    if i % 7 == 6 {
                        let id = pc
                            .list()
                            .items
                            .iter()
                            .rev()
                            .find(|b| b.device.name == pc.app.device().name)
                            .unwrap()
                            .id
                            .clone();
                        let _ = pc.app.delete(&pc.me, &own("steam:100"), &id);
                    }
                    pc.app.retry_places();
                }
            });
        }
    });
    for _ in 0..4 {
        for pc in &pcs {
            pc.settle();
        }
    }
    let totals: Vec<u32> = pcs.iter().map(|p| p.list().total).collect();
    assert!(totals.iter().all(|t| *t == totals[0]), "{totals:?}");
    // A fresh one gets every one of them, whole.
    let new = world.pc("new");
    new.library(&[quest()]);
    new.add_server(&world);
    let page = new.list();
    assert_eq!((page.total, page.damaged), (totals[0], 0));
    assert!(new
        .app
        .check(&new.me, &own("steam:100"), "")
        .unwrap()
        .damaged
        .is_empty());
    for (n, pc) in pcs.iter().enumerate() {
        assert!(pc.load("a").starts_with(&format!("{n} 24")));
    }
    println!("totals {totals:?}");
}
#[test]
fn t06_killed_between_record_and_memory_is_no_conflict_with_itself() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "1");
    pc.library(&[quest()]);
    pc.now("").unwrap();
    let state = pc.fake.dir.join("pier/games/save-backups/state.json");
    let before = fs::read(&state).unwrap();
    pc.save("a", "22");
    pc.now("").unwrap();
    fs::write(&state, before).unwrap(); // as if killed before state.json
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.save("a", "333");
    pc.now("").unwrap();
    println!("{:?} total {}", pc.status().state, pc.list().total);
    assert_eq!(pc.list().total, 3);
    assert_eq!(pc.status().state, SaveState::Safe);
}

// 2 --- restore cut

fn cut_restore(pc: &Pc, cut: usize) {
    for n in ["a", "b", "c"] {
        pc.save(n, &format!("old {n}"));
    }
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    for n in ["a", "b", "c"] {
        pc.save(n, &format!("newer {n}"));
    }
    let plan = pc.plan(&old.id);
    swap::CUT.set(Some(cut));
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    swap::CUT.set(None);
}
#[test]
fn t10_cut_restore_and_the_save_disk_is_away_at_the_next_start() {
    for cut in [1, 1001, 2] {
        let world = World::new();
        let pc = world.pc("one");
        cut_restore(&pc, cut);
        let roaming = pc.home.join("AppData/Roaming/TestQuest");
        let away = world.0.join("unplugged");
        fs::rename(&roaming, &away).unwrap();
        let pc = pc.again(); // starts without the disk
        fs::rename(&away, &roaming).unwrap();
        let pc = pc.again();
        pc.library(&[quest()]);
        let now: Vec<String> = ["a", "b", "c"].iter().map(|n| pc.load(n)).collect();
        println!(
            "cut {cut}: {now:?} problem {:?} undo {:?} left {:?}",
            pc.status().problem,
            pc.status().undo.is_some(),
            fs::read_dir(pc.saves())
                .unwrap()
                .flatten()
                .map(|e| e.file_name())
                .collect::<Vec<_>>()
        );
        assert_eq!(now, ["newer a", "newer b", "newer c"], "cut {cut}");
    }
}
fn abc(pc: &Pc) -> [String; 3] {
    ["a", "b", "c"].map(|name| pc.load(name))
}
const NEWER: [&str; 3] = ["newer a", "newer b", "newer c"];
#[test]
fn t10b_the_disk_comes_back_while_pier_is_open() {
    let world = World::new();
    let pc = world.pc("one");
    cut_restore(&pc, 1001);
    let roaming = pc.home.join("AppData/Roaming/TestQuest");
    let away = world.0.join("unplugged");
    fs::rename(&roaming, &away).unwrap();
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(3600);
    let status = pc.status();
    assert_eq!(status.problem.as_deref(), Some("save_recovery"));
    assert!(status.undo.is_some());
    fs::rename(&away, &roaming).unwrap();
    pc.pass(1800);
    assert_eq!(abc(&pc), NEWER);
    assert_eq!((pc.status().state, pc.list().total), (SaveState::Safe, 2));
}
#[test]
fn t10c_a_mix_that_stays_is_never_backed_up_and_the_person_decides() {
    for keep in [false, true] {
        let world = World::new();
        let pc = world.pc("one");
        cut_restore(&pc, 1001);
        // Somebody clears away the folder with the files that wait.
        for entry in fs::read_dir(pc.saves()).unwrap().flatten() {
            if entry.path().is_dir() {
                fs::remove_dir_all(entry.path()).unwrap();
            }
        }
        let pc = pc.again();
        pc.library(&[quest()]);
        pc.app.game_ended("me", "steam:100");
        pc.pass(3 * 3600);
        assert_eq!(
            pc.app.backup(&pc.me, "steam:100", "", "").err(),
            Some("save_recovery")
        );
        let status = pc.status();
        assert_eq!(status.problem.as_deref(), Some("save_recovery"));
        assert_eq!(pc.list().total, 2, "the mix became a backup");
        if keep {
            pc.app.keep_mine(&pc.me, "steam:100", "").unwrap();
            assert_eq!(pc.load("a"), "old a");
        } else {
            pc.restore(&status.undo.unwrap());
            assert_eq!(abc(&pc), NEWER);
        }
        for pc in [&pc, &pc.again()] {
            pc.library(&[quest()]);
            pc.pass(1800);
            assert_eq!(
                (pc.status().state, pc.status().problem),
                (SaveState::Safe, None)
            );
        }
    }
}
#[test]
fn t10d_nothing_is_put_back_under_a_running_game() {
    let world = World::new();
    let pc = world.pc("one");
    cut_restore(&pc, 1001);
    let before = abc(&pc);
    pc.fake.running.lock().unwrap().insert("steam:100".into());
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(1800);
    assert_eq!(abc(&pc), before);
    pc.fake.running.lock().unwrap().clear();
    pc.pass(1800);
    assert_eq!(abc(&pc), NEWER);
    assert_eq!(pc.status().problem, None);
}
#[test]
fn t11_cut_restore_and_the_save_folder_cannot_be_read_at_the_next_start() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    cut_restore(&pc, 1001);
    let mode = |m| fs::set_permissions(pc.saves(), fs::Permissions::from_mode(m)).unwrap();
    mode(0o000);
    let again = pc.again();
    mode(0o755);
    drop(again);
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(
        [pc.load("a"), pc.load("b"), pc.load("c")],
        ["newer a", "newer b", "newer c"]
    );
}
#[test]
fn t12_locked_folder_during_the_swap_puts_all_back() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old a");
    pc.save("sub/b", "old b");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer a");
    pc.save("sub/b", "newer b");
    let plan = pc.plan(&old.id);
    fs::set_permissions(pc.saves().join("sub"), fs::Permissions::from_mode(0o555)).unwrap();
    let r = pc.app.restore(&pc.me, &plan.token, "");
    fs::set_permissions(pc.saves().join("sub"), fs::Permissions::from_mode(0o755)).unwrap();
    println!("{r:?}");
    assert_eq!(
        (pc.load("a"), pc.load("sub/b")),
        ("newer a".into(), "newer b".into())
    );
    assert_eq!(fs::read_dir(pc.saves()).unwrap().count(), 2);
}
#[test]
fn t13_disk_full_right_after_the_swap() {
    // Only the record of the restore can't be written any more.
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer");
    pc.now("").unwrap();
    let plan = pc.plan(&old.id);
    let shelf = records(&vault(&pc))[0].parent().unwrap().to_path_buf();
    fs::set_permissions(&shelf, fs::Permissions::from_mode(0o555)).unwrap();
    let r = pc.app.restore(&pc.me, &plan.token, "");
    fs::set_permissions(&shelf, fs::Permissions::from_mode(0o755)).unwrap();
    println!(
        "answer {r:?}; save is now {:?}; undo {:?}",
        pc.load("a"),
        pc.status().undo
    );
    assert!(
        r.is_ok() == (pc.load("a") == "old"),
        "the answer says failed but the save was changed"
    );
    let r = r.unwrap();
    assert_eq!(r.outcome, SaveOutcome::Restored);
    assert_eq!(r.problem.as_deref(), Some("save_write"));
    assert_eq!(pc.status().undo, r.undo);
    // The restored saves are backed up by themselves later, in the same line.
    pc.pass(3600);
    assert_eq!((pc.status().state, pc.list().total), (SaveState::Safe, 3));
    pc.restore(&r.undo.unwrap());
    assert_eq!(pc.load("a"), "newer");
}
#[test]
fn t14_journal_cannot_be_written_leaves_no_rubbish() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer");
    let plan = pc.plan(&old.id);
    let dir = pc.fake.dir.join("pier/games/save-backups/restore");
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
    let r = pc.app.restore(&pc.me, &plan.token, "");
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
    println!("{r:?}");
    assert_eq!(pc.load("a"), "newer");
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(
        fs::read_dir(pc.saves()).unwrap().count(),
        1,
        "a waiting folder stays in the save folder"
    );
}
#[test]
fn t15_killed_while_the_new_files_wait_leaves_no_rubbish() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "x");
    let plan = pc.plan(&old.id);
    swap::CUT.set(Some(5000)); // all new files wait, nothing was moved yet
    let _ = pc.app.restore(&pc.me, &plan.token, "");
    swap::CUT.set(None);
    assert_eq!(fs::read_dir(pc.saves()).unwrap().count(), 2);
    // One that Pier here has no proof of stays.
    let strange = pc.saves().join(swap::stage_name());
    write(&strange.join("new-0"), "not ours");
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(3600);
    assert_eq!(pc.load("a"), "x");
    assert_eq!(read(&strange.join("new-0")), "not ours");
    assert_eq!(
        fs::read_dir(pc.saves()).unwrap().count(),
        2,
        "stays for ever in the game's save folder"
    );
    assert_eq!(pc.status().problem, None);
}
#[test]
fn t16_server_gone_in_the_middle_of_a_restore() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for i in 0..5 {
        one.save(&format!("f{i}"), &format!("good {i}"));
    }
    one.library(&[quest()]);
    one.add_server(&world);
    let b = one.now("").unwrap();
    one.settle();
    two.save("f0", "mine");
    two.library(&[quest()]);
    two.add_server(&world);
    let plan = two.plan(&b.id);
    fs::rename(world.server(), world.0.join("off")).unwrap();
    let r = two.app.restore(&two.me, &plan.token, "");
    assert_eq!(r.err(), Some("save_away"));
    assert_eq!(two.load("f0"), "mine");
    fs::rename(world.0.join("off"), world.server()).unwrap();
    fs::write(blob_of(&world.server().join(FOLDER), "good 3"), "evil 3").unwrap();
    let plan = two.plan(&b.id);
    let r = two.app.restore(&two.me, &plan.token, "");
    println!("{r:?}");
    assert!(r.is_err());
    assert_eq!(two.load("f0"), "mine");
    assert_eq!(fs::read_dir(two.saves()).unwrap().count(), 1);
}

// 3 --- half backups, broken contents

#[test]
fn t20_a_file_missing_on_the_server_is_noticed_by_check() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a", "precious");
    one.library(&[quest()]);
    one.add_server(&world);
    let b = one.now("").unwrap();
    one.settle();
    fs::remove_file(blob_of(&world.server().join(FOLDER), "precious")).unwrap();
    one.pass(3600);
    one.settle();
    let c = one.app.check(&one.me, &own("steam:100"), "").unwrap();
    println!(
        "check {c:?} place {:?} waiting {}",
        one.place().state,
        one.place().waiting
    );
    two.library(&[quest()]);
    two.add_server(&world);
    let p = two.app.plan(&two.me, &own("steam:100"), &b.id, &[], "", "");
    assert!(
        p.is_ok(),
        "the server copy has a hole, the check said nothing and did not mend it: {:?}",
        p.err()
    );
}
#[test]
fn t21_a_broken_record_on_the_server_is_mended() {
    let world = World::new();
    let one = world.pc("one");
    one.save("a", "x");
    one.library(&[quest()]);
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    let r = records(&world.server())[0].clone();
    fs::write(&r, "{}").unwrap();
    one.pass(3600);
    one.settle();
    let one = one.again();
    one.library(&[quest()]);
    one.settle();
    let c = one.app.check(&one.me, &own("steam:100"), "").unwrap();
    one.settle();
    println!(
        "{c:?} damaged shown {} place {:?}",
        one.list().damaged,
        one.place().state
    );
    assert_ne!(fs::read(&r).unwrap(), b"{}", "never noticed, never mended");
}
#[test]
fn t20b_what_is_lost_everywhere_is_said_and_one_folder_mends_the_other() {
    let world = World::new();
    let one = world.pc("one");
    one.save("a", "precious");
    one.library(&[quest()]);
    let second = world.0.join("disk");
    fs::create_dir_all(&second).unwrap();
    one.add_server(&world);
    one.app
        .add_place(&one.me, &second.to_string_lossy())
        .unwrap();
    let b = one.now("").unwrap();
    one.settle();
    let at = |dir: &Path| blob_of(dir, "precious");
    let (here, there, disk) = (
        at(&vault(&one)),
        at(&world.server().join(FOLDER)),
        at(&second.join(FOLDER)),
    );
    let check = || one.app.check(&one.me, &own("steam:100"), "").unwrap();
    assert_eq!(check().mended, 0);
    // Missing here, spoiled on the server, good on the disk.
    fs::remove_file(&here).unwrap();
    fs::write(&there, "prec1ous").unwrap();
    let c = check();
    assert_eq!(
        (c.mended, c.damaged.len(), c.unchecked.len()),
        (2, 0, 0),
        "{c:?}"
    );
    assert_eq!(
        (read(&here), read(&there)),
        ("precious".into(), "precious".into())
    );
    // Good nowhere.
    for path in [&here, &there, &disk] {
        fs::write(path, "prec1ous").unwrap();
    }
    let c = check();
    assert_eq!((c.backups, c.damaged), (1, vec![b.id.clone()]));
    // As long as a folder is away, it may have it.
    fs::rename(&second, world.0.join("unplugged")).unwrap();
    let c = check();
    assert_eq!((c.damaged.len(), c.unchecked.len()), (0, 1), "{c:?}");
}
#[test]
fn t21b_a_broken_list_of_files_and_a_record_nobody_knows() {
    let world = World::new();
    let one = world.pc("one");
    one.save("a", "x");
    one.library(&[quest()]);
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    let server = world.server().join(FOLDER);
    let list = blobs(&server)
        .into_iter()
        .find(|path| *path != blob_of(&server, "x"))
        .unwrap();
    let whole = fs::read(&list).unwrap();
    fs::write(&list, vec![b' '; whole.len()]).unwrap();
    // The record here too.
    let r = records(&vault(&one))[0].clone();
    let good = fs::read(&r).unwrap();
    fs::write(&r, "{}").unwrap();
    let c = one.app.check(&one.me, &own("steam:100"), "").unwrap();
    assert_eq!((c.mended, c.damaged.len()), (2, 0), "{c:?}");
    assert_eq!(
        (fs::read(&list).unwrap(), fs::read(&r).unwrap()),
        (whole, good)
    );
    let strange = r.with_file_name(format!("{:016}-{}.json", 7, files::digest(b"?")));
    fs::write(strange, "{}").unwrap();
    let c = one.app.check(&one.me, &own("steam:100"), "").unwrap();
    assert_eq!((c.backups, c.damaged), (2, vec![files::digest(b"?")]));
}
#[test]
fn t22_new_backups_do_not_build_on_a_broken_file() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("big", "world data");
    pc.save("a", "1");
    pc.library(&[quest()]);
    pc.now("").unwrap();
    fs::write(blob_of(&vault(&pc), "world data"), "w0rld d4ta").unwrap(); // bit rot, same size
    pc.save("a", "2");
    let b = pc.now("").unwrap();
    pc.save("big", "destroyed!");
    let plan = pc.plan(&b.id);
    let r = pc.app.restore(&pc.me, &plan.token, "");
    assert!(
        r.is_ok(),
        "the good file was there at the second backup, but that backup can't be restored: {r:?}"
    );
}
#[test]
fn t22b_nor_on_a_broken_file_on_the_server() {
    let world = World::new();
    let one = world.pc("one");
    one.save("big", "world data");
    one.save("a", "1");
    one.library(&[quest()]);
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    let there = blob_of(&world.server().join(FOLDER), "world data");
    fs::write(&there, "w0rld d4ta").unwrap();
    let one = one.again();
    one.library(&[quest()]);
    one.save("a", "2");
    one.now("").unwrap();
    one.settle();
    assert_eq!(read(&there), "world data");
}
#[test]
fn t23_writer_during_backup() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "0");
    pc.save("b", "0");
    pc.library(&[quest()]);
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (s, dir) = (stop.clone(), pc.saves());
    let w = std::thread::spawn(move || {
        let mut i = 0u64;
        while !s.load(Ordering::Relaxed) {
            i += 1;
            let t = format!("{i:0>10}").repeat(10000);
            fs::write(dir.join("a"), &t).unwrap();
            fs::write(dir.join("b"), &t).unwrap();
            std::thread::sleep(Duration::from_millis((i % 9) * 12));
        }
    });
    let mut ok = 0;
    for _ in 0..80 {
        if let Ok(Some(b)) = pc.app.backup(&pc.me, "steam:100", "x", "") {
            ok += 1;
            let _ = b;
        }
    }
    stop.store(true, Ordering::Relaxed);
    w.join().unwrap();
    let v = Vault::open(vault(&pc).parent().unwrap(), None).unwrap();
    let mut mixed = 0;
    let mut half = 0;
    for r in records(&vault(&pc)) {
        let rec: crate::vault::Record = serde_json::from_slice(&fs::read(r).unwrap()).unwrap();
        let t = v.tree(&rec).unwrap();
        for f in &t.files {
            assert!(v
                .good(&f.sha, f.bytes, &Arc::default(), &mut |_| {})
                .unwrap());
            if f.bytes != 100000 && f.bytes != 1 {
                half += 1;
            }
        }
        if t.files[0].sha != t.files[1].sha {
            mixed += 1;
        }
    }
    println!(
        "taken {ok} mixed(a written, b not yet, at rest during copy) {mixed} half files {half}"
    );
}

// 4 --- odd paths

fn picked(at: &str, os: Os) -> (World, Pc, SaveGameStatus) {
    let world = World::new();
    let pc = world.pc_with("one", os);
    pc.app.accept_list(&format!("{LIST}\nEvil:\n  files:\n    \"{at}\":\n      tags: [save]\n  steam:\n    id: 666\n"), "\"e\"").unwrap();
    write(&pc.home.join("Documents/private.txt"), "secret");
    write(&pc.home.join("Taxes/2026.txt"), "secret");
    std::os::unix::fs::symlink(pc.home.join("Documents"), pc.home.join("Link")).unwrap();
    pc.library(&[game("evil", "Evil", Some(666))]);
    let s = pc.status_of("evil");
    (world, pc, s)
}
#[test]
fn t30_a_wrong_entry_never_takes_the_home_folder() {
    let mut bad = Vec::new();
    for at in [
        "<home>/*",
        "<home>/**",
        "<home>/?*",
        "<home>/[!.]*",
        "<home>/***",
        "<home>/*?",
        "<home>/**/private.txt",
        "<home>/Documents",
        "<winDocuments>/?*",
        "<home>/Doc*",
        "<home>/D?cuments/*",
        "<home>/Documents*",
        "<home>/[A-Z]*/**",
        "C:/",
        "/etc",
        "<home>/../x",
        "<home>//",
        "<home>/.",
        "<home>/./Documents/*.txt",
        "<home>/Link/*.txt",
        "<home>/AppData/../Documents/private.txt",
    ] {
        let (_w, pc, _) = picked(at, Os::Windows);
        let _ = pc.app.backup(&pc.me, "evil", "", "");
        let got: Vec<String> = blobs(&vault(&pc))
            .iter()
            .map(|b| read(b))
            .filter(|t| t.trim() == "secret")
            .collect();
        let n = pc
            .app
            .list(&pc.me, &own("evil"), 0, 9, "")
            .unwrap()
            .items
            .first()
            .map(|b| b.files);
        println!("{at:28} files taken {n:?} private {}", !got.is_empty());
        if !got.is_empty() {
            bad.push(at);
        }
    }
    assert!(bad.is_empty(), "takes private folders by itself: {bad:?}");
}
#[test]
fn t31_links_and_odd_names() {
    let world = World::new();
    let pc = world.pc("one");
    let out = world.0.join("outside");
    write(&out.join("x"), "outside");
    let long = "ü".repeat(120);
    let deep = format!("{}/f", vec!["d".repeat(60); 6].join("/"));
    for n in [
        long.as_str(),
        "e\u{301}.sav",
        "日本語 セーブ.dat",
        "sp ace ",
        "dot.",
        "CON",
        "aux.txt",
        deep.as_str(),
        "🎮",
    ] {
        pc.save(n, &format!("v1 {n}"));
    }
    fs::create_dir(pc.saves().join("empty")).unwrap();
    pc.library(&[quest()]);
    let b = pc.now("").unwrap();
    assert_eq!(b.files, 9);
    fs::remove_dir_all(pc.saves()).unwrap();
    pc.save("other", "x");
    pc.restore(&b.id);
    for n in [
        long.as_str(),
        "é.sav",
        "日本語 セーブ.dat",
        "sp ace ",
        "CON",
        deep.as_str(),
        "🎮",
    ] {
        assert!(pc.load(n).starts_with("v1"), "{n}");
    }
    assert!(pc.saves().join("empty").is_dir());
    assert_eq!(pc.load("other"), "-");
    // A folder turned into a link after the look, before the restore.
    pc.save("sub/s", "1");
    let c = pc.now("").unwrap();
    pc.save("sub/s", "2");
    let plan = pc.plan(&c.id);
    fs::remove_dir_all(pc.saves().join("sub")).unwrap();
    std::os::unix::fs::symlink(&out, pc.saves().join("sub")).unwrap();
    assert!(pc.app.restore(&pc.me, &plan.token, "").is_err());
    assert_eq!(read(&out.join("x")), "outside");
    assert!(!out.join("s").exists());
    assert!(pc.app.backup(&pc.me, "steam:100", "", "").is_err());
    assert_eq!(pc.status().backups, 3);
}
#[test]
fn t32_empty_or_missing_never_replaces() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "1");
    pc.library(&[quest()]);
    pc.add_server(&world);
    pc.now("").unwrap();
    pc.settle();
    fs::remove_file(pc.saves().join("a")).unwrap();
    pc.pass(3600);
    let _ = pc.app.backup(&pc.me, "steam:100", "", "");
    println!("empty: {:?}", pc.status().state);
    fs::remove_dir_all(pc.saves()).unwrap();
    pc.pass(3600);
    let _ = pc.app.backup(&pc.me, "steam:100", "", "");
    println!("missing: {:?}", pc.status().state);
    let l = pc.list();
    assert_eq!(l.total, 1);
    pc.restore(&l.items[0].id);
    assert_eq!(pc.load("a"), "1");
}
#[test]
fn t33_unreadable_file_makes_no_backup() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "1");
    pc.save("b", "2");
    pc.library(&[quest()]);
    fs::set_permissions(pc.saves().join("b"), fs::Permissions::from_mode(0o000)).unwrap();
    pc.pass(1200);
    println!("{:?}", pc.status().problem);
    assert_eq!(pc.list().total, 0);
    assert!(pc.status().problem.is_some());
    fs::set_permissions(pc.saves().join("b"), fs::Permissions::from_mode(0o644)).unwrap();
    pc.pass(1800);
    assert_eq!(pc.list().total, 1);
    assert_eq!(pc.status().problem, None);
}
#[test]
fn t34_many_files() {
    let world = World::new();
    let pc = world.pc("one");
    for i in 0..6000 {
        pc.save(&format!("d{}/{i}", i % 50), &i.to_string());
    }
    pc.library(&[quest()]);
    let s = Instant::now();
    let b = pc.now("").unwrap();
    println!("6000 files {:?}", s.elapsed());
    pc.save("d0/0", "zz");
    let s = Instant::now();
    pc.now("").unwrap();
    println!("again {:?}", s.elapsed());
    let s = Instant::now();
    pc.restore(&b.id);
    println!("restore {:?}", s.elapsed());
    assert_eq!(pc.load("d0/0"), "0");
}
#[test]
fn t34b_the_first_big_backup_does_not_hold_the_clock() {
    let world = World::new();
    let pc = world.pc("one");
    for i in 0..3000 {
        pc.save(&format!("d{}/{i}", i % 50), &i.to_string());
    }
    pc.library(&[quest()]);
    pc.app.game_ended("me", "steam:100");
    let start = Instant::now();
    let mut longest = Duration::ZERO;
    while pc.app.status(&pc.me.id, &quest()).backups == 0 {
        assert!(start.elapsed() < Duration::from_secs(60), "never made");
        pc.fake.clock.fetch_add(5000, Ordering::Relaxed);
        let one = Instant::now();
        pc.app.tick();
        longest = longest.max(one.elapsed());
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(longest < Duration::from_millis(250), "{longest:?}");
    pc.tick();
    assert_eq!(pc.list().items[0].files, 3000);
    assert_eq!(pc.status().state, SaveState::Safe);
}

// 5 --- profiles

#[test]
fn t40_profile_switch_in_the_middle_of_a_copy() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "parent");
    pc.library(&[quest()]);
    let (app, kid) = (
        pc.app.clone(),
        SaveProfile {
            child: true,
            ..who("kid")
        },
    );
    let k = kid.clone();
    *pc.fake.trick.lock().unwrap() = Some(Box::new(move || {
        app.set_library(&k, vec![quest()]).unwrap()
    }));
    pc.app
        .backup(&pc.me, "steam:100", "", "op")
        .unwrap()
        .unwrap();
    assert_eq!(pc.list().total, 1);
    assert_eq!(
        pc.app
            .list(&kid, &own("steam:100"), 0, 9, "")
            .unwrap()
            .total,
        0
    );
}
#[test]
fn t41_what_a_child_can_reach() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "parent");
    pc.library(&[quest()]);
    pc.add_server(&world);
    let b = pc.now("").unwrap();
    pc.settle();
    let kid = SaveProfile {
        child: true,
        ..who("kid")
    };
    pc.app.set_library(&kid, vec![quest()]).unwrap();
    let app = &pc.app;
    let theirs = SaveTarget {
        game_id: Some("steam:100".into()),
        key: None,
        owner: Some(files::digest(b"me")),
    };
    assert_eq!(app.list(&kid, &theirs, 0, 9, "").err(), Some("save_child"));
    for t in [&theirs, &own("steam:100")] {
        assert!(app.plan(&kid, t, &b.id, &[], "", "").is_err());
        assert!(app
            .export(&kid, t, &b.id, world.0.to_str().unwrap(), "", "")
            .is_err());
        assert!(app.delete(&kid, t, &b.id).is_err());
    }
    assert!(app.elsewhere(&kid).unwrap().games.is_empty());
    let p = pc.plan(&b.id);
    assert!(app.restore(&kid, &p.token, "").is_err());
    assert!(app
        .set_settings(
            &kid,
            SaveSettings {
                automatic: false,
                tidy: true
            }
        )
        .is_err());
    assert!(app.set_game(&kid, "steam:100", false).is_err());
    assert!(app.add_place(&kid, world.0.to_str().unwrap()).is_err());
    assert!(app.choose_folders(&kid, "steam:100", &[]).is_err());
}

// 6 --- thinning

#[test]
fn t50_nothing_thins_without_tidy() {
    let world = World::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    pc.add_server(&world);
    for i in 0..60 {
        pc.save("a", &format!("{i}"));
        pc.fake.now.fetch_add(3600_000 * 5, Ordering::Relaxed);
        pc.app.game_ended("me", "steam:100");
        pc.pass(40);
    }
    pc.fake
        .now
        .fetch_add(3 * 365 * 24 * 3600_000, Ordering::Relaxed);
    pc.fake.free.store(1000, Ordering::Relaxed);
    pc.save("a", "low");
    pc.app.game_ended("me", "steam:100");
    pc.pass(120);
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(3600);
    assert_eq!(pc.list().total, 60);
    pc.fake.free.store(LOW_SPACE * 2, Ordering::Relaxed);
    pc.pass(1800);
    assert_eq!(pc.list().total, 61);
}
#[test]
fn t51_tidy_and_a_clock_that_jumps_ahead() {
    let world = World::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    pc.app
        .set_settings(
            &pc.me,
            SaveSettings {
                automatic: true,
                tidy: true,
            },
        )
        .unwrap();
    for i in 0..10 {
        pc.save("a", &format!("{i}"));
        pc.fake.now.fetch_add(3600_000, Ordering::Relaxed);
        pc.app.game_ended("me", "steam:100");
        pc.pass(40);
    }
    let n = pc.list().total;
    pc.fake
        .now
        .fetch_add(2 * 365 * 24 * 3600_000, Ordering::Relaxed);
    pc.save("a", "after");
    pc.app.game_ended("me", "steam:100");
    pc.pass(40);
    println!(
        "before {n}, after a clock 2 years ahead {}",
        pc.list().total
    );
    assert_eq!(pc.list().total, n + 1);
    // The same while Pier was closed, and with a clock that is behind.
    for years in [3i64, -4] {
        let ms = years * 365 * 24 * 3_600_000;
        pc.fake.now.fetch_add(ms as u64, Ordering::Relaxed);
        let pc = pc.again();
        pc.library(&[quest()]);
        let before = pc.list().total;
        for text in ["1", "2"] {
            pc.save("a", &format!("{years} {text}"));
            pc.now("").unwrap();
            pc.pass(3600);
        }
        assert_eq!(pc.list().total, before + 2, "{years}");
    }
}
#[test]
fn t52_lost_backup_folder_is_filled_again() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "1");
    pc.library(&[quest()]);
    pc.now("").unwrap();
    fs::remove_dir_all(vault(&pc)).unwrap();
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(3600 * 2);
    println!("{:?} {}", pc.status().state, pc.list().total);
    assert_eq!(
        pc.list().total,
        1,
        "no backup left, automatic on, and none is made"
    );
}
#[test]
fn t52b_a_lost_file_of_the_newest_backup_comes_back_too() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "1");
    pc.library(&[quest()]);
    let made = pc.now("").unwrap();
    pc.tick();
    assert_eq!(pc.status().state, SaveState::Safe);
    fs::remove_file(blob_of(&vault(&pc), "1")).unwrap();
    pc.pass(3600);
    assert_eq!((pc.status().state, pc.list().total), (SaveState::Safe, 1));
    pc.save("a", "2");
    pc.restore(&made.id);
    assert_eq!(pc.load("a"), "1");
}
#[test]
fn t52c_a_twin_whose_backup_has_a_hole_gets_one_of_its_own() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for pc in [&one, &two] {
        pc.save("a", "same");
        pc.library(&[quest()]);
    }
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    let record = fs::read(&records(&world.server())[0]).unwrap();
    let record: crate::vault::Record = serde_json::from_slice(&record).unwrap();
    let there = world.server().join(FOLDER).join("files");
    fs::remove_file(there.join(&record.tree[..2]).join(&record.tree)).unwrap();
    // Another date of the file: this list of files is not the same one.
    two.save("a", "same");
    two.add_server(&world);
    two.pass(1200);
    two.settle();
    assert_eq!(two.status().state, SaveState::Safe);
    assert_eq!(records(&vault(&two)).len(), 1);
    fs::rename(world.server(), world.0.join("dead")).unwrap();
    two.save("a", "ruined");
    let own = two.list().items.into_iter().find(|one| one.local).unwrap();
    two.restore(&own.id);
    assert_eq!(two.load("a"), "same");
}
#[test]
fn t53_newest_stays_when_its_follower_was_deleted_elsewhere() {
    // N deleted on another computer after M; M never reached the server (too big, that computer died).
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a", "P");
    one.library(&[quest()]);
    one.add_server(&world);
    one.now("").unwrap();
    one.save("a", "N");
    let n = one.now("").unwrap();
    one.settle();
    two.library(&[quest()]);
    two.add_server(&world);
    two.restore(&n.id);
    two.save("a", "M");
    two.now("").unwrap();
    two.app.delete(&two.me, &own("steam:100"), &n.id).unwrap();
    two.settle();
    for r in records(&world.server()) {
        if read(&r).contains("\"name\":\"two\"") && !r.to_string_lossy().ends_with("gone") {
            fs::remove_file(r).unwrap();
        }
    }
    let new = world.pc("new");
    new.library(&[quest()]);
    new.add_server(&world);
    println!("{:?} total {}", new.status().state, new.list().total);
    assert_eq!(
        new.status().state,
        SaveState::NewerElsewhere,
        "the last backup is there but is not offered"
    );
}

// 8 --- old Pier beside the new one
#[test]
fn t60_old_folder_is_not_touched() {
    let world = World::new();
    let pc = world.pc("one");
    let old = world.server().join("Harbor game saves");
    write(&old.join("x/y"), "old pier");
    pc.save("a", "1");
    pc.library(&[quest()]);
    pc.add_server(&world);
    pc.now("").unwrap();
    pc.settle();
    assert_eq!(read(&old.join("x/y")), "old pier");
    assert_eq!(all(&old).iter().filter(|p| p.is_file()).count(), 1);
}

// 2b --- a real small disk (a made-up disk image inside the test folder): really full, really pulled out

struct Disk {
    image: PathBuf,
    at: PathBuf,
    dev: Mutex<String>,
}
fn hdiutil(args: &[&str]) -> String {
    let o = std::process::Command::new("/usr/bin/hdiutil")
        .args(args)
        .output()
        .unwrap();
    assert!(
        o.status.success(),
        "hdiutil {args:?}: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    String::from_utf8_lossy(&o.stdout).into_owned()
}
impl Disk {
    fn new(world: &World, name: &str, at: &Path, mb: u32) -> Disk {
        fs::create_dir_all(at).unwrap();
        let image = world.0.join(format!("{name}.dmg"));
        hdiutil(&[
            "create",
            "-quiet",
            "-size",
            &format!("{mb}m"),
            "-fs",
            "HFS+",
            "-volname",
            "piertest",
            image.to_str().unwrap(),
        ]);
        let d = Disk {
            image,
            at: at.into(),
            dev: Mutex::default(),
        };
        d.plug();
        d
    }
    fn plug(&self) {
        let out = hdiutil(&[
            "attach",
            "-nobrowse",
            "-noautoopen",
            "-mountpoint",
            self.at.to_str().unwrap(),
            self.image.to_str().unwrap(),
        ]);
        *self.dev.lock().unwrap() = out.split_whitespace().next().unwrap().into();
    }
    fn pull(&self) {
        let dev = std::mem::take(&mut *self.dev.lock().unwrap());
        if !dev.is_empty() {
            hdiutil(&["detach", "-force", "-quiet", &dev]);
        }
    }
}
impl Drop for Disk {
    fn drop(&mut self) {
        let dev = std::mem::take(&mut *self.dev.lock().unwrap());
        if !dev.is_empty() {
            let _ = std::process::Command::new("/usr/bin/hdiutil")
                .args(["detach", "-force", "-quiet", &dev])
                .status();
        }
    }
}
fn fat(c: &str) -> String {
    c.repeat(1_500_000)
}

#[test]
fn t70_save_disk_really_full_during_restore() {
    let world = World::new();
    let pc = world.pc("one");
    let _disk = Disk::new(
        &world,
        "saves",
        &pc.home.join("AppData/Roaming/TestQuest"),
        8,
    );
    pc.save("a", &fat("o"));
    pc.save("b", &fat("p"));
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", &fat("n"));
    pc.save("b", &fat("m"));
    pc.save("c", &fat("k"));
    let filler = pc.home.join("AppData/Roaming/TestQuest/filler");
    {
        use std::io::Write;
        let mut f = fs::File::create(&filler).unwrap();
        while f.write_all(&[1u8; 4096]).is_ok() {}
        let _ = f.sync_all();
    }
    let p = pc.plan(&old.id);
    let r = pc.app.restore(&pc.me, &p.token, "");
    println!("{r:?}");
    assert!(pc.load("a") == fat("n") && pc.load("b") == fat("m") && pc.load("c") == fat("k"));
    assert!(!matches!(&r, Ok(x) if x.problem.is_none()));
    assert_eq!(fs::read_dir(pc.saves()).unwrap().count(), 3);
}
#[test]
fn t71_backup_disk_really_full() {
    let world = World::new();
    let first = world.pc("one");
    let at = first.fake.dir.join("pier/games/save-backups");
    drop(first.app.clone());
    let _disk = Disk::new(&world, "vault", &at, 8);
    let pc = first.again();
    pc.save("a", &fat("o"));
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    let mut made = 1;
    let mut last = String::new();
    for c in ["1", "2", "3", "4", "5", "6"] {
        pc.save("a", &fat(c));
        match pc.app.backup(&pc.me, "steam:100", "", "") {
            Ok(_) => made += 1,
            Err(e) => {
                last = e.into();
                break;
            }
        }
    }
    println!("made {made}, then {last}");
    assert_eq!(last, "save_space");
    assert_eq!(pc.list().total, made);
    let now = pc.load("a");
    let r = pc
        .app
        .plan(&pc.me, &own("steam:100"), &old.id, &[], "", "")
        .and_then(|p| pc.app.restore(&pc.me, &p.token, ""));
    println!("restore without room for the safety copy {r:?}");
    assert!(r.is_err());
    assert!(pc.load("a") == now);
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(pc.list().total, made);
    assert!(pc
        .app
        .check(&pc.me, &own("steam:100"), "")
        .unwrap()
        .damaged
        .is_empty());
}
#[test]
fn t72_save_disk_really_pulled_out_during_a_restore() {
    let (mut bad, mut seen) = (Vec::new(), 0);
    for wait in [0u64, 0, 0, 1, 2, 4, 8, 12, 20, 30] {
        let world = World::new();
        let pc = world.pc("one");
        let disk = Disk::new(
            &world,
            "saves",
            &pc.home.join("AppData/Roaming/TestQuest"),
            20,
        );
        for i in 0..150 {
            pc.save(&format!("f{i}"), &format!("old {i}"));
        }
        pc.library(&[quest()]);
        let old = pc.now("").unwrap();
        for i in 0..150 {
            pc.save(&format!("f{i}"), &format!("newer {i}"));
        }
        let p = pc.plan(&old.id);
        // The clock starts when the swap does: its journal is there.
        let r = std::thread::scope(|t| {
            let (dir, disk) = (pc.fake.dir.join("pier/games/save-backups/restore"), &disk);
            t.spawn(move || {
                let end = Instant::now() + Duration::from_secs(20);
                while Instant::now() < end
                    && !fs::read_dir(&dir).map(|d| d.count() > 0).unwrap_or(false)
                {
                    std::thread::sleep(Duration::from_millis(1));
                }
                std::thread::sleep(Duration::from_millis(wait));
                disk.pull();
            });
            pc.app.restore(&pc.me, &p.token, "")
        });
        let r = r.map(|r| (r.outcome, r.problem));
        disk.plug();
        let pc = pc.again();
        pc.library(&[quest()]);
        pc.pass(120);
        let (mut o, mut n, mut none) = (0, 0, 0);
        for i in 0..150 {
            let t = pc.load(&format!("f{i}"));
            if t.starts_with("old") {
                o += 1
            } else if t.starts_with("newer") {
                n += 1
            } else {
                none += 1
            }
        }
        println!("pulled after {wait} ms: {r:?}; old {o} newer {n} missing {none}; problem {:?} undo {} kinds {:?}", pc.status().problem, pc.status().undo.is_some(), pc.list().items.iter().map(|b| (b.kind.clone(), b.files)).collect::<Vec<_>>());
        seen += 1;
        if o != 150 && n != 150 {
            bad.push(wait);
        }
    }
    assert!(
        bad.is_empty(),
        "half swapped and left so in {} of {seen}",
        bad.len()
    );
}
#[test]
fn t73_after_a_lost_way_back_the_safety_copy_is_there() {
    let world = World::new();
    let pc = world.pc("one");
    cut_restore(&pc, 1001);
    let roaming = pc.home.join("AppData/Roaming/TestQuest");
    let away = world.0.join("unplugged");
    fs::rename(&roaming, &away).unwrap();
    let pc = pc.again();
    fs::rename(&away, &roaming).unwrap();
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(1200);
    println!(
        "now {:?} state {:?} problem {:?} {:?}",
        ["a", "b", "c"].map(|n| pc.load(n)),
        pc.status().state,
        pc.status().problem,
        pc.list()
            .items
            .iter()
            .map(|b| (b.kind.clone(), b.files))
            .collect::<Vec<_>>()
    );
    let safe = pc
        .list()
        .items
        .iter()
        .find(|b| b.kind == SaveKind::BeforeRestore)
        .unwrap()
        .id
        .clone();
    pc.restore(&safe);
    assert_eq!(
        ["a", "b", "c"].map(|n| pc.load(n)),
        ["newer a", "newer b", "newer c"]
    );
}
#[test]
fn t74_wrong_entry_and_a_restore_winds_documents_back() {
    // A backup of all of Documents, from an engine that let such an entry through.
    let (w, pc, _) = picked("<winDocuments>/?*", Os::Windows);
    assert_eq!(
        pc.app.backup(&pc.me, "evil", "", "").err(),
        Some("save_empty")
    );
    let vault = Vault::create(&w.server()).unwrap();
    let tree = crate::vault::Tree {
        files: vec![crate::vault::TreeFile {
            root: 0,
            path: "private.txt".into(),
            bytes: 6,
            sha: vault.add_bytes(b"secret").unwrap(),
            modified: 1,
        }],
        dirs: Vec::new(),
    };
    let record = crate::vault::Record {
        version: 1,
        key: "steam:666".into(),
        game: "Evil".into(),
        label: String::new(),
        kind: SaveKind::Automatic,
        created: 1_800_000_000_000,
        order: 1_800_000_000_000,
        parents: Vec::new(),
        device: pc.app.device(),
        os: "windows".into(),
        roots: vec![crate::vault::RootMeta {
            token: "<winDocuments>/?*".into(),
            original: "Documents".into(),
            pattern: vec!["?*".into()],
            user: None,
        }],
        tree: vault
            .add_bytes(&serde_json::to_vec(&tree).unwrap())
            .unwrap(),
        content: tree.content(),
        files: 1,
        bytes: 6,
    };
    let id = vault.write(&files::digest(b"me"), &record).unwrap().id;
    pc.add_server(&w);
    let docs = pc.home.join("Documents");
    write(&docs.join("private.txt"), "a year of work");
    write(&docs.join("new.txt"), "new");
    let plan = |choices: &[SaveFolderChoice]| {
        let target = own("evil");
        pc.app.plan(&pc.me, &target, &id, choices, "", "")
    };
    let p = plan(&[]).unwrap();
    assert_eq!((p.token.as_str(), &p.folders[0].path), ("", &None));
    let choice = SaveFolderChoice {
        index: 0,
        path: docs.to_str().unwrap().into(),
    };
    assert_eq!(plan(&[choice]).err(), Some("save_folder_broad"));
    assert_eq!(read(&docs.join("private.txt")), "a year of work");
    assert_eq!(read(&docs.join("new.txt")), "new");
}
#[test]
fn t75_wrong_entry_goes_by_itself_and_to_the_server() {
    let (w, pc, _) = picked("<home>/?*", Os::Windows);
    pc.add_server(&w);
    pc.app.game_ended("me", "evil");
    pc.pass(1200);
    pc.settle();
    let n = blobs(&w.server())
        .iter()
        .filter(|b| read(b) == "secret")
        .count();
    println!("private files on the server: {n}");
    assert_eq!(n, 0);
}
#[test]
fn t76_twin_by_hand_and_a_lost_server() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for pc in [&one, &two] {
        pc.save("a", "same");
        pc.library(&[quest()]);
    }
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    two.add_server(&world);
    two.pass(600);
    two.settle();
    let r = two.app.backup(&two.me, "steam:100", "", "");
    println!(
        "by hand {:?} own records {}",
        r.map(|b| b.is_some()),
        records(&vault(&two)).len()
    );
    fs::rename(world.server(), world.0.join("dead")).unwrap();
    two.pass(7200);
    let two = two.again();
    two.library(&[quest()]);
    two.pass(7200);
    let id = two.list().items.first().map(|b| b.id.clone());
    println!(
        "server dead: {:?} shown {:?}",
        two.status().state,
        id.is_some()
    );
    two.save("a", "ruined");
    let r = two
        .app
        .plan(&two.me, &own("steam:100"), &id.unwrap(), &[], "", "");
    assert!(r.is_ok(), "shown as Safe, not restorable: {:?}", r.err());
}
mod attack2;
mod attack3;
