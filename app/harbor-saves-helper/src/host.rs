//! What the engine asks about this computer, answered without Pier's window.
use harbor_saves::{
    api::{SaveGame, SaveNews, SaveWork},
    files,
    places::{Os, Places},
    service::Host,
};
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

pub struct Computer {
    /// Pier's own folder.
    pub data: PathBuf,
    pub home: PathBuf,
    /// A made-up home folder: nothing outside it is asked for.
    pub made_up: bool,
    pub tell: fn(serde_json::Value),
    pub programs: Mutex<Option<(Instant, Vec<Program>)>>,
}
#[derive(Clone)]
pub struct Program {
    path: Option<PathBuf>,
    words: Vec<String>,
}
impl Program {
    /// Also a Windows game in Wine or a console game, which only the command line tells.
    fn is(&self, own: &Path) -> bool {
        let named = |word: &String| {
            let path = Path::new(word);
            path.is_absolute() && files::inside(path, own)
        };
        let path = self.path.as_ref();
        path.is_some_and(|path| files::inside(path, own)) || self.words.iter().any(named)
    }
    fn is_pier(&self) -> bool {
        let name = self.path.as_ref().and_then(|path| path.file_stem());
        name.is_some_and(|name| {
            ["pier", "harbor"]
                .iter()
                .any(|one| name.eq_ignore_ascii_case(one))
        })
    }
}
impl Computer {
    fn programs(&self) -> Vec<Program> {
        let mut known = self.programs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, programs)) = &*known {
            if at.elapsed() < Duration::from_secs(3) {
                return programs.clone();
            }
        }
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
        let mut system = System::new();
        let what = ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::Always)
            .with_cmd(UpdateKind::Always);
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, what);
        let me = sysinfo::get_current_pid().ok();
        let programs: Vec<Program> = system
            .processes()
            .iter()
            .filter(|(id, _)| Some(**id) != me)
            .map(|(_, process)| Program {
                path: process.exe().map(Path::to_path_buf),
                words: process
                    .cmd()
                    .iter()
                    .map(|word| word.to_string_lossy().into_owned())
                    .collect(),
            })
            .collect();
        *known = Some((Instant::now(), programs.clone()));
        programs
    }
}
impl Host for Computer {
    fn places(&self) -> Places {
        if self.made_up {
            let mut places = Places::plain(Os::here(), &self.home, "tester");
            places.steam = steam(self).into_iter().collect();
            return places;
        }
        crate::places::places(&self.home)
    }
    fn device_name(&self) -> String {
        sysinfo::System::host_name().unwrap_or_else(|| "Computer".into())
    }
    fn running(&self, game: &SaveGame) -> bool {
        let programs = self.programs();
        // Pier's own console player can't be seen from here.
        if game.rom_path.is_some() && programs.iter().any(Program::is_pier) {
            return true;
        }
        let own = [&game.rom_path, &game.install_path, &game.executable];
        let own: Vec<&Path> = own.into_iter().flatten().map(Path::new).collect();
        programs
            .iter()
            .any(|program| own.iter().any(|own| program.is(own)))
    }
    fn retro(&self, profile: &str) -> Option<PathBuf> {
        let name = files::digest(profile.as_bytes());
        Some(self.data.join("games/retro-saves").join(name))
    }
    fn news(&self, news: SaveNews) {
        (self.tell)(json!({"event": "changed", "data": news}));
    }
    fn work(&self, work: SaveWork) {
        (self.tell)(json!({"event": "progress", "data": work}));
    }
}
pub fn steam(computer: &Computer) -> Option<PathBuf> {
    if computer.made_up {
        let inside = [
            "Library/Application Support/Steam",
            ".local/share/Steam",
            "Steam",
        ];
        return inside
            .iter()
            .map(|part| computer.home.join(part))
            .find(|path| path.join("steamapps").is_dir());
    }
    crate::steam_paths::find_root()
}
