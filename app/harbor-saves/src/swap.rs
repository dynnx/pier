//! Puts files in place so that the saves are either the old ones or the new ones, also when the
//! app or the computer stops halfway.
//!
//! The new files wait next to the saves. A journal in Pier's own folder names every step before
//! the first one happens; after that only renames are left.
use crate::files::{self, SaveResult};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Step {
    pub target: PathBuf,
    /// The new file, waiting. None: the target goes away.
    pub fresh: Option<PathBuf>,
    /// Where the old file goes. None: there was nothing.
    pub old: Option<PathBuf>,
    /// Checksum of the new file.
    pub sha: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Journal {
    pub steps: Vec<Step>,
    /// Waiting folders, removed at the end.
    pub stages: Vec<PathBuf>,
    /// Folders the restore made, removed again when it is taken back and they are empty.
    pub made: Vec<PathBuf>,
    pub done: bool,
    /// No save was touched yet, or all are back: only the waiting folders have to go.
    #[serde(default)]
    pub waiting: bool,
    /// The person went on from other saves meanwhile. Still taken back when the disk returns.
    #[serde(default)]
    pub passed: bool,
    pub profile: String,
    pub game: String,
    pub undo: Option<String>,
}
#[cfg(test)]
thread_local! {
    /// Stops like a power cut before the step with this number.
    pub static CUT: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
}

/// "Not there" and "can't tell" are two things: a folder that can't be read, or a disk that is not
/// plugged in, says nothing about what happened to the saves.
fn there(path: &Path) -> SaveResult<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("save_read"),
    }
}
pub fn stage_name() -> String {
    format!(".pier-restore-{}", uuid::Uuid::new_v4())
}
fn is_stage(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix(".pier-restore-"))
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
        && fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir() && !files::link(&meta))
}
pub fn write(path: &Path, journal: &Journal) -> SaveResult<()> {
    files::write_small(
        path,
        &serde_json::to_vec(journal).map_err(|_| "save_record")?,
    )
}
/// "save_…" means the old saves are back; "save_recovery" that they may be mixed.
pub fn run(path: &Path, mut journal: Journal) -> SaveResult<()> {
    journal.waiting = false;
    if let Err(problem) = write(path, &journal) {
        clear(path, &journal);
        return Err(problem);
    }
    let result = (|| {
        for dir in &journal.made {
            match fs::create_dir(dir) {
                Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => {
                    return Err(files::write_error(&e))
                }
                _ => {}
            }
        }
        #[cfg_attr(not(test), allow(clippy::unused_enumerate_index))]
        for (_at, step) in journal.steps.iter().enumerate() {
            #[cfg(test)]
            if CUT.get() == Some(_at) {
                return Err("cut");
            }
            if let Some(old) = &step.old {
                fs::rename(&step.target, old).map_err(|_| "save_write")?;
            }
            #[cfg(test)]
            if CUT.get() == Some(_at + 1000) {
                return Err("cut");
            }
            if let Some(fresh) = &step.fresh {
                if there(&step.target)? {
                    return Err("save_changed");
                }
                fs::rename(fresh, &step.target).map_err(|_| "save_write")?;
            }
        }
        journal.done = true;
        write(path, &journal)?;
        #[cfg(test)]
        if CUT.get() == Some(9999) {
            return Err("cut");
        }
        Ok(())
    })();
    match result {
        Ok(()) => {
            clear(path, &journal);
            Ok(())
        }
        #[cfg(test)]
        Err("cut") => Err("cut"),
        Err(error) => {
            journal.done = false;
            match back(path, &mut journal) {
                Ok(false) => Err(error),
                _ => Err("save_recovery"),
            }
        }
    }
}
/// Removes the waiting folders, then the journal that proves they are ours. A folder on a disk that
/// is away keeps its journal, so that it goes another time.
pub fn clear(path: &Path, journal: &Journal) {
    let gone = |stage: &PathBuf| match there(stage) {
        Ok(true) => !is_stage(stage) || fs::remove_dir_all(stage).is_ok(),
        Ok(false) => stage.parent().is_some_and(|near| near.is_dir()),
        Err(_) => false,
    };
    let all: Vec<bool> = journal.stages.iter().map(gone).collect();
    if all.into_iter().all(|one| one) {
        let _ = fs::remove_file(path);
    }
}
/// Takes back what was done, and gives whether the game wrote something since: such a file stays as
/// it is, and the old one is in the safety backup. An error: not all could be looked at or put
/// back. Everything then waits for another time.
fn back(path: &Path, journal: &mut Journal) -> SaveResult<bool> {
    // The old files wait in these. Without them this is not the disk it happened on.
    if !journal.stages.iter().all(|stage| is_stage(stage)) {
        return Err("save_recovery");
    }
    let mut kept = false;
    let mut failed = false;
    for step in journal.steps.iter().rev() {
        match undo(step) {
            Ok(one) => kept |= one,
            Err(_) => failed = true,
        }
    }
    if failed {
        return Err("save_recovery");
    }
    for made in journal.made.iter().rev() {
        let _ = fs::remove_dir(made);
    }
    // From here on only the waiting folders are left to do, also after another cut.
    journal.waiting = true;
    write(path, journal)?;
    clear(path, journal);
    Ok(kept)
}
fn undo(step: &Step) -> SaveResult<bool> {
    let waits = |path: &Option<PathBuf>| path.as_deref().map(there).transpose();
    let (fresh, old, now) = (waits(&step.fresh)?, waits(&step.old)?, there(&step.target)?);
    let placed = fresh == Some(false);
    if old == Some(false) && (placed || !now) {
        // The old file is nowhere.
        return Err("save_recovery");
    }
    if let (true, true, Some(fresh)) = (placed, now, &step.fresh) {
        let (_, sha) = files::hash_file(&step.target, &Arc::default(), &mut |_| {})?;
        if Some(&sha) != step.sha.as_ref() {
            return Ok(true);
        }
        fs::rename(&step.target, fresh).map_err(|_| "save_write")?;
    }
    if let (Some(true), Some(old)) = (old, &step.old) {
        if there(&step.target)? {
            return Ok(true);
        }
        fs::rename(old, &step.target).map_err(|_| "save_write")?;
    }
    Ok(false)
}
#[derive(Debug, PartialEq)]
pub enum Left {
    /// Nothing was half: before the first step or after the last one.
    Whole,
    /// The old saves are back.
    Back,
    /// They are back, but for what the game wrote since.
    Mixed,
    /// Can't be told or done now; the journal stays.
    Later,
}
pub fn read(path: &Path) -> Option<Journal> {
    let bytes = files::read_small(path, 1024 * 1024 * 1024).ok()?;
    serde_json::from_slice(&bytes).ok()
}
/// Finishes or takes back what an interrupted run left.
pub fn recover(path: &Path, journal: &mut Journal) -> Left {
    if journal.done || journal.waiting {
        clear(path, journal);
        return Left::Whole;
    }
    match back(path, journal) {
        Ok(false) => Left::Back,
        Ok(true) => Left::Mixed,
        Err(_) => Left::Later,
    }
}
/// The person went on from other saves: nothing has to be taken back here any more.
pub fn pass(path: &Path) {
    let Some(mut journal) = read(path) else {
        return;
    };
    if journal.stages.iter().all(|stage| is_stage(stage)) {
        journal.done = true;
    } else {
        journal.passed = true;
    }
    if write(path, &journal).is_ok() && journal.done {
        clear(path, &journal);
    }
}
