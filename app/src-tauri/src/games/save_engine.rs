//! Connects the save backups (harbor-saves) with the app: where this computer keeps things, which
//! games run, the clock that drives them, and the commands of the window.
use harbor_saves::{
    api::*,
    files,
    github::{Answer, Ask, Web},
    list,
    places::{Os, Places},
    service::{Host, Service},
};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

const TICK: Duration = Duration::from_secs(5);
const WEEK: u64 = 7 * 24 * 3600 * 1000;

static ENGINE: OnceLock<Result<Arc<Service>, &'static str>> = OnceLock::new();

/// The way to GitHub for the copy of the backups there. Only used after the person approved it.
struct Internet(reqwest::Client);
impl Internet {
    fn new() -> Option<Arc<dyn Web>> {
        let client = reqwest::Client::builder()
            .user_agent("Pier")
            .https_only(true)
            .connect_timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .ok()?;
        Some(Arc::new(Self(client)))
    }
}
/// Seconds until GitHub wants to hear from us again.
fn break_time(headers: &reqwest::header::HeaderMap, now: u64) -> Option<u64> {
    let number = |name: &str| headers.get(name)?.to_str().ok()?.trim().parse::<u64>().ok();
    if let Some(wait) = number("retry-after") {
        return Some(wait);
    }
    (number("x-ratelimit-remaining") == Some(0))
        .then(|| number("x-ratelimit-reset").unwrap_or(0).saturating_sub(now / 1000).max(60))
}
impl Web for Internet {
    fn send(
        &self,
        ask: Ask,
        beat: &mut dyn FnMut(u64) -> bool,
    ) -> Result<Answer, &'static str> {
        const QUIET: Duration = Duration::from_secs(20);
        let method = reqwest::Method::from_bytes(ask.method.as_bytes()).map_err(|_| "save_away")?;
        let mut request = self
            .0
            .request(method, ask.url)
            .header(reqwest::header::ACCEPT, ask.accept)
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(token) = ask.token {
            request = request.bearer_auth(token);
        }
        let mut patience = QUIET;
        if let Some((kind, body)) = ask.body {
            // A big file on a slow line takes a while.
            patience += Duration::from_secs(body.len() as u64 / 20_000);
            request = request.header(reqwest::header::CONTENT_TYPE, kind).body(body);
        }
        if !beat(0) {
            return Err("save_canceled");
        }
        // Always called on a thread of the engine, never inside the runtime.
        tauri::async_runtime::block_on(async {
            let mut response = tokio::time::timeout(patience, request.send())
                .await
                .map_err(|_| "save_away")?
                .map_err(|_| "save_away")?;
            let status = response.status().as_u16();
            let wait = break_time(response.headers(), files::now());
            let mut body = Vec::new();
            loop {
                let chunk = tokio::time::timeout(QUIET, response.chunk())
                    .await
                    .map_err(|_| "save_away")?
                    .map_err(|_| "save_away")?;
                let Some(chunk) = chunk else {
                    return Ok(Answer { status, wait, body });
                };
                if (body.len() + chunk.len()) as u64 > ask.max {
                    return Err("save_record");
                }
                body.extend_from_slice(&chunk);
                if !beat(chunk.len() as u64) {
                    return Err("save_canceled");
                }
            }
        })
    }
}

struct App {
    web: Option<Arc<dyn Web>>,
    handle: tauri::AppHandle,
    data: PathBuf,
    places: Mutex<Option<(Instant, Places)>>,
    /// Programs that run now.
    programs: Mutex<Option<(Instant, Vec<PathBuf>)>>,
}
impl App {
    fn programs(&self) -> Vec<PathBuf> {
        let mut known = self.programs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, programs)) = &*known {
            if at.elapsed() < Duration::from_secs(3) {
                return programs.clone();
            }
        }
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
        let mut system = System::new();
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_exe(UpdateKind::Always),
        );
        let programs: Vec<PathBuf> = system
            .processes()
            .values()
            .filter_map(|process| process.exe().map(Path::to_path_buf))
            .collect();
        *known = Some((Instant::now(), programs.clone()));
        programs
    }
}
impl Host for App {
    fn places(&self) -> Places {
        let mut known = self.places.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, places)) = &*known {
            if at.elapsed() < Duration::from_secs(60) {
                return places.clone();
            }
        }
        let home = self.handle.path().home_dir().unwrap_or_default();
        let places = places(&home);
        *known = Some((Instant::now(), places.clone()));
        places
    }
    fn device_name(&self) -> String {
        sysinfo::System::host_name().unwrap_or_else(|| "Computer".into())
    }
    fn running(&self, game: &SaveGame) -> bool {
        if let Some(rom) = &game.rom_path {
            let rom = files::path_key(Path::new(rom));
            let same = |path: &Path| files::path_key(path) == rom;
            return super::emulation::running().iter().any(|one| same(Path::new(&one.path)))
                || super::embedded::playing().is_some_and(|path| same(&path));
        }
        // Also a Windows game in Wine, whose program has another name in the list of the system.
        if super::custom_launch::is_running(&game.id) {
            return true;
        }
        let own: Vec<&Path> = [&game.install_path, &game.executable]
            .into_iter()
            .flatten()
            .map(Path::new)
            .collect();
        self.programs().iter().any(|program| own.iter().any(|own| files::inside(program, own)))
    }
    fn retro(&self, profile: &str) -> Option<PathBuf> {
        Some(self.data.join("games/retro-saves").join(files::digest(profile.as_bytes())))
    }
    fn web(&self) -> Option<Arc<dyn Web>> {
        self.web.clone()
    }
    fn news(&self, news: SaveNews) {
        let _ = self.handle.emit("games:saves-changed", news);
    }
    fn work(&self, work: SaveWork) {
        let _ = self.handle.emit("games:saves-progress", work);
    }
}

#[cfg(windows)]
fn places(home: &Path) -> Places {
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
    for old in [home.join("Documents"), home.join("OneDrive").join("Documents")] {
        let known = documents.iter().any(|one| files::path_key(one) == files::path_key(&old));
        if !known && old.is_dir() {
            documents.push(old);
        }
    }
    places.documents = documents;
    places.steam = super::steam_paths::find_root().into_iter().collect();
    places
}
#[cfg(not(windows))]
fn places(home: &Path) -> Places {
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
    places.steam = super::steam_paths::find_root().into_iter().collect();
    places
}

pub fn initialize(handle: &tauri::AppHandle) {
    let handle = handle.clone();
    std::thread::spawn(move || {
        let opened = handle.path().app_data_dir().map_err(|_| "save_folder").and_then(|data| {
            let app = App {
                web: Internet::new(),
                handle: handle.clone(),
                data: data.clone(),
                places: Mutex::default(),
                programs: Mutex::default(),
            };
            Service::open(Box::new(app), &data.join("games").join("save-backups"))
        });
        if let Err(problem) = &opened {
            eprintln!("[harbor::saves] save backups could not start: {problem}");
        }
        let service = opened.clone();
        let _ = ENGINE.set(opened);
        let Ok(service) = service else {
            return;
        };
        tauri::async_runtime::spawn(keep_list(service.clone()));
        loop {
            // One game that goes wrong must not end the backups of all the others.
            let tick = std::panic::AssertUnwindSafe(|| service.tick());
            if std::panic::catch_unwind(tick).is_err() {
                eprintln!("[harbor::saves] a round of save backups was cut off");
            }
            std::thread::sleep(TICK);
        }
    });
}
/// The list of save places, once a week. Without internet it is tried again every hour.
async fn keep_list(service: Arc<Service>) {
    loop {
        let (_, checked) = service.list_etag();
        if files::now().saturating_sub(checked) > WEEK || checked > files::now() {
            let _ = fetch_list(&service).await;
        }
        tokio::time::sleep(Duration::from_secs(3600)).await;
    }
}
async fn fetch_list(service: &Arc<Service>) -> Result<(), &'static str> {
    let client = reqwest::Client::builder()
        .user_agent("Pier")
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "save_list")?;
    let mut request = client.get(list::URL);
    let (etag, _) = service.list_etag();
    if !etag.is_empty() {
        request = request.header(reqwest::header::IF_NONE_MATCH, &etag);
    }
    let mut response = request.send().await.map_err(|_| "save_list")?;
    let service = service.clone();
    if response.status() == reqwest::StatusCode::NOT_MODIFIED {
        return tauri::async_runtime::spawn_blocking(move || service.keep_list())
            .await
            .map_err(|_| "save_list")?;
    }
    if !response.status().is_success() {
        return Err("save_list");
    }
    let etag = response
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "save_list")? {
        if (bytes.len() + chunk.len()) as u64 > list::MAX_DOWNLOAD {
            return Err("save_list");
        }
        bytes.extend_from_slice(&chunk);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let text = String::from_utf8(bytes).map_err(|_| "save_list")?;
        service.accept_list(&text, &etag)
    })
    .await
    .map_err(|_| "save_list")?
}

/// A game Pier started is over.
pub fn game_ended(profile: &str, id: &str) {
    if let Some(Ok(service)) = ENGINE.get() {
        service.game_ended(profile, id);
    }
}
pub fn console_ended(profile: Option<&str>, rom: &Path) {
    if let Some(Ok(service)) = ENGINE.get() {
        service.console_ended(profile, rom);
    }
}

/// Off the window's thread. In the first moments of the app the engine may still be opening.
async fn run<T: Send + 'static>(
    work: impl FnOnce(&Arc<Service>) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..200 {
            if let Some(engine) = ENGINE.get() {
                return work(engine.as_ref().map_err(|problem| *problem)?);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        Err("save_busy")
    })
    .await
    .map_err(|_| "save_read".to_string())?
    .map_err(String::from)
}

#[tauri::command]
pub async fn games_saves_overview(profile: SaveProfile) -> Result<SaveOverview, String> {
    run(move |engine| Ok(engine.overview(&profile))).await
}
#[tauri::command]
pub async fn games_saves_set_library(
    profile: SaveProfile,
    games: Vec<SaveGame>,
) -> Result<(), String> {
    run(move |engine| engine.set_library(&profile, games)).await
}
#[tauri::command]
pub async fn games_saves_set_settings(
    profile: SaveProfile,
    settings: SaveSettings,
) -> Result<(), String> {
    run(move |engine| engine.set_settings(&profile, settings)).await
}
#[tauri::command]
pub async fn games_saves_add_place(
    profile: SaveProfile,
    path: String,
) -> Result<SavePlace, String> {
    run(move |engine| engine.add_place(&profile, &path)).await
}
#[tauri::command]
pub async fn games_saves_remove_place(profile: SaveProfile, id: String) -> Result<(), String> {
    run(move |engine| engine.remove_place(&profile, &id)).await
}
#[tauri::command]
pub async fn games_saves_retry_places(profile: SaveProfile) -> Result<(), String> {
    let _ = profile;
    run(move |engine| {
        engine.retry_places();
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn games_saves_connect_github(profile: SaveProfile) -> Result<SaveGithub, String> {
    run(move |engine| engine.connect_github(&profile)).await
}
#[tauri::command]
pub async fn games_saves_disconnect_github(profile: SaveProfile) -> Result<(), String> {
    run(move |engine| engine.disconnect_github(&profile)).await
}
#[tauri::command]
pub async fn games_saves_choose_folders(
    profile: SaveProfile,
    game_id: String,
    paths: Vec<String>,
) -> Result<SaveGameStatus, String> {
    run(move |engine| engine.choose_folders(&profile, &game_id, &paths)).await
}
#[tauri::command]
pub async fn games_saves_dismiss(profile: SaveProfile, game_id: String) -> Result<(), String> {
    run(move |engine| engine.dismiss(&profile, &game_id)).await
}
#[tauri::command]
pub async fn games_saves_set_game(
    profile: SaveProfile,
    game_id: String,
    on: bool,
) -> Result<(), String> {
    run(move |engine| engine.set_game(&profile, &game_id, on)).await
}
#[tauri::command]
pub async fn games_saves_backup(
    profile: SaveProfile,
    game_id: String,
    label: String,
    operation_id: String,
) -> Result<Option<SaveBackup>, String> {
    run(move |engine| engine.backup(&profile, &game_id, &label, &operation_id)).await
}
#[tauri::command]
pub async fn games_saves_list(
    profile: SaveProfile,
    target: SaveTarget,
    offset: u32,
    limit: u32,
    classic_vault: String,
) -> Result<SaveBackupPage, String> {
    run(move |engine| engine.list(&profile, &target, offset, limit, &classic_vault)).await
}
#[tauri::command]
pub async fn games_saves_elsewhere(profile: SaveProfile) -> Result<SaveElsewhere, String> {
    run(move |engine| engine.elsewhere(&profile)).await
}
#[tauri::command]
pub async fn games_saves_plan(
    profile: SaveProfile,
    target: SaveTarget,
    backup_id: String,
    choices: Vec<SaveFolderChoice>,
    operation_id: String,
    classic_vault: String,
) -> Result<SavePlan, String> {
    run(move |engine| {
        engine.plan(&profile, &target, &backup_id, &choices, &operation_id, &classic_vault)
    })
    .await
}
#[tauri::command]
pub async fn games_saves_restore(
    profile: SaveProfile,
    token: String,
    operation_id: String,
) -> Result<SaveReceipt, String> {
    run(move |engine| engine.restore(&profile, &token, &operation_id)).await
}
#[tauri::command]
pub async fn games_saves_keep_mine(
    profile: SaveProfile,
    game_id: String,
    operation_id: String,
) -> Result<SaveBackup, String> {
    run(move |engine| engine.keep_mine(&profile, &game_id, &operation_id)).await
}
#[tauri::command]
pub async fn games_saves_export(
    profile: SaveProfile,
    target: SaveTarget,
    backup_id: String,
    folder: String,
    operation_id: String,
    classic_vault: String,
) -> Result<String, String> {
    run(move |engine| {
        engine.export(&profile, &target, &backup_id, &folder, &operation_id, &classic_vault)
    })
    .await
}
#[tauri::command]
pub async fn games_saves_delete(
    profile: SaveProfile,
    target: SaveTarget,
    backup_id: String,
) -> Result<(), String> {
    run(move |engine| engine.delete(&profile, &target, &backup_id)).await
}
#[tauri::command]
pub async fn games_saves_check(
    profile: SaveProfile,
    target: SaveTarget,
    operation_id: String,
) -> Result<SaveCheck, String> {
    run(move |engine| engine.check(&profile, &target, &operation_id)).await
}
#[tauri::command]
pub fn games_saves_cancel(operation_id: String) {
    if let Some(Ok(engine)) = ENGINE.get() {
        engine.cancel(&operation_id);
    }
}
#[tauri::command]
pub async fn games_saves_refresh_list() -> Result<(), String> {
    let engine = run(|engine| Ok(engine.clone())).await?;
    fetch_list(&engine).await.map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::break_time;
    use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

    #[test]
    fn hears_when_github_wants_a_break() {
        let headers = |list: &[(&'static str, &'static str)]| -> HeaderMap {
            list.iter()
                .map(|(k, v)| (HeaderName::from_static(k), HeaderValue::from_static(v)))
                .collect()
        };
        let now = 1_000_000;
        assert_eq!(break_time(&headers(&[("x-ratelimit-remaining", "12")]), now), None);
        assert_eq!(break_time(&headers(&[("retry-after", "30")]), now), Some(30));
        let over = headers(&[("x-ratelimit-remaining", "0"), ("x-ratelimit-reset", "1900")]);
        assert_eq!(break_time(&over, now), Some(900));
    }
}
