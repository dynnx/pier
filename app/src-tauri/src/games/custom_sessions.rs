//! Playtime of the games people added themselves, also when Pier is closed before the game.
//!
//! What runs is kept in a small file with the time it was last seen. The next start of Pier goes on
//! with a game that still runs, and counts one that ended meanwhile up to when it was last seen.
use super::custom_launch::{self, CustomExit, CustomProcess, LaunchConfig};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const POLL: Duration = Duration::from_secs(5);
/// How often the time a game was last seen is written.
const NOTE_EVERY: u64 = 60_000;
const ENDED_KEPT: usize = 200;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Running {
    process: CustomProcess,
    /// When the process began, for a number can be given to another one later.
    born: Option<u64>,
    seen_at: u64,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    running: Vec<Running>,
    ended: Vec<CustomExit>,
}
#[derive(Default)]
struct State {
    saved: Saved,
    /// Started by this run of Pier, which waits for their end itself.
    own: HashSet<String>,
    /// When a game of an earlier run was last found running.
    found: HashMap<String, u64>,
}
pub struct Sessions {
    file: PathBuf,
    state: Mutex<State>,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
/// When these processes began, in seconds. One that is gone isn't in it.
fn births(pids: &[u32]) -> HashMap<u32, u64> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System};
    let pids: Vec<_> = pids.iter().copied().map(Pid::from_u32).collect();
    if pids.is_empty() {
        return HashMap::new();
    }
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        true,
        ProcessRefreshKind::nothing(),
    );
    pids.iter()
        .filter_map(|pid| system.process(*pid))
        .filter(|process| process.status() != ProcessStatus::Zombie)
        .map(|process| (process.pid().as_u32(), process.start_time()))
        .collect()
}

impl Sessions {
    /// Reads what an earlier run of Pier left.
    fn open(file: PathBuf) -> Self {
        let saved: Saved = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        for event in &saved.ended {
            custom_launch::remember(event.clone());
        }
        let state = State {
            saved,
            ..State::default()
        };
        Self {
            file,
            state: Mutex::new(state),
        }
    }
    fn write(&self, saved: &Saved) {
        let Ok(bytes) = serde_json::to_vec(saved) else {
            return;
        };
        let temporary = self.file.with_extension("json.tmp");
        if let Some(folder) = self.file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        if fs::write(&temporary, bytes).is_err() || fs::rename(&temporary, &self.file).is_err() {
            let _ = fs::remove_file(&temporary);
            eprintln!("[harbor::games] the playtime of a running game could not be kept");
        }
    }
    fn began(&self, process: &CustomProcess) {
        let born = births(&[process.pid]).get(&process.pid).copied();
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        // It can be over before this is noted.
        if (state.saved.ended.iter()).any(|event| event.session_id == process.session_id) {
            return;
        }
        state.own.insert(process.session_id.clone());
        state.saved.running.push(Running {
            process: process.clone(),
            born,
            seen_at: process.started_at,
        });
        self.write(&state.saved);
    }
    fn ended(&self, event: &CustomExit) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        state.own.remove(&event.session_id);
        state.found.remove(&event.session_id);
        let saved = &mut state.saved;
        (saved.running).retain(|one| one.process.session_id != event.session_id);
        saved.ended.push(event.clone());
        let over = saved.ended.len().saturating_sub(ENDED_KEPT);
        saved.ended.drain(..over);
        self.write(saved);
    }
    pub fn launch(
        self: &Arc<Self>,
        profile: String,
        id: String,
        config: LaunchConfig,
        finished: impl FnOnce(CustomExit) + Send + 'static,
    ) -> Result<CustomProcess, &'static str> {
        let sessions = self.clone();
        let process = custom_launch::launch(profile, id, config, move |event| {
            sessions.ended(&event);
            finished(event);
        })?;
        self.began(&process);
        Ok(process)
    }
    /// Looks after what runs. Gives the games of an earlier run that are over.
    fn check(&self, at: u64) -> Vec<CustomExit> {
        let mut over = Vec::new();
        {
            let Ok(mut state) = self.state.lock() else {
                return over;
            };
            let State { saved, own, found } = &mut *state;
            let earlier: Vec<u32> = (saved.running.iter())
                .filter(|one| !own.contains(&one.process.session_id))
                .map(|one| one.process.pid)
                .collect();
            let births = births(&earlier);
            let mut changed = false;
            for one in &mut saved.running {
                let process = &one.process;
                let session = &process.session_id;
                let ours = own.contains(session);
                // A second more or less, as the clock of the computer is set right now and then.
                let runs = ours
                    || matches!((one.born, births.get(&process.pid)), (Some(a), Some(b)) if a.abs_diff(*b) <= 2);
                if !runs {
                    let ended_at = found.get(session).copied().unwrap_or(one.seen_at);
                    let ended_at = ended_at.max(process.started_at);
                    over.push(CustomExit {
                        profile: process.profile.clone(),
                        id: process.id.clone(),
                        session_id: session.clone(),
                        pid: process.pid,
                        seconds: (ended_at - process.started_at) / 1000,
                        started_at: process.started_at,
                        // Nobody was there to hear how it ended.
                        success: true,
                        code: None,
                        ended_at,
                    });
                    continue;
                }
                if !ours && found.insert(session.clone(), at).is_none() {
                    custom_launch::adopt(process.clone());
                }
                if at.saturating_sub(one.seen_at) >= NOTE_EVERY {
                    one.seen_at = at;
                    changed = true;
                }
            }
            if changed {
                self.write(saved);
            }
        }
        for event in &over {
            self.ended(event);
            custom_launch::release(event.clone());
        }
        over
    }
}

static SESSIONS: OnceLock<Arc<Sessions>> = OnceLock::new();
pub fn initialize(app: &tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    let Ok(root) = app.path().app_data_dir() else {
        return;
    };
    let sessions = SESSIONS
        .get_or_init(|| Arc::new(Sessions::open(root.join("custom-game-sessions.json"))))
        .clone();
    // Before the window asks what runs and what ran.
    sessions.check(now());
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(POLL);
        for event in sessions.check(now()) {
            super::save_engine::game_ended(&event.profile, &event.id);
            let _ = app.emit("games:custom-exit", event);
        }
    });
}
pub fn launch(
    profile: String,
    id: String,
    config: LaunchConfig,
    finished: impl FnOnce(CustomExit) + Send + 'static,
) -> Result<CustomProcess, &'static str> {
    match SESSIONS.get() {
        Some(sessions) => sessions.launch(profile, id, config, finished),
        None => custom_launch::launch(profile, id, config, finished),
    }
}

#[cfg(all(test, unix))]
#[path = "custom_sessions_tests.rs"]
mod tests;
