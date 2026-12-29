//! The same answers as Pier gives in src-tauri/src/games/save_engine.rs.
#[cfg(windows)]
use harbor_saves::files;
use harbor_saves::places::{Os, Places};
use std::path::{Path, PathBuf};

#[cfg(windows)]
pub fn places(home: &Path) -> Places {
    use windows::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{
            FOLDERID_Documents, FOLDERID_LocalAppData, FOLDERID_LocalAppDataLow,
            FOLDERID_ProgramData, FOLDERID_Public, FOLDERID_RoamingAppData, FOLDERID_SavedGames,
            FOLDERID_Windows, SHGetKnownFolderPath, KF_FLAG_DEFAULT,
        },
    };
    // Asked from Windows, for people move these to another disk or OneDrive.
    let ask = |id: &windows::core::GUID| -> Option<PathBuf> {
        let pointer = unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok()?;
        let path = unsafe { pointer.to_string() }.ok().map(PathBuf::from);
        unsafe { CoTaskMemFree(Some(pointer.0.cast())) };
        path
    };
    let user = std::env::var("USERNAME").unwrap_or_default();
    let mut places = Places::plain(Os::Windows, home, &user);
    let set = |list: &mut Vec<PathBuf>, id| {
        if let Some(path) = ask(id) {
            *list = vec![path];
        }
    };
    set(&mut places.app_data, &FOLDERID_RoamingAppData);
    set(&mut places.local, &FOLDERID_LocalAppData);
    set(&mut places.local_low, &FOLDERID_LocalAppDataLow);
    set(&mut places.saved_games, &FOLDERID_SavedGames);
    set(&mut places.public, &FOLDERID_Public);
    set(&mut places.program_data, &FOLDERID_ProgramData);
    set(&mut places.windows, &FOLDERID_Windows);
    // Where Documents is now, and the one a move to OneDrive left behind.
    let mut documents: Vec<PathBuf> = ask(&FOLDERID_Documents).into_iter().collect();
    for old in [
        home.join("Documents"),
        home.join("OneDrive").join("Documents"),
    ] {
        let known = documents
            .iter()
            .any(|one| files::path_key(one) == files::path_key(&old));
        if !known && old.is_dir() {
            documents.push(old);
        }
    }
    places.documents = documents;
    places.steam = crate::steam_paths::find_root().into_iter().collect();
    places
}
#[cfg(not(windows))]
pub fn places(home: &Path) -> Places {
    let user = std::env::var("USER").unwrap_or_default();
    let mut places = Places::plain(Os::here(), home, &user);
    if places.os == Os::Linux {
        for (name, list) in [
            ("XDG_DATA_HOME", &mut places.xdg_data),
            ("XDG_CONFIG_HOME", &mut places.xdg_config),
        ] {
            if let Some(path) = std::env::var_os(name).map(PathBuf::from) {
                if path.is_absolute() {
                    *list = vec![path];
                }
            }
        }
    }
    places.steam = crate::steam_paths::find_root().into_iter().collect();
    places
}
