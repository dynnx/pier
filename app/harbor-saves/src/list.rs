//! The Ludusavi list of save places (data from PCGamingWiki). Pier fetches it itself and keeps
//! only what it needs. It is somebody else's data: it only ever says where to look.
use crate::files::{self, SaveResult};
use crate::places::Os;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::Path};
use yaml_rust2::{
    parser::{Event, MarkedEventReceiver, Parser},
    scanner::Marker,
};

pub const URL: &str =
    "https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/refs/heads/data/data/manifest.yaml";
/// The list is 18 MB now.
pub const MAX_DOWNLOAD: u64 = 96 * 1024 * 1024;
const VERSION: u32 = 1;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Spot {
    /// `<winAppData>/StardewValley/Saves`
    pub at: String,
    /// Systems it is known on; empty for all.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub os: Vec<String>,
}
impl Spot {
    pub fn on(&self, os: Os) -> bool {
        let name = match os {
            Os::Windows => "windows",
            Os::Mac => "mac",
            Os::Linux => "linux",
        };
        self.os.is_empty() || self.os.iter().any(|one| one == name)
    }
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub name: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steam: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dirs: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spots: Vec<Spot>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub registry: Vec<String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Stored {
    version: u32,
    etag: String,
    checked_at: u64,
    entries: Vec<Entry>,
    alias: Vec<(String, String)>,
}
#[derive(Default)]
pub struct List {
    pub etag: String,
    pub checked_at: u64,
    pub entries: Vec<Entry>,
    steam: HashMap<u32, usize>,
    names: HashMap<String, Vec<usize>>,
}

/// Letters and digits only: "Ori™ & the Blind-Forest" and "ori the blind forest" are the same.
pub fn plain_name(name: &str) -> String {
    name.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

impl List {
    pub fn load(path: &Path) -> Self {
        files::read_small(path, MAX_DOWNLOAD)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Stored>(&bytes).ok())
            .filter(|stored| stored.version == VERSION)
            .map(Self::index)
            .unwrap_or_default()
    }
    /// The server says nothing changed.
    pub fn unchanged(path: &Path, now: u64) -> SaveResult<Self> {
        let bytes = files::read_small(path, MAX_DOWNLOAD)?;
        let mut stored: Stored = serde_json::from_slice(&bytes).map_err(|_| "save_list")?;
        stored.checked_at = now;
        files::write_small(path, &serde_json::to_vec(&stored).map_err(|_| "save_list")?)?;
        Ok(Self::index(stored))
    }
    /// Reads a fresh download and keeps it. A broken one changes nothing.
    pub fn accept(path: &Path, yaml: &str, etag: &str, now: u64) -> SaveResult<Self> {
        let (entries, alias) = parse(yaml)?;
        // A login page or half a file must not replace a good list.
        let known = Self::load(path).entries.len();
        if entries.is_empty() || entries.len() < known / 2 {
            return Err("save_list");
        }
        let stored = Stored {
            version: VERSION,
            etag: etag.chars().take(200).collect(),
            checked_at: now,
            entries,
            alias,
        };
        let bytes = serde_json::to_vec(&stored).map_err(|_| "save_list")?;
        files::write_small(path, &bytes)?;
        Ok(Self::index(stored))
    }
    fn index(stored: Stored) -> Self {
        let mut list = Self {
            etag: stored.etag,
            checked_at: stored.checked_at,
            entries: stored.entries,
            ..Self::default()
        };
        for (at, entry) in list.entries.iter().enumerate() {
            for id in &entry.steam {
                list.steam.entry(*id).or_insert(at);
            }
            let name = plain_name(&entry.name);
            if !name.is_empty() {
                list.names.entry(name).or_default().push(at);
            }
        }
        for (name, of) in stored.alias {
            let name = plain_name(&name);
            let Some(found) = list.names.get(&plain_name(&of)).cloned() else {
                continue;
            };
            if !name.is_empty() {
                list.names.entry(name).or_insert(found);
            }
        }
        list
    }
    pub fn by_steam(&self, id: u32) -> Option<&Entry> {
        self.steam.get(&id).map(|at| &self.entries[*at])
    }
    /// The one game with this name. None when two share it.
    pub fn by_name(&self, name: &str) -> Option<&Entry> {
        match self.names.get(&plain_name(name)).map(Vec::as_slice) {
            Some([one]) => Some(&self.entries[*one]),
            _ => None,
        }
    }
}

#[derive(Default)]
struct Reader {
    path: Vec<Level>,
    entry: Entry,
    alias: Option<String>,
    spot: Spot,
    tags: Vec<String>,
    /// A spot for every system, whatever its other conditions say.
    anywhere: bool,
    entries: Vec<Entry>,
    aliases: Vec<(String, String)>,
    bad: bool,
}
enum Level {
    /// The key whose value is being read, if any.
    Map(Option<String>),
    List,
}
impl Reader {
    fn keys(&self) -> Vec<&str> {
        self.path
            .iter()
            .filter_map(|level| match level {
                Level::Map(key) => key.as_deref(),
                Level::List => None,
            })
            .collect()
    }
    fn close(&mut self) {
        // The value of a key is over.
        let keys = self.keys();
        match keys.as_slice() {
            [_] => {
                let entry = std::mem::take(&mut self.entry);
                let name = entry.name.clone();
                if let Some(of) = self.alias.take() {
                    self.aliases.push((name, of));
                } else if !entry.spots.is_empty() || !entry.registry.is_empty() {
                    self.entries.push(entry);
                }
            }
            [_, "files", _] => {
                let mut spot = std::mem::take(&mut self.spot);
                let tags = std::mem::take(&mut self.tags);
                if std::mem::take(&mut self.anywhere) {
                    spot.os.clear();
                }
                let saves = tags.is_empty() || tags.iter().any(|tag| tag == "save");
                if saves && usable(&spot.at) && self.entry.spots.len() < 200 {
                    self.entry.spots.push(spot);
                }
            }
            [_, "registry", key] => {
                let key = key.to_string();
                let tags = std::mem::take(&mut self.tags);
                if (tags.is_empty() || tags.iter().any(|tag| tag == "save"))
                    && self.entry.registry.len() < 20
                {
                    self.entry.registry.push(key);
                }
            }
            _ => {}
        }
        if let Some(Level::Map(key)) = self.path.last_mut() {
            *key = None;
        }
    }
    fn scalar(&mut self, value: String) {
        if value.len() > 4096 {
            self.bad = true;
            return;
        }
        if let Some(Level::Map(key @ None)) = self.path.last_mut() {
            *key = Some(value.clone());
            match self.keys().as_slice() {
                [name] => {
                    self.entry = Entry {
                        name: name.to_string(),
                        ..Entry::default()
                    };
                    self.alias = None;
                }
                [_, "files", _] => {
                    self.spot = Spot {
                        at: value.replace('\\', "/"),
                        os: Vec::new(),
                    };
                    self.tags.clear();
                    self.anywhere = false;
                }
                [_, "registry", _] => self.tags.clear(),
                [_, "installDir", _] => self.entry.dirs.push(value),
                _ => {}
            }
            return;
        }
        match self.keys().as_slice() {
            [_, "files", _, "tags"] | [_, "registry", _, "tags"] => self.tags.push(value),
            [_, "files", _, "when", "os"] => self.spot.os.push(value),
            [_, "steam", "id"] => {
                if let Ok(id) = value.parse() {
                    self.entry.steam.insert(0, id);
                }
            }
            [_, "id", "steamExtra"] => self.entry.steam.extend(value.parse::<u32>()),
            [_, "alias"] => self.alias = Some(value),
            _ => {}
        }
        if matches!(self.path.last(), Some(Level::Map(_))) {
            self.close();
        }
    }
    /// One condition of `when` without a system holds everywhere.
    fn condition_without_os(&mut self, before: usize) {
        if matches!(self.keys().as_slice(), [_, "files", _, "when"]) && self.spot.os.len() == before
        {
            self.anywhere = true;
        }
    }
}
struct Receiver {
    reader: Reader,
    conditions: usize,
}
impl MarkedEventReceiver for Receiver {
    fn on_event(&mut self, event: Event, _: Marker) {
        let reader = &mut self.reader;
        if reader.bad || reader.path.len() > 32 {
            reader.bad = true;
            return;
        }
        match event {
            Event::MappingStart(..) => {
                // A map can't be a key here.
                self.conditions = reader.spot.os.len();
                reader.path.push(Level::Map(None));
            }
            Event::MappingEnd => {
                reader.path.pop();
                reader.condition_without_os(self.conditions);
                if matches!(reader.path.last(), Some(Level::Map(_))) {
                    reader.close();
                }
            }
            Event::SequenceStart(..) => reader.path.push(Level::List),
            Event::SequenceEnd => {
                reader.path.pop();
                if matches!(reader.path.last(), Some(Level::Map(_))) {
                    reader.close();
                }
            }
            Event::Scalar(value, ..) => reader.scalar(value),
            // The list never uses these, and they can make a small file endless.
            Event::Alias(_) => reader.bad = true,
            _ => {}
        }
    }
}
fn usable(at: &str) -> bool {
    at.starts_with('<')
        && at.len() < 1000
        && !at.contains(['\0', ':', '\n'])
        && at
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}
type Parsed = (Vec<Entry>, Vec<(String, String)>);
fn parse(yaml: &str) -> SaveResult<Parsed> {
    let mut receiver = Receiver {
        reader: Reader::default(),
        conditions: 0,
    };
    Parser::new_from_str(yaml)
        .load(&mut receiver, false)
        .map_err(|_| "save_list")?;
    let reader = receiver.reader;
    if reader.bad {
        return Err("save_list");
    }
    Ok((reader.entries, reader.aliases))
}

#[cfg(test)]
mod tests {
    use super::*;
    const SAMPLE: &str = r#"---
"!Odd: Name!":
  files:
    "<winLocalAppData>/odd/*.sav":
      tags:
        - save
      when:
        - os: windows
          store: steam
        - os: linux
    "<winLocalAppData>/odd/settings.ini":
      tags:
        - config
    "<home>/both":
      when:
        - store: gog
        - os: mac
    "../escape":
      tags:
        - save
  id:
    steamExtra:
      - 11
      - 12
  installDir:
    OddDir: {}
  registry:
    HKEY_CURRENT_USER/Software/Odd:
      tags:
        - config
        - save
  steam:
    id: 10
Old Odd:
  alias: "!Odd: Name!"
No Saves:
  steam:
    id: 99
"#;
    #[test]
    fn keeps_saves_and_leaves_settings_and_escapes_out() {
        let (entries, alias) = parse(SAMPLE).unwrap();
        assert_eq!(entries.len(), 1);
        let one = &entries[0];
        assert_eq!(one.name, "!Odd: Name!");
        assert_eq!(one.steam, [10, 11, 12]);
        assert_eq!(one.dirs, ["OddDir"]);
        assert_eq!(one.registry, ["HKEY_CURRENT_USER/Software/Odd"]);
        assert_eq!(one.spots.len(), 2);
        assert_eq!(one.spots[0].at, "<winLocalAppData>/odd/*.sav");
        assert_eq!(one.spots[0].os, ["windows", "linux"]);
        assert!(one.spots[1].os.is_empty());
        let list = List::index(Stored {
            entries,
            alias,
            ..Stored::default()
        });
        assert_eq!(list.by_name("Old odd").unwrap().steam[0], 10);
        assert!(list.by_steam(12).is_some() && list.by_steam(99).is_none());
    }
    #[test]
    fn a_bad_download_keeps_the_old_list() {
        let path = std::env::temp_dir().join(format!("pier-list-{}.json", uuid::Uuid::new_v4()));
        List::accept(&path, SAMPLE, "\"a\"", 5).unwrap();
        for bad in ["<html>", "", "a: [", "a: &x {b: *x}"] {
            assert!(List::accept(&path, bad, "\"b\"", 6).is_err(), "{bad}");
        }
        let list = List::load(&path);
        assert_eq!((list.etag.as_str(), list.entries.len()), ("\"a\"", 1));
        std::fs::remove_file(path).unwrap();
    }
    /// The real list, when it is at hand: PIER_SAVE_LIST=/path/manifest.yaml
    #[test]
    fn reads_the_real_list() {
        let Some(path) = std::env::var_os("PIER_SAVE_LIST") else {
            return;
        };
        let start = std::time::Instant::now();
        let (entries, alias) = parse(&std::fs::read_to_string(path).unwrap()).unwrap();
        let bytes = serde_json::to_vec(&entries).unwrap().len();
        println!(
            "{} games, {} other names, {bytes} bytes, {:?}",
            entries.len(),
            alias.len(),
            start.elapsed()
        );
        let list = List::index(Stored {
            entries,
            alias,
            ..Stored::default()
        });
        println!("{:?}", list.by_steam(413150));
        println!(
            "{:?} {:?}",
            list.by_name("Terraria"),
            list.by_name("Factorio")
        );
        println!(
            "{:?}",
            list.by_name("Minecraft: Java Edition")
                .or(list.by_name("Minecraft"))
        );
        assert!(list.entries.len() > 15_000);
    }
}
