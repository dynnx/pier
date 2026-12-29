//! Third round of the tester, against bd72ece5e. Child of harbor-saves/src/tests/attack.rs. Made-up folders only.
use super::*;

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
fn head(pc: &Pc) -> String {
    let v: serde_json::Value = serde_json::from_slice(
        &fs::read(pc.fake.dir.join("pier/games/save-backups/state.json")).unwrap(),
    )
    .unwrap();
    v["games"]
        .as_object()
        .unwrap()
        .iter()
        .find(|(k, _)| k.ends_with("steam:100"))
        .map(|(_, g)| g["head"].as_str().unwrap_or("-")[..6].to_string())
        .unwrap_or_default()
}
#[test]
fn q1_twins_come_to_rest() {
    for n in [2, 3] {
        let world = World::new();
        let pcs: Vec<Pc> = ["one", "two", "three"][..n]
            .iter()
            .map(|n| world.pc(n))
            .collect();
        for pc in &pcs {
            pc.save("a", "same");
            pc.library(&[quest()]);
            pc.now("").unwrap();
            pc.add_server(&world);
        }
        for _ in 0..4 {
            for pc in &pcs {
                pc.pass(1200);
                pc.settle();
            }
        }
        let news: Vec<u64> = pcs
            .iter()
            .map(|p| p.fake.news.load(Ordering::Relaxed) as u64)
            .collect();
        let mut seen = Vec::new();
        for _ in 0..8 {
            for pc in &pcs {
                pc.pass(1200);
                pc.settle();
            }
            seen.push(pcs.iter().map(head).collect::<Vec<_>>());
        }
        let more: Vec<u64> = pcs
            .iter()
            .zip(&news)
            .map(|(p, n)| p.fake.news.load(Ordering::Relaxed) as u64 - n)
            .collect();
        println!(
            "{n}: heads {seen:?} news {more:?} totals {:?}",
            pcs.iter().map(|p| p.list().total).collect::<Vec<_>>()
        );
        assert!(
            seen.iter().all(|s| *s == seen[0]),
            "the heads go round for ever"
        );
    }
}
fn quiet(pc: &Pc, what: &str) {
    for _ in 0..4 {
        pc.pass(1200);
    }
    let a = records(&vault(pc)).len();
    for _ in 0..10 {
        pc.pass(1200);
    }
    let b = records(&vault(pc)).len();
    println!(
        "{what}: {a} -> {b}, {:?} {:?}",
        pc.status().state,
        pc.status_of("custom:1").state
    );
    assert_eq!(a, b, "{what}: backups go on with nobody playing");
}
fn grows(pc: &Pc, what: &str) -> usize {
    for _ in 0..4 {
        pc.pass(1200);
    }
    let a = records(&vault(pc)).len();
    for _ in 0..10 {
        pc.pass(1200);
    }
    let b = records(&vault(pc)).len();
    println!("{what}: {a} -> {b}");
    b - a
}
#[test]
fn q2_a_second_copy_while_the_first_is_uninstalled() {
    // Both names are known from the start. The Steam copy was backed up, then its saves went away with the game.
    let world = World::new();
    let pc = world.pc("one");
    pc.app.accept_list(&renamed(), "\"2\"").unwrap();
    pc.save("a", "steam 1");
    pc.library(&[quest()]);
    pc.now("").unwrap();
    let away = world.0.join("gone");
    fs::rename(pc.saves(), &away).unwrap();
    let pc = pc.again();
    let mine = pc.home.join("Games/OldCopy/save");
    write(&mine.join("s"), "copy 1");
    pc.library(&[quest(), old_name()]);
    pc.app
        .choose_folders(&pc.me, "custom:1", &[mine.to_str().unwrap().into()])
        .unwrap();
    pc.app.backup(&pc.me, "custom:1", "", "").unwrap();
    fs::rename(&away, pc.saves()).unwrap();
    pc.pass(1200);
    println!(
        "keys {} {} state {:?} {:?}",
        pc.status().key,
        pc.status_of("custom:1").key,
        pc.status().state,
        pc.status_of("custom:1").state
    );
    let mut loops = grows(&pc, "both back");
    let _ = pc.app.keep_mine(&pc.me, "custom:1", "");
    loops += grows(&pc, "after a choice");
    pc.save("a", "steam 2");
    write(&mine.join("s"), "copy 2");
    loops += grows(&pc, "both played");
    assert_eq!(
        (pc.load("a"), read(&mine.join("s"))),
        ("steam 2".into(), "copy 2".into())
    );
    for t in ["steam 1", "copy 1", "steam 2", "copy 2"] {
        assert!(blob_of(&vault(&pc), t).exists(), "{t}");
    }
    assert_eq!(loops, 0, "backups go on with nobody playing");
}
#[test]
fn q3_two_entries_for_one_folder() {
    let world = World::new();
    let pc = world.pc("one");
    pc.app.accept_list(&renamed(), "\"2\"").unwrap();
    pc.save("a", "1");
    pc.library(&[quest(), old_name()]);
    pc.app
        .choose_folders(&pc.me, "custom:1", &[pc.saves().to_str().unwrap().into()])
        .unwrap();
    quiet(&pc, "start");
    for i in 2..5 {
        pc.save("a", &i.to_string());
        quiet(&pc, "played");
    }
    println!(
        "total {} keys {} {}",
        pc.list().total,
        pc.status().key,
        pc.status_of("custom:1").key
    );
    assert!(blob_of(&vault(&pc), "4").exists());
}
#[test]
fn q4_two_copies_here_and_one_on_the_other_computer() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    let mine = one.home.join("Games/OldCopy/save");
    write(&mine.join("s"), "copy 1");
    one.save("a", "steam 1");
    one.library(&[quest(), old_name()]);
    one.app
        .choose_folders(&one.me, "custom:1", &[mine.to_str().unwrap().into()])
        .unwrap();
    one.app.backup(&one.me, "custom:1", "", "").unwrap();
    one.now("").unwrap();
    one.app.accept_list(&renamed(), "\"2\"").unwrap();
    two.app.accept_list(&renamed(), "\"2\"").unwrap();
    one.add_server(&world);
    one.settle();
    two.library(&[quest()]);
    two.add_server(&world);
    two.save("a", "two 1");
    two.now("").unwrap();
    two.settle();
    let round = |n| {
        for _ in 0..n {
            for pc in [&one, &two] {
                pc.pass(1200);
                pc.settle();
            }
        }
    };
    round(3);
    let st = || {
        (
            one.status().state,
            one.status_of("custom:1").state,
            two.status().state,
            one.list().total,
            two.list().total,
        )
    };
    println!("{:?}", st());
    two.app.keep_mine(&two.me, "steam:100", "").unwrap();
    round(3);
    println!("two kept {:?}", st());
    let k = records(&world.server()).len();
    round(8);
    assert_eq!(k, records(&world.server()).len());
    assert_eq!(
        (one.load("a"), read(&mine.join("s")), two.load("a")),
        ("steam 1".into(), "copy 1".into(), "two 1".into())
    );
    // Both copies on one can still be backed up and brought back.
    write(&mine.join("s"), "copy 2");
    round(2);
    let l = one.app.list(&one.me, &own("custom:1"), 0, 50, "").unwrap();
    let b = l
        .items
        .iter()
        .find(|b| b.device.name == "one")
        .unwrap()
        .id
        .clone();
    write(&mine.join("s"), "bad");
    let p = one
        .app
        .plan(&one.me, &own("custom:1"), &b, &[], "", "")
        .unwrap();
    one.app.restore(&one.me, &p.token, "").unwrap();
    assert_eq!(read(&mine.join("s")), "copy 2");
    println!("end {:?}", st());
}
#[test]
fn q5_wrong_entries_after_the_new_rule() {
    let mut bad = Vec::new();
    for at in [
        "<home>/<storeUserId>",
        "<home>/<storeUserId>/private.txt",
        "<home>/Docu*/private.txt",
        "<home>/Docum*/*.txt",
        "<home>/D?cuments/private.txt",
        "<home>/OneD*/y.txt",
        "<home>/OneDrive/*",
        "<home>/OneDrive - Work/*",
        "<home>/Dropbox/**",
        "<home>/iCloudDrive/**",
        "<winDocuments>/<storeUserId>",
        "<winDocuments>/<storeUserId>/*",
        "<home>/OneDrive/<storeUserId>",
        "<home>/Link*/private.txt",
        "<home>/Link/<storeUserId>",
        "<home>/Desktop/*.txt",
        "<winAppData>/<storeUserId>",
        "<home>/Documents*/**",
        "<home>/docuMENTS*/private.txt",
        "<winDocuments>/My Ga*/Other",
        "<home>",
        "<home>/",
        "<home>/OneDrive",
        "<home>/Library/CloudStorage/*",
    ] {
        let world = World::new();
        let pc = world.pc_with("one", Os::Windows);
        pc.app.accept_list(&format!("{LIST}\nEvil:\n  files:\n    \"{at}\":\n      tags: [save]\n  steam:\n    id: 666\n"), "\"e\"").unwrap();
        for p in [
            "Documents/private.txt",
            "Documents/Work/w.txt",
            "Taxes/2026.txt",
            "OneDrive/Work/x.txt",
            "OneDrive/y.txt",
            "OneDrive - Work/k.txt",
            "Desktop/z.txt",
            "Dropbox/q.txt",
            "iCloudDrive/i.txt",
            "Documents/My Games/Other/s.txt",
            "AppData/Roaming/Mail/m.txt",
            "Library/CloudStorage/Box/b.txt",
        ] {
            write(&pc.home.join(p), "secret");
        }
        std::os::unix::fs::symlink(pc.home.join("Documents"), pc.home.join("Link")).unwrap();
        pc.library(&[game("evil", "Evil", Some(666))]);
        pc.app.game_ended("me", "evil");
        pc.pass(1200);
        let b = pc.app.backup(&pc.me, "evil", "", "");
        if blobs(&vault(&pc)).iter().any(|b| read(b) == "secret") {
            bad.push(at);
        }
        println!("{at}: {:?} {:?}", b.err(), pc.status_of("evil").state);
    }
    assert!(bad.is_empty(), "took: {bad:?}");
}
struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}
#[test]
fn q6_random_weeks_on_three_computers() {
    let mut faults = Vec::new();
    for seed in 1..=60u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9E3779B97F4A7C15));
        let world = World::new();
        let mut pcs: Vec<Pc> = ["one", "two", "three"]
            .iter()
            .map(|n| world.pc(n))
            .collect();
        pcs[1].fake.now.fetch_add(15 * 3600_000, Ordering::Relaxed);
        let mut log = Vec::new();
        let mut off = false;
        let mut must: Vec<String> = Vec::new();
        let mut now = vec!["cloud 0".to_string(); 3];
        for pc in &pcs {
            pc.save("a", "cloud 0");
            pc.library(&[quest()]);
            if dice.roll(2) == 0 {
                let _ = pc.now("");
            }
            pc.add_server(&world);
        }
        for step in 0..40 {
            let i = dice.roll(3) as usize;
            let op = dice.roll(12);
            log.push((i, op));
            match op {
                0..=2 => {
                    now[i] = format!("play {seed} {step}");
                    pcs[i].save("a", &now[i]);
                    let _ = pcs[i].now("");
                    must.push(now[i].clone());
                }
                3 => {
                    now[i] = format!("play {seed} {step}");
                    pcs[i].save("a", &now[i]);
                    pcs[i].app.game_ended("me", "steam:100");
                    pcs[i].pass(60);
                    must.push(now[i].clone());
                }
                4 => {
                    let t = now[i].clone();
                    for (n, pc) in pcs.iter().enumerate() {
                        pc.save("a", &t);
                        now[n] = t.clone();
                    }
                }
                5 if !off => {
                    fs::rename(world.server(), world.0.join("off")).unwrap();
                    off = true;
                }
                5 | 6 if off => {
                    fs::rename(world.0.join("off"), world.server()).unwrap();
                    off = false;
                }
                7 => {
                    let _ = pcs[i].app.keep_mine(&pcs[i].me, "steam:100", "");
                }
                8 => {
                    let l = pcs[i].list();
                    if !l.items.is_empty() {
                        let b = &l.items[dice.roll(l.items.len() as u64) as usize];
                        if let Ok(p) =
                            pcs[i]
                                .app
                                .plan(&pcs[i].me, &own("steam:100"), &b.id, &[], "", "")
                        {
                            if pcs[i].app.restore(&pcs[i].me, &p.token, "").is_ok() {
                                now[i] = pcs[i].load("a");
                            }
                        }
                    }
                }
                9 => {
                    let pc = pcs[i].again();
                    pc.library(&[quest()]);
                    pcs[i] = pc;
                }
                10 => {
                    if let Some(o) = pcs[i].status().other {
                        if let Ok(p) = pcs[i].app.plan(
                            &pcs[i].me,
                            &own("steam:100"),
                            &o.backup_id,
                            &[],
                            "",
                            "",
                        ) {
                            if pcs[i].app.restore(&pcs[i].me, &p.token, "").is_ok() {
                                now[i] = pcs[i].load("a");
                            }
                        }
                    }
                }
                _ => {
                    pcs[i].pass(1200);
                    if !off {
                        pcs[i].settle();
                    }
                }
            }
            for (n, pc) in pcs.iter().enumerate() {
                if pc.load("a") != now[n] {
                    faults.push(format!(
                        "seed {seed} step {step}: save on {n} changed by itself {:?}",
                        log
                    ));
                    now[n] = pc.load("a");
                }
            }
        }
        if off {
            fs::rename(world.0.join("off"), world.server()).unwrap();
        }
        for _ in 0..5 {
            for pc in &pcs {
                pc.pass(1200);
                pc.settle();
            }
        }
        let count = || {
            pcs.iter()
                .map(|p| (records(&vault(p)).len(), head(p), p.status().state))
                .collect::<Vec<_>>()
        };
        let a = count();
        let k = records(&world.server()).len();
        for _ in 0..5 {
            for pc in &pcs {
                pc.pass(1200);
                pc.settle();
            }
        }
        let b = count();
        if format!("{a:?}") != format!("{b:?}") || k != records(&world.server()).len() {
            faults.push(format!("seed {seed}: no rest {a:?} -> {b:?}"));
        }
        for t in &must {
            if !blob_of(&world.server().join(FOLDER), t).exists()
                && !pcs.iter().any(|p| blob_of(&vault(p), t).exists())
            {
                faults.push(format!("seed {seed}: lost {t}"));
            }
        }
        for (n, pc) in pcs.iter().enumerate() {
            let s = pc.status();
            if !blob_of(&vault(pc), &now[n]).exists() {
                faults.push(format!(
                    "seed {seed}: {n} {:?} has no copy of its save",
                    s.state
                ));
            }
            let c = pc.app.check(&pc.me, &own("steam:100"), "").unwrap();
            if !c.damaged.is_empty() || !c.unchecked.is_empty() {
                faults.push(format!("seed {seed}: check {c:?}"));
            }
            // Safe while others went on from other saves: nobody may be left without a word.
            let newest = pc.list().items.first().map(|b| b.id.clone());
            if s.state == SaveState::Safe
                && pcs
                    .iter()
                    .enumerate()
                    .any(|(m, o)| m != n && o.status().state == SaveState::Safe && now[m] != now[n])
            {
                faults.push(format!(
                    "seed {seed}: two are Safe with different saves {:?} {newest:?}",
                    now
                ));
            }
        }
    }
    let mut kinds: BTreeMapCount = Default::default();
    for f in &faults {
        *kinds
            .entry(
                f.split(": ")
                    .nth(1)
                    .unwrap_or("")
                    .chars()
                    .take(12)
                    .collect(),
            )
            .or_default() += 1;
    }
    for f in faults.iter().take(12) {
        println!("{f}");
    }
    println!("{kinds:?}");
    assert!(faults.is_empty(), "{} faults", faults.len());
}
type BTreeMapCount = std::collections::BTreeMap<String, u32>;
