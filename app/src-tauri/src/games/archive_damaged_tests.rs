use super::*;
use std::collections::BTreeMap;

const PROFILE: &str = "damaged";

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("archive-damaged-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("state")).unwrap();
        fs::create_dir_all(root.join("games")).unwrap();
        Self(root)
    }
    fn list(&self) -> PathBuf {
        self.0.join("state/jobs.json")
    }
    fn job(&self, id: &str) -> ArchiveJob {
        let source = self.0.join("a.zip").to_string_lossy().into_owned();
        let folder = self.0.join(format!("games/.harbor-extract-{id}"));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("half.bin"), b"half").unwrap();
        serde_json::from_value(serde_json::json!({
            "id": id, "profile": PROFILE, "source": source, "originSource": source,
            "name": "Unpacked 雨",
            "game": {"id": "game:1", "name": "Game", "artwork": null, "logo": null,
                "sourceName": null, "contentKind": null},
            "destination": self.0.join("games/Unpacked"), "stage": folder,
            "status": "interrupted", "progress": null, "receipt": null,
            "error": "archive_interrupted", "startedAt": 1, "updatedAt": 1
        }))
        .unwrap()
    }
    fn load(&self) -> Result<Arc<Archives>> {
        Archives::load(self.0.join("state"), |_| {})
    }
    fn state(&self) -> BTreeMap<String, Vec<u8>> {
        fs::read_dir(self.0.join("state"))
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.is_file())
            .map(|path| {
                let name = path.file_name().unwrap().to_string_lossy().into_owned();
                (name, fs::read(path).unwrap())
            })
            .collect()
    }
    /// The damaged files kept so far.
    fn kept(&self) -> Vec<Vec<u8>> {
        self.state()
            .into_iter()
            .filter(|(name, _)| name.starts_with("jobs-damaged-"))
            .map(|(_, bytes)| bytes)
            .collect()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn ids(count: usize) -> Vec<String> {
    (0..count)
        .map(|_| uuid::Uuid::new_v4().to_string())
        .collect()
}
fn whole(jobs: Vec<ArchiveJob>) -> Vec<u8> {
    serde_json::to_vec(&Store { version: 1, jobs }).unwrap()
}
fn listed(manager: &Archives) -> Vec<String> {
    let jobs = manager.list(PROFILE).unwrap();
    jobs.into_iter().map(|job| job.id).collect()
}
fn place(bytes: &[u8], text: &str) -> usize {
    let mut parts = bytes.windows(text.len());
    parts.position(|part| part == text.as_bytes()).unwrap()
}
fn refused(fixture: &Fixture) -> bool {
    fixture.load().err() == Some("archive_store")
}

#[test]
fn a_damaged_list_is_kept_aside_and_its_readable_entries_go_on() {
    let ids = ids(3);
    let entry = |id: &str| format!("{{\"id\":\"{id}\"");
    let cut = |bytes: &[u8]| bytes[..place(bytes, &entry(&ids[2])) + 150].to_vec();
    let broken_middle = |bytes: &[u8]| {
        let mut bytes = bytes.to_vec();
        let at = place(&bytes, &entry(&ids[1])) + 60;
        bytes[at..at + 8].copy_from_slice(b"\0\0\0\0\xff\0\0\0");
        bytes
    };
    let one_wrong = |bytes: &[u8]| {
        let mut store: serde_json::Value = serde_json::from_slice(bytes).unwrap();
        store["jobs"][0]["status"] = "??".into();
        serde_json::to_vec_pretty(&store).unwrap()
    };
    let nothing = |_: &[u8]| Vec::new();
    let zeros = |bytes: &[u8]| vec![0; bytes.len()];
    let cases: [(&str, &dyn Fn(&[u8]) -> Vec<u8>, &[usize]); 5] = [
        ("cut", &cut, &[0, 1]),
        ("broken middle", &broken_middle, &[0, 2]),
        ("one wrong entry", &one_wrong, &[1, 2]),
        ("empty file", &nothing, &[]),
        ("zeros", &zeros, &[]),
    ];
    for (name, damage, expected) in cases {
        let fixture = Fixture::new();
        let bytes = whole(ids.iter().map(|id| fixture.job(id)).collect());
        let bad = damage(&bytes);
        fs::write(fixture.list(), &bad).unwrap();
        let expected: Vec<_> = expected.iter().map(|at| ids[*at].clone()).collect();
        let manager = fixture
            .load()
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        assert_eq!(listed(&manager), expected, "{name}");
        assert_eq!(fixture.kept(), [bad.clone()], "{name}");
        // From now on it is an ordinary list again.
        assert_eq!(listed(&fixture.load().unwrap()), expected, "{name}");
        assert_eq!(fixture.kept().len(), 1, "{name}");
        // Damaged once more: the earlier copy stays too.
        fs::write(fixture.list(), b"{\"version\":1,").unwrap();
        assert!(listed(&fixture.load().unwrap()).is_empty());
        let kept = fixture.kept();
        assert_eq!(kept.len(), 2, "{name}");
        assert!(kept.contains(&bad), "{name}");
        // Lost entry or not, no folder is touched.
        for id in &ids {
            let half = format!("games/.harbor-extract-{id}/half.bin");
            assert!(fixture.0.join(half).is_file(), "{name}");
        }
    }
}

#[test]
fn a_newer_list_or_an_unreadable_disk_changes_nothing() {
    let fixture = Fixture::new();
    let text = String::from_utf8(whole(vec![fixture.job(&ids(1)[0])])).unwrap();
    let newer = text.replacen("\"version\":1", "\"version\":2", 1);
    let cut = newer[..newer.len() / 2].to_owned();
    let other = String::from("{\"version\": 3, \"entries\": {}}");
    for bytes in [newer, cut, other] {
        fs::write(fixture.list(), &bytes).unwrap();
        assert!(refused(&fixture) && refused(&fixture));
        let state = fixture.state();
        assert_eq!(state.len(), 1);
        assert_eq!(state["jobs.json"], bytes.as_bytes());
    }
    // Not a file at all: reading fails.
    fs::remove_file(fixture.list()).unwrap();
    fs::create_dir(fixture.list()).unwrap();
    assert!(refused(&fixture));
    assert!(fixture.list().is_dir());
    assert!(fixture.state().is_empty());
}

#[cfg(unix)]
#[test]
fn without_permission_to_read_or_to_keep_the_file_nothing_changes() {
    use std::os::unix::fs::PermissionsExt;
    let allow = |path: &std::path::Path, mode| {
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap()
    };
    let bad = b"{\"version\":1,";
    let fixture = Fixture::new();
    let state = fixture.0.join("state");
    fs::write(fixture.list(), bad).unwrap();
    allow(&fixture.list(), 0o000);
    if File::open(fixture.list()).is_ok() {
        return; // The root user may read everything.
    }
    let unreadable = refused(&fixture);
    allow(&fixture.list(), 0o600);
    assert!(unreadable);
    allow(&state, 0o500);
    let locked = refused(&fixture);
    allow(&state, 0o700);
    assert!(locked);
    assert_eq!(fixture.state().len(), 1);
    assert_eq!(fs::read(fixture.list()).unwrap(), bad);
    // As soon as it can be kept, Games works again.
    assert!(fixture.load().is_ok());
    assert_eq!(fixture.kept(), [bad.to_vec()]);
}
