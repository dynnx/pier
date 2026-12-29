//! File helpers that never follow links and never leave a chosen folder. Shared by the older
//! hand-made backups (src-tauri/src/games/save_files.rs) and the save engine.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub type SaveResult<T> = Result<T, &'static str>;
/// Deeper than any game goes; a guard against folders that never end.
const DEPTH: usize = 64;

pub fn canceled(cancel: &Arc<AtomicBool>) -> SaveResult<()> {
    if cancel.load(Ordering::Relaxed) {
        Err("save_canceled")
    } else {
        Ok(())
    }
}
pub fn reparse(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}
/// Links and junctions only. Unlike `reparse` this lets files through that OneDrive keeps in the
/// cloud: they open as themselves, and many people have their Documents there.
pub fn link(meta: &fs::Metadata) -> bool {
    meta.file_type().is_symlink()
}
/// An existing folder that is not a link itself, with its real path.
pub fn folder(path: &Path) -> SaveResult<PathBuf> {
    let meta = fs::symlink_metadata(path).map_err(|_| "save_folder")?;
    if !path.is_absolute() || !meta.is_dir() || link(&meta) {
        return Err("save_folder");
    }
    path.canonicalize().map_err(|_| "save_folder")
}
/// `parts` below `root`, made where missing. Never through a link.
pub fn folders(root: &Path, parts: &[&str]) -> SaveResult<PathBuf> {
    let mut path = root.to_path_buf();
    for part in parts {
        if relative(part)?.components().count() != 1 {
            return Err("save_record");
        }
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) if link(&meta) || !meta.is_dir() => return Err("save_links"),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => match fs::create_dir(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(write_error(&e)),
            },
            Err(_) => return Err("save_read"),
        }
    }
    Ok(path)
}
pub fn plain_dir(path: &Path) -> SaveResult<PathBuf> {
    let meta = fs::symlink_metadata(path).map_err(|_| "save_folder")?;
    if !meta.is_dir() || reparse(&meta) {
        return Err("save_folder");
    }
    let canonical = path.canonicalize().map_err(|_| "save_folder")?;
    if canonical.parent().is_none() || canonical.file_name().is_none() {
        return Err("save_folder");
    }
    Ok(canonical)
}
pub fn relative(value: &str) -> SaveResult<PathBuf> {
    let path = Path::new(value);
    if value.is_empty()
        || value.len() > 2048
        || value.contains('\\')
        || value.contains(':')
        || value.contains('\0')
        || path.is_absolute()
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("save_record");
    }
    Ok(path.to_path_buf())
}
pub fn child_dir(root: &Path, name: &str) -> SaveResult<PathBuf> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name == "." || name == ".." {
        return Err("save_folder");
    }
    let path = root.join(name);
    if !path.try_exists().map_err(|_| "save_folder")? {
        match fs::create_dir(&path) {
            Ok(()) => {}
            // Another computer or thread was a moment earlier.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err("save_write"),
        }
    }
    let canonical = plain_dir(&path)?;
    if canonical.parent() != Some(root) {
        return Err("save_folder");
    }
    Ok(canonical)
}
pub fn safe_child(root: &Path, value: &str) -> SaveResult<PathBuf> {
    let relative = relative(value)?;
    let mut path = root.to_path_buf();
    let mut parts = relative.components().peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        if parts.peek().is_some() {
            let canonical = plain_dir(&path)?;
            if !canonical.starts_with(root) {
                return Err("save_links");
            }
        }
    }
    Ok(path)
}
pub fn free_bytes(path: &Path) -> Option<u64> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(
                path: *const u16,
                available: *mut u64,
                total: *mut u64,
                free: *mut u64,
            ) -> i32;
        }
        let name = path
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let mut available = 0;
        (unsafe {
            GetDiskFreeSpaceExW(
                name.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        } != 0)
            .then_some(available)
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let name = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
        let mut stat = unsafe { std::mem::zeroed::<libc::statvfs>() };
        (unsafe { libc::statvfs(name.as_ptr(), &mut stat) } == 0)
            .then(|| (stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = path;
        None
    }
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn is_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn stamp(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos() as u64)
}
/// Onto the disk. A network share on a Mac refuses the strong form, so fall back to the plain one.
pub fn sync(file: &File) -> SaveResult<()> {
    match file.sync_all() {
        Ok(()) => Ok(()),
        #[cfg(unix)]
        Err(_) => {
            use std::os::fd::AsRawFd;
            if unsafe { libc::fsync(file.as_raw_fd()) } == 0 {
                Ok(())
            } else {
                Err("save_write")
            }
        }
        #[cfg(not(unix))]
        Err(_) => Err("save_write"),
    }
}
/// The error of a failed write: a full disk is its own message.
pub fn write_error(error: &std::io::Error) -> &'static str {
    match error.raw_os_error() {
        #[cfg(unix)]
        Some(libc::ENOSPC) | Some(libc::EDQUOT) => "save_space",
        #[cfg(windows)]
        Some(39) | Some(112) | Some(1295) => "save_space",
        _ => "save_write",
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    /// With `/`, inside the folder that was looked at.
    pub path: String,
    pub bytes: u64,
    /// Nanoseconds since 1970.
    pub modified: u64,
}
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Look {
    pub files: Vec<Seen>,
    pub dirs: Vec<String>,
}
/// Reads names, sizes and dates; no contents. A link anywhere is an error: copying around it
/// would look like a complete backup.
pub fn look(root: &Path, cancel: &Arc<AtomicBool>) -> SaveResult<Look> {
    let mut found = Look::default();
    walk(root, "", 0, &mut found, cancel)?;
    found.files.sort_by(|a, b| a.path.cmp(&b.path));
    found.dirs.sort();
    Ok(found)
}
fn walk(
    dir: &Path,
    prefix: &str,
    depth: usize,
    found: &mut Look,
    cancel: &Arc<AtomicBool>,
) -> SaveResult<()> {
    if depth > DEPTH {
        return Err("save_links");
    }
    for entry in fs::read_dir(dir).map_err(|_| "save_read")? {
        canceled(cancel)?;
        let entry = entry.map_err(|_| "save_read")?;
        let name = entry.file_name();
        let name = name.to_str().ok_or("save_name")?;
        if litter(name) {
            continue;
        }
        let path = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}/{name}")
        };
        relative(&path).map_err(|_| "save_name")?;
        let meta = fs::symlink_metadata(entry.path()).map_err(|_| "save_changed")?;
        if link(&meta) {
            return Err("save_links");
        }
        if meta.is_dir() {
            walk(&entry.path(), &path, depth + 1, found, cancel)?;
            found.dirs.push(path);
        } else if meta.is_file() {
            found.files.push(Seen {
                path,
                bytes: meta.len(),
                modified: stamp(&meta),
            });
        } else {
            return Err("save_links");
        }
    }
    Ok(())
}
/// Files of the system and of Pier itself, not of a game.
pub fn litter(name: &str) -> bool {
    name == ".DS_Store"
        || name.eq_ignore_ascii_case("desktop.ini")
        || name.eq_ignore_ascii_case("thumbs.db")
        || name.starts_with(".pier-restore-")
        || name.starts_with(".harbor-save-")
}
pub fn see(path: &Path, name: &str) -> SaveResult<Option<Seen>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if link(&meta) || !meta.is_file() => Err("save_links"),
        Ok(meta) => Ok(Some(Seen {
            path: name.into(),
            bytes: meta.len(),
            modified: stamp(&meta),
        })),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("save_read"),
    }
}

/// Reads a whole file. `beat` hears every piece, for progress and for noticing a dead share.
pub fn hash_file(
    path: &Path,
    cancel: &Arc<AtomicBool>,
    beat: &mut dyn FnMut(u64),
) -> SaveResult<(u64, String)> {
    let mut input = File::open(path).map_err(|_| "save_read")?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 256 * 1024];
    let mut size = 0u64;
    loop {
        canceled(cancel)?;
        let count = input.read(&mut buffer).map_err(|_| "save_read")?;
        if count == 0 {
            return Ok((size, format!("{:x}", hash.finalize())));
        }
        size += count as u64;
        hash.update(&buffer[..count]);
        beat(count as u64);
    }
}
/// Copies into a file that must not exist yet, puts it on the disk and reads it back.
pub fn copy_checked(
    from: &Path,
    to: &Path,
    expected: (u64, &str),
    modified: Option<u64>,
    cancel: &Arc<AtomicBool>,
    beat: &mut dyn FnMut(u64),
) -> SaveResult<()> {
    let result = (|| {
        let mut input = File::open(from).map_err(|_| "save_read")?;
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(to)
            .map_err(|e| write_error(&e))?;
        let mut buffer = vec![0; 256 * 1024];
        let mut size = 0u64;
        loop {
            canceled(cancel)?;
            let count = input.read(&mut buffer).map_err(|_| "save_read")?;
            if count == 0 {
                break;
            }
            size += count as u64;
            if size > expected.0 {
                return Err("save_changed");
            }
            output
                .write_all(&buffer[..count])
                .map_err(|e| write_error(&e))?;
            beat(count as u64);
        }
        if let Some(ns) = modified {
            let at = UNIX_EPOCH + Duration::from_nanos(ns);
            let _ = output.set_times(fs::FileTimes::new().set_modified(at));
        }
        sync(&output)?;
        drop(output);
        let (size, sha) = hash_file(to, cancel, &mut |_| beat(0))?;
        if size != expected.0 || sha != expected.1 {
            return Err("save_changed");
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(to);
    }
    result
}
/// A small file of Pier's own, whole or not at all.
pub fn write_small(path: &Path, bytes: &[u8]) -> SaveResult<()> {
    let parent = path.parent().ok_or("save_write")?;
    let temp = parent.join(format!(".pier-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| write_error(&e))?;
        file.write_all(bytes).map_err(|e| write_error(&e))?;
        sync(&file)?;
        drop(file);
        if fs::read(&temp).map_err(|_| "save_write")? != bytes {
            return Err("save_write");
        }
        fs::rename(&temp, path).map_err(|_| "save_write")
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}
pub fn read_small(path: &Path, limit: u64) -> SaveResult<Vec<u8>> {
    let meta = fs::symlink_metadata(path).map_err(|_| "save_read")?;
    if link(&meta) || !meta.is_file() || meta.len() > limit {
        return Err("save_record");
    }
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(|_| "save_read")?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "save_read")?;
    if bytes.len() as u64 > limit {
        return Err("save_record");
    }
    Ok(bytes)
}
/// Without the `\\?\` Windows puts in front, for showing and comparing.
pub fn shown(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
    }
}
/// For comparing two places on this computer.
pub fn path_key(path: &Path) -> String {
    let text = shown(path).replace('\\', "/");
    let text = text.trim_end_matches('/');
    if cfg!(any(windows, target_os = "macos")) {
        text.to_lowercase()
    } else {
        text.to_string()
    }
}
/// The same place, or `path` somewhere inside `parent`.
pub fn inside(path: &Path, parent: &Path) -> bool {
    let (path, parent) = (path_key(path), path_key(parent));
    path == parent
        || path
            .strip_prefix(&parent)
            .is_some_and(|rest| rest.starts_with('/'))
}
