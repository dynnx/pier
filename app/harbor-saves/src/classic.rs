//! Reads the hand-made backups of Pier 1.6 and older ("Harbor game saves"). Never writes there:
//! an older Pier on another computer may still use them.
use crate::{
    api::{SaveDevice, SaveKind},
    files::{self, SaveResult},
    vault::{Record, RootMeta, Tree, TreeDir, TreeFile},
};
use serde::Deserialize;
use std::path::{Path, PathBuf};

const FOLDER: &str = "Harbor game saves";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OldFile {
    path: String,
    bytes: u64,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Old {
    version: u8,
    id: String,
    profile_scope: String,
    game_id: String,
    game_name: String,
    label: String,
    created_at: u64,
    source_path: String,
    kind: String,
    files: Vec<OldFile>,
    #[serde(default)]
    directories: Vec<String>,
    bytes: u64,
}
pub struct Classic {
    pub id: String,
    pub record: Record,
    pub tree: Tree,
    pub folder: PathBuf,
}
fn shelf(vault: &str, scope: &str, game: &str) -> Option<PathBuf> {
    if vault.is_empty() {
        return None;
    }
    let mut path = PathBuf::from(vault);
    for part in [FOLDER, scope, &files::digest(game.as_bytes())] {
        path = files::folder(&path.join(part)).ok()?;
    }
    Some(path)
}
/// All of them, and how many can't be read.
pub fn list(vault: &str, scope: &str, game: &str) -> (Vec<Classic>, u32) {
    let (mut found, mut damaged) = (Vec::new(), 0);
    let Some(shelf) = shelf(vault, scope, game) else {
        return (found, 0);
    };
    for entry in std::fs::read_dir(shelf).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if uuid::Uuid::parse_str(&name).is_err() {
            continue;
        }
        match read(&entry.path(), &name, scope, game) {
            Ok(one) => found.push(one),
            Err(_) => damaged += 1,
        }
    }
    (found, damaged)
}
pub fn one(vault: &str, scope: &str, game: &str, id: &str) -> SaveResult<Classic> {
    uuid::Uuid::parse_str(id).map_err(|_| "save_record")?;
    let shelf = shelf(vault, scope, game).ok_or("save_folder")?;
    read(&shelf.join(id), id, scope, game)
}
fn read(folder: &Path, id: &str, scope: &str, game: &str) -> SaveResult<Classic> {
    let folder = files::folder(folder)?;
    let bytes = files::read_small(&folder.join("manifest.json"), 16 * 1024 * 1024)?;
    let old: Old = serde_json::from_slice(&bytes).map_err(|_| "save_record")?;
    if old.version != 1
        || old.id != id
        || old.profile_scope != scope
        || old.game_id != game
        || old.files.iter().any(|file| {
            files::relative(&file.path).is_err() || !files::is_digest(&file.sha256.to_lowercase())
        })
        || old
            .directories
            .iter()
            .any(|dir| files::relative(dir).is_err())
        || old
            .files
            .iter()
            .map(|file| file.bytes as u128)
            .sum::<u128>()
            != old.bytes as u128
    {
        return Err("save_record");
    }
    // Made on Windows or not, by the look of the path it came from.
    let os = if old.source_path.starts_with('/') {
        crate::places::Os::here().name()
    } else {
        "windows"
    };
    let content = folder.join("files");
    let tree = Tree {
        files: old
            .files
            .into_iter()
            .map(|file| TreeFile {
                root: 0,
                modified: files::see(&content.join(&file.path), "")
                    .ok()
                    .flatten()
                    .map_or(0, |seen| seen.modified),
                path: file.path,
                bytes: file.bytes,
                sha: file.sha256.to_lowercase(),
            })
            .collect(),
        dirs: old
            .directories
            .into_iter()
            .map(|path| TreeDir { root: 0, path })
            .collect(),
    };
    let roots = vec![RootMeta {
        token: "<classic>".into(),
        original: files::shown(Path::new(&old.source_path)),
        pattern: Vec::new(),
        user: None,
    }];
    let list = serde_json::to_vec(&tree).map_err(|_| "save_record")?;
    Ok(Classic {
        id: id.into(),
        record: Record {
            version: 1,
            key: game.into(),
            game: old.game_name,
            label: old.label,
            kind: if old.kind == "beforeRestore" {
                SaveKind::BeforeRestore
            } else {
                SaveKind::Manual
            },
            created: old.created_at,
            order: old.created_at,
            parents: Vec::new(),
            device: SaveDevice {
                id: String::new(),
                name: String::new(),
                os: os.into(),
            },
            os: os.into(),
            tree: files::digest(&list),
            content: tree.content(),
            files: tree.files.len() as u32,
            bytes: old.bytes,
            roots,
        },
        tree,
        folder: content,
    })
}
