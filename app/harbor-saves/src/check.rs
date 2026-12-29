//! "Check": every backup of a game, everywhere it is said to be. What is broken in one place is
//! put right from another.
use crate::{
    api::*,
    files::{self, SaveResult},
    github,
    restore::parts,
    service::{Op, Service},
    sync::Beat,
    vault::{Record, Vault},
};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    sync::{atomic::Ordering, Arc},
};

type Records = Arc<HashMap<String, Record>>;
/// Contents with their sizes.
type Parts = BTreeMap<String, u64>;

/// The records in one folder. Read again and not from memory: a record is read once and would
/// never be missed. Gives how many were put right, and the ones nobody knows any more.
fn records(
    vault: &Vault,
    here: bool,
    scope: &str,
    all: &Records,
    beat: &Beat,
) -> SaveResult<(u32, Lost)> {
    let shelves: BTreeSet<String> = all.values().map(shelf).collect();
    let (mut mended, mut lost) = (0, Vec::new());
    for shelf in shelves {
        for slip in vault.slips(scope, &shelf)? {
            files::canceled(&beat.stop)?;
            beat.beat(0);
            match vault.note(scope, &shelf, &slip) {
                Ok(_) => continue,
                // Another computer may have gone away; here it is this one file.
                Err("save_read") if !here => return Err("save_read"),
                Err(_) if slip.gone => continue,
                Err(_) => {}
            }
            let good = all.get(&slip.id).filter(|record| {
                // A newer Pier may have written more than this one can write.
                serde_json::to_vec(record).is_ok_and(|bytes| files::digest(&bytes) == slip.id)
            });
            match good {
                Some(record) => {
                    vault.write(scope, record)?;
                    mended += 1;
                }
                None => lost.push(slip.id),
            }
        }
    }
    Ok((mended, lost))
}
type Lost = Vec<String>;
fn shelf(record: &Record) -> String {
    files::digest(record.key.as_bytes())
}

impl Service {
    pub fn check(
        self: &Arc<Self>,
        profile: &SaveProfile,
        target: &SaveTarget,
        operation: &str,
    ) -> SaveResult<SaveCheck> {
        let target = self.target(profile, target)?;
        let scope = target.scope.clone();
        let mut op = Op::new(self, operation, &target.game.id);
        let (history, _) = self.read_foreign(&target.scope, &target.key);
        let _gate = self.gate();
        let shown: HashSet<String> = history.listed().iter().map(|one| one.0.clone()).collect();
        let all: Records = Arc::new(
            history
                .notes
                .iter()
                .filter_map(|(id, note)| Some((id.clone(), note.record.clone()?)))
                .collect(),
        );
        let quiet = Beat::new();
        let (mut mended, lost) = records(&self.local, true, &scope, &all, &quiet)?;
        let mut damaged: BTreeSet<String> = lost.into_iter().collect();
        let mut unsure: BTreeSet<String> = BTreeSet::new();

        // What has to be in which place.
        let mut needs: BTreeMap<String, Parts> = BTreeMap::new();
        let mut lists: HashMap<String, Vec<u8>> = HashMap::new();
        let mut backups = Vec::new();
        for (id, record) in all.iter() {
            files::canceled(&op.cancel)?;
            let tree = match self.tree_of(record, &op) {
                Ok(tree) => tree,
                Err("save_canceled") => return Err("save_canceled"),
                Err("save_away") => {
                    unsure.extend(
                        history.places[id]
                            .iter()
                            .filter(|id| !id.is_empty())
                            .cloned(),
                    );
                    continue;
                }
                Err(_) => {
                    damaged.insert(id.clone());
                    continue;
                }
            };
            let mut wanted: Parts = parts(&tree).into_iter().collect();
            let list = serde_json::to_vec(&tree).map_err(|_| "save_record")?;
            if files::digest(&list) == record.tree {
                wanted.insert(record.tree.clone(), list.len() as u64);
                lists.insert(record.tree.clone(), list);
            }
            for place in &history.places[id] {
                needs
                    .entry(place.clone())
                    .or_default()
                    .extend(wanted.iter().map(|(sha, bytes)| (sha.clone(), *bytes)));
            }
            backups.push((id.clone(), wanted));
        }

        // This computer first: the other places are mended from here.
        let every: Parts = backups.iter().flat_map(|one| one.1.clone()).collect();
        let own = needs.remove("").unwrap_or_default();
        op.begin(SavePhase::Checking, every.len(), every.values().sum());
        let mut good: HashSet<String> = HashSet::new();
        let mut broken = Vec::new();
        for (sha, bytes) in &every {
            files::canceled(&op.cancel)?;
            if self.sound(sha, *bytes, &mut op)? {
                good.insert(sha.clone());
            } else if own.contains_key(sha) {
                broken.push((sha.clone(), *bytes));
            }
            op.files += 1;
        }
        let back = self.bring(broken, &lists, &mut op)?;
        mended += back.len() as u32;
        good.extend(back);

        // Then the folders, twice: what is broken in one may come from the other.
        let mut elsewhere: HashSet<String> = HashSet::new();
        let mut holes: BTreeMap<String, Parts> = BTreeMap::new();
        for site in self.sites() {
            let Some(list) = needs.remove(&site.0.id) else {
                continue;
            };
            let (scope, all) = (scope.clone(), all.clone());
            let (local, ours, live) = (self.local.clone(), good.clone(), site.1.clone());
            op.begin(SavePhase::Checking, list.len(), list.values().sum());
            let work = move |vault: Vault, beat: &Arc<Beat>| {
                let (mut mended, lost) = records(&vault, false, &scope, &all, beat)?;
                let (mut fine, mut holes) = (Vec::new(), Parts::new());
                for (sha, bytes) in list {
                    files::canceled(&beat.stop)?;
                    beat.beat(0);
                    if vault.good(&sha, bytes, &beat.stop, &mut |more| beat.beat(more))? {
                        fine.push(sha);
                    } else if ours.contains(&sha) {
                        let from = local.file(&sha)?;
                        vault.put(&from, bytes, &sha, &beat.stop, &mut |_| beat.beat(0))?;
                        mended += 1;
                    } else {
                        live.doubt(&sha);
                        holes.insert(sha, bytes);
                    }
                    beat.files.fetch_add(1, Ordering::Relaxed);
                }
                Ok((mended, lost, fine, holes))
            };
            match self.ask_site(&site, &mut op, work)? {
                Some((more, lost, fine, open)) => {
                    mended += more;
                    damaged.extend(lost);
                    elsewhere.extend(fine);
                    if !open.is_empty() {
                        holes.insert(site.0.id.clone(), open);
                    }
                }
                None => {
                    unsure.insert(site.0.id.clone());
                }
            }
        }
        // GitHub keeps no broken contents, but some may be gone.
        if let Some(list) = needs.remove(crate::offsite::ID) {
            let work = move |_: &github::GitHub, shelf: &github::Shelf, _: github::Beat| {
                let (mut fine, mut open) = (Vec::new(), Parts::new());
                for (sha, bytes) in list {
                    match shelf.names.get(&github::contents(&sha)?) {
                        Some(one) if one.1 == bytes => fine.push(sha),
                        _ => {
                            open.insert(sha, bytes);
                        }
                    }
                }
                Ok((fine, open))
            };
            match self.ask_github(&op.cancel, work, |_| {}) {
                Some(Ok((fine, open))) => {
                    elsewhere.extend(fine);
                    if !open.is_empty() {
                        holes.insert(crate::offsite::ID.into(), open);
                    }
                }
                Some(Err("save_canceled")) => return Err("save_canceled"),
                _ => {
                    unsure.insert(crate::offsite::ID.into());
                }
            }
        }
        // Places that were not asked, such as one that was removed a moment ago.
        unsure.extend(needs.into_keys());
        if !holes.is_empty() {
            let open: Parts = holes
                .values()
                .flatten()
                .map(|(a, b)| (a.clone(), *b))
                .collect();
            let lend = open
                .into_iter()
                .filter(|(sha, _)| elsewhere.contains(sha) && !good.contains(sha))
                .collect();
            good.extend(self.bring(lend, &lists, &mut op)?);
            for site in self.sites() {
                let Some(mut list) = holes.remove(&site.0.id) else {
                    continue;
                };
                list.retain(|sha, _| good.contains(sha));
                let local = self.local.clone();
                let work = move |vault: Vault, beat: &Arc<Beat>| {
                    for (sha, bytes) in &list {
                        let from = local.file(sha)?;
                        vault.put(&from, *bytes, sha, &beat.stop, &mut |_| beat.beat(0))?;
                    }
                    Ok(list.len() as u32)
                };
                match self.ask_site(&site, &mut op, work)? {
                    Some(more) => mended += more,
                    None => {
                        unsure.insert(site.0.id.clone());
                    }
                }
            }
            if let Some(mut list) = holes.remove(crate::offsite::ID) {
                list.retain(|sha, _| good.contains(sha));
                if !list.is_empty() {
                    // The next visit brings them; until then it isn't whole there.
                    unsure.insert(crate::offsite::ID.into());
                    self.fill_holes(list.into_keys());
                }
            }
        }
        good.extend(elsewhere);
        for (id, wanted) in &backups {
            // Not damaged as long as a place that did not answer may have it.
            let maybe = history.places[id]
                .iter()
                .any(|place| unsure.contains(place));
            if !maybe && wanted.keys().any(|sha| !good.contains(sha)) {
                damaged.insert(id.clone());
            }
        }
        // Joins are not shown, and their contents are those of the one next to them.
        damaged.retain(|id| shown.contains(id) || !all.contains_key(id));
        let unknown = damaged.iter().filter(|id| !shown.contains(*id)).count();
        Ok(SaveCheck {
            backups: (shown.len() + unknown) as u32,
            damaged: damaged.into_iter().collect(),
            mended,
            unchecked: unsure.into_iter().collect(),
        })
    }
    /// Reads contents on this computer.
    fn sound(&self, sha: &str, bytes: u64, op: &mut Op) -> SaveResult<bool> {
        let cancel = op.cancel.clone();
        let read = self.local.good(sha, bytes, &cancel, &mut |more| {
            op.bytes += more;
            op.tell();
        });
        match read {
            Err("save_canceled") => Err("save_canceled"),
            other => Ok(other.unwrap_or(false)),
        }
    }
    /// Gets contents that are missing or broken here from the other places. Gives the ones that
    /// are good now.
    fn bring(
        self: &Arc<Self>,
        mut wanted: Vec<(String, u64)>,
        lists: &HashMap<String, Vec<u8>>,
        op: &mut Op,
    ) -> SaveResult<Vec<String>> {
        let mut back = Vec::new();
        wanted.retain(|(sha, _)| {
            let own = lists.get(sha);
            let done = own.is_some_and(|list| self.local.add_bytes(list).is_ok());
            if done {
                back.push(sha.clone());
            }
            !done
        });
        if wanted.is_empty() {
            return Ok(back);
        }
        if let Err("save_canceled") = self.fetch(wanted.clone(), true, op) {
            return Err("save_canceled");
        }
        for (sha, bytes) in wanted {
            if self.sound(&sha, bytes, op)? {
                back.push(sha);
            }
        }
        Ok(back)
    }
    /// None when the folder did not answer.
    fn ask_site<T: Send + 'static>(
        &self,
        site: &(crate::state::Place, Arc<crate::sync::Live>),
        op: &mut Op,
        work: impl FnOnce(Vault, &Arc<Beat>) -> SaveResult<T> + Send + 'static,
    ) -> SaveResult<Option<T>> {
        let cancel = op.cancel.clone();
        let answer = self.ask(site, &cancel, work, |beat| {
            op.bytes = beat.bytes.load(Ordering::Relaxed);
            op.files = beat.files.load(Ordering::Relaxed) as u32;
            op.tell();
        });
        match answer {
            Ok(answer) => Ok(Some(answer)),
            Err("save_canceled") => Err("save_canceled"),
            Err(_) => Ok(None),
        }
    }
}
