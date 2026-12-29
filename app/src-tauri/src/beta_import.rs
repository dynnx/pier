//! The first start of Pier Beta (beta.rs) takes over what the normal Pier on this PC has: settings,
//! profiles, library, add-ons and watch history. The normal Pier's folders are only ever read.
//!
//! All or nothing, before a window opens: everything is copied beside the place it belongs, and the
//! last step is one rename. A start that stopped before it begins again; one after it never copies.

use serde_json::Value;
use std::io::{Error, ErrorKind, Result};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const PIER: &str = "io.github.dynnx.harborplus";
const WEB: &str = "EBWebView";
/// In our settings folder. Whoever has it never copies again.
const DONE: &str = "first-start.json";
/// In our local folder, while a copied `EBWebView` stands there without its settings folder.
const UNFINISHED: &str = "first-start.copying";
const TRIES: u32 = 3;
const SPARE: u64 = 1 << 30;

/// What stays with the normal Pier.
const LEFT_BEHIND: &[&str] = &[
    // Its own running, repairing and updating.
    "crash-recovery",
    "update-recovery",
    "harbor-mpv.log",
    "harbor-subs",
    "engine",
    "engine.json",
    "settings.json.before-subling",
    WEB,
    // Downloads and installs it is in the middle of, and games it has running.
    "game-archives",
    "game-download-queue",
    "game-preparation",
    "game-setup",
    "game-torrents",
    "custom-game-sessions.json",
    "launcher-sessions.sqlite",
    // Two apps would both record the same programme.
    "recordings.json",
    // Sign-ins that Windows or the service ties to one app: asked for again.
    "game-accounts",
    "source-browsers",
    "spotify",
    "spotify-soloist",
    "ytmusic",
    "ytmusic-session-enabled",
    // How other devices reach that one app.
    "web-remote-token.txt",
    "streaming-server-address.txt",
];
/// Of `games/` only the emulators and their saves; the rest is its downloads and their backups.
const GAMES_KEPT: &[&str] = &["retro", "retro-saves"];
/// Cookies stay behind: Windows locks them to the other web view, so sites ask for a sign-in.
const WEB_TAKEN: &[&str] = &["Default/Local Storage", "Default/IndexedDB"];

/// Sign-ins that give out a new key each time they are used, so two apps would throw each other
/// out, and the names other devices know the normal Pier by.
const SECRETS_LEFT: &[&str] = &[
    "harbor.trakt.session.v1",
    "harbor.mal.session.v1",
    "harbor.tvlink.identity.v1",
    "harbor.tvlink.vault.v1",
    "harbor.tvlink.harbors.v1",
    "harbor.spotify.v1",
];
const OWN_SERVER: &str = "harbor.own-server.token.v1";
/// Both apps would download the same new episodes.
const USER_DATA_LEFT: &[&str] = &["harbor.auto-download.v1"];
const SETTINGS_LEFT: &[&str] = &[
    "traktAccessToken",
    "traktRefreshToken",
    "traktExpiresAt",
    // Folders each app empties by itself: in a shared one it would be the other's film.
    "streamCacheDir",
    "playbackCacheDir",
    "playerDiskCacheDir",
];

#[derive(Debug, PartialEq)]
pub enum Start {
    /// An earlier start did it.
    Already,
    /// This PC has no normal Pier with anything in it.
    Nothing,
    Copied,
}

#[derive(Debug)]
pub enum Stop {
    /// The normal Pier is open, or was opened meanwhile.
    Open,
    /// Not enough room: this many bytes are needed.
    Full(u64),
    Failed(Error),
}

impl From<Error> for Stop {
    fn from(error: Error) -> Self {
        // A web view of the normal Pier that is still closing holds its files for a moment.
        // ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION; ERROR_DISK_FULL.
        match error.raw_os_error() {
            Some(32 | 33) => Stop::Open,
            Some(112) => Stop::Full(0),
            _ => Stop::Failed(error),
        }
    }
}

/// What the tests put something else in the place of.
pub struct Pc<'a> {
    pub open: &'a dyn Fn() -> bool,
    pub free: &'a dyn Fn(&Path) -> Option<u64>,
    pub copy: &'a dyn Fn(&Path, &Path) -> Result<u64>,
    /// Called before each step that changes something on the disk.
    pub step: &'a dyn Fn(&str) -> Result<()>,
}

#[derive(Clone, Debug, PartialEq)]
struct Item {
    path: PathBuf,
    size: u64,
    time: SystemTime,
}

fn is_one_of(name: &str, list: &[&str]) -> bool {
    list.iter().any(|item| item.eq_ignore_ascii_case(name))
}

/// Halves of files, and what a running database makes for itself.
fn is_scrap(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [".tmp", ".writing", ".importing", "-shm"]
        .iter()
        .any(|end| name.ends_with(end))
        || (name.contains(".damaged") && name.ends_with(".json"))
        || name == "lock"
}

/// Every file under `folder` that `take` agrees to, relative to it. A link is never followed.
fn list(folder: &Path, take: &dyn Fn(&Path) -> bool) -> Result<Vec<Item>> {
    fn walk(
        root: &Path,
        at: &Path,
        take: &dyn Fn(&Path) -> bool,
        out: &mut Vec<Item>,
    ) -> Result<()> {
        for entry in std::fs::read_dir(root.join(at))? {
            let entry = entry?;
            let path = at.join(entry.file_name());
            if is_scrap(&entry.file_name().to_string_lossy()) || !take(&path) {
                continue;
            }
            let kind = entry.file_type()?;
            if kind.is_dir() {
                walk(root, &path, take, out)?;
            } else if kind.is_file() {
                let about = std::fs::metadata(entry.path())?;
                out.push(Item {
                    path,
                    size: about.len(),
                    time: about.modified()?,
                });
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    match std::fs::metadata(folder) {
        Ok(_) => walk(folder, Path::new(""), take, &mut out)?,
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

fn is_taken(path: &Path) -> bool {
    let parts: Vec<_> = path.iter().map(|part| part.to_string_lossy()).collect();
    match parts.as_slice() {
        [games, inside, ..] if games.eq_ignore_ascii_case("games") => is_one_of(inside, GAMES_KEPT),
        [first, ..] => !is_one_of(first, LEFT_BEHIND) && first != DONE,
        [] => false,
    }
}

fn settings_of(folder: &Path) -> Result<Vec<Item>> {
    list(folder, &is_taken)
}

fn web_of(folder: &Path) -> Result<Vec<Item>> {
    let mut out = Vec::new();
    for part in WEB_TAKEN {
        for item in list(&folder.join(part), &|_| true)? {
            out.push(Item {
                path: Path::new(part).join(&item.path),
                ..item
            });
        }
    }
    Ok(out)
}

fn copy_all(from: &Path, to: &Path, items: &[Item], pc: &Pc) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for item in items {
        let target = to.join(&item.path);
        if let Some(folder) = target.parent() {
            std::fs::create_dir_all(folder)?;
        }
        (pc.copy)(&from.join(&item.path), &target)?;
        if std::fs::metadata(&target)?.len() != item.size {
            return Err(Error::new(
                ErrorKind::UnexpectedEof,
                format!("{} was not copied whole", item.path.display()),
            ));
        }
    }
    Ok(())
}

/// A virus scanner may hold a new file for a moment, which stops the rename.
fn rename(from: &Path, to: &Path) -> Result<()> {
    let mut tries = 0;
    loop {
        match std::fs::rename(from, to) {
            Err(_) if tries < 20 && from.exists() && !to.exists() => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

fn remove(path: &Path) -> Result<()> {
    let gone = match std::fs::symlink_metadata(path) {
        Ok(about) if about.is_dir() => std::fs::remove_dir_all(path),
        Ok(_) => std::fs::remove_file(path),
        Err(error) => Err(error),
    };
    match gone {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// `io.github.dynnx.harborplus.beta` has a dot, so `with_extension` would cut its end off.
fn beside(path: &Path, end: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(end);
    path.with_file_name(name)
}

/// Something of ours without the mark that the copy was finished is kept, out of the way.
fn set_aside(path: &Path) -> Result<()> {
    if std::fs::symlink_metadata(path).is_err() {
        return Ok(());
    }
    let free = (1..)
        .map(|n| beside(path, &format!(".before-{n}")))
        .find(|name| !name.exists());
    rename(path, &free.unwrap_or_else(|| beside(path, ".before")))
}

/// Paths into the normal Pier's own folders become paths into ours, so nothing there is ever
/// changed or deleted from here. None: the text has no such path.
fn in_our_folder(text: &str, ours: &str) -> Option<String> {
    const OPENS: &[&str] = &["\\", "/", "%5c", "%2f"];
    const CLOSES: &[&str] = &["\\", "/", "%5c", "%2f", "\""];
    let starts = |rest: &str| {
        rest.is_empty()
            || CLOSES.iter().any(|sign| {
                rest.get(..sign.len())
                    .is_some_and(|it| it.eq_ignore_ascii_case(sign))
            })
    };
    let ends = |before: &str| {
        OPENS.iter().any(|sign| {
            before
                .len()
                .checked_sub(sign.len())
                .and_then(|at| before.get(at..))
                .is_some_and(|it| it.eq_ignore_ascii_case(sign))
        })
    };
    let mut out = String::new();
    let mut done = 0;
    for (at, _) in text.match_indices(PIER) {
        let after = at + PIER.len();
        if ends(&text[..at]) && starts(&text[after..]) {
            out.push_str(&text[done..at]);
            out.push_str(ours);
            done = after;
        }
    }
    (done > 0).then(|| out + &text[done..])
}

fn is_key(key: &str, list: &[&str]) -> bool {
    list.iter().any(|name| {
        key.strip_prefix(name)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
    })
}

/// These also stand in settings of older versions, which are texts inside the file.
fn without_left(value: &mut Value) {
    match value {
        Value::Object(fields) => {
            for key in SETTINGS_LEFT {
                fields.remove(*key);
            }
            fields.values_mut().for_each(without_left);
        }
        Value::Array(items) => items.iter_mut().for_each(without_left),
        Value::String(text) if SETTINGS_LEFT.iter().any(|key| text.contains(key)) => {
            if let Ok(mut inside @ (Value::Object(_) | Value::Array(_))) =
                serde_json::from_str(text)
            {
                without_left(&mut inside);
                *text = inside.to_string();
            }
        }
        _ => {}
    }
}

fn gives_new_keys(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .is_some_and(|pair| pair.get("refresh").is_some())
}

/// The three files the page keeps its choices in. One that cannot be read is not brought along: the
/// page has the same in its own storage, and writes the file again.
fn adapt_page_file(path: &Path) -> Result<()> {
    let bytes = match std::fs::read(path) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        read => read?,
    };
    let Ok(Value::Object(mut fields)) = serde_json::from_slice(&bytes) else {
        return remove(path);
    };
    match path.file_name().and_then(|name| name.to_str()) {
        Some("secrets.json") => fields.retain(|key, value| {
            !is_key(key, SECRETS_LEFT) && !(is_key(key, &[OWN_SERVER]) && gives_new_keys(value))
        }),
        Some("user-data.json") => fields.retain(|key, _| !is_key(key, USER_DATA_LEFT)),
        _ => {}
    }
    let mut all = Value::Object(fields);
    without_left(&mut all);
    std::fs::write(path, serde_json::to_vec(&all)?)
}

/// The music lists name their covers by full path. A list that cannot be changed stays as it is.
fn adapt_database(path: &Path, ours: &str) -> rusqlite::Result<()> {
    let db = rusqlite::Connection::open(path)?;
    let tables: Vec<String> = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let quoted = |name: &str| format!("\"{}\"", name.replace('"', "\"\""));
    let mut change = String::new();
    for table in &tables {
        let columns: Vec<String> = db
            .prepare(&format!("PRAGMA table_info({})", quoted(table)))?
            .query_map([], |row| row.get(1))?
            .collect::<rusqlite::Result<_>>()?;
        for column in &columns {
            let (table, column) = (quoted(table), quoted(column));
            for sign in ["\\", "/", "%5C", "%2F"] {
                change.push_str(&format!(
                    "UPDATE {table} SET {column} = replace({column}, '{PIER}{sign}', '{ours}{sign}') \
                     WHERE typeof({column}) = 'text' AND instr({column}, '{PIER}{sign}') > 0;"
                ));
            }
        }
    }
    db.execute_batch(&format!("BEGIN;{change}COMMIT;"))
}

fn adapt(staged: &Path, items: &[Item], ours: &str) -> Result<()> {
    for name in ["secrets.json", "settings.json", "user-data.json"] {
        adapt_page_file(&staged.join(name))?;
    }
    for item in items {
        let path = staged.join(&item.path);
        let name = item.path.to_string_lossy();
        if name.ends_with(".json") && item.size < 256 << 20 {
            // One with odd letters in it is no list of ours.
            if let Ok(text) = std::fs::read_to_string(&path) {
                if let Some(changed) = in_our_folder(&text, ours) {
                    std::fs::write(&path, changed)?;
                }
            }
        } else if name == "music.db" || (name.starts_with("music-") && name.ends_with(".db")) {
            if let Err(error) = adapt_database(&path, ours) {
                eprintln!(
                    "[pier-beta] {} keeps its old paths: {error}",
                    item.path.display()
                );
            }
        }
    }
    Ok(())
}

/// On the disk for good. Otherwise a power cut could leave the mark there and the files empty.
fn settle(path: &Path) {
    // Windows only does this for a file that was opened to write.
    let _ = std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|file| file.sync_all());
}

/// `roaming` and `local` are the PC's two folders for app data, `id` is Pier Beta's.
pub fn import(roaming: &Path, local: &Path, id: &str, pc: &Pc) -> std::result::Result<Start, Stop> {
    let (from, from_web) = (roaming.join(PIER), local.join(PIER).join(WEB));
    let (ours, home) = (roaming.join(id), local.join(id));
    let (web, unfinished) = (home.join(WEB), home.join(UNFINISHED));
    if ours.join(DONE).is_file() {
        let _ = remove(&unfinished);
        return Ok(Start::Already);
    }
    let (half, half_web) = (beside(&ours, ".importing"), beside(&web, ".importing"));
    (pc.step)("clean")?;
    remove(&half)?;
    remove(&half_web)?;
    if unfinished.exists() {
        remove(&web)?;
        remove(&unfinished)?;
    }

    for turn in 1.. {
        if (pc.open)() {
            return Err(Stop::Open);
        }
        let (settings, pages) = (settings_of(&from)?, web_of(&from_web)?);
        let found = !settings.is_empty() || !pages.is_empty();
        let size: u64 = settings.iter().chain(&pages).map(|item| item.size).sum();
        let need = size.saturating_add(SPARE);
        if found && (pc.free)(roaming).is_some_and(|free| free < need) {
            return Err(Stop::Full(need));
        }
        (pc.step)("copy")?;
        copy_all(&from, &half, &settings, pc)?;
        copy_all(&from_web, &half_web, &pages, pc)?;
        // The normal Pier may have been opened, used and closed again meanwhile.
        if (pc.open)() {
            return Err(Stop::Open);
        }
        if settings_of(&from)? != settings || web_of(&from_web)? != pages {
            remove(&half)?;
            remove(&half_web)?;
            if turn == TRIES {
                return Err(Stop::Open);
            }
            continue;
        }
        (pc.step)("adapt")?;
        adapt(&half, &settings, id)?;
        for (folder, items) in [(&half, &settings), (&half_web, &pages)] {
            for item in items {
                settle(&folder.join(&item.path));
            }
        }

        (pc.step)("aside")?;
        set_aside(&ours)?;
        set_aside(&web)?;
        (pc.step)("note")?;
        std::fs::write(&unfinished, "")?;
        (pc.step)("web")?;
        rename(&half_web, &web)?;
        (pc.step)("mark")?;
        let mark = serde_json::json!({ "copied": found });
        let file = half.join(DONE);
        std::fs::write(&file, mark.to_string())?;
        settle(&file);
        (pc.step)("settings")?;
        rename(&half, &ours)?;
        let _ = (pc.step)("done").and_then(|()| remove(&unfinished));
        return Ok(if found { Start::Copied } else { Start::Nothing });
    }
    unreachable!("the last turn returns")
}

/// Whether the page has to look through its copied storage once (beta-first-start.js).
pub fn was_copied(roaming: &Path, id: &str) -> bool {
    std::fs::read(roaming.join(id).join(DONE))
        .ok()
        .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
        .is_some_and(|mark| mark["copied"] == true)
}

/// False: the user would rather not start now.
#[cfg(windows)]
pub fn run(id: &str) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_TIMEOUT};
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::Win32::System::Threading::{
        CreateMutexW, OpenMutexW, ReleaseMutex, WaitForSingleObject, SYNCHRONIZATION_SYNCHRONIZE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDRETRY, MB_ICONINFORMATION, MB_RETRYCANCEL, MB_SETFOREGROUND,
    };

    let (Some(roaming), Some(local)) = (
        std::env::var_os("APPDATA"),
        std::env::var_os("LOCALAPPDATA"),
    ) else {
        return true;
    };
    let (roaming, local) = (PathBuf::from(roaming), PathBuf::from(local));

    // One launch at a time. The first one opens the window when its copy is done.
    struct Turn(HANDLE);
    impl Drop for Turn {
        fn drop(&mut self) {
            unsafe {
                let _ = ReleaseMutex(self.0);
                let _ = CloseHandle(self.0);
            }
        }
    }
    let name = HSTRING::from(format!(r"Local\{id}.first-start"));
    let _turn = match unsafe { CreateMutexW(None, false, &name) } {
        Ok(turn) if unsafe { WaitForSingleObject(turn, 0) } == WAIT_TIMEOUT => {
            let _ = unsafe { CloseHandle(turn) };
            return false;
        }
        turn => turn.ok().map(Turn),
    };

    // Every Pier holds the first one for as long as it runs (official_import.rs), and the second one
    // belongs to the single-instance plugin.
    let open = || {
        [format!(r"Local\{PIER}.running"), format!("{PIER}-sim")]
            .iter()
            .any(|name| unsafe {
                OpenMutexW(
                    SYNCHRONIZATION_SYNCHRONIZE,
                    false,
                    &HSTRING::from(name.as_str()),
                )
                .map(|held| {
                    let _ = CloseHandle(held);
                })
                .is_ok()
            })
    };
    let free = |folder: &Path| {
        let mut bytes = 0u64;
        unsafe {
            GetDiskFreeSpaceExW(
                &HSTRING::from(folder.as_os_str()),
                Some(&mut bytes),
                None,
                None,
            )
        }
        .ok()
        .map(|()| bytes)
    };
    let pc = Pc {
        open: &open,
        free: &free,
        copy: &|from, to| std::fs::copy(from, to),
        step: &|_| Ok(()),
    };
    loop {
        let mut result = import(&roaming, &local, id, &pc);
        // Its web view needs a few seconds to close after its window.
        for _ in 0..5 {
            if !matches!(result, Err(Stop::Open)) || open() {
                break;
            }
            std::thread::sleep(Duration::from_secs(1));
            result = import(&roaming, &local, id, &pc);
        }
        let stop = match result {
            Ok(start) => {
                eprintln!("[pier-beta] first start: {start:?}");
                return true;
            }
            Err(stop) => stop,
        };
        eprintln!("[pier-beta] first start stopped: {stop:?}");
        let text = match stop {
            Stop::Open => "Pier Beta brings your settings, profiles and library over from Pier the first time it starts.\n\nClose Pier first, also beside the clock, then choose Retry. Nothing in Pier is changed.".to_string(),
            Stop::Full(need) => format!(
                "Pier Beta needs a copy of your settings, profiles and library from Pier, and there is not enough free space for it on this PC{}.\n\nMake some room, then choose Retry. Nothing in Pier was changed.",
                if need > 0 { format!(" ({} GB)", need.div_ceil(1 << 30)) } else { String::new() }
            ),
            Stop::Failed(error) => format!(
                "Pier Beta could not copy your settings, profiles and library from Pier.\n\n{error}\n\nChoose Retry to try again. Nothing in Pier was changed."
            ),
        };
        let answer = unsafe {
            MessageBoxW(
                None,
                &HSTRING::from(text),
                &HSTRING::from("Pier Beta"),
                MB_RETRYCANCEL | MB_ICONINFORMATION | MB_SETFOREGROUND,
            )
        };
        if answer != IDRETRY {
            return false;
        }
    }
}

#[cfg(test)]
#[path = "beta_import_tests.rs"]
mod tests;
