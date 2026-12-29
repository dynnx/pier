use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

/// Writes a file the person chose. What was there stays whole until all of the new text is on the
/// disk: with the disk full, saving over an older backup would otherwise leave neither.
pub(crate) fn save_text(path: &Path, text: &str) -> Result<(), String> {
    save_with(path, |file| file.write_all(text.as_bytes()))
}

fn save_with(path: &Path, fill: impl FnOnce(&mut File) -> io::Result<()>) -> Result<(), String> {
    let failed = |e: io::Error| format!("write file: {e}");
    if let Some(folder) = path.parent().filter(|one| !one.as_os_str().is_empty()) {
        fs::create_dir_all(folder).map_err(|e| format!("create folder: {e}"))?;
    }
    // A link stays a link, and the file it leads to gets the text.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let old = match fs::metadata(&target) {
        Ok(old) => old,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            // Nothing to lose here, and macOS can ask before it allows a second file beside it.
            let (mut half, mut file) = Half::new(target, is_backup(path)).map_err(failed)?;
            fill(&mut file).map_err(failed)?;
            on_the_disk(file.sync_all(), || plain_sync(&file)).map_err(failed)?;
            half.done = true;
            return Ok(());
        }
        Err(e) => return Err(failed(e)),
    };
    // Renaming would also go over a file that may not be written.
    let mut here = OpenOptions::new()
        .write(true)
        .open(&target)
        .map_err(failed)?;
    if !old.is_file() {
        return fill(&mut here).map_err(failed);
    }
    drop(here);
    clear_left_over(&target);
    let (mut half, mut file) = Half::beside(&target).map_err(failed)?;
    // Before there is anything to read in it. Not every disk has them.
    let _ = file.set_permissions(old.permissions());
    fill(&mut file).map_err(failed)?;
    // A full disk can also say so only here.
    on_the_disk(file.sync_all(), || plain_sync(&file)).map_err(failed)?;
    drop(file);
    fs::rename(&half.path, &target).map_err(failed)?;
    half.done = true;
    Ok(())
}

/// A backup can hold sign-ins, so a new one is for its owner only.
fn is_backup(path: &Path) -> bool {
    path.extension()
        .is_some_and(|end| end.eq_ignore_ascii_case("harbx"))
}

/// A Mac asks the drive itself to finish, which a network share can refuse.
fn on_the_disk(asked: io::Result<()>, plain: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
    match asked {
        Err(e) if is_refused(&e) => plain(),
        other => other,
    }
}

#[cfg(unix)]
fn is_refused(e: &io::Error) -> bool {
    e.raw_os_error().is_some_and(|code| {
        [libc::ENOTSUP, libc::EOPNOTSUPP, libc::ENOTTY, libc::EINVAL].contains(&code)
    })
}

#[cfg(not(unix))]
fn is_refused(_: &io::Error) -> bool {
    false
}

#[cfg(unix)]
fn plain_sync(file: &File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // SAFETY: `file` is open for as long as this call lasts.
    if unsafe { libc::fsync(file.as_raw_fd()) } == 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    // A disk that knows neither way still has the text.
    if is_refused(&error) {
        Ok(())
    } else {
        Err(error)
    }
}

#[cfg(not(unix))]
fn plain_sync(file: &File) -> io::Result<()> {
    file.sync_all()
}

/// The new text while it is being written. Gone again when that fails.
struct Half {
    path: PathBuf,
    done: bool,
}

impl Half {
    fn new(path: PathBuf, private: bool) -> io::Result<(Self, File)> {
        let mut how = OpenOptions::new();
        how.write(true).create_new(true);
        #[cfg(unix)]
        if private {
            use std::os::unix::fs::OpenOptionsExt;
            how.mode(0o600);
        }
        #[cfg(not(unix))]
        let _ = private;
        let file = how.open(&path)?;
        Ok((Self { path, done: false }, file))
    }

    fn beside(target: &Path) -> io::Result<(Self, File)> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        loop {
            let number = NEXT.fetch_add(1, Ordering::Relaxed);
            let name = format!(".pier-{}-{number}.part", std::process::id());
            match Self::new(target.with_file_name(name), true) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                other => return other,
            }
        }
    }
}

impl Drop for Half {
    fn drop(&mut self) {
        if !self.done {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// What a save that was cut off, by a crash or the power, left beside this file. A save takes
/// seconds, so a part file this old is nobody's any more.
fn clear_left_over(target: &Path) {
    const OLD: Duration = Duration::from_secs(60 * 60);
    let Some(files) = target.parent().and_then(|folder| fs::read_dir(folder).ok()) else {
        return;
    };
    for one in files.flatten() {
        let old = || one.metadata().ok()?.modified().ok()?.elapsed().ok();
        if one.file_name().to_str().is_some_and(is_part_name) && old().is_some_and(|age| age > OLD)
        {
            let _ = fs::remove_file(one.path());
        }
    }
}

/// Only the names `Half::beside` gives.
fn is_part_name(name: &str) -> bool {
    let number = |text: &str| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
    name.strip_prefix(".pier-")
        .and_then(|rest| rest.strip_suffix(".part"))
        .and_then(|rest| rest.split_once('-'))
        .is_some_and(|(process, count)| number(process) && number(count))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let root = std::env::var_os("HARBOR_TEST_ROOT")
                .map_or_else(std::env::temp_dir, PathBuf::from)
                .join(format!("save-text-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }
        fn names(&self) -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(&self.0)
                .unwrap()
                .map(|one| one.unwrap().file_name().into_string().unwrap())
                .collect();
            names.sort();
            names
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// Some of the text goes on the disk, and then it is full.
    fn full(file: &mut File) -> io::Result<()> {
        file.write_all(b"{\"half\":")?;
        Err(io::Error::other("No space left on device"))
    }

    #[test]
    fn a_full_disk_leaves_the_older_backup_whole() {
        let folder = Folder::new("full");
        let backup = folder.0.join("pier.harbx");
        fs::write(&backup, "the older backup").unwrap();
        let error = save_with(&backup, full).unwrap_err();
        assert!(error.contains("No space left"), "{error}");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "the older backup");
        assert_eq!(folder.names(), ["pier.harbx"]);
    }

    #[test]
    fn a_full_disk_leaves_no_half_file_where_there_was_none() {
        let folder = Folder::new("new");
        save_with(&folder.0.join("pier.harbx"), full).unwrap_err();
        assert!(folder.names().is_empty());
    }

    #[test]
    fn a_newer_backup_takes_the_place_of_the_older_one() {
        let folder = Folder::new("over");
        let backup = folder.0.join("made/here/pier.harbx");
        save_text(&backup, "a long older backup").unwrap();
        save_text(&backup, "newer").unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), "newer");
        assert_eq!(fs::read_dir(backup.parent().unwrap()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn where_only_the_chosen_file_may_be_written_it_stays_as_it_is() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new("closed");
        let backup = folder.0.join("pier.harbx");
        fs::write(&backup, "the older backup").unwrap();
        let may = |mode| fs::set_permissions(&folder.0, fs::Permissions::from_mode(mode)).unwrap();
        may(0o555);
        let saved = save_text(&backup, "newer");
        may(0o755);
        assert!(saved.is_err());
        assert_eq!(fs::read_to_string(&backup).unwrap(), "the older backup");
    }

    #[cfg(unix)]
    #[test]
    fn links_rights_and_locked_files_stay_as_they_were() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new("link");
        let (real, link) = (folder.0.join("real.harbx"), folder.0.join("link.harbx"));
        fs::write(&real, "older").unwrap();
        fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        save_text(&link, "newer").unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "newer");
        assert_eq!(
            fs::metadata(&real).unwrap().permissions().mode() & 0o777,
            0o600
        );
        fs::set_permissions(&real, fs::Permissions::from_mode(0o400)).unwrap();
        save_text(&real, "not this").unwrap_err();
        assert_eq!(fs::read_to_string(&real).unwrap(), "newer");
        assert_eq!(folder.names(), ["link.harbx", "real.harbx"]);
    }
    #[test]
    fn a_drive_that_refuses_gets_the_plain_way_and_a_full_one_still_fails() {
        #[cfg(unix)]
        for code in [libc::ENOTSUP, libc::ENOTTY, libc::EINVAL] {
            let mut asked = false;
            let refused = Err(io::Error::from_raw_os_error(code));
            on_the_disk(refused, || {
                asked = true;
                Ok(())
            })
            .unwrap();
            assert!(asked);
        }
        #[cfg(unix)]
        for code in [libc::ENOSPC, libc::EIO] {
            let broken = Err(io::Error::from_raw_os_error(code));
            on_the_disk(broken, || panic!("not asked")).unwrap_err();
        }
        on_the_disk(Ok(()), || panic!("not asked")).unwrap();
        let folder = Folder::new("sync");
        plain_sync(&File::create(folder.0.join("one")).unwrap()).unwrap();
    }

    #[test]
    fn a_new_file_has_no_second_one_beside_it() {
        let folder = Folder::new("alone");
        let backup = folder.0.join("pier.harbx");
        save_with(&backup, |file| {
            assert_eq!(folder.names(), ["pier.harbx"]);
            file.write_all(b"new")
        })
        .unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), "new");
    }

    #[cfg(unix)]
    #[test]
    fn nobody_else_can_read_a_backup_while_it_is_written() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new("rights");
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        let backup = folder.0.join("pier.harbx");
        for text in ["new", "over the old one"] {
            save_with(&backup, |file| {
                assert_eq!(file.metadata()?.permissions().mode() & 0o777, 0o600);
                file.write_all(text.as_bytes())
            })
            .unwrap();
            assert_eq!(mode(&backup), 0o600);
        }
        fs::set_permissions(&backup, fs::Permissions::from_mode(0o640)).unwrap();
        save_text(&backup, "shared on purpose").unwrap();
        assert_eq!(mode(&backup), 0o640);
    }

    #[test]
    fn only_old_part_files_of_our_own_are_cleared() {
        let folder = Folder::new("left");
        let hours_ago = std::time::SystemTime::now() - Duration::from_secs(3 * 60 * 60);
        let names = [
            ".pier-12-0.part",
            ".pier-notes.part",
            "film.part",
            ".pier-12-0.part.txt",
        ];
        for name in names {
            let file = File::create(folder.0.join(name)).unwrap();
            file.set_modified(hours_ago).unwrap();
        }
        fs::write(folder.0.join(".pier-13-0.part"), "being written").unwrap();
        fs::write(folder.0.join("pier.harbx"), "older").unwrap();
        save_text(&folder.0.join("pier.harbx"), "newer").unwrap();
        let mut left = vec![".pier-13-0.part", "pier.harbx"];
        left.extend(&names[1..]);
        left.sort();
        assert_eq!(folder.names(), left);
    }
}
