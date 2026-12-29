use super::*;

const PROFILE: &str = "stages";

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("archive-stages-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("games")).unwrap();
        fs::create_dir_all(root.join("state")).unwrap();
        Self(root)
    }
    fn games(&self) -> PathBuf {
        self.0.join("games")
    }
    fn source(&self, name: &str) -> String {
        self.0.join(name).to_string_lossy().into()
    }
    /// A partial folder as a forced quit leaves it.
    fn folder(&self, name: &str) -> PathBuf {
        let path = self.games().join(name);
        fs::create_dir_all(path.join("Game")).unwrap();
        fs::write(path.join("Game/half.bin"), b"half").unwrap();
        path
    }
    fn stage(&self) -> PathBuf {
        self.folder(&format!(".harbor-extract-{}", uuid::Uuid::new_v4()))
    }
    /// The app starts after it was ended while it unpacked into this folder.
    fn restart(&self, stage: &Path, source: &str) -> (Arc<Archives>, String) {
        let id = uuid::Uuid::new_v4().to_string();
        let store = serde_json::json!({"version": 1, "jobs": [{
            "id": id, "profile": PROFILE, "source": source, "originSource": source,
            "name": "Unpacked", "game": null,
            "destination": self.games().join("Unpacked"), "stage": stage,
            "status": "running", "progress": null, "receipt": null, "error": null,
            "startedAt": 1, "updatedAt": 1
        }]});
        fs::write(self.0.join("state/jobs.json"), store.to_string()).unwrap();
        (self.load(), id)
    }
    fn load(&self) -> Arc<Archives> {
        Archives::load(self.0.join("state"), |_| {}).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_start_keeps_the_partial_folder_and_removing_the_entry_takes_it() {
    let fixture = Fixture::new();
    let stage = fixture.stage();
    let stranger = fixture.stage();
    let (manager, id) = fixture.restart(&stage, &fixture.source("a.zip"));
    assert!(stage.join("Game/half.bin").is_file());
    assert_eq!(
        manager.list(PROFILE).unwrap()[0].stage.as_deref(),
        stage.to_str()
    );
    manager.remove(PROFILE, &id).unwrap();
    assert!(!stage.exists());
    assert!(manager.list(PROFILE).unwrap().is_empty());
    assert!(
        stranger.join("Game/half.bin").is_file(),
        "a folder in no record stays"
    );
}

#[test]
fn a_finished_game_loses_no_file_and_an_unfinished_try_only_its_own_folder() {
    let fixture = Fixture::new();
    let source = fixture.source("a.zip");
    fs::write(&source, b"download").unwrap();
    let game = fixture.folder("Unpacked");
    let (first, second, left) = (fixture.stage(), fixture.stage(), fixture.stage());
    let ids = [(); 3].map(|_| uuid::Uuid::new_v4().to_string());
    let entry = |id: &str, status: &str, stage: &Path| {
        let receipt = (status == "complete").then(|| {
            serde_json::json!({"source": source, "destination": game,
                "sha256": "a".repeat(64), "files": 1, "bytes": 4})
        });
        serde_json::json!({
            "id": id, "profile": PROFILE, "source": source, "originSource": source,
            "name": "Unpacked", "game": null, "destination": game, "stage": stage,
            "status": status, "progress": null, "receipt": receipt, "error": null,
            "startedAt": 1, "updatedAt": 1
        })
    };
    let store = serde_json::json!({"version": 1, "jobs": [
        entry(&ids[0], "complete", &left),
        entry(&ids[1], "interrupted", &first),
        entry(&ids[2], "interrupted", &second),
    ]});
    fs::write(fixture.0.join("state/jobs.json"), store.to_string()).unwrap();
    let manager = fixture.load();
    let there = || [&game, &left, &first, &second].map(|path| path.join("Game/half.bin").is_file());

    manager.remove(PROFILE, &ids[0]).unwrap();
    assert_eq!(there(), [true, true, true, true]);
    manager.remove(PROFILE, &ids[1]).unwrap();
    assert_eq!(there(), [true, true, false, true]);
    assert!(!first.exists());
    assert_eq!(fs::read(&source).unwrap(), b"download");
    assert_eq!(manager.list(PROFILE).unwrap().len(), 1);
}

#[test]
fn a_record_that_names_another_folder_removes_nothing() {
    let fixture = Fixture::new();
    let elsewhere = fixture
        .0
        .join(format!(".harbor-extract-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&elsewhere).unwrap();
    for folder in [
        fixture.folder("My saves"),
        fixture.folder(".harbor-extract-"),
        fixture.folder(".harbor-extract-mine"),
        fixture.folder(".harbor-extract-00000000000000000000000000000000"),
        elsewhere,
        fixture.games(),
        fixture.games().join(".."),
    ] {
        let (manager, id) = fixture.restart(&folder, &fixture.source("a.zip"));
        manager.remove(PROFILE, &id).unwrap();
        assert!(folder.is_dir(), "{folder:?}");
        assert!(manager.list(PROFILE).unwrap().is_empty());
    }
}

#[cfg(unix)]
#[test]
fn links_are_not_followed() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let own = fixture.folder("My saves");
    // The folder itself is a link.
    let link = fixture
        .games()
        .join(format!(".harbor-extract-{}", uuid::Uuid::new_v4()));
    symlink(&own, &link).unwrap();
    let (manager, id) = fixture.restart(&link, &fixture.source("a.zip"));
    manager.remove(PROFILE, &id).unwrap();
    assert!(own.join("Game/half.bin").is_file());
    assert!(fs::symlink_metadata(&link).is_ok());
    // A link inside it.
    let stage = fixture.stage();
    symlink(&own, stage.join("Game/link")).unwrap();
    let (manager, id) = fixture.restart(&stage, &fixture.source("a.zip"));
    manager.remove(PROFILE, &id).unwrap();
    assert!(!stage.exists());
    assert!(own.join("Game/half.bin").is_file());
}

#[test]
fn a_folder_on_a_drive_that_is_away_goes_when_the_drive_is_back() {
    let fixture = Fixture::new();
    let stage = fixture.stage();
    let (manager, id) = fixture.restart(&stage, &fixture.source("a.zip"));
    let away = fixture.0.join("away");
    fs::rename(fixture.games(), &away).unwrap();
    manager.remove(PROFILE, &id).unwrap();
    assert!(manager.list(PROFILE).unwrap().is_empty());
    let manager = fixture.load();
    manager.clear_removed();
    fs::rename(&away, fixture.games()).unwrap();
    assert!(stage.join("Game/half.bin").is_file());
    assert!(manager.list(PROFILE).unwrap().is_empty());
    let manager = fixture.load();
    manager.clear_removed();
    assert!(!stage.exists());
    let text = fs::read_to_string(fixture.0.join("state/jobs.json")).unwrap();
    assert!(!text.contains("harbor-extract"), "{text}");
}
