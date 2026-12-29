//! What the window and the save engine say to each other.
//!
//! `src/lib/generated/games-saves-ipc.ts` is made from this file by the crate's own tests:
//! `HARBOR_WRITE_BINDINGS=1 cargo test --manifest-path harbor-saves/Cargo.toml bindings`.
use serde::{Deserialize, Serialize};

macro_rules! wire {
    ($($(#[$meta:meta])* $kind:ident $name:ident $body:tt)*) => {$(
        $(#[$meta])*
        #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
        #[serde(rename_all = "camelCase")]
        #[cfg_attr(test, derive(ts_rs::TS))]
        pub $kind $name $body
    )*};
}

wire! {
/// Who asks. A child can back up and go back in its own games, but not change where backups
/// go, delete them, or look at somebody else's.
struct SaveProfile {
    pub id: String,
    pub name: String,
    pub child: bool,
}
/// A game of the library, with what helps to find its saves.
struct SaveGame {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub steam_id: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub executable: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub install_path: Option<String>,
    /// The Wine or Proton folder of a Windows game on a Mac or Linux.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub prefix: Option<String>,
    /// A console game: the file that is played and its RetroAchievements system number.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub rom_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub rom_system: Option<u32>,
}
/// One game in the backups. `game_id` for a game of this library, or `key` (and `owner`) from
/// `SaveElsewhere` for one that is only in the backup folder.
struct SaveTarget {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub game_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub key: Option<String>,
    /// Backups of another profile. Refused for a child.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub owner: Option<String>,
}
struct SaveSettings {
    /// Back up when a game closes, and when saves changed without Pier. On from the start.
    pub automatic: bool,
    /// Thin out old automatic backups. Off from the start: everything is kept.
    pub tidy: bool,
}
enum SaveState {
    /// Not looked at yet.
    Searching,
    /// The place is known, the game has not saved anything there yet.
    NoSavesYet,
    /// The newest saves are backed up.
    Safe,
    /// There are newer saves than the last backup; one follows by itself.
    Changed,
    /// Pier is not sure which folder it is. `SaveGameStatus.suggestions` has the likely ones.
    Ask,
    /// Nothing found and nothing likely. The person can pick a folder.
    NotFound,
    /// The game keeps its saves in the Windows registry, which Pier doesn't copy.
    Registry,
    /// Another computer has saves that go on from these.
    NewerElsewhere,
    /// This computer and another one both have newer saves. The person decides.
    Conflict,
    /// Turned off for this game.
    Off,
    /// The last backup failed. `SaveGameStatus.problem` says why.
    Problem,
}
enum SaveFolderKind { List, Store, Custom, Pier, Rom }
struct SaveFolder {
    pub path: String,
    pub kind: SaveFolderKind,
    /// Only certain files in this folder are saves; the others are never touched.
    pub part: bool,
    pub exists: bool,
}
struct SaveSuggestion {
    pub path: String,
    pub files: u32,
    pub bytes: u64,
    pub changed_at: u64,
}
struct SaveDevice {
    pub id: String,
    pub name: String,
    /// `windows`, `macos` or `linux`.
    pub os: String,
}
/// The saves another computer has.
struct SaveOther {
    pub backup_id: String,
    pub device: SaveDevice,
    pub created_at: u64,
}
struct SaveGameStatus {
    pub game_id: String,
    pub key: String,
    pub name: String,
    pub state: SaveState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub problem: Option<String>,
    pub folders: Vec<SaveFolder>,
    pub suggestions: Vec<SaveSuggestion>,
    /// Registry keys with settings or saves that are not in the backups.
    pub registry: Vec<String>,
    pub backups: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub last_backup_at: Option<u64>,
    /// Backups that are not on every added folder yet.
    pub waiting: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub other: Option<SaveOther>,
    /// The copy made before the last restore, for Undo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub undo: Option<String>,
    /// The newest saves are not on GitHub, because this file is over GitHub's 100 MB. They are in
    /// the other folders.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub too_big: Option<SaveTooBig>,
    /// Nobody can tell whose the saves of now are, so this profile has no backup of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub unsure: Option<SaveUnsure>,
}
struct SaveUnsure {
    /// When the copy that nobody owns was made. Without it the same saves are in somebody's
    /// backup already.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub copied_at: Option<u64>,
}
struct SaveTooBig {
    pub path: String,
    pub bytes: u64,
}
enum SaveGithubState {
    /// Not used. `problem` says so when an approval was refused or ran out.
    Off,
    /// The person has to type `code` on `page`.
    Approving,
    Ready,
    Copying,
    /// No internet. Pier tries again by itself.
    Away,
    /// GitHub asks for a break. Goes on by itself.
    Waiting,
    /// GitHub doesn't know the sign-in any more: connect again.
    SignIn,
    /// The repository is gone, is another one now, or is public (`problem`: `save_public`).
    /// Nothing is sent.
    NotOurs,
    Problem,
}
/// A copy of all backups in a private repository of the person's own.
struct SaveGithub {
    pub state: SaveGithubState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub page: Option<String>,
    /// When the code stops working.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub expires_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub login: Option<String>,
    /// The page of the repository.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub url: Option<String>,
    /// Without the ones that are too big.
    pub waiting: u32,
    pub waiting_bytes: u64,
    /// Backups that can't go there because of a file over 100 MB.
    pub too_big: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub last_seen_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub problem: Option<String>,
}
enum SavePlaceState {
    /// Everything is there.
    Ready,
    Copying,
    /// Can't be reached: off, asleep or not connected. Pier tries again by itself.
    Away,
    /// The folder is there but Pier's backups aren't in it any more, or it is another folder with
    /// the same name. Nothing is written until the person adds it again.
    NotOurs,
    Full,
    Problem,
}
/// An added backup folder, on another disk or a server.
struct SavePlace {
    pub id: String,
    pub path: String,
    pub state: SavePlaceState,
    pub waiting: u32,
    pub waiting_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub last_seen_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub free_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub problem: Option<String>,
}
struct SaveListInfo {
    /// Games in the list of save places; 0 before it is downloaded.
    pub games: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub checked_at: Option<u64>,
}
struct SaveOverview {
    pub settings: SaveSettings,
    pub device: SaveDevice,
    /// "save_newer": a newer app changed the saves here, so this one leaves them alone.
    /// "save_settings": the settings were damaged and the last good copy is in use.
    pub notice: Option<String>,
    /// The first backup folder, on this computer. Always there.
    pub local_folder: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub free_bytes: Option<u64>,
    /// What the backups take in `local_folder`; missing while it is counted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub used_bytes: Option<u64>,
    /// Automatic backups wait: the disk is nearly full.
    pub low_space: bool,
    pub places: Vec<SavePlace>,
    /// Missing in an app that can't use GitHub.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub github: Option<SaveGithub>,
    pub games: Vec<SaveGameStatus>,
    pub list: SaveListInfo,
}
enum SaveKind { Automatic, Manual, BeforeRestore, Kept }
struct SaveBackup {
    pub id: String,
    pub game_name: String,
    pub label: String,
    pub kind: SaveKind,
    pub created_at: u64,
    /// The clock of that computer was wrong, so the date is too. The order is still right.
    pub clock_odd: bool,
    pub device: SaveDevice,
    pub files: u32,
    pub bytes: u64,
    /// Ids of the added folders that have it; `github` for GitHub.
    pub places: Vec<String>,
    /// Also on this computer.
    pub local: bool,
    /// Made by an older Pier. Can be restored, not deleted here.
    pub classic: bool,
    /// These are the saves the game has now.
    pub current: bool,
}
struct SaveBackupPage {
    pub items: Vec<SaveBackup>,
    pub total: u32,
    /// Folders that did not answer, so their backups may be missing here.
    pub away: Vec<String>,
    /// Records that could not be read. They are left alone.
    pub damaged: u32,
}
struct SaveElsewhereGame {
    pub owner: String,
    pub owner_name: String,
    /// Of the profile that asks.
    pub own: bool,
    /// Kept because nobody could tell whose saves these are.
    pub nobody: bool,
    pub key: String,
    pub name: String,
    pub backups: u32,
    pub last_backup_at: u64,
    pub devices: Vec<SaveDevice>,
    /// The same game in this library.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub game_id: Option<String>,
}
struct SaveElsewhere {
    pub games: Vec<SaveElsewhereGame>,
    pub away: Vec<String>,
}
enum SaveChangeKind { Add, Replace, Remove }
struct SaveChange {
    pub path: String,
    pub kind: SaveChangeKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub current_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub backup_bytes: Option<u64>,
}
struct SavePlanFolder {
    /// Pass this number back in `SaveFolderChoice`.
    pub index: u32,
    /// Where these files were on the computer that made the backup.
    pub original: String,
    /// Where they will go here. Missing: the person has to pick a folder first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub path: Option<String>,
    pub files: u32,
}
struct SaveFolderChoice {
    pub index: u32,
    pub path: String,
}
enum SaveCross {
    /// Made on the same kind of computer.
    Same,
    /// Another kind, and this game is known to use the same files on both.
    Known,
    /// Another kind, and nobody knows whether the game can read them. Can't be restored, only
    /// saved to a folder.
    Unknown,
}
struct SavePlan {
    /// Empty while a folder still has to be picked, or when it can't be restored.
    pub token: String,
    pub backup: SaveBackup,
    pub cross: SaveCross,
    pub folders: Vec<SavePlanFolder>,
    /// The first 2,000; the numbers below count all of them.
    pub changes: Vec<SaveChange>,
    pub unchanged: u32,
    pub added: u32,
    pub replaced: u32,
    pub removed: u32,
}
enum SaveOutcome {
    Restored,
    /// Something went wrong halfway and the old saves are back.
    PutBack,
}
struct SaveReceipt {
    pub outcome: SaveOutcome,
    /// Why, when the old saves were put back. With "restored": the saves are in place, but that
    /// could not be written down (a full disk, for example).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub problem: Option<String>,
    pub files: u32,
    pub bytes: u64,
    /// The copy of the saves from before. Restore it to undo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub undo: Option<String>,
}
struct SaveCheck {
    pub backups: u32,
    pub damaged: Vec<String>,
    /// Files that were broken in one place and were put right from another.
    pub mended: u32,
    /// Ids of the places that did not answer, or are not whole again yet.
    pub unchecked: Vec<String>,
}
/// `games:saves-progress`
struct SaveWork {
    pub operation_id: String,
    pub game_id: String,
    pub phase: SavePhase,
    pub files: u32,
    pub total_files: u32,
    pub bytes: u64,
    pub total_bytes: u64,
}
enum SavePhase { Looking, Copying, Checking, Restoring }
/// `games:saves-changed`: ask for the overview again.
struct SaveNews {
    pub profile: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub game_id: Option<String>,
}
}

#[cfg(test)]
mod tests {
    use super::*;
    use ts_rs::{Config, TS};

    #[test]
    fn bindings_match_the_window() {
        let cfg = Config::default().with_large_int("number");
        let mut out = String::from("// Generated from harbor-saves/src/api.rs; do not edit. Regenerate: HARBOR_WRITE_BINDINGS=1 cargo test --manifest-path harbor-saves/Cargo.toml bindings\n");
        macro_rules! all {
            ($($name:ident)*) => {$( out.push_str(&format!("\nexport {}\n", $name::decl(&cfg))); )*};
        }
        all!(SaveProfile SaveGame SaveTarget SaveSettings SaveState SaveFolderKind SaveFolder
            SaveSuggestion SaveDevice SaveOther SaveTooBig SaveUnsure SaveGameStatus SaveGithubState SaveGithub SavePlaceState SavePlace SaveListInfo
            SaveOverview SaveKind SaveBackup SaveBackupPage SaveElsewhereGame SaveElsewhere
            SaveChangeKind SaveChange SavePlanFolder SaveFolderChoice SaveCross SavePlan SaveOutcome
            SaveReceipt SaveCheck SavePhase SaveWork SaveNews);
        let file = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/lib/generated/games-saves-ipc.ts"
        );
        if std::env::var_os("HARBOR_WRITE_BINDINGS").is_some() {
            std::fs::write(file, &out).unwrap();
        }
        assert_eq!(
            std::fs::read_to_string(file).unwrap().replace("\r\n", "\n"),
            out
        );
    }
}
