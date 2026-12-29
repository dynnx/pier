//! Which backup comes from which, over all computers.
use crate::vault::{Note, Record};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Default)]
pub struct History {
    pub notes: BTreeMap<String, Note>,
    /// Folders that have it; "" is this computer.
    pub places: HashMap<String, Vec<String>>,
}
#[derive(Debug, PartialEq)]
pub enum Others {
    None,
    /// The same saves, further along the line.
    Same(String),
    /// Goes on from what is here.
    Newer(String),
    /// Went another way.
    Apart(String),
}
impl History {
    pub fn add(&mut self, place: &str, notes: impl IntoIterator<Item = Note>) {
        for note in notes {
            self.places
                .entry(note.id.clone())
                .or_default()
                .push(place.into());
            match self.notes.get_mut(&note.id) {
                // Deleted in one place: deleted.
                Some(known) if note.record.is_none() => known.record = None,
                Some(_) => {}
                None => {
                    self.notes.insert(note.id.clone(), note);
                }
            }
        }
    }
    pub fn record(&self, id: &str) -> Option<&Record> {
        self.notes.get(id)?.record.as_ref()
    }
    pub fn line(&self, from: &str) -> HashSet<&str> {
        let mut seen = HashSet::new();
        let mut next = vec![from];
        while let Some(id) = next.pop() {
            if let Some((id, note)) = self.notes.get_key_value(id) {
                if seen.insert(id.as_str()) {
                    next.extend(note.parents.iter().map(String::as_str));
                }
            }
        }
        seen
    }
    /// Backups no other one goes on from, newest first. A deleted one is no follower: when it was
    /// the last of its line, the one before it is the last now.
    pub fn ends(&self) -> Vec<&Note> {
        let mut parents: HashSet<&str> = HashSet::new();
        let mut next: Vec<&str> = self
            .notes
            .values()
            .filter(|note| note.record.is_some())
            .flat_map(|note| note.parents.iter().map(String::as_str))
            .collect();
        while let Some(id) = next.pop() {
            if parents.insert(id) {
                let note = self.notes.get(id);
                next.extend(
                    note.iter()
                        .flat_map(|n| n.parents.iter().map(String::as_str)),
                );
            }
        }
        let mut ends: Vec<_> = self
            .notes
            .values()
            .filter(|note| note.record.is_some() && !parents.contains(note.id.as_str()))
            .collect();
        ends.sort_by_key(|note| std::cmp::Reverse((note.order, note.id.clone())));
        ends
    }
    /// Compares what other computers have with the saves here. Two backups of the same saves, made
    /// apart: every computer goes on from the one with the higher number.
    pub fn others(&self, head: Option<&str>, content: Option<&str>) -> Others {
        let line = head.map(|id| self.line(id)).unwrap_or_default();
        let own = head.and_then(|id| Some(self.record(id)?.content.as_str()));
        for note in self.ends() {
            if line.contains(note.id.as_str()) {
                continue;
            }
            let id = note.id.clone();
            let theirs = self.line(&id);
            // The same saves can have a backup of each computer, made before they knew each other.
            // Whoever had just these at some point goes on from them, whoever backed them up.
            let had = |line: &HashSet<&str>, other: &HashSet<&str>, content: &str| {
                let own = line.iter().filter(|id| !other.contains(*id));
                own.filter_map(|id| self.record(id))
                    .any(|record| record.content == content)
            };
            let on = head.is_none_or(|head| theirs.contains(head))
                || own.is_some_and(|own| had(&theirs, &line, own));
            if content.is_some() && note.record.as_ref().map(|r| r.content.as_str()) == content {
                if head.is_none_or(|head| theirs.contains(head) || on && id.as_str() > head) {
                    return Others::Same(id);
                }
                continue;
            }
            if let Some(record) = note.record.as_ref().filter(|_| !on) {
                if had(&line, &theirs, &record.content) {
                    continue;
                }
            }
            // Without a backup of its own, a computer with saves went its own way.
            return if on && (head.is_some() || content.is_none()) {
                Others::Newer(id)
            } else {
                Others::Apart(id)
            };
        }
        Others::None
    }
    /// For showing. Joins, which only tie two lines together, are left out.
    pub fn listed(&self) -> Vec<(&String, &Record)> {
        let mut all: Vec<_> = self
            .notes
            .iter()
            .filter_map(|(id, note)| Some((id, note.record.as_ref()?)))
            .filter(|(_, record)| record.kind != crate::api::SaveKind::Kept)
            .collect();
        all.sort_by_key(|(id, record)| std::cmp::Reverse((record.order, (*id).clone())));
        all
    }
}
/// The automatic backups that go with "Tidy up": all of 30 days stay, then one a day for a year,
/// then one a month.
pub fn tidy(history: &History, keep: &HashSet<String>, now: u64) -> Vec<String> {
    const DAY: u64 = 24 * 3600 * 1000;
    // December 2025, before this Pier: an older date is a clock that was wrong.
    const BORN: u64 = 1_764_547_200_000;
    let ends: HashSet<String> = history.ends().iter().map(|note| note.id.clone()).collect();
    let mut taken = HashSet::new();
    let mut go = Vec::new();
    for (id, record) in history.listed() {
        if record.created < BORN {
            continue;
        }
        // The order is later than the date when a clock went back.
        let at = record.created.max(record.order);
        let age = now.saturating_sub(at);
        let slot = match age / DAY {
            0..=30 => continue,
            31..=365 => (0, at / DAY),
            _ => (1, at / (30 * DAY)),
        };
        let first = taken.insert((record.device.id.clone(), slot));
        let own = record.kind == crate::api::SaveKind::Manual || !record.label.is_empty();
        if !first && !own && !keep.contains(id) && !ends.contains(id) {
            go.push(id.clone());
        }
    }
    go
}
