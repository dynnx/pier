//! Which folders and files are a game's saves on this computer.
use crate::{
    api::{SaveFolder, SaveFolderKind, SaveGame, SaveSuggestion},
    files::{self, Look, SaveResult, Seen},
    glob,
    list::{plain_name, Entry, List},
    places::{Os, Places},
};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Arc},
};

/// One place with saves.
#[derive(Clone, Debug, PartialEq)]
pub struct Root {
    /// How another computer can find the same place. Only ever compared with places that computer
    /// worked out by itself.
    pub token: String,
    pub path: PathBuf,
    /// The files in `path` that are saves; empty for all of them.
    pub pattern: Vec<String>,
    /// The Steam account in the path, when there is one.
    pub user: Option<String>,
    pub kind: SaveFolderKind,
    pub exists: bool,
}
impl Root {
    pub fn whole(&self) -> bool {
        self.pattern.is_empty()
    }
    pub fn takes(&self, path: &str) -> bool {
        self.whole() || {
            let parts: Vec<_> = path.split('/').collect();
            glob::takes(&self.pattern, &parts, cfg!(target_os = "linux"))
        }
    }
    /// The saves in it now. A place that isn't there is an empty one.
    pub fn look(&self, cancel: &Arc<AtomicBool>) -> SaveResult<Look> {
        match fs::symlink_metadata(&self.path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Look::default()),
            Err(_) => return Err("save_read"),
            Ok(meta) if files::link(&meta) || !meta.is_dir() => return Err("save_links"),
            Ok(_) => {}
        }
        if self.whole() {
            return files::look(&self.path, cancel);
        }
        let mut found = Look::default();
        gather(&self.path, "", &self.pattern, 0, &mut found.files, cancel)?;
        found.files.sort_by(|a, b| a.path.cmp(&b.path));
        found.files.dedup_by(|a, b| a.path == b.path);
        Ok(found)
    }
    pub fn folder(&self) -> SaveFolder {
        SaveFolder {
            path: files::shown(&self.path),
            kind: self.kind.clone(),
            part: !self.whole(),
            exists: self.exists,
        }
    }
}
/// Only goes where the pattern can still fit, so a pattern in a big game folder stays cheap and
/// a link elsewhere in that folder doesn't matter.
fn gather(
    dir: &Path,
    prefix: &str,
    pattern: &[String],
    depth: usize,
    found: &mut Vec<Seen>,
    cancel: &Arc<AtomicBool>,
) -> SaveResult<()> {
    if depth > 64 {
        return Err("save_links");
    }
    files::canceled(cancel)?;
    let Some(part) = pattern.first() else {
        return Ok(());
    };
    let deep = part == "**";
    if deep && pattern.len() > 1 {
        gather(dir, prefix, &pattern[1..], depth + 1, found, cancel)?;
    }
    for entry in fs::read_dir(dir).map_err(|_| "save_read")? {
        let entry = entry.map_err(|_| "save_read")?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if files::litter(name) || !deep && !glob::matches(part, name, cfg!(target_os = "linux")) {
            continue;
        }
        let path = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}/{name}")
        };
        let meta = fs::symlink_metadata(entry.path()).map_err(|_| "save_changed")?;
        let last = pattern.len() == 1;
        if files::link(&meta) {
            if last {
                return Err("save_links");
            }
            continue;
        }
        if meta.is_dir() {
            if last {
                let below = files::look(&entry.path(), cancel)?;
                found.extend(below.files.into_iter().map(|file| Seen {
                    path: format!("{path}/{}", file.path),
                    ..file
                }));
            } else {
                let rest = if deep { pattern } else { &pattern[1..] };
                gather(&entry.path(), &path, rest, depth + 1, found, cancel)?;
            }
        } else if last {
            files::relative(&path).map_err(|_| "save_name")?;
            if let Some(seen) = files::see(&entry.path(), &path)? {
                found.push(seen);
            }
        }
    }
    Ok(())
}

pub struct Finder<'a> {
    pub list: &'a List,
    pub places: &'a Places,
    /// Pier's own folders; never a place for saves.
    pub off_limits: &'a [PathBuf],
    /// Where Pier's console player keeps the saves of this profile.
    pub retro: Option<&'a Path>,
}
#[derive(Default, Debug)]
pub struct Found {
    /// The places used for backups: existing ones, or where the game will save.
    pub roots: Vec<Root>,
    /// Everything this computer accepts for a restore, also when it isn't there yet.
    pub accepted: Vec<Root>,
    pub registry: Vec<String>,
    /// Two places that both hold saves, or a match that is only likely.
    pub suggestions: Vec<SaveSuggestion>,
    pub ask: bool,
    pub list_name: Option<String>,
    pub list_steam: Option<u32>,
}

impl Found {
    /// A place that is surely this game's, there or not.
    pub fn known(&self) -> bool {
        self.accepted
            .iter()
            .any(|root| root.exists || root.kind != SaveFolderKind::Store)
    }
}

/// Where copies of games that don't use the Steam client keep what would go to Steam.
const APART: [&str; 8] = [
    "<winAppData>/Goldberg SteamEmu Saves/{id}/remote",
    "<winAppData>/GSE Saves/{id}/remote",
    "<winAppData>/SmartSteamEmu/{id}/remote",
    "<winAppData>/EMPRESS/{id}/remote",
    "<winAppData>/Steam/CODEX/{id}/remote",
    "<winPublic>/Documents/Steam/CODEX/{id}/remote",
    "<winPublic>/Documents/Steam/RUNE/{id}/remote",
    "<winPublic>/Documents/EMPRESS/{id}/remote",
];

impl Finder<'_> {
    fn places(&self, game: &SaveGame) -> Places {
        game.prefix
            .as_ref()
            .filter(|_| Os::here() != Os::Windows)
            .and_then(|path| Places::prefix(Path::new(path)))
            .map(|mut places| {
                places.steam = self.places.steam.clone();
                places
            })
            .unwrap_or_else(|| self.places.clone())
    }
    /// The system the saves belong to: a Windows game in Wine has Windows saves.
    pub fn os(&self, game: &SaveGame) -> Os {
        self.places(game).os
    }
    /// The entry, and whether it is surely this game.
    fn entry(&self, game: &SaveGame) -> Option<(&Entry, bool)> {
        if let Some(entry) = game.steam_id.and_then(|id| self.list.by_steam(id)) {
            return Some((entry, true));
        }
        if let Some(entry) = self.list.by_name(&game.name) {
            // Two games of different years can share a name; Steam numbers tell them apart.
            let same = match game.steam_id {
                Some(id) => entry.steam.is_empty() || entry.steam.contains(&id),
                None => true,
            };
            return Some((entry, same));
        }
        None
    }
    pub fn is_console(game: &SaveGame) -> bool {
        game.rom_path.is_some()
    }
    /// `custom` are the folders the person picked; they replace everything else.
    pub fn find(&self, game: &SaveGame, custom: &[PathBuf], cancel: &Arc<AtomicBool>) -> Found {
        let places = self.places(game);
        let mut found = Found::default();
        let entry = self.entry(game);
        if let Some((entry, true)) = entry {
            found.list_name = Some(entry.name.clone());
            found.list_steam = entry.steam.first().copied();
            if places.os == Os::Windows {
                found.registry = entry.registry.clone();
            }
        }
        for path in custom {
            found.accepted.push(self.custom(&places, path));
        }
        if !custom.is_empty() {
            found.roots = found.accepted.clone();
            return found;
        }
        if Self::is_console(game) {
            self.console(game, &places, &mut found);
            return found;
        }
        if let Some((entry, sure)) = entry {
            let roots = self.of_entry(entry, game, &places);
            if sure {
                found.accepted = roots;
            } else {
                self.suggest_roots(&roots, &mut found, cancel);
            }
        }
        if let Some(id) = game.steam_id.or(found.list_steam) {
            for at in APART {
                let at = at.replace("{id}", &id.to_string());
                self.spot(
                    &at,
                    game,
                    &places,
                    None,
                    SaveFolderKind::Store,
                    &mut found.accepted,
                );
            }
            let at = format!("<root>/userdata/<storeUserId>/{id}/remote");
            self.spot(
                &at,
                game,
                &places,
                None,
                SaveFolderKind::Store,
                &mut found.accepted,
            );
        }
        // The list often names the Steam folder too.
        let mut seen = HashSet::new();
        found
            .accepted
            .retain(|root| seen.insert((files::path_key(&root.path), root.pattern.clone())));
        self.pick(&mut found, cancel);
        if found.roots.is_empty() && found.suggestions.is_empty() {
            self.by_folder_name(game, &places, &mut found, cancel);
        }
        // The list knows the place and the game was not played yet: nothing to ask.
        found.ask |= !found.suggestions.is_empty() && !found.known();
        found
    }
    fn custom(&self, places: &Places, path: &Path) -> Root {
        Root {
            token: places
                .portable(path)
                .unwrap_or_else(|| "<folder>".to_string()),
            path: path.into(),
            pattern: Vec::new(),
            user: None,
            kind: SaveFolderKind::Custom,
            exists: path.is_dir(),
        }
    }
    /// A folder the person wants to use.
    pub fn allowed(&self, game: &SaveGame, path: &Path) -> SaveResult<PathBuf> {
        let path = files::folder(path)?;
        if self
            .off_limits
            .iter()
            .any(|own| files::inside(&path, own) || files::inside(own, &path))
        {
            return Err("save_nested");
        }
        if self.places.broad(&path) || self.places(game).broad(&path) || self.is_game(game, &path) {
            return Err("save_folder_broad");
        }
        Ok(path)
    }
    /// The game's own folder, or one above it.
    fn is_game(&self, game: &SaveGame, path: &Path) -> bool {
        [game.install_path.as_deref(), game.executable.as_deref()]
            .into_iter()
            .flatten()
            .any(|own| files::inside(Path::new(own), path))
    }
    fn banned(&self, game: &SaveGame, places: &Places, root: &Root) -> bool {
        if self
            .off_limits
            .iter()
            .any(|own| files::inside(&root.path, own) || files::inside(own, &root.path))
        {
            return true;
        }
        // Other apps' containers make macOS ask the person, out of nowhere.
        if ["Library/Containers", "Library/Group Containers"]
            .iter()
            .any(|part| files::inside(&root.path, &self.places.home.join(part)))
        {
            return true;
        }
        self.too_wide(game, places, root)
    }
    /// The folder that was found counts, not how the list wrote it. In a folder of many programs
    /// or of the person only what has the name of a game can be a game's; in the game's own folder
    /// a pattern has to say something.
    fn too_wide(&self, game: &SaveGame, places: &Places, root: &Root) -> bool {
        let first = root.pattern.first().map_or("*", String::as_str);
        if !glob::is_pattern(first) {
            return false;
        }
        let broad = |path: &Path| places.broad(path) || self.places.broad(path);
        // Also under another name: a link, or `DOCUME~1`.
        let real = root.path.canonicalize();
        let shared = broad(&root.path) || real.is_ok_and(|real| broad(&real));
        // `Docu*/Something` still means Documents.
        let reaches_shared = || {
            subfolders(&root.path).iter().any(|dir| {
                let name = dir.file_name().unwrap_or_default().to_string_lossy();
                glob::matches(first, &name, false) && broad(dir)
            })
        };
        shared && (!glob::names_a_game(&root.pattern) || reaches_shared())
            || glob::catches_all(first)
                && root.kind != SaveFolderKind::Custom
                && self.is_game(game, &root.path)
    }
    /// The same for a place a backup names.
    pub fn refuses(&self, game: &SaveGame, root: &Root) -> bool {
        self.banned(game, &self.places(game), root)
    }
    fn of_entry(&self, entry: &Entry, game: &SaveGame, places: &Places) -> Vec<Root> {
        let mut roots = Vec::new();
        for spot in entry.spots.iter().filter(|spot| spot.on(places.os)) {
            self.spot(
                &spot.at,
                game,
                places,
                Some(entry),
                SaveFolderKind::List,
                &mut roots,
            );
        }
        roots
    }
    fn spot(
        &self,
        at: &str,
        game: &SaveGame,
        places: &Places,
        entry: Option<&Entry>,
        kind: SaveFolderKind,
        out: &mut Vec<Root>,
    ) {
        for mut root in self.expand(at, game, places, entry) {
            root.kind = kind.clone();
            if !self.banned(game, places, &root) {
                out.push(root);
            }
        }
    }
    fn expand(
        &self,
        at: &str,
        game: &SaveGame,
        places: &Places,
        entry: Option<&Entry>,
    ) -> Vec<Root> {
        // Windows can have moved these two; the list writes them below the home folder.
        let at = [
            ("<home>/Saved Games/", "<winSavedGames>/"),
            ("<home>/Documents/", "<winDocuments>/"),
        ]
        .iter()
        .find_map(|(from, to)| {
            (places.os == Os::Windows)
                .then(|| at.strip_prefix(from))
                .flatten()
                .map(|rest| format!("{to}{rest}"))
        })
        .unwrap_or_else(|| at.to_string());
        let Some((first, rest)) = at.split_once('/') else {
            return Vec::new();
        };
        let bases: Vec<PathBuf> = match first {
            "<base>" => install_folder(game, entry).into_iter().collect(),
            "<root>" if rest.starts_with("userdata/") => places.of(first),
            // Other files in the Steam folder belong to Steam or to `<base>`.
            "<root>" => Vec::new(),
            _ => places.of(first),
        };
        let steam = game
            .steam_id
            .or(entry.and_then(|entry| entry.steam.first().copied()));
        let mut parts = Vec::new();
        for part in rest.split('/') {
            let mut part = part.replace("<osUserName>", &places.user);
            if part.contains("<storeGameId>") {
                let Some(id) = steam else {
                    return Vec::new();
                };
                part = part.replace("<storeGameId>", &id.to_string());
            }
            if part.contains("<game>") {
                let name = entry
                    .and_then(|entry| entry.dirs.first())
                    .map_or(game.name.as_str(), String::as_str);
                part = part.replace("<game>", name);
            }
            if part != "<storeUserId>" {
                part = part.replace("<storeUserId>", "*");
                if part.contains('<') {
                    return Vec::new();
                }
            }
            parts.push(part);
        }
        // A part that leads elsewhere is a mistake; one that says nothing is only left out.
        if parts
            .iter()
            .any(|part| part == ".." || part.contains(['\\', '/', ':']))
        {
            return Vec::new();
        }
        parts.retain(|part| !part.is_empty() && part != ".");
        let mut roots = Vec::new();
        // Below a folder of many programs an account's folder can't be told from any other.
        let shared = |path: &Path| {
            let broad = |path: &Path| places.broad(path) || self.places.broad(path);
            broad(path) || path.canonicalize().is_ok_and(|real| broad(&real))
        };
        for base in bases {
            descend(base, &parts, None, &at, &shared, &mut roots);
        }
        roots
    }
    fn console(&self, game: &SaveGame, places: &Places, found: &mut Found) {
        let Some(rom) = game.rom_path.as_deref().map(Path::new) else {
            return;
        };
        // Pier's own player: retro-saves/<profile>/<sha of the ROM>/<core>/save
        if let (Some(retro), Some(sha)) = (self.retro, rom_digest(rom)) {
            let own = retro.join(&sha);
            let mut cores: Vec<PathBuf> = fs::read_dir(&own)
                .into_iter()
                .flatten()
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| path.is_dir())
                .collect();
            cores.sort();
            for path in cores {
                let core = path.file_name().unwrap_or_default().to_string_lossy();
                found.accepted.extend(player_roots(&sha, &core, &path));
            }
        }
        // Emulators that write next to the ROM.
        if let (Some(dir), Some(stem)) = (rom.parent(), rom.file_stem().and_then(|v| v.to_str())) {
            if !stem.contains(['*', '?', '[', ']']) {
                for ext in ["sav", "srm", "dsv"] {
                    let name = format!("{stem}.{ext}");
                    let exists = dir.join(&name).is_file();
                    found.accepted.push(Root {
                        token: format!("<romFolder>/{name}"),
                        path: dir.into(),
                        pattern: vec![name],
                        user: None,
                        kind: SaveFolderKind::Rom,
                        exists,
                    });
                }
            }
        }
        let _ = places;
        found.roots = found
            .accepted
            .iter()
            .filter(|root| root.exists)
            .cloned()
            .collect();
    }
    /// A save of Pier's own player from another computer: the folder follows from the ROM here, so
    /// it is known before the game was ever played.
    pub fn player_root(&self, game: &SaveGame, token: &str) -> Option<Root> {
        let sha = rom_digest(Path::new(game.rom_path.as_deref()?))?;
        let (core, name) = token
            .strip_prefix("<pierPlayer>/")?
            .strip_prefix(&sha)?
            .strip_prefix('/')?
            .split_once('/')?;
        let plain = |c: char| c.is_ascii_alphanumeric() || "._-".contains(c);
        if core.is_empty() || core.starts_with('.') || !core.chars().all(plain) {
            return None;
        }
        let path = self.retro?.join(&sha).join(core);
        player_roots(&sha, core, &path)
            .into_iter()
            .find(|root| root.pattern[0] == name)
    }
    /// From all accepted places the ones to back up.
    fn pick(&self, found: &mut Found, cancel: &Arc<AtomicBool>) {
        let mut filled = Vec::new();
        for root in &found.accepted {
            // A place that can't be read is kept: the backup then says what is wrong with it.
            let full = root.exists
                && root
                    .look(cancel)
                    .map_or(true, |look| !look.files.is_empty());
            if full {
                filled.push(root.clone());
            }
        }
        // The same place in two Documents folders, and saves in both.
        for (at, root) in filled.iter().enumerate() {
            let twin = filled.iter().enumerate().find(|(other, one)| {
                *other != at && one.token == root.token && one.user == root.user
            });
            if twin.is_some() {
                found.ask = true;
                self.suggest_roots(std::slice::from_ref(root), found, cancel);
            }
        }
        if found.ask {
            return;
        }
        let whole: Vec<PathBuf> = filled
            .iter()
            .filter(|root| root.whole())
            .map(|root| root.path.clone())
            .collect();
        let mut seen = HashSet::new();
        for root in filled {
            let key = files::path_key(&root.path);
            // Already inside another one.
            if whole
                .iter()
                .any(|dir| files::inside(&root.path, dir) && files::path_key(dir) != key)
                || !root.whole() && whole.iter().any(|dir| files::path_key(dir) == key)
                || !seen.insert((key, root.pattern.clone()))
            {
                continue;
            }
            found.roots.push(root);
        }
    }
    fn suggest_roots(&self, roots: &[Root], found: &mut Found, cancel: &Arc<AtomicBool>) {
        for root in roots.iter().filter(|root| root.exists) {
            if let Ok(look) = root.look(cancel) {
                self.suggest(&root.path, &look, found);
            }
        }
    }
    fn suggest(&self, path: &Path, look: &Look, found: &mut Found) {
        let path = files::shown(path);
        if look.files.is_empty() || found.suggestions.iter().any(|one| one.path == path) {
            return;
        }
        found.suggestions.push(SaveSuggestion {
            path,
            files: look.files.len() as u32,
            bytes: look.files.iter().map(|file| file.bytes).sum(),
            changed_at: look
                .files
                .iter()
                .map(|file| file.modified / 1_000_000)
                .max()
                .unwrap_or(0),
        });
    }
    /// Nothing in the list: a folder with the game's name where games usually save.
    fn by_folder_name(
        &self,
        game: &SaveGame,
        places: &Places,
        found: &mut Found,
        cancel: &Arc<AtomicBool>,
    ) {
        let name = plain_name(&game.name);
        if name.chars().count() < 4 {
            return;
        }
        let mut shelves: Vec<(PathBuf, bool)> = Vec::new();
        for (dirs, deep) in [
            (&places.local, false),
            (&places.local_low, true),
            (&places.app_data, true),
            (&places.saved_games, false),
            (&places.documents, false),
            (&places.xdg_data, false),
            (&places.xdg_config, true),
        ] {
            shelves.extend(dirs.iter().map(|dir| (dir.clone(), deep)));
        }
        shelves.extend(
            places
                .documents
                .iter()
                .map(|dir| (dir.join("My Games"), false)),
        );
        if places.os == Os::Mac {
            shelves.push((places.home.join("Library/Application Support"), true));
        }
        let mut hits = Vec::new();
        for (shelf, deep) in shelves {
            for dir in subfolders(&shelf) {
                if like(&dir, &name) {
                    hits.push(dir);
                } else if deep {
                    // Studio/Game
                    hits.extend(
                        subfolders(&dir)
                            .into_iter()
                            .filter(|path| like(path, &name)),
                    );
                }
            }
        }
        for path in hits {
            if self.allowed(game, &path).is_ok() {
                if let Ok(look) = files::look(&path, cancel) {
                    self.suggest(&path, &look, found);
                }
            }
        }
        found
            .suggestions
            .sort_by_key(|one| std::cmp::Reverse(one.changed_at));
        found.suggestions.truncate(8);
    }
}
fn like(path: &Path, name: &str) -> bool {
    let own = plain_name(&path.file_name().unwrap_or_default().to_string_lossy());
    own == name || own.chars().count() >= 6 && (own.starts_with(name) || name.starts_with(&own))
}
fn subfolders(path: &Path) -> Vec<PathBuf> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .take(5000)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
        .collect()
}
/// `<base>`: where the game is installed.
fn install_folder(game: &SaveGame, entry: Option<&Entry>) -> Option<PathBuf> {
    if let Some(path) = &game.install_path {
        return Some(path.into());
    }
    let exe = Path::new(game.executable.as_deref()?);
    // `Game/bin/x64/game.exe`: the folder the list knows by name, else the one with the program.
    let named = exe.ancestors().skip(1).find(|dir| {
        let own = dir.file_name().unwrap_or_default().to_string_lossy();
        entry.is_some_and(|entry| {
            entry
                .dirs
                .iter()
                .any(|name| name.eq_ignore_ascii_case(&own))
        })
    });
    named.or(exe.parent()).map(Path::to_path_buf)
}
/// Follows the parts to the first pattern; one place for every Steam account.
fn descend(
    base: PathBuf,
    parts: &[String],
    user: Option<String>,
    token: &str,
    shared: &dyn Fn(&Path) -> bool,
    out: &mut Vec<Root>,
) {
    let mut path = base;
    for (at, part) in parts.iter().enumerate() {
        if part == "<storeUserId>" {
            if shared(&path) {
                return;
            }
            for dir in subfolders(&path) {
                let id = dir
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                if id != "0" && id.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    let user = user.clone().or(Some(id));
                    descend(dir, &parts[at + 1..], user, token, shared, out);
                }
            }
            return;
        }
        if glob::is_pattern(part) {
            let exists = path.is_dir();
            // `[` can be part of a real folder name.
            if !path.join(part).exists() {
                out.push(root(token, path, parts[at..].to_vec(), user, exists));
                return;
            }
        }
        if at + 1 == parts.len() && path.join(part).is_file() {
            out.push(root(token, path, vec![part.clone()], user, true));
            return;
        }
        path.push(part);
    }
    let exists = path.is_dir();
    out.push(root(token, path, Vec::new(), user, exists));
}
fn root(
    token: &str,
    path: PathBuf,
    pattern: Vec<String>,
    user: Option<String>,
    exists: bool,
) -> Root {
    Root {
        token: token.into(),
        path,
        pattern,
        user,
        kind: SaveFolderKind::List,
        exists,
    }
}
/// What Pier's own console player keeps for a ROM: the battery save and the saved moment.
fn player_roots(sha: &str, core: &str, path: &Path) -> [Root; 2] {
    ["save", "state"].map(|name| Root {
        token: format!("<pierPlayer>/{sha}/{core}/{name}"),
        path: path.into(),
        pattern: vec![name.into()],
        user: None,
        kind: SaveFolderKind::Pier,
        exists: path.join(name).is_file(),
    })
}
/// The number Pier's player files a ROM under. Remembered, as a ROM can be 128 MB.
fn rom_digest(path: &Path) -> Option<String> {
    use std::{collections::HashMap, sync::Mutex};
    type Known = HashMap<(PathBuf, u64, u64), String>;
    static KNOWN: Mutex<Option<Known>> = Mutex::new(None);
    let seen = files::see(path, "").ok()??;
    if seen.bytes > 128 * 1024 * 1024 {
        return None;
    }
    let key = (path.to_path_buf(), seen.bytes, seen.modified);
    if let Some(sha) = KNOWN.lock().ok()?.get_or_insert_default().get(&key) {
        return Some(sha.clone());
    }
    let sha = files::hash_file(path, &Arc::default(), &mut |_| {}).ok()?.1;
    KNOWN
        .lock()
        .ok()?
        .get_or_insert_default()
        .insert(key, sha.clone());
    Some(sha)
}
pub fn rom_key(path: &Path) -> Option<String> {
    rom_digest(path)
}
