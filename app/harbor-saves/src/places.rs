//! The folders games save in, as this computer has them.
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Windows,
    Mac,
    Linux,
}
impl Os {
    pub fn here() -> Self {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::Mac
        } else {
            Os::Linux
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Os::Windows => "windows",
            Os::Mac => "macos",
            Os::Linux => "linux",
        }
    }
}
/// The app fills this in from the system. More than one path for a place means that both are
/// looked at: Documents moved to OneDrive and the one left behind.
#[derive(Clone, Debug)]
pub struct Places {
    pub os: Os,
    pub user: String,
    pub home: PathBuf,
    pub app_data: Vec<PathBuf>,
    pub local: Vec<PathBuf>,
    pub local_low: Vec<PathBuf>,
    pub documents: Vec<PathBuf>,
    pub saved_games: Vec<PathBuf>,
    pub public: Vec<PathBuf>,
    pub program_data: Vec<PathBuf>,
    pub windows: Vec<PathBuf>,
    pub xdg_data: Vec<PathBuf>,
    pub xdg_config: Vec<PathBuf>,
    /// Steam's own folder, with `userdata` in it.
    pub steam: Vec<PathBuf>,
}
impl Places {
    /// Everything where a fresh system has it.
    pub fn plain(os: Os, home: &Path, user: &str) -> Self {
        let win = |parts: &str| {
            (os == Os::Windows)
                .then(|| home.join(parts))
                .into_iter()
                .collect::<Vec<_>>()
        };
        let linux = |parts: &str| {
            (os == Os::Linux)
                .then(|| home.join(parts))
                .into_iter()
                .collect::<Vec<_>>()
        };
        Self {
            os,
            user: user.into(),
            home: home.into(),
            app_data: win("AppData/Roaming"),
            local: win("AppData/Local"),
            local_low: win("AppData/LocalLow"),
            documents: win("Documents"),
            saved_games: win("Saved Games"),
            public: Vec::new(),
            program_data: Vec::new(),
            windows: Vec::new(),
            xdg_data: linux(".local/share"),
            xdg_config: linux(".config"),
            steam: Vec::new(),
        }
    }
    /// The Windows inside a Wine or Proton folder.
    pub fn prefix(prefix: &Path) -> Option<Self> {
        let drive = [prefix.join("drive_c"), prefix.join("pfx/drive_c")]
            .into_iter()
            .find(|path| path.is_dir())?;
        let users = drive.join("users");
        let mut names: Vec<String> = std::fs::read_dir(&users)
            .ok()?
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|name| !name.eq_ignore_ascii_case("public"))
            .collect();
        names.sort();
        let user = names
            .iter()
            .find(|name| *name == "steamuser")
            .or(names.first())?
            .clone();
        let mut places = Self::plain(Os::Windows, &users.join(&user), &user);
        places.public = vec![users.join("Public")];
        places.program_data = vec![drive.join("ProgramData")];
        places.windows = vec![drive.join("windows")];
        Some(places)
    }
    /// The folders behind a `<name>` of the list, best first.
    pub fn of(&self, name: &str) -> Vec<PathBuf> {
        match name {
            "<home>" => vec![self.home.clone()],
            "<winAppData>" => self.app_data.clone(),
            "<winLocalAppData>" => self.local.clone(),
            "<winLocalAppDataLow>" => self.local_low.clone(),
            "<winDocuments>" => self.documents.clone(),
            "<winSavedGames>" => self.saved_games.clone(),
            "<winPublic>" => self.public.clone(),
            "<winProgramData>" => self.program_data.clone(),
            "<winDir>" => self.windows.clone(),
            "<xdgData>" => self.xdg_data.clone(),
            "<xdgConfig>" => self.xdg_config.clone(),
            "<root>" => self.steam.clone(),
            _ => Vec::new(),
        }
    }
    const NAMES: [&'static str; 11] = [
        "<winLocalAppDataLow>",
        "<winLocalAppData>",
        "<winAppData>",
        "<winSavedGames>",
        "<winDocuments>",
        "<winPublic>",
        "<winProgramData>",
        "<xdgData>",
        "<xdgConfig>",
        "<root>",
        "<home>",
    ];
    /// A path as another computer can understand it: `<winDocuments>/My Games/X`.
    pub fn portable(&self, path: &Path) -> Option<String> {
        let mut best: Option<(usize, String)> = None;
        for name in Self::NAMES {
            for base in self.of(name) {
                if !super::files::inside(path, &base) {
                    continue;
                }
                let length = base.components().count();
                let rest: Vec<_> = super::files::shown(path)
                    .replace('\\', "/")
                    .split('/')
                    .map(String::from)
                    .collect();
                let skip = super::files::shown(&base)
                    .replace('\\', "/")
                    .trim_end_matches('/')
                    .split('/')
                    .count();
                let rest = rest[skip.min(rest.len())..].join("/");
                if best.as_ref().is_none_or(|(n, _)| length > *n) {
                    best = Some((length, format!("{name}/{rest}")));
                }
            }
        }
        best.map(|(_, text)| text)
    }
    /// Folders that hold the things of many programs, or of the whole computer. One of these, or
    /// anything above it, is never a save folder.
    pub fn broad(&self, path: &Path) -> bool {
        use super::files::inside;
        if path.parent().is_none() || path.components().count() < 3 {
            return true;
        }
        let mut shared: Vec<PathBuf> = Self::NAMES.iter().flat_map(|name| self.of(name)).collect();
        shared.extend(self.of("<winDir>"));
        for name in [
            "Desktop",
            "Documents",
            "Downloads",
            "Pictures",
            "Music",
            "Videos",
            "Movies",
            "Library/Application Support",
            "Library/Preferences",
            "Library/Containers",
            "Library/Group Containers",
            "AppData/Roaming",
            "AppData/Local/Packages",
            ".config",
            ".local/share",
            "Library/Mobile Documents",
            "Library/CloudStorage",
        ] {
            shared.push(self.home.join(name));
        }
        // Everything the person keeps in a cloud folder, `OneDrive - Work` too.
        let cloud = |dir: &Path| {
            let name = dir
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            let known = [
                "onedrive",
                "dropbox",
                "iclouddrive",
                "google drive",
                "googledrive",
            ];
            known.iter().any(|one| name.starts_with(one))
        };
        if path.parent() == Some(&*self.home) && cloud(path)
            || path.parent() == Some(&*self.home.join("Library/CloudStorage"))
        {
            return true;
        }
        shared.extend(self.documents.iter().map(|path| path.join("My Games")));
        if shared.iter().any(|one| inside(one, path)) {
            return true;
        }
        // Places a file could be started from by itself.
        let system = ["Microsoft/Windows/Start Menu", "Microsoft/Windows"];
        self.windows.iter().any(|dir| inside(path, dir))
            || self
                .app_data
                .iter()
                .chain(&self.program_data)
                .chain(&self.local)
                .any(|base| system.iter().any(|part| inside(path, &base.join(part))))
            || ["Library/LaunchAgents", ".config/autostart", ".ssh"]
                .iter()
                .any(|part| inside(path, &self.home.join(part)))
    }
}
