use super::*;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

const BETA: &str = "io.github.dynnx.harborplus.beta";

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("pier-beta-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Roaming")).unwrap();
        std::fs::create_dir_all(dir.join("Local")).unwrap();
        Self(dir)
    }

    fn put(&self, path: &str, text: &str) {
        let path = self.0.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    /// A normal Pier that has been used.
    fn with_pier(name: &str) -> Self {
        let pc = Self::new(name);
        let settings = "Roaming/io.github.dynnx.harborplus";
        let web = "Local/io.github.dynnx.harborplus/EBWebView";
        for (path, text) in [
            (
                "settings.json",
                r#"{"harbor.settings":"{\"theme\":\"x\",\"traktAccessToken\":\"t\",\"streamCacheDir\":\"D:\\\\c\",\"folder\":\"C:\\\\Users\\\\a\\\\AppData\\\\Roaming\\\\io.github.dynnx.harborplus\\\\fonts\"}"}"#,
            ),
            (
                "secrets.json",
                r#"{"harbor.github.session.v1":"g","harbor.trakt.session.v1":"t","harbor.trakt.session.v1.p2":"t","harbor.mal.session.v1":"m","harbor.tvlink.identity.v1":"i","harbor.tvlink.vault.v1.x":"v","harbor.own-server.token.v1.a":"{\"access\":\"a\",\"refresh\":\"r\"}","harbor.own-server.token.v1.b":"plain","harbor.simkl.session.v1":"s","harbor.settings-secrets.v1":"{\"traktAccessToken\":\"t\",\"tmdbKey\":\"k\"}"}"#,
            ),
            (
                "user-data.json",
                r#"{"harbor.profiles.v1":"[1]","harbor.auto-download.v1":"[]","harbor.auto-download.v1.schedule":"{}"}"#,
            ),
            ("fonts/a.ttf", "f"),
            ("subling-storage.json", r#"{"words":1}"#),
            ("settings.json.tmp", "{\"half"),
            ("secrets.damaged.json", "x"),
            ("game-accounts/steam", "x"),
            ("games/transfers.json", "{}"),
            ("games/save-backups/a", "x"),
            ("games/retro-saves/p/a.sav", "save"),
            ("recordings.json", "[]"),
            ("spotify/credentials.json", "{}"),
            ("web-remote-token.txt", "token"),
        ] {
            pc.put(&format!("{settings}/{path}"), text);
        }
        for (path, text) in [
            ("Local State", "key"),
            ("Default/Network/Cookies", "cookies"),
            ("Default/Cache/big", "big"),
            ("Default/Local Storage/leveldb/000003.log", "profiles"),
            ("Default/Local Storage/leveldb/LOCK", ""),
            (
                "Default/IndexedDB/http_tauri.localhost_0.indexeddb.leveldb/1.ldb",
                "db",
            ),
        ] {
            pc.put(&format!("{web}/{path}"), text);
        }
        pc
    }

    fn files(&self, under: &str) -> BTreeMap<String, Vec<u8>> {
        let root = self.0.join(under);
        list_everything(&root)
            .into_iter()
            .map(|path| {
                let name = path
                    .strip_prefix(&root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                (name, std::fs::read(&path).unwrap())
            })
            .collect()
    }

    fn pier(&self) -> [BTreeMap<String, Vec<u8>>; 2] {
        [
            self.files(&format!("Roaming/{PIER}")),
            self.files(&format!("Local/{PIER}")),
        ]
    }

    fn json(&self, name: &str) -> Value {
        let path = self.0.join("Roaming").join(BETA).join(name);
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
    }

    fn start(&self) -> std::result::Result<Start, Stop> {
        self.start_with(&NORMAL)
    }

    fn start_with(&self, pc: &Pc) -> std::result::Result<Start, Stop> {
        import(&self.0.join("Roaming"), &self.0.join("Local"), BETA, pc)
    }

    /// Whatever happened before, one good start leaves exactly this.
    fn assert_taken_over(&self) {
        assert_eq!(
            self.files(&format!("Roaming/{BETA}"))
                .keys()
                .collect::<Vec<_>>(),
            [
                "first-start.json",
                "fonts/a.ttf",
                "games/retro-saves/p/a.sav",
                "secrets.json",
                "settings.json",
                "subling-storage.json",
                "user-data.json",
            ]
        );
        assert_eq!(
            self.files(&format!("Local/{BETA}"))
                .keys()
                .collect::<Vec<_>>(),
            [
                "EBWebView/Default/IndexedDB/http_tauri.localhost_0.indexeddb.leveldb/1.ldb",
                "EBWebView/Default/Local Storage/leveldb/000003.log",
            ]
        );
        assert!(was_copied(&self.0.join("Roaming"), BETA));
        assert!(!self.0.join(format!("Roaming/{BETA}.importing")).exists());
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn list_everything(at: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(at) else {
        return Vec::new();
    };
    entries
        .flat_map(|entry| {
            let path = entry.unwrap().path();
            if path.is_dir() {
                list_everything(&path)
            } else {
                vec![path]
            }
        })
        .collect()
}

fn copy(from: &Path, to: &Path) -> Result<u64> {
    std::fs::copy(from, to)
}
const NORMAL: Pc = Pc {
    open: &|| false,
    free: &|_| None,
    copy: &copy,
    step: &|_| Ok(()),
};

#[test]
fn takes_over_what_the_normal_pier_has_and_leaves_it_as_it_is() {
    let pc = Folder::with_pier("copy");
    let before = pc.pier();
    assert_eq!(pc.start().unwrap(), Start::Copied);
    pc.assert_taken_over();
    assert_eq!(pc.pier(), before);
}

#[test]
fn a_second_start_does_not_copy_again() {
    let pc = Folder::with_pier("again");
    pc.start().unwrap();
    pc.put(&format!("Roaming/{BETA}/settings.json"), "mine");
    pc.put(&format!("Roaming/{PIER}/fonts/b.ttf"), "new");
    // Not even while the normal Pier is open.
    let open = Pc {
        open: &|| true,
        ..NORMAL
    };
    assert_eq!(pc.start_with(&open).unwrap(), Start::Already);
    let ours = pc.files(&format!("Roaming/{BETA}"));
    assert_eq!(ours["settings.json"], b"mine");
    assert!(!ours.contains_key("fonts/b.ttf"));
}

#[test]
fn without_a_normal_pier_it_starts_empty_once() {
    let pc = Folder::new("missing");
    assert_eq!(pc.start().unwrap(), Start::Nothing);
    assert!(!was_copied(&pc.0.join("Roaming"), BETA));
    // Installed later: Pier Beta is in use by then.
    pc.put(&format!("Roaming/{PIER}/settings.json"), "{}");
    assert_eq!(pc.start().unwrap(), Start::Already);
}

#[test]
fn waits_while_the_normal_pier_is_open() {
    let pc = Folder::with_pier("open");
    let before = pc.files("");
    assert!(matches!(
        pc.start_with(&Pc {
            open: &|| true,
            ..NORMAL
        }),
        Err(Stop::Open)
    ));
    assert_eq!(pc.files(""), before);
    // Opened while the copy was being made.
    let asked = Cell::new(0);
    let opened = || {
        asked.set(asked.get() + 1);
        asked.get() > 1
    };
    assert!(matches!(
        pc.start_with(&Pc {
            open: &opened,
            ..NORMAL
        }),
        Err(Stop::Open)
    ));
    assert!(!pc.0.join("Roaming").join(BETA).exists());
    assert_eq!(pc.start().unwrap(), Start::Copied);
    pc.assert_taken_over();
}

#[test]
fn a_file_in_use_means_open_and_nothing_is_kept_of_it() {
    let pc = Folder::with_pier("in-use");
    let busy = |from: &Path, to: &Path| {
        if from.ends_with("000003.log") {
            return Err(Error::from_raw_os_error(33));
        }
        std::fs::copy(from, to)
    };
    assert!(matches!(
        pc.start_with(&Pc {
            copy: &busy,
            ..NORMAL
        }),
        Err(Stop::Open)
    ));
    assert!(!pc.0.join("Roaming").join(BETA).exists());
    assert_eq!(pc.start().unwrap(), Start::Copied);
    pc.assert_taken_over();
}

#[test]
fn a_change_during_the_copy_makes_it_copy_again() {
    let pc = Folder::with_pier("changed");
    let once = Cell::new(false);
    let file = format!("Roaming/{PIER}/subling-storage.json");
    let changes = |from: &Path, to: &Path| {
        let done = std::fs::copy(from, to);
        if from.ends_with("subling-storage.json") && !once.replace(true) {
            pc.put(&file, r#"{"words":22}"#);
        }
        done
    };
    assert_eq!(
        pc.start_with(&Pc {
            copy: &changes,
            ..NORMAL
        })
        .unwrap(),
        Start::Copied
    );
    pc.assert_taken_over();
    assert_eq!(pc.json("subling-storage.json")["words"], 22);

    let pc = Folder::with_pier("always-changing");
    let count = Cell::new(100);
    let changes = |from: &Path, to: &Path| {
        let done = std::fs::copy(from, to);
        if from.ends_with("subling-storage.json") {
            count.set(count.get() * 10);
            pc.put(&file, &format!(r#"{{"words":{}}}"#, count.get()));
        }
        done
    };
    assert!(matches!(
        pc.start_with(&Pc {
            copy: &changes,
            ..NORMAL
        }),
        Err(Stop::Open)
    ));
    assert!(!pc.0.join("Roaming").join(BETA).exists());
}

#[test]
fn a_file_copied_only_half_is_noticed() {
    let pc = Folder::with_pier("half");
    let half = |from: &Path, to: &Path| {
        if from.ends_with("a.sav") {
            std::fs::write(to, "sa")?;
            return Ok(2);
        }
        std::fs::copy(from, to)
    };
    assert!(matches!(
        pc.start_with(&Pc {
            copy: &half,
            ..NORMAL
        }),
        Err(Stop::Failed(_))
    ));
    assert!(!pc.0.join("Roaming").join(BETA).exists());
    pc.start().unwrap();
    pc.assert_taken_over();
}

#[test]
fn a_file_the_normal_pier_left_half_written_is_not_brought_along() {
    for name in ["secrets.json", "settings.json", "user-data.json"] {
        let pc = Folder::with_pier("unreadable");
        pc.put(
            &format!("Roaming/{PIER}/{name}"),
            r#"{"harbor.trakt.session.v1":"t"#,
        );
        let before = pc.pier();
        assert_eq!(pc.start().unwrap(), Start::Copied);
        let ours = pc.files(&format!("Roaming/{BETA}"));
        assert!(!ours.contains_key(name), "{name}");
        assert!(ours.contains_key("subling-storage.json"));
        assert_eq!(pc.pier(), before);
    }
}

#[test]
fn a_full_disk_stops_it_before_and_during_the_copy() {
    let pc = Folder::with_pier("full");
    let before = pc.files("");
    let little = Pc {
        free: &|_| Some(SPARE),
        ..NORMAL
    };
    assert!(matches!(pc.start_with(&little), Err(Stop::Full(need)) if need > SPARE));
    assert_eq!(pc.files(""), before);
    let full = |_: &Path, _: &Path| Err(Error::from_raw_os_error(112));
    assert!(matches!(
        pc.start_with(&Pc {
            copy: &full,
            ..NORMAL
        }),
        Err(Stop::Full(_))
    ));
    pc.start().unwrap();
    pc.assert_taken_over();
}

/// Import never tidies up after an error, so an error here is the same as the power going off.
#[test]
fn a_stop_at_any_step_starts_over_or_is_finished() {
    let steps = RefCell::new(Vec::new());
    let watch = |step: &str| {
        steps.borrow_mut().push(step.to_string());
        Ok(())
    };
    Folder::with_pier("steps")
        .start_with(&Pc {
            step: &watch,
            ..NORMAL
        })
        .unwrap();
    let steps = steps.into_inner();
    assert!(steps.len() >= 8, "{steps:?}");
    for name in steps {
        let pc = Folder::with_pier(&format!("stop-{name}"));
        let before = pc.pier();
        let dies = |step: &str| {
            if step == name {
                Err(Error::other("power off"))
            } else {
                Ok(())
            }
        };
        let first = pc.start_with(&Pc {
            step: &dies,
            ..NORMAL
        });
        if name == "done" {
            assert_eq!(first.unwrap(), Start::Copied);
            assert_eq!(pc.start().unwrap(), Start::Already);
        } else {
            first.unwrap_err();
            assert!(!pc.0.join("Roaming").join(BETA).exists(), "{name}");
            assert_eq!(pc.start().unwrap(), Start::Copied, "{name}");
        }
        pc.assert_taken_over();
        assert_eq!(pc.pier(), before, "{name}");
    }
}

#[test]
fn what_is_ours_without_the_mark_is_set_aside_not_deleted() {
    let pc = Folder::with_pier("aside");
    pc.put(&format!("Roaming/{BETA}/settings.json"), "older");
    pc.put(&format!("Local/{BETA}/EBWebView/x"), "older");
    pc.put(&format!("Local/{BETA}/notification-icon.png"), "icon");
    pc.start().unwrap();
    assert_eq!(
        pc.files(&format!("Roaming/{BETA}.before-1"))["settings.json"],
        b"older"
    );
    assert_eq!(
        pc.files(&format!("Local/{BETA}/EBWebView.before-1"))["x"],
        b"older"
    );
    assert!(!pc
        .files(&format!("Local/{BETA}/EBWebView"))
        .contains_key("x"));
}

#[test]
fn sign_ins_that_change_with_each_use_stay_with_the_normal_pier() {
    let pc = Folder::with_pier("secrets");
    pc.start().unwrap();
    let secrets = pc.json("secrets.json");
    let kept: Vec<_> = secrets.as_object().unwrap().keys().cloned().collect();
    assert_eq!(
        kept,
        [
            "harbor.github.session.v1",
            "harbor.own-server.token.v1.b",
            "harbor.settings-secrets.v1",
            "harbor.simkl.session.v1",
        ]
    );
    assert_eq!(secrets["harbor.settings-secrets.v1"], r#"{"tmdbKey":"k"}"#);
    let data = pc.json("user-data.json");
    assert_eq!(
        data.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["harbor.profiles.v1"]
    );
}

#[test]
fn paths_into_the_normal_piers_folder_become_ours() {
    let pc = Folder::with_pier("paths");
    pc.start().unwrap();
    let text = pc.json("settings.json")["harbor.settings"]
        .as_str()
        .unwrap()
        .to_string();
    let inside: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(inside["theme"], "x");
    assert!(inside.get("traktAccessToken").is_none());
    // In a shared folder one app would empty what the other is playing from.
    assert!(inside.get("streamCacheDir").is_none());
    assert_eq!(
        inside["folder"],
        r"C:\Users\a\AppData\Roaming\io.github.dynnx.harborplus.beta\fonts"
    );

    let to = |text: &str| in_our_folder(text, BETA);
    assert_eq!(
        to(r"C:\a\io.github.dynnx.harborplus").unwrap(),
        format!(r"C:\a\{BETA}")
    );
    assert_eq!(
        to("a%5Cio.github.dynnx.harborplus%5cb").unwrap(),
        format!("a%5C{BETA}%5cb")
    );
    assert_eq!(
        to("é/io.github.dynnx.harborplus/é/io.github.dynnx.harborplus/").unwrap(),
        format!("é/{BETA}/é/{BETA}/")
    );
    for same in [
        "io.github.dynnx.harborplus",
        r"C:\io.github.dynnx.harborplus.check\a",
        r"C:\io.github.dynnx.harborplus.beta\a",
        "/io.github.dynnx.harborplusé",
        r"D:\Videos\a.mkv",
    ] {
        assert_eq!(to(same), None, "{same}");
    }
}

#[test]
fn covers_in_the_music_list_are_ours_too() {
    let pc = Folder::with_pier("music");
    let db = pc.0.join(format!("Roaming/{PIER}/music.db"));
    let open = |path: &Path| rusqlite::Connection::open(path).unwrap();
    open(&db)
        .execute_batch(
            r#"CREATE TABLE "a b" (id INTEGER PRIMARY KEY, art TEXT, n);
               INSERT INTO "a b" VALUES (1, 'C:\x\io.github.dynnx.harborplus\music\covers\1.jpg', 5),
                                        (2, 'D:\Music\2.jpg', NULL);"#,
        )
        .unwrap();
    let before = std::fs::read(&db).unwrap();
    pc.start().unwrap();
    let art: Vec<String> = open(&pc.0.join(format!("Roaming/{BETA}/music.db")))
        .prepare(r#"SELECT art FROM "a b" ORDER BY id"#)
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(|row| row.unwrap())
        .collect();
    assert_eq!(
        art,
        [
            r"C:\x\io.github.dynnx.harborplus.beta\music\covers\1.jpg",
            r"D:\Music\2.jpg"
        ]
    );
    assert_eq!(std::fs::read(&db).unwrap(), before);
}
