//! Removes what an interrupted extraction left, and nothing else. A folder goes only when it is
//! named in Pier's own record of that job, has Pier's own name and lies where the job unpacked.
//! A folder that is in no record is never touched.
use super::*;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Cleared {
    /// There is no folder any more.
    Gone,
    /// It can't be reached or removed now.
    Later,
    /// Not proven to be Pier's: it stays.
    Kept,
}

fn own_name(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix(".harbor-extract-"))
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok_and(|parsed| parsed.to_string() == id))
}

pub(super) fn clear(job: &ArchiveJob) -> Cleared {
    let Some(stage) = job.stage.as_ref().map(Path::new) else {
        return Cleared::Gone;
    };
    let Some(parent) = Path::new(&job.destination).parent() else {
        return Cleared::Kept;
    };
    if matches!(job.status, Status::Running | Status::Complete)
        || !stage.is_absolute()
        || !own_name(stage)
        || stage.parent() != Some(parent)
    {
        return Cleared::Kept;
    }
    match fs::symlink_metadata(stage) {
        Ok(_) => {}
        // On a drive that is away the folder is missing too, but not gone.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && parent.is_dir() => {
            return Cleared::Gone
        }
        Err(_) => return Cleared::Later,
    }
    // No link, neither the folder itself nor anything on the way to it.
    match archives::plain_dir(stage) {
        Ok(real) if real == stage => {}
        _ => return Cleared::Kept,
    }
    // Links inside are removed as links; what they point at stays.
    match fs::remove_dir_all(stage) {
        Ok(()) => Cleared::Gone,
        Err(_) => Cleared::Later,
    }
}

impl Archives {
    /// Folders of entries that somebody took off while they could not be removed.
    pub(super) fn clear_removed(&self) {
        let waiting: Vec<ArchiveJob> = match self.jobs.lock() {
            Ok(held) => held.iter().filter(|job| job.removed).cloned().collect(),
            Err(_) => return,
        };
        for job in waiting {
            if clear(&job) == Cleared::Later {
                continue;
            }
            let Ok(mut held) = self.jobs.lock() else {
                return;
            };
            let next: Vec<_> = held
                .iter()
                .filter(|old| old.id != job.id)
                .cloned()
                .collect();
            if self.persist(&next).is_ok() {
                *held = next;
            }
        }
    }
}

#[cfg(test)]
#[path = "archive_stages_tests.rs"]
mod tests;
