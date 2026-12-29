//! The built program, asked over stdin like Backup and Restore does. Made-up folders only.
use harbor_saves::{
    api::*,
    places::{Os, Places},
    service::{Host, Service},
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{mpsc, Arc},
    time::Duration,
};

/// Longer than a game may take a break while it writes.
const STILL: Duration = Duration::from_millis(2300);
const LIST: &str = "Test Quest:\n  files:\n    \"<home>/TestQuest/Saves\":\n      tags: [save]\n  steam:\n    id: 100\n";

struct World(PathBuf);
impl World {
    fn new() -> Self {
        let name = format!(
            "pier-helper-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        );
        let dir = std::env::temp_dir().join(name.replace(['(', ')'], ""));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("home")).unwrap();
        fs::create_dir_all(dir.join("server")).unwrap();
        let world = Self(dir.canonicalize().unwrap());
        let manifest = "\"AppState\" { \"appid\" \"100\" \"name\" \"Test Quest\" \"StateFlags\" \"4\" \"installdir\" \"Test Quest\" }";
        let steam = world
            .home()
            .join("Library/Application Support/Steam/steamapps");
        write(&steam.join("appmanifest_100.acf"), manifest);
        fs::create_dir_all(steam.join("common/Test Quest")).unwrap();
        world
    }
    fn home(&self) -> PathBuf {
        self.0.join("home")
    }
    fn data(&self) -> PathBuf {
        self.0.join("app.harbor")
    }
    fn save(&self) -> PathBuf {
        self.home().join("TestQuest/Saves/a")
    }
}
impl Drop for World {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

struct Helper {
    child: Child,
    ask: Option<ChildStdin>,
    lines: mpsc::Receiver<Value>,
    number: u32,
    events: Vec<Value>,
}
impl Helper {
    fn start(world: &World) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_pier-saves-helper"))
            .args(["--home", world.home().to_str().unwrap()])
            .args(["--data", world.data().to_str().unwrap()])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let out = BufReader::new(child.stdout.take().unwrap());
        let (tell, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in out.lines() {
                // Every line is JSON, whatever happens.
                let _ = tell.send(serde_json::from_str(&line.unwrap()).unwrap());
            }
        });
        Self {
            ask: child.stdin.take(),
            child,
            lines,
            number: 0,
            events: Vec::new(),
        }
    }
    fn ready(world: &World) -> Self {
        let mut helper = Self::start(world);
        assert_eq!(helper.next()["event"], "ready");
        helper.ok("acceptList", json!({"text": LIST, "etag": "1"}));
        helper
    }
    fn next(&mut self) -> Value {
        self.lines.recv_timeout(Duration::from_secs(30)).unwrap()
    }
    fn send(&mut self, line: &str) {
        writeln!(self.ask.as_mut().unwrap(), "{line}").unwrap();
    }
    fn call(&mut self, call: &str, args: Value) -> Value {
        self.number += 1;
        let id = self.number;
        self.send(&json!({"id": id, "call": call, "args": args}).to_string());
        loop {
            let line = self.next();
            if line.get("event").is_some() {
                self.events.push(line);
            } else {
                assert_eq!(line["id"], id, "{line}");
                return line;
            }
        }
    }
    fn ok(&mut self, call: &str, args: Value) -> Value {
        if call == "backup" {
            std::thread::sleep(STILL);
        }
        let answer = self.call(call, args);
        assert!(answer.get("ok").is_some(), "{call}: {answer}");
        answer["ok"].clone()
    }
    fn error(&mut self, call: &str, args: Value) -> String {
        let answer = self.call(call, args);
        answer["error"]
            .as_str()
            .unwrap_or_else(|| panic!("{call}: {answer}"))
            .into()
    }
    fn game(&mut self) -> Value {
        self.ok("overview", json!({}))["games"][0].clone()
    }
}
impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Pier itself, as far as the engine is concerned.
struct Pier(PathBuf);
impl Host for Pier {
    fn places(&self) -> Places {
        Places::plain(Os::here(), &self.0, "tester")
    }
    fn device_name(&self) -> String {
        "Pier".into()
    }
    fn running(&self, _: &SaveGame) -> bool {
        false
    }
    fn retro(&self, _: &str) -> Option<PathBuf> {
        None
    }
    fn news(&self, _: SaveNews) {}
    fn work(&self, _: SaveWork) {}
}
fn pier(world: &World) -> Arc<Service> {
    Service::open(
        Box::new(Pier(world.home())),
        &world.data().join("games/save-backups"),
    )
    .unwrap()
}
fn who(id: &str, child: bool) -> SaveProfile {
    SaveProfile {
        id: id.into(),
        name: id.into(),
        child,
    }
}
fn quest() -> SaveGame {
    serde_json::from_value(json!({"id": "steam:100", "name": "Test Quest", "steamId": 100}))
        .unwrap()
}
fn target() -> Value {
    json!({"gameId": "steam:100"})
}

#[test]
fn saves_and_brings_back_without_pier() {
    let world = World::new();
    write(&world.save(), "old");
    let mut app = Helper::ready(&world);
    assert_eq!(app.game()["name"], "Test Quest");
    let first = app.ok("backup", json!({"gameId": "steam:100"}));
    assert!(first["id"].is_string());
    assert!(
        app.ok("backup", json!({"gameId": "steam:100"})).is_null(),
        "nothing changed"
    );
    write(&world.save(), "new");
    app.ok(
        "backup",
        json!({"gameId": "steam:100", "label": "Before the end"}),
    );
    let list = app.ok("list", json!({"target": target()}));
    assert_eq!(
        (list["total"].clone(), list["items"][0]["label"].clone()),
        (json!(2), json!("Before the end"))
    );
    let plan = app.ok("plan", json!({"target": target(), "backupId": first["id"]}));
    assert_eq!(plan["replaced"], 1);
    let done = app.ok("restore", json!({"token": plan["token"]}));
    assert_eq!(done["outcome"], "restored");
    assert_eq!(fs::read_to_string(world.save()).unwrap(), "old");
    assert_eq!(
        app.error("restore", json!({"token": plan["token"]})),
        "save_expired"
    );
    assert!(app.events.iter().any(|one| one["event"] == "progress"));
    // Copies go to a folder on the server by themselves.
    let server = world.0.join("server");
    app.ok("addPlace", json!({"path": server}));
    assert!(server.join("Pier game saves").is_dir());
}
#[test]
fn pier_and_the_helper_share_everything() {
    let world = World::new();
    write(&world.save(), "1");
    let pier = pier(&world);
    let (me, kid) = (who("me", false), who("kid", true));
    pier.accept_list(LIST, "1").unwrap();
    pier.set_library(&kid, vec![quest()]).unwrap();
    pier.set_library(&me, vec![quest()]).unwrap();
    write(&world.save(), "1");
    std::thread::sleep(STILL);
    let mut app = Helper::ready(&world);
    // Pier looks after the library, and the helper works for the grown-up.
    assert_eq!(app.ok("setLibrary", json!({"games": []}))["taken"], false);
    let made = app.ok("backup", json!({"gameId": "steam:100"}));
    let own = SaveTarget {
        game_id: Some("steam:100".into()),
        key: None,
        owner: None,
    };
    assert_eq!(
        pier.list(&me, &own, 0, 9, "").unwrap().items[0].id,
        made["id"]
    );
    assert!(
        pier.backup(&me, "steam:100", "", "").unwrap().is_none(),
        "one change, one backup"
    );
    app.ok(
        "setSettings",
        json!({"settings": {"automatic": false, "tidy": false}}),
    );
    assert!(!pier.overview(&me).settings.automatic);
    pier.set_settings(
        &me,
        SaveSettings {
            automatic: true,
            tidy: false,
        },
    )
    .unwrap();
    assert_eq!(app.ok("overview", json!({}))["settings"]["automatic"], true);

    // No way around a child's limits, also when the child's profile is the open one.
    for call in ["overview", "elsewhere"] {
        assert_eq!(app.error(call, json!({"profile": "kid"})), "save_child");
        assert_eq!(
            app.error(call, json!({"profile": "stranger"})),
            "unknown_profile"
        );
    }
    pier.set_library(&kid, vec![quest()]).unwrap();
    let args = json!({"gameId": "steam:100", "label": "mine"});
    assert_eq!(app.error("backup", args.clone()), "save_whose");
    assert_eq!(
        app.error("keepMine", json!({"gameId": "steam:100"})),
        "save_whose"
    );
    assert_eq!(pier.list(&kid, &own, 0, 9, "").unwrap().total, 0);
    assert_eq!(pier.list(&me, &own, 0, 9, "").unwrap().total, 1);
    // What was made while the child was there is not the grown-up's later either.
    write(&world.save(), "of the child");
    std::thread::sleep(STILL);
    pier.set_library(&me, vec![quest()]).unwrap();
    assert_eq!(app.error("backup", args.clone()), "save_whose");
    assert_eq!(pier.list(&me, &own, 0, 9, "").unwrap().total, 1);
    write(&world.save(), "mine again");
    assert_eq!(app.error("backup", args.clone()), "save_changed", "just now");
    std::thread::sleep(STILL);
    app.ok("backup", args);
    assert_eq!(pier.list(&me, &own, 0, 9, "").unwrap().total, 2);
    pier.set_library(&kid, vec![quest()]).unwrap();
    assert_eq!(
        pier.people().unwrap().1.as_deref(),
        Some("kid"),
        "the open profile stays"
    );
}
#[test]
fn only_a_child_here_means_no() {
    let world = World::new();
    pier(&world)
        .set_library(&who("kid", true), vec![quest()])
        .unwrap();
    let mut app = Helper::ready(&world);
    assert_eq!(app.error("overview", json!({})), "save_child");
    assert_eq!(app.ok("setLibrary", json!({"games": []}))["taken"], false);
}
#[test]
fn waits_for_the_other_app_and_says_so() {
    let world = World::new();
    write(&world.save(), "1");
    let mut app = Helper::ready(&world);
    let turn = world.data().join("games/save-backups/turn.lock");
    let file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(turn)
        .unwrap();
    file.lock().unwrap();
    assert_eq!(
        app.ok("busy", json!({})),
        json!({"here": false, "otherApp": true})
    );
    assert_eq!(
        app.error("backup", json!({"gameId": "steam:100"})),
        "save_busy"
    );
    drop(file);
    assert_eq!(app.ok("busy", json!({}))["otherApp"], false);
    app.ok("backup", json!({"gameId": "steam:100"}));
}
#[test]
fn a_newer_store_is_left_alone() {
    let world = World::new();
    let state = world.data().join("games/save-backups/state.json");
    write(&state, "{\"format\":2}");
    let mut app = Helper::start(&world);
    let line = app.next();
    assert_eq!(
        (line["event"].clone(), line["error"].clone()),
        (json!("failed"), json!("save_newer"))
    );
    assert_eq!(app.child.wait().unwrap().code(), Some(3));
    assert_eq!(fs::read_to_string(state).unwrap(), "{\"format\":2}");
}
#[test]
fn nonsense_is_refused_and_the_next_call_works() {
    let world = World::new();
    let mut app = Helper::ready(&world);
    for line in [
        "{",
        "[]",
        "{\"call\":\"overview\"}",
        "{\"id\":{},\"call\":\"overview\"}",
        "{\"id\":1,\"call\":\"overview\",\"run\":\"sh\"}",
    ] {
        app.send(line);
        loop {
            let answer = app.next();
            if answer.get("event").is_none() {
                assert_eq!(answer["error"], "bad_request", "{line}");
                break;
            }
        }
    }
    for (call, args, error) in [
        ("delete", json!({}), "unknown_call"),
        ("export", json!({}), "unknown_call"),
        ("backup", json!({}), "bad_request"),
        ("backup", json!({"gameId": "../../x"}), "save_record"),
        ("restore", json!({"token": "made-up"}), "save_expired"),
        ("addPlace", json!({"path": "relative"}), "save_folder"),
    ] {
        assert_eq!(app.error(call, args), error, "{call}");
    }
    assert_eq!(app.game()["gameId"], "steam:100");
}
#[test]
fn ends_when_the_app_is_gone() {
    let world = World::new();
    write(&world.save(), "1");
    let mut app = Helper::ready(&world);
    std::thread::sleep(STILL);
    app.send("{\"id\":\"last\",\"call\":\"backup\",\"args\":{\"gameId\":\"steam:100\"}}");
    app.ask = None;
    assert!(app.child.wait().unwrap().success());
    // The last request still got an answer: done or stopped.
    let answer = app.lines.iter().find(|line| line["id"] == "last").unwrap();
    assert!(
        answer.get("ok").is_some() || answer["error"] == "save_canceled",
        "{answer}"
    );
}
/// Three hundred files that are all "old" or all "new".
fn many(world: &World, text: &str) {
    for number in 0..300 {
        write(
            &world.home().join(format!("TestQuest/Saves/{number}")),
            text,
        );
    }
}
fn all_are(world: &World, text: &str) -> bool {
    let files = fs::read_dir(world.home().join("TestQuest/Saves")).unwrap();
    let files: Vec<_> = files
        .map(|file| fs::read_to_string(file.unwrap().path()).unwrap_or_default())
        .collect();
    files.len() == 300 && files.iter().all(|one| one == text)
}
/// A restore of "old" over "new" that has begun to change files.
fn halfway(world: &World) -> Helper {
    many(world, "old");
    let mut app = Helper::ready(world);
    let first = app.ok("backup", json!({"gameId": "steam:100"}));
    many(world, "new");
    app.ok("backup", json!({"gameId": "steam:100"}));
    let plan = app.ok("plan", json!({"target": target(), "backupId": first["id"]}));
    app.send(
        &json!({"id": "back", "call": "restore", "args": {"token": plan["token"]}}).to_string(),
    );
    let begun = std::time::Instant::now();
    // The first file with the old text means the exchange goes on.
    while all_are_new(world) && begun.elapsed() < Duration::from_secs(20) {}
    app
}
fn all_are_new(world: &World) -> bool {
    let files = (0..300).map(|n| world.home().join(format!("TestQuest/Saves/{n}")));
    files
        .into_iter()
        .all(|file| fs::read_to_string(file).is_ok_and(|text| text == "new"))
}
#[test]
fn killed_during_a_restore() {
    let world = World::new();
    let mut app = halfway(&world);
    app.child.kill().unwrap();
    app.child.wait().unwrap();
    println!(
        "cut off halfway: {}",
        !all_are(&world, "new") && !all_are(&world, "old")
    );
    // The next app to have its turn puts everything right, here Pier.
    let pier = pier(&world);
    pier.set_library(&who("me", false), vec![quest()]).unwrap();
    let _ = pier.backup(&who("me", false), "steam:100", "", "").unwrap();
    assert!(
        all_are(&world, "new") || all_are(&world, "old"),
        "never a mix"
    );
}
#[test]
fn the_app_goes_away_during_a_restore() {
    let world = World::new();
    let mut app = halfway(&world);
    app.ask = None;
    assert!(app.child.wait().unwrap().success());
    assert!(
        all_are(&world, "new") || all_are(&world, "old"),
        "never a mix"
    );
    let answer = app.lines.iter().find(|line| line["id"] == "back").unwrap();
    assert_eq!(
        answer.get("ok").is_some(),
        all_are(&world, "old"),
        "{answer}"
    );
}
#[test]
fn stops_a_restore_when_asked() {
    let world = World::new();
    let mut app = halfway(&world);
    app.send("{\"id\":\"stop\",\"call\":\"cancel\",\"args\":{\"id\":\"back\"}}");
    let answer = loop {
        let line = app.next();
        if line["id"] == "back" {
            break line;
        }
    };
    let stopped = answer["error"] == "save_canceled";
    assert!(stopped || answer.get("ok").is_some(), "{answer}");
    assert!(all_are(&world, if stopped { "new" } else { "old" }));
    app.ok("overview", json!({}));
}
#[test]
fn two_helpers_make_one_backup() {
    let world = World::new();
    write(&world.save(), "1");
    let (mut one, mut two) = (Helper::ready(&world), Helper::ready(&world));
    let line = "{\"id\":\"b\",\"call\":\"backup\",\"args\":{\"gameId\":\"steam:100\"}}";
    std::thread::sleep(STILL);
    one.send(line);
    two.send(line);
    for app in [&mut one, &mut two] {
        while app.next()["id"] != "b" {}
        assert_eq!(app.ok("list", json!({"target": target()}))["total"], 1);
    }
}
#[test]
fn the_server_goes_and_comes_back() {
    let world = World::new();
    let (server, away) = (world.0.join("server"), world.0.join("away"));
    write(&world.save(), "1");
    let mut app = Helper::ready(&world);
    app.ok("addPlace", json!({"path": server}));
    fs::rename(&server, &away).unwrap();
    app.ok("backup", json!({"gameId": "steam:100"}));
    assert!(!server.exists(), "a missing server is never made up");
    fs::rename(&away, &server).unwrap();
    let begun = std::time::Instant::now();
    loop {
        app.ok("retryPlaces", json!({}));
        let overview = app.ok("overview", json!({}));
        if overview["places"]
            .as_array()
            .unwrap()
            .iter()
            .all(|one| one["state"] == "ready")
        {
            break;
        }
        assert!(begun.elapsed() < Duration::from_secs(20), "{overview}");
        std::thread::sleep(Duration::from_millis(100));
    }
    // A new computer with the same server, and still no Pier: the save is found and comes back.
    let other = World(world.0.join("other"));
    fs::create_dir_all(other.home()).unwrap();
    let mut app = Helper::ready(&other);
    app.ok(
        "setLibrary",
        json!({"games": [{"id": "steam:100", "name": "Test Quest", "steamId": 100}]}),
    );
    app.ok("addPlace", json!({"path": server}));
    let list = app.ok("list", json!({"target": target()}));
    let (target, backup) = if list["total"] == 0 {
        let found = app.ok("elsewhere", json!({}));
        let found = json!({"key": found["games"][0]["key"], "owner": found["games"][0]["owner"]});
        let list = app.ok("list", json!({"target": found}));
        (found, list["items"][0]["id"].clone())
    } else {
        (target(), list["items"][0]["id"].clone())
    };
    let plan = app.ok("plan", json!({"target": target, "backupId": backup}));
    app.ok("restore", json!({"token": plan["token"]}));
    assert_eq!(fs::read_to_string(other.save()).unwrap(), "1");
}
#[test]
fn pier_comes_later_and_finds_the_backups() {
    let world = World::new();
    write(&world.save(), "1");
    let mut app = Helper::ready(&world);
    app.ok("backup", json!({"gameId": "steam:100"}));
    let pier = pier(&world);
    let me = who("me", false);
    pier.set_library(&me, vec![quest()]).unwrap();
    // From now on the helper works for Pier's person.
    pier.backup(&me, "steam:100", "Pier", "").unwrap();
    assert_eq!(
        app.ok("list", json!({"target": target()}))["items"][0]["label"],
        "Pier"
    );
    let found = pier.elsewhere(&me).unwrap();
    let earlier = found
        .games
        .iter()
        .find(|one| one.owner_name == "This computer")
        .unwrap();
    assert_eq!(earlier.backups, 1);
    // The helper lists them too, says whose they are, and puts them back.
    let found = app.ok("elsewhere", json!({}));
    let found = found["games"].as_array().unwrap();
    let earlier = found.iter().find(|one| one["own"] == false).unwrap();
    assert_eq!(
        (earlier["ownerIs"].clone(), earlier["gameId"].clone()),
        (json!("adult"), json!("steam:100"))
    );
    write(&world.save(), "2");
    let before = json!({"key": earlier["key"], "owner": earlier["owner"]});
    let list = app.ok("list", json!({"target": before}));
    let plan = app.ok(
        "plan",
        json!({"target": before, "backupId": list["items"][0]["id"]}),
    );
    app.ok("restore", json!({"token": plan["token"]}));
    assert_eq!(fs::read_to_string(world.save()).unwrap(), "1");
    // A game Pier's library lacks can't be backed up from here.
    assert_eq!(
        app.error("backup", json!({"gameId": "epic:1"})),
        "save_record"
    );
    // A child sees nothing of them.
    let kid = who("kid", true);
    pier.set_library(&kid, vec![quest()]).unwrap();
    assert!(pier.elsewhere(&kid).unwrap().games.is_empty());
}
#[test]
fn an_app_that_stops_reading_holds_nobody_up() {
    let world = World::new();
    write(&world.save(), "1");
    drop(Helper::ready(&world));
    let mut deaf = Command::new(env!("CARGO_BIN_EXE_pier-saves-helper"))
        .args(["--home", world.home().to_str().unwrap()])
        .args(["--data", world.data().to_str().unwrap()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut ask = deaf.stdin.take().unwrap();
    // More than a pipe holds, a few at a time.
    for round in 0..60 {
        for number in 0..12 {
            let id = format!("{round}-{number}-{}", "x".repeat(150));
            writeln!(ask, "{}", json!({"id": id, "call": "busy"})).unwrap();
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    for number in 0..5 {
        write(&world.save(), &format!("deaf {number}"));
        std::thread::sleep(STILL);
        let args = json!({"gameId": "steam:100"});
        writeln!(
            ask,
            "{}",
            json!({"id": number, "call": "backup", "args": args})
        )
        .unwrap();
        std::thread::sleep(Duration::from_millis(300));
    }
    let mut app = Helper::ready(&world);
    write(&world.save(), "2");
    std::thread::sleep(STILL);
    let made = app.call("backup", json!({"gameId": "steam:100"}));
    let total = app.call("list", json!({"target": target()}))["ok"]["total"].clone();
    drop(ask);
    let begun = std::time::Instant::now();
    let mut ended = false;
    while !ended && begun.elapsed() < Duration::from_secs(12) {
        ended = deaf.try_wait().unwrap().is_some();
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = deaf.kill();
    let _ = deaf.wait();
    assert!(made["ok"]["id"].is_string(), "{made}");
    assert!(
        total.as_u64().unwrap() >= 6,
        "its own backups went on: {total}"
    );
    assert!(ended, "it ends without a reader");
}
#[test]
fn only_a_child_later_means_no_too() {
    let world = World::new();
    write(&world.save(), "1");
    let mut app = Helper::ready(&world);
    app.ok("backup", json!({"gameId": "steam:100"}));
    pier(&world)
        .set_library(&who("kid", true), vec![quest()])
        .unwrap();
    for args in [
        json!({}),
        json!({"profile": "computer-owner"}),
        json!({"profile": "kid"}),
    ] {
        assert_eq!(app.error("overview", args.clone()), "save_child", "{args}");
    }
    assert_eq!(
        app.error("backup", json!({"gameId": "steam:100"})),
        "save_child"
    );
}
/// Pier opens its first profile while the helper reads a long Steam library.
#[test]
fn pier_coming_during_the_start_stays_the_open_one() {
    for wait in [5, 20, 40, 60, 80, 120, 160, 240] {
        let world = World::new();
        let steam = world
            .home()
            .join("Library/Application Support/Steam/steamapps");
        for id in 1000..3000 {
            let text = format!("\"AppState\" {{ \"appid\" \"{id}\" \"name\" \"G{id}\" \"StateFlags\" \"4\" \"installdir\" \"Test Quest\" }}");
            write(&steam.join(format!("appmanifest_{id}.acf")), &text);
        }
        let service = pier(&world);
        let mut app = Helper::start(&world);
        std::thread::sleep(Duration::from_millis(wait));
        service
            .set_library(&who("me", false), vec![quest()])
            .unwrap();
        assert_eq!(app.next()["event"], "ready");
        assert_eq!(
            service.people().unwrap().1.as_deref(),
            Some("me"),
            "after {wait} ms"
        );
    }
}

#[test]
fn says_whether_other_saves_are_a_childs() {
    let world = World::new();
    write(&world.save(), "kid");
    let (me, kid) = (who("me", false), who("kid", true));
    let server = world.0.join("server");
    let service = pier(&world);
    service.accept_list(LIST, "1").unwrap();
    service.set_library(&kid, vec![quest()]).unwrap();
    service.backup(&kid, "steam:100", "", "").unwrap().unwrap();
    service.set_library(&me, vec![quest()]).unwrap();
    let mut app = Helper::ready(&world);
    let found = app.ok("elsewhere", json!({}));
    assert_eq!(
        (
            found["games"][0]["ownerName"].clone(),
            found["games"][0]["ownerIs"].clone()
        ),
        (json!("kid"), json!("child"))
    );
    app.ok("addPlace", json!({"path": server}));
    let begun = std::time::Instant::now();
    while app.ok("overview", json!({}))["places"][0]["state"] != "ready" {
        assert!(begun.elapsed() < Duration::from_secs(20));
        std::thread::sleep(Duration::from_millis(100));
    }
    // On another computer nobody knows, and it says so.
    let other = World(world.0.join("other"));
    fs::create_dir_all(other.home()).unwrap();
    let mut app = Helper::ready(&other);
    app.ok("addPlace", json!({"path": server}));
    let begun = std::time::Instant::now();
    let found = loop {
        let found = app.ok("elsewhere", json!({}));
        if found["games"][0].is_object() || begun.elapsed() > Duration::from_secs(20) {
            break found["games"][0].clone();
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    assert_eq!(
        (found["ownerName"].clone(), found["ownerIs"].clone()),
        (json!("kid"), json!("unknown"))
    );
}
