//! One game under more than one name. A computer that had no list yet files a game under its own
//! name, another one under its Steam number. The records stay where they are; as soon as the list
//! says that both are one game, they are read as one history, on every computer that has the list.
use crate::{
    files,
    list::List,
    service::{lock, Service},
    state::game_slot,
};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Default)]
pub(crate) struct Kin {
    /// By profile and shelf: the name on it.
    names: HashMap<(String, String), String>,
    /// By profile and game: its shelves with their names.
    groups: HashMap<(String, String), BTreeMap<String, String>>,
}
/// The one name a game has as far as the list knows it. Copies that were told apart (`@`) and
/// games the list doesn't have stay what they are.
fn one_name(list: &List, key: &str) -> String {
    let entry = match key.split_once(':') {
        _ if key.contains('@') => None,
        Some(("steam", id)) => id.parse().ok().and_then(|id| list.by_steam(id)),
        Some(("name" | "title", name)) => list.by_name(name),
        _ => None,
    };
    match entry {
        Some(entry) => match entry.steam.first() {
            Some(id) => format!("steam:{id}"),
            None => format!("title:{}", crate::list::plain_name(&entry.name)),
        },
        None => key.into(),
    }
}

impl Service {
    pub(crate) fn one_name(&self, key: &str) -> String {
        one_name(&self.the_list(), key)
    }
    /// Another shelf of a profile, in any place.
    pub(crate) fn learn(&self, scope: &str, key: &str) {
        let shelf = files::digest(key.as_bytes());
        let mut kin = lock(&self.kin);
        let at = (scope.to_string(), shelf.clone());
        if kin.names.contains_key(&at) {
            return;
        }
        kin.names.insert(at, key.into());
        let group = (scope.into(), self.one_name(key));
        kin.groups
            .entry(group)
            .or_default()
            .insert(shelf, key.into());
    }
    pub(crate) fn learn_all(&self) {
        for scope in self.local.scopes().unwrap_or_default() {
            for (_, named) in self.local.games(&scope).unwrap_or_default() {
                self.learn(&scope, &named.key);
            }
        }
        let lives: Vec<_> = lock(&self.live).values().cloned().collect();
        for live in lives {
            for (scope, key) in live.keys() {
                self.learn(&scope, &key);
            }
        }
    }
    /// After a new list.
    pub(crate) fn sort_kin(&self) {
        let mut kin = lock(&self.kin);
        let list = self.the_list();
        let mut groups: HashMap<_, BTreeMap<_, _>> = HashMap::new();
        for ((scope, shelf), key) in &kin.names {
            groups
                .entry((scope.clone(), one_name(&list, key)))
                .or_default()
                .insert(shelf.clone(), key.clone());
        }
        kin.groups = groups;
    }
    /// The shelves to read for a game. Two copies of it in one library, both backed up before the
    /// list knew that they are one, have their own saves and go on with their own backups.
    pub(crate) fn shelves(&self, scope: &str, key: &str) -> BTreeMap<String, String> {
        let mut all = self.all_shelves(scope, key);
        if all.len() > 1 {
            let state = lock(&self.state);
            let person = state
                .people
                .iter()
                .find(|(id, _)| files::digest(id.as_bytes()) == scope);
            if let Some((id, person)) = person {
                let taken: HashSet<&str> = person
                    .games
                    .iter()
                    .filter_map(|game| state.games.get(&game_slot(id, &game.id)))
                    .filter_map(|game| game.key.as_deref())
                    .collect();
                all.retain(|_, name| name == key || !taken.contains(name.as_str()));
            }
        }
        all
    }
    /// All shelves of a game with their names, its own one always among them.
    pub(crate) fn all_shelves(&self, scope: &str, key: &str) -> BTreeMap<String, String> {
        let kin = lock(&self.kin);
        let group = (scope.to_string(), self.one_name(key));
        let mut all = kin.groups.get(&group).cloned().unwrap_or_default();
        all.insert(files::digest(key.as_bytes()), key.into());
        all
    }
}
