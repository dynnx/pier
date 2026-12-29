//! Going back to a backup: look first, then a copy of the saves of now, then the files.
use crate::{
    api::*,
    classic,
    files::{self, Look, SaveResult},
    github, glob,
    history::History,
    locate::{Finder, Found, Root},
    service::{lock, paths, scope, short, stamp, Op, Service, Target},
    swap::{self, Journal, Left, Step},
    sync::Beat,
    vault::{next_order, read_tree, Record, RootMeta, Tree, TreeFile, Vault, TREE_MAX},
};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc},
};

const PLAN_LIVES: u64 = 10 * 60_000;
const SHOWN: usize = 2000;

/// A plan the person has seen.
pub(crate) struct Prepared {
    at: u64,
    profile: String,
    target: Target,
    id: String,
    backup: Backup,
    /// One for every place in the record.
    roots: Vec<Root>,
    looks: Vec<Look>,
    picked: bool,
}
#[derive(Clone)]
pub(crate) struct Backup {
    record: Record,
    tree: Tree,
    /// The folder of a backup of an older Pier.
    classic: Option<PathBuf>,
}
/// What to do with one file.
struct Move<'a> {
    path: PathBuf,
    file: Option<&'a TreeFile>,
    current: Option<u64>,
    same: bool,
}

/// Games whose saves work on every system:.
fn travels(key: &str) -> bool {
    [
        "steam:413150",
        "steam:105600",
        "steam:427520",
        "title:minecraftjavaedition",
    ]
    .contains(&key)
        || key.starts_with("rom:")
}
/// Names Windows can't have, or reads as something else.
pub(crate) fn windows_name(path: &str) -> bool {
    path.split('/').all(|part| {
        let stem = part
            .split('.')
            .next()
            .unwrap_or_default()
            .trim_end()
            .to_ascii_uppercase();
        let device = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
            || (stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.ends_with(|c: char| c.is_ascii_digit()));
        !device
            && !part.ends_with(['.', ' '])
            && !part.contains(|c: char| c < ' ' || "<>:\"|?*\\".contains(c))
    })
}

impl Service {
    /// The record and its list of files, wherever they are.
    fn backup_of(
        self: &Arc<Self>,
        target: &Target,
        id: &str,
        classic_vault: &str,
        op: &Op,
    ) -> SaveResult<(Backup, History)> {
        if target.own && uuid::Uuid::parse_str(id).is_ok() && !files::is_digest(id) {
            let one = classic::one(classic_vault, &target.scope, &target.game.id, id)?;
            let backup = Backup {
                record: one.record,
                tree: one.tree,
                classic: Some(one.folder),
            };
            return Ok((backup, History::default()));
        }
        let mut history = self.history(&target.scope, &target.key).0;
        if history.record(id).is_none() {
            history = self.read_foreign(&target.scope, &target.key).0;
        }
        let record = history.record(id).ok_or("save_record")?.clone();
        let backup = Backup {
            tree: self.tree_of(&record, op)?,
            record,
            classic: None,
        };
        Ok((backup, history))
    }
    /// The list of files of a backup, from the first place that has a good one.
    pub(crate) fn tree_of(self: &Arc<Self>, record: &Record, op: &Op) -> SaveResult<Tree> {
        let mut last = match self.local.tree(record) {
            Ok(tree) => return Ok(tree),
            Err(problem) => problem,
        };
        for site in self.sites() {
            let wanted = record.clone();
            match self.ask(
                &site,
                &op.cancel,
                move |vault, _| vault.tree(&wanted),
                |_| {},
            ) {
                Ok(tree) => return Ok(tree),
                Err("save_canceled") => return Err("save_canceled"),
                Err("save_away") => last = "save_away",
                Err(_) => {}
            }
        }
        let wanted = record.clone();
        match self.ask_github(
            &op.cancel,
            move |hub, shelf, beat| {
                let path = github::contents(&wanted.tree)?;
                read_tree(&wanted, &hub.get(shelf, &path, TREE_MAX, beat)?)
            },
            |_| {},
        ) {
            Some(Ok(tree)) => return Ok(tree),
            Some(Err("save_canceled")) => return Err("save_canceled"),
            Some(Err("save_away")) => last = "save_away",
            _ => {}
        }
        Err(if last == "save_away" {
            last
        } else {
            "save_integrity"
        })
    }
    /// Where the files of every place in the record go on this computer.
    fn map(
        &self,
        finder: &Finder,
        game: &SaveGame,
        found: &Found,
        backup: &Backup,
        choices: &[SaveFolderChoice],
        cross: bool,
    ) -> SaveResult<Vec<Option<Root>>> {
        let mut mapped: Vec<Option<Root>> = Vec::new();
        for (at, meta) in backup.record.roots.iter().enumerate() {
            let own = |root: &Root| {
                let mut files = backup
                    .tree
                    .files
                    .iter()
                    .filter(|file| file.root as usize == at);
                files.all(|file| root.takes(&file.path))
            };
            if let Some(choice) = choices.iter().find(|choice| choice.index as usize == at) {
                let root = Root {
                    token: meta.token.clone(),
                    path: finder.allowed(game, Path::new(&choice.path))?,
                    pattern: meta.pattern.clone(),
                    user: meta.user.clone(),
                    kind: SaveFolderKind::Custom,
                    exists: true,
                };
                if !own(&root) {
                    return Err("save_record");
                }
                mapped.push(Some(root));
                continue;
            }
            let root = self
                .place_for(finder, game, found, meta, backup.record.roots.len(), cross)
                .map(|root| as_file(root, meta))
                .filter(|root| own(root) && !finder.refuses(game, root));
            mapped.push(root);
        }
        Ok(mapped)
    }
    fn place_for(
        &self,
        finder: &Finder,
        game: &SaveGame,
        found: &Found,
        meta: &RootMeta,
        count: usize,
        cross: bool,
    ) -> Option<Root> {
        let accepted = &found.accepted;
        if meta.token == "<classic>" {
            let from = files::path_key(Path::new(&meta.original));
            return accepted
                .iter()
                .find(|root| root.whole() && files::path_key(&root.path) == from)
                .cloned();
        }
        // The folder the person gave this game here.
        if let [root] = accepted.as_slice() {
            if root.kind == SaveFolderKind::Custom && count == 1 && meta.pattern.is_empty() {
                return Some(root.clone());
            }
        }
        if meta.token.starts_with("<pierPlayer>/") {
            return finder.player_root(game, &meta.token);
        }
        // Two Documents folders with saves in both: which one the game reads is a guess.
        if found.ask {
            return None;
        }
        let last = |token: &str| token.rsplit('/').next().unwrap_or_default().to_lowercase();
        let same = |root: &&Root| {
            root.token != "<folder>"
                && if cross && !meta.token.starts_with("<romFolder>") {
                    last(&root.token) == last(&meta.token)
                } else {
                    root.token == meta.token
                }
        };
        let used = |root: &&Root| found.roots.iter().any(|one| one == *root);
        let fits: Vec<&Root> = accepted.iter().filter(same).collect();
        // Another Steam account on this computer is somebody else's.
        let user: Vec<&Root> = fits
            .iter()
            .filter(|r| r.user == meta.user)
            .copied()
            .collect();
        let fits = if user.is_empty() { fits } else { user };
        let one = |list: Vec<&Root>| (list.len() == 1).then(|| list[0].clone());
        let users: HashSet<_> = fits.iter().map(|root| &root.user).collect();
        if users.len() > 1 {
            return None;
        }
        one(fits.iter().filter(|r| used(r)).copied().collect())
            .or_else(|| one(fits.iter().filter(|r| r.exists).copied().collect()))
            .or_else(|| fits.first().map(|root| (*root).clone()))
    }
    pub fn plan(
        self: &Arc<Self>,
        profile: &SaveProfile,
        target: &SaveTarget,
        id: &str,
        choices: &[SaveFolderChoice],
        operation: &str,
        classic_vault: &str,
    ) -> SaveResult<SavePlan> {
        if profile.child && !choices.is_empty() {
            return Err("save_child");
        }
        let target = self.target(profile, target)?;
        let mut op = Op::new(self, operation, &target.game.id);
        op.begin(SavePhase::Looking, 0, 0);
        if lock(&self.cut).contains_key(&target.slot) {
            let _hold = self.hold(&target.slot)?;
            self.try_again(&target.slot);
        }
        let (backup, history) = self.backup_of(&target, id, classic_vault, &op)?;
        let record = &backup.record;
        let custom = self.game_state(&target.slot).custom;
        let (cross, mapped) = self.with_finder(&profile.id, |finder| {
            let console = Finder::is_console(&target.game) || target.key.starts_with("rom:");
            let cross = if console || finder.os(&target.game).name() == record.os {
                SaveCross::Same
            } else if travels(&target.key) {
                SaveCross::Known
            } else {
                SaveCross::Unknown
            };
            let found = finder.find(&target.game, &custom, &op.cancel);
            let known = cross == SaveCross::Known;
            self.map(finder, &target.game, &found, &backup, choices, known)
                .map(|mapped| (cross, mapped))
        })?;
        let mut shown = self.shown(id, record, &history, None);
        if backup.classic.is_some() {
            (shown.classic, shown.local) = (true, true);
        }
        let mut plan = SavePlan {
            token: String::new(),
            backup: shown,
            folders: record
                .roots
                .iter()
                .zip(&mapped)
                .enumerate()
                .map(|(at, (meta, root))| SavePlanFolder {
                    index: at as u32,
                    original: meta.original.clone(),
                    path: root.as_ref().map(|root| files::shown(&root.path)),
                    files: backup
                        .tree
                        .files
                        .iter()
                        .filter(|f| f.root as usize == at)
                        .count() as u32,
                })
                .collect(),
            cross,
            changes: Vec::new(),
            unchanged: 0,
            added: 0,
            replaced: 0,
            removed: 0,
        };
        let roots: Vec<Root> = mapped.into_iter().flatten().collect();
        if plan.cross == SaveCross::Unknown || roots.len() != record.roots.len() {
            return Ok(plan);
        }
        let looks = self.collect(&roots, &op.cancel)?;
        let moves = self.moves(&backup.tree, &roots, &looks, &mut op)?;
        for one in &moves {
            let kind = match (&one.file, one.current) {
                _ if one.same => {
                    plan.unchanged += 1;
                    continue;
                }
                (Some(_), None) => {
                    plan.added += 1;
                    SaveChangeKind::Add
                }
                (Some(_), Some(_)) => {
                    plan.replaced += 1;
                    SaveChangeKind::Replace
                }
                (None, _) => {
                    plan.removed += 1;
                    SaveChangeKind::Remove
                }
            };
            if plan.changes.len() < SHOWN {
                plan.changes.push(SaveChange {
                    path: files::shown(&one.path),
                    kind,
                    current_bytes: one.current,
                    backup_bytes: one.file.map(|file| file.bytes),
                });
            }
        }
        drop(moves);
        self.reachable(&backup, &op)?;
        plan.token = uuid::Uuid::new_v4().to_string();
        let mut plans = lock(&self.plans);
        let clock = self.host.clock();
        plans.retain(|_, one| clock < one.at + PLAN_LIVES);
        plans.insert(
            plan.token.clone(),
            Prepared {
                at: clock,
                profile: profile.id.clone(),
                target,
                id: id.into(),
                backup,
                roots,
                looks,
                picked: !choices.is_empty(),
            },
        );
        Ok(plan)
    }
    /// Compares the backup with the files of now. Refuses names that can't live here together.
    fn moves<'a>(
        &self,
        tree: &'a Tree,
        roots: &[Root],
        looks: &[Look],
        op: &mut Op,
    ) -> SaveResult<Vec<Move<'a>>> {
        let mut now: BTreeMap<String, (PathBuf, u64)> = BTreeMap::new();
        for (root, look) in roots.iter().zip(looks) {
            for file in &look.files {
                let path = root.path.join(&file.path);
                now.insert(files::path_key(&path), (path, file.bytes));
            }
        }
        let mut moves = Vec::new();
        let mut names = HashSet::new();
        op.begin(
            SavePhase::Checking,
            tree.files.len(),
            tree.files.iter().map(|f| f.bytes).sum(),
        );
        for file in &tree.files {
            if cfg!(windows) && !windows_name(&file.path) {
                return Err("save_name");
            }
            let path = roots[file.root as usize]
                .path
                .join(files::relative(&file.path)?);
            let key = files::path_key(&path);
            if !names.insert(key.clone()) {
                return Err("save_name");
            }
            let current = now.remove(&key);
            // On another spelling of the name the file of now stays where it is.
            let path = current.as_ref().map_or(path, |(path, _)| path.clone());
            let mut same = false;
            if current
                .as_ref()
                .is_some_and(|(_, bytes)| *bytes == file.bytes)
            {
                let cancel = op.cancel.clone();
                same = files::hash_file(&path, &cancel, &mut |more| {
                    op.bytes += more;
                    op.tell();
                })?
                .1 == file.sha;
            }
            op.files += 1;
            moves.push(Move {
                path,
                file: Some(file),
                current: current.map(|(_, bytes)| bytes),
                same,
            });
        }
        for (key, (path, bytes)) in now {
            // `a` is a file now and a folder in the backup, or the other way round.
            if names
                .iter()
                .any(|name| name.starts_with(&format!("{key}/")))
            {
                return Err("save_name");
            }
            moves.push(Move {
                path,
                file: None,
                current: Some(bytes),
                same: false,
            });
        }
        for dir in &tree.dirs {
            if cfg!(windows) && !windows_name(&dir.path) {
                return Err("save_name");
            }
        }
        Ok(moves)
    }
    /// Whether every file of the backup is somewhere. Its contents are checked while copying.
    fn reachable(self: &Arc<Self>, backup: &Backup, op: &Op) -> SaveResult<()> {
        if let Some(folder) = &backup.classic {
            let all = backup.tree.files.iter().all(|file| {
                files::see(&folder.join(&file.path), "")
                    .is_ok_and(|seen| seen.is_some_and(|seen| seen.bytes == file.bytes))
            });
            return if all { Ok(()) } else { Err("save_integrity") };
        }
        let mut lost: Vec<(String, u64)> = parts(&backup.tree)
            .into_iter()
            .filter(|(sha, bytes)| !self.local.has(sha, *bytes))
            .collect();
        let mut away = false;
        for site in self.sites() {
            if lost.is_empty() {
                break;
            }
            let wanted = lost.clone();
            let still = self.ask(
                &site,
                &op.cancel,
                move |vault, beat| {
                    let mut still = Vec::new();
                    for (sha, bytes) in wanted {
                        files::canceled(&beat.stop)?;
                        beat.beat(0);
                        if !vault.has(&sha, bytes) {
                            still.push((sha, bytes));
                        }
                    }
                    Ok(still)
                },
                |_| {},
            );
            match still {
                Ok(still) => lost = still,
                Err("save_canceled") => return Err("save_canceled"),
                Err(_) => away = true,
            }
        }
        if !lost.is_empty() {
            let wanted = lost.clone();
            let still = self.ask_github(
                &op.cancel,
                move |_, shelf, _| {
                    let there = |(sha, bytes): &(String, u64)| {
                        let path = github::contents(sha)?;
                        Ok(shelf.names.get(&path).is_some_and(|one| one.1 == *bytes))
                    };
                    let mut still = Vec::new();
                    for one in wanted {
                        if !there(&one)? {
                            still.push(one);
                        }
                    }
                    Ok(still)
                },
                |_| {},
            );
            match still {
                Some(Ok(still)) => lost = still,
                Some(Err("save_canceled")) => return Err("save_canceled"),
                Some(Err(_)) => away = true,
                None => {}
            }
        }
        match (lost.is_empty(), away) {
            (true, _) => Ok(()),
            (_, true) => Err("save_away"),
            _ => Err("save_integrity"),
        }
    }
    /// Brings contents into the folder on this computer. `again`: the ones here are broken.
    pub(crate) fn fetch(
        self: &Arc<Self>,
        mut wanted: Vec<(String, u64)>,
        again: bool,
        op: &mut Op,
    ) -> SaveResult<()> {
        if !again {
            wanted.retain(|(sha, bytes)| !self.local.has(sha, *bytes));
        }
        if wanted.is_empty() {
            return Ok(());
        }
        let need: u64 = wanted.iter().map(|(_, bytes)| bytes).sum();
        if self
            .host
            .free(self.local.dir())
            .is_some_and(|free| free < need + 50_000_000)
        {
            return Err("save_space");
        }
        op.begin(SavePhase::Copying, wanted.len(), need);
        let mut away = false;
        for site in self.sites() {
            if wanted.is_empty() {
                break;
            }
            let (local, list) = (self.local.clone(), wanted.clone());
            let work = move |vault: Vault, beat: &Arc<Beat>| {
                let mut still = Vec::new();
                for (sha, bytes) in list {
                    files::canceled(&beat.stop)?;
                    beat.beat(0);
                    let got = vault.has(&sha, bytes) && {
                        let from = vault.file(&sha)?;
                        match local.put(&from, bytes, &sha, &beat.stop, &mut |more| beat.beat(more))
                        {
                            Ok(()) => true,
                            // Broken there too.
                            Err("save_changed") => false,
                            Err(problem) => return Err(problem),
                        }
                    };
                    if got {
                        beat.files.fetch_add(1, Ordering::Relaxed);
                    } else {
                        still.push((sha, bytes));
                    }
                }
                Ok(still)
            };
            let cancel = op.cancel.clone();
            let result = self.ask(&site, &cancel, work, |beat| {
                op.bytes = beat.bytes.load(Ordering::Relaxed);
                op.files = beat.files.load(Ordering::Relaxed) as u32;
                op.tell();
            });
            match result {
                Ok(still) => wanted = still,
                Err(problem @ ("save_canceled" | "save_space")) => return Err(problem),
                Err(_) => {
                    away = true;
                    if !again {
                        wanted.retain(|(sha, bytes)| !self.local.has(sha, *bytes));
                    }
                }
            }
        }
        if !wanted.is_empty() {
            let (local, list) = (self.local.clone(), wanted.clone());
            let before = op.bytes;
            let cancel = op.cancel.clone();
            let result = self.ask_github(
                &cancel,
                move |hub, shelf, beat| {
                    let mut still = Vec::new();
                    for (sha, bytes) in list {
                        let path = github::contents(&sha)?;
                        if shelf.names.get(&path).is_none_or(|one| one.1 != bytes) {
                            still.push((sha, bytes));
                            continue;
                        }
                        let got = hub.get(shelf, &path, bytes, beat)?;
                        if files::digest(&got) == sha {
                            local.put_bytes(&got, &sha)?;
                        } else {
                            still.push((sha, bytes));
                        }
                    }
                    Ok(still)
                },
                |beat| {
                    op.bytes = before + beat.bytes.load(Ordering::Relaxed);
                    op.tell();
                },
            );
            match result {
                Some(Ok(still)) => wanted = still,
                Some(Err(problem @ ("save_canceled" | "save_space"))) => return Err(problem),
                Some(Err(_)) => {
                    away = true;
                    if !again {
                        wanted.retain(|(sha, bytes)| !self.local.has(sha, *bytes));
                    }
                }
                None => {}
            }
        }
        match (wanted.is_empty(), away) {
            (true, _) => Ok(()),
            (_, true) => Err("save_away"),
            _ => Err("save_integrity"),
        }
    }
    /// Takes a backup of this profile that is only somewhere else into the folder here, its
    /// contents first. The caller holds `gate`.
    pub(crate) fn adopt(
        self: &Arc<Self>,
        target: &Target,
        profile: &str,
        id: &str,
        record: &Record,
        op: &mut Op,
    ) -> SaveResult<()> {
        if self.here(&target.scope, id, record) {
            return Ok(());
        }
        // Written by a newer Pier in another way: then this computer makes its own.
        let plain = serde_json::to_vec(record).map_err(|_| "save_record")?;
        if files::digest(&plain) != id {
            return Err("save_record");
        }
        let backup = self.backup_of(target, id, "", op)?.0;
        self.gather(&backup, op)?;
        let list = serde_json::to_vec(&backup.tree).map_err(|_| "save_record")?;
        if self.local.add_bytes(&list)? != record.tree {
            return Err("save_record");
        }
        self.keep(profile, record)?;
        Ok(())
    }
    /// All contents of a backup on this computer, in the folder for backups.
    fn gather(self: &Arc<Self>, backup: &Backup, op: &mut Op) -> SaveResult<()> {
        let Some(folder) = &backup.classic else {
            return self.fetch(parts(&backup.tree), false, op);
        };
        op.begin(
            SavePhase::Copying,
            backup.tree.files.len(),
            backup.record.bytes,
        );
        for file in &backup.tree.files {
            let from = folder.join(&file.path);
            files::see(&from, "")?.ok_or("save_integrity")?;
            let cancel = op.cancel.clone();
            self.local
                .add(&from, file.bytes, &file.sha, &cancel, &mut |more| {
                    op.bytes += more;
                    op.tell();
                })
                .map_err(|e| {
                    if e == "save_changed" {
                        "save_integrity"
                    } else {
                        e
                    }
                })?;
            op.files += 1;
        }
        Ok(())
    }
    /// A checked copy of one file of a backup; gets a good one from elsewhere when it is broken.
    fn place_file(self: &Arc<Self>, file: &TreeFile, to: &Path, op: &mut Op) -> SaveResult<()> {
        let from = self.local.file(&file.sha)?;
        let start = op.bytes;
        let copy = |op: &mut Op| {
            let cancel = op.cancel.clone();
            files::copy_checked(
                &from,
                to,
                (file.bytes, &file.sha),
                Some(file.modified),
                &cancel,
                &mut |more| {
                    op.bytes += more;
                    op.tell();
                },
            )
        };
        match copy(op) {
            Err("save_changed" | "save_read") => {
                let (phase, files, total_files, total) =
                    (op.phase.clone(), op.files, op.total_files, op.total_bytes);
                self.fetch(vec![(file.sha.clone(), file.bytes)], true, op)?;
                (op.phase, op.files, op.total_files) = (phase, files, total_files);
                (op.bytes, op.total_bytes) = (start, total);
                copy(op).map_err(|e| {
                    if e == "save_changed" {
                        "save_integrity"
                    } else {
                        e
                    }
                })?;
            }
            other => other?,
        }
        op.files += 1;
        Ok(())
    }
    pub fn restore(
        self: &Arc<Self>,
        profile: &SaveProfile,
        token: &str,
        operation: &str,
    ) -> SaveResult<SaveReceipt> {
        let plan = lock(&self.plans).remove(token).ok_or("save_expired")?;
        if plan.profile != profile.id || self.host.clock() > plan.at + PLAN_LIVES {
            return Err("save_expired");
        }
        let Prepared {
            target,
            id,
            backup,
            roots,
            looks,
            picked,
            ..
        } = plan;
        // Backups of now belong to the one who asks, whoever made the old one.
        let mine = Target {
            scope: scope(&profile.id)?,
            own: true,
            key: if target.in_library {
                self.key_in(&profile.id, &target.game, &paths(&roots))
            } else {
                target.key.clone()
            },
            game: target.game.clone(),
            slot: target.slot.clone(),
            in_library: target.in_library,
        };
        let _hold = self.hold(&mine.slot)?;
        if self.host.running(&mine.game) {
            return Err("save_running");
        }
        let mut op = Op::new(self, operation, &mine.game.id);
        if self.collect(&roots, &op.cancel)? != looks {
            return Err("save_changed");
        }
        let gate = self.gate();
        self.gather(&backup, &mut op)?;
        let history = self.history(&mine.scope, &mine.key).0;
        let head: Vec<String> = self.head(&mine.slot, &history).into_iter().collect();
        let label = "";
        let kind = SaveKind::BeforeRestore;
        let undo = match self.take(
            &mine,
            &profile.id,
            &roots,
            kind,
            label,
            head.clone(),
            &history,
            &mut op,
        ) {
            Ok((taken, ..)) => Some((taken.id, taken.record.order)),
            // Nothing here yet, so nothing to go back to.
            Err("save_empty") => None,
            Err(problem) => return Err(problem),
        };
        let moves = self.moves(&backup.tree, &roots, &looks, &mut op)?;
        let changed: Vec<&Move> = moves.iter().filter(|one| !one.same).collect();
        let bytes: u64 = changed
            .iter()
            .filter_map(|one| one.file)
            .map(|file| file.bytes)
            .sum();
        let receipt = |outcome, problem: Option<&str>| SaveReceipt {
            outcome,
            problem: problem.map(String::from),
            files: changed.len() as u32,
            bytes,
            undo: undo.as_ref().map(|(id, _)| id.clone()),
        };
        if roots.iter().any(|root| {
            let near = root.path.ancestors().find(|path| path.is_dir());
            let free = near.and_then(|path| self.host.free(path));
            free.is_some_and(|free| free < bytes + 20_000_000)
        }) {
            return Err("save_space");
        }
        op.begin(
            SavePhase::Restoring,
            changed.iter().filter(|m| m.file.is_some()).count(),
            bytes,
        );
        let mut journal = Journal {
            steps: Vec::new(),
            stages: Vec::new(),
            made: Vec::new(),
            done: false,
            waiting: true,
            passed: false,
            profile: profile.id.clone(),
            game: mine.game.id.clone(),
            undo: undo.as_ref().map(|(id, _)| id.clone()),
        };
        let path = self
            .data
            .join("restore")
            .join(format!("{}.json", uuid::Uuid::new_v4()));
        let staged = self.stage(&backup.tree, &roots, &changed, &path, &mut journal, &mut op);
        #[cfg(test)]
        if swap::CUT.get() == Some(5000) {
            return Err("cut");
        }
        let ready = staged.and_then(|()| {
            // The last look before anything moves.
            if self.host.running(&mine.game) {
                return Err("save_running");
            }
            if self.collect(&roots, &op.cancel)? != looks {
                return Err("save_changed");
            }
            files::canceled(&op.cancel)
        });
        if let Err(problem) = ready {
            swap::clear(&path, &journal);
            return Err(problem);
        }
        if let Err(problem) = swap::run(&path, journal) {
            if problem == "save_recovery" {
                if path.exists() {
                    let mut cut = lock(&self.cut);
                    cut.entry(mine.slot.clone()).or_default().push(path);
                }
                self.mixed(&mine.slot, undo.as_ref().map(|(id, _)| id.clone()));
            }
            self.news(&profile.id, Some(&mine.game.id));
            return Ok(receipt(SaveOutcome::PutBack, Some(problem)));
        }
        // Folders the backup doesn't have, when nothing is left in them.
        let kept: HashSet<String> = backup
            .tree
            .dirs
            .iter()
            .map(|dir| files::path_key(&roots[dir.root as usize].path.join(&dir.path)))
            .collect();
        for (root, look) in roots.iter().zip(&looks) {
            for dir in look.dirs.iter().rev().map(|dir| root.path.join(dir)) {
                if !kept.contains(&files::path_key(&dir)) {
                    let _ = std::fs::remove_dir(&dir);
                }
            }
        }
        // The line goes on from both: what was here and what was brought back.
        let mut parents: Vec<String> = Vec::new();
        if target.own
            && self.one_name(&target.key) == self.one_name(&mine.key)
            && files::is_digest(&id)
        {
            parents.push(id.clone());
        }
        parents.extend(
            undo.iter()
                .map(|(id, _)| id.clone())
                .filter(|undo| *undo != id),
        );
        let orders = parents
            .iter()
            .filter_map(|id| Some(history.notes.get(id)?.order))
            .chain(undo.iter().map(|(_, order)| *order));
        let created = self.host.now();
        let order = next_order(created, orders);
        let record = |tree: String| Record {
            key: mine.key.clone(),
            label: String::new(),
            kind: SaveKind::Kept,
            created,
            order,
            parents,
            device: self.device(),
            os: self
                .with_finder(&profile.id, |f| f.os(&mine.game))
                .name()
                .into(),
            roots: roots
                .iter()
                .map(|root| RootMeta {
                    token: root.token.clone(),
                    original: files::shown(&root.path),
                    pattern: root.pattern.clone(),
                    user: root.user.clone(),
                })
                .collect(),
            tree,
            ..backup.record.clone()
        };
        // The saves are replaced, whatever happens from here on. When this can't be written down,
        // the answer says so, and the next look backs them up like any other change.
        let list = serde_json::to_vec(&backup.tree).map_err(|_| "save_record");
        let kept = list
            .and_then(|list| self.local.add_bytes(&list))
            .and_then(|tree| self.keep(&profile.id, &record(tree)));
        drop(gate);
        let (head, mut problem) = match kept {
            Ok(head) => {
                self.settled(&mine.slot, &head);
                (Some(head), None)
            }
            Err(problem) => (None, Some(problem)),
        };
        self.whole(&mine.slot);
        let whole = roots.iter().all(Root::whole);
        let noted = self.change(|state| {
            let entry = state.games.entry(mine.slot.clone()).or_default();
            if picked && whole {
                entry.custom = roots.iter().map(|root| root.path.clone()).collect();
                entry.custom.dedup();
            }
            entry.key = Some(mine.key.clone());
            entry.head = head.clone().or(entry.head.take());
            entry.folders = paths(&roots);
            entry.made = head
                .clone()
                .map(|head| (head, backup.record.content.clone()));
            entry.undo = undo.as_ref().map(|(id, _)| id.clone());
            entry.problem = None;
            entry.mixed = false;
            entry.seen = None;
        });
        problem = problem.or(noted.err());
        if mine.in_library {
            let looked = self.look(&profile.id, &mine.game);
            // Only when the game's places are just the ones in the backup.
            let now = self
                .collect(&roots, &op.cancel)
                .ok()
                .map(|looks| stamp(&roots, &looks));
            if head.is_some() && now.is_some() && now == looked.stamp {
                let noted = self.change(|state| {
                    state.games.entry(mine.slot.clone()).or_default().seen = now;
                });
                problem = problem.or(noted.err());
            }
        }
        self.kick_all();
        self.news(&profile.id, Some(&mine.game.id));
        Ok(receipt(SaveOutcome::Restored, problem))
    }
    /// Puts the new files next to the old ones and writes down every step. Changes no save.
    fn stage(
        self: &Arc<Self>,
        tree: &Tree,
        roots: &[Root],
        changed: &[&Move],
        path: &Path,
        journal: &mut Journal,
        op: &mut Op,
    ) -> SaveResult<()> {
        let mut stages: HashMap<PathBuf, PathBuf> = HashMap::new();
        let mut made: HashSet<PathBuf> = HashSet::new();
        let mut need = |dir: &Path, journal: &mut Journal| -> SaveResult<()> {
            let mut missing = Vec::new();
            for at in dir.ancestors() {
                match std::fs::symlink_metadata(at) {
                    Ok(meta) if meta.is_dir() || at.is_dir() => break,
                    Ok(_) => return Err("save_name"),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => missing.push(at),
                    Err(_) => return Err("save_read"),
                }
            }
            for dir in missing.into_iter().rev() {
                if made.insert(dir.into()) {
                    journal.made.push(dir.into());
                }
            }
            Ok(())
        };
        for root in roots {
            need(&root.path, journal)?;
        }
        for dir in &tree.dirs {
            need(
                &roots[dir.root as usize]
                    .path
                    .join(files::relative(&dir.path)?),
                journal,
            )?;
        }
        let mut ordered: Vec<&&Move> = changed.iter().collect();
        ordered.sort_by_key(|one| one.file.is_some());
        for (at, one) in ordered.into_iter().enumerate() {
            let parent = one.path.parent().ok_or("save_record")?;
            need(parent, journal)?;
            // On the same disk as the save, so that a rename is all that is left.
            let root = roots
                .iter()
                .find(|root| files::inside(&one.path, &root.path));
            let base = root.map_or(parent, |root| root.path.as_path());
            let near = base
                .ancestors()
                .find(|path| path.is_dir())
                .ok_or("save_folder")?;
            let stage = match stages.get(near) {
                Some(stage) => stage.clone(),
                None => {
                    let stage = near.join(swap::stage_name());
                    // Written down first: only so it is known to be ours after a cut.
                    journal.stages.push(stage.clone());
                    swap::write(path, journal)?;
                    std::fs::create_dir(&stage).map_err(|e| files::write_error(&e))?;
                    stages.insert(near.into(), stage.clone());
                    stage
                }
            };
            let fresh = match one.file {
                Some(file) => {
                    let fresh = stage.join(format!("new-{at}"));
                    self.place_file(file, &fresh, op)?;
                    Some(fresh)
                }
                None => None,
            };
            journal.steps.push(Step {
                target: one.path.clone(),
                fresh,
                old: one.current.map(|_| stage.join(format!("old-{at}"))),
                sha: one.file.map(|file| file.sha.clone()),
            });
        }
        Ok(())
    }
    /// Restores that could not be taken back because a folder was away. The caller holds the game.
    pub(crate) fn try_again(&self, slot: &str) {
        let paths = lock(&self.cut).remove(slot).unwrap_or_default();
        for path in paths {
            self.mend(&path);
        }
    }
    /// Finishes or takes back what a closed app left halfway. Only in this program's turn.
    pub(crate) fn mend(&self, path: &Path) {
        let Some(mut journal) = swap::read(path) else {
            return;
        };
        let slot = crate::state::game_slot(&journal.profile, &journal.game);
        let untouched = journal.waiting;
        let halfway = !journal.waiting && !journal.done;
        let runs = || {
            let game = self.split(&slot);
            game.is_some_and(|(_, game)| self.host.running(&game))
        };
        let left = if halfway && runs() {
            Left::Later
        } else {
            swap::recover(path, &mut journal)
        };
        let undo = journal.undo.clone();
        match left {
            Left::Whole if untouched => {}
            Left::Whole => {
                let _ = self.change(|state| {
                    let entry = state.games.entry(slot).or_default();
                    entry.seen = None;
                    entry.undo = undo.or(entry.undo.take());
                });
            }
            Left::Back => {
                let _ = self.change(|state| {
                    let entry = state.games.entry(slot).or_default();
                    entry.seen = None;
                    entry.mixed = false;
                    if entry.problem.as_deref() == Some("save_recovery") {
                        entry.problem = None;
                    }
                });
            }
            Left::Later | Left::Mixed => {
                if left == Left::Later {
                    let mut cut = lock(&self.cut);
                    let paths = cut.entry(slot.clone()).or_default();
                    if !paths.iter().any(|one| one == path) {
                        paths.push(path.into());
                    }
                }
                let here = left == Left::Mixed || !journal.passed;
                if here && !self.game_state(&slot).mixed {
                    self.mixed(&slot, undo);
                }
            }
        }
    }
    /// Old and new files are side by side: says so, and offers the saves from before.
    fn mixed(&self, slot: &str, undo: Option<String>) {
        let _ = self.change(|state| {
            let entry = state.games.entry(slot.into()).or_default();
            entry.mixed = true;
            entry.problem = Some("save_recovery".into());
            entry.undo = undo.or(entry.undo.take());
            entry.seen = None;
        });
    }
    /// The saves are whole again, because the person chose them.
    fn whole(&self, slot: &str) {
        let mut cut = lock(&self.cut);
        let mut paths = cut.remove(slot).unwrap_or_default();
        paths.iter().for_each(|path| swap::pass(path));
        // What is on a disk that is away is still taken back as soon as the disk returns.
        paths.retain(|path| path.exists());
        if !paths.is_empty() {
            cut.insert(slot.into(), paths);
        }
    }
    pub fn keep_mine(
        self: &Arc<Self>,
        profile: &SaveProfile,
        id: &str,
        operation: &str,
    ) -> SaveResult<SaveBackup> {
        let asked = SaveTarget {
            game_id: Some(id.into()),
            key: None,
            owner: None,
        };
        let target = self.target(profile, &asked)?;
        let _hold = self.hold(&target.slot)?;
        if self.host.running(&target.game) {
            return Err("save_running");
        }
        let looked = self.look(&profile.id, &target.game);
        if looked.found.ask {
            return Err("save_choose");
        }
        let mut op = Op::new(self, operation, id);
        // The person decided whose these are; only the profile has to be open still.
        op.sure = Some(crate::whose::Sure {
            profile: profile.id.clone(),
            made: false,
            left: false,
            still: None,
            known: Default::default(),
        });
        let gate = self.gate();
        let (history, _) = self.history(&target.scope, &target.key);
        let head: Vec<String> = self.head(&target.slot, &history).into_iter().collect();
        let roots = &looked.found.roots;
        let kind = SaveKind::Manual;
        let (taken, _, stamp) = self.take(
            &target,
            &profile.id,
            roots,
            kind,
            "",
            head,
            &history,
            &mut op,
        )?;
        let line = history.line(&taken.id);
        let mut parents = vec![taken.id.clone()];
        let mut order = taken.record.order;
        for end in history.ends() {
            if end.id != taken.id && !line.contains(end.id.as_str()) && parents.len() < 64 {
                // The backup made just now goes on from the old head, so that one is in its line.
                if !taken.record.parents.contains(&end.id) {
                    parents.push(end.id.clone());
                    order = order.max(end.order);
                }
            }
        }
        let mut head = taken.id.clone();
        if parents.len() > 1 {
            // The contents have to be here: this record is written here.
            let tree = Backup {
                tree: self.backup_of(&target, &taken.id, "", &op)?.0.tree,
                record: taken.record.clone(),
                classic: None,
            };
            self.gather(&tree, &mut op)?;
            let list = serde_json::to_vec(&tree.tree).map_err(|_| "save_record")?;
            let created = self.host.now();
            let record = Record {
                kind: SaveKind::Kept,
                label: String::new(),
                created,
                order: next_order(created, [order].into_iter()),
                parents,
                device: self.device(),
                tree: self.local.add_bytes(&list)?,
                ..taken.record.clone()
            };
            head = self.keep(&profile.id, &record)?;
        }
        drop(gate);
        self.settled(&target.slot, &head);
        self.whole(&target.slot);
        self.change(|state| {
            let entry = state.games.entry(target.slot.clone()).or_default();
            entry.key = Some(target.key.clone());
            entry.made = Some((head.clone(), taken.record.content.clone()));
            entry.head = Some(head);
            entry.folders = paths(&looked.found.roots);
            entry.seen = Some(stamp);
            entry.problem = None;
            entry.mixed = false;
        })?;
        self.kick_all();
        self.news(&profile.id, Some(id));
        let (history, _) = self.history(&target.scope, &target.key);
        Ok(self.shown(
            &taken.id,
            &taken.record,
            &history,
            Some(&taken.record.content),
        ))
    }
    pub fn export(
        self: &Arc<Self>,
        profile: &SaveProfile,
        target: &SaveTarget,
        id: &str,
        folder: &str,
        operation: &str,
        classic_vault: &str,
    ) -> SaveResult<String> {
        let target = self.target(profile, target)?;
        let folder = files::folder(Path::new(folder))?;
        if self
            .off_limits()
            .iter()
            .any(|own| files::inside(&folder, own))
        {
            return Err("save_nested");
        }
        let mut op = Op::new(self, operation, &target.game.id);
        let (backup, _) = self.backup_of(&target, id, classic_vault, &op)?;
        let tree = &backup.tree;
        let paths = tree
            .files
            .iter()
            .map(|f| &f.path)
            .chain(tree.dirs.iter().map(|d| &d.path));
        if cfg!(windows) && paths.clone().any(|path| !windows_name(path)) {
            return Err("save_name");
        }
        let _turn = self.turn()?;
        let gate = self.gate();
        self.gather(&backup, &mut op)?;
        let stage = folder.join(format!(".pier-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&stage).map_err(|e| files::write_error(&e))?;
        let result = (|| {
            op.begin(SavePhase::Restoring, tree.files.len(), backup.record.bytes);
            let single = backup.record.roots.len() == 1;
            let base = |root: u32| {
                if single {
                    stage.clone()
                } else {
                    stage.join((root + 1).to_string())
                }
            };
            for dir in &tree.dirs {
                let path = base(dir.root).join(files::relative(&dir.path)?);
                std::fs::create_dir_all(path).map_err(|e| files::write_error(&e))?;
            }
            for file in &tree.files {
                let path = base(file.root).join(files::relative(&file.path)?);
                let parent = path.parent().ok_or("save_record")?;
                std::fs::create_dir_all(parent).map_err(|e| files::write_error(&e))?;
                self.place_file(file, &path, &mut op)?;
            }
            let plain: String = short(&backup.record.game, 80)
                .chars()
                .map(|c| if "<>:\"/\\|?*".contains(c) { ' ' } else { c })
                .collect();
            let plain = plain.trim().trim_matches('.').trim();
            let plain = if plain.is_empty() || !windows_name(plain) {
                "Saves"
            } else {
                plain
            };
            for number in 1..1000 {
                let end = if number == 1 {
                    String::new()
                } else {
                    format!(" {number}")
                };
                let to = folder.join(format!("{plain} saves{end}"));
                if std::fs::symlink_metadata(&to).is_err() {
                    std::fs::rename(&stage, &to).map_err(|_| "save_write")?;
                    return Ok(files::shown(&to));
                }
            }
            Err("save_write")
        })();
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&stage);
        }
        drop(gate);
        result
    }
}
/// The contents of a backup, each once.
pub(crate) fn parts(tree: &Tree) -> Vec<(String, u64)> {
    let all: BTreeMap<_, _> = tree
        .files
        .iter()
        .map(|f| (f.sha.clone(), f.bytes))
        .collect();
    all.into_iter().collect()
}
/// A single file that isn't there yet looks like a folder to the list; the backup knows better.
fn as_file(root: Root, meta: &RootMeta) -> Root {
    match meta.pattern.as_slice() {
        [name]
            if root.whole()
                && !root.exists
                && !glob::is_pattern(name)
                && root
                    .path
                    .file_name()
                    .is_some_and(|own| own == name.as_str()) =>
        {
            Root {
                path: root.path.parent().map(PathBuf::from).unwrap_or_default(),
                pattern: meta.pattern.clone(),
                ..root
            }
        }
        _ => root,
    }
}
