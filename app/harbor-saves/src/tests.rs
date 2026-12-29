//! Whole stories on made-up computers: folders in the temp folder, a clock that is turned by hand.
use crate::{
    api::*,
    files,
    places::{Os, Places},
    service::{Host, Service, LOW_SPACE},
    swap,
    vault::{Vault, FOLDER},
};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

/// Uses rights and disk images of the Mac.
#[cfg(target_os = "macos")]
mod attack;
mod github;
mod share;
mod whose;

const LIST: &str = r#"
Test Quest:
  files:
    "<winAppData>/TestQuest/Saves":
      tags: [save]
  steam:
    id: 100
Cosy Farm:
  files:
    "<winAppData>/CosyFarm/Saves":
      tags: [save]
      when:
        - os: windows
    "<home>/.config/CosyFarm/Saves":
      tags: [save]
      when:
        - os: mac
  steam:
    id: 413150
Other Farm:
  files:
    "<winAppData>/OtherFarm":
      tags: [save]
      when:
        - os: windows
    "<home>/Library/Application Support/OtherFarm":
      tags: [save]
      when:
        - os: mac
  steam:
    id: 200
Loose:
  files:
    "<winDocuments>/LooseGame/Loose*.sav":
      tags: [save]
  steam:
    id: 300
Single:
  files:
    "<winDocuments>/Single.sav":
      tags: [save]
  steam:
    id: 301
Key Only:
  registry:
    HKEY_CURRENT_USER/Software/KeyOnly:
      tags: [save]
  steam:
    id: 400
Cloudy:
  files:
    "<root>/userdata/<storeUserId>/500/remote":
      tags: [save]
  steam:
    id: 500
"#;

struct Fake {
    dir: PathBuf,
    places: Mutex<Places>,
    clock: AtomicU64,
    now: AtomicU64,
    free: AtomicU64,
    running: Mutex<HashSet<String>>,
    /// Runs once when the engine asks whether a game runs.
    trick: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    news: AtomicU64,
    web: Mutex<Option<Arc<github::Hub>>>,
}
struct Handle(Arc<Fake>);
impl Host for Handle {
    fn places(&self) -> Places {
        self.0.places.lock().unwrap().clone()
    }
    fn device_name(&self) -> String {
        self.0
            .dir
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }
    fn running(&self, game: &SaveGame) -> bool {
        self.0.running.lock().unwrap().contains(&game.id)
    }
    fn retro(&self, profile: &str) -> Option<PathBuf> {
        Some(
            self.0
                .dir
                .join("pier/games/retro-saves")
                .join(files::digest(profile.as_bytes())),
        )
    }
    fn web(&self) -> Option<Arc<dyn crate::github::Web>> {
        let web = self.0.web.lock().unwrap().clone()?;
        Some(web)
    }
    fn news(&self, _: SaveNews) {
        self.0.news.fetch_add(1, Ordering::Relaxed);
    }
    fn work(&self, work: SaveWork) {
        if work.phase == SavePhase::Checking {
            if let Some(trick) = self.0.trick.lock().unwrap().take() {
                trick();
            }
        }
    }
    fn now(&self) -> u64 {
        self.0.now.load(Ordering::Relaxed)
    }
    fn clock(&self) -> u64 {
        self.0.clock.load(Ordering::Relaxed)
    }
    fn free(&self, _: &Path) -> Option<u64> {
        Some(self.0.free.load(Ordering::Relaxed))
    }
}
/// Everything goes away with the test.
struct World(PathBuf);
impl World {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("pier-saves-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        fs::create_dir(dir.join("server")).unwrap();
        Self(dir.canonicalize().unwrap())
    }
    fn server(&self) -> PathBuf {
        self.0.join("server")
    }
    fn pc(&self, name: &str) -> Pc {
        self.pc_with(name, Os::Windows)
    }
    fn pc_with(&self, name: &str, os: Os) -> Pc {
        let dir = self.0.join(name);
        let home = dir.join("users").join(name);
        for part in [
            "AppData/Roaming",
            "AppData/Local",
            "AppData/LocalLow",
            "Documents",
        ] {
            fs::create_dir_all(home.join(part)).unwrap();
        }
        let fake = Arc::new(Fake {
            places: Mutex::new(Places::plain(os, &home, name)),
            dir,
            clock: AtomicU64::new(1000),
            now: AtomicU64::new(1_800_000_000_000),
            free: AtomicU64::new(LOW_SPACE * 10),
            running: Mutex::default(),
            trick: Mutex::default(),
            news: AtomicU64::new(0),
            web: Mutex::default(),
        });
        Pc::start(fake, home)
    }
}
impl Drop for World {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
struct Pc {
    fake: Arc<Fake>,
    home: PathBuf,
    app: Arc<Service>,
    me: SaveProfile,
}
fn who(id: &str) -> SaveProfile {
    SaveProfile {
        id: id.into(),
        name: format!("Name of {id}"),
        child: false,
    }
}
fn game(id: &str, name: &str, steam: Option<u32>) -> SaveGame {
    SaveGame {
        id: id.into(),
        name: name.into(),
        steam_id: steam,
        executable: None,
        install_path: None,
        prefix: None,
        rom_path: None,
        rom_system: None,
    }
}
fn quest() -> SaveGame {
    game("steam:100", "Test Quest", Some(100))
}
fn own(id: &str) -> SaveTarget {
    SaveTarget {
        game_id: Some(id.into()),
        key: None,
        owner: None,
    }
}
fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}
fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|_| "-".into())
}
impl Pc {
    fn start(fake: Arc<Fake>, home: PathBuf) -> Self {
        let app = Service::open(
            Box::new(Handle(fake.clone())),
            &fake.dir.join("pier/games/save-backups"),
        )
        .unwrap();
        if app.list_etag().1 == 0 {
            app.accept_list(LIST, "\"1\"").unwrap();
        }
        Self {
            fake,
            home,
            app,
            me: who("me"),
        }
    }
    /// Closes the app and opens it again.
    fn again(&self) -> Self {
        Self {
            me: self.me.clone(),
            ..Self::start(self.fake.clone(), self.home.clone())
        }
    }
    fn library(&self, games: &[SaveGame]) {
        self.app.set_library(&self.me, games.to_vec()).unwrap();
        self.tick();
    }
    fn tick(&self) {
        self.app.tick();
        while self.app.busy_work() {
            std::thread::sleep(Duration::from_micros(200));
        }
    }
    fn pass(&self, seconds: u64) {
        self.fake.now.fetch_add(seconds * 1000, Ordering::Relaxed);
        for _ in 0..seconds.div_ceil(5) {
            self.fake.clock.fetch_add(5000, Ordering::Relaxed);
            self.tick();
        }
    }
    fn saves(&self) -> PathBuf {
        self.home.join("AppData/Roaming/TestQuest/Saves")
    }
    fn save(&self, name: &str, text: &str) {
        write(&self.saves().join(name), text);
    }
    fn load(&self, name: &str) -> String {
        read(&self.saves().join(name))
    }
    fn now(&self, label: &str) -> Option<SaveBackup> {
        self.fake.now.fetch_add(1000, Ordering::Relaxed);
        self.app.backup(&self.me, "steam:100", label, "").unwrap()
    }
    fn status(&self) -> SaveGameStatus {
        self.status_of("steam:100")
    }
    fn status_of(&self, id: &str) -> SaveGameStatus {
        let all = self.app.overview(&self.me).games;
        all.into_iter().find(|one| one.game_id == id).unwrap()
    }
    fn list(&self) -> SaveBackupPage {
        self.app
            .list(&self.me, &own("steam:100"), 0, 100, "")
            .unwrap()
    }
    fn plan(&self, id: &str) -> SavePlan {
        self.app
            .plan(&self.me, &own("steam:100"), id, &[], "", "")
            .unwrap()
    }
    fn restore(&self, id: &str) -> SaveReceipt {
        let plan = self.plan(id);
        assert!(!plan.token.is_empty(), "{plan:?}");
        self.app.restore(&self.me, &plan.token, "").unwrap()
    }
    fn add_server(&self, world: &World) -> SavePlace {
        let place = self
            .app
            .add_place(&self.me, world.server().to_str().unwrap())
            .unwrap();
        self.settle();
        place
    }
    fn place(&self) -> SavePlace {
        self.app.overview(&self.me).places.remove(0)
    }
    /// Until the visits are over and nothing changes any more.
    fn settle(&self) {
        self.app.retry_places();
        let start = Instant::now();
        while self.app.busy_places() {
            assert!(
                start.elapsed() < Duration::from_secs(20),
                "a visit never ended"
            );
            std::thread::sleep(Duration::from_millis(5));
            self.app
                .visit_places(self.fake.clock.load(Ordering::Relaxed));
        }
    }
}

// --- automatic backups

#[test]
fn backs_up_by_itself_after_the_game_closed() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    assert_eq!(pc.status().state, SaveState::Changed);
    pc.fake.running.lock().unwrap().insert("steam:100".into());
    pc.app.game_ended("me", "steam:100");
    pc.pass(60);
    assert_eq!(pc.status().backups, 0, "never while it runs");
    pc.fake.running.lock().unwrap().clear();
    pc.pass(40);
    let status = pc.status();
    assert_eq!((status.state, status.backups), (SaveState::Safe, 1));
    assert_eq!(pc.list().items[0].kind, SaveKind::Automatic);
    assert!(pc.list().items[0].current);
    // Nothing new: no second backup, whatever happens.
    pc.app.game_ended("me", "steam:100");
    pc.pass(3600);
    assert_eq!(pc.status().backups, 1);
}
#[test]
fn waits_while_the_files_still_change() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    pc.app.game_ended("me", "steam:100");
    for round in 0..10 {
        pc.save("a.sav", &"x".repeat(round + 2));
        pc.pass(10);
    }
    assert_eq!(pc.status().backups, 0);
    pc.pass(30);
    assert_eq!(pc.status().backups, 1);
}
#[test]
fn notices_games_started_outside_pier() {
    let world = World::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    assert_eq!(pc.status().state, SaveState::NoSavesYet);
    pc.pass(300);
    pc.save("a.sav", "1");
    pc.pass(660);
    assert_eq!(pc.status().state, SaveState::Changed);
    assert_eq!(pc.status().backups, 0, "two quiet minutes first");
    pc.pass(120);
    assert_eq!(pc.status().backups, 1);
}
#[test]
fn off_means_off() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    pc.app.set_game(&pc.me, "steam:100", false).unwrap();
    pc.pass(3600);
    assert_eq!(
        (pc.status().state, pc.status().backups),
        (SaveState::Off, 0)
    );
    pc.app.set_game(&pc.me, "steam:100", true).unwrap();
    let settings = SaveSettings {
        automatic: false,
        tidy: false,
    };
    pc.app.set_settings(&pc.me, settings).unwrap();
    pc.app.game_ended("me", "steam:100");
    pc.pass(3600);
    assert_eq!(
        (pc.status().state, pc.status().backups),
        (SaveState::Changed, 0)
    );
    assert!(pc.now("").is_some(), "by hand it still works");
}
#[test]
fn a_file_that_changes_while_it_is_read_is_no_backup() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    let path = pc.saves().join("a.sav");
    *pc.fake.trick.lock().unwrap() = Some(Box::new(move || fs::write(path, "22").unwrap()));
    let result = pc.app.backup(&pc.me, "steam:100", "", "op");
    assert_eq!(result.unwrap_err(), "save_changed");
    assert_eq!(pc.status().backups, 0);
}
#[test]
fn a_nearly_full_disk_stops_the_automatic_ones_and_says_so() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.fake.free.store(LOW_SPACE - 1, Ordering::Relaxed);
    pc.library(&[quest()]);
    pc.pass(600);
    assert_eq!(pc.status().backups, 0);
    assert!(pc.app.overview(&pc.me).low_space);
    pc.fake.free.store(LOW_SPACE * 2, Ordering::Relaxed);
    pc.pass(20 * 60);
    assert_eq!(pc.status().backups, 1);
    assert!(!pc.app.overview(&pc.me).low_space);
}
#[test]
fn keeps_everything_once() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("big.sav", &"b".repeat(100_000));
    pc.library(&[quest()]);
    for round in 0..40 {
        pc.save("small.sav", &round.to_string());
        assert!(pc.now("").is_some());
    }
    assert_eq!(pc.list().total, 40);
    pc.app.clean_now();
    pc.tick();
    let used = pc.app.overview(&pc.me).used_bytes.unwrap();
    assert!((100_000..150_000).contains(&used), "{used}");
    let page = pc.app.list(&pc.me, &own("steam:100"), 38, 100, "").unwrap();
    assert_eq!((page.items.len(), page.total), (2, 40));
}
#[test]
fn a_label_makes_a_backup_of_unchanged_saves() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    assert!(pc.now("").is_some() && pc.now("").is_none());
    assert_eq!(pc.now("Before the boss").unwrap().label, "Before the boss");
}

// --- finding

#[test]
fn asks_when_it_is_not_sure() {
    let world = World::new();
    let pc = world.pc("one");
    let mut unknown = game("local:1", "Strange Little Game", None);
    unknown.executable = Some(
        pc.fake
            .dir
            .join("Games/Strange/game.exe")
            .to_str()
            .unwrap()
            .into(),
    );
    write(
        &pc.home
            .join("AppData/LocalLow/Some Studio/Strange Little Game/s.dat"),
        "1",
    );
    pc.library(&[unknown, game("steam:400", "Key Only", Some(400))]);
    pc.pass(3600);
    let status = pc.status_of("local:1");
    assert_eq!((status.state, status.backups), (SaveState::Ask, 0));
    let folder = status.suggestions[0].path.clone();
    assert!(folder.ends_with("Strange Little Game"));
    assert_eq!(pc.status_of("steam:400").state, SaveState::Registry);
    pc.app.dismiss(&pc.me, "local:1").unwrap();
    assert_eq!(pc.status_of("local:1").state, SaveState::NotFound);
    for (path, problem) in [
        (pc.home.join("Documents"), "save_folder_broad"),
        (pc.home.clone(), "save_folder_broad"),
        (pc.fake.dir.join("pier/games/save-backups"), "save_nested"),
        (pc.home.join("nowhere"), "save_folder"),
    ] {
        let path = path.to_str().unwrap().to_string();
        let result = pc.app.choose_folders(&pc.me, "local:1", &[path]);
        assert_eq!(result.unwrap_err(), problem);
    }
    let status = pc.app.choose_folders(&pc.me, "local:1", &[folder]).unwrap();
    assert_eq!(status.state, SaveState::Changed);
    pc.pass(60);
    assert_eq!(pc.status_of("local:1").state, SaveState::Safe);
    assert_eq!(pc.status_of("local:1").key, "name:strangelittlegame");
}
#[test]
fn two_documents_folders_with_saves_in_both_are_a_question() {
    let world = World::new();
    let pc = world.pc("one");
    let cloud = pc.home.join("OneDrive/Documents");
    fs::create_dir_all(&cloud).unwrap();
    pc.fake
        .places
        .lock()
        .unwrap()
        .documents
        .insert(0, cloud.clone());
    write(&pc.home.join("Documents/LooseGame/Loose1.sav"), "old");
    write(&pc.home.join("Documents/LooseGame/letter.txt"), "private");
    pc.library(&[game("g", "Loose", Some(300))]);
    assert_eq!(pc.status_of("g").state, SaveState::Changed);
    write(&cloud.join("LooseGame/Loose1.sav"), "new");
    pc.pass(16 * 60);
    assert_eq!(pc.status_of("g").state, SaveState::Ask);
}
#[test]
fn a_file_with_a_full_name_in_a_shared_folder_is_fine() {
    let world = World::new();
    let pc = world.pc("one");
    let docs = pc.home.join("Documents");
    write(&docs.join("Single.sav"), "one");
    write(&docs.join("letter.txt"), "private");
    pc.library(&[game("g", "Single", Some(301))]);
    let first = pc.app.backup(&pc.me, "g", "", "").unwrap().unwrap();
    assert_eq!(first.files, 1);
    fs::remove_file(docs.join("Single.sav")).unwrap();
    let plan = pc
        .app
        .plan(&pc.me, &own("g"), &first.id, &[], "", "")
        .unwrap();
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(read(&docs.join("Single.sav")), "one");
    assert_eq!(read(&docs.join("letter.txt")), "private");
}
#[test]
fn a_pattern_takes_only_the_saves() {
    let world = World::new();
    let pc = world.pc("one");
    let docs = pc.home.join("Documents/LooseGame");
    write(&docs.join("Loose1.sav"), "one");
    write(&docs.join("letter.txt"), "private");
    pc.library(&[game("g", "Loose", Some(300))]);
    let first = pc.app.backup(&pc.me, "g", "", "").unwrap().unwrap();
    assert_eq!(first.files, 1);
    write(&docs.join("Loose1.sav"), "two!");
    write(&docs.join("Loose2.sav"), "more");
    let plan = pc
        .app
        .plan(&pc.me, &own("g"), &first.id, &[], "", "")
        .unwrap();
    assert_eq!((plan.replaced, plan.removed, plan.added), (1, 1, 0));
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(read(&docs.join("Loose1.sav")), "one");
    assert_eq!(read(&docs.join("Loose2.sav")), "-");
    assert_eq!(read(&docs.join("letter.txt")), "private");
}
#[test]
fn a_link_in_the_saves_stops_the_backup() {
    #[cfg(unix)]
    {
        let world = World::new();
        let pc = world.pc("one");
        pc.save("a.sav", "1");
        write(&world.0.join("secret"), "secret");
        std::os::unix::fs::symlink(world.0.join("secret"), pc.saves().join("b.sav")).unwrap();
        pc.library(&[quest()]);
        assert_eq!(
            pc.app.backup(&pc.me, "steam:100", "", "").unwrap_err(),
            "save_links"
        );
        pc.pass(600);
        let status = pc.status();
        assert_eq!(
            (status.state, status.problem.as_deref()),
            (SaveState::Problem, Some("save_links"))
        );
    }
}

// --- going back

#[test]
fn goes_back_and_can_undo_it() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "old");
    pc.save("deep/b.sav", "same");
    pc.save("gone.sav", "gone later");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    fs::remove_file(pc.saves().join("gone.sav")).unwrap();
    pc.save("a.sav", "newer");
    pc.save("extra/c.sav", "extra");
    let plan = pc.plan(&old.id);
    assert_eq!(
        (plan.unchanged, plan.added, plan.replaced, plan.removed),
        (1, 1, 1, 1)
    );
    assert_eq!(pc.load("a.sav"), "newer", "a plan changes nothing");
    let receipt = pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(receipt.outcome, SaveOutcome::Restored);
    assert_eq!(
        (pc.load("a.sav"), pc.load("gone.sav")),
        ("old".into(), "gone later".into())
    );
    assert!(!pc.saves().join("extra").exists());
    assert_eq!(pc.status().state, SaveState::Safe);
    // Used once.
    assert_eq!(
        pc.app.restore(&pc.me, &plan.token, "").unwrap_err(),
        "save_expired"
    );
    let undo = receipt.undo.unwrap();
    assert_eq!(pc.status().undo, Some(undo.clone()));
    assert_eq!(pc.list().items[0].kind, SaveKind::BeforeRestore);
    pc.restore(&undo);
    assert_eq!(
        (pc.load("a.sav"), pc.load("extra/c.sav")),
        ("newer".into(), "extra".into())
    );
    assert_eq!(pc.load("gone.sav"), "-");
    // No litter, and no backup of its own making.
    let names: Vec<_> = fs::read_dir(pc.saves())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names.len(), 3, "{names:?}");
    let count = pc.status().backups;
    pc.pass(3600);
    assert_eq!(pc.status().backups, count);
}
#[test]
fn keeps_the_dates_of_the_files() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "old");
    let at = std::time::UNIX_EPOCH + Duration::from_secs(1_600_000_000);
    fs::File::options()
        .append(true)
        .open(pc.saves().join("a.sav"))
        .unwrap()
        .set_modified(at)
        .unwrap();
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a.sav", "newer");
    pc.restore(&old.id);
    assert_eq!(
        fs::metadata(pc.saves().join("a.sav"))
            .unwrap()
            .modified()
            .unwrap(),
        at
    );
}
#[test]
fn never_restores_under_a_running_game_or_over_unseen_saves() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a.sav", "newer");
    let plan = pc.plan(&old.id);
    pc.fake.running.lock().unwrap().insert("steam:100".into());
    assert_eq!(
        pc.app.restore(&pc.me, &plan.token, "").unwrap_err(),
        "save_running"
    );
    pc.fake.running.lock().unwrap().clear();
    let plan = pc.plan(&old.id);
    pc.save("a.sav", "newest of all");
    assert_eq!(
        pc.app.restore(&pc.me, &plan.token, "").unwrap_err(),
        "save_changed"
    );
    let plan = pc.plan(&old.id);
    pc.fake.clock.fetch_add(11 * 60_000, Ordering::Relaxed);
    assert_eq!(
        pc.app.restore(&pc.me, &plan.token, "").unwrap_err(),
        "save_expired"
    );
    let plan = pc.plan(&old.id);
    pc.fake.free.store(10, Ordering::Relaxed);
    assert_eq!(
        pc.app.restore(&pc.me, &plan.token, "").unwrap_err(),
        "save_space"
    );
    assert_eq!(pc.load("a.sav"), "newest of all");
    let names = fs::read_dir(pc.saves()).unwrap().count();
    assert_eq!(names, 1);
}
/// The app or the computer stops at every possible step.
#[test]
fn a_cut_at_any_step_leaves_the_old_saves() {
    for cut in [0, 1000, 1, 1001, 2, 1002, 3, 1003] {
        let world = World::new();
        let pc = world.pc("one");
        for name in ["a", "b", "gone"] {
            pc.save(name, &format!("old {name}"));
        }
        pc.library(&[quest()]);
        let old = pc.now("").unwrap();
        fs::remove_file(pc.saves().join("gone")).unwrap();
        for name in ["a", "b", "x/new"] {
            pc.save(name, &format!("newer {name}"));
        }
        let plan = pc.plan(&old.id);
        swap::CUT.set(Some(cut));
        let receipt = pc.app.restore(&pc.me, &plan.token, "").unwrap();
        swap::CUT.set(None);
        assert_eq!(receipt.problem.as_deref(), Some("cut"));
        let pc = pc.again();
        for name in ["a", "b", "x/new"] {
            assert_eq!(pc.load(name), format!("newer {name}"), "cut at {cut}");
        }
        assert_eq!(pc.load("gone"), "-");
        assert_eq!(fs::read_dir(pc.saves()).unwrap().count(), 3, "cut at {cut}");
        // And then it simply works.
        pc.library(&[quest()]);
        pc.restore(&old.id);
        assert_eq!(
            (pc.load("a"), pc.load("gone")),
            ("old a".into(), "old gone".into())
        );
    }
}
#[test]
fn a_cut_after_the_last_step_leaves_the_restored_saves() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer");
    let plan = pc.plan(&old.id);
    swap::CUT.set(Some(9999));
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    swap::CUT.set(None);
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(pc.load("a"), "old");
    assert_eq!(fs::read_dir(pc.saves()).unwrap().count(), 1);
    pc.restore(&pc.status().undo.unwrap());
    assert_eq!(pc.load("a"), "newer");
}
/// A real little disk: PIER_SMALL_DISK=/Volumes/small, about 4 MB.
#[test]
fn a_full_server_says_so_and_goes_on_when_there_is_room() {
    let Some(disk) = std::env::var_os("PIER_SMALL_DISK").map(PathBuf::from) else {
        return;
    };
    let world = World::new();
    let pc = world.pc("one");
    pc.save("small", "fits");
    pc.library(&[quest()]);
    let small = pc.now("").unwrap();
    let place = pc.app.add_place(&pc.me, disk.to_str().unwrap()).unwrap();
    pc.settle();
    assert_eq!(pc.place().state, SavePlaceState::Ready);
    let noise: String = (0..400_000)
        .map(|n| files::digest(&[n as u8, (n >> 8) as u8, 7]))
        .collect();
    pc.save("big", &noise[..12_000_000]);
    let big = pc.now("").unwrap();
    pc.settle();
    assert_eq!(
        (pc.place().state, pc.place().waiting),
        (SavePlaceState::Full, 1)
    );
    let vault = Vault::open(&disk, Some(&place.id)).unwrap();
    assert_eq!(fs::read_dir(vault.dir().join("tmp")).unwrap().count(), 0);
    let two = world.pc("two");
    two.library(&[quest()]);
    two.app.add_place(&two.me, disk.to_str().unwrap()).unwrap();
    two.settle();
    assert_eq!(
        two.list().items.iter().map(|b| &b.id).collect::<Vec<_>>(),
        [&small.id]
    );
    // Without the big one the next fits again.
    fs::remove_file(pc.saves().join("big")).unwrap();
    pc.now("");
    pc.app.delete(&pc.me, &own("steam:100"), &big.id).unwrap();
    pc.settle();
    assert_eq!(
        (pc.place().state, pc.place().waiting),
        (SavePlaceState::Ready, 0)
    );
    fs::remove_dir_all(disk.join(FOLDER)).unwrap();
}
#[test]
fn after_a_cut_a_file_the_game_wrote_since_is_left_alone() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer");
    let plan = pc.plan(&old.id);
    // Between the two renames.
    swap::CUT.set(Some(1000));
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    swap::CUT.set(None);
    pc.save("a", "played since");
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(pc.load("a"), "played since");
    let status = pc.status();
    assert_eq!(status.problem.as_deref(), Some("save_recovery"));
    pc.restore(&status.undo.unwrap());
    assert_eq!(pc.load("a"), "newer");
    assert_eq!(pc.status().problem, None);
}

#[test]
fn after_a_cut_a_new_file_the_game_changed_is_kept_too() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a", "old a");
    pc.save("b", "old b");
    pc.library(&[quest()]);
    let old = pc.now("").unwrap();
    pc.save("a", "newer a");
    pc.save("b", "newer b");
    let plan = pc.plan(&old.id);
    // The first file is in place, the second not yet.
    swap::CUT.set(Some(1));
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    swap::CUT.set(None);
    assert_eq!(
        (pc.load("a"), pc.load("b")),
        ("old a".into(), "newer b".into())
    );
    pc.save("a", "played since");
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(
        (pc.load("a"), pc.load("b")),
        ("played since".into(), "newer b".into())
    );
    assert_eq!(pc.status().problem.as_deref(), Some("save_recovery"));
}

// --- a server and more computers

#[test]
fn a_different_backup_folder_in_the_same_place_is_not_used() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    pc.add_server(&world);
    fs::rename(world.server(), world.0.join("mine")).unwrap();
    fs::create_dir(world.server()).unwrap();
    Vault::create(&world.server()).unwrap();
    let before = all(&world.server());
    pc.now("");
    pc.settle();
    assert_eq!(pc.place().state, SavePlaceState::NotOurs);
    assert_eq!(all(&world.server()), before);
    // Added again by the person it is used, in place of the old one.
    let place = pc.add_server(&world);
    assert_eq!(pc.app.overview(&pc.me).places.len(), 1);
    assert_eq!(
        (pc.place().id, pc.place().state),
        (place.id, SavePlaceState::Ready)
    );
}
#[test]
fn a_backup_deleted_on_another_computer_goes_here_too() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a.sav", "first secret");
    one.library(&[quest()]);
    let first = one.now("").unwrap();
    one.save("a.sav", "second");
    one.now("");
    one.add_server(&world);
    two.library(&[quest()]);
    two.add_server(&world);
    two.app
        .delete(&two.me, &own("steam:100"), &first.id)
        .unwrap();
    two.settle();
    one.settle();
    assert_eq!(one.list().total, 1);
    let here = Vault::open(
        &one.fake.dir.join("pier/games/save-backups/save-backups"),
        None,
    )
    .unwrap();
    assert!(!here.file(&files::digest(b"first secret")).unwrap().exists());
    // And it does not come back.
    let one = one.again();
    one.library(&[quest()]);
    one.settle();
    two.settle();
    assert_eq!((one.list().total, two.list().total), (1, 1));
}

#[test]
fn a_new_computer_gets_everything_from_the_server() {
    let world = World::new();
    let one = world.pc("one");
    one.save("a.sav", "played on one");
    one.library(&[quest()]);
    one.now("").unwrap();
    one.add_server(&world);
    assert_eq!(
        (one.place().state, one.place().waiting),
        (SavePlaceState::Ready, 0)
    );
    let two = world.pc("two");
    two.library(&[]);
    // Picking the folder Pier made there is fine too.
    let made = world.server().join(FOLDER);
    let place = two.app.add_place(&two.me, made.to_str().unwrap()).unwrap();
    assert_eq!(place.id, one.place().id);
    two.settle();
    let found = two.app.elsewhere(&two.me).unwrap();
    assert!(found.away.is_empty());
    let game = &found.games[0];
    assert_eq!(
        (game.name.as_str(), game.own, game.backups),
        ("Test Quest", true, 1)
    );
    assert_eq!(game.devices[0].name, "one");
    // The game isn't in the library there and was never played.
    let target = SaveTarget {
        game_id: None,
        key: Some(game.key.clone()),
        owner: Some(game.owner.clone()),
    };
    let page = two.app.list(&two.me, &target, 0, 10, "").unwrap();
    let plan = two
        .app
        .plan(&two.me, &target, &page.items[0].id, &[], "", "")
        .unwrap();
    assert_eq!(plan.added, 1);
    let receipt = two.app.restore(&two.me, &plan.token, "").unwrap();
    assert_eq!(
        (receipt.outcome, receipt.undo),
        (SaveOutcome::Restored, None)
    );
    assert_eq!(two.load("a.sav"), "played on one");
    // Installed now: Pier knows these are the same saves.
    two.library(&[quest()]);
    two.pass(1200);
    assert_eq!(
        (two.status().state, two.status().backups),
        (SaveState::Safe, 1)
    );
}
#[test]
fn passes_saves_on_and_sees_a_conflict() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a.sav", "start");
    one.library(&[quest()]);
    one.now("");
    one.add_server(&world);
    two.library(&[quest()]);
    two.add_server(&world);
    let status = two.status();
    assert_eq!(status.state, SaveState::NewerElsewhere);
    assert_eq!(status.other.as_ref().unwrap().device.name, "one");
    two.restore(&status.other.unwrap().backup_id);
    two.save("a.sav", "played on two");
    two.now("");
    two.settle();
    one.settle();
    let status = one.status();
    assert_eq!(status.state, SaveState::NewerElsewhere);
    // Both play on.
    one.save("a.sav", "one went its own way");
    one.now("");
    one.settle();
    assert_eq!(one.status().state, SaveState::Conflict);
    two.settle();
    assert_eq!(two.status().state, SaveState::Conflict);
    let kept = one.app.keep_mine(&one.me, "steam:100", "").unwrap();
    assert_eq!(kept.device.name, "one");
    one.settle();
    assert_eq!(one.status().state, SaveState::Safe);
    assert_eq!(one.load("a.sav"), "one went its own way");
    two.settle();
    let status = two.status();
    assert_eq!(status.state, SaveState::NewerElsewhere);
    two.restore(&status.other.unwrap().backup_id);
    two.settle();
    one.settle();
    one.pass(1200);
    assert_eq!(two.load("a.sav"), "one went its own way");
    assert_eq!(
        (one.status().state, two.status().state),
        (SaveState::Safe, SaveState::Safe)
    );
    // Nothing of the one that lost is lost.
    let page = one.list();
    assert!(
        page.items
            .iter()
            .any(|b| b.device.name == "two" && !b.current),
        "{page:?}"
    );
}
#[test]
fn the_same_saves_on_two_computers_are_no_conflict() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for pc in [&one, &two] {
        pc.save("a.sav", "copied by hand");
        pc.library(&[quest()]);
    }
    one.now("");
    one.add_server(&world);
    two.add_server(&world);
    assert!(two.now("").is_none());
    assert_eq!(
        (two.status().state, two.status().backups),
        (SaveState::Safe, 1)
    );
}
#[test]
fn a_wrong_clock_does_not_change_the_order() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    let first = pc.now("").unwrap();
    pc.fake.now.store(1_000_000, Ordering::Relaxed);
    pc.save("a.sav", "22");
    let second = pc.now("").unwrap();
    assert!(second.created_at < first.created_at && second.clock_odd);
    let ids: Vec<_> = pc.list().items.into_iter().map(|one| one.id).collect();
    assert_eq!(ids, [second.id, first.id]);
}
#[test]
fn a_server_that_is_off_gets_everything_later() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    pc.add_server(&world);
    let hidden = world.0.join("off");
    fs::rename(world.server(), &hidden).unwrap();
    pc.now("");
    pc.settle();
    let place = pc.place();
    assert_eq!((place.state, place.waiting), (SavePlaceState::Away, 1));
    assert!(place.waiting_bytes > 0 && !world.server().exists());
    assert_eq!(
        (pc.status().state, pc.status().waiting),
        (SaveState::Safe, 1)
    );
    assert_eq!(pc.list().away, [place.id]);
    // The system left an empty folder where the share was.
    fs::create_dir(world.server()).unwrap();
    pc.settle();
    assert_eq!(pc.place().state, SavePlaceState::NotOurs);
    assert_eq!(
        fs::read_dir(world.server()).unwrap().count(),
        0,
        "nothing written there"
    );
    fs::remove_dir(world.server()).unwrap();
    fs::rename(&hidden, world.server()).unwrap();
    // By itself, without the person.
    let pc = pc.again();
    pc.library(&[quest()]);
    pc.pass(20 * 60);
    pc.settle();
    assert_eq!(
        (pc.place().state, pc.place().waiting),
        (SavePlaceState::Ready, 0)
    );
}
#[test]
fn half_a_backup_on_the_server_is_never_shown() {
    let world = World::new();
    let one = world.pc("one");
    one.save("a.sav", "1");
    one.library(&[quest()]);
    let backup = one.now("").unwrap();
    one.add_server(&world);
    let vault = Vault::open(&world.server(), None).unwrap();
    let scope = files::digest(b"me");
    let shelf = files::digest(b"steam:100");
    // Contents without a record, a record cut in half, and one with a changed word.
    let slip = vault.slips(&scope, &shelf).unwrap().remove(0);
    let folder = vault.dir().join("games").join(&scope).join(&shelf);
    let name = fs::read_dir(&folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap());
    let name = name
        .into_iter()
        .find(|name| name.contains(&slip.id))
        .unwrap();
    let text = read(&folder.join(&name));
    fs::write(folder.join(&name), &text[..text.len() / 2]).unwrap();
    let odd = text.replace("Test Quest", "Evil Quest");
    fs::write(
        folder.join(name.replace(&slip.id, &files::digest(b"other"))),
        odd,
    )
    .unwrap();
    let two = world.pc("two");
    two.library(&[quest()]);
    two.add_server(&world);
    let page = two.list();
    assert_eq!((page.total, page.damaged), (0, 2));
    // The first computer has it whole and is not disturbed.
    assert_eq!(one.list().items[0].id, backup.id);
}
#[test]
fn broken_contents_are_noticed_and_mended() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "contents");
    pc.library(&[quest()]);
    let backup = pc.now("").unwrap();
    pc.add_server(&world);
    let sha = files::digest(b"contents");
    let here = Vault::open(
        &pc.fake.dir.join("pier/games/save-backups/save-backups"),
        None,
    )
    .unwrap();
    let there = Vault::open(&world.server(), None).unwrap();
    fs::write(here.file(&sha).unwrap(), "CONTENTS").unwrap();
    pc.save("a.sav", "now something else");
    // A restore takes the good copy from the server.
    pc.restore(&backup.id);
    assert_eq!(pc.load("a.sav"), "contents");
    fs::write(there.file(&sha).unwrap(), "CONTENTS").unwrap();
    let check = pc.app.check(&pc.me, &own("steam:100"), "").unwrap();
    assert_eq!((check.mended, check.damaged.len()), (1, 0));
    assert_eq!(read(&there.file(&sha).unwrap()), "contents");
    // Broken everywhere: said, not restored.
    for vault in [&here, &there] {
        fs::write(vault.file(&sha).unwrap(), "CONTENTS").unwrap();
    }
    let check = pc.app.check(&pc.me, &own("steam:100"), "").unwrap();
    assert!(check.damaged.contains(&backup.id));
    pc.save("a.sav", "precious");
    let plan = pc.plan(&backup.id);
    assert_eq!(
        pc.app.restore(&pc.me, &plan.token, "").unwrap_err(),
        "save_integrity"
    );
    assert_eq!(pc.load("a.sav"), "precious");
}
#[test]
fn deleting_goes_everywhere_and_keeps_the_newest() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    one.save("a.sav", "secret first");
    one.library(&[quest()]);
    let first = one.now("").unwrap();
    one.save("a.sav", "second");
    let second = one.now("").unwrap();
    one.add_server(&world);
    let target = own("steam:100");
    assert_eq!(
        one.app.delete(&one.me, &target, &second.id).unwrap_err(),
        "save_newest"
    );
    one.app.delete(&one.me, &target, &first.id).unwrap();
    one.settle();
    assert_eq!(one.list().total, 1);
    two.library(&[quest()]);
    two.add_server(&world);
    assert_eq!(two.list().total, 1);
    assert_eq!(
        two.status().state,
        SaveState::NewerElsewhere,
        "the line has no gap"
    );
    one.app.clean_now();
    let here = Vault::open(
        &one.fake.dir.join("pier/games/save-backups/save-backups"),
        None,
    )
    .unwrap();
    assert!(!here.file(&files::digest(b"secret first")).unwrap().exists());
    assert!(here.file(&files::digest(b"second")).unwrap().exists());
}
#[test]
fn no_backups_inside_saves_or_inside_each_other() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    for path in [
        pc.saves(),
        pc.fake.dir.join("pier/games/save-backups"),
        pc.fake.dir.join("pier"),
    ] {
        let result = pc.app.add_place(&pc.me, path.to_str().unwrap());
        assert_eq!(result.unwrap_err(), "save_nested", "{path:?}");
    }
    assert!(pc.app.add_place(&pc.me, "relative").is_err());
    assert!(pc
        .app
        .add_place(&pc.me, world.0.join("nowhere").to_str().unwrap())
        .is_err());
    assert!(!world.0.join("nowhere").exists());
}

// --- other systems

#[test]
fn crosses_systems_only_when_that_is_known_to_work() {
    let world = World::new();
    let (win, mac) = (world.pc("win"), world.pc_with("mac", Os::Mac));
    let games = [
        game("steam:413150", "Cosy Farm", Some(413150)),
        game("steam:200", "Other Farm", Some(200)),
    ];
    write(
        &win.home.join("AppData/Roaming/CosyFarm/Saves/farm"),
        "farm",
    );
    write(&win.home.join("AppData/Roaming/OtherFarm/farm"), "farm");
    win.library(&games);
    for one in &games {
        win.app.backup(&win.me, &one.id, "", "").unwrap().unwrap();
    }
    win.add_server(&world);
    mac.library(&games);
    mac.add_server(&world);
    let newest = |id: &str| {
        mac.app
            .list(&mac.me, &own(id), 0, 1, "")
            .unwrap()
            .items
            .remove(0)
            .id
    };
    let plan = |id: &str| {
        mac.app
            .plan(&mac.me, &own(id), &newest(id), &[], "", "")
            .unwrap()
    };
    let known = plan("steam:413150");
    assert_eq!(known.cross, SaveCross::Known);
    mac.app.restore(&mac.me, &known.token, "").unwrap();
    assert_eq!(read(&mac.home.join(".config/CosyFarm/Saves/farm")), "farm");
    let unknown = plan("steam:200");
    assert_eq!(
        (unknown.cross, unknown.token.as_str()),
        (SaveCross::Unknown, "")
    );
    // Out of there as plain files it can always come.
    let folder = world.0.join("out");
    fs::create_dir(&folder).unwrap();
    let path = mac
        .app
        .export(
            &mac.me,
            &own("steam:200"),
            &newest("steam:200"),
            folder.to_str().unwrap(),
            "",
            "",
        )
        .unwrap();
    assert_eq!(read(&Path::new(&path).join("farm")), "farm");
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
}
#[test]
fn a_windows_game_in_wine_is_a_windows_game() {
    let world = World::new();
    let (win, mac) = (world.pc("win"), world.pc_with("mac", Os::Mac));
    win.save("a.sav", "from windows");
    win.library(&[quest()]);
    win.now("");
    win.add_server(&world);
    let bottle = mac.fake.dir.join("bottle");
    let inside = bottle.join("drive_c/users/steamuser/AppData/Roaming");
    fs::create_dir_all(&inside).unwrap();
    let mut wined = quest();
    wined.prefix = Some(bottle.to_str().unwrap().into());
    mac.library(&[wined]);
    mac.add_server(&world);
    let other = mac.status().other.unwrap();
    let plan = mac.plan(&other.backup_id);
    assert_eq!(plan.cross, SaveCross::Same);
    mac.app.restore(&mac.me, &plan.token, "").unwrap();
    assert_eq!(read(&inside.join("TestQuest/Saves/a.sav")), "from windows");
}
#[test]
fn picks_the_folder_with_the_person_when_it_is_somewhere_else() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    let odd = one.fake.dir.join("Games/Odd/saves");
    write(&odd.join("a.sav"), "odd");
    let strange = game("local:1", "Odd Thing", None);
    one.library(&[strange.clone()]);
    one.app
        .choose_folders(&one.me, "local:1", &[odd.to_str().unwrap().into()])
        .unwrap();
    one.app.backup(&one.me, "local:1", "", "").unwrap();
    one.add_server(&world);
    two.library(&[SaveGame {
        id: "local:9".into(),
        ..strange
    }]);
    two.add_server(&world);
    let id = two
        .app
        .list(&two.me, &own("local:9"), 0, 1, "")
        .unwrap()
        .items
        .remove(0)
        .id;
    let plan = two
        .app
        .plan(&two.me, &own("local:9"), &id, &[], "", "")
        .unwrap();
    assert!(plan.token.is_empty() && plan.folders[0].path.is_none());
    assert!(plan.folders[0].original.contains("Odd"));
    let here = two.fake.dir.join("Elsewhere/Odd Thing");
    fs::create_dir_all(&here).unwrap();
    let choice = |path: &Path| {
        [SaveFolderChoice {
            index: 0,
            path: path.to_str().unwrap().into(),
        }]
    };
    let wide = two
        .app
        .plan(&two.me, &own("local:9"), &id, &choice(&two.home), "", "");
    assert_eq!(wide.unwrap_err(), "save_folder_broad");
    let plan = two
        .app
        .plan(&two.me, &own("local:9"), &id, &choice(&here), "", "")
        .unwrap();
    two.app.restore(&two.me, &plan.token, "").unwrap();
    assert_eq!(read(&here.join("a.sav")), "odd");
    // Remembered.
    write(&here.join("a.sav"), "odd and more");
    two.pass(20 * 60);
    let status = two.status_of("local:9");
    assert_eq!((status.state, status.backups), (SaveState::Safe, 2));
}
#[test]
fn a_steam_account_of_somebody_else_is_not_written_to() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc("two"));
    for (pc, users) in [(&one, vec!["111"]), (&two, vec!["111", "222"])] {
        let steam = pc.fake.dir.join("Steam");
        for user in users {
            fs::create_dir_all(steam.join("userdata").join(user)).unwrap();
        }
        pc.fake.places.lock().unwrap().steam = vec![steam];
    }
    write(&one.fake.dir.join("Steam/userdata/111/500/remote/s"), "one");
    let cloudy = game("c", "Cloudy", Some(500));
    one.library(&[cloudy.clone()]);
    one.app.backup(&one.me, "c", "", "").unwrap().unwrap();
    one.add_server(&world);
    two.library(&[cloudy]);
    two.add_server(&world);
    let id = two
        .app
        .list(&two.me, &own("c"), 0, 1, "")
        .unwrap()
        .items
        .remove(0)
        .id;
    let plan = two.app.plan(&two.me, &own("c"), &id, &[], "", "").unwrap();
    two.app.restore(&two.me, &plan.token, "").unwrap();
    assert_eq!(
        read(&two.fake.dir.join("Steam/userdata/111/500/remote/s")),
        "one"
    );
    assert!(!two.fake.dir.join("Steam/userdata/222/500").exists());
}
#[test]
fn console_games_go_from_player_to_player() {
    let world = World::new();
    let (one, two) = (world.pc("one"), world.pc_with("two", Os::Mac));
    let rom = |pc: &Pc| pc.fake.dir.join("roms/Monster.gba");
    let library = |pc: &Pc| {
        let mut monster = game("rom:1", "Monster", None);
        monster.rom_path = Some(rom(pc).to_str().unwrap().into());
        pc.library(&[monster]);
    };
    let at = |pc: &Pc| {
        pc.fake
            .dir
            .join("pier/games/retro-saves")
            .join(files::digest(b"me"))
            .join(files::digest(b"ROM"))
            .join("mgba")
    };
    write(&rom(&one), "ROM");
    write(&rom(&two), "ROM");
    write(&at(&one).join("save"), "battery");
    write(&at(&one).join("shot.png"), "no save");
    library(&one);
    one.app.console_ended(Some("me"), &rom(&one));
    one.pass(60);
    assert_eq!(one.status_of("rom:1").backups, 1);
    assert_eq!(read(&rom(&one)), "ROM");
    one.add_server(&world);
    library(&two);
    two.add_server(&world);
    let other = two.status_of("rom:1").other.unwrap();
    let plan = two
        .app
        .plan(&two.me, &own("rom:1"), &other.backup_id, &[], "", "")
        .unwrap();
    assert_eq!(plan.cross, SaveCross::Same);
    two.app.restore(&two.me, &plan.token, "").unwrap();
    assert_eq!(read(&at(&two).join("save")), "battery");
    assert!(!at(&two).join("shot.png").exists());
}

// --- people

#[test]
fn a_child_can_go_back_but_not_change_the_rest() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "grown-up");
    pc.library(&[quest()]);
    let theirs = pc.now("").unwrap();
    pc.add_server(&world);
    let child = SaveProfile {
        child: true,
        ..who("kid")
    };
    let pc = Pc { me: child, ..pc };
    pc.library(&[quest()]);
    pc.save("a.sav", "kid 1");
    let first = pc.now("").unwrap();
    pc.save("a.sav", "kid 22");
    pc.restore(&first.id);
    assert_eq!(pc.load("a.sav"), "kid 1");
    let me = &pc.me;
    let target = own("steam:100");
    let foreign = SaveTarget {
        owner: Some(files::digest(b"me")),
        ..own("steam:100")
    };
    assert_eq!(
        pc.app.list(me, &foreign, 0, 9, "").unwrap_err(),
        "save_child"
    );
    assert_eq!(
        pc.app
            .plan(me, &foreign, &theirs.id, &[], "", "")
            .unwrap_err(),
        "save_child"
    );
    assert_eq!(
        pc.app
            .plan(me, &target, &theirs.id, &[], "", "")
            .unwrap_err(),
        "save_record"
    );
    assert_eq!(
        pc.app.delete(me, &target, &first.id).unwrap_err(),
        "save_child"
    );
    assert_eq!(
        pc.app.remove_place(me, &pc.place().id).unwrap_err(),
        "save_child"
    );
    assert_eq!(pc.app.add_place(me, "/x").unwrap_err(), "save_child");
    assert_eq!(
        pc.app.choose_folders(me, "steam:100", &[]).unwrap_err(),
        "save_child"
    );
    assert_eq!(
        pc.app.set_game(me, "steam:100", false).unwrap_err(),
        "save_child"
    );
    pc.settle();
    let found = pc.app.elsewhere(me).unwrap().games;
    assert!(found.iter().all(|game| game.own) && found.len() == 1);
}
#[test]
fn two_profiles_have_their_own_backups() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "mine");
    pc.library(&[quest()]);
    pc.now("");
    let other = Pc {
        me: who("sis"),
        ..pc.again()
    };
    other.library(&[quest()]);
    std::thread::sleep(std::time::Duration::from_millis(20));
    other.save("a.sav", "theirs now");
    other.library(&[quest()]);
    other.pass(20 * 60);
    assert_eq!(other.list().total, 1);
    let me = Pc {
        me: who("me"),
        ..other.again()
    };
    assert_eq!(me.list().total, 1);
    // A grown-up can take over the saves of another profile, into its own line.
    let found = me.app.elsewhere(&me.me).unwrap().games;
    let sis = found.iter().find(|game| !game.own).unwrap();
    assert_eq!(sis.owner_name, "Name of sis");
    let target = SaveTarget {
        owner: Some(sis.owner.clone()),
        ..own("steam:100")
    };
    me.save("a.sav", "mine");
    let id = me
        .app
        .list(&me.me, &target, 0, 9, "")
        .unwrap()
        .items
        .remove(0)
        .id;
    let plan = me.app.plan(&me.me, &target, &id, &[], "", "").unwrap();
    me.app.restore(&me.me, &plan.token, "").unwrap();
    assert_eq!(me.load("a.sav"), "theirs now");
    me.pass(20 * 60);
    assert_eq!((me.status().state, me.list().total), (SaveState::Safe, 1));
}

// --- what comes from outside

#[test]
fn a_hostile_record_reaches_nothing_outside() {
    use crate::vault::{Record, RootMeta, Tree, TreeFile};
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "mine");
    pc.library(&[quest()]);
    pc.now("");
    let vault = Vault::create(&world.server()).unwrap();
    let scope = files::digest(b"me");
    let sha = vault.add_bytes(b"evil").unwrap();
    let mut ids = Vec::new();
    for (token, path) in [
        ("<winAppData>/TestQuest/Saves", "../../../evil"),
        ("<winAppData>/TestQuest/Saves", "/tmp/evil"),
        ("<winAppData>/TestQuest/Saves", "a/../../evil"),
        ("<winAppData>/TestQuest/Saves", "c:\\evil"),
        ("<home>/.ssh", "authorized_keys"),
        (
            "<winAppData>/Microsoft/Windows/Start Menu/Programs/Startup",
            "evil.bat",
        ),
        ("<pierPlayer>/../../x/save", "save"),
    ] {
        let tree = Tree {
            files: vec![TreeFile {
                root: 0,
                path: path.into(),
                bytes: 4,
                sha: sha.clone(),
                modified: 0,
            }],
            dirs: Vec::new(),
        };
        let list = vault
            .add_bytes(&serde_json::to_vec(&tree).unwrap())
            .unwrap();
        let record = Record {
            version: 1,
            key: "steam:100".into(),
            game: "Test Quest".into(),
            label: path.into(),
            kind: SaveKind::Manual,
            created: 1,
            order: ids.len() as u64 + 1,
            parents: Vec::new(),
            device: SaveDevice {
                id: "x".into(),
                name: "x".into(),
                os: "windows".into(),
            },
            os: "windows".into(),
            roots: vec![RootMeta {
                token: token.into(),
                original: "C:\\x".into(),
                pattern: Vec::new(),
                user: None,
            }],
            tree: list,
            content: tree.content(),
            files: 1,
            bytes: 4,
        };
        ids.push(vault.write(&scope, &record).unwrap().id);
    }
    pc.add_server(&world);
    let before = all(&world.0.join("one/users"));
    for id in ids {
        if let Ok(plan) = pc.app.plan(&pc.me, &own("steam:100"), &id, &[], "", "") {
            assert!(plan.token.is_empty(), "{plan:?}");
        }
    }
    assert_eq!(all(&world.0.join("one/users")), before);
}
fn all(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            found.extend(all(&path));
        }
        found.push(path);
    }
    found.sort();
    found
}
#[test]
fn names_windows_cannot_have() {
    use crate::restore::windows_name;
    for bad in [
        "CON",
        "a/nul.txt",
        "com1.sav",
        "a:b",
        "x.",
        "x /y",
        "what?",
        "a\\b",
        "LPT9",
    ] {
        assert!(!windows_name(bad), "{bad}");
    }
    for good in [
        "a/b.sav",
        "console",
        "com10",
        "nullify.txt",
        "Ünï 雨",
        ".hidden",
        "coma",
    ] {
        assert!(windows_name(good), "{good}");
    }
}
#[test]
fn reads_the_backups_of_an_older_pier() {
    use crate::old::saves::{snapshot, SaveRequest};
    let world = World::new();
    let pc = world.pc("one");
    let vault = world.0.join("old backups");
    fs::create_dir(&vault).unwrap();
    pc.save("a.sav", "years ago");
    pc.save("deep/b.sav", "b");
    fs::create_dir(pc.saves().join("empty")).unwrap();
    let made = snapshot(
        SaveRequest {
            profile: "me".into(),
            game_id: "steam:100".into(),
            game_name: "Test Quest".into(),
            source: pc.saves().to_str().unwrap().into(),
            vault: vault.to_str().unwrap().into(),
            label: "By hand".into(),
            operation_id: uuid::Uuid::new_v4().to_string(),
        },
        |_| {},
    )
    .unwrap();
    let before = all(&vault);
    let vault = vault.to_str().unwrap();
    let mac = cfg!(not(windows));
    if mac {
        // The old code ran on this Mac, so its backups are a Mac's.
        let mut places = pc.fake.places.lock().unwrap();
        places.os = Os::here();
    }
    pc.app.set_library(&pc.me, vec![quest()]).unwrap();
    pc.app
        .choose_folders(&pc.me, "steam:100", &[pc.saves().to_str().unwrap().into()])
        .unwrap();
    pc.save("a.sav", "now");
    let page = pc.app.list(&pc.me, &own("steam:100"), 0, 9, vault).unwrap();
    assert_eq!((page.total, page.damaged), (1, 0));
    let old = &page.items[0];
    assert!(old.classic && old.label == "By hand" && old.id == made.id && old.files == 2);
    let plan = pc
        .app
        .plan(&pc.me, &own("steam:100"), &old.id, &[], "", vault)
        .unwrap();
    pc.app.restore(&pc.me, &plan.token, "").unwrap();
    assert_eq!(
        (pc.load("a.sav"), pc.load("deep/b.sav")),
        ("years ago".into(), "b".into())
    );
    assert_eq!(all(Path::new(vault)), before, "nothing changed there");
    pc.pass(20 * 60);
    assert_eq!(pc.status().state, SaveState::Safe);
}

// --- more

#[test]
fn tidies_only_when_asked_and_only_old_automatic_ones() {
    let world = World::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    let day = 24 * 3600 * 1000;
    for hour in 0..200u64 {
        pc.save("a.sav", &format!("{hour}"));
        pc.app.game_ended("me", "steam:100");
        pc.pass(40);
        if hour == 3 {
            pc.now("Keep me");
        }
        pc.fake.now.fetch_add(day / 4, Ordering::Relaxed);
    }
    assert_eq!(pc.list().total, 201.min(pc.list().total));
    let before = pc.status().backups;
    assert_eq!(before, 201);
    pc.app
        .set_settings(
            &pc.me,
            SaveSettings {
                automatic: true,
                tidy: true,
            },
        )
        .unwrap();
    pc.save("a.sav", "one more");
    pc.now("");
    let after = pc.status().backups;
    // 50 days: 30 stay whole, 20 have one a day.
    assert!((120..160).contains(&after), "{after}");
    let page = pc.app.list(&pc.me, &own("steam:100"), 0, 1000, "").unwrap();
    assert!(page.items.iter().any(|one| one.label == "Keep me"));
}
#[test]
fn a_broken_memory_file_loses_no_backup() {
    let world = World::new();
    let pc = world.pc("one");
    pc.save("a.sav", "1");
    pc.library(&[quest()]);
    let backup = pc.now("").unwrap();
    fs::write(
        pc.fake.dir.join("pier/games/save-backups/state.json"),
        "{ half",
    )
    .unwrap();
    let pc = pc.again();
    pc.library(&[quest()]);
    assert_eq!(pc.list().items[0].id, backup.id);
    pc.pass(600);
    assert_eq!(
        (pc.status().state, pc.status().backups),
        (SaveState::Safe, 1)
    );
}
#[test]
fn a_newer_folder_format_is_left_alone() {
    let world = World::new();
    let pc = world.pc("one");
    pc.library(&[quest()]);
    let mark = world.server().join(FOLDER).join("pier-saves.json");
    let text = r#"{"version":2,"id":"5b1b7a4e-7f0e-4a55-9d3c-3a4f6f1f2c11"}"#;
    write(&mark, text);
    let result = pc.app.add_place(&pc.me, world.server().to_str().unwrap());
    assert_eq!(result.unwrap_err(), "save_newer");
    assert_eq!(read(&mark), text);
}
#[test]
fn a_long_library_stays_quick() {
    let world = World::new();
    let pc = world.pc("one");
    let games: Vec<SaveGame> = (0..5000)
        .map(|n| game(&format!("g{n}"), &format!("Unknown {n}"), None))
        .collect();
    pc.app.set_library(&pc.me, games).unwrap();
    let start = Instant::now();
    pc.tick();
    assert!(
        start.elapsed() < Duration::from_secs(3),
        "one tick took {:?}",
        start.elapsed()
    );
    let start = Instant::now();
    assert_eq!(pc.app.overview(&pc.me).games.len(), 5000);
    println!("overview of 5000: {:?}", start.elapsed());
    assert!(start.elapsed() < Duration::from_secs(5));
}
#[test]
fn a_dead_share_never_holds_the_window() {
    use crate::sync::patient;
    let start = Instant::now();
    let result = patient(
        Duration::from_millis(200),
        &Arc::default(),
        |_| {
            std::thread::sleep(Duration::from_secs(4));
            Ok(())
        },
        |_| {},
    );
    assert_eq!(result.unwrap_err(), "save_away");
    assert!(start.elapsed() < Duration::from_secs(1));
    // One that goes on slowly is waited for.
    let result = patient(
        Duration::from_millis(200),
        &Arc::default(),
        |beat| {
            for _ in 0..6 {
                std::thread::sleep(Duration::from_millis(80));
                beat.beat(1);
            }
            Ok(7)
        },
        |_| {},
    );
    assert_eq!(result, Ok(7));
}
