//! Pier's game save backups for Backup and Restore: the same engine and the same folders. The app
//! starts this program and talks to it over stdin and stdout, one JSON object a line. It opens no
//! port, starts nothing, and takes no other paths than the engine does.
mod host;
mod out;
mod places;
#[path = "../../src-tauri/src/games/steam_paths.rs"]
mod steam_paths;
#[allow(dead_code)]
#[path = "../../src-tauri/src/games/steam_scan.rs"]
mod steam_scan;

use out::OUT;

use harbor_saves::{api::*, files, list, places::Os, service::Service};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, Read},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex, MutexGuard,
    },
    time::{Duration, Instant},
};

type Answer = Result<Value, &'static str>;
const PROTOCOL: u32 = 1;
const TICK: Duration = Duration::from_secs(5);
const STEAM_EVERY: Duration = Duration::from_secs(15 * 60);
/// The longest request is the list of save places; its text doubles at most in JSON.
const LINE_MAX: u64 = 2 * list::MAX_DOWNLOAD + 1_000_000;
const TASKS: usize = 16;
/// The profile of a computer without Pier.
const OWNER: &str = "computer-owner";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ask {
    id: Value,
    call: String,
    #[serde(default)]
    args: Value,
}
fn tell(line: Value) {
    OUT.answer(line);
}
/// News from before `ready` is left out: the app asks for everything after it anyway.
static READY: AtomicBool = AtomicBool::new(false);
fn tell_news(line: Value) {
    if READY.load(Ordering::SeqCst) {
        OUT.news(line);
    }
}
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|broken| broken.into_inner())
}
fn json<T: serde::Serialize>(value: T) -> Answer {
    serde_json::to_value(value).map_err(|_| "save_record")
}

struct Helper {
    engine: Arc<Service>,
    steam: Box<dyn Fn() -> Vec<SaveGame> + Send + Sync>,
    /// Requests that go on, by the name `cancel` knows.
    /// With whether it is a restore.
    tasks: Mutex<HashMap<String, bool>>,
    done: Condvar,
}
/// What a call can take. Every call reads only its own.
struct Args(Value);
impl Args {
    fn get<T: DeserializeOwned>(&self, name: &str) -> Result<T, &'static str> {
        T::deserialize(self.0.get(name).unwrap_or(&Value::Null)).map_err(|_| "bad_request")
    }
    fn or<T: DeserializeOwned + Default>(&self, name: &str) -> Result<T, &'static str> {
        Ok(self.get::<Option<T>>(name)?.unwrap_or_default())
    }
}
impl Helper {
    /// Who asks: never a child, and nobody Pier doesn't know.
    fn profile(&self, args: &Args) -> Result<SaveProfile, &'static str> {
        let (people, active) = self.engine.people()?;
        let mut people: Vec<_> = people.into_iter().map(|(person, _)| person).collect();
        // Once Pier is here with only children, the person from before Pier is no way around that.
        let mut others = people.iter().filter(|one| one.id != OWNER).peekable();
        if others.peek().is_some() && others.all(|one| one.child) {
            return Err("save_child");
        }
        if let Some(asked) = args.get::<Option<String>>("profile")? {
            let found = people.into_iter().find(|one| one.id == asked);
            let found = found.ok_or("unknown_profile")?;
            return if found.child {
                Err("save_child")
            } else {
                Ok(found)
            };
        }
        let nobody = people.is_empty();
        // Pier's own people come first; the one of this program is from before Pier.
        people.retain(|one| !one.child);
        people.sort_by_key(|one| (one.id == OWNER, active.as_ref() != Some(&one.id)));
        match people.into_iter().next() {
            Some(person) => Ok(person),
            None if nobody => Ok(owner()),
            None => Err("save_child"),
        }
    }
    /// Without Pier, the games of Steam and those the app names. With Pier, it looks after them.
    fn library(&self, named: Option<Vec<SaveGame>>) -> Result<bool, &'static str> {
        let (people, _) = self.engine.people()?;
        if people.iter().any(|(person, _)| person.id != OWNER) {
            return Ok(false);
        }
        let before = people.into_iter().next().map(|(_, games)| games);
        let steam = |game: &SaveGame| game.id.starts_with("steam:");
        let mut games = (self.steam)();
        let others = named.unwrap_or_else(|| {
            let before = before.clone().unwrap_or_default();
            before.into_iter().filter(|game| !steam(game)).collect()
        });
        for game in others {
            if !games.iter().any(|one| one.id == game.id) {
                games.push(game);
            }
        }
        if before.as_ref() != Some(&games) {
            // Pier may have come in the meantime.
            return self.engine.set_library_alone(&owner(), games);
        }
        Ok(true)
    }
    /// The engine's answer, and with every owner whether it is a child. The backups don't say, so
    /// only profiles of this computer are known; the person from before Pier is never a child.
    fn elsewhere(&self, me: &SaveProfile) -> Answer {
        let found = self.engine.elsewhere(me)?;
        let (people, _) = self.engine.people()?;
        let people = people.into_iter().map(|(person, _)| person);
        let known: HashMap<String, bool> = people
            .chain([owner()])
            .map(|one| (files::digest(one.id.as_bytes()), one.child))
            .collect();
        let mut answer = json(&found)?;
        for (index, game) in found.games.iter().enumerate() {
            answer["games"][index]["ownerIs"] = match known.get(&game.owner) {
                Some(true) => "child",
                Some(false) => "adult",
                None => "unknown",
            }
            .into();
        }
        Ok(answer)
    }
    fn answer(&self, call: &str, args: &Args, task: &str) -> Answer {
        let engine = &self.engine;
        match call {
            "profiles" => {
                let (people, active) = engine.people()?;
                let people: Vec<_> = people.into_iter().map(|(person, _)| person).collect();
                return Ok(json!({"profiles": people, "active": active}));
            }
            "busy" => {
                let here = lock(&self.tasks).keys().any(|one| one != task);
                return Ok(json!({"here": here, "otherApp": engine.other_is_busy()}));
            }
            "setLibrary" => {
                let taken = self.library(Some(args.get("games")?))?;
                return Ok(json!({"taken": taken}));
            }
            "listInfo" => {
                let (etag, checked) = engine.list_etag();
                return Ok(json!({"url": list::URL, "etag": etag, "checkedAt": checked}));
            }
            "acceptList" => {
                let text: Option<String> = args.get("text")?;
                return json(match text {
                    Some(text) => engine.accept_list(&text, &args.or::<String>("etag")?)?,
                    None => engine.keep_list()?,
                });
            }
            "retryPlaces" => return json(engine.retry_places()),
            _ => {}
        }
        let me = self.profile(args)?;
        let game = || args.get::<String>("gameId");
        let target = || args.get::<SaveTarget>("target");
        match call {
            "overview" => json(engine.overview(&me)),
            "setSettings" => json(engine.set_settings(&me, args.get("settings")?)?),
            "addPlace" => json(engine.add_place(&me, &args.get::<String>("path")?)?),
            "removePlace" => json(engine.remove_place(&me, &args.get::<String>("placeId")?)?),
            "chooseFolders" => {
                json(engine.choose_folders(&me, &game()?, &args.get::<Vec<String>>("paths")?)?)
            }
            "dismiss" => json(engine.dismiss(&me, &game()?)?),
            "setGame" => json(engine.set_game(&me, &game()?, args.get("on")?)?),
            "backup" => {
                let label = args.or::<String>("label")?;
                json(engine.backup_sure(&me, &game()?, &label, task)?)
            },
            "list" => {
                let limit = args.get::<Option<u32>>("limit")?.unwrap_or(100);
                json(engine.list(&me, &target()?, args.or("offset")?, limit, "")?)
            }
            "elsewhere" => self.elsewhere(&me),
            "plan" => {
                let choices: Vec<SaveFolderChoice> = args.or("choices")?;
                let backup: String = args.get("backupId")?;
                json(engine.plan(&me, &target()?, &backup, &choices, task, "")?)
            }
            "restore" => json(engine.restore(&me, &args.get::<String>("token")?, task)?),
            "keepMine" => json(engine.keep_mine(&me, &game()?, task)?),
            "check" => json(engine.check(&me, &target()?, task)?),
            _ => Err("unknown_call"),
        }
    }
    /// Answers on a thread of its own, so that `cancel` is heard while something goes on.
    fn hear(self: &Arc<Self>, line: &str) {
        let Ok(ask) = serde_json::from_str::<Ask>(line) else {
            return tell(json!({"id": null, "error": "bad_request"}));
        };
        let task = match &ask.id {
            Value::String(id) if !id.is_empty() && id.len() <= 200 => id.clone(),
            Value::Number(id) => id.to_string(),
            _ => return tell(json!({"id": null, "error": "bad_request"})),
        };
        let args = Args(ask.args);
        if ask.call == "cancel" {
            let answer = args.get::<Value>("id").map(|id| {
                let id = id.as_str().map_or_else(|| id.to_string(), String::from);
                self.engine.cancel(&id);
            });
            return tell(reply(&ask.id, answer.map(|()| Value::Null)));
        }
        {
            let mut tasks = lock(&self.tasks);
            if tasks.len() >= TASKS || tasks.contains_key(&task) {
                return tell(json!({"id": ask.id, "error": "bad_request"}));
            }
            tasks.insert(task.clone(), ask.call == "restore");
        }
        let helper = self.clone();
        std::thread::spawn(move || {
            let run = std::panic::AssertUnwindSafe(|| helper.answer(&ask.call, &args, &task));
            let answer = std::panic::catch_unwind(run).unwrap_or(Err("save_read"));
            lock(&helper.tasks).remove(&task);
            tell(reply(&ask.id, answer));
            helper.done.notify_all();
        });
    }
    /// The app is gone or wants an end: a restore still finishes or puts the old saves back.
    /// Anything else can be cut off, for a server that never answers.
    fn finish(&self) {
        let begun = Instant::now();
        let mut tasks = lock(&self.tasks);
        while tasks.values().any(|restore| *restore)
            || (!tasks.is_empty() && begun.elapsed() < LAST_TASKS)
        {
            tasks.keys().for_each(|task| self.engine.cancel(task));
            let wait = self.done.wait_timeout(tasks, Duration::from_millis(200));
            tasks = wait.unwrap_or_else(|e| e.into_inner()).0;
        }
    }
}
fn reply(id: &Value, answer: Answer) -> Value {
    match answer {
        Ok(value) => json!({"id": id, "ok": value}),
        Err(problem) => json!({"id": id, "error": problem}),
    }
}
fn owner() -> SaveProfile {
    SaveProfile {
        id: OWNER.into(),
        name: "This computer".into(),
        child: false,
    }
}
/// Where Pier keeps its things, and the home folder. For tests both can be made up, but only
/// together: a made-up home never meets the real backups.
fn folders() -> Result<(PathBuf, PathBuf, bool), &'static str> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let args: Vec<_> = args.iter().map(|arg| arg.to_str().unwrap_or("")).collect();
    match args[..] {
        [] => {}
        ["--home", home, "--data", data] => {
            let (home, data) = (PathBuf::from(home), PathBuf::from(data));
            let there = home.is_absolute() && home.is_dir() && data.is_absolute();
            return there.then_some((home, data, true)).ok_or("bad_folder");
        }
        _ => return Err("bad_arguments"),
    }
    let home = std::env::home_dir()
        .filter(|home| home.is_dir())
        .ok_or("save_folder")?;
    let data = match Os::here() {
        Os::Windows => {
            let places = places::places(&home);
            places.app_data.first().cloned().ok_or("save_folder")?
        }
        Os::Mac => home.join("Library/Application Support"),
        Os::Linux => home.join(".local/share"),
    };
    Ok((home, data.join("app.harbor"), false))
}
fn steam_games(root: Option<PathBuf>) -> Vec<SaveGame> {
    let apps = root
        .map(|root| steam_scan::scan(&root).apps)
        .unwrap_or_default();
    let games = apps.into_iter().map(|app| SaveGame {
        id: format!("steam:{}", app.app_id),
        name: app.name,
        steam_id: Some(app.app_id),
        executable: None,
        install_path: Some(app.install_path),
        prefix: None,
        rom_path: None,
        rom_system: None,
    });
    games.collect()
}
fn start() -> Result<Arc<Helper>, &'static str> {
    let (home, data, made_up) = folders()?;
    let computer = |tell| host::Computer {
        data: data.clone(),
        home: home.clone(),
        made_up,
        tell,
        programs: Mutex::default(),
    };
    let asked = computer(|_| ());
    let engine = Service::open(
        Box::new(computer(tell_news)),
        &data.join("games/save-backups"),
    )?;
    Ok(Arc::new(Helper {
        engine,
        steam: Box::new(move || steam_games(host::steam(&asked))),
        tasks: Mutex::default(),
        done: Condvar::new(),
    }))
}
/// How long the app gets to read the last lines, and other tasks than a restore to stop.
const LAST_LINES: Duration = Duration::from_secs(3);
const LAST_TASKS: Duration = Duration::from_secs(5);
fn main() {
    std::thread::spawn(|| OUT.write());
    let helper = match start() {
        Ok(helper) => helper,
        Err(problem) => {
            tell(json!({"event": "failed", "error": problem, "protocol": PROTOCOL}));
            OUT.empty(LAST_LINES);
            std::process::exit(if problem == "save_newer" { 3 } else { 1 });
        }
    };
    let _ = helper.library(None);
    tell(json!({"event": "ready", "protocol": PROTOCOL}));
    READY.store(true, Ordering::SeqCst);
    let clock = helper.clone();
    std::thread::spawn(move || {
        let mut looked = Instant::now();
        loop {
            let tick = std::panic::AssertUnwindSafe(|| {
                if looked.elapsed() > STEAM_EVERY {
                    looked = Instant::now();
                    let _ = clock.library(None);
                }
                clock.engine.tick();
            });
            if std::panic::catch_unwind(tick).is_err() {
                eprintln!("a round of save backups was cut off");
            }
            std::thread::sleep(TICK);
        }
    });
    let mut input = std::io::stdin().lock();
    loop {
        if !OUT.heard() {
            break;
        }
        let mut line = Vec::new();
        match input.by_ref().take(LINE_MAX).read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if line.last() != Some(&b'\n') && line.len() as u64 == LINE_MAX => {
                tell(json!({"id": null, "error": "bad_request"}));
                break;
            }
            Ok(_) => {}
        }
        match std::str::from_utf8(&line) {
            Ok(text) if text.trim().is_empty() => {}
            Ok(text) => helper.hear(text),
            Err(_) => tell(json!({"id": null, "error": "bad_request"})),
        }
    }
    helper.finish();
    OUT.empty(LAST_LINES);
    std::process::exit(0);
}
