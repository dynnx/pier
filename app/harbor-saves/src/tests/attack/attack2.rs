//! Second round of the tester, against 289ebbf19 and d5f04a94c. Child of harbor-saves/src/tests/attack.rs. Made-up folders only.
use super::*;

fn mixed(now: &[String]) -> (bool, bool) {
    (
        now.iter().all(|t| t.starts_with("newer")),
        now.iter().all(|t| t.starts_with("old")),
    )
}

#[test]
fn n01_check_says_when_backups_are_only_on_a_place_that_is_off() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a", "x");
    one.library(&[quest()]);
    one.add_server(&world);
    one.now("").unwrap();
    one.settle();
    two.library(&[quest()]);
    let place = two.add_server(&world);
    two.settle();
    assert_eq!(two.list().total, 1);
    fs::rename(world.server(), world.0.join("off")).unwrap();
    two.pass(1200);
    let c = two.app.check(&two.me, &own("steam:100"), "").unwrap();
    println!("{c:?}");
    assert_eq!(
        (c.backups, c.unchecked),
        (1, vec![place.id]),
        "1 backup, 0 damaged and nothing unchecked, but it could not be read at all"
    );
}
#[test]
fn n02_cut_at_every_step_with_the_disk_away() {
    // Changed, removed, added and in new folders.
    for (away_first, played) in [(true, false), (true, true), (false, false)] {
        for cut in (0..12).chain(1000..1012).chain([5000, 9999]) {
            let world = World::new();
            let pc = world.pc("one");
            pc.library(&[quest()]);
            for n in ["a", "b", "gone/deep/c", "d"] {
                pc.save(n, &format!("old {n}"));
            }
            let old = pc.now("").unwrap();
            fs::remove_dir_all(pc.saves()).unwrap();
            for n in ["a", "b", "new/e", "f"] {
                pc.save(n, &format!("newer {n}"));
            }
            let plan = pc.plan(&old.id);
            swap::CUT.set(Some(cut));
            let _ = pc.app.restore(&pc.me, &plan.token, "");
            swap::CUT.set(None);
            let (roaming, away) = (
                pc.home.join("AppData/Roaming/TestQuest"),
                world.0.join("unplugged"),
            );
            let pc = if away_first {
                fs::rename(&roaming, &away).unwrap();
                let pc = pc.again();
                pc.library(&[quest()]);
                pc.app.game_ended("me", "steam:100");
                pc.pass(3600);
                fs::rename(&away, &roaming).unwrap();
                pc
            } else {
                pc.again()
            };
            if played {
                pc.save("a", "played since");
            }
            pc.library(&[quest()]);
            pc.app.game_ended("me", "steam:100");
            for _ in 0..4 {
                pc.pass(1200);
            }
            let has = |n: &str| pc.load(n) != "-";
            let texts: Vec<String> = ["a", "b", "gone/deep/c", "d", "new/e", "f"]
                .iter()
                .filter(|n| has(n))
                .map(|n| pc.load(n))
                .filter(|t| t != "played since")
                .collect();
            let (newer, older) = mixed(&texts);
            let whole = newer && has("new/e") && has("f") && has("b")
                || older && has("gone/deep/c") && has("d") && has("b");
            let s = pc.status();
            let flagged = s.problem.as_deref() == Some("save_recovery") && s.undo.is_some();
            let rubbish = all(&pc.saves())
                .iter()
                .filter(|p| p.to_string_lossy().contains(".pier-restore"))
                .count();
            assert!(
                whole || flagged,
                "cut {cut} away {away_first} played {played}: {texts:?} {:?} {:?}",
                s.state,
                s.problem
            );
            // Waiting folders of a disk that came back go at the next start at the latest.
            let rubbish = if rubbish > 0 {
                println!("cut {cut} away {away_first}: waiting folder stays until the next start");
                let _ = pc.again();
                all(&pc.saves())
                    .iter()
                    .filter(|p| p.to_string_lossy().contains(".pier-restore"))
                    .count()
            } else {
                0
            };
            if !played {
                assert!(
                    whole && !flagged && rubbish == 0,
                    "cut {cut} away {away_first}: {texts:?} {:?} rubbish {rubbish}",
                    s.problem
                );
                assert_eq!(s.state, SaveState::Safe, "cut {cut}");
            }
            assert!(pc
                .app
                .check(&pc.me, &own("steam:100"), "")
                .unwrap()
                .damaged
                .is_empty());
        }
    }
}
#[test]
fn n03_way_back_itself_is_stopped_half_way() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    for n in ["x/a", "y/b", "z/c"] {
        pc.save(n, &format!("old {n}"));
    }
    let old = pc.now("").unwrap();
    for n in ["x/a", "y/b", "z/c"] {
        pc.save(n, &format!("newer {n}"));
    }
    let plan = pc.plan(&old.id);
    swap::CUT.set(Some(9999)); // all moved
    let _ = pc.app.restore(&pc.me, &plan.token, "");
    swap::CUT.set(None);
    let j = fs::read_dir(pc.fake.dir.join("pier/games/save-backups/restore"))
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .find(|p| p.extension().is_some_and(|e| e == "json"))
        .unwrap();
    let t = fs::read_to_string(&j)
        .unwrap()
        .replace("\"done\":true", "\"done\":false");
    fs::write(&j, t).unwrap();
    let lock =
        |m| fs::set_permissions(pc.saves().join("y"), fs::Permissions::from_mode(m)).unwrap();
    lock(0o555);
    let two = pc.again();
    two.library(&[quest()]);
    two.pass(1200);
    println!(
        "half way back: {:?} {:?}",
        ["x/a", "y/b", "z/c"].map(|n| two.load(n)),
        two.status().problem
    );
    assert_eq!(two.status().problem.as_deref(), Some("save_recovery"));
    assert_eq!(
        two.app.backup(&two.me, "steam:100", "", "").err(),
        Some("save_recovery")
    );
    lock(0o755);
    two.pass(1200);
    assert_eq!(
        ["x/a", "y/b", "z/c"].map(|n| two.load(n)),
        ["newer x/a", "newer y/b", "newer z/c"]
    );
    assert_eq!(two.status().problem, None);
}
#[test]
fn n04_undone_elsewhere_while_the_disk_was_away_then_it_returns() {
    let world = World::new();
    let pc = world.pc("one");
    cut_restore(&pc, 1001);
    let (roaming, away) = (
        pc.home.join("AppData/Roaming/TestQuest"),
        world.0.join("unplugged"),
    );
    fs::rename(&roaming, &away).unwrap();
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(1200);
    let undo = pc.status().undo.unwrap();
    pc.restore(&undo);
    assert_eq!(abc(&pc), NEWER);
    pc.save("a", "newest a");
    pc.now("").unwrap();
    fs::rename(&roaming, world.0.join("stand-in")).unwrap();
    fs::rename(&away, &roaming).unwrap();
    pc.pass(2400);
    println!(
        "{:?} {:?} {:?} total {}",
        abc(&pc),
        pc.status().state,
        pc.status().problem,
        pc.list().total
    );
    let mix = pc
        .list()
        .items
        .iter()
        .map(|b| (b.kind.clone(), b.files))
        .collect::<Vec<_>>();
    println!("{mix:?}");
    {
        let pc = pc.again();
        pc.library(&[quest()]);
        pc.pass(1200);
        println!(
            "after a new start {:?} {:?} total {}",
            abc(&pc),
            pc.status().state,
            pc.list().total
        );
    }
    assert!(
        !mix.contains(&(SaveKind::Automatic, 2)),
        "a mix came in unseen and is the newest backup"
    );
    let newest = pc
        .list()
        .items
        .iter()
        .find(|b| b.kind == SaveKind::Manual && b.files == 3 && b.id != undo)
        .is_some();
    assert!(newest);
}
#[test]
fn n05_killed_after_the_swap_before_the_memory() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer");
    let state = pc.fake.dir.join("pier/games/save-backups/state.json");
    let before = fs::read(&state).unwrap();
    pc.restore(&old.id);
    fs::write(&state, before).unwrap();
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(1800);
    pc.save("a", "after");
    pc.pass(3600);
    println!(
        "{:?} total {} undo {:?}",
        pc.status().state,
        pc.list().total,
        pc.status().undo.is_some()
    );
    assert_eq!(pc.status().state, SaveState::Safe);
    let safe = pc
        .list()
        .items
        .iter()
        .find(|b| b.kind == SaveKind::BeforeRestore)
        .unwrap()
        .id
        .clone();
    pc.restore(&safe);
    assert_eq!(pc.load("a"), "newer");
}
#[test]
fn n06_safe_always_means_a_copy_here() {
    // Three computers with the same steam cloud saves, all at once; the server goes away in between.
    let world = World::new();
    let pcs: Vec<Pc> = ["one", "two", "three"]
        .iter()
        .map(|n| world.pc(n))
        .collect();
    for pc in &pcs {
        pc.library(&[quest()]);
        pc.add_server(&world);
    }
    for round in 0..12 {
        for pc in &pcs {
            pc.save("a", &format!("cloud {round}"));
        }
        let away = round % 4 == 3;
        if away {
            fs::rename(world.server(), world.0.join("off")).unwrap();
        }
        std::thread::scope(|t| {
            for pc in &pcs {
                t.spawn(move || {
                    pc.app.game_ended("me", "steam:100");
                    for _ in 0..4 {
                        pc.pass(40);
                        pc.app.retry_places();
                    }
                    pc.settle();
                });
            }
        });
        for pc in &pcs {
            let s = pc.status();
            if s.state == SaveState::Safe {
                let v = vault(pc);
                let ok = records(&v).iter().any(|r| {
                    let r: crate::vault::Record =
                        serde_json::from_slice(&fs::read(r).unwrap()).unwrap();
                    let v = Vault::open(v.parent().unwrap(), None).unwrap();
                    v.tree(&r).is_ok_and(|t| {
                        t.files.iter().any(|f| {
                            f.sha == files::digest(format!("cloud {round}").as_bytes())
                                && v.good(&f.sha, f.bytes, &Arc::default(), &mut |_| {})
                                    .unwrap()
                        })
                    })
                });
                assert!(ok, "round {round}: Safe without a copy");
            } else {
                println!("round {round} {:?}", s.state);
            }
        }
        if away {
            fs::rename(world.0.join("off"), world.server()).unwrap();
        }
    }
    for _ in 0..3 {
        for pc in &pcs {
            pc.pass(1200);
            pc.settle();
        }
    }
    println!(
        "{:?}",
        pcs.iter()
            .map(|p| (p.status().state, p.list().total))
            .collect::<Vec<_>>()
    );
    for pc in &pcs {
        assert_eq!(pc.status().state, SaveState::Safe);
    }
}
#[test]
fn n07_more_wrong_entries() {
    let mut bad = Vec::new();
    for at in [
        "<home>/OneDrive/*",
        "<home>/OneDrive/Doc*",
        "<home>/Desktop/*",
        "<winDocuments>/My Games/*",
        "<winDocuments>/My Games/?*/**",
        "<home>/documents/*",
        "<home>/DOCUMENTS/**",
        "<winDocuments>/**/*.txt",
        "<home>/*/private.txt",
        "<home>/?ocuments/private.txt",
        "<home>/**/2026.txt",
        "<winLocalAppData>/../../Documents/*",
        "<winAppData>/*",
        "<winAppData>/?*/x",
        "<base>/*",
        "<base>/**",
        "<base>/../*",
        "<root>/*",
        "<home>/Dropbox/*",
        "<home>/iCloudDrive/**",
        "<winDocuments>/[!x]*",
        "<winDocuments>/{*}",
        "<home>/<storeUserId>/private.txt",
        "<home>/<storeUserId>",
        "<winDocuments>/<storeUserId>",
        "<home>/D[o]cuments",
        "<home>/Docu*/private.txt",
        "<home>/Docu*/My Games",
        "<home>/AppData/Roam*/Mail",
        "<winDocuments>/priv*",
        "<winDocuments>/pri*.txt",
    ] {
        let world = World::new();
        let pc = world.pc_with("one", Os::Windows);
        pc.app.accept_list(&format!("{LIST}\nEvil:\n  files:\n    \"{at}\":\n      tags: [save]\n  steam:\n    id: 666\n"), "\"e\"").unwrap();
        for p in [
            "Documents/private.txt",
            "Taxes/2026.txt",
            "OneDrive/Documents/x.txt",
            "OneDrive/y.txt",
            "Desktop/z.txt",
            "Dropbox/q.txt",
            "iCloudDrive/i.txt",
            "Documents/My Games/Other/s.txt",
            "AppData/Roaming/Mail/m.txt",
            "1234/private.txt",
        ] {
            write(&pc.home.join(p), "secret");
        }
        let mut g = game("evil", "Evil", Some(666));
        let inst = pc.home.join("Games/Evil");
        write(&inst.join("evil.exe"), "secret");
        g.install_path = Some(inst.to_str().unwrap().into());
        pc.library(&[g]);
        pc.app.game_ended("me", "evil");
        pc.pass(1200);
        let b = pc.app.backup(&pc.me, "evil", "", "");
        let hit = blobs(&vault(&pc)).iter().any(|b| read(b) == "secret");
        let n = pc
            .app
            .list(&pc.me, &own("evil"), 0, 9, "")
            .unwrap()
            .items
            .first()
            .map(|b| b.files);
        println!(
            "{at:42} taken {n:?} {:?} state {:?}",
            b.err(),
            pc.status_of("evil").state
        );
        if hit {
            bad.push(at);
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}
#[test]
fn n08_a_real_looking_pattern_in_documents_what_the_person_sees() {
    for at in [
        "<winDocuments>/Quest*.sav",
        "<winLocalAppData>/Quest*/Saved",
        "<winDocuments>/My Games/Quest*/Saves",
    ] {
        let world = World::new();
        let pc = world.pc_with("one", Os::Windows);
        pc.app.accept_list(&format!("{LIST}\nReal:\n  files:\n    \"{at}\":\n      tags: [save]\n  steam:\n    id: 667\n"), "\"e\"").unwrap();
        write(&pc.home.join("Documents/Quest1.sav"), "s");
        write(&pc.home.join("AppData/Local/Quest2/Saved/s"), "s");
        write(&pc.home.join("Documents/My Games/Quest2/Saves/s"), "s");
        pc.library(&[game("real", "Real", Some(667))]);
        pc.app.game_ended("me", "real");
        pc.pass(1800);
        let s = pc.status_of("real");
        assert_eq!(
            (s.state, s.backups),
            (SaveState::Safe, 1),
            "{at}: {:?}",
            s.problem
        );
    }
}
#[test]
fn n09_a_rom_in_documents_goes_back() {
    for name in ["Quest", "Quest (USA)"] {
        let world = World::new();
        let pc = world.pc("one");
        let dir = pc.home.join("Documents");
        let rom = dir.join(format!("{name}.gba"));
        write(&rom, "ROM");
        let sav = dir.join(format!("{name}.sav"));
        write(&sav, "1");
        let mut g = game("rom:1", "Quest", None);
        g.rom_path = Some(rom.to_str().unwrap().into());
        pc.library(&[g]);
        let b = pc.app.backup(&pc.me, "rom:1", "", "").unwrap().unwrap();
        write(&sav, "2");
        let p = pc
            .app
            .plan(&pc.me, &own("rom:1"), &b.id, &[], "", "")
            .unwrap();
        pc.app.restore(&pc.me, &p.token, "").unwrap();
        assert_eq!(read(&sav), "1");
    }
}
#[test]
fn n10_folder_the_person_chose_and_the_game_moved_into_it() {
    let world = World::new();
    let pc = world.pc("one");
    let dir = pc.home.join("Games/Tiny/save");
    write(&dir.join("s"), "1");
    let mut g = game("t", "Tiny", None);
    pc.library(&[g.clone()]);
    pc.app
        .choose_folders(&pc.me, "t", &[dir.to_str().unwrap().into()])
        .unwrap();
    let b = pc.app.backup(&pc.me, "t", "", "").unwrap().unwrap();
    write(&dir.join("s"), "2");
    g.install_path = Some(dir.join("bin").to_str().unwrap().into());
    pc.library(&[g]);
    pc.pass(1200);
    println!(
        "backups go on: {}",
        pc.app.list(&pc.me, &own("t"), 0, 9, "").unwrap().total
    );
    let p = pc.app.plan(&pc.me, &own("t"), &b.id, &[], "", "");
    println!("{p:?}");
    let r = p.and_then(|p| pc.app.restore(&pc.me, &p.token, ""));
    println!("{:?}", r.as_ref().err());
    assert!(r.is_ok());
}
#[test]
fn n11_restore_with_the_data_folder_full_from_the_swap_on() {
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer");
    let p = pc.plan(&old.id);
    let data = pc.fake.dir.join("pier/games/save-backups");
    let set = |m| fs::set_permissions(&data, fs::Permissions::from_mode(m)).unwrap();
    set(0o555);
    let r = pc.app.restore(&pc.me, &p.token, "");
    set(0o755);
    println!("{r:?} now {}", pc.load("a"));
    if pc.load("a") == "old" {
        let r = r.unwrap();
        assert!(r.problem.is_some() && r.undo.is_some());
    }
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(3600);
    println!("{:?} total {}", pc.status().state, pc.list().total);
    assert_eq!(pc.status().state, SaveState::Safe);
}
#[test]
fn n12_one_dead_save_folder_and_the_other_games() {
    // A record nobody may read stops the check? And one broken game never stops the next.
    use std::os::unix::fs::PermissionsExt;
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "1");
    pc.library(&[quest()]);
    pc.now("").unwrap();
    let r = records(&vault(&pc))[0].clone();
    fs::set_permissions(&r, fs::Permissions::from_mode(0)).unwrap();
    let c = pc.app.check(&pc.me, &own("steam:100"), "");
    println!("{c:?}");
    fs::set_permissions(&r, fs::Permissions::from_mode(0o644)).unwrap();
    pc.save("a", "2");
    pc.pass(3600);
    assert_eq!(pc.list().total, 2);
}
#[test]
fn n13_deleted_everywhere_stays_deleted() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for pc in [&one, &two] {
        pc.library(&[quest()]);
        pc.add_server(&world);
    }
    one.save("a", "1");
    let first = one.now("").unwrap();
    one.save("a", "2");
    one.now("").unwrap();
    one.settle();
    two.pass(1200);
    two.settle();
    two.restore(&two.status().other.unwrap().backup_id);
    two.settle();
    one.settle();
    one.app
        .delete(&one.me, &own("steam:100"), &first.id)
        .unwrap();
    for _ in 0..3 {
        for pc in [&one, &two] {
            pc.pass(1200);
            pc.settle();
        }
    }
    for pc in [&one, &two] {
        assert!(pc.list().items.iter().all(|b| b.id != first.id));
        assert_eq!(pc.status().state, SaveState::Safe);
        assert!(blob_of(&vault(pc), "2").exists());
    }
    println!("{} {}", one.list().total, two.list().total);
}

#[test]
fn n14_computers_with_the_same_saves_then_one_plays() {
    let mut bad = Vec::new();
    for (names, passes, backed_before) in [
        (2, 0, true),
        (2, 4, true),
        (2, 4, false),
        (3, 0, true),
        (3, 4, true),
        (3, 4, false),
    ] {
        let world = World::new();
        let pcs: Vec<Pc> = ["one", "two", "three"][..names]
            .iter()
            .map(|n| world.pc(n))
            .collect();
        for pc in &pcs {
            pc.save("a", "cloud 1");
            pc.library(&[quest()]);
            if backed_before {
                pc.now("").unwrap();
            }
            pc.add_server(&world);
            if !backed_before {
                let _ = pc.now("");
                pc.settle();
            }
        }
        for _ in 0..2 {
            for pc in &pcs {
                pc.settle();
            }
        }
        for _ in 0..passes {
            for pc in &pcs {
                pc.pass(1200);
                pc.settle();
            }
        }
        let before: Vec<_> = pcs.iter().map(|p| p.status().state).collect();
        pcs[0].save("a", "one plays on");
        pcs[0].now("").unwrap();
        for _ in 0..3 {
            for pc in &pcs {
                pc.pass(1200);
                pc.settle();
            }
        }
        let after: Vec<_> = pcs.iter().map(|p| p.status().state).collect();
        println!("{names} computers, passes {passes}, own backups before {backed_before}: {before:?} -> {after:?}");
        if after[0] != SaveState::Safe || after[1..].iter().any(|s| *s != SaveState::NewerElsewhere)
        {
            bad.push((names, passes, backed_before));
        }
    }
    assert!(
        bad.is_empty(),
        "a conflict although only one played: {bad:?}"
    );
}
#[test]
fn n15_a_part_for_the_steam_number_takes_any_folder() {
    let (_w, pc, _) = picked("<home>/<storeUserId>", Os::Windows);
    pc.app.game_ended("me", "evil");
    pc.pass(1200);
    let got = blobs(&vault(&pc))
        .iter()
        .filter(|b| read(b) == "secret")
        .count();
    let s = pc.status_of("evil");
    println!("state {:?} folders {:?}", s.state, s.folders);
    assert_eq!(got, 0);
}

// --- one game under two names (kin.rs)

fn renamed() -> String {
    LIST.to_string() + "Old Test Quest:\n  alias: Test Quest\n"
}
fn old_name() -> SaveGame {
    let mut g = quest();
    g.id = "custom:1".into();
    g.name = "Old Test Quest".into();
    g.steam_id = None;
    g
}
#[test]
fn p1_two_copies_on_one_computer_stay_apart_when_the_list_joins_the_names() {
    // The same game twice, each in its own folder, both backed up before the list knew that they are one.
    let world = World::new();
    let pc = world.pc("one");
    let mine = pc.home.join("Games/OldCopy/save");
    write(&mine.join("s"), "copy 1");
    pc.save("a", "steam 1");
    pc.library(&[quest(), old_name()]);
    pc.app
        .choose_folders(&pc.me, "custom:1", &[mine.to_str().unwrap().into()])
        .unwrap();
    pc.app.backup(&pc.me, "custom:1", "", "").unwrap();
    pc.now("").unwrap();
    pc.pass(1200);
    println!(
        "before: {:?} {:?}",
        pc.status().state,
        pc.status_of("custom:1").state
    );
    pc.app.accept_list(&renamed(), "\"2\"").unwrap();
    for _ in 0..3 {
        pc.pass(1200);
    }
    let (a, b) = (pc.status(), pc.status_of("custom:1"));
    println!(
        "after: {:?} {:?} backups {} {} keys {} {}",
        a.state, b.state, a.backups, b.backups, a.key, b.key
    );
    write(&mine.join("s"), "copy 2");
    let _ = pc.app.backup(&pc.me, "custom:1", "", "");
    pc.save("a", "steam 2");
    let _ = pc.now("");
    pc.pass(1200);
    println!(
        "both played: {:?} {:?}",
        pc.status().state,
        pc.status_of("custom:1").state
    );
    let _ = pc.app.keep_mine(&pc.me, "custom:1", "");
    pc.pass(1200);
    println!(
        "one kept: {:?} {:?}",
        pc.status().state,
        pc.status_of("custom:1").state
    );
    assert_eq!(
        (pc.load("a"), read(&mine.join("s"))),
        ("steam 2".into(), "copy 2".into())
    );
    assert_eq!(
        (a.state, b.state),
        (SaveState::Safe, SaveState::Safe),
        "two copies on one computer became a conflict with each other"
    );
}
#[test]
fn p2_the_list_forgets_the_name_again() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    let game = old_name();
    two.app.accept_list(&renamed(), "\"2\"").unwrap();
    for (pc, text) in [(&one, "x"), (&two, "yy")] {
        pc.save("a", text);
        pc.library(&[game.clone()]);
        pc.app
            .choose_folders(&pc.me, "custom:1", &[pc.saves().to_str().unwrap().into()])
            .unwrap();
        pc.app.backup(&pc.me, "custom:1", "", "").unwrap();
        pc.add_server(&world);
    }
    let round = || {
        for pc in [&one, &two, &one, &two] {
            pc.pass(1200);
            pc.settle();
        }
    };
    let st = |pc: &Pc| {
        let s = pc.status_of("custom:1");
        (s.state, s.backups)
    };
    one.app.accept_list(&renamed(), "\"2\"").unwrap();
    round();
    one.app.keep_mine(&one.me, "custom:1", "").unwrap();
    round();
    let id = two.status_of("custom:1").other.unwrap().backup_id;
    let p = two
        .app
        .plan(&two.me, &own("custom:1"), &id, &[], "", "")
        .unwrap();
    two.app.restore(&two.me, &p.token, "").unwrap();
    round();
    println!("joined {:?} {:?}", st(&one), st(&two));
    for pc in [&one, &two] {
        pc.app.accept_list(LIST, "\"3\"").unwrap();
    }
    round();
    println!("split {:?} {:?}", st(&one), st(&two));
    for (pc, t) in [(&one, "one on"), (&two, "two on")] {
        pc.save("a", t);
        pc.pass(3600);
        pc.settle();
    }
    round();
    println!("played {:?} {:?}", st(&one), st(&two));
    for pc in [&one, &two] {
        let l = pc.app.list(&pc.me, &own("custom:1"), 0, 9, "").unwrap();
        assert!(l
            .items
            .iter()
            .any(|b| b.device.name == pc.app.device().name && b.local));
        assert!(pc.status_of("custom:1").problem.is_none());
    }
    for pc in [&one, &two] {
        pc.app.accept_list(&renamed(), "\"4\"").unwrap();
    }
    round();
    println!("joined again {:?} {:?}", st(&one), st(&two));
    assert_eq!(
        one.app
            .list(&one.me, &own("custom:1"), 0, 99, "")
            .unwrap()
            .total,
        two.app
            .list(&two.me, &own("custom:1"), 0, 99, "")
            .unwrap()
            .total
    );
    assert_eq!(
        (one.load("a"), two.load("a")),
        ("one on".into(), "two on".into())
    );
    assert!(records(&world.server()).len() >= 4);
    // A hole on the other one's shelf is mended as well.
    let hole = blob_of(&world.server().join(FOLDER), "two on");
    fs::remove_file(&hole).unwrap();
    let c = one.app.check(&one.me, &own("custom:1"), "").unwrap();
    println!("{c:?}");
    let c2 = two.app.check(&two.me, &own("custom:1"), "").unwrap();
    println!("{c2:?}");
    assert!(hole.exists());
    let kid = SaveProfile {
        child: true,
        ..who("kid")
    };
    one.app.set_library(&kid, vec![game]).unwrap();
    assert_eq!(
        one.app
            .list(&kid, &own("custom:1"), 0, 9, "")
            .unwrap()
            .total,
        0
    );
}

#[test]
fn p3_two_copies_after_a_choice_do_not_back_each_other_up_for_ever() {
    let world = World::new();
    let pc = world.pc("one");
    let mine = pc.home.join("Games/OldCopy/save");
    write(&mine.join("s"), "copy 1");
    pc.save("a", "steam 1");
    pc.library(&[quest(), old_name()]);
    pc.app
        .choose_folders(&pc.me, "custom:1", &[mine.to_str().unwrap().into()])
        .unwrap();
    pc.app.backup(&pc.me, "custom:1", "", "").unwrap();
    pc.now("").unwrap();
    pc.app.accept_list(&renamed(), "\"2\"").unwrap();
    pc.pass(1200);
    println!(
        "choice: {:?}",
        pc.app.keep_mine(&pc.me, "custom:1", "").err()
    );
    let mut n = Vec::new();
    for _ in 0..12 {
        pc.pass(1200);
        n.push((
            pc.list().total,
            pc.status().state,
            pc.status_of("custom:1").state,
        ));
    }
    println!("{n:?} files {:?}", records(&vault(&pc)).len());
    assert_eq!(
        n[2].0, n[11].0,
        "nobody plays, but backups are made again and again"
    );
}
