//! The older hand-made backups, compiled here so that tests can write real ones.
#[path = "../../src-tauri/src/games/save_files.rs"]
pub mod save_files;
#[path = "../../src-tauri/src/games/save_restore.rs"]
pub mod save_restore;
#[path = "../../src-tauri/src/games/saves.rs"]
pub mod saves;
pub mod transfer_files {
    pub use crate::files::free_bytes;
    #[cfg(windows)]
    pub fn publish(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
        std::fs::rename(from, to)
    }
}
