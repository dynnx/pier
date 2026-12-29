//! Other folders: another disk or a server. They can be off, slow or gone at any moment, so all
//! work on them happens on threads that nobody has to wait for.
use crate::{
    api::*,
    files::{self, SaveResult},
    history::History,
    service::{lock, scope, Service},
    state::Place,
    vault::{Gone, Named, Note, Slip, Vault, FOLDER},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

/// A visit that heard nothing for this long hangs on a dead share.
const STUCK: Duration = Duration::from_secs(30);
/// How long the window waits for an answer.
pub(crate) const PATIENCE: Duration = Duration::from_secs(8);
/// How often to look for backups of other computers.
const VISIT_EVERY: u64 = 5 * 60_000;
const RETRY: [u64; 3] = [60_000, 5 * 60_000, 15 * 60_000];

/// Sign of life of a thread, and the way to stop it.
pub(crate) struct Beat {
    last: Mutex<Instant>,
    pub bytes: AtomicU64,
    pub files: AtomicU64,
    pub stop: Arc<AtomicBool>,
}
impl Beat {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            last: Mutex::new(Instant::now()),
            bytes: AtomicU64::new(0),
            files: AtomicU64::new(0),
            stop: Arc::default(),
        })
    }
    pub fn beat(&self, bytes: u64) {
        *lock(&self.last) = Instant::now();
        self.bytes.fetch_add(bytes, Ordering::Relaxed);
    }
    fn idle(&self) -> Duration {
        lock(&self.last).elapsed()
    }
}
/// Runs `work` on its own thread and leaves it behind when it says nothing for `idle`.
pub(crate) fn patient<T: Send + 'static>(
    idle: Duration,
    cancel: &Arc<AtomicBool>,
    work: impl FnOnce(&Arc<Beat>) -> SaveResult<T> + Send + 'static,
    mut hear: impl FnMut(&Beat),
) -> SaveResult<T> {
    let beat = Beat::new();
    let (send, receive) = mpsc::channel();
    let own = beat.clone();
    std::thread::spawn(move || {
        let _ = send.send(work(&own));
    });
    loop {
        match receive.recv_timeout(Duration::from_millis(50)) {
            Ok(result) => {
                hear(&beat);
                return result;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err("save_read"),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        hear(&beat);
        if cancel.load(Ordering::Relaxed) {
            beat.stop.store(true, Ordering::Relaxed);
            return Err("save_canceled");
        }
        if beat.idle() > idle {
            beat.stop.store(true, Ordering::Relaxed);
            return Err("save_away");
        }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub(crate) struct Shelf {
    pub named: Option<Named>,
    /// By file name.
    pub notes: BTreeMap<String, Note>,
    pub bad: u32,
}
#[derive(Clone, Default, Serialize, Deserialize)]
pub(crate) struct Owner {
    pub name: String,
    pub games: BTreeMap<String, Shelf>,
}
/// What was in the folder at the last visit, so that a page can be shown while it is away.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Cache {
    pub seen_at: Option<u64>,
    pub owners: BTreeMap<String, Owner>,
}
struct Now {
    state: SavePlaceState,
    problem: Option<String>,
    free: Option<u64>,
    running: Option<Arc<Beat>>,
    kicked: bool,
    next: u64,
    fails: usize,
}
pub(crate) struct Live {
    file: PathBuf,
    pub cache: Mutex<Cache>,
    now: Mutex<Now>,
    /// Reads for the window that did not come back yet.
    reads: AtomicUsize,
    /// Contents there that were read or written since Pier started, so that each is read once and
    /// not at every visit.
    proved: Mutex<HashSet<String>>,
}
impl Live {
    pub fn load(data: &Path, id: &str) -> Arc<Self> {
        let file = data.join("seen").join(format!("{id}.json"));
        let cache: Cache = files::read_small(&file, 1 << 30)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Arc::new(Self {
            file,
            cache: Mutex::new(cache),
            now: Mutex::new(Now {
                state: SavePlaceState::Copying,
                problem: None,
                free: None,
                running: None,
                kicked: true,
                next: 0,
                fails: 0,
            }),
            reads: AtomicUsize::new(0),
            proved: Mutex::default(),
        })
    }
    fn save(&self, own: &HashSet<String>) {
        let mut cache = lock(&self.cache).clone();
        cache.owners.retain(|scope, _| own.contains(scope));
        self.write(&cache);
    }
    pub fn save_all(&self) {
        self.write(&lock(&self.cache).clone());
    }
    fn write(&self, cache: &Cache) {
        if let Ok(bytes) = serde_json::to_vec(cache) {
            let _ = files::write_small(&self.file, &bytes);
        }
    }
    pub fn known(&self) -> HashMap<String, Note> {
        lock(&self.cache)
            .owners
            .values()
            .flat_map(|owner| owner.games.values())
            .flat_map(|shelf| shelf.notes.values())
            .map(|note| (known_name(note), note.clone()))
            .collect()
    }
    pub fn games(&self, scope: &str) -> Vec<(String, Named)> {
        lock(&self.cache)
            .owners
            .get(scope)
            .into_iter()
            .flat_map(|owner| &owner.games)
            .filter_map(|(game, shelf)| Some((game.clone(), shelf.named.clone()?)))
            .collect()
    }
    /// Every profile with the names on its shelves.
    pub fn keys(&self) -> Vec<(String, String)> {
        let cache = lock(&self.cache);
        let owners = cache.owners.iter();
        owners
            .flat_map(|(scope, owner)| {
                let named = owner
                    .games
                    .values()
                    .filter_map(|shelf| shelf.named.as_ref());
                named.map(|named| (scope.clone(), named.key.clone()))
            })
            .collect()
    }
    pub fn notes(&self, scope: &str, game: &str) -> (Vec<Note>, u32) {
        lock(&self.cache)
            .owners
            .get(scope)
            .and_then(|owner| owner.games.get(game))
            .map(|shelf| (shelf.notes.values().cloned().collect(), shelf.bad))
            .unwrap_or_default()
    }
    /// Something there turned out to be missing or broken.
    pub fn doubt(&self, sha: &str) {
        lock(&self.proved).remove(sha);
    }
    pub fn put(&self, scope: &str, game: &str, shelf: Shelf) {
        let mut cache = lock(&self.cache);
        cache
            .owners
            .entry(scope.into())
            .or_default()
            .games
            .insert(game.into(), shelf);
    }
    fn away(&self) -> bool {
        let now = lock(&self.now);
        now.running.as_ref().is_some_and(|beat| beat.idle() > STUCK)
            || matches!(now.state, SavePlaceState::Away | SavePlaceState::NotOurs)
    }
}
/// Also the name in `Service.known`.
pub(crate) fn known_name(note: &Note) -> String {
    format!(
        "{}{}",
        note.id,
        if note.record.is_none() { ".gone" } else { "" }
    )
}

/// Counts a read for the window down again, whenever it comes back.
struct Reading(Arc<Live>);
impl Drop for Reading {
    fn drop(&mut self) {
        self.0.reads.fetch_sub(1, Ordering::Relaxed);
    }
}

impl Service {
    pub(crate) fn sites(&self) -> Vec<(Place, Arc<Live>)> {
        let places = lock(&self.state).places.clone();
        let live = lock(&self.live);
        places
            .into_iter()
            .filter_map(|place| Some((place.clone(), live.get(&place.id)?.clone())))
            .collect()
    }
    pub(crate) fn away(&self) -> Vec<String> {
        self.sites()
            .into_iter()
            .filter(|(_, live)| live.away())
            .map(|(place, _)| place.id)
            .chain(self.github_away())
            .collect()
    }
    /// Asks one folder something for the window. Three hanging questions are enough.
    pub(crate) fn ask<T: Send + 'static>(
        &self,
        (place, live): &(Place, Arc<Live>),
        cancel: &Arc<AtomicBool>,
        work: impl FnOnce(Vault, &Arc<Beat>) -> SaveResult<T> + Send + 'static,
        hear: impl FnMut(&Beat),
    ) -> SaveResult<T> {
        if live.reads.fetch_add(1, Ordering::Relaxed) >= 3 {
            live.reads.fetch_sub(1, Ordering::Relaxed);
            return Err("save_away");
        }
        let reading = Reading(live.clone());
        let (path, id) = (PathBuf::from(&place.path), place.id.clone());
        patient(
            PATIENCE,
            cancel,
            move |beat| {
                let _reading = reading;
                let vault = Vault::open(&path, Some(&id))?;
                beat.beat(0);
                work(vault, beat)
            },
            hear,
        )
    }

    // --- reading

    fn scan_game(
        &self,
        vault: &Vault,
        live: &Live,
        scope: &str,
        game: &str,
        named: Option<Named>,
        beat: &Beat,
    ) -> SaveResult<()> {
        let mut shelf = Shelf {
            named,
            ..Shelf::default()
        };
        for slip in vault.slips(scope, game)? {
            files::canceled(&beat.stop)?;
            beat.beat(0);
            match self.note(vault, scope, game, &slip) {
                Ok(note) => {
                    if let (None, Some(record)) = (&shelf.named, &note.record) {
                        shelf.named = Some(Named {
                            key: record.key.clone(),
                            name: record.game.clone(),
                        });
                    }
                    shelf.notes.insert(known_name(&note), note);
                }
                Err("save_read") => return Err("save_read"),
                Err(_) => shelf.bad += 1,
            }
        }
        if let Some(named) = &shelf.named {
            self.learn(scope, &named.key);
        }
        live.put(scope, game, shelf);
        Ok(())
    }
    fn scan(&self, vault: &Vault, live: &Live, scope: &str, beat: &Beat) -> SaveResult<()> {
        let name = vault.owner(scope);
        beat.beat(0);
        let named: HashMap<String, Named> = vault.games(scope)?.into_iter().collect();
        let games = vault.shelves(scope)?;
        for game in &games {
            self.scan_game(vault, live, scope, game, named.get(game).cloned(), beat)?;
        }
        let mut cache = lock(&live.cache);
        let owner = cache.owners.entry(scope.into()).or_default();
        owner.name = name;
        owner.games.retain(|game, _| games.contains(game));
        Ok(())
    }
    /// Reads one game again in every folder. Gives the folders that did not answer.
    pub(crate) fn read_foreign(self: &Arc<Self>, scope: &str, key: &str) -> (History, Vec<String>) {
        let shelves = self.shelves(scope, key).into_keys().collect();
        let away = self.everywhere(Some(scope), Some(shelves));
        (self.history(scope, key).0, away)
    }
    /// Asks all folders at once, for one profile or all, one game or all.
    fn everywhere(
        self: &Arc<Self>,
        scope: Option<&str>,
        games: Option<Vec<String>>,
    ) -> Vec<String> {
        let sites = self.sites();
        std::thread::scope(|threads| {
            let asked: Vec<_> = sites
                .iter()
                .map(|site| {
                    let (service, live) = (self.clone(), site.1.clone());
                    let (scope, games) = (scope.map(String::from), games.clone());
                    let work = move |vault: Vault, beat: &Arc<Beat>| {
                        let scopes = match &scope {
                            Some(scope) => vec![scope.clone()],
                            None => vault.scopes()?,
                        };
                        for scope in scopes {
                            match &games {
                                Some(games) => {
                                    for game in games {
                                        service
                                            .scan_game(&vault, &live, &scope, game, None, beat)?
                                    }
                                }
                                None => service.scan(&vault, &live, &scope, beat)?,
                            }
                        }
                        Ok(())
                    };
                    let id = site.0.id.clone();
                    threads.spawn(move || {
                        let answer = self.ask(site, &Arc::default(), work, |_| {});
                        answer.is_err().then_some(id)
                    })
                })
                .collect();
            asked
                .into_iter()
                .filter_map(|one| one.join().ok().flatten())
                .collect()
        })
    }
    pub fn elsewhere(self: &Arc<Self>, profile: &SaveProfile) -> SaveResult<SaveElsewhere> {
        self.refresh()?;
        let mine = scope(&profile.id)?;
        let mut away = self.everywhere(profile.child.then_some(mine.as_str()), None);
        away.extend(self.github_away());
        let mut names: BTreeMap<String, String> = self.known_scopes();
        let mut shelves: BTreeMap<(String, String), Named> = BTreeMap::new();
        for scope in self.local.scopes().unwrap_or_default() {
            for (game, named) in self.local.games(&scope).unwrap_or_default() {
                shelves.insert((scope.clone(), game), named);
            }
        }
        let mut lives: Vec<Arc<Live>> = self.sites().into_iter().map(|site| site.1).collect();
        lives.extend(self.github_live());
        for live in lives {
            for (scope, owner) in &lock(&live.cache).owners {
                names
                    .entry(scope.clone())
                    .or_insert_with(|| owner.name.clone());
                for (game, shelf) in &owner.games {
                    if let Some(named) = &shelf.named {
                        shelves.insert((scope.clone(), game.clone()), named.clone());
                    }
                }
            }
        }
        let library: HashMap<String, String> = {
            let games = lock(&self.state)
                .people
                .get(&profile.id)
                .map(|p| p.games.clone());
            let games = games.unwrap_or_default();
            games
                .iter()
                .map(|game| {
                    let key = self.key(&profile.id, game);
                    (self.one_name(&key), game.id.clone())
                })
                .collect()
        };
        // One game may have several shelves.
        let shelves: BTreeMap<(String, String), Named> = shelves
            .into_iter()
            .map(|((scope, _), named)| ((scope, self.one_name(&named.key)), named))
            .collect();
        let nobody = crate::service::scope(crate::whose::NOBODY)?;
        let mut games = Vec::new();
        for ((scope, one_name), named) in shelves {
            if profile.child && scope != mine {
                continue;
            }
            let shelves = self.all_shelves(&scope, &named.key);
            let (history, _) = self.read_shelves(&scope, &shelves);
            let listed = history.listed();
            let Some((_, newest)) = listed.first() else {
                continue;
            };
            let mut devices: Vec<SaveDevice> = Vec::new();
            for (_, record) in &listed {
                if !devices.iter().any(|device| device.id == record.device.id) {
                    devices.push(record.device.clone());
                }
            }
            games.push(SaveElsewhereGame {
                owner_name: names.get(&scope).cloned().unwrap_or_default(),
                own: scope == mine,
                nobody: scope == nobody,
                name: named.name,
                backups: listed.len() as u32,
                last_backup_at: newest.created,
                devices,
                game_id: library.get(&one_name).cloned(),
                key: named.key,
                owner: scope,
            });
        }
        games.sort_by_key(|game| std::cmp::Reverse(game.last_backup_at));
        Ok(SaveElsewhere { games, away })
    }

    // --- adding and removing

    pub fn add_place(self: &Arc<Self>, profile: &SaveProfile, path: &str) -> SaveResult<SavePlace> {
        if profile.child {
            return Err("save_child");
        }
        let mut path = PathBuf::from(path.trim());
        if !path.is_absolute() {
            return Err("save_folder");
        }
        // Somebody may pick the folder Pier made there.
        if path.file_name().is_some_and(|name| name == FOLDER) {
            path.pop();
        }
        let own = |other: &Path| files::inside(&path, other) || files::inside(other, &path);
        if own(&self.data) {
            return Err("save_nested");
        }
        // Inside a folder with saves, every backup would hold all the backups before it.
        let vault = path.join(FOLDER);
        if lock(&self.looks).values().any(|looked| {
            let roots = looked.found.roots.iter().chain(&looked.found.accepted);
            roots
                .clone()
                .any(|root| root.whole() && files::inside(&vault, &root.path))
        }) {
            return Err("save_nested");
        }
        let at = path.clone();
        let id = patient(
            PATIENCE,
            &Arc::default(),
            move |_| Vault::create(&at).map(|vault| vault.id),
            |_| {},
        )
        .map_err(|problem| match problem {
            "save_away" if !cfg!(windows) && !path.starts_with("/Volumes") => "save_folder",
            other => other,
        })?;
        if id == self.local.id {
            return Err("save_nested");
        }
        let place = Place {
            id: id.clone(),
            path: files::shown(&path),
        };
        let replaced = self.change(|state| {
            let same = |one: &Place| {
                one.id == id || files::path_key(Path::new(&one.path)) == files::path_key(&path)
            };
            let old: Vec<String> = state
                .places
                .iter()
                .filter(|one| same(one))
                .map(|one| one.id.clone())
                .collect();
            state.places.retain(|one| !same(one));
            state.places.push(place);
            old
        })?;
        for old in replaced.iter().filter(|old| **old != id) {
            self.drop_live(old);
        }
        self.add_live(&id);
        self.visit_places(self.host.clock());
        self.news(&profile.id, None);
        self.shown_places()
            .into_iter()
            .find(|place| place.id == id)
            .ok_or("save_folder")
    }
    pub(crate) fn drop_live(&self, id: &str) {
        if let Some(live) = lock(&self.live).remove(id) {
            if let Some(beat) = &lock(&live.now).running {
                beat.stop.store(true, Ordering::Relaxed);
            }
            let _ = std::fs::remove_file(&live.file);
        }
    }
    pub fn remove_place(&self, profile: &SaveProfile, id: &str) -> SaveResult<()> {
        if profile.child {
            return Err("save_child");
        }
        self.change(|state| state.places.retain(|place| place.id != id))?;
        self.drop_live(id);
        self.news(&profile.id, None);
        Ok(())
    }
    pub fn retry_places(self: &Arc<Self>) {
        self.kick_all();
    }
    /// Something new to copy, or the person asks: go now.
    pub(crate) fn kick_all(self: &Arc<Self>) {
        for (_, live) in self.sites() {
            lock(&live.now).kicked = true;
        }
        self.visit_places(self.host.clock());
        self.kick_github();
    }
    /// Local backups this folder doesn't have, oldest first so that a line never starts in the
    /// middle. Markers of deleted ones go last: what goes on from them has to be there first.
    pub(crate) fn missing(&self, live: &Live) -> Vec<(String, String, Slip)> {
        let mut missing = Vec::new();
        for scope in self.local.scopes().unwrap_or_default() {
            for game in self.local.shelves(&scope).unwrap_or_default() {
                let slips = self.local.slips(&scope, &game).unwrap_or_default();
                if slips.is_empty() {
                    continue;
                }
                let there: HashSet<String> =
                    live.notes(&scope, &game).0.iter().map(known_name).collect();
                for slip in slips {
                    let name = format!("{}{}", slip.id, if slip.gone { ".gone" } else { "" });
                    if !there.contains(&name) && !there.contains(&format!("{}.gone", slip.id)) {
                        missing.push((scope.clone(), game.clone(), slip));
                    }
                }
            }
        }
        missing.sort_by(|a, b| (a.2.gone, a.2.order, &a.2.id).cmp(&(b.2.gone, b.2.order, &b.2.id)));
        missing
    }
    pub(crate) fn shown_places(&self) -> Vec<SavePlace> {
        self.sites()
            .into_iter()
            .map(|(place, live)| {
                let (mut waiting, mut waiting_bytes) = (0, 0);
                for (scope, game, slip) in self.missing(&live).iter().filter(|one| !one.2.gone) {
                    waiting += 1;
                    if let Ok(note) = self.note(&self.local, scope, game, slip) {
                        waiting_bytes += note.record.map_or(0, |record| record.bytes);
                    }
                }
                let away = live.away();
                let now = lock(&live.now);
                let state = if away && now.state != SavePlaceState::NotOurs {
                    SavePlaceState::Away
                } else {
                    now.state.clone()
                };
                let last_seen_at = lock(&live.cache).seen_at;
                SavePlace {
                    id: place.id,
                    path: place.path,
                    state,
                    waiting,
                    waiting_bytes,
                    last_seen_at,
                    free_bytes: now.free,
                    problem: now.problem.clone(),
                }
            })
            .collect()
    }

    // --- the visits

    pub(crate) fn visit_places(self: &Arc<Self>, clock: u64) {
        for (place, live) in self.sites() {
            let beat = {
                let mut now = lock(&live.now);
                // Also when it hangs: a second one would hang as well.
                if now.running.is_some() || !now.kicked && clock < now.next {
                    continue;
                }
                now.kicked = false;
                let beat = Beat::new();
                now.running = Some(beat.clone());
                beat
            };
            let service = self.clone();
            std::thread::spawn(move || {
                let before = lock(&live.now).state.clone();
                let work = std::panic::AssertUnwindSafe(|| service.visit(&place, &live, &beat));
                let result = std::panic::catch_unwind(work).unwrap_or(Err("save_read"));
                service.visited(&place, &live, &beat, before, result);
            });
        }
    }
    fn visited(
        &self,
        place: &Place,
        live: &Arc<Live>,
        beat: &Beat,
        before: SavePlaceState,
        result: SaveResult<Option<&'static str>>,
    ) {
        // Taken away by the person in the meantime.
        if beat.stop.load(Ordering::Relaxed) {
            lock(&live.now).running = None;
            return;
        }
        let path = Path::new(&place.path);
        let (state, problem) = match result {
            Ok(None) => (SavePlaceState::Ready, None),
            Ok(Some(problem)) => (SavePlaceState::Problem, Some(problem)),
            Err("save_away") => (SavePlaceState::Away, None),
            Err("save_folder") => (SavePlaceState::NotOurs, None),
            Err("save_space") => (SavePlaceState::Full, None),
            Err(problem) => match Vault::open(path, Some(&place.id)) {
                Err("save_away") => (SavePlaceState::Away, None),
                Err("save_folder") => (SavePlaceState::NotOurs, None),
                _ => (SavePlaceState::Problem, Some(problem)),
            },
        };
        let there = !matches!(state, SavePlaceState::Away | SavePlaceState::NotOurs);
        if there {
            lock(&live.cache).seen_at = Some(self.host.now());
            live.save(&self.known_scopes().into_keys().collect());
        }
        let free = there.then(|| self.host.free(path)).flatten();
        let mut now = lock(&live.now);
        let changed = before != state;
        now.fails = if state == SavePlaceState::Ready {
            0
        } else {
            now.fails + 1
        };
        let wait = match now.fails {
            0 => VISIT_EVERY,
            fails => RETRY[(fails - 1).min(2)],
        };
        now.next = self.host.clock() + wait;
        now.state = state;
        now.problem = problem.map(String::from);
        now.free = free.or(now.free);
        now.running = None;
        drop(now);
        if changed || there {
            self.news("", None);
        }
    }
    /// One round: read what is new there, take over deletions, bring what is missing.
    fn visit(&self, place: &Place, live: &Live, beat: &Beat) -> SaveResult<Option<&'static str>> {
        let vault = Vault::open(Path::new(&place.path), Some(&place.id))?;
        beat.beat(0);
        vault.sweep();
        let mut scopes: HashSet<String> = self.known_scopes().into_keys().collect();
        scopes.extend(self.local.scopes()?);
        let mut cleaned = false;
        for scope in &scopes {
            self.scan(&vault, live, scope, beat)?;
            cleaned |= self.take_over(live, scope)?;
        }
        if cleaned {
            self.clean_now();
        }
        let missing = self.missing(live);
        let mut dropped = false;
        let mut problem = None;
        let mut told = Instant::now();
        if !missing.is_empty() {
            lock(&live.now).state = SavePlaceState::Copying;
            self.news("", None);
        }
        for (scope, game, slip) in missing {
            files::canceled(&beat.stop)?;
            beat.beat(0);
            match self.carry(&vault, live, &scope, &game, &slip, beat) {
                Ok(note) => {
                    dropped |= slip.gone;
                    let mut cache = lock(&live.cache);
                    let owner = cache.owners.entry(scope.clone()).or_default();
                    let shelf = owner.games.entry(game.clone()).or_default();
                    if slip.gone {
                        shelf.notes.remove(&slip.id);
                    }
                    if let (None, Some(record)) = (&shelf.named, &note.record) {
                        shelf.named = Some(Named {
                            key: record.key.clone(),
                            name: record.game.clone(),
                        });
                    }
                    shelf.notes.insert(known_name(&note), note);
                }
                // Deleted here a moment ago, or this copy is broken: the others can still go.
                Err(_) if !self.local.slips(&scope, &game)?.contains(&slip) => {}
                Err(bad @ ("save_integrity" | "save_record" | "save_changed")) => {
                    problem = Some(if bad == "save_changed" {
                        "save_integrity"
                    } else {
                        bad
                    });
                }
                Err(other) => return Err(other),
            }
            if told.elapsed() > Duration::from_secs(2) {
                told = Instant::now();
                self.news("", None);
            }
        }
        if dropped {
            // Two days: another computer may just be bringing a backup that uses these.
            let _ = vault.clean(Duration::from_secs(48 * 3600), &beat.stop);
        }
        Ok(problem)
    }
    /// Deletes here what was deleted there.
    pub(crate) fn take_over(&self, live: &Live, scope: &str) -> SaveResult<bool> {
        let mut cleaned = false;
        for game in self.local.shelves(scope)? {
            let here: HashSet<String> = self
                .local
                .slips(scope, &game)?
                .into_iter()
                .filter(|slip| !slip.gone)
                .map(|slip| slip.id)
                .collect();
            for note in live.notes(scope, &game).0 {
                if note.record.is_none() && here.contains(&note.id) {
                    let gone = Gone {
                        parents: note.parents,
                    };
                    self.local
                        .forget(scope, &game, &note.id, note.order, &gone)?;
                    cleaned = true;
                }
            }
        }
        Ok(cleaned)
    }
    /// Contents first, the record last: a backup that is cut off is never seen as one.
    fn carry(
        &self,
        vault: &Vault,
        live: &Live,
        scope: &str,
        game: &str,
        slip: &Slip,
        beat: &Beat,
    ) -> SaveResult<Note> {
        let note = self.note(&self.local, scope, game, slip)?;
        let Some(record) = &note.record else {
            let gone = Gone {
                parents: note.parents.clone(),
            };
            vault.forget(scope, game, &slip.id, slip.order, &gone)?;
            return Ok(note);
        };
        let tree = self.local.tree(record)?;
        let list = std::fs::metadata(self.local.file(&record.tree)?).map_err(|_| "save_read")?;
        let mut parts: BTreeMap<&str, u64> = tree
            .files
            .iter()
            .map(|file| (file.sha.as_str(), file.bytes))
            .collect();
        parts.insert(&record.tree, list.len());
        let mut young = HashSet::new();
        // Until one round finds all of them: a computer that cleans up at this moment can take one
        // away again.
        for _ in 0..4 {
            let mut all = true;
            for (sha, bytes) in &parts {
                files::canceled(&beat.stop)?;
                beat.beat(0);
                if vault.has(sha, *bytes) {
                    let fine = lock(&live.proved).contains(*sha)
                        || vault.good(sha, *bytes, &beat.stop, &mut |more| beat.beat(more))?;
                    if fine {
                        lock(&live.proved).insert(sha.to_string());
                        if young.insert(*sha) {
                            vault.touch(sha);
                        }
                        continue;
                    }
                }
                all = false;
                let from = self.local.file(sha)?;
                vault.put(&from, *bytes, sha, &beat.stop, &mut |more| beat.beat(more))?;
                young.insert(sha);
                lock(&live.proved).insert(sha.to_string());
            }
            if all {
                let owner = self.known_scopes().get(scope).cloned().unwrap_or_default();
                let named = Named {
                    key: record.key.clone(),
                    name: record.game.clone(),
                };
                vault.label(scope, &owner, &named)?;
                beat.beat(0);
                vault.write(scope, record)?;
                return Ok(note);
            }
        }
        Err("save_write")
    }
}
#[cfg(test)]
impl Service {
    pub(crate) fn busy_places(&self) -> bool {
        self.sites().iter().any(|(_, live)| {
            let now = lock(&live.now);
            now.running.is_some() || now.kicked
        })
    }
}
