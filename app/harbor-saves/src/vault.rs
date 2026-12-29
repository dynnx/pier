//! One backup folder. Contents are kept once under their checksum; a backup is a small record
//! that names them. Nothing in here is ever changed, so two computers can write at once.
//!
//! Everything read from it can come from another computer or somebody else: names, numbers and
//! sizes are checked before use.
use crate::{
    api::{SaveDevice, SaveKind},
    files::{self, SaveResult},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc},
    time::Duration,
};

pub const FOLDER: &str = "Pier game saves";
const MARK: &str = "pier-saves.json";
pub const RECORD_MAX: u64 = 4 * 1024 * 1024;
pub const TREE_MAX: u64 = 1024 * 1024 * 1024;
/// The last date JavaScript knows.
const TIME_MAX: u64 = 8_640_000_000_000_000;

#[derive(Serialize, Deserialize)]
struct Mark {
    version: u32,
    id: String,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RootMeta {
    pub token: String,
    /// For showing only.
    pub original: String,
    #[serde(default)]
    pub pattern: Vec<String>,
    #[serde(default)]
    pub user: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Record {
    pub version: u32,
    pub key: String,
    pub game: String,
    pub label: String,
    pub kind: SaveKind,
    pub created: u64,
    /// Goes up from backup to backup, whatever the clocks say.
    pub order: u64,
    /// The backups these saves come from.
    pub parents: Vec<String>,
    pub device: SaveDevice,
    /// The system the saves are for; differs from the device's for a Windows game in Wine.
    pub os: String,
    pub roots: Vec<RootMeta>,
    /// Checksum of the file list in `files/`.
    pub tree: String,
    /// Says whether two backups hold the same saves, whenever they were made.
    pub content: String,
    pub files: u32,
    pub bytes: u64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TreeFile {
    pub root: u32,
    pub path: String,
    pub bytes: u64,
    pub sha: String,
    pub modified: u64,
}
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct TreeDir {
    pub root: u32,
    pub path: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Tree {
    pub files: Vec<TreeFile>,
    pub dirs: Vec<TreeDir>,
}
impl Tree {
    /// Without places: the same saves in another folder on another computer are the same saves.
    pub fn content(&self) -> String {
        let mut lines: Vec<String> = self
            .files
            .iter()
            .map(|file| format!("f {} {}\n", file.sha, file.path))
            .chain(self.dirs.iter().map(|dir| format!("d {}\n", dir.path)))
            .collect();
        lines.sort();
        files::digest(lines.concat().as_bytes())
    }
}
/// What stays of a deleted backup, so that others don't send it again and the line of backups
/// has no gap.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Gone {
    pub parents: Vec<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub order: u64,
    pub parents: Vec<String>,
    pub record: Option<Record>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Named {
    pub key: String,
    pub name: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Slip {
    pub order: u64,
    pub id: String,
    pub gone: bool,
}
impl Slip {
    pub fn name(&self) -> String {
        let end = if self.gone { "gone" } else { "json" };
        format!("{:016}-{}.{end}", self.order, self.id)
    }
    pub fn parse(name: &str) -> Option<Self> {
        let (order, rest) = name.split_once('-')?;
        let (id, end) = rest.split_once('.')?;
        (order.len() == 16 && files::is_digest(id) && ["json", "gone"].contains(&end)).then_some(
            Self {
                order: order.parse().ok()?,
                id: id.into(),
                gone: end == "gone",
            },
        )
    }
}

#[derive(Clone, Debug)]
pub struct Vault {
    dir: PathBuf,
    pub id: String,
}
impl Vault {
    /// `folder` has to exist: a missing `/Volumes/Home` is a server that is off, not a folder to
    /// make. "save_away" when it isn't there, "save_folder" when Pier's backups aren't in it.
    pub fn open(folder: &Path, id: Option<&str>) -> SaveResult<Self> {
        files::folder(folder).map_err(|_| "save_away")?;
        let dir = folder.join(FOLDER);
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.is_dir() && !files::link(&meta) => {}
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err("save_away"),
            _ => return Err("save_folder"),
        }
        let bytes = match fs::symlink_metadata(dir.join(MARK)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err("save_folder"),
            Err(_) => return Err("save_away"),
            Ok(_) => files::read_small(&dir.join(MARK), 10_000)?,
        };
        let mark: Mark = serde_json::from_slice(&bytes).map_err(|_| "save_record")?;
        // A newer Pier may keep them in another way.
        if mark.version > 1 {
            return Err("save_newer");
        }
        if mark.version != 1 || uuid::Uuid::parse_str(&mark.id).is_err() {
            return Err("save_record");
        }
        if id.is_some_and(|id| id != mark.id) {
            return Err("save_folder");
        }
        Ok(Self { dir, id: mark.id })
    }
    pub fn create(folder: &Path) -> SaveResult<Self> {
        match Self::open(folder, None) {
            Err("save_folder") => {}
            other => return other,
        }
        let dir = files::folders(folder, &[FOLDER])?;
        let mark = Mark {
            version: 1,
            id: uuid::Uuid::new_v4().to_string(),
        };
        let bytes = serde_json::to_vec(&mark).map_err(|_| "save_record")?;
        // Whoever makes the file first gives the folder its number.
        let temp = dir.join(format!(".pier-{}.tmp", uuid::Uuid::new_v4()));
        files::write_small(&temp, &bytes)?;
        let first = fs::hard_link(&temp, dir.join(MARK)).is_ok();
        // Not every share knows hard links.
        if !first && !dir.join(MARK).exists() {
            fs::rename(&temp, dir.join(MARK)).map_err(|_| "save_write")?;
        }
        let _ = fs::remove_file(&temp);
        Self::open(folder, None)
    }
    pub fn dir(&self) -> &Path {
        &self.dir
    }
    fn blob(&self, sha: &str) -> PathBuf {
        self.dir.join("files").join(&sha[..2]).join(sha)
    }
    pub fn has(&self, sha: &str, bytes: u64) -> bool {
        files::see(&self.blob(sha), "").is_ok_and(|seen| seen.is_some_and(|s| s.bytes == bytes))
    }
    pub fn file(&self, sha: &str) -> SaveResult<PathBuf> {
        if !files::is_digest(sha) {
            return Err("save_record");
        }
        Ok(self.blob(sha))
    }
    /// Whether it still is what its name says.
    pub fn good(
        &self,
        sha: &str,
        bytes: u64,
        cancel: &Arc<AtomicBool>,
        beat: &mut dyn FnMut(u64),
    ) -> SaveResult<bool> {
        if !self.has(sha, bytes) {
            return Ok(false);
        }
        Ok(files::hash_file(&self.blob(sha), cancel, beat)? == (bytes, sha.into()))
    }
    /// Gives whether it was new here. One that is there is read before a new backup counts on it:
    /// a disk can spoil a file and leave its size.
    pub fn add(
        &self,
        from: &Path,
        bytes: u64,
        sha: &str,
        cancel: &Arc<AtomicBool>,
        beat: &mut dyn FnMut(u64),
    ) -> SaveResult<bool> {
        let new = !self.has(sha, bytes);
        match self.good(sha, bytes, cancel, beat) {
            Ok(true) => return Ok(false),
            Err("save_canceled") => return Err("save_canceled"),
            _ => {}
        }
        self.put(from, bytes, sha, cancel, beat)?;
        Ok(new)
    }
    /// Also over one that is there and broken.
    pub fn put(
        &self,
        from: &Path,
        bytes: u64,
        sha: &str,
        cancel: &Arc<AtomicBool>,
        beat: &mut dyn FnMut(u64),
    ) -> SaveResult<()> {
        self.file(sha)?;
        files::folders(&self.dir, &["files", &sha[..2]])?;
        let temp = files::folders(&self.dir, &["tmp"])?.join(uuid::Uuid::new_v4().to_string());
        files::copy_checked(from, &temp, (bytes, sha), None, cancel, beat)?;
        self.publish(&temp, sha, bytes)
    }
    fn publish(&self, temp: &Path, sha: &str, bytes: u64) -> SaveResult<()> {
        if fs::rename(temp, self.blob(sha)).is_ok() {
            return Ok(());
        }
        let _ = fs::remove_file(temp);
        // Somebody else put the same contents there and is reading them.
        if self.has(sha, bytes) {
            Ok(())
        } else {
            Err("save_write")
        }
    }
    pub fn add_bytes(&self, bytes: &[u8]) -> SaveResult<String> {
        let sha = files::digest(bytes);
        let there = files::read_small(&self.blob(&sha), bytes.len() as u64);
        if there.ok().as_deref() != Some(bytes) {
            self.put_bytes(bytes, &sha)?;
        }
        Ok(sha)
    }
    /// Also over one that is there and broken. The caller compared the checksum.
    pub fn put_bytes(&self, bytes: &[u8], sha: &str) -> SaveResult<()> {
        self.file(sha)?;
        files::folders(&self.dir, &["files", &sha[..2]])?;
        files::folders(&self.dir, &["tmp"])?;
        let temp = self.dir.join("tmp").join(uuid::Uuid::new_v4().to_string());
        files::write_small(&temp, bytes)?;
        self.publish(&temp, sha, bytes.len() as u64)
    }
    fn shelf(&self, scope: &str, game: &str) -> SaveResult<PathBuf> {
        if !files::is_digest(scope) || !files::is_digest(game) {
            return Err("save_record");
        }
        Ok(self.dir.join("games").join(scope).join(game))
    }
    pub fn tree(&self, record: &Record) -> SaveResult<Tree> {
        read_tree(
            record,
            &files::read_small(&self.file(&record.tree)?, TREE_MAX)?,
        )
    }
    /// Who and what the numbers in the folder names are.
    pub fn label(&self, scope: &str, owner: &str, game: &Named) -> SaveResult<()> {
        let shelf = files::folders(
            &self.dir,
            &["games", scope, &files::digest(game.key.as_bytes())],
        )?;
        let owner = Named {
            key: scope.into(),
            name: owner.chars().take(200).collect(),
        };
        for (path, named) in [
            (shelf.join("game.json"), game),
            (
                shelf.parent().ok_or("save_folder")?.join("owner.json"),
                &owner,
            ),
        ] {
            if named.name.is_empty() {
                continue;
            }
            let bytes = serde_json::to_vec(named).map_err(|_| "save_record")?;
            if files::read_small(&path, 10_000).ok().as_deref() != Some(&bytes) {
                files::write_small(&path, &bytes)?;
            }
        }
        Ok(())
    }
    /// The last step of a backup: all its contents must be there already.
    pub fn write(&self, scope: &str, record: &Record) -> SaveResult<Slip> {
        check_record(record)?;
        let bytes = serde_json::to_vec(record).map_err(|_| "save_record")?;
        let slip = Slip {
            order: record.order,
            id: files::digest(&bytes),
            gone: false,
        };
        let game = files::digest(record.key.as_bytes());
        self.shelf(scope, &game)?;
        let shelf = files::folders(&self.dir, &["games", scope, &game])?;
        files::write_small(&shelf.join(slip.name()), &bytes)?;
        Ok(slip)
    }
    pub fn slips(&self, scope: &str, game: &str) -> SaveResult<Vec<Slip>> {
        let shelf = self.shelf(scope, game)?;
        let entries = match fs::read_dir(shelf) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err("save_read"),
        };
        let mut slips = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|_| "save_read")?;
            slips.extend(entry.file_name().to_str().and_then(Slip::parse));
        }
        // A backup that is deleted has only its marker, also while the record is still there.
        let gone: HashSet<String> = slips
            .iter()
            .filter(|slip| slip.gone)
            .map(|slip| slip.id.clone())
            .collect();
        slips.retain(|slip| slip.gone || !gone.contains(&slip.id));
        Ok(slips)
    }
    pub fn lists(&self, scope: &str, game: &str, slip: &Slip) -> bool {
        let shelf = self.shelf(scope, game);
        shelf.is_ok_and(|shelf| {
            files::see(&shelf.join(slip.name()), "").is_ok_and(|seen| seen.is_some())
        })
    }
    pub fn note(&self, scope: &str, game: &str, slip: &Slip) -> SaveResult<Note> {
        let path = self.shelf(scope, game)?.join(slip.name());
        read_note(game, slip, &files::read_small(&path, RECORD_MAX)?)
    }
    /// Puts the marker, then takes the record away.
    pub fn forget(
        &self,
        scope: &str,
        game: &str,
        id: &str,
        order: u64,
        gone: &Gone,
    ) -> SaveResult<()> {
        self.shelf(scope, game)?;
        if !files::is_digest(id) {
            return Err("save_record");
        }
        let shelf = files::folders(&self.dir, &["games", scope, game])?;
        let mut slip = Slip {
            order,
            id: id.into(),
            gone: true,
        };
        let bytes = serde_json::to_vec(gone).map_err(|_| "save_record")?;
        files::write_small(&shelf.join(slip.name()), &bytes)?;
        slip.gone = false;
        match fs::remove_file(shelf.join(slip.name())) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err("save_write"),
            _ => Ok(()),
        }
    }
    fn subs(&self, dir: &Path) -> SaveResult<Vec<String>> {
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(_) => return Err("save_read"),
        };
        let mut names = Vec::new();
        for entry in entries {
            let name = entry.map_err(|_| "save_read")?.file_name();
            names.extend(
                name.to_str()
                    .filter(|v| files::is_digest(v))
                    .map(String::from),
            );
        }
        Ok(names)
    }
    pub fn scopes(&self) -> SaveResult<Vec<String>> {
        self.subs(&self.dir.join("games"))
    }
    /// The games of one profile, by the checksum of their key.
    pub fn shelves(&self, scope: &str) -> SaveResult<Vec<String>> {
        if !files::is_digest(scope) {
            return Err("save_record");
        }
        self.subs(&self.dir.join("games").join(scope))
    }
    pub fn owner(&self, scope: &str) -> String {
        files::read_small(
            &self.dir.join("games").join(scope).join("owner.json"),
            10_000,
        )
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Named>(&bytes).ok())
        .map_or_else(String::new, |named| named.name.chars().take(200).collect())
    }
    pub fn games(&self, scope: &str) -> SaveResult<Vec<(String, Named)>> {
        if !files::is_digest(scope) {
            return Err("save_record");
        }
        let dir = self.dir.join("games").join(scope);
        Ok(self
            .subs(&dir)?
            .into_iter()
            .filter_map(|game| {
                let bytes = files::read_small(&dir.join(&game).join("game.json"), 10_000).ok()?;
                let named: Named = serde_json::from_slice(&bytes).ok()?;
                (files::digest(named.key.as_bytes()) == game && named.name.len() <= 2000)
                    .then_some((game, named))
            })
            .collect())
    }
    /// Half-written files of a run that was cut off.
    pub fn sweep(&self) {
        for entry in fs::read_dir(self.dir.join("tmp"))
            .into_iter()
            .flatten()
            .flatten()
        {
            if aged(&entry.path(), Duration::from_secs(24 * 3600)) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    /// Removes contents no backup names any more. Another computer may be writing: it stores
    /// contents first and its record last, so young ones stay. Anything unreadable: nothing goes.
    pub fn clean(&self, age: Duration, cancel: &Arc<AtomicBool>) -> SaveResult<u64> {
        let mut old = Vec::new();
        for shelf in fs::read_dir(self.dir.join("files")).map_err(|_| "save_read")? {
            for file in
                fs::read_dir(shelf.map_err(|_| "save_read")?.path()).map_err(|_| "save_read")?
            {
                files::canceled(cancel)?;
                let file = file.map_err(|_| "save_read")?;
                let name = file.file_name().to_string_lossy().into_owned();
                if files::is_digest(&name) && aged(&file.path(), age) {
                    old.push((name, file.path()));
                }
            }
        }
        if old.is_empty() {
            return Ok(0);
        }
        let mut used = HashSet::new();
        for scope in self.scopes()? {
            for game in self.subs(&self.dir.join("games").join(&scope))? {
                for slip in self.slips(&scope, &game)?.iter().filter(|slip| !slip.gone) {
                    files::canceled(cancel)?;
                    let record = self
                        .note(&scope, &game, slip)?
                        .record
                        .ok_or("save_record")?;
                    if used.insert(record.tree.clone()) {
                        used.extend(self.tree(&record)?.files.into_iter().map(|file| file.sha));
                    }
                }
            }
        }
        let mut freed = 0;
        for (name, path) in old {
            if !used.contains(&name) && aged(&path, age) {
                let bytes = fs::metadata(&path).map_or(0, |meta| meta.len());
                if fs::remove_file(&path).is_ok() {
                    freed += bytes;
                }
            }
        }
        Ok(freed)
    }
    /// Marks contents that are used again as young, so `clean` on another computer leaves them.
    pub fn touch(&self, sha: &str) {
        if !aged(&self.blob(sha), Duration::from_secs(24 * 3600)) {
            return;
        }
        let options = fs::OpenOptions::new().append(true).open(self.blob(sha));
        if let Ok(file) = options {
            let _ = file.set_modified(std::time::SystemTime::now());
        }
    }
    pub fn used(&self) -> u64 {
        fs::read_dir(self.dir.join("files"))
            .into_iter()
            .flatten()
            .flatten()
            .flat_map(|shelf| fs::read_dir(shelf.path()).into_iter().flatten().flatten())
            .filter_map(|file| file.metadata().ok())
            .map(|meta| meta.len())
            .sum()
    }
}
pub fn read_tree(record: &Record, bytes: &[u8]) -> SaveResult<Tree> {
    if files::digest(bytes) != record.tree {
        return Err("save_integrity");
    }
    let tree: Tree = serde_json::from_slice(bytes).map_err(|_| "save_record")?;
    check_tree(record, &tree)?;
    Ok(tree)
}
pub fn read_note(game: &str, slip: &Slip, bytes: &[u8]) -> SaveResult<Note> {
    if slip.gone {
        let gone: Gone = serde_json::from_slice(bytes).map_err(|_| "save_record")?;
        if gone.parents.len() > 64 || !gone.parents.iter().all(|id| files::is_digest(id)) {
            return Err("save_record");
        }
        return Ok(Note {
            id: slip.id.clone(),
            order: slip.order,
            parents: gone.parents,
            record: None,
        });
    }
    if files::digest(bytes) != slip.id {
        return Err("save_integrity");
    }
    let record: Record = serde_json::from_slice(bytes).map_err(|_| "save_record")?;
    check_record(&record)?;
    if record.order != slip.order || files::digest(record.key.as_bytes()) != game {
        return Err("save_record");
    }
    Ok(Note {
        id: slip.id.clone(),
        order: slip.order,
        parents: record.parents.clone(),
        record: Some(record),
    })
}
fn aged(path: &Path, age: Duration) -> bool {
    age.is_zero()
        || fs::symlink_metadata(path)
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|at| at.elapsed().ok())
            .is_some_and(|old| old >= age)
}
fn check_record(record: &Record) -> SaveResult<()> {
    let short = |text: &str, max: usize| text.len() <= max && !text.contains('\0');
    let good = record.version == 1
        && !record.key.is_empty()
        && short(&record.key, 600)
        && short(&record.game, 2000)
        && short(&record.label, 1000)
        && short(&record.device.id, 100)
        && short(&record.device.name, 400)
        && short(&record.device.os, 20)
        && short(&record.os, 20)
        && record.created <= TIME_MAX
        && record.order <= TIME_MAX
        && record.bytes <= TIME_MAX
        && files::is_digest(&record.tree)
        && files::is_digest(&record.content)
        && record.parents.len() <= 64
        && record.parents.iter().all(|id| files::is_digest(id))
        && record.roots.len() <= 1000
        && record.roots.iter().all(|root| {
            short(&root.token, 4000)
                && short(&root.original, 34_000)
                && root.pattern.len() <= 64
                && root.pattern.iter().all(|part| {
                    short(part, 1000) && !part.contains(['/', '\\']) && part != ".." && part != "."
                })
                && root.user.as_ref().is_none_or(|user| short(user, 100))
        });
    if good {
        Ok(())
    } else {
        Err("save_record")
    }
}
fn check_tree(record: &Record, tree: &Tree) -> SaveResult<()> {
    let roots = record.roots.len() as u32;
    let mut names = HashSet::new();
    let mut bytes = 0u64;
    for file in &tree.files {
        files::relative(&file.path)?;
        if file.root >= roots
            || !files::is_digest(&file.sha)
            || !names.insert((file.root, file.path.as_str()))
        {
            return Err("save_record");
        }
        bytes = bytes.checked_add(file.bytes).ok_or("save_record")?;
    }
    for dir in &tree.dirs {
        files::relative(&dir.path)?;
        if dir.root >= roots || !names.insert((dir.root, dir.path.as_str())) {
            return Err("save_record");
        }
    }
    if tree.files.len() as u64 != record.files as u64
        || bytes != record.bytes
        || tree.content() != record.content
    {
        return Err("save_record");
    }
    Ok(())
}
/// The next number in line: the time, unless an earlier backup came from a clock that was ahead.
pub fn next_order(now: u64, parents: impl Iterator<Item = u64>) -> u64 {
    parents
        .map(|order| order + 1)
        .max()
        .unwrap_or(0)
        .max(now)
        .min(TIME_MAX)
}
