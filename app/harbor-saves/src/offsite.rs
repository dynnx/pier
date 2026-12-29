//! The copy on GitHub, next to the folders: off until the person approves it. Like a folder it is
//! visited from time to time; what is only there can be listed and restored.
use crate::{
    api::*,
    files::{self, SaveResult},
    github::{self, Approved, Entries, Entry, GitHub, Shelf, Web, MAX_FILE, REPO},
    service::{lock, Service},
    sync::{self, known_name, patient, Beat, Live},
    vault::{read_note, Gone, Named, Note, Slip, RECORD_MAX},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

/// In the place of a folder's number.
pub(crate) const ID: &str = "github";
const VISIT_EVERY: u64 = 5 * 60_000;
const RETRY: [u64; 3] = [60_000, 5 * 60_000, 15 * 60_000];
/// The window waits a little longer for the internet than for a folder.
const PATIENCE: Duration = Duration::from_secs(25);
/// So much goes in one step. What is there after a cut isn't sent again.
const STEP_FILES: usize = 60;
const STEP_BYTES: u64 = 50_000_000;

/// In its own file and never told to the window.
#[derive(Clone, Serialize, Deserialize)]
struct Account {
    login: String,
    token: String,
    /// The number of the repository, once it was there.
    repo: Option<String>,
}
struct Approving {
    code: String,
    page: String,
    expires_at: u64,
    stop: Arc<AtomicBool>,
}
#[derive(Default)]
pub(crate) struct Offsite {
    account: Option<Account>,
    approving: Option<Approving>,
    state: Option<SaveGithubState>,
    problem: Option<String>,
    shelf: Option<Arc<Shelf>>,
    /// Backups that can't go there, with the file that is too big.
    big: HashMap<String, SaveTooBig>,
    /// Contents GitHub refused although they are under its limit.
    refused: HashSet<String>,
    /// Contents that are gone there although a backup needs them.
    holes: HashSet<String>,
    running: Option<Arc<Beat>>,
    kicked: bool,
    next: u64,
    fails: usize,
}
/// Goes to GitHub as one step.
#[derive(Default)]
struct Step {
    entries: Entries,
    bytes: u64,
    notes: Vec<(String, String, Note)>,
}
fn hear(beat: &Arc<Beat>) -> impl FnMut(u64) -> bool + '_ {
    |bytes| {
        beat.beat(bytes);
        !beat.stop.load(Ordering::Relaxed)
    }
}
fn place(scope: &str, game: &str, name: &str) -> String {
    format!("games/{scope}/{game}/{name}")
}

impl Service {
    fn github_file(&self) -> std::path::PathBuf {
        self.data.join("github.json")
    }
    fn keep_account(&self, account: &Account) -> SaveResult<()> {
        let path = self.github_file();
        files::write_small(
            &path,
            &serde_json::to_vec(account).map_err(|_| "save_record")?,
        )?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
    pub(crate) fn load_github(&self) {
        let account = files::read_small(&self.github_file(), 100_000)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Account>(&bytes).ok());
        if account.is_some() && self.host.web().is_some() {
            self.use_account(account);
        }
    }
    fn use_account(&self, account: Option<Account>) {
        lock(&self.live).insert(ID.into(), Live::load(&self.data, ID));
        self.put_offsite(Offsite {
            account,
            state: Some(SaveGithubState::Copying),
            kicked: true,
            ..Offsite::default()
        });
    }
    pub(crate) fn github_live(&self) -> Option<Arc<Live>> {
        lock(&self.live).get(ID).cloned()
    }
    pub(crate) fn github_away(&self) -> Option<String> {
        let offsite = lock(&self.offsite);
        let away = offsite.account.is_some()
            && !matches!(
                offsite.state,
                Some(SaveGithubState::Ready | SaveGithubState::Copying)
            );
        away.then(|| ID.into())
    }
    pub(crate) fn too_big(&self, backup: &str) -> Option<SaveTooBig> {
        lock(&self.offsite).big.get(backup).cloned()
    }
    pub(crate) fn shown_github(&self, profile: &SaveProfile) -> Option<SaveGithub> {
        self.host.web()?;
        let (mut waiting, mut waiting_bytes) = (0, 0);
        let live = self.github_live();
        let missing = live.as_ref().map(|live| self.missing(live));
        let big: HashSet<String> = lock(&self.offsite).big.keys().cloned().collect();
        for (scope, game, slip) in missing.iter().flatten() {
            if slip.gone || big.contains(&slip.id) {
                continue;
            }
            waiting += 1;
            if let Ok(note) = self.note(&self.local, scope, game, slip) {
                waiting_bytes += note.record.map_or(0, |record| record.bytes);
            }
        }
        let offsite = lock(&self.offsite);
        // The code opens the account, and the account is a grown-up's.
        let approving = offsite.approving.as_ref().filter(|_| !profile.child);
        let used = offsite.account.is_some();
        let account = offsite.account.as_ref().filter(|_| !profile.child);
        let login = account.map(|account| account.login.clone());
        Some(SaveGithub {
            state: match (&offsite.approving, &offsite.state) {
                (Some(_), _) => SaveGithubState::Approving,
                (None, Some(state)) if used => state.clone(),
                _ => SaveGithubState::Off,
            },
            code: approving.map(|one| one.code.clone()),
            page: approving.map(|one| one.page.clone()),
            expires_at: approving.map(|one| one.expires_at),
            url: login
                .as_ref()
                .map(|login| format!("https://github.com/{login}/{REPO}")),
            login,
            waiting,
            waiting_bytes,
            too_big: big.len() as u32,
            last_seen_at: live.and_then(|live| lock(&live.cache).seen_at),
            problem: offsite.problem.clone(),
        })
    }

    // --- approving

    /// Asks GitHub for a code. The person types it on GitHub's page; the rest goes by itself.
    pub fn connect_github(self: &Arc<Self>, profile: &SaveProfile) -> SaveResult<SaveGithub> {
        if profile.child {
            return Err("save_child");
        }
        let web = self.host.web().ok_or("save_away")?;
        let asked = web.clone();
        let approval = patient(
            PATIENCE,
            &Arc::default(),
            move |_| github::begin(asked.as_ref()),
            |_| {},
        )?;
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut offsite = lock(&self.offsite);
            if let Some(old) = &offsite.approving {
                old.stop.store(true, Ordering::Relaxed);
            }
            offsite.problem = None;
            offsite.approving = Some(Approving {
                code: approval.code.clone(),
                page: approval.page.clone(),
                expires_at: self.host.now() + approval.seconds * 1000,
                stop: stop.clone(),
            });
        }
        let service = self.clone();
        std::thread::spawn(move || {
            let result = service.wait_for_approval(web, approval, &stop);
            if stop.load(Ordering::Relaxed) {
                return;
            }
            let account = match result {
                Ok(account) => account,
                Err(problem) => {
                    let mut offsite = lock(&service.offsite);
                    offsite.approving = None;
                    offsite.problem = Some(problem.into());
                    drop(offsite);
                    return service.news("", None);
                }
            };
            service.connected(account);
        });
        self.news(&profile.id, None);
        self.shown_github(profile).ok_or("save_away")
    }
    fn wait_for_approval(
        &self,
        web: Arc<dyn Web>,
        approval: github::Approval,
        stop: &Arc<AtomicBool>,
    ) -> SaveResult<Account> {
        let (mut every, mut left) = (approval.every, approval.seconds as i64);
        while left > 0 {
            web.pause(Duration::from_secs(every));
            left -= every as i64;
            files::canceled(stop)?;
            match github::approved(web.as_ref(), &approval.device) {
                Ok(Approved::Yes(token)) => {
                    // A moment without internet now would throw the approval away.
                    for wait in [2, 5, 15, 30, 60] {
                        let hub = GitHub::new(web.clone(), "", &token);
                        match hub.login(&mut |_| !stop.load(Ordering::Relaxed)) {
                            Ok(login) => {
                                return Ok(Account {
                                    login,
                                    token,
                                    repo: None,
                                })
                            }
                            Err("save_away" | "save_wait") => {
                                web.pause(Duration::from_secs(wait));
                                files::canceled(stop)?;
                            }
                            Err(problem) => return Err(problem),
                        }
                    }
                    return Err("save_away");
                }
                Ok(Approved::NotYet) | Err("save_away") => {}
                Ok(Approved::Slower) => every += 5,
                Err(problem) => return Err(problem),
            }
        }
        Err("save_expired")
    }
    fn connected(self: &Arc<Self>, mut account: Account) {
        let old = lock(&self.offsite).account.clone();
        match old {
            Some(old) if old.login == account.login => account.repo = old.repo,
            _ => self.drop_live(ID),
        }
        match self.keep_account(&account) {
            Ok(()) => self.use_account(Some(account)),
            Err(problem) => {
                self.drop_live(ID);
                self.put_offsite(Offsite {
                    problem: Some(problem.into()),
                    ..Offsite::default()
                });
            }
        }
        self.news("", None);
        self.visit_github(self.host.clock());
    }
    /// Ends what is going on and goes on with this.
    fn put_offsite(&self, new: Offsite) {
        let mut offsite = lock(&self.offsite);
        if let Some(beat) = &offsite.running {
            beat.stop.store(true, Ordering::Relaxed);
        }
        if let Some(approving) = &offsite.approving {
            approving.stop.store(true, Ordering::Relaxed);
        }
        *offsite = new;
    }
    /// Forgets the sign-in, or stops waiting for one. The repository stays.
    pub fn disconnect_github(&self, profile: &SaveProfile) -> SaveResult<()> {
        if profile.child {
            return Err("save_child");
        }
        {
            // Connecting again was given up: what was there goes on.
            let mut offsite = lock(&self.offsite);
            if let (Some(approving), true) = (&offsite.approving, offsite.account.is_some()) {
                approving.stop.store(true, Ordering::Relaxed);
                offsite.approving = None;
                drop(offsite);
                self.news(&profile.id, None);
                return Ok(());
            }
        }
        match std::fs::remove_file(self.github_file()) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err("save_write"),
            _ => {}
        }
        self.put_offsite(Offsite::default());
        self.drop_live(ID);
        self.news(&profile.id, None);
        Ok(())
    }

    // --- reading for the window

    /// None when GitHub isn't used.
    pub(crate) fn ask_github<T: Send + 'static>(
        &self,
        cancel: &Arc<AtomicBool>,
        work: impl FnOnce(&GitHub, &Shelf, &mut dyn FnMut(u64) -> bool) -> SaveResult<T>
            + Send
            + 'static,
        told: impl FnMut(&Beat),
    ) -> Option<SaveResult<T>> {
        let web = self.host.web()?;
        let (account, shelf) = {
            let offsite = lock(&self.offsite);
            (offsite.account.clone()?, offsite.shelf.clone())
        };
        Some(patient(
            PATIENCE,
            cancel,
            move |beat| {
                let hub = GitHub::new(web, &account.login, &account.token);
                let mut hear = hear(beat);
                let shelf = match shelf {
                    Some(shelf) => shelf,
                    // Not there yet: nothing of it can be there either.
                    None if account.repo.is_none() => return Err("save_away"),
                    None => Arc::new(hub.open(account.repo.as_deref(), None, &mut hear)?),
                };
                work(&hub, &shelf, &mut hear)
            },
            told,
        ))
    }

    // --- the visits

    /// The next visit brings these again.
    pub(crate) fn fill_holes(self: &Arc<Self>, holes: impl Iterator<Item = String>) {
        lock(&self.offsite).holes.extend(holes);
        self.kick_github();
    }
    pub(crate) fn kick_github(self: &Arc<Self>) {
        lock(&self.offsite).kicked = true;
        self.visit_github(self.host.clock());
    }
    pub(crate) fn visit_github(self: &Arc<Self>, clock: u64) {
        let Some((web, live)) = self.host.web().zip(self.github_live()) else {
            return;
        };
        let (account, shelf, beat) = {
            let mut offsite = lock(&self.offsite);
            let Some(account) = offsite.account.clone() else {
                return;
            };
            // A break GitHub asked for, and a sign-in that is over, are not up to a new backup.
            let must = match offsite.state {
                Some(SaveGithubState::Waiting) => clock < offsite.next,
                Some(SaveGithubState::SignIn) => true,
                _ => false,
            };
            let early = !offsite.kicked && clock < offsite.next;
            if offsite.running.is_some() || must || early {
                return;
            }
            offsite.kicked = false;
            let beat = Beat::new();
            offsite.running = Some(beat.clone());
            (account, offsite.shelf.clone(), beat)
        };
        let service = self.clone();
        std::thread::spawn(move || {
            let hub = GitHub::new(web, &account.login, &account.token);
            let work = std::panic::AssertUnwindSafe(|| {
                service.at_github(&hub, &account, shelf, &live, &beat)
            });
            let result = std::panic::catch_unwind(work).unwrap_or(Err("save_read"));
            service.back_from_github(&hub, &live, &beat, result);
        });
    }
    fn back_from_github(
        &self,
        hub: &GitHub,
        live: &Live,
        beat: &Arc<Beat>,
        result: SaveResult<Option<&'static str>>,
    ) {
        {
            let mut offsite = lock(&self.offsite);
            let own = |one: &Arc<Beat>| Arc::ptr_eq(one, beat);
            // Switched off in the meantime.
            if !offsite.running.as_ref().is_some_and(own) {
                return;
            }
            let (state, problem) = match result {
                Ok(None) => (SaveGithubState::Ready, None),
                Ok(Some(problem)) => (SaveGithubState::Problem, Some(problem)),
                Err("save_away" | "save_canceled") => (SaveGithubState::Away, None),
                Err("save_wait") => (SaveGithubState::Waiting, None),
                Err("save_signin") => (SaveGithubState::SignIn, None),
                Err("save_folder") => (SaveGithubState::NotOurs, None),
                Err(problem @ "save_public") => (SaveGithubState::NotOurs, Some(problem)),
                Err(problem) => (SaveGithubState::Problem, Some(problem)),
            };
            offsite.fails = match state {
                SaveGithubState::Ready => 0,
                _ => offsite.fails + 1,
            };
            let wait = match (&state, offsite.fails) {
                (SaveGithubState::Waiting, _) => hub.wait.load(Ordering::Relaxed) * 1000,
                (_, 0) => VISIT_EVERY,
                (_, fails) => RETRY[(fails - 1).min(2)],
            };
            offsite.next = self.host.clock() + wait;
            offsite.state = Some(state);
            offsite.problem = problem.map(String::from);
            offsite.running = None;
            if offsite.shelf.is_some() {
                live.save_all();
            }
        }
        self.news("", None);
    }
    /// One round, like the one to a folder.
    fn at_github(
        &self,
        hub: &GitHub,
        account: &Account,
        last: Option<Arc<Shelf>>,
        live: &Live,
        beat: &Arc<Beat>,
    ) -> SaveResult<Option<&'static str>> {
        let mut shelf = {
            let mut hear = hear(beat);
            hub.open(account.repo.as_deref(), last.as_deref(), &mut hear)?
        };
        if account.repo.is_none() {
            let account = Account {
                repo: Some(shelf.id.clone()),
                ..account.clone()
            };
            let mut offsite = lock(&self.offsite);
            files::canceled(&beat.stop)?;
            self.keep_account(&account)?;
            offsite.account = Some(account);
        }
        let read = self.read_github(hub, &shelf, live, beat);
        self.hold_shelf(&shelf, live, beat)?;
        read?;
        let mut scopes: HashSet<String> = self.known_scopes().into_keys().collect();
        scopes.extend(self.local.scopes()?);
        let mut cleaned = false;
        for scope in &scopes {
            cleaned |= self.take_over(live, scope)?;
        }
        if cleaned {
            self.clean_now();
        }
        self.fill_github(hub, &mut shelf, live, beat)
    }
    /// Only what is not known yet is downloaded: records never change.
    fn read_github(
        &self,
        hub: &GitHub,
        shelf: &Shelf,
        live: &Live,
        beat: &Arc<Beat>,
    ) -> SaveResult<()> {
        let mut games: HashMap<(String, String), Vec<Slip>> = HashMap::new();
        for path in shelf.names.keys() {
            let parts: Vec<&str> = path.split('/').collect();
            let ["games", scope, game, name] = parts[..] else {
                continue;
            };
            if !files::is_digest(scope) || !files::is_digest(game) {
                continue;
            }
            if let Some(slip) = Slip::parse(name) {
                games
                    .entry((scope.into(), game.into()))
                    .or_default()
                    .push(slip);
            }
        }
        let mut broken = None;
        for ((scope, game), mut slips) in games.clone() {
            let gone: HashSet<String> = slips
                .iter()
                .filter(|slip| slip.gone)
                .map(|slip| slip.id.clone())
                .collect();
            slips.retain(|slip| slip.gone || !gone.contains(&slip.id));
            let known: HashMap<String, Note> = live
                .notes(&scope, &game)
                .0
                .into_iter()
                .map(|note| (known_name(&note), note))
                .collect();
            let mut now = sync::Shelf::default();
            for slip in slips {
                let name = format!("{}{}", slip.id, if slip.gone { ".gone" } else { "" });
                let note = match known.get(&name) {
                    Some(note) => Ok(note.clone()),
                    None if broken.is_some() => continue,
                    None => hub
                        .get(
                            shelf,
                            &place(&scope, &game, &slip.name()),
                            RECORD_MAX,
                            &mut hear(beat),
                        )
                        .and_then(|bytes| read_note(&game, &slip, &bytes)),
                };
                match note {
                    Ok(note) => {
                        if let Some(record) = &note.record {
                            now.named = Some(Named {
                                key: record.key.clone(),
                                name: record.game.clone(),
                            });
                        }
                        now.notes.insert(name, note);
                    }
                    Err("save_record" | "save_integrity") => now.bad += 1,
                    // What came so far is kept, so that the next round goes on from here.
                    Err(problem) => broken = Some(problem),
                }
            }
            if let Some(named) = &now.named {
                self.learn(&scope, &named.key);
            }
            live.put(&scope, &game, now);
        }
        lock(&live.cache).owners.retain(|scope, owner| {
            let (known, scope) = (&games, scope.clone());
            owner
                .games
                .retain(|game, _| known.contains_key(&(scope.clone(), game.clone())));
            !owner.games.is_empty()
        });
        if let Some(problem) = broken {
            return Err(problem);
        }
        let nameless: Vec<String> = lock(&live.cache)
            .owners
            .iter()
            .filter(|(_, owner)| owner.name.is_empty())
            .map(|(scope, _)| scope.clone())
            .collect();
        for scope in nameless {
            let path = format!("games/{scope}/owner.json");
            if !shelf.names.contains_key(&path) {
                continue;
            }
            let bytes = match hub.get(shelf, &path, 10_000, &mut hear(beat)) {
                Ok(bytes) => bytes,
                Err("save_record" | "save_integrity") => continue,
                Err(problem) => return Err(problem),
            };
            if let Ok(named) = serde_json::from_slice::<Named>(&bytes) {
                if let Some(owner) = lock(&live.cache).owners.get_mut(&scope) {
                    owner.name = named.name.chars().take(200).collect();
                }
            }
        }
        Ok(())
    }
    fn hold_shelf(&self, shelf: &Shelf, live: &Live, beat: &Beat) -> SaveResult<()> {
        let mut offsite = lock(&self.offsite);
        // Checked under the lock: after a switch-off nothing may come back.
        files::canceled(&beat.stop)?;
        offsite.shelf = Some(Arc::new(shelf.clone()));
        lock(&live.cache).seen_at = Some(self.host.now());
        Ok(())
    }
    /// Brings what is missing there. A backup's record goes in the same step as its last contents
    /// or a later one, so half a backup is never seen as one.
    fn fill_github(
        &self,
        hub: &GitHub,
        shelf: &mut Shelf,
        live: &Live,
        beat: &Arc<Beat>,
    ) -> SaveResult<Option<&'static str>> {
        let missing = self.missing(live);
        let (mut refused, holes) = {
            let mut offsite = lock(&self.offsite);
            files::canceled(&beat.stop)?;
            let still: HashSet<&String> = missing.iter().map(|one| &one.2.id).collect();
            offsite.big.retain(|id, _| still.contains(id));
            if !missing.is_empty() {
                offsite.state = Some(SaveGithubState::Copying);
            }
            (offsite.refused.clone(), offsite.holes.clone())
        };
        if missing.is_empty() && holes.is_empty() {
            return Ok(None);
        }
        self.news("", None);
        let owners = self.known_scopes();
        let mut problem = None;
        let mut step = Step::default();
        for sha in &holes {
            let at = github::contents(sha)?;
            if shelf.names.contains_key(&at) {
                continue;
            }
            if step.entries.len() >= STEP_FILES || step.bytes >= STEP_BYTES {
                self.send_step(hub, shelf, live, beat, &mut step)?;
            }
            let bytes = std::fs::read(self.local.file(sha)?).unwrap_or_default();
            if files::digest(&bytes) == *sha {
                let blob = hub.send_blob(&bytes, &mut hear(beat))?;
                step.bytes += bytes.len() as u64;
                step.entries
                    .insert(at, Entry::Blob(blob, bytes.len() as u64));
            }
        }
        self.send_step(hub, shelf, live, beat, &mut step)?;
        lock(&self.offsite).holes.retain(|sha| !holes.contains(sha));
        'backups: for (scope, game, slip) in missing {
            files::canceled(&beat.stop)?;
            let result = (|| {
                let note = self.note(&self.local, &scope, &game, &slip)?;
                let tree = match &note.record {
                    Some(record) => Some(self.local.tree(record)?),
                    None => None,
                };
                Ok((note, tree))
            })();
            let (note, tree) = match result {
                Ok(both) => both,
                Err(_) if !self.local.slips(&scope, &game)?.contains(&slip) => continue,
                Err(bad) => {
                    problem = Some(bad);
                    continue;
                }
            };
            if let (Some(record), Some(tree)) = (&note.record, &tree) {
                let mut parts: HashMap<&str, (&str, u64)> = tree
                    .files
                    .iter()
                    .map(|file| (file.sha.as_str(), (file.path.as_str(), file.bytes)))
                    .collect();
                let too_big = |one: &&crate::vault::TreeFile| {
                    one.bytes > MAX_FILE || refused.contains(&one.sha)
                };
                if let Some(file) = tree.files.iter().find(too_big) {
                    self.note_big(&slip.id, &file.path, file.bytes);
                    continue;
                }
                parts.insert(&record.tree, ("", 0));
                for (sha, (path, size)) in parts {
                    let at = github::contents(sha)?;
                    if shelf.names.contains_key(&at) || step.entries.contains_key(&at) {
                        continue;
                    }
                    if step.entries.len() >= STEP_FILES || step.bytes >= STEP_BYTES {
                        self.send_step(hub, shelf, live, beat, &mut step)?;
                    }
                    let bytes = std::fs::read(self.local.file(sha)?).unwrap_or_default();
                    if files::digest(&bytes) != sha {
                        if !self.local.slips(&scope, &game)?.contains(&slip) {
                            continue 'backups;
                        }
                        problem = Some("save_integrity");
                        continue 'backups;
                    }
                    let entry = match github::plain(&bytes).filter(|_| path.is_empty()) {
                        Some(text) => Entry::Text(text),
                        None => match hub.send_blob(&bytes, &mut hear(beat)) {
                            Ok(blob) => Entry::Blob(blob, bytes.len() as u64),
                            Err("save_big") => {
                                refused.insert(sha.into());
                                lock(&self.offsite).refused.insert(sha.into());
                                self.note_big(&slip.id, path, size);
                                continue 'backups;
                            }
                            Err(problem) => return Err(problem),
                        },
                    };
                    step.bytes += bytes.len() as u64;
                    step.entries.insert(at, entry);
                }
                let owner = Named {
                    key: scope.clone(),
                    name: owners.get(&scope).cloned().unwrap_or_default(),
                };
                let named = Named {
                    key: record.key.clone(),
                    name: record.game.clone(),
                };
                for (path, named) in [
                    (format!("games/{scope}/owner.json"), owner),
                    (place(&scope, &game, "game.json"), named),
                ] {
                    if !shelf.names.contains_key(&path) && !named.name.is_empty() {
                        step.entries.insert(path, Entry::Text(text(&named)?));
                    }
                }
            }
            let entry = match &note.record {
                Some(record) => text(record)?,
                None => text(&Gone {
                    parents: note.parents.clone(),
                })?,
            };
            step.entries
                .insert(place(&scope, &game, &slip.name()), Entry::Text(entry));
            if slip.gone {
                let old = Slip {
                    gone: false,
                    ..slip.clone()
                };
                let old = place(&scope, &game, &old.name());
                step.entries.insert(old, Entry::Remove);
            }
            step.notes.push((scope, game, note));
        }
        self.send_step(hub, shelf, live, beat, &mut step)?;
        Ok(problem)
    }
    fn note_big(&self, id: &str, path: &str, bytes: u64) {
        let big = SaveTooBig {
            path: path.into(),
            bytes,
        };
        lock(&self.offsite).big.insert(id.into(), big);
    }
    fn send_step(
        &self,
        hub: &GitHub,
        shelf: &mut Shelf,
        live: &Live,
        beat: &Arc<Beat>,
        step: &mut Step,
    ) -> SaveResult<()> {
        let step = std::mem::take(step);
        hub.commit(shelf, step.entries, &mut hear(beat))?;
        for (scope, game, note) in step.notes {
            let named = note.record.as_ref().map(|record| Named {
                key: record.key.clone(),
                name: record.game.clone(),
            });
            let mut cache = lock(&live.cache);
            let owner = cache.owners.entry(scope).or_default();
            let kept = owner.games.entry(game).or_default();
            kept.named = kept.named.take().or(named);
            if note.record.is_none() {
                kept.notes.remove(&note.id);
            }
            kept.notes.insert(known_name(&note), note);
        }
        self.hold_shelf(shelf, live, beat)?;
        self.news("", None);
        Ok(())
    }
}
fn text(value: &impl Serialize) -> SaveResult<String> {
    serde_json::to_string(value).map_err(|_| "save_record")
}
#[cfg(test)]
impl Service {
    pub(crate) fn busy_github(&self) -> bool {
        let offsite = lock(&self.offsite);
        offsite.running.is_some()
            || offsite.approving.is_some()
            || offsite.kicked
                && offsite.account.is_some()
                && !matches!(
                    offsite.state,
                    Some(SaveGithubState::Waiting | SaveGithubState::SignIn)
                )
    }
}
