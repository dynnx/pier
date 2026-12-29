//! What Pier remembers on this computer. The backups themselves don't need it: without this file
//! they can still be listed and restored.
use crate::{
    api::{SaveGame, SaveSettings},
    files::{self, SaveResult},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize)]
pub struct Place {
    /// The number in that folder's pier-saves.json.
    pub id: String,
    pub path: String,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Person {
    pub name: String,
    pub child: bool,
    pub games: Vec<SaveGame>,
}
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GameState {
    /// The game in the backups. Set with the first backup and kept.
    pub key: Option<String>,
    pub custom: Vec<PathBuf>,
    pub off: bool,
    pub dismissed: bool,
    /// The backup this computer's saves come from.
    pub head: Option<String>,
    /// The folders these saves were in. Which copy of a game this is stays known while they are
    /// away.
    pub folders: Vec<String>,
    /// The last backup made of this copy and its contents: the same ones are never backed up
    /// again, whatever the history says.
    pub made: Option<(String, String)>,
    /// Sizes and dates of the saves at that moment.
    pub seen: Option<String>,
    pub undo: Option<String>,
    pub problem: Option<String>,
    /// An interrupted restore left old and new files side by side. Nothing is backed up from here
    /// until they are whole again or the person decided.
    pub mixed: bool,
    /// Saves nobody can tell whose they are.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unsure: Option<Unsure>,
}
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Unsure {
    /// Sizes and dates of the saves at that moment.
    pub stamp: String,
    /// When their copy was made that nobody owns.
    pub copied_at: Option<u64>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct State {
    /// A program that knows only older ones leaves everything alone.
    pub format: u32,
    pub device: String,
    pub settings: SaveSettings,
    pub places: Vec<Place>,
    pub people: BTreeMap<String, Person>,
    /// The profile that is open. Games started outside Pier are backed up for it.
    pub active: Option<String>,
    /// By `<profile>\n<game id>`.
    pub games: HashMap<String, GameState>,
    /// When the file was damaged and an older copy of it was taken.
    pub mended: Option<u64>,
}
const FORMAT: u32 = 1;
#[derive(Deserialize)]
struct Format {
    #[serde(default)]
    format: u32,
}
impl Default for State {
    fn default() -> Self {
        Self {
            format: FORMAT,
            mended: None,
            device: uuid::Uuid::new_v4().to_string(),
            settings: SaveSettings {
                automatic: true,
                tidy: false,
            },
            places: Vec::new(),
            people: BTreeMap::new(),
            active: None,
            games: HashMap::new(),
        }
    }
}
impl State {
    /// "save_newer" from a newer program, "save_record" when it is damaged.
    pub fn read(path: &Path) -> SaveResult<Self> {
        let bytes = files::read_small(path, 256 * 1024 * 1024)?;
        let format: Format = serde_json::from_slice(&bytes).map_err(|_| "save_record")?;
        if format.format > FORMAT {
            return Err("save_newer");
        }
        serde_json::from_slice(&bytes).map_err(|_| "save_record")
    }
    /// For a damaged file: the last good copy, if there is one. The broken one is kept for a look.
    pub fn rescue(path: &Path, now: u64) -> SaveResult<Option<Self>> {
        let _ = std::fs::rename(path, path.with_extension("broken.json"));
        match Self::read(&path.with_extension("last.json")) {
            Ok(state) => Ok(Some(Self {
                mended: Some(now),
                ..state
            })),
            Err("save_newer") => Err("save_newer"),
            Err(_) => Ok(None),
        }
    }
    /// At the start.
    pub fn load(path: &Path, now: u64) -> SaveResult<Self> {
        let last = path.with_extension("last.json");
        match Self::read(path) {
            Err("save_newer") => return Err("save_newer"),
            Err(_) if path.exists() || last.exists() => {}
            other => return Ok(other.unwrap_or_default()),
        }
        Ok(Self::rescue(path, now)?.unwrap_or_else(|| Self {
            mended: Some(now),
            ..Self::default()
        }))
    }
    pub fn save(&self, path: &Path) -> SaveResult<()> {
        let bytes = serde_json::to_vec(self).map_err(|_| "save_record")?;
        // The one before stays beside it.
        let last = path.with_extension("last.json");
        let temp = path.with_extension("last.tmp");
        let _ = std::fs::remove_file(&temp);
        if std::fs::hard_link(path, &temp).is_ok() || std::fs::copy(path, &temp).is_ok() {
            let _ = std::fs::rename(&temp, &last);
        }
        let _ = std::fs::remove_file(&temp);
        files::write_small(path, &bytes)
    }
}
pub fn game_slot(profile: &str, game: &str) -> String {
    format!("{profile}\n{game}")
}
