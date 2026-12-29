//! The save engine: everything the app calls, and the clockwork behind the automatic backups.
use crate::{
    api::*,
    classic,
    files::{self, SaveResult},
    history::{self, History, Others},
    list::List,
    locate::{Finder, Found, Root},
    places::Places,
    state::{game_slot, GameState, State},
    sync::Live,
    vault::{
        next_order, Gone, Named, Note, Record, RootMeta, Slip, Tree, TreeDir, TreeFile, Vault,
    },
};
use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard, RwLock,
    },
    time::{Duration, Instant},
};

/// Below this automatic backups wait, so that they never fill the disk to the brim.
pub const LOW_SPACE: u64 = 2 * 1024 * 1024 * 1024;
/// Files must be the same this long after a game closed.
const QUIET_CLOSED: u64 = 10_000;
/// And this long when Pier did not start the game.
const QUIET_OUTSIDE: u64 = 120_000;
const LOOK_EVERY: u64 = 15 * 60_000;

/// What the engine needs from the app.
pub trait Host: Send + Sync + 'static {
    fn places(&self) -> Places;
    fn device_name(&self) -> String;
    /// Whether the game is running now, as far as anyone can tell.
    fn running(&self, game: &SaveGame) -> bool;
    /// Where Pier's console player keeps the saves of this profile.
    fn retro(&self, profile: &str) -> Option<PathBuf>;
    /// The way to GitHub, in an app that has it.
    fn web(&self) -> Option<Arc<dyn crate::github::Web>> {
        None
    }
    fn news(&self, news: SaveNews);
    fn work(&self, work: SaveWork);
    /// The time of day, for showing. May jump.
    fn now(&self) -> u64 {
        files::now()
    }
    /// Milliseconds that only go forward.
    fn clock(&self) -> u64 {
        static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
        START.get_or_init(Instant::now).elapsed().as_millis() as u64
    }
    fn free(&self, path: &Path) -> Option<u64> {
        files::free_bytes(path)
    }
}
#[derive(Clone)]
pub(crate) struct Looked {
    pub found: Arc<Found>,
    /// Sizes and dates of the saves; None when they can't be read.
    pub stamp: Option<String>,
    pub empty: bool,
}
/// Why saves may be kept under a profile.
#[derive(Clone, Copy, PartialEq)]
enum Proof {
    /// The person asked for it.
    Asked,
    /// They were made while the profile was open, and it still is.
    Open,
    /// The same, but it was closed a moment ago.
    Left,
}
struct Due {
    at: u64,
    stamp: Option<String>,
    quiet: u64,
}
#[derive(Default)]
struct Clockwork {
    due: HashMap<String, Due>,
    /// Games to look at, one after another.
    queue: VecDeque<String>,
    next_round: u64,
    /// Whose games were looked after last.
    active: Option<String>,
    /// Games of a profile that was closed, and when to look at each.
    left: VecDeque<(String, u64)>,
    /// The thread that looks and backs up is at it.
    working: bool,
}
/// What the clock said last. "Tidy up" goes by dates, and a date that jumped makes everything old.
#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Calendar {
    seen: u64,
    /// When it jumped, by the new time.
    jumped: Option<u64>,
    #[serde(skip)]
    clock: Option<u64>,
    #[serde(skip)]
    saved: u64,
}
/// Says that the thread is done, also when it panicked.
struct Working(Arc<Service>);
impl Drop for Working {
    fn drop(&mut self) {
        lock(&self.0.clockwork).working = false;
    }
}
pub struct Service {
    pub(crate) host: Box<dyn Host>,
    pub(crate) data: PathBuf,
    pub(crate) local: Vault,
    pub(crate) state: Mutex<State>,
    /// The writing of `state.json` that `state` comes from.
    pub(crate) edition: Mutex<Option<crate::share::Edition>>,
    /// A newer program changed the settings: this one leaves everything alone.
    pub(crate) newer: AtomicBool,
    pub(crate) turns: Mutex<crate::share::Turns>,
    /// Interrupted restores this program has dealt with or knows about.
    pub(crate) met: Mutex<HashSet<PathBuf>>,
    list: RwLock<Arc<List>>,
    pub(crate) kin: Mutex<crate::kin::Kin>,
    /// Records never change, so each is read once.
    known: Mutex<HashMap<String, Note>>,
    pub(crate) looks: Mutex<HashMap<String, Looked>>,
    /// The backup whose contents are all on this computer, by game, as of the last look.
    solid: Mutex<HashMap<String, String>>,
    /// Interrupted restores that could not be taken back yet, by game.
    pub(crate) cut: Mutex<HashMap<String, Vec<PathBuf>>>,
    busy: Mutex<HashSet<String>>,
    clockwork: Mutex<Clockwork>,
    pub(crate) live: Mutex<HashMap<String, Arc<Live>>>,
    pub(crate) offsite: Mutex<crate::offsite::Offsite>,
    pub(crate) plans: Mutex<HashMap<String, crate::restore::Prepared>>,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Backups hold it for reading; removing unused contents holds it alone.
    pub(crate) gate: RwLock<()>,
    low: AtomicBool,
    calendar: Mutex<Calendar>,
    used: Mutex<Option<u64>>,
    /// What `exit_save` says in a test.
    #[cfg(test)]
    pub(crate) exit: std::sync::atomic::AtomicU64,
}
/// One task: its progress and its Cancel.
pub(crate) struct Op<'a> {
    service: &'a Service,
    id: String,
    game: String,
    /// What has to be sure before these saves are kept under a profile.
    pub sure: Option<crate::whose::Sure>,
    /// Only a copy that nobody owns: none when these contents are in a backup already. Then what
    /// `kept` says about that one.
    pub unless_kept: Option<Option<u64>>,
    pub cancel: Arc<AtomicBool>,
    told: Instant,
    pub phase: SavePhase,
    pub files: u32,
    pub total_files: u32,
    pub bytes: u64,
    pub total_bytes: u64,
}
impl<'a> Op<'a> {
    pub fn new(service: &'a Service, id: &str, game: &str) -> Self {
        let cancel = Arc::new(AtomicBool::new(false));
        if !id.is_empty() {
            lock(&service.cancels).insert(id.into(), cancel.clone());
        }
        Self {
            service,
            id: id.into(),
            game: game.into(),
            sure: None,
            unless_kept: None,
            cancel,
            told: Instant::now() - Duration::from_secs(1),
            phase: SavePhase::Looking,
            files: 0,
            total_files: 0,
            bytes: 0,
            total_bytes: 0,
        }
    }
    pub fn begin(&mut self, phase: SavePhase, files: usize, bytes: u64) {
        self.phase = phase;
        (self.files, self.bytes) = (0, 0);
        (self.total_files, self.total_bytes) = (files as u32, bytes);
        self.told = Instant::now() - Duration::from_secs(1);
        self.tell();
    }
    pub fn tell(&mut self) {
        if self.id.is_empty() || self.told.elapsed() < Duration::from_millis(150) {
            return;
        }
        self.told = Instant::now();
        self.service.host.work(SaveWork {
            operation_id: self.id.clone(),
            game_id: self.game.clone(),
            phase: self.phase.clone(),
            files: self.files,
            total_files: self.total_files,
            bytes: self.bytes.min(self.total_bytes),
            total_bytes: self.total_bytes,
        });
    }
}
impl Drop for Op<'_> {
    fn drop(&mut self) {
        lock(&self.service.cancels).remove(&self.id);
    }
}
/// A game is backed up or restored by one task at a time, and by one program.
pub(crate) struct Hold<'a>(&'a Service, String, Option<crate::share::Turn<'a>>);
impl Drop for Hold<'_> {
    fn drop(&mut self) {
        lock(&self.0.busy).remove(&self.1);
    }
}
/// A task that panicked must not take the others down with it.
pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|broken| broken.into_inner())
}
pub(crate) fn scope(profile: &str) -> SaveResult<String> {
    if profile.is_empty() || profile.len() > 160 || profile.chars().any(char::is_control) {
        return Err("save_record");
    }
    Ok(files::digest(profile.as_bytes()))
}
pub(crate) fn short(text: &str, max: usize) -> String {
    text.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect()
}
/// A game of the asking profile, or one that is only in a backup folder.
pub(crate) struct Target {
    pub scope: String,
    pub own: bool,
    pub key: String,
    pub game: SaveGame,
    pub slot: String,
    pub in_library: bool,
}
pub(crate) struct Taken {
    pub id: String,
    pub record: Record,
}
type Looks = Vec<files::Look>;

impl Service {
    /// `data` is Pier's own folder for this; it is made when missing.
    pub fn open(host: Box<dyn Host>, data: &Path) -> SaveResult<Arc<Self>> {
        std::fs::create_dir_all(data).map_err(|_| "save_write")?;
        let data = files::folder(data)?;
        for part in ["save-backups", "restore", "seen"] {
            files::folders(&data, &[part])?;
        }
        let local = Vault::create(&data.join("save-backups"))?;
        let path = data.join("state.json");
        let state = {
            let _file = crate::share::lock_state(&data)?;
            let state = State::load(&path, host.now())?;
            if State::read(&path).is_err() {
                state.save(&path)?;
            }
            state
        };
        let active = state.active.clone();
        let list = List::load(&data.join("list.json"));
        let calendar = files::read_small(&data.join("calendar.json"), 10_000)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        let service = Arc::new(Self {
            host,
            data,
            local,
            live: Mutex::default(),
            state: Mutex::new(state),
            // Read again with the first task.
            edition: Mutex::default(),
            newer: AtomicBool::new(false),
            turns: Mutex::default(),
            met: Mutex::default(),
            list: RwLock::new(Arc::new(list)),
            kin: Mutex::default(),
            known: Mutex::default(),
            looks: Mutex::default(),
            solid: Mutex::default(),
            cut: Mutex::default(),
            busy: Mutex::default(),
            clockwork: Mutex::new(Clockwork {
                active,
                ..Clockwork::default()
            }),
            offsite: Mutex::default(),
            plans: Mutex::default(),
            cancels: Mutex::default(),
            gate: RwLock::new(()),
            low: AtomicBool::new(false),
            calendar: Mutex::new(calendar),
            used: Mutex::new(None),
            #[cfg(test)]
            exit: std::sync::atomic::AtomicU64::default(),
        });
        service.local.sweep();
        // When the other program is at it, the next turn does this.
        let _ = service.turn_within(Duration::ZERO);
        let ids: Vec<String> = lock(&service.state)
            .places
            .iter()
            .map(|p| p.id.clone())
            .collect();
        for id in ids {
            service.add_live(&id);
        }
        service.load_github();
        service.learn_all();
        Ok(service)
    }

    // --- small helpers

    pub(crate) fn the_list(&self) -> Arc<List> {
        self.list.read().unwrap_or_else(|e| e.into_inner()).clone()
    }
    pub(crate) fn add_live(&self, id: &str) {
        let live = Live::load(&self.data, id);
        lock(&self.known).extend(live.known());
        lock(&self.live).insert(id.into(), live);
    }
    /// Games another program changed something about.
    pub(crate) fn look_soon(&self, slots: Vec<String>) {
        *lock(&self.used) = None;
        let mut clockwork = lock(&self.clockwork);
        clockwork.queue.retain(|slot| !slots.contains(slot));
        slots
            .into_iter()
            .for_each(|slot| clockwork.queue.push_front(slot));
    }
    pub(crate) fn look_at_all(&self) {
        lock(&self.clockwork).next_round = 0;
    }
    pub(crate) fn news(&self, profile: &str, game: Option<&str>) {
        self.host.news(SaveNews {
            profile: profile.into(),
            game_id: game.map(String::from),
        });
    }
    pub(crate) fn hold(&self, slot: &str) -> SaveResult<Hold<'_>> {
        if !lock(&self.busy).insert(slot.into()) {
            return Err("save_busy");
        }
        let mut hold = Hold(self, slot.into(), None);
        hold.2 = Some(self.turn()?);
        Ok(hold)
    }
    pub(crate) fn gate(&self) -> std::sync::RwLockReadGuard<'_, ()> {
        self.gate.read().unwrap_or_else(|e| e.into_inner())
    }
    pub fn cancel(&self, operation: &str) {
        if let Some(cancel) = lock(&self.cancels).get(operation) {
            cancel.store(true, Ordering::Relaxed);
        }
    }
    pub(crate) fn device(&self) -> SaveDevice {
        SaveDevice {
            id: lock(&self.state).device.clone(),
            name: short(&self.host.device_name(), 80),
            os: crate::places::Os::here().name().into(),
        }
    }
    fn game(&self, profile: &str, id: &str) -> SaveResult<SaveGame> {
        lock(&self.state)
            .people
            .get(profile)
            .and_then(|person| person.games.iter().find(|game| game.id == id))
            .cloned()
            .ok_or("save_record")
    }
    pub(crate) fn game_state(&self, slot: &str) -> GameState {
        lock(&self.state)
            .games
            .get(slot)
            .cloned()
            .unwrap_or_default()
    }
    pub(crate) fn off_limits(&self) -> Vec<PathBuf> {
        let mut paths = vec![self.data.clone()];
        paths.extend(
            lock(&self.state)
                .places
                .iter()
                .map(|place| Path::new(&place.path).join(crate::vault::FOLDER)),
        );
        paths
    }
    pub(crate) fn with_finder<T>(&self, profile: &str, run: impl FnOnce(&Finder) -> T) -> T {
        let list = self.the_list();
        let places = self.host.places();
        let off_limits = self.off_limits();
        let retro = self.host.retro(profile);
        run(&Finder {
            list: &list,
            places: &places,
            off_limits: &off_limits,
            retro: retro.as_deref(),
        })
    }
    pub(crate) fn target(&self, profile: &SaveProfile, target: &SaveTarget) -> SaveResult<Target> {
        self.refresh()?;
        let mine = scope(&profile.id)?;
        let owner = target.owner.clone().unwrap_or_else(|| mine.clone());
        if !files::is_digest(&owner) {
            return Err("save_record");
        }
        let own = owner == mine;
        if !own && profile.child {
            return Err("save_child");
        }
        if let Some(id) = &target.game_id {
            let game = self.game(&profile.id, id)?;
            let slot = game_slot(&profile.id, id);
            let key = match &target.key {
                Some(key) => key.clone(),
                None => self.key(&profile.id, &game),
            };
            return Ok(Target {
                scope: owner,
                own,
                key,
                game,
                slot,
                in_library: true,
            });
        }
        let key = target.key.clone().ok_or("save_record")?;
        if key.len() > 600 {
            return Err("save_record");
        }
        // The game may be in the library after all.
        let wanted = self.one_name(&key);
        let games = lock(&self.state)
            .people
            .get(&profile.id)
            .map(|person| person.games.clone())
            .unwrap_or_default();
        let named = |game: &&SaveGame| self.key(&profile.id, game) == key;
        let same = |game: &&SaveGame| self.one_name(&self.key(&profile.id, game)) == wanted;
        let found = games.iter().find(named).or_else(|| games.iter().find(same));
        if let Some(game) = found.cloned() {
            let slot = game_slot(&profile.id, &game.id);
            return Ok(Target {
                scope: owner,
                own,
                key,
                game,
                slot,
                in_library: true,
            });
        }
        let shelf = files::digest(key.as_bytes());
        let name = self
            .known_games(&owner)
            .into_iter()
            .find(|(game, _)| *game == shelf)
            .map(|(_, named)| named.name)
            .unwrap_or_default();
        let game = SaveGame {
            id: format!("key:{key}"),
            name,
            steam_id: key.strip_prefix("steam:").and_then(|id| id.parse().ok()),
            executable: None,
            install_path: None,
            prefix: None,
            rom_path: None,
            rom_system: None,
        };
        let slot = game_slot(&profile.id, &game.id);
        Ok(Target {
            scope: owner,
            own,
            key,
            game,
            slot,
            in_library: false,
        })
    }
    /// Names of games on this computer and, from the last visit, in the other folders.
    fn known_games(&self, scope: &str) -> Vec<(String, Named)> {
        let mut games = self.local.games(scope).unwrap_or_default();
        for live in lock(&self.live).values() {
            games.extend(live.games(scope));
        }
        games
    }

    // --- the name of a game in the backups

    /// The same on every computer: the Steam number, else the name in the list, else its own name.
    pub(crate) fn key(&self, profile: &str, game: &SaveGame) -> String {
        let slot = game_slot(profile, &game.id);
        let looks = lock(&self.looks);
        let mine = looks.get(&slot).map(|looked| paths(&looked.found.roots));
        drop(looks);
        self.key_in(profile, game, &mine.unwrap_or_default())
    }
    /// For a copy of the game that saves in these folders.
    pub(crate) fn key_in(&self, profile: &str, game: &SaveGame, mine: &[String]) -> String {
        let slot = game_slot(profile, &game.id);
        if let Some(key) = self.game_state(&slot).key {
            return key;
        }
        let looked = lock(&self.looks).get(&slot).cloned();
        let found = looked.as_ref().map(|looked| looked.found.as_ref());
        let key = if let Some(rom) = &game.rom_path {
            crate::locate::rom_key(Path::new(rom)).map(|sha| format!("rom:{sha}"))
        } else if let Some(id) = found.and_then(|found| found.list_steam).or(game.steam_id) {
            Some(format!("steam:{id}"))
        } else {
            found
                .and_then(|found| found.list_name.as_ref())
                .map(|name| format!("title:{}", crate::list::plain_name(name)))
        };
        let key = key.unwrap_or_else(|| {
            let name = crate::list::plain_name(&game.name);
            if name.is_empty() {
                format!("id:{}", game.id)
            } else {
                format!("name:{}", short(&name, 200))
            }
        });
        // Two copies of a game that save in different folders have their own backups.
        let same = scope(profile).map(|scope| self.all_shelves(&scope, &key));
        let same: HashSet<String> = same.into_iter().flatten().map(|one| one.1).collect();
        let taken = lock(&self.state)
            .games
            .iter()
            .filter(|(other, state)| {
                **other != slot
                    && other.starts_with(&format!("{profile}\n"))
                    && state.key.as_ref().is_some_and(|key| same.contains(key))
            })
            .map(|(other, state)| (other.clone(), state.clone()))
            .collect::<Vec<_>>();
        let looks = lock(&self.looks);
        // Folders that are away now, or a game that left the library, still keep their name.
        let clash = taken.iter().any(|(other, state)| {
            let now = looks.get(other).map(|looked| paths(&looked.found.roots));
            !mine.is_empty() && now.as_deref() != Some(mine) && state.folders != mine
        });
        if clash {
            format!("{key}@{}", game.id)
        } else {
            // The same saves under another entry of the library: they go on with its backups.
            let other = taken.into_iter().filter_map(|(_, state)| state.key);
            other
                .min_by_key(|other| (*other != key, other.clone()))
                .unwrap_or(key)
        }
    }

    // --- looking at saves

    pub(crate) fn collect(&self, roots: &[Root], cancel: &Arc<AtomicBool>) -> SaveResult<Looks> {
        roots.iter().map(|root| root.look(cancel)).collect()
    }
    pub(crate) fn look(&self, profile: &str, game: &SaveGame) -> Looked {
        let slot = game_slot(profile, &game.id);
        let custom = self.game_state(&slot).custom;
        let cancel = Arc::default();
        let found = self.with_finder(profile, |finder| finder.find(game, &custom, &cancel));
        let looks = self.collect(&found.roots, &cancel);
        let looked = Looked {
            empty: looks
                .as_ref()
                .is_ok_and(|looks| looks.iter().all(|look| look.files.is_empty())),
            stamp: looks.ok().map(|looks| stamp(&found.roots, &looks)),
            found: Arc::new(found),
        };
        lock(&self.looks).insert(slot.clone(), looked.clone());
        self.prove(profile, game, &slot);
        looked
    }
    /// Finds out whether the backup these saves come from is really here.
    fn prove(&self, profile: &str, game: &SaveGame, slot: &str) {
        let Ok(scope) = scope(profile) else {
            return;
        };
        let history = self.history(&scope, &self.key(profile, game)).0;
        let head = self.head(slot, &history).filter(|id| {
            match history.notes.get(id).map(|note| &note.record) {
                Some(Some(record)) => self.here(&scope, id, record),
                // Deleted because there is a later one. Without that one these saves have none.
                Some(None) => history.others(Some(id), None) != Others::None,
                None => false,
            }
        });
        match head {
            Some(id) => self.settled(slot, &id),
            None => {
                lock(&self.solid).remove(slot);
            }
        }
    }
    pub(crate) fn settled(&self, slot: &str, id: &str) {
        lock(&self.solid).insert(slot.into(), id.into());
    }
    /// A backup with all its contents in the folder on this computer.
    pub(crate) fn here(&self, scope: &str, id: &str, record: &Record) -> bool {
        let slip = Slip {
            order: record.order,
            id: id.into(),
            gone: false,
        };
        let game = files::digest(record.key.as_bytes());
        self.local.lists(scope, &game, &slip)
            && self.local.tree(record).is_ok_and(|tree| {
                let mut files = tree.files.iter();
                files.all(|file| self.local.has(&file.sha, file.bytes))
            })
    }
    /// The backup the saves here come from. Records are written before `state.json`: after a cut in
    /// between, the line goes on from the newest one this computer made.
    pub(crate) fn head(&self, slot: &str, history: &History) -> Option<String> {
        let known = self
            .game_state(slot)
            .head
            .filter(|id| history.notes.contains_key(id));
        let from = known.as_ref().map(|id| (history.notes[id].order, id));
        let device = lock(&self.state).device.clone();
        let mut own: Vec<(u64, &String)> = history
            .notes
            .values()
            .filter(|note| {
                let own = |record: &Record| record.device.id == device;
                note.record.as_ref().is_some_and(own)
                    && history.places[&note.id].iter().any(String::is_empty)
            })
            .map(|note| (note.order, &note.id))
            .filter(|one| from.is_none_or(|from| *one > from))
            .collect();
        own.sort();
        let newer = own.into_iter().rev().find(|(_, id)| {
            let known = known.as_deref();
            known.is_none_or(|known| history.line(id).contains(known))
        });
        newer.map(|(_, id)| id.clone()).or(known)
    }

    // --- history

    pub(crate) fn note(
        &self,
        vault: &Vault,
        scope: &str,
        game: &str,
        slip: &Slip,
    ) -> SaveResult<Note> {
        let name = format!("{}{}", slip.id, if slip.gone { ".gone" } else { "" });
        if let Some(note) = lock(&self.known).get(&name) {
            return Ok(note.clone());
        }
        let note = vault.note(scope, game, slip)?;
        lock(&self.known).insert(name, note.clone());
        Ok(note)
    }
    /// From this computer and the last visit to every other folder. Asks no server.
    pub(crate) fn history(&self, scope: &str, key: &str) -> (History, u32) {
        self.read_shelves(scope, &self.shelves(scope, key))
    }
    pub(crate) fn read_shelves(
        &self,
        scope: &str,
        shelves: &BTreeMap<String, String>,
    ) -> (History, u32) {
        let mut history = History::default();
        let mut damaged = 0;
        for game in shelves.keys() {
            for slip in self.local.slips(scope, game).unwrap_or_default() {
                match self.note(&self.local, scope, game, &slip) {
                    Ok(note) => history.add("", [note]),
                    Err(_) => damaged += 1,
                }
            }
            for (id, live) in lock(&self.live).iter() {
                let (notes, bad) = live.notes(scope, game);
                history.add(id, notes);
                damaged += bad;
            }
        }
        (history, damaged)
    }

    // --- backing up

    /// Reads the saves twice and keeps them only when nothing moved in between. The caller holds
    /// `gate`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn take(
        self: &Arc<Self>,
        target: &Target,
        owner: &str,
        roots: &[Root],
        kind: SaveKind,
        label: &str,
        mut parents: Vec<String>,
        history: &History,
        op: &mut Op,
    ) -> SaveResult<(Taken, bool, String)> {
        op.phase = SavePhase::Looking;
        op.tell();
        let looks = self.collect(roots, &op.cancel)?;
        let sure = op.sure.take();
        let whose = |looks: &Vec<files::Look>| match &sure {
            Some(sure) => self.whose(sure, roots, looks).map(Some),
            None => Ok(None),
        };
        let before = whose(&looks)?;
        let count: usize = looks.iter().map(|look| look.files.len()).sum();
        let total: u64 = looks
            .iter()
            .flat_map(|look| &look.files)
            .map(|file| file.bytes)
            .sum();
        if count == 0 {
            return Err("save_empty");
        }
        op.begin(SavePhase::Copying, count, total);
        let mut tree = Tree::default();
        let mut added = 0;
        for (at, (root, look)) in roots.iter().zip(&looks).enumerate() {
            for file in &look.files {
                let path = root.path.join(&file.path);
                let before = op.bytes;
                let (bytes, sha) = files::hash_file(&path, &op.cancel.clone(), &mut |more| {
                    op.bytes += more;
                    op.tell();
                })?;
                if bytes != file.bytes {
                    return Err("save_changed");
                }
                op.bytes = before + bytes;
                if self
                    .local
                    .add(&path, bytes, &sha, &op.cancel.clone(), &mut |_| op.tell())?
                {
                    added += bytes;
                }
                op.files += 1;
                op.tell();
                tree.files.push(TreeFile {
                    root: at as u32,
                    path: file.path.clone(),
                    bytes,
                    sha,
                    modified: file.modified,
                });
            }
            tree.dirs.extend(look.dirs.iter().map(|path| TreeDir {
                root: at as u32,
                path: path.clone(),
            }));
        }
        op.begin(SavePhase::Checking, count, total);
        if self.collect(roots, &op.cancel)? != looks || whose(&looks)? != before {
            return Err("save_changed");
        }
        if let Some(used) = lock(&self.used).as_mut() {
            *used += added;
        }
        let stamp = stamp(roots, &looks);
        let content = tree.content();
        if op.unless_kept.is_some() {
            if let Some(kept) = self.kept(&target.key, &content)? {
                op.unless_kept = Some(kept);
                return Err("save_kept");
            }
        }
        let bytes = serde_json::to_vec(&tree).map_err(|_| "save_record")?;
        // The same saves again, unless the person gave this moment a name.
        if label.is_empty() {
            let made = self.game_state(&target.slot).made;
            let made = made.filter(|(_, last)| *last == content).map(|(id, _)| id);
            // The first backup here can be one another computer made already.
            let known: Vec<String> = if parents.is_empty() {
                history
                    .ends()
                    .into_iter()
                    .map(|note| note.id.clone())
                    .collect()
            } else {
                parents.clone()
            };
            for id in made.into_iter().chain(known) {
                if let Some(record) = history.record(&id).filter(|r| r.content == content) {
                    if files::digest(&bytes) == record.tree {
                        self.local.add_bytes(&bytes)?;
                    }
                    // Without a copy here it would be gone with the other place.
                    if self.adopt(target, owner, &id, record, op).is_err() {
                        files::canceled(&op.cancel)?;
                        if !parents.contains(&id) {
                            parents.push(id);
                        }
                        continue;
                    }
                    let taken = Taken {
                        id,
                        record: record.clone(),
                    };
                    return Ok((taken, false, stamp));
                }
            }
        }
        let created = self.host.now();
        let record = Record {
            version: 1,
            key: target.key.clone(),
            game: short(&target.game.name, 300),
            label: short(label, 240),
            kind,
            created,
            order: next_order(
                created,
                parents
                    .iter()
                    .filter_map(|id| Some(history.notes.get(id)?.order)),
            ),
            parents,
            device: self.device(),
            os: self
                .with_finder(owner, |finder| finder.os(&target.game))
                .name()
                .into(),
            roots: roots
                .iter()
                .map(|root| RootMeta {
                    token: root.token.clone(),
                    original: files::shown(&root.path),
                    pattern: root.pattern.clone(),
                    user: root.user.clone(),
                })
                .collect(),
            tree: self.local.add_bytes(&bytes)?,
            content,
            files: count as u32,
            bytes: total,
        };
        files::canceled(&op.cancel)?;
        let id = self.keep(owner, &record)?;
        Ok((Taken { id, record }, true, stamp))
    }
    /// Writes a record for this computer's profile.
    pub(crate) fn keep(&self, profile: &str, record: &Record) -> SaveResult<String> {
        let scope = scope(profile)?;
        let owner = match profile {
            crate::whose::NOBODY => crate::whose::NOBODYS_NAME.into(),
            _ => self.known_scopes().remove(&scope).unwrap_or_default(),
        };
        self.local.label(
            &scope,
            &owner,
            &Named {
                key: record.key.clone(),
                name: record.game.clone(),
            },
        )?;
        self.learn(&scope, &record.key);
        Ok(self.local.write(&scope, record)?.id)
    }
    fn back_up(
        self: &Arc<Self>,
        profile: &str,
        id: &str,
        kind: SaveKind,
        label: &str,
        operation: &str,
        proof: Proof,
    ) -> SaveResult<Option<SaveBackup>> {
        let game = self.game(profile, id)?;
        let slot = game_slot(profile, id);
        let _hold = self.hold(&slot)?;
        let automatic = kind == SaveKind::Automatic;
        let left = proof == Proof::Left;
        let running = self.host.running(&game);
        if running && !left {
            return Err("save_running");
        }
        self.try_again(&slot);
        if self.game_state(&slot).mixed {
            return Err("save_recovery");
        }
        let free = self.host.free(self.local.dir());
        let low = free.is_some_and(|free| free < LOW_SPACE);
        self.low.store(low, Ordering::Relaxed);
        if automatic && low {
            return Err("save_space");
        }
        let looked = self.look(profile, &game);
        if looked.found.ask {
            return Err("save_choose");
        }
        if looked.found.roots.is_empty() {
            return Err("save_empty");
        }
        let target = Target {
            scope: scope(profile)?,
            own: true,
            key: self.key(profile, &game),
            game: game.clone(),
            slot: slot.clone(),
            in_library: true,
        };
        let (history, _) = self.history(&target.scope, &target.key);
        let mut op = Op::new(self, operation, id);
        let _gate = self.gate();
        let mut head: Vec<String> = self.head(&slot, &history).into_iter().collect();
        if proof != Proof::Asked {
            let last = head.first().and_then(|id| history.record(id));
            op.sure = Some(crate::whose::Sure {
                profile: profile.into(),
                made: true,
                left,
                // The clockwork waited already.
                still: match running {
                    true => Some(crate::whose::STILL_RUNNING),
                    false => (left || !automatic).then_some(crate::whose::STILL),
                },
                known: last
                    .and_then(|record| self.local.tree(record).ok())
                    .unwrap_or_default(),
            });
        }
        // Another computer has the same saves, further on: the new ones go on from there too.
        if let Some(id) = head.first() {
            let content = history.record(id).map(|record| record.content.as_str());
            if let Others::Same(id) = history.others(Some(id), content) {
                head.push(id);
            }
        }
        let roots = &looked.found.roots;
        let taken = self.take(
            &target, profile, roots, kind, label, head, &history, &mut op,
        );
        // While the game runs its saves only pass by; the look after it is closed keeps them.
        let settled = !running && (left || self.is_open(profile));
        if taken.as_ref().err() == Some(&"save_whose") && settled {
            self.keep_unsure(&target, &looked, &mut op)?;
            drop(op);
            drop(_gate);
            self.kick_all();
            self.news(profile, Some(id));
            return Err("save_whose");
        }
        let (mut taken, new, stamp) = taken?;
        // Another computer, or the same game under another entry, already has exactly these.
        if !new {
            if let Others::Same(id) = history.others(Some(&taken.id), Some(&taken.record.content)) {
                if let Some(record) = history.record(&id) {
                    if self.adopt(&target, profile, &id, record, &mut op).is_ok() {
                        taken = Taken {
                            id: id.clone(),
                            record: record.clone(),
                        };
                    }
                }
            }
        }
        let was_here = |id| {
            let places = history.places.get(id);
            places.is_some_and(|places| places.iter().any(String::is_empty))
        };
        let copied = new || !was_here(&taken.id);
        self.settled(&slot, &taken.id);
        self.change(|state| {
            let entry = state.games.entry(slot).or_default();
            entry.key = Some(target.key.clone());
            entry.head = Some(taken.id.clone());
            entry.folders = paths(&looked.found.roots);
            entry.made = Some((taken.id.clone(), taken.record.content.clone()));
            entry.seen = Some(stamp);
            entry.unsure = None;
            entry.problem = None;
            entry.dismissed = false;
        })?;
        drop(op);
        drop(_gate);
        if new && lock(&self.state).settings.tidy {
            let _ = self.tidy(&target);
        }
        if copied {
            self.kick_all();
        }
        self.news(profile, Some(id));
        let (history, _) = self.history(&target.scope, &target.key);
        Ok(new.then(|| {
            self.shown(
                &taken.id,
                &taken.record,
                &history,
                Some(&taken.record.content),
            )
        }))
    }
    pub fn backup(
        self: &Arc<Self>,
        profile: &SaveProfile,
        id: &str,
        label: &str,
        operation: &str,
    ) -> SaveResult<Option<SaveBackup>> {
        self.back_up(
            &profile.id,
            id,
            SaveKind::Manual,
            label,
            operation,
            Proof::Asked,
        )
    }
    /// For another app that saves everything without anybody looking: only what was surely made
    /// while this profile was open. "save_whose" otherwise.
    pub fn backup_sure(
        self: &Arc<Self>,
        profile: &SaveProfile,
        id: &str,
        label: &str,
        operation: &str,
    ) -> SaveResult<Option<SaveBackup>> {
        self.back_up(
            &profile.id,
            id,
            SaveKind::Manual,
            label,
            operation,
            Proof::Open,
        )
    }
    /// Whether the dates can be believed: no jump of more than a week in the last 30 days. A week
    /// or more without Pier looks the same and only means that nothing is thinned out for a while.
    fn sure_of_the_date(&self) -> bool {
        const DAY: u64 = 24 * 3600 * 1000;
        let (now, clock) = (self.host.now(), self.host.clock());
        let mut calendar = lock(&self.calendar);
        let passed = calendar.clock.map_or(0, |last| clock.saturating_sub(last));
        let jump = calendar.seen > 0 && now.abs_diff(calendar.seen + passed) > 7 * DAY;
        if jump {
            calendar.jumped = Some(now);
        }
        let over = |at: u64| now.saturating_sub(at) > 30 * DAY;
        if calendar.jumped.is_some_and(over) {
            calendar.jumped = None;
        }
        (calendar.seen, calendar.clock) = (now, Some(clock));
        let mut sure = calendar.jumped.is_none();
        if jump || calendar.saved == 0 || now.abs_diff(calendar.saved) > LOOK_EVERY {
            calendar.saved = now;
            let kept = serde_json::to_vec(&*calendar)
                .map_err(|_| "save_record")
                .and_then(|bytes| files::write_small(&self.data.join("calendar.json"), &bytes));
            sure &= kept.is_ok();
        }
        sure
    }
    fn tidy(self: &Arc<Self>, target: &Target) -> SaveResult<()> {
        if !self.sure_of_the_date() {
            return Ok(());
        }
        let (history, _) = self.history(&target.scope, &target.key);
        let keep = self.in_use();
        let go = history::tidy(&history, &keep, self.host.now());
        for id in &go {
            self.forget(target, &history, id)?;
        }
        if !go.is_empty() {
            self.clean_later();
        }
        Ok(())
    }
    /// Backups that the saves here come from, and those for Undo.
    fn in_use(&self) -> HashSet<String> {
        lock(&self.state)
            .games
            .values()
            .flat_map(|game| game.head.iter().chain(&game.undo).cloned())
            .collect()
    }
    pub(crate) fn forget(&self, target: &Target, history: &History, id: &str) -> SaveResult<()> {
        let note = history.notes.get(id).ok_or("save_record")?;
        let record = note.record.as_ref().ok_or("save_record")?;
        let shelf = files::digest(record.key.as_bytes());
        let gone = Gone {
            parents: note.parents.clone(),
        };
        // The marker stays here; every visit to another folder takes it along.
        self.local
            .forget(&target.scope, &shelf, id, note.order, &gone)
    }
    pub(crate) fn clean_later(self: &Arc<Self>) {
        let service = self.clone();
        std::thread::spawn(move || service.clean_now());
    }
    pub(crate) fn clean_now(&self) {
        // The other program may be storing contents nobody names yet. The next one cleans up.
        let Ok(_turn) = self.turn() else {
            return;
        };
        let _alone = self.gate.write().unwrap_or_else(|e| e.into_inner());
        let _ = self.local.clean(Duration::ZERO, &Arc::default());
        *lock(&self.used) = None;
    }
    pub fn delete(
        self: &Arc<Self>,
        profile: &SaveProfile,
        target: &SaveTarget,
        id: &str,
    ) -> SaveResult<()> {
        if profile.child {
            return Err("save_child");
        }
        let _turn = self.turn()?;
        let target = self.target(profile, target)?;
        let (history, _) = if target.own {
            self.history(&target.scope, &target.key)
        } else {
            (self.read_foreign(&target.scope, &target.key).0, 0)
        };
        let record = history.record(id).ok_or("save_record")?;
        // The last one of every computer stays, also when it is a restored older one.
        let newest = history.ends().iter().any(|end| {
            end.id == id
                || end
                    .record
                    .as_ref()
                    .is_some_and(|r| r.content == record.content)
        });
        let head = lock(&self.state)
            .games
            .values()
            .any(|game| game.head.as_deref() == Some(id));
        if newest || head {
            return Err("save_newest");
        }
        self.forget(&target, &history, id)?;
        self.change(|state| {
            for game in state.games.values_mut() {
                if game.undo.as_deref() == Some(id) {
                    game.undo = None;
                }
            }
        })?;
        self.clean_later();
        self.kick_all();
        self.news(&profile.id, None);
        Ok(())
    }

    // --- what the window shows

    pub(crate) fn shown(
        &self,
        id: &str,
        record: &Record,
        history: &History,
        current: Option<&str>,
    ) -> SaveBackup {
        let places = history.places.get(id).cloned().unwrap_or_default();
        let earlier = record
            .parents
            .iter()
            .filter_map(|id| history.record(id))
            .map(|parent| parent.created)
            .max();
        SaveBackup {
            id: id.into(),
            game_name: record.game.clone(),
            label: record.label.clone(),
            kind: record.kind.clone(),
            created_at: record.created,
            clock_odd: earlier.is_some_and(|earlier| earlier > record.created + 60_000)
                || record.created > self.host.now() + 24 * 3600 * 1000,
            device: record.device.clone(),
            files: record.files,
            bytes: record.bytes,
            local: places.iter().any(String::is_empty),
            places: places.into_iter().filter(|id| !id.is_empty()).collect(),
            classic: false,
            current: current == Some(&record.content),
        }
    }
    pub fn list(
        self: &Arc<Self>,
        profile: &SaveProfile,
        target: &SaveTarget,
        offset: u32,
        limit: u32,
        classic_vault: &str,
    ) -> SaveResult<SaveBackupPage> {
        let target = self.target(profile, target)?;
        let mut away = self.away();
        let (mut history, mut damaged) = self.history(&target.scope, &target.key);
        if !target.own {
            let (found, missing) = self.read_foreign(&target.scope, &target.key);
            history = found;
            away = missing;
        }
        let state = self.game_state(&target.slot);
        let stamp = lock(&self.looks)
            .get(&target.slot)
            .and_then(|looked| looked.stamp.clone());
        let current = state
            .head
            .as_ref()
            .filter(|_| target.own && stamp == state.seen)
            .and_then(|head| history.record(head))
            .map(|record| record.content.clone());
        let mut items: Vec<(u64, SaveBackup)> = history
            .listed()
            .into_iter()
            .map(|(id, record)| {
                (
                    record.order,
                    self.shown(id, record, &history, current.as_deref()),
                )
            })
            .collect();
        if target.own {
            let (old, bad) = classic::list(classic_vault, &target.scope, &target.game.id);
            damaged += bad;
            for one in old {
                let mut shown = self.shown(&one.id, &one.record, &History::default(), None);
                shown.classic = true;
                shown.local = true;
                items.push((one.record.order, shown));
            }
            items.sort_by_key(|(order, _)| std::cmp::Reverse(*order));
        }
        Ok(SaveBackupPage {
            total: items.len() as u32,
            items: items
                .into_iter()
                .skip(offset as usize)
                .take(limit.min(1000) as usize)
                .map(|(_, item)| item)
                .collect(),
            away,
            damaged,
        })
    }
    pub(crate) fn status(&self, profile: &str, game: &SaveGame) -> SaveGameStatus {
        let slot = game_slot(profile, &game.id);
        let state = self.game_state(&slot);
        let looked = lock(&self.looks).get(&slot).cloned();
        let key = self.key(profile, game);
        let (history, _) = scope(profile)
            .map(|scope| self.history(&scope, &key))
            .unwrap_or_default();
        let listed = history.listed();
        let place_ids: Vec<String> = lock(&self.state)
            .places
            .iter()
            .map(|place| place.id.clone())
            .collect();
        let waiting = history
            .notes
            .values()
            .filter(|note| note.record.is_some())
            .filter(|note| {
                let has = &history.places[&note.id];
                has.iter().any(String::is_empty)
                    && place_ids.iter().any(|place| !has.contains(place))
            })
            .count() as u32;
        let mut status = SaveGameStatus {
            game_id: game.id.clone(),
            key,
            name: game.name.clone(),
            state: SaveState::Searching,
            problem: state.problem.clone(),
            folders: Vec::new(),
            suggestions: Vec::new(),
            registry: Vec::new(),
            backups: listed.len() as u32,
            last_backup_at: listed.first().map(|(_, record)| record.created),
            waiting,
            other: None,
            undo: state.undo.clone().filter(|id| history.record(id).is_some()),
            too_big: listed.first().and_then(|(id, _)| self.too_big(id)),
            unsure: None,
        };
        let Some(looked) = looked else {
            return status;
        };
        let found = &looked.found;
        let shown = if found.roots.is_empty() {
            &found.accepted
        } else {
            &found.roots
        };
        status.folders = shown
            .iter()
            .filter(|root| root.exists || root.kind != SaveFolderKind::Store)
            .map(Root::folder)
            .collect();
        status.folders.dedup();
        status.registry = found.registry.clone();
        status.suggestions = found.suggestions.clone();
        let full = !looked.empty && !found.roots.is_empty();
        let head = self.head(&slot, &history);
        let head = head.as_deref();
        let seen = looked.stamp == state.seen && head == state.head.as_deref();
        let changed = full && (head.is_none() || !seen);
        let here = head.is_some() && lock(&self.solid).get(&slot).map(String::as_str) == head;
        let content = match head {
            Some(head) => history.record(head).map(|record| record.content.as_str()),
            None => full.then_some("not backed up yet"),
        };
        let others = history.others(head, content);
        if let Others::Newer(id) | Others::Apart(id) = &others {
            status.other = history.record(id).map(|record| SaveOther {
                backup_id: id.clone(),
                device: record.device.clone(),
                created_at: record.created,
            });
        }
        let changed_first = head.is_none() && changed;
        status.state = if state.off {
            SaveState::Off
        } else if state.problem.is_some() {
            SaveState::Problem
        } else if found.ask && !state.dismissed {
            SaveState::Ask
        } else if found.ask {
            SaveState::NotFound
        } else {
            match others {
                // Not compared yet: the first backup does that.
                _ if changed_first => SaveState::Changed,
                Others::Newer(_) if !changed => SaveState::NewerElsewhere,
                Others::Newer(_) | Others::Apart(_) => SaveState::Conflict,
                _ if changed => SaveState::Changed,
                // Only what can be brought back from this computer is safe.
                _ if full && !here => SaveState::Changed,
                _ if full => SaveState::Safe,
                _ if found.known() => SaveState::NoSavesYet,
                _ if !found.registry.is_empty() => SaveState::Registry,
                _ => SaveState::NotFound,
            }
        };
        if status.state == SaveState::Changed {
            let now = state
                .unsure
                .filter(|one| Some(&one.stamp) == looked.stamp.as_ref());
            status.unsure = now.map(|one| SaveUnsure {
                copied_at: one.copied_at,
            });
        }
        status
    }
    pub fn overview(&self, profile: &SaveProfile) -> SaveOverview {
        // Without it: what is known here, or nothing when a newer program is at it.
        let _ = self.refresh();
        let (settings, games) = {
            let state = lock(&self.state);
            let newer = self.newer.load(Ordering::Relaxed);
            let games = state
                .people
                .get(&profile.id)
                .filter(|_| !newer)
                .map(|person| person.games.clone());
            (state.settings.clone(), games.unwrap_or_default())
        };
        let list = self.the_list();
        SaveOverview {
            settings,
            notice: self.notice(),
            device: self.device(),
            local_folder: files::shown(self.local.dir()),
            free_bytes: self.host.free(self.local.dir()),
            used_bytes: *lock(&self.used),
            low_space: self.low.load(Ordering::Relaxed),
            places: self.shown_places(),
            github: self.shown_github(profile),
            games: games
                .iter()
                .map(|game| self.status(&profile.id, game))
                .collect(),
            list: SaveListInfo {
                games: list.entries.len() as u32,
                checked_at: (list.checked_at > 0).then_some(list.checked_at),
            },
        }
    }

    // --- choices of the person

    pub fn set_library(&self, profile: &SaveProfile, games: Vec<SaveGame>) -> SaveResult<()> {
        self.library(profile, games, false).map(|_| ())
    }
    /// Only when nobody else is known here. False: somebody is, and nothing changed.
    pub fn set_library_alone(
        &self,
        profile: &SaveProfile,
        games: Vec<SaveGame>,
    ) -> SaveResult<bool> {
        self.library(profile, games, true)
    }
    fn library(
        &self,
        profile: &SaveProfile,
        games: Vec<SaveGame>,
        alone: bool,
    ) -> SaveResult<bool> {
        scope(&profile.id)?;
        if games.len() > 100_000
            || games
                .iter()
                .any(|game| game.id.is_empty() || game.id.len() > 400)
        {
            return Err("save_record");
        }
        let slots: Vec<String> = games
            .iter()
            .map(|game| game_slot(&profile.id, &game.id))
            .collect();
        let mut taken = true;
        self.change(|state| {
            taken = !alone || state.people.keys().all(|id| *id == profile.id);
            if !taken {
                return;
            }
            state.active = Some(profile.id.clone());
            let person = state.people.entry(profile.id.clone()).or_default();
            person.name = short(&profile.name, 100);
            person.child = profile.child;
            person.games = games;
        })?;
        if !taken {
            return Ok(false);
        }
        let mut clockwork = lock(&self.clockwork);
        clockwork.queue.retain(|slot| !slots.contains(slot));
        clockwork.queue.extend(slots);
        Ok(true)
    }
    pub fn set_settings(&self, profile: &SaveProfile, settings: SaveSettings) -> SaveResult<()> {
        if profile.child {
            return Err("save_child");
        }
        self.change(|state| {
            state.settings = settings;
            state.mended = None;
        })?;
        lock(&self.clockwork).next_round = 0;
        self.news(&profile.id, None);
        Ok(())
    }
    pub fn choose_folders(
        &self,
        profile: &SaveProfile,
        id: &str,
        chosen: &[String],
    ) -> SaveResult<SaveGameStatus> {
        if profile.child {
            return Err("save_child");
        }
        let game = self.game(&profile.id, id)?;
        let mut custom: Vec<PathBuf> = Vec::new();
        for path in chosen.iter().take(50) {
            let path = self.with_finder(&profile.id, |f| f.allowed(&game, Path::new(path)))?;
            if custom
                .iter()
                .any(|one| files::inside(one, &path) || files::inside(&path, one))
            {
                return Err("save_nested");
            }
            custom.push(path);
        }
        let slot = game_slot(&profile.id, id);
        self.change(|state| {
            let entry = state.games.entry(slot.clone()).or_default();
            entry.custom = custom;
            entry.dismissed = false;
            entry.problem = None;
            entry.seen = None;
        })?;
        self.look(&profile.id, &game);
        self.soon(&slot, 0);
        self.news(&profile.id, Some(id));
        Ok(self.status(&profile.id, &game))
    }
    pub fn dismiss(&self, profile: &SaveProfile, id: &str) -> SaveResult<()> {
        self.game(&profile.id, id)?;
        self.change(|state| {
            state
                .games
                .entry(game_slot(&profile.id, id))
                .or_default()
                .dismissed = true;
        })?;
        self.news(&profile.id, Some(id));
        Ok(())
    }
    pub fn set_game(&self, profile: &SaveProfile, id: &str, on: bool) -> SaveResult<()> {
        if profile.child {
            return Err("save_child");
        }
        self.game(&profile.id, id)?;
        let slot = game_slot(&profile.id, id);
        self.change(|state| state.games.entry(slot.clone()).or_default().off = !on)?;
        if on {
            lock(&self.clockwork).queue.push_front(slot);
        }
        self.news(&profile.id, Some(id));
        Ok(())
    }
    /// The app fetches the list; see `list::URL`.
    pub fn list_etag(&self) -> (String, u64) {
        let list = self.list.read().unwrap_or_else(|e| e.into_inner());
        (list.etag.clone(), list.checked_at)
    }
    pub fn keep_list(&self) -> SaveResult<()> {
        let list = List::unchanged(&self.data.join("list.json"), self.host.now())?;
        *self.list.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(list);
        self.sort_kin();
        Ok(())
    }
    pub fn accept_list(&self, yaml: &str, etag: &str) -> SaveResult<()> {
        let list = List::accept(&self.data.join("list.json"), yaml, etag, self.host.now())?;
        *self.list.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(list);
        self.sort_kin();
        lock(&self.clockwork).next_round = 0;
        Ok(())
    }

    // --- the clockwork

    /// A game started from Pier is over.
    pub fn game_ended(&self, profile: &str, id: &str) {
        self.soon(&game_slot(profile, id), QUIET_CLOSED);
    }
    /// The same for a console game, which is known by its file.
    pub fn console_ended(&self, profile: Option<&str>, rom: &Path) {
        let slots: Vec<String> = {
            let state = lock(&self.state);
            let who = profile.map(String::from).or(state.active.clone());
            state
                .people
                .iter()
                .filter(|(id, _)| Some(*id) == who.as_ref())
                .flat_map(|(id, person)| person.games.iter().map(move |game| (id, game)))
                .filter(|(_, game)| {
                    let own = game.rom_path.as_ref();
                    own.is_some_and(|own| files::path_key(Path::new(own)) == files::path_key(rom))
                })
                .map(|(id, game)| game_slot(id, &game.id))
                .collect()
        };
        for slot in slots {
            self.soon(&slot, QUIET_CLOSED);
        }
    }
    fn soon(&self, slot: &str, wait: u64) {
        let due = Due {
            at: self.host.clock() + wait,
            stamp: None,
            quiet: QUIET_CLOSED,
        };
        lock(&self.clockwork).due.insert(slot.into(), due);
    }
    /// Call this every few seconds. Never waits: looking and backing up happen on one other
    /// thread, and the next calls leave it alone until it is done.
    pub fn tick(self: &Arc<Self>) {
        let clock = self.host.clock();
        if self.refresh() == Err("save_newer") {
            return;
        }
        self.sure_of_the_date();
        self.visit_places(clock);
        self.visit_github(clock);
        if std::mem::replace(&mut lock(&self.clockwork).working, true) {
            return;
        }
        let working = Working(self.clone());
        std::thread::spawn(move || working.0.work(clock));
    }
    fn work(self: &Arc<Self>, clock: u64) {
        self.mend_others();
        let (automatic, active) = {
            let state = lock(&self.state);
            (state.settings.automatic, state.active.clone())
        };
        let ready: Vec<String> = {
            let mut clockwork = lock(&self.clockwork);
            if clock >= clockwork.next_round {
                clockwork.next_round = clock + LOOK_EVERY;
                let slots: Vec<String> = active
                    .iter()
                    .filter_map(|id| Some((id, lock(&self.state).people.get(id)?.games.clone())))
                    .flat_map(|(id, games)| {
                        games
                            .into_iter()
                            .map(|game| game_slot(id, &game.id))
                            .collect::<Vec<_>>()
                    })
                    .collect();
                for slot in slots {
                    if !clockwork.queue.contains(&slot) {
                        clockwork.queue.push_back(slot);
                    }
                }
            }
            if !automatic {
                clockwork.due.clear();
            }
            clockwork
                .due
                .iter()
                .filter(|(_, due)| due.at <= clock)
                .map(|(slot, _)| slot.clone())
                .collect()
        };
        self.leave(automatic, active, clock);
        for (at, slot) in ready.iter().enumerate() {
            if at > 0 {
                crate::share::breathe();
            }
            self.due(slot, clock);
        }
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(400) {
            let Some(slot) = lock(&self.clockwork).queue.pop_front() else {
                break;
            };
            self.round(&slot, automatic, clock);
        }
        if lock(&self.used).is_none() {
            let used = self.local.used();
            *lock(&self.used) = Some(used);
        }
    }
    pub(crate) fn split<'a>(&self, slot: &'a str) -> Option<(&'a str, SaveGame)> {
        let (profile, id) = slot.split_once('\n')?;
        Some((profile, self.game(profile, id).ok()?))
    }
    /// One game of the regular round.
    fn round(self: &Arc<Self>, slot: &str, automatic: bool, clock: u64) {
        let Some((profile, game)) = self.split(slot) else {
            return;
        };
        if lock(&self.cut).contains_key(slot) {
            if let Ok(_hold) = self.hold(slot) {
                self.try_again(slot);
            }
        }
        let before = lock(&self.looks)
            .get(slot)
            .map(|looked| looked.stamp.clone());
        let looked = self.look(profile, &game);
        if before != Some(looked.stamp.clone()) {
            self.news(profile, Some(&game.id));
        }
        let state = self.game_state(slot);
        if state.mixed {
            return;
        }
        if let (Some(head), true) = (&state.head, looked.stamp == state.seen) {
            self.follow(profile, &game, slot, head);
        }
        if !automatic || state.off || looked.found.ask || looked.empty {
            return;
        }
        let here = |head: &String| lock(&self.solid).get(slot) == Some(head);
        if looked.found.roots.is_empty()
            || looked.stamp == state.seen && self.game_state(slot).head.is_some_and(|id| here(&id))
        {
            return;
        }
        lock(&self.clockwork).due.entry(slot.into()).or_insert(Due {
            at: clock + QUIET_OUTSIDE,
            stamp: looked.stamp,
            quiet: QUIET_OUTSIDE,
        });
    }
    /// Another computer has the same saves, further on: this one is there too, once it has a copy.
    fn follow(self: &Arc<Self>, profile: &str, game: &SaveGame, slot: &str, head: &str) {
        let (Ok(scope), key) = (scope(profile), self.key(profile, game)) else {
            return;
        };
        let history = self.history(&scope, &key).0;
        let content = history.record(head).map(|record| record.content.as_str());
        let Others::Same(id) = history.others(Some(head), content) else {
            return;
        };
        let away = self.away();
        let near = history.places[&id]
            .iter()
            .any(|place| !away.contains(place));
        let (Some(record), true, Ok(_hold)) = (history.record(&id), near, self.hold(slot)) else {
            return;
        };
        let target = Target {
            scope,
            own: true,
            key,
            game: game.clone(),
            slot: slot.into(),
            in_library: true,
        };
        let mut op = Op::new(self, "", &game.id);
        let _gate = self.gate();
        if self.adopt(&target, profile, &id, record, &mut op).is_ok() {
            self.settled(slot, &id);
            let _ = self.change(|state| {
                state.games.entry(slot.into()).or_default().head = Some(id);
            });
            self.news(profile, Some(&game.id));
        }
    }
    /// A backup is due: only when the game is closed and its files stood still.
    fn due(self: &Arc<Self>, slot: &str, clock: u64) {
        let Some((profile, game)) = self.split(slot) else {
            lock(&self.clockwork).due.remove(slot);
            return;
        };
        // Somebody else is open now, or this person was not when it was made: nobody's.
        if self.game_state(slot).off || !self.is_open(profile) {
            lock(&self.clockwork).due.remove(slot);
            return;
        }
        let later = |wait: u64, stamp: Option<String>| {
            if let Some(due) = lock(&self.clockwork).due.get_mut(slot) {
                due.at = clock + wait;
                due.stamp = stamp;
            }
        };
        if self.host.running(&game) {
            return later(15_000, None);
        }
        let looked = self.look(profile, &game);
        let quiet = lock(&self.clockwork)
            .due
            .get(slot)
            .map(|due| (due.quiet, due.stamp.is_some() && due.stamp == looked.stamp));
        let Some((quiet, still)) = quiet else {
            return;
        };
        if !still && looked.stamp.is_some() {
            return later(quiet, looked.stamp);
        }
        match self.back_up(profile, &game.id, SaveKind::Automatic, "", "", Proof::Open) {
            Err("save_changed") | Err("save_busy") | Err("save_running") => later(quiet, None),
            result => {
                lock(&self.clockwork).due.remove(slot);
                self.note_fault(slot, result.err());
            }
        }
    }
    fn note_fault(&self, slot: &str, problem: Option<&str>) {
        let (Some(problem), Some((profile, id))) = (problem, slot.split_once('\n')) else {
            return;
        };
        // Not faults: nothing saved yet, or the page already asks, says why or shows the space.
        let plain = ["save_empty", "save_choose", "save_space", "save_whose"].contains(&problem);
        let _ = self.change(|state| {
            state.games.entry(slot.into()).or_default().problem =
                (!plain).then(|| problem.to_string());
        });
        self.news(profile, Some(id));
    }
    /// Another profile was opened: what the one before left is backed up before somebody plays on
    /// from it, without the usual wait.
    fn leave(self: &Arc<Self>, automatic: bool, active: Option<String>, clock: u64) {
        let games = |id: &String| {
            lock(&self.state)
                .people
                .get(id)
                .map(|one| one.games.clone())
        };
        let ready: Vec<String> = {
            let mut clockwork = lock(&self.clockwork);
            if clockwork.active != active {
                let before = std::mem::replace(&mut clockwork.active, active.clone());
                let mut left: Vec<String> = before
                    .iter()
                    .filter_map(|id| Some((id, games(id)?)))
                    .flat_map(|(id, games)| games.into_iter().map(|one| game_slot(id, &one.id)))
                    .collect();
                // The ones that are known to have changed come first.
                left.sort_by_key(|slot| !clockwork.due.contains_key(slot));
                clockwork
                    .left
                    .extend(left.into_iter().map(|slot| (slot, clock)));
            }
            if !automatic {
                clockwork.left.clear();
            }
            let ready = clockwork.left.iter().filter(|(_, at)| *at <= clock);
            ready.map(|(slot, _)| slot.clone()).collect()
        };
        let start = Instant::now();
        for slot in ready {
            if start.elapsed() > Duration::from_millis(400) {
                break;
            }
            let again = self.leave_one(&slot);
            let mut clockwork = lock(&self.clockwork);
            clockwork.left.retain(|(one, _)| *one != slot);
            if let Some(wait) = again {
                clockwork.left.push_back((slot, clock + wait));
            }
        }
    }
    /// How long until the next look at it; None when it is done.
    fn leave_one(self: &Arc<Self>, slot: &str) -> Option<u64> {
        let (profile, game) = self.split(slot)?;
        // Back again: the usual way.
        if self.game_state(slot).off || self.is_open(profile) {
            return None;
        }
        // A game that is still open saves once more when it is closed.
        let more = self.host.running(&game).then_some(15_000);
        let looked = self.look(profile, &game);
        if looked.found.ask || looked.empty || looked.stamp == self.game_state(slot).seen {
            return more;
        }
        match self.back_up(profile, &game.id, SaveKind::Automatic, "", "", Proof::Left) {
            Err("save_changed") | Err("save_busy") | Err("save_running") => Some(5_000),
            result => {
                self.note_fault(slot, result.err());
                more
            }
        }
    }
    /// The profiles of this computer and their games, for another app of the same person, and the
    /// one that is open.
    pub fn people(&self) -> SaveResult<(Vec<(SaveProfile, Vec<SaveGame>)>, Option<String>)> {
        self.refresh()?;
        let state = lock(&self.state);
        let people = state.people.iter().map(|(id, person)| {
            let profile = SaveProfile {
                id: id.clone(),
                name: person.name.clone(),
                child: person.child,
            };
            (profile, person.games.clone())
        });
        Ok((people.collect(), state.active.clone()))
    }
    /// The folder of the saves nobody can place, once there is one.
    fn nobodys(&self) -> Option<(String, String)> {
        let scope = scope(crate::whose::NOBODY).ok()?;
        let dir = self.local.dir().join("games").join(&scope);
        dir.is_dir()
            .then(|| (scope, crate::whose::NOBODYS_NAME.into()))
    }
    pub(crate) fn known_scopes(&self) -> BTreeMap<String, String> {
        lock(&self.state)
            .people
            .iter()
            .filter_map(|(id, person)| Some((scope(id).ok()?, person.name.clone())))
            .chain(self.nobodys())
            .collect()
    }
}
pub(crate) fn paths(roots: &[Root]) -> Vec<String> {
    let mut paths: Vec<_> = roots
        .iter()
        .map(|root| files::path_key(&root.path))
        .collect();
    paths.sort();
    paths.dedup();
    paths
}
pub(crate) fn stamp(roots: &[Root], looks: &[files::Look]) -> String {
    let mut parts: Vec<String> = roots
        .iter()
        .zip(looks)
        .map(|(root, look)| {
            let mut text = format!("{}\n", files::path_key(&root.path));
            for file in &look.files {
                text.push_str(&format!("{} {} {}\n", file.bytes, file.modified, file.path));
            }
            for dir in &look.dirs {
                text.push_str(&format!("{dir}/\n"));
            }
            text
        })
        .collect();
    parts.sort();
    files::digest(parts.concat().as_bytes())
}
#[cfg(test)]
impl Service {
    pub(crate) fn busy_work(&self) -> bool {
        lock(&self.clockwork).working
    }
}
