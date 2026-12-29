//! A save belongs to the profile that was open when it was made. Two people, one game folder.
use super::*;

fn kid() -> SaveProfile {
    SaveProfile {
        child: true,
        ..who("kid")
    }
}
fn open(pc: &Pc, who: &SaveProfile) {
    pc.app.set_library(who, vec![quest()]).unwrap();
}
/// A grown-up with one backup, and a child who was here once.
fn family() -> (World, Pc) {
    let world = World::new();
    let pc = world.pc("one");
    open(&pc, &kid());
    open(&pc, &pc.me);
    pc.save("a.sav", "mine 1");
    pc.now("").unwrap();
    (world, pc)
}
fn everything(pc: &Pc, who: &SaveProfile) -> u32 {
    pc.app
        .list(who, &own("steam:100"), 0, 100, "")
        .unwrap()
        .total
}

#[test]
fn a_waiting_backup_does_not_take_the_next_profiles_save() {
    let (_world, pc) = family();
    pc.save("a.sav", "mine 22");
    pc.pass(60);
    assert_eq!(everything(&pc, &pc.me), 1, "two quiet minutes first");
    open(&pc, &kid());
    pc.save("a.sav", "of the child");
    pc.pass(3600);
    let mine = everything(&pc, &pc.me);
    assert_eq!((mine, everything(&pc, &kid())), (1, 1));
}
#[test]
fn a_change_seen_too_late_is_nobodys() {
    let (_world, pc) = family();
    open(&pc, &kid());
    pc.save("a.sav", "of the child");
    open(&pc, &pc.me);
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 1);
    assert_eq!(pc.status().problem, None);
    // The next one is this person's own again.
    pc.save("a.sav", "mine 333");
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 2);
}
#[test]
fn a_save_of_the_child_that_is_only_touched_later() {
    let (_world, pc) = family();
    open(&pc, &kid());
    pc.save("a.sav", "of the child");
    open(&pc, &pc.me);
    // Only the date of the last change is new, as after a note or a tag from Finder.
    let file = pc.saves().join("a.sav");
    let mode = fs::metadata(&file).unwrap().permissions();
    fs::set_permissions(&file, mode).unwrap();
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 1);
    pc.save("a.sav", "mine 333");
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 2);
}
#[test]
fn a_switch_during_the_copy_leaves_no_backup() {
    let (_world, pc) = family();
    pc.save("a.sav", "mine 22");
    let other = pc.again();
    *pc.fake.trick.lock().unwrap() = Some(Box::new(move || open(&other, &kid())));
    std::thread::sleep(Duration::from_millis(2300));
    let result = pc.app.backup_sure(&pc.me, "steam:100", "", "op");
    assert_eq!(result.err(), Some("save_whose"));
    assert_eq!(everything(&pc, &pc.me), 1);
}
#[test]
fn a_save_the_child_removed_is_not_gone_for_the_grown_up() {
    let (_world, pc) = family();
    pc.save("b.sav", "mine too");
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 2);
    open(&pc, &kid());
    fs::remove_file(pc.saves().join("b.sav")).unwrap();
    open(&pc, &pc.me);
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 2);
}
#[test]
fn own_saves_go_on_whoever_was_here_in_between() {
    let (_world, pc) = family();
    pc.save("a.sav", "mine 22");
    open(&pc, &kid());
    open(&pc, &pc.me);
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 2);
}
/// What the tests below change by hand: the times in the settings' own log.
fn settings(pc: &Pc) -> PathBuf {
    pc.app.data.clone()
}
fn once(pc: &Pc) -> crate::files::SaveResult<Option<SaveBackup>> {
    std::thread::sleep(Duration::from_millis(2300));
    pc.app.backup_sure(&pc.me, "steam:100", "", "op")
}
#[test]
fn the_save_of_a_child_whose_profile_is_gone_is_nobodys() {
    let (_world, pc) = family();
    open(&pc, &kid());
    pc.save("a.sav", "of the child");
    open(&pc, &pc.me);
    pc.app
        .change(|state| state.people.retain(|id, _| *id != kid().id))
        .unwrap();
    assert_eq!(once(&pc).err(), Some("save_whose"));
    pc.save("a.sav", "mine 333");
    assert!(once(&pc).unwrap().is_some());
}
#[test]
fn a_clock_set_back_while_the_child_plays() {
    let (_world, pc) = family();
    open(&pc, &kid());
    let hour = Duration::from_secs(1800);
    let ahead = std::time::SystemTime::now() + hour;
    let state = settings(&pc).join("state.json");
    let file = fs::File::options().append(true).open(&state).unwrap();
    file.set_modified(ahead).unwrap();
    pc.save("a.sav", "of the child");
    open(&pc, &pc.me);
    assert_eq!(once(&pc).err(), Some("save_whose"));
    pc.save("a.sav", "mine 333");
    assert!(once(&pc).unwrap().is_some());
}
#[test]
fn saving_in_place_goes_on_in_a_folder_older_than_the_log() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "mine 1");
    pc.save("s/b.sav", "mine 1");
    std::thread::sleep(Duration::from_millis(50));
    open(&pc, &kid());
    open(&pc, &pc.me);
    pc.now("").unwrap();
    for text in ["mine 22", "mine 333"] {
        fs::write(pc.saves().join("a.sav"), text).unwrap();
        fs::write(pc.saves().join("s/b.sav"), text).unwrap();
        assert!(once(&pc).unwrap().is_some(), "{text}");
    }
    // A child who only opened something and left nothing changes nothing either.
    open(&pc, &kid());
    pc.save("x", "x");
    fs::remove_file(pc.saves().join("x")).unwrap();
    open(&pc, &pc.me);
    fs::write(pc.saves().join("a.sav"), "mine 4444").unwrap();
    assert!(once(&pc).unwrap().is_some());
}
#[test]
fn folders_the_child_swapped_are_not_the_grown_ups_new_saves() {
    let (_world, pc) = family();
    pc.save("s1/x", "slot 1");
    pc.save("s2/x", "slot 2 of mine");
    pc.now("").unwrap();
    open(&pc, &kid());
    let at = |name: &str| pc.saves().join(name);
    fs::rename(at("s1"), at("t")).unwrap();
    fs::rename(at("s2"), at("s1")).unwrap();
    fs::rename(at("t"), at("s2")).unwrap();
    open(&pc, &pc.me);
    assert_eq!(once(&pc).err(), Some("save_whose"));
}
/// What an older version of a program that shares the backups writes: the settings, and nothing
/// about who was open.
fn opened_by_an_older_one(pc: &Pc, who: &SaveProfile) {
    let path = settings(pc).join("state.json");
    let mut state = crate::state::State::read(&path).unwrap();
    state.active = Some(who.id.clone());
    state.people.entry(who.id.clone()).or_default().child = who.child;
    state.save(&path).unwrap();
}
#[test]
fn beside_an_older_version_that_notes_nothing() {
    let (_world, pc) = family();
    opened_by_an_older_one(&pc, &kid());
    pc.save("a.sav", "of the child");
    opened_by_an_older_one(&pc, &pc.me);
    assert_eq!(once(&pc).err(), Some("save_whose"));
    assert_eq!(everything(&pc, &pc.me), 1, "the good one stays the last");
    pc.save("a.sav", "mine 333");
    assert!(once(&pc).unwrap().is_some(), "their own go on");
    // More changes than anybody saw: nobody's, and still nothing is lost.
    for who in [&kid(), &pc.me, &kid()] {
        opened_by_an_older_one(&pc, who);
    }
    pc.save("a.sav", "of the child again");
    for who in [&pc.me, &kid(), &pc.me] {
        opened_by_an_older_one(&pc, who);
    }
    assert_eq!(once(&pc).err(), Some("save_whose"));
    assert_eq!(everything(&pc, &pc.me), 2);
}
/// What the last backup brings back, by file.
fn last(pc: &Pc) -> Vec<(String, String)> {
    let id = pc.list().items[0].id.clone();
    let aside = pc.home.join("aside");
    let _ = fs::remove_dir_all(&aside);
    fs::rename(pc.saves(), &aside).unwrap();
    let plan = pc.plan(&id);
    let done = pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(format!("{:?}", done.outcome), "Restored");
    let mut all: Vec<(String, String)> = files::look(&pc.saves(), &Arc::default())
        .unwrap()
        .files
        .iter()
        .map(|file| (file.path.clone(), pc.load(&file.path)))
        .collect();
    all.sort();
    let _ = fs::remove_dir_all(pc.saves());
    fs::rename(&aside, pc.saves()).unwrap();
    all
}
fn texts(all: &[(&str, &str)]) -> Vec<(String, String)> {
    all.iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect()
}
/// Dad saves, the child does something, Dad opens his profile again. Then he plays once more.
fn after_the_child(pc: &Pc, child: impl Fn()) {
    open(pc, &kid());
    child();
    open(pc, &pc.me);
    let before = everything(pc, &pc.me);
    assert_eq!(once(pc).err(), Some("save_whose"), "he did not play since");
    assert_eq!(everything(pc, &pc.me), before);
    pc.save("a.sav", "mine 22");
    assert!(once(pc).unwrap().is_some(), "his own goes on");
    assert_eq!(pc.status().state, SaveState::Safe);
}
#[test]
fn a_slot_of_the_child_beside_the_grown_ups() {
    let (_world, pc) = family();
    after_the_child(&pc, || pc.save("slots/kid.sav", "of the child"));
    let want = [("a.sav", "mine 22"), ("slots/kid.sav", "of the child")];
    assert_eq!(last(&pc), texts(&want), "nothing is missing");
}
#[test]
fn the_clockwork_goes_on_beside_a_slot_of_the_child() {
    let (_world, pc) = family();
    open(&pc, &kid());
    pc.save("kid.sav", "of the child");
    open(&pc, &pc.me);
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 1);
    pc.save("a.sav", "mine 22");
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 2);
    pc.pass(7200);
    assert_eq!(everything(&pc, &pc.me), 2, "once is enough");
}
/// One world of several files: never a mix of old and new ones.
#[test]
fn a_world_both_play_in_stays_whole() {
    let (_world, pc) = family();
    pc.save("w/r1", "day 1");
    pc.save("w/r2", "day 1");
    pc.now("").unwrap();
    after_the_child(&pc, || {
        pc.save("w/r1", "day 2");
        pc.save("w/r3", "day 2");
    });
    let want = [
        ("a.sav", "mine 22"),
        ("w/r1", "day 2"),
        ("w/r2", "day 1"),
        ("w/r3", "day 2"),
    ];
    assert_eq!(last(&pc), texts(&want));
}
#[test]
fn what_the_child_overwrote_is_in_the_backup_before() {
    let (_world, pc) = family();
    pc.save("b.sav", "mine too");
    pc.now("").unwrap();
    let good = pc.list().items[0].id.clone();
    after_the_child(&pc, || pc.save("b.sav", "of the child"));
    let plan = pc.plan(&good);
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(pc.load("b.sav"), "mine too");
}
#[test]
fn a_copy_or_a_removed_file_of_the_child_stops_nothing() {
    let (_world, pc) = family();
    pc.save("s/b.sav", "mine too");
    pc.now("").unwrap();
    after_the_child(&pc, || {
        let (from, to) = (pc.saves().join("a.sav"), pc.saves().join("copy.sav"));
        let date = fs::metadata(&from).unwrap().modified().unwrap();
        fs::copy(&from, &to).unwrap();
        let file = fs::File::options().append(true).open(&to).unwrap();
        file.set_modified(date).unwrap();
        fs::remove_file(pc.saves().join("s/b.sav")).unwrap();
    });
}
#[test]
fn both_played_before_the_first_backup() {
    let world = World::new();
    let pc = world.pc("one");
    open(&pc, &pc.me);
    after_the_child(&pc, || pc.save("kid.sav", "of the child"));
}
#[test]
fn a_game_left_open_when_the_profile_changed_stays_the_childs() {
    let (_world, pc) = family();
    let wait = std::time::Duration::from_secs(3);
    pc.app.exit.store(wait.as_nanos() as u64, Ordering::Relaxed);
    let held = |pc: &Pc| assert_eq!(once(pc).err(), Some("save_whose"));
    pc.save("level.dat", "mine");
    pc.now("").unwrap();
    open(&pc, &kid());
    pc.save("kid.dat", "child");
    open(&pc, &pc.me);
    pc.save("level.dat", "of the child, on exit");
    held(&pc);
    std::thread::sleep(wait);
    held(&pc);
    pc.save("level.dat", "mine 2");
    assert!(once(&pc).unwrap().is_some());
    // The world was opened by the child, however long ago.
    open(&pc, &kid());
    pc.save("session.lock", "x");
    pc.save("kid.dat", "child 22");
    open(&pc, &pc.me);
    std::thread::sleep(wait);
    pc.save("level.dat", "of the child, on exit 2");
    held(&pc);
    // Opened by the grown-up: no save yet, then one.
    pc.save("session.lock", "yy");
    held(&pc);
    pc.save("level.dat", "mine 333");
    assert!(once(&pc).unwrap().is_some());
}

// --- when nobody can tell: a copy is made all the same, marked, and in nobody's name

/// The game's backups that are kept in nobody's name.
fn unsure(pc: &Pc) -> Vec<SaveBackup> {
    let found = pc.app.elsewhere(&pc.me).unwrap().games;
    let Some(one) = found.into_iter().find(|one| one.nobody) else {
        return Vec::new();
    };
    assert!(!one.own && one.owner_name == "Not sure whose", "{one:?}");
    let target = SaveTarget {
        game_id: None,
        key: Some(one.key),
        owner: Some(one.owner),
    };
    pc.app.list(&pc.me, &target, 0, 100, "").unwrap().items
}
/// Real time, for files that have to lie still.
fn rest(pc: &Pc) {
    std::thread::sleep(Duration::from_millis(2300));
    pc.tick();
    pc.fake.clock.fetch_add(20_000, Ordering::Relaxed);
    pc.tick();
}
/// Two grown-ups. The first one is there and has a backup.
fn couple() -> (World, Pc, SaveProfile) {
    let world = World::new();
    let pc = world.pc("one");
    pc.app.exit.store(600_000_000_000, Ordering::Relaxed);
    let other = who("other");
    open(&pc, &other);
    open(&pc, &pc.me);
    pc.save("a.sav", "me, day 1");
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 1);
    (world, pc, other)
}
#[test]
fn a_waiting_save_is_backed_up_when_the_profile_changes() {
    let (_world, pc, other) = couple();
    pc.save("a.sav", "me, day 2");
    // Closed from Pier a moment ago, or not even seen yet: both are there at the next beat.
    pc.app.game_ended(&pc.me.id, "steam:100");
    open(&pc, &other);
    rest(&pc);
    assert_eq!(everything(&pc, &pc.me), 2);
    let brought = pc.list().items[0].id.clone();
    pc.save("a.sav", "the other one plays on");
    pc.pass(3600);
    // The other one wrote every file of it: a backup of their own.
    assert_eq!((everything(&pc, &pc.me), everything(&pc, &other)), (2, 1));
    assert_eq!(unsure(&pc).len(), 0);
    pc.restore(&brought);
    assert_eq!(pc.load("a.sav"), "me, day 2");
}
#[test]
fn the_next_one_starts_the_game_at_once() {
    let (_world, pc, other) = couple();
    pc.save("a.sav", "me, day 2");
    open(&pc, &other);
    pc.fake.running.lock().unwrap().insert("steam:100".into());
    rest(&pc);
    assert_eq!(everything(&pc, &pc.me), 2, "nothing moved since");
    pc.save("a.sav", "the other one plays on");
    rest(&pc);
    assert_eq!((everything(&pc, &pc.me), unsure(&pc).len()), (2, 0));
    pc.fake.running.lock().unwrap().clear();
    rest(&pc);
    assert_eq!((everything(&pc, &pc.me), unsure(&pc).len()), (2, 1));
}
#[test]
fn a_change_of_profile_backs_up_nothing_twice_and_nothing_that_is_off() {
    let (_world, pc, other) = couple();
    open(&pc, &other);
    rest(&pc);
    assert_eq!((everything(&pc, &pc.me), unsure(&pc).len()), (1, 0));
    open(&pc, &pc.me);
    rest(&pc);
    pc.app.set_game(&pc.me, "steam:100", false).unwrap();
    pc.save("a.sav", "me, day 2");
    open(&pc, &other);
    rest(&pc);
    assert_eq!(everything(&pc, &pc.me), 1);
}
#[test]
fn old_saves_of_a_computer_for_two_get_a_first_backup() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "years old");
    std::thread::sleep(Duration::from_millis(50));
    open(&pc, &who("other"));
    open(&pc, &pc.me);
    pc.pass(7200);
    assert_eq!(
        (everything(&pc, &pc.me), everything(&pc, &who("other"))),
        (0, 0)
    );
    let kept = unsure(&pc);
    assert_eq!(kept.len(), 1);
    let status = pc.status();
    assert_eq!((status.state, status.backups), (SaveState::Changed, 0));
    assert_eq!(status.unsure.unwrap().copied_at, Some(kept[0].created_at));
    // Once is enough, also after a new start and for the other one.
    let pc = pc.again();
    open(&pc, &pc.me);
    pc.pass(7200);
    open(&pc, &who("other"));
    pc.pass(7200);
    assert_eq!(unsure(&pc).len(), 1);
    // It can be brought back, and then it is a grown-up's own.
    open(&pc, &pc.me);
    pc.save("a.sav", "broken");
    let one = pc.app.elsewhere(&pc.me).unwrap().games.remove(0);
    let target = SaveTarget {
        game_id: one.game_id,
        key: Some(one.key),
        owner: Some(one.owner),
    };
    let plan = pc
        .app
        .plan(&pc.me, &target, &kept[0].id, &[], "", "")
        .unwrap();
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(pc.load("a.sav"), "years old");
    assert_eq!(pc.status().unsure, None);
    // A child neither sees nor gets it.
    let of_kid = SaveTarget {
        game_id: None,
        ..target
    };
    assert_eq!(pc.app.elsewhere(&kid()).unwrap().games.len(), 0);
    assert_eq!(
        pc.app.list(&kid(), &of_kid, 0, 9, "").err(),
        Some("save_child")
    );
}
#[test]
fn every_short_turn_is_kept() {
    let (_world, pc, other) = couple();
    for turn in 1..6 {
        open(&pc, &other);
        pc.save("other.sav", &"o".repeat(turn));
        pc.pass(600);
        open(&pc, &pc.me);
        pc.save("me.sav", &"m".repeat(turn));
        pc.pass(600);
        assert_eq!(pc.status().problem, None);
        assert!(pc.status().unsure.unwrap().copied_at.is_some());
    }
    assert_eq!(everything(&pc, &pc.me) + everything(&pc, &other), 1);
    assert_eq!(unsure(&pc).len(), 10);
}
#[test]
fn a_childs_play_stays_out_of_the_grown_ups_backups_but_is_not_lost() {
    let (_world, pc) = family();
    pc.app.exit.store(600_000_000_000, Ordering::Relaxed);
    open(&pc, &kid());
    pc.save("a.sav", "of the child");
    open(&pc, &pc.me);
    pc.pass(3600);
    assert_eq!((everything(&pc, &pc.me), everything(&pc, &kid())), (1, 0));
    assert_eq!(unsure(&pc).len(), 1);
    // What is in the child's own backup already needs no second one.
    open(&pc, &kid());
    pc.save("a.sav", "of the child, day 2");
    pc.now("").unwrap();
    pc.app.backup(&kid(), "steam:100", "", "").unwrap();
    pc.save("a.sav", "of the child, day 3");
    pc.app.backup(&kid(), "steam:100", "", "").unwrap();
    open(&pc, &pc.me);
    pc.pass(3600);
    assert_eq!(unsure(&pc).len(), 1);
    assert_eq!(pc.status().unsure.unwrap().copied_at, None);
}
#[test]
fn unsure_copies_have_their_own_limit() {
    let (_world, pc, other) = couple();
    let mine = pc.list().items[0].id.clone();
    let mut first = None;
    for turn in 1..=12 {
        for (who, name) in [(&other, "other.sav"), (&pc.me, "me.sav")] {
            open(&pc, who);
            pc.save(name, &"x".repeat(turn));
            pc.pass(300);
        }
        first = first.or(unsure(&pc).last().map(|one| one.id.clone()));
    }
    let kept = unsure(&pc);
    assert_eq!(kept.len(), 20);
    assert_eq!(
        kept.last().map(|one| one.id.clone()),
        first,
        "the first one stays"
    );
    let latest = SaveTarget {
        game_id: Some("steam:100".into()),
        key: Some(pc.status().key),
        owner: pc
            .app
            .elsewhere(&pc.me)
            .unwrap()
            .games
            .into_iter()
            .find(|one| one.nobody)
            .map(|one| one.owner),
    };
    let plan = pc
        .app
        .plan(&pc.me, &latest, &kept[0].id, &[], "", "")
        .unwrap();
    assert_eq!(plan.changes, vec![], "the newest is what is here now");
    assert_eq!(pc.list().items.last().unwrap().id, mine);
}
#[test]
fn one_person_never_gets_such_a_copy() {
    let world = World::new();
    let pc = world.pc("one");
    pc.app.exit.store(600_000_000_000, Ordering::Relaxed);
    pc.save("a.sav", "years old");
    // Pier's name for the time before a profile is open.
    open(&pc, &who("default"));
    open(&pc, &pc.me);
    rest(&pc);
    pc.pass(3600);
    assert_eq!(everything(&pc, &pc.me), 1);
    for day in ["day 1.", "day 2.."] {
        pc.save("a.sav", day);
        pc.pass(3600);
    }
    assert_eq!((everything(&pc, &pc.me), unsure(&pc).len()), (3, 0));
    let written = fs::read_to_string(settings(&pc).join("state.json")).unwrap();
    assert!(!written.contains("unsure"));
}
#[test]
fn an_unsure_copy_on_the_server_says_so_to_every_version() {
    let (world, pc, other) = couple();
    pc.add_server(&world);
    open(&pc, &other);
    pc.save("other.sav", "o");
    pc.pass(600);
    pc.settle();
    assert_eq!(unsure(&pc).len(), 1);
    // An older one goes by the name beside the backups.
    let owners: Vec<String> = all(&world.server())
        .iter()
        .filter(|path| path.ends_with("owner.json"))
        .map(|path| read(path))
        .collect();
    assert!(
        owners.iter().any(|one| one.contains("Not sure whose")),
        "{owners:?}"
    );
    let second = world.pc("two");
    second.library(&[quest()]);
    second.add_server(&world);
    let kept = unsure(&second);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].device.name, "one");
}
