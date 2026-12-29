use super::*;
use std::{
    path::Path,
    process::{Child, Command},
    sync::mpsc,
};

struct Place(PathBuf);
impl Place {
    fn new() -> Self {
        let folder = std::env::temp_dir().join(format!("own-games-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&folder).unwrap();
        Self(folder)
    }
    fn open(&self) -> Arc<Sessions> {
        Arc::new(Sessions::open(self.0.join("sessions.json")))
    }
    /// A game that runs for a while.
    fn game(&self, seconds: &str) -> LaunchConfig {
        use std::os::unix::fs::PermissionsExt;
        let file = self.0.join(format!("game-{}", uuid::Uuid::new_v4()));
        fs::write(&file, format!("#!/bin/sh\nexec sleep {seconds}\n")).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        LaunchConfig {
            executable: file.to_string_lossy().into_owned(),
            working_directory: None,
            arguments: Vec::new(),
            mode: "native".into(),
            runner: None,
            prefix: None,
            steam_directory: None,
        }
    }
}
impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn person() -> String {
    format!("person-{}", uuid::Uuid::new_v4())
}
fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn stop(pid: u32) {
    let _ = Command::new("/bin/kill").arg(pid.to_string()).status();
}
/// A game that an earlier run of Pier started, `ago` milliseconds back.
fn left_running(sessions: &Sessions, profile: &str, at: u64, ago: u64) -> (Child, CustomProcess) {
    let child = Command::new("/bin/sleep").arg("60").spawn().unwrap();
    let process = CustomProcess {
        profile: profile.into(),
        id: id(),
        session_id: id(),
        path: format!("/games/{}", id()),
        pid: child.id(),
        started_at: at - ago,
    };
    sessions.began(&process);
    (child, process)
}
fn only(profile: &str) -> CustomExit {
    let mut all = custom_launch::history(profile.into());
    assert_eq!(all.len(), 1);
    all.remove(0)
}

#[test]
fn a_game_that_outlives_pier_keeps_its_whole_time() {
    let (place, profile, at) = (Place::new(), person(), now());
    let (mut child, process) = left_running(&place.open(), &profile, at, 1_800_000);

    let next = place.open();
    assert!(next.check(at).is_empty());
    let runs = custom_launch::running(profile.clone());
    assert_eq!(runs.len(), 1, "it is shown as running");
    assert_eq!(runs[0].session_id, process.session_id);
    assert!(next.check(at + 600_000).is_empty());

    child.kill().unwrap();
    child.wait().unwrap();
    let over = next.check(at + 605_000);
    assert_eq!(over.len(), 1);
    assert_eq!(over[0].seconds, 2_400);
    assert!(over[0].success);
    assert_eq!(only(&profile).session_id, process.session_id);
    assert!(custom_launch::running(profile.clone()).is_empty());
    assert!(next.check(at + 610_000).is_empty(), "told once");
}

#[test]
fn a_game_that_ended_while_pier_was_closed_counts_up_to_when_it_was_last_seen() {
    let (place, profile, at) = (Place::new(), person(), now());
    let first = place.open();
    let (mut child, process) = left_running(&first, &profile, at, 0);
    first.check(at + 59_000);
    first.check(at + 1_200_000);
    first.check(at + 1_230_000);
    child.kill().unwrap();
    child.wait().unwrap();

    let next = place.open();
    let over = next.check(at + 9_000_000);
    assert_eq!(over.len(), 1);
    assert_eq!(over[0].session_id, process.session_id);
    assert_eq!(over[0].seconds, 1_200);
    assert_eq!(over[0].ended_at, at + 1_200_000);
}

#[test]
fn another_program_with_the_same_number_is_not_the_game() {
    let (place, profile, at) = (Place::new(), person(), now());
    let first = place.open();
    let (mut child, _) = left_running(&first, &profile, at, 0);
    let file = place.0.join("sessions.json");
    let mut saved: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    let born = saved["running"][0]["born"].as_u64().unwrap();
    saved["running"][0]["born"] = (born - 3_600).into();
    fs::write(&file, saved.to_string()).unwrap();

    let over = place.open().check(at + 5_000);
    assert_eq!(over.len(), 1);
    assert_eq!(over[0].seconds, 0);
    assert!(custom_launch::running(profile).is_empty());
    child.kill().unwrap();
    child.wait().unwrap();
}

#[test]
fn an_end_that_nobody_heard_is_still_there_after_a_restart() {
    let (place, profile) = (Place::new(), person());
    let sessions = place.open();
    let (tell, told) = mpsc::channel();
    let process = sessions
        .launch(profile.clone(), id(), place.game("60"), move |event| {
            tell.send(event).unwrap();
        })
        .unwrap();
    assert!(sessions.check(now()).is_empty());
    stop(process.pid);
    let event = told.recv_timeout(Duration::from_secs(20)).unwrap();
    assert_eq!(event.session_id, process.session_id);
    assert!(sessions.check(now()).is_empty(), "not told a second time");

    let text = fs::read_to_string(place.0.join("sessions.json")).unwrap();
    let saved: Saved = serde_json::from_str(&text).unwrap();
    assert!(saved.running.is_empty());
    assert_eq!(saved.ended.len(), 1);
    assert_eq!(saved.ended[0].session_id, process.session_id);
}

#[test]
fn a_game_that_ends_at_once_is_not_left_as_running() {
    let (place, profile) = (Place::new(), person());
    let sessions = place.open();
    let (tell, told) = mpsc::channel();
    sessions
        .launch(profile, id(), place.game("0"), move |event| {
            tell.send(event).unwrap();
        })
        .unwrap();
    told.recv_timeout(Duration::from_secs(20)).unwrap();
    assert!(place.open().state.lock().unwrap().saved.running.is_empty());
}

#[test]
fn a_damaged_file_and_a_long_past_do_no_harm() {
    let place = Place::new();
    let file: &Path = &place.0.join("sessions.json");
    fs::write(file, "{broken").unwrap();
    let sessions = place.open();
    assert!(sessions.check(now()).is_empty());
    let profile = person();
    for _ in 0..ENDED_KEPT + 5 {
        sessions.ended(&CustomExit {
            profile: profile.clone(),
            id: id(),
            session_id: id(),
            pid: 1,
            seconds: 1,
            started_at: 1,
            success: true,
            code: None,
            ended_at: 2,
        });
    }
    let saved: Saved = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    assert_eq!(saved.ended.len(), ENDED_KEPT);
}
