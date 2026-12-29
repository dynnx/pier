//! Two programs on one computer: `pc` and `pc.again()` use the same folder, like Pier and Backup
//! and Restore do.
use super::{
    attack::{records, vault},
    *,
};
use std::process::{Command, Stdio};

fn data(pc: &Pc) -> PathBuf {
    pc.fake.dir.join("pier/games/save-backups")
}
fn state_file(pc: &Pc) -> PathBuf {
    data(pc).join("state.json")
}
fn settings(automatic: bool) -> SaveSettings {
    SaveSettings {
        automatic,
        tidy: false,
    }
}
fn two_programs() -> (World, Pc, Pc) {
    let world = World::new();
    let pier = world.pc("one");
    pier.save("a", "1");
    pier.library(&[quest()]);
    let other = pier.again();
    other.tick();
    (world, pier, other)
}
fn try_now(pc: &Pc) -> Result<Option<SaveBackup>, &'static str> {
    pc.app.backup(&pc.me, "steam:100", "", "")
}

#[test]
fn one_program_at_a_time_saves_or_restores() {
    let (_world, pier, other) = two_programs();
    let old = pier.now("").unwrap();
    pier.save("a", "2");
    let turn = pier.app.turn().unwrap();
    assert_eq!(try_now(&other).unwrap_err(), "save_busy");
    let plan = other.plan(&old.id);
    let restored = other.app.restore(&other.me, &plan.token, "");
    assert_eq!(restored.unwrap_err(), "save_busy");
    let gone = other.app.delete(&other.me, &own("steam:100"), &old.id);
    assert_eq!(gone.unwrap_err(), "save_busy");
    // The program whose turn it is goes on, with several tasks.
    assert!(try_now(&pier).unwrap().is_some());
    drop(turn);
    other.save("a", "3");
    assert!(try_now(&other).unwrap().is_some());
    assert_eq!(pier.list().total, 3);
}
#[test]
fn a_waiting_program_gets_its_turn() {
    let (_world, pier, other) = two_programs();
    std::thread::scope(|threads| {
        let turn = pier.app.turn().unwrap();
        let waits = threads.spawn(|| try_now(&other));
        std::thread::sleep(Duration::from_millis(200));
        drop(turn);
        assert!(waits.join().unwrap().unwrap().is_some());
    });
}
/// The turn as another program holds it.
fn held(data: &Path) -> fs::File {
    let mut open = fs::OpenOptions::new();
    let open = open.create(true).truncate(false).write(true);
    let file = open.open(data.join("turn.lock")).unwrap();
    file.lock().unwrap();
    file
}
/// Not a test of its own: the other program of the next one.
#[test]
fn holds_the_turn_until_it_is_killed() {
    let Some(dir) = std::env::var_os("PIER_TEST_HOLD").map(PathBuf::from) else {
        return;
    };
    let _turn = held(&dir);
    write(&dir.join("held"), "");
    std::thread::sleep(Duration::from_secs(60));
}
#[test]
fn a_program_that_crashes_gives_its_turn_back() {
    let (_world, pier, _) = two_programs();
    let mut other = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "tests::share::holds_the_turn_until_it_is_killed"])
        .env("PIER_TEST_HOLD", data(&pier))
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let start = Instant::now();
    while !data(&pier).join("held").exists() {
        assert!(start.elapsed() < Duration::from_secs(30));
        std::thread::sleep(Duration::from_millis(10));
    }
    let busy = try_now(&pier);
    other.kill().unwrap();
    other.wait().unwrap();
    assert_eq!(busy.unwrap_err(), "save_busy");
    assert!(try_now(&pier).unwrap().is_some());
}
#[test]
fn a_restore_is_only_put_right_in_its_own_turn() {
    let (_world, pier, _) = two_programs();
    pier.save("b", "1");
    let old = pier.now("").unwrap();
    pier.save("a", "2");
    pier.save("b", "2");
    pier.now("").unwrap();
    let plan = pier.plan(&old.id);
    let watching = pier.again();
    swap::CUT.set(Some(1));
    let _ = pier.app.restore(&pier.me, &plan.token, "");
    swap::CUT.set(None);
    let journals = || {
        let dir = fs::read_dir(data(&pier).join("restore")).unwrap();
        let ends = |path: &Path| path.extension().is_some_and(|end| end == "json");
        dir.flatten().filter(|e| ends(&e.path())).count()
    };
    // As if that restore were still going on.
    let saves = || {
        let files = all(&pier.saves()).into_iter().filter(|path| path.is_file());
        files.map(|path| (read(&path), path)).collect::<Vec<_>>()
    };
    let turn = held(&data(&pier));
    let halfway = saves();
    assert_eq!(journals(), 1);
    let starting = pier.again();
    starting.tick();
    watching.tick();
    assert_eq!((journals(), saves()), (1, halfway));
    // It crashed: the program that is open puts it right, without a restart.
    drop(turn);
    watching.tick();
    assert_eq!(journals(), 0);
    assert_eq!((pier.load("a"), pier.load("b")), ("2".into(), "2".into()));
    assert_eq!(watching.status().problem, None);
}

#[test]
fn the_switch_is_one_switch() {
    let (_world, pier, other) = two_programs();
    pier.now("").unwrap();
    other.app.set_settings(&other.me, settings(false)).unwrap();
    assert!(!pier.app.overview(&pier.me).settings.automatic);
    pier.save("a", "2");
    pier.pass(1800);
    assert_eq!(pier.list().total, 1);
    // Another change here doesn't bring the old switch back.
    pier.app.dismiss(&pier.me, "steam:100").unwrap();
    assert!(!other.app.overview(&other.me).settings.automatic);
    pier.app.set_settings(&pier.me, settings(true)).unwrap();
    assert!(other.app.overview(&other.me).settings.automatic);
    other.pass(1800);
    assert_eq!(other.list().total, 2);
}
#[test]
fn picked_folders_and_servers_are_known_to_both() {
    let (world, pier, other) = two_programs();
    let news = pier.fake.news.load(Ordering::Relaxed);
    pier.now("").unwrap();
    let mine = pier.home.join("Elsewhere/Saves");
    write(&mine.join("s"), "mine");
    let picked = [mine.to_str().unwrap().to_string()];
    other
        .app
        .choose_folders(&other.me, "steam:100", &picked)
        .unwrap();
    other.app.set_game(&other.me, "steam:100", false).unwrap();
    pier.tick();
    assert_eq!(pier.status().state, SaveState::Off);
    assert!(pier.fake.news.load(Ordering::Relaxed) > news);
    pier.app.set_game(&pier.me, "steam:100", true).unwrap();
    pier.pass(1800);
    assert!(pier
        .status()
        .folders
        .iter()
        .any(|one| one.path.contains("Elsewhere")));

    let place = other.add_server(&world);
    pier.tick();
    pier.settle();
    assert_eq!(pier.place().id, place.id);
    pier.app.remove_place(&pier.me, &place.id).unwrap();
    other.tick();
    assert!(other.app.overview(&other.me).places.is_empty());
}
#[test]
fn one_change_gives_one_backup() {
    let (_world, pier, other) = two_programs();
    pier.now("").unwrap();
    for text in ["2", "3", "4"] {
        pier.save("a", text);
        // Both see the game close at once; the clock is the same one.
        for pc in [&pier, &other] {
            pc.app.game_ended("me", "steam:100");
        }
        for _ in 0..60 {
            pier.pass(5);
            other.tick();
        }
    }
    assert_eq!((pier.list().total, other.list().total), (4, 4));
    let states = [pier.status().state, other.status().state];
    assert_eq!(states, [SaveState::Safe, SaveState::Safe]);
    // And then it is quiet: they don't answer each other for ever.
    let before = fs::metadata(state_file(&pier)).unwrap().modified().unwrap();
    for _ in 0..500 {
        pier.pass(5);
        other.tick();
    }
    assert_eq!(
        fs::metadata(state_file(&pier)).unwrap().modified().unwrap(),
        before
    );
}
#[test]
fn damaged_settings_are_not_off_and_not_on() {
    for open in [true, false] {
        let (_world, pier, _) = two_programs();
        pier.now("").unwrap();
        pier.app.set_settings(&pier.me, settings(false)).unwrap();
        pier.app.dismiss(&pier.me, "steam:100").unwrap();
        let device = pier.app.device().id;
        write(&state_file(&pier), "{ half");
        let pc = if open { pier } else { pier.again() };
        pc.tick();
        let shown = pc.app.overview(&pc.me);
        assert!(!shown.settings.automatic, "the last good copy says off");
        assert_eq!(shown.notice.as_deref(), Some("save_settings"));
        assert_eq!(shown.device.id, device);
        assert_eq!(read(&data(&pc).join("state.broken.json")), "{ half");
        assert!(crate::state::State::read(&state_file(&pc)).is_ok());
        assert_eq!(pc.again().app.overview(&pc.me).notice, shown.notice);
        pc.app.set_settings(&pc.me, settings(true)).unwrap();
        assert_eq!(pc.app.overview(&pc.me).notice, None);
    }
}
#[test]
fn an_older_app_leaves_newer_settings_alone() {
    let (_world, pier, _) = two_programs();
    pier.now("").unwrap();
    let newer = r#"{"format":2,"games":"kept in another way"}"#;
    write(&state_file(&pier), newer);
    pier.save("a", "2");
    let records = || records(&vault(&pier)).len();
    let before = records();
    pier.pass(1800);
    assert_eq!(try_now(&pier).unwrap_err(), "save_newer");
    let set = pier.app.set_settings(&pier.me, settings(false));
    assert_eq!(set.unwrap_err(), "save_newer");
    let list = pier.app.list(&pier.me, &own("steam:100"), 0, 9, "");
    assert_eq!(list.unwrap_err(), "save_newer");
    let shown = pier.app.overview(&pier.me);
    assert_eq!(shown.notice.as_deref(), Some("save_newer"));
    assert!(shown.games.is_empty());
    let opened = Service::open(Box::new(Handle(pier.fake.clone())), &data(&pier));
    assert_eq!(opened.err(), Some("save_newer"));
    assert_eq!(
        (read(&state_file(&pier)), records()),
        (newer.into(), before)
    );
}
#[test]
fn unchanged_contents_never_make_a_new_backup() {
    // The history says that these saves come from another backup, again and again, and the dates
    // of the files change. This copy was backed up like this already.
    let (_world, pier, _) = two_programs();
    pier.now("").unwrap();
    pier.save("a", "2");
    pier.now("").unwrap();
    let game = "me\nsteam:100";
    let made = pier.app.game_state(game).made;
    pier.save("a", "3");
    let other = pier.now("").unwrap().id;
    for _ in 0..5 {
        pier.app
            .change(|state| {
                let game = state.games.get_mut(game).unwrap();
                (game.head, game.seen) = (Some(other.clone()), None);
                game.made = made.clone();
            })
            .unwrap();
        pier.save("a", "2");
        pier.pass(1800);
        assert_eq!(records(&vault(&pier)).len(), 3);
    }
}
