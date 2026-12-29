//! Whose saves are these? The game folders of a computer are shared by every profile, so a save
//! belongs to the profile that was open when it was made. `whose.json` beside the settings holds
//! what is known about that: `[from, to, profile]`, in nanoseconds since 1970 by this computer's
//! clock. A time nobody saw is in none of them, and a save from such a time is nobody's.
use crate::{
    api::SaveKind,
    files::{self, SaveResult},
    history::History,
    locate::Root,
    service::{lock, scope, Looked, Op, Service, Target},
    state::{game_slot, State, Unsure},
    vault::Tree,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::Path,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// The person of a computer without Pier. Never open at the same time as somebody else.
const OWNER: &str = "computer-owner";
/// Pier's name for the time before a profile is open. No person either.
const NO_PROFILE: &str = "default";
/// A game takes breaks while it writes.
pub(crate) const STILL: Duration = Duration::from_secs(2);
/// A game that still runs may only pause.
pub(crate) const STILL_RUNNING: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 10 });
const MOST: usize = 5000;
/// A game that was left open when the profile changed saves once more when it is closed.
#[cfg(not(test))]
const EXIT_SAVE: u64 = 600_000_000_000;
/// A world writes this file when it is opened. That is no save.
const LOCK: &str = "session.lock";
/// Whoever was open while the clock was set back, and the owner of saves nobody can place. Never
/// anybody's profile.
pub(crate) const NOBODY: &str = "?";
/// What stands beside the backups of nobody. Every version shows it where it shows the owner.
pub(crate) const NOBODYS_NAME: &str = "Not sure whose";
/// Copies of a game that nobody owns, from one computer: the first one and the newest.
const UNSURE_MOST: usize = 20;
const DAY: u64 = 86_400_000_000_000;

#[derive(Clone, Default, Serialize, Deserialize)]
struct Log {
    spans: Vec<(u64, u64, String)>,
    /// Everybody who ever had a profile here. The saves of a removed one may still lie there.
    #[serde(default)]
    people: BTreeSet<String>,
}
impl Log {
    fn several(&self) -> bool {
        let spans = self.spans.iter().map(|span| &span.2);
        let all: HashSet<&String> = self.people.iter().chain(spans).collect();
        let nobody = [OWNER, NO_PROFILE, NOBODY];
        all.iter()
            .filter(|id| !nobody.contains(&id.as_str()))
            .count()
            > 1
    }
}
/// Who was there before the settings were changed.
pub(crate) struct Open {
    active: Option<String>,
    people: Vec<String>,
}
impl Open {
    pub fn of(state: &State) -> Self {
        Self {
            active: state.active.clone(),
            people: state.people.keys().cloned().collect(),
        }
    }
}
/// What has to be sure before a backup is made.
pub(crate) struct Sure {
    pub profile: String,
    /// Every file that is not in the last backup was made while this profile was open. Without it
    /// only the profile has to be open now: the person decided.
    pub made: bool,
    /// The profile was closed a moment ago, and this is about what it left.
    pub left: bool,
    /// Nothing was written in the last moments, this long.
    pub still: Option<Duration>,
    /// This person's last backup of the game: what is in it needs no proof.
    pub known: Tree,
}
/// The last change of every file and folder, whatever date it carries.
pub(crate) type Trace = Vec<(u64, u64)>;

fn nanos(time: SystemTime) -> u64 {
    let since = time.duration_since(UNIX_EPOCH).unwrap_or_default();
    since.as_nanos().min(u64::MAX as u128) as u64
}
/// The last change of anything about it, also when its own date was set back, and its number.
#[cfg(unix)]
fn see(path: &Path) -> SaveResult<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let meta = std::fs::symlink_metadata(path).map_err(|_| "save_changed")?;
    let at = (meta.ctime().max(0) as u64) * 1_000_000_000 + meta.ctime_nsec().max(0) as u64;
    Ok((at, meta.ino()))
}
/// Windows keeps that date too, but only gives it for an open file. A disk without it says 0:
/// then the date of the contents has to do.
#[cfg(windows)]
fn see(path: &Path) -> SaveResult<(u64, u64)> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    #[repr(C)]
    #[derive(Default)]
    struct Basic {
        created: i64,
        read: i64,
        written: i64,
        changed: i64,
        marks: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandleEx(
            file: *mut std::ffi::c_void,
            class: i32,
            into: *mut std::ffi::c_void,
            size: u32,
        ) -> i32;
        fn GetFileInformationByHandle(file: *mut std::ffi::c_void, into: *mut u32) -> i32;
    }
    let mut open = std::fs::OpenOptions::new();
    // Only its dates, everybody else may go on, folders too, and a link itself.
    open.access_mode(0x80)
        .share_mode(7)
        .custom_flags(0x0220_0000);
    let file = open.open(path).map_err(|_| "save_changed")?;
    let (mut basic, mut all) = (Basic::default(), [0u32; 13]);
    let handle = file.as_raw_handle();
    let size = std::mem::size_of::<Basic>() as u32;
    // SAFETY: the file is open, and both places are as large as said.
    let known = unsafe {
        GetFileInformationByHandleEx(handle, 0, (&raw mut basic).cast(), size) != 0
            && GetFileInformationByHandle(handle, all.as_mut_ptr()) != 0
    };
    if !known {
        return Err("save_changed");
    }
    // Since 1601 in steps of 100 ns.
    let at = basic.changed.max(basic.written) - 116_444_736_000_000_000;
    Ok((
        at.max(0) as u64 * 100,
        u64::from(all[11]) << 32 | u64::from(all[12]),
    ))
}
fn written(path: &Path) -> Option<u64> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    Some(nanos(meta.modified().ok()?))
}
/// The folders a file is in, the nearest first and "" last.
fn above(path: &str) -> impl Iterator<Item = &str> {
    fn up<'a>(path: &&'a str) -> Option<&'a str> {
        match path.is_empty() {
            true => None,
            false => Some(path.rsplit_once('/').map_or("", |(dir, _)| dir)),
        }
    }
    std::iter::successors(up(&path), up)
}

impl Service {
    #[cfg(not(test))]
    fn exit_save(&self) -> u64 {
        EXIT_SAVE
    }
    #[cfg(test)]
    fn exit_save(&self) -> u64 {
        self.exit.load(std::sync::atomic::Ordering::Relaxed)
    }
    fn log(&self) -> Log {
        files::read_small(&self.data.join("whose.json"), 16 * 1024 * 1024)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }
    /// The caller holds the lock of the settings. A log that can't be written only means that
    /// less is known.
    fn write_down(&self, spans: Vec<(u64, u64, String)>, people: BTreeSet<String>) {
        let mut log = self.log();
        let before = log.spans.len();
        let mut more = !people.is_subset(&log.people);
        log.people.extend(people);
        // The clock was set back meanwhile, nobody knows from when to when: all until now is in
        // doubt, and what still got the wrong time.
        let sure = |(from, to, who): (u64, u64, String)| match from > to {
            true => vec![
                (0, to, NOBODY.to_string()),
                (from, from.saturating_add(DAY), NOBODY.to_string()),
            ],
            false => vec![(from, to, who)],
        };
        for (from, to, who) in spans.into_iter().flat_map(sure) {
            match log
                .spans
                .iter_mut()
                .rev()
                .find(|one| one.2 == who && one.0 <= from && from <= one.1)
            {
                Some(one) if to <= one.1 => {}
                Some(one) => {
                    one.1 = to;
                    more = true;
                }
                None => log.spans.push((from, to, who)),
            }
        }
        if !more && log.spans.len() == before {
            return;
        }
        let over = log.spans.len().saturating_sub(MOST);
        log.spans.drain(..over);
        if let Ok(bytes) = serde_json::to_vec(&log) {
            let _ = files::write_small(&self.data.join("whose.json"), &bytes);
        }
    }
    /// The settings were written: from the writing before until now `was` was open. Only for the
    /// writer, who held the lock in between.
    pub(crate) fn note_writing(&self, before: Option<u64>, was: Open, now: &State) {
        let people = was
            .people
            .into_iter()
            .chain(now.people.keys().cloned())
            .collect();
        let spans = match (before, self.state_written(), was.active) {
            (Some(from), Some(to), Some(who)) => vec![(from, to, who)],
            _ => Vec::new(),
        };
        self.write_down(spans, people);
    }
    /// Another program wrote the settings. The writing before that one is still beside them.
    pub(crate) fn note_other(&self, state: &State) {
        let mut people: BTreeSet<String> = state.people.keys().cloned().collect();
        let mut spans = Vec::new();
        if let Some((span, more)) = self.one_before() {
            people.extend(more);
            spans.extend(span);
        }
        self.write_down(spans, people);
    }
    #[allow(clippy::type_complexity)]
    fn one_before(&self) -> Option<(Option<(u64, u64, String)>, Vec<String>)> {
        let path = self.data.join("state.json");
        let last = path.with_extension("last.json");
        let before = State::read(&last).ok()?;
        let people = before.people.into_keys().collect();
        let (Some(from), Some(to), Some(who)) = (written(&last), written(&path), before.active)
        else {
            return Some((None, people));
        };
        // After a damaged file the one before is older than that.
        let broken = written(&path.with_extension("broken.json"));
        let sure = broken.is_none_or(|at| at < from);
        Some((sure.then_some((from, to, who)), people))
    }
    /// What is known now, with the open profile and everybody who has or had one.
    fn known(&self) -> (Log, Option<String>) {
        let mut log = self.log();
        let state = lock(&self.state);
        log.people.extend(state.people.keys().cloned());
        let active = state.active.clone();
        drop(state);
        if let Some((_, people)) = self.one_before() {
            log.people.extend(people);
        }
        (log, active)
    }
    /// Whether this profile is the open one. With only one person it doesn't matter.
    pub(crate) fn is_open(&self, profile: &str) -> bool {
        let (log, active) = self.known();
        !log.several() || active.as_deref() == Some(profile)
    }
    pub(crate) fn state_written(&self) -> Option<u64> {
        written(&self.data.join("state.json"))
    }
    /// Whether these contents are in a backup on this computer already, whoever's it is. With its
    /// date when it is nobody's.
    pub(crate) fn kept(&self, key: &str, content: &str) -> SaveResult<Option<Option<u64>>> {
        let nobody = scope(NOBODY)?;
        let mut scopes = self.local.scopes()?;
        scopes.sort_by_key(|scope| *scope == nobody);
        for scope in scopes {
            let history = self.history(&scope, key).0;
            for (id, record) in history.listed() {
                if record.content == content && self.here(&scope, id, record) {
                    return Ok(Some((scope == nobody).then_some(record.created)));
                }
            }
        }
        Ok(None)
    }
    /// These saves can't be put under the profile. So that nothing is ever without a backup, a copy
    /// is kept in nobody's name. The caller holds `gate`.
    pub(crate) fn keep_unsure(
        self: &Arc<Self>,
        target: &Target,
        looked: &Looked,
        op: &mut Op,
    ) -> SaveResult<()> {
        let stamp = looked.stamp.clone().ok_or("save_changed")?;
        let known = self.game_state(&target.slot).unsure;
        if known.is_some_and(|known| known.stamp == stamp) {
            return Ok(());
        }
        let nobody = Target {
            scope: scope(NOBODY)?,
            slot: game_slot(NOBODY, &target.key),
            key: target.key.clone(),
            game: target.game.clone(),
            ..*target
        };
        let (history, _) = self.history(&nobody.scope, &nobody.key);
        let parents = self
            .unsure_here(&history)
            .into_iter()
            .rev()
            .take(1)
            .collect();
        op.unless_kept = Some(None);
        let roots = &looked.found.roots;
        let kind = SaveKind::Automatic;
        let copied_at = match self.take(&nobody, NOBODY, roots, kind, "", parents, &history, op) {
            Ok((taken, ..)) => Some(taken.record.created),
            Err("save_kept") => op.unless_kept.flatten(),
            Err(problem) => return Err(problem),
        };
        self.change(|state| {
            let entry = state.games.entry(target.slot.clone()).or_default();
            entry.unsure = Some(Unsure { stamp, copied_at });
            entry.problem = None;
        })?;
        let (history, _) = self.history(&nobody.scope, &nobody.key);
        let all = self.unsure_here(&history);
        let over = all.len().saturating_sub(UNSURE_MOST);
        for id in all.iter().skip(1).take(over) {
            self.forget(&nobody, &history, id)?;
        }
        if over > 0 {
            self.clean_later();
        }
        Ok(())
    }
    /// The copies this computer made that nobody owns, the oldest first.
    fn unsure_here(&self, history: &History) -> Vec<String> {
        let device = lock(&self.state).device.clone();
        let mut all: Vec<String> = history
            .listed()
            .into_iter()
            .filter(|(id, record)| {
                record.device.id == device && history.places[*id].iter().any(String::is_empty)
            })
            .map(|(id, _)| id.clone())
            .collect();
        all.reverse();
        all
    }
    /// The date of the last change of everything in these folders.
    pub(crate) fn trace(&self, roots: &[Root], looks: &[files::Look]) -> SaveResult<Trace> {
        let mut trace = Vec::new();
        for (root, look) in roots.iter().zip(looks) {
            for file in &look.files {
                trace.push(see(&root.path.join(&file.path))?);
            }
            if root.path.is_dir() {
                for dir in look.dirs.iter().map(String::as_str).chain([""]) {
                    trace.push(see(&root.path.join(dir))?);
                }
            }
        }
        Ok(trace)
    }
    /// "save_whose" when these saves are not surely from the profile, or it is not open now.
    pub(crate) fn whose(
        &self,
        sure: &Sure,
        roots: &[Root],
        looks: &[files::Look],
    ) -> SaveResult<Trace> {
        let trace = self.trace(roots, looks)?;
        let now = nanos(SystemTime::now());
        if let Some(still) = sure.still {
            let young = |at: &(u64, u64)| at.0 <= now && now - at.0 < still.as_nanos() as u64;
            if trace.iter().any(young) {
                return Err("save_changed");
            }
        }
        self.refresh()?;
        let (log, active) = self.known();
        if !log.several() {
            return Ok(trace);
        }
        if !sure.left && active.as_ref() != Some(&sure.profile) {
            return Err("save_whose");
        }
        if !sure.made {
            return Ok(trace);
        }
        let mut spans = log.spans;
        if let Some(from) = self.state_written() {
            if from > now {
                spans.push((0, now, NOBODY.into()));
            }
            spans.push((from, now, active.unwrap_or_else(|| NOBODY.into())));
        }
        let mine = |at: u64| {
            let mut here = spans
                .iter()
                .filter(|(from, to, _)| *from <= at && at <= *to);
            here.clone().next().is_some() && here.all(|(_, _, who)| *who == sure.profile)
        };
        // The date of the contents says who wrote them, whoever touched the file later. What is
        // older than the log came from elsewhere.
        let theirs = |at: u64| {
            let mut all = spans.iter().filter(|(_, _, who)| who != NOBODY);
            let mut here = all.clone().filter(|(from, to, _)| *from <= at && at <= *to);
            match here.clone().next() {
                Some(_) => here.any(|(_, _, who)| *who != sure.profile),
                None => at <= now && all.any(|(from, _, _)| *from <= at),
            }
        };
        // This person wrote something after everything the others did: the game goes on from what
        // they left there, so all of it is this person's state now. Taking only a part of it would
        // be half a save, and taking nothing would leave their own slot unsaved for ever.
        let (mut wrote, mut doubt, mut opened) = (0, 0, None);
        let files = looks.iter().zip(roots).flat_map(|(look, root)| {
            let dirs = if root.path.is_dir() {
                look.dirs.len() + 1
            } else {
                0
            };
            let lock = |path: &str| path.rsplit('/').next() == Some(LOCK);
            let files = look
                .files
                .iter()
                .map(move |file| Some((file.modified, lock(&file.path))));
            files.chain(std::iter::repeat_n(None, dirs))
        });
        for ((date, _), written) in trace.iter().zip(files) {
            if let Some((at, true)) = written {
                opened = opened.max(Some(at));
            }
            match written {
                Some((_, true)) if mine(*date) => {}
                Some((at, _)) if mine(*date) && mine(at) => wrote = wrote.max(at),
                Some((at, _)) if mine(*date) && theirs(at) => doubt = doubt.max(at),
                _ if mine(*date) => {}
                _ => doubt = doubt.max(*date),
            }
        }
        // But a game that was left open when the profile changed writes the others' save when it is
        // closed. So the world was opened after them, or, where a game doesn't note that, this
        // profile had been open for a while.
        let since = |mut at: u64| loop {
            let own = spans.iter().filter(|(_, _, who)| *who == sure.profile);
            let here = own.filter(|(from, to, _)| *from <= at && at <= *to);
            match here.map(|(from, _, _)| *from).min() {
                Some(from) if from < at => at = from,
                _ => return at,
            }
        };
        let theirs_is_closed = match opened {
            Some(at) => at > doubt && at < wrote && mine(at),
            None => wrote - since(wrote) >= self.exit_save(),
        };
        if wrote > doubt && theirs_is_closed {
            return Ok(trace);
        }
        let known: HashSet<(&str, u64, u64)> = sure
            .known
            .files
            .iter()
            .map(|file| (file.path.as_str(), file.bytes, file.modified))
            .collect();
        let mut at = 0;
        let mut here = HashSet::new();
        let mut folders: HashMap<&str, u64> = HashMap::new();
        for (root, look) in roots.iter().zip(looks) {
            let first = at;
            at += look.files.len();
            let mut dirs: HashMap<&str, u64> = HashMap::new();
            if root.path.is_dir() {
                for dir in look.dirs.iter().map(String::as_str).chain([""]) {
                    dirs.insert(dir, trace[at].0);
                    let date = folders.entry(dir).or_default();
                    *date = trace[at].0.max(*date);
                    at += 1;
                }
            }
            for (file, (date, _)) in look.files.iter().zip(&trace[first..]) {
                here.insert(file.path.as_str());
                if known.contains(&(file.path.as_str(), file.bytes, file.modified)) {
                    continue;
                }
                // A file of its own date in a folder that somebody else put in this place.
                let moved = above(&file.path)
                    .filter(|dir| !dir.is_empty())
                    .filter_map(|dir| dirs.get(dir))
                    .any(|at| at > date && !mine(*at));
                if !mine(*date) || theirs(file.modified) || moved {
                    return Err("save_whose");
                }
            }
        }
        // Something was removed: when, only the folder it was in tells.
        let gone = sure.known.files.iter().map(|file| file.path.as_str());
        for path in gone.filter(|path| !here.contains(path)) {
            let date = above(path).find_map(|dir| folders.get(dir));
            if !date.is_some_and(|at| mine(*at)) {
                return Err("save_whose");
            }
        }
        Ok(trace)
    }
}
