//! Several programs on this computer use the same backups: Pier, and Backup and Restore. One of
//! them at a time saves or restores, and all of them go by the same settings.
use crate::{
    files::{self, SaveResult},
    service::{lock, Service},
    state::State,
};
use std::{
    fs::{File, Metadata, OpenOptions, TryLockError},
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::atomic::Ordering,
    time::{Duration, Instant, SystemTime},
};

/// So long a task waits for the other program before it says "save_busy".
const PATIENCE: Duration = Duration::from_secs(2);
/// The settings are only locked for the moment it takes to write them.
const STATE_PATIENCE: Duration = Duration::from_secs(10);
/// The other program looks this often whether it is its turn.
const POLL: Duration = Duration::from_millis(10);
const WEEK: u64 = 7 * 24 * 3600 * 1000;

/// A lock of the system: it ends with the file handle, so also when the program crashes.
/// None on a disk that has no locks.
fn try_file(path: &Path) -> SaveResult<Option<File>> {
    let mut open = OpenOptions::new();
    open.read(true).write(true).create(true).truncate(false);
    let file = open.open(path).map_err(|e| files::write_error(&e))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Err("save_busy"),
        Err(TryLockError::Error(e)) if e.kind() == ErrorKind::Unsupported => Ok(None),
        Err(TryLockError::Error(_)) => Err("save_write"),
    }
}
fn patient<T>(patience: Duration, mut run: impl FnMut() -> SaveResult<T>) -> SaveResult<T> {
    let start = Instant::now();
    loop {
        match run() {
            Err("save_busy") if start.elapsed() < patience => std::thread::sleep(POLL),
            result => return result,
        }
    }
}
pub(crate) fn lock_state(data: &Path) -> SaveResult<Option<File>> {
    patient(STATE_PATIENCE, || try_file(&data.join("state.lock")))
}
/// Gives the other program a chance between two backups.
pub(crate) fn breathe() {
    std::thread::sleep(POLL * 2);
}

/// Which writing of a file this is.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Edition(Option<SystemTime>, u64, u64);
impl Edition {
    pub fn of(path: &Path) -> Option<Self> {
        let meta = std::fs::symlink_metadata(path).ok()?;
        #[cfg(unix)]
        let number = |meta: &Metadata| std::os::unix::fs::MetadataExt::ino(meta);
        #[cfg(not(unix))]
        let number = |_: &Metadata| 0;
        Some(Self(meta.modified().ok(), meta.len(), number(&meta)))
    }
}

#[derive(Default)]
pub(crate) struct Turns {
    /// Tasks of this program that go on now.
    tasks: usize,
    file: Option<File>,
    /// The turn just came from the other program.
    fresh: bool,
}
/// It is this program's turn to save and restore.
pub(crate) struct Turn<'a>(&'a Service);
impl Drop for Turn<'_> {
    fn drop(&mut self) {
        let mut turns = lock(&self.0.turns);
        turns.tasks -= 1;
        if turns.tasks == 0 {
            turns.file = None;
        }
    }
}

impl Service {
    pub(crate) fn turn(&self) -> SaveResult<Turn<'_>> {
        self.turn_within(PATIENCE)
    }
    pub(crate) fn turn_within(&self, patience: Duration) -> SaveResult<Turn<'_>> {
        let turn = patient(patience, || {
            let mut turns = lock(&self.turns);
            if turns.tasks == 0 {
                turns.file = try_file(&self.data.join("turn.lock"))?;
                turns.fresh = true;
            }
            turns.tasks += 1;
            Ok(Turn(self))
        })?;
        // Every task of this program waits here until the first one has put things right.
        let mut met = lock(&self.met);
        self.refresh()?;
        if std::mem::take(&mut lock(&self.turns).fresh) {
            // Nobody else restores now: a restore still on the disk belongs to a program that
            // is gone.
            for path in self.journals() {
                if met.insert(path.clone()) {
                    self.mend(&path);
                }
            }
        }
        Ok(turn)
    }
    /// Whether another program of this computer saves or restores right now.
    pub fn other_is_busy(&self) -> bool {
        let turns = lock(&self.turns);
        turns.tasks == 0 && matches!(try_file(&self.data.join("turn.lock")), Err("save_busy"))
    }
    fn journals(&self) -> Vec<PathBuf> {
        let entries = std::fs::read_dir(self.data.join("restore"));
        let paths = entries.into_iter().flatten().flatten().map(|e| e.path());
        paths
            .filter(|path| path.extension().is_some_and(|end| end == "json"))
            .collect()
    }
    /// Another program was cut off in the middle of a restore: puts it right soon.
    pub(crate) fn mend_others(&self) {
        let new = |path: &PathBuf| !lock(&self.met).contains(path);
        if self.journals().iter().any(new) {
            let _ = self.turn_within(Duration::ZERO);
        }
    }
    /// Takes over what another program changed. "save_newer" when it is newer than this one.
    pub(crate) fn refresh(&self) -> SaveResult<()> {
        let edition = Edition::of(&self.data.join("state.json"));
        if *lock(&self.edition) == edition {
            return Ok(());
        }
        let _file = lock_state(&self.data)?;
        let mut state = lock(&self.state);
        let (old, write) = self.reread(&mut state)?;
        let saved = if write { self.write(&state) } else { Ok(()) };
        if old.is_some() {
            self.note_other(&state);
        }
        drop(state);
        self.follow_other(old);
        saved
    }
    /// The one way to change the settings: from what is on the disk now, not from what this
    /// program remembers.
    pub(crate) fn change<T>(&self, run: impl FnOnce(&mut State) -> T) -> SaveResult<T> {
        let _file = lock_state(&self.data)?;
        let mut state = lock(&self.state);
        let (old, _) = self.reread(&mut state)?;
        if old.is_some() {
            self.note_other(&state);
        }
        let (before, was) = (self.state_written(), crate::whose::Open::of(&state));
        let result = run(&mut state);
        let saved = self.write(&state);
        if saved.is_ok() {
            self.note_writing(before, was, &state);
        }
        drop(state);
        self.follow_other(old);
        saved.map(|()| result)
    }
    /// The settings before, when another program changed them, and whether they have to be
    /// written again. The caller holds the lock of the settings.
    fn reread(&self, state: &mut State) -> SaveResult<(Option<State>, bool)> {
        let path = self.data.join("state.json");
        let edition = Edition::of(&path);
        if *lock(&self.edition) == edition {
            return Ok((None, false));
        }
        let read = State::read(&path);
        let newer = matches!(read, Err("save_newer"));
        self.newer.store(newer, Ordering::Relaxed);
        let (new, write) = match read {
            Ok(new) => (new, false),
            Err("save_record") => {
                let now = self.host.now();
                let kept = State::rescue(&path, now)?;
                let known = || State {
                    mended: Some(now),
                    ..state.clone()
                };
                (kept.unwrap_or_else(known), true)
            }
            // Somebody removed it: what is known here is written again.
            Err(_) if edition.is_none() => return Ok((None, true)),
            Err(problem) => return Err(problem),
        };
        *lock(&self.edition) = edition;
        Ok((Some(std::mem::replace(state, new)), write))
    }
    fn write(&self, state: &State) -> SaveResult<()> {
        let path = self.data.join("state.json");
        state.save(&path)?;
        *lock(&self.edition) = Edition::of(&path);
        Ok(())
    }
    /// The other program changed something: the window and the clockwork hear of it.
    fn follow_other(&self, old: Option<State>) {
        let Some(old) = old else {
            return;
        };
        let (places, games, active) = {
            let state = lock(&self.state);
            let changed = |(slot, game): &(&String, &crate::state::GameState)| {
                old.games.get(*slot).is_none_or(|old| old != *game)
            };
            let games: Vec<String> = state
                .games
                .iter()
                .filter(changed)
                .map(|g| g.0.clone())
                .collect();
            if old.settings != state.settings {
                self.look_at_all();
            }
            (state.places.clone(), games, state.active.clone())
        };
        for place in &places {
            if !lock(&self.live).contains_key(&place.id) {
                self.add_live(&place.id);
            }
        }
        for place in &old.places {
            if !places.iter().any(|one| one.id == place.id) {
                self.drop_live(&place.id);
            }
        }
        self.look_soon(games);
        if let Some(active) = active {
            self.news(&active, None);
        }
    }
    pub(crate) fn notice(&self) -> Option<String> {
        if self.newer.load(Ordering::Relaxed) {
            return Some("save_newer".into());
        }
        let mended = lock(&self.state).mended?;
        (self.host.now().abs_diff(mended) < WEEK).then(|| "save_settings".into())
    }
}
