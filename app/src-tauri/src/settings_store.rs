use tauri::Manager;

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

#[tauri::command]
pub fn settings_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_kept(&settings_path(&app)?)
}

// Flushed before the rename, so a power loss leaves the old file or the new one, never an empty one.
pub(crate) fn write_atomic(path: &std::path::Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let tmp = path.with_extension("json.tmp");
    let mut file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    file.write_all(content.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    drop(file);
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn settings_write(app: tauri::AppHandle, content: String) -> Result<(), String> {
    write_atomic(&settings_path(&app)?, &content)?;
    #[cfg(desktop)]
    crate::fs_scope::allow_settings_content(&app, &content);
    Ok(())
}

fn secrets_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("secrets.json"))
}

#[tauri::command]
pub fn secrets_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_kept(&secrets_path(&app)?)
}

/// Sign-ins that only this side writes. The page got its copy of them at the start and never looks again.
const OWN_SECRETS: &[&str] = &["harbor.spotify.", "harbor.subsonic.v1."];
static SECRETS: std::sync::Mutex<()> = std::sync::Mutex::new(());

type Entries = serde_json::Map<String, serde_json::Value>;

#[tauri::command]
pub fn secrets_write(app: tauri::AppHandle, content: String) -> Result<(), String> {
    write_page_secrets(&secrets_path(&app)?, &content)
}

/// The page writes the whole file. What is ours stays as it is in the file.
fn write_page_secrets(path: &std::path::Path, content: &str) -> Result<(), String> {
    let _one = SECRETS.lock().unwrap_or_else(|held| held.into_inner());
    let mut items: Entries = serde_json::from_str(content).map_err(|e| e.to_string())?;
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        // The page tries again.
        Err(e) => return Err(e.to_string()),
    };
    // Without a file, or with a damaged one, the page's copy is the best there is.
    if let Ok(held) = serde_json::from_slice::<Entries>(&bytes) {
        let is_own = |key: &String| OWN_SECRETS.iter().any(|own| key.starts_with(own));
        items.retain(|key, _| !is_own(key));
        items.extend(held.into_iter().filter(|(key, _)| is_own(key)));
    }
    write_atomic(
        path,
        &serde_json::to_string(&items).map_err(|e| e.to_string())?,
    )
}

/// Changes some entries of secrets.json, with nobody else writing in between.
#[cfg(all(desktop, feature = "music"))]
pub(crate) fn change_secrets(
    app: &tauri::AppHandle,
    change: impl FnOnce(&mut Entries),
) -> Result<(), String> {
    let path = secrets_path(app)?;
    let _one = SECRETS.lock().unwrap_or_else(|held| held.into_inner());
    let mut items: Entries = read_kept(&path)?
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default();
    change(&mut items);
    write_atomic(
        &path,
        &serde_json::to_string(&items).map_err(|e| e.to_string())?,
    )
}

// Dev builds keep their own WebView storage, so they mirror it into their own file.
const USER_DATA_FILE: &str = if cfg!(debug_assertions) {
    "user-data.dev.json"
} else {
    "user-data.json"
};

fn user_data_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(USER_DATA_FILE))
}

// Returned as it is: the frontend decides what a corrupt file means. It then writes a new one over
// it, so a copy is made first; without that copy the read fails and nothing is written.
fn read_kept(path: &std::path::Path) -> Result<Option<String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let whole = serde_json::from_slice::<serde_json::Map<String, serde_json::Value>>(&bytes);
    if !bytes.is_empty() && whole.is_err() {
        keep_damaged(path, &bytes)?;
    }
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

/// `user-data.json` goes to `user-data.damaged.json`, then `-2` and `-3`; after that the last one
/// is replaced, so the first copies stay.
fn keep_damaged(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let places = ["", "-2", "-3"].map(|n| path.with_file_name(format!("{stem}.damaged{n}.json")));
    if places
        .iter()
        .any(|p| std::fs::read(p).is_ok_and(|held| held == bytes))
    {
        return Ok(());
    }
    let free = places.iter().find(|p| !p.exists()).unwrap_or(&places[2]);
    // A copy keeps who may read the file, which matters for secrets.json.
    std::fs::copy(path, free)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

// Durable copy of the localStorage keys listed in src/lib/durable-store.ts, as one JSON object.
#[tauri::command]
pub fn user_data_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_kept(&user_data_path(&app)?)
}

#[tauri::command]
pub fn user_data_write(app: tauri::AppHandle, content: String) -> Result<(), String> {
    write_atomic(&user_data_path(&app)?, &content)
}

// All that Android backs up to the person's Google account, see src/lib/google-backup.ts.
#[cfg(mobile)]
#[tauri::command]
pub fn google_backup_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_kept(&user_data_path(&app)?.with_file_name("google-backup.json"))
}

#[cfg(mobile)]
#[tauri::command]
pub fn google_backup_write(app: tauri::AppHandle, content: String) -> Result<(), String> {
    write_atomic(&user_data_path(&app)?.with_file_name("google-backup.json"), &content)
}

#[cfg(all(desktop, feature = "music"))]
pub(crate) fn secret_value(app: &tauri::AppHandle, key: &str) -> Result<Option<String>, String> {
    let Some(content) = secrets_read(app.clone())? else {
        return Ok(None);
    };
    let value =
        serde_json::from_str::<serde_json::Value>(&content).map_err(|error| error.to_string())?;
    Ok(value
        .as_object()
        .and_then(|items| items.get(key))
        .and_then(serde_json::Value::as_str)
        .map(str::to_string))
}

pub fn read_torrents_disabled(app: &tauri::AppHandle) -> bool {
    let Ok(path) = settings_path(app) else {
        return false;
    };
    let Ok(s) = std::fs::read_to_string(&path) else {
        return false;
    };
    parse_torrents_disabled(&s)
}

pub fn read_defer_torrent_engine(app: &tauri::AppHandle) -> bool {
    let Ok(path) = settings_path(app) else {
        return false;
    };
    let Ok(s) = std::fs::read_to_string(&path) else {
        return false;
    };
    parse_bool_flag(&s, "deferTorrentEngine")
}

fn parse_torrents_disabled(json: &str) -> bool {
    parse_bool_flag(json, "torrentsDisabled")
}

fn parse_bool_flag(json: &str, key: &str) -> bool {
    let needle = format!("\"{}\"", key);
    let Some(idx) = json.find(&needle) else {
        return false;
    };
    let rest = &json[idx + needle.len()..];
    let mut chars = rest.chars().peekable();
    while let Some(c) = chars.peek() {
        if c.is_whitespace() || *c == ':' {
            chars.next();
        } else {
            break;
        }
    }
    matches!(chars.next(), Some('t') | Some('T'))
}

#[cfg(test)]
mod tests {
    use super::{read_kept, write_atomic, write_page_secrets};

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let base = std::env::var_os("HARBOR_TEST_ROOT")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let dir = base.join(format!("harbor-user-data-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn user_data_missing_file_reads_as_none() {
        let dir = temp_dir("missing");
        assert_eq!(read_kept(&dir.join("user-data.json")), Ok(None));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn user_data_write_then_read_round_trips_and_leaves_no_temp_file() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("user-data.json");
        let content = r#"{"harbor.watchevents.v1.p1":"[{\"id\":\"tt0903747\"}]"}"#;
        write_atomic(&path, content).unwrap();
        write_atomic(&path, content).unwrap();
        assert_eq!(read_kept(&path), Ok(Some(content.to_string())));
        assert!(!path.with_extension("json.tmp").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn user_data_corrupt_file_is_returned_unchanged_for_the_frontend_to_rebuild() {
        let dir = temp_dir("corrupt");
        let path = dir.join("user-data.json");
        for corrupt in ["", "{\"harbor.watchevents.v1.p1\": \"[{\\\"id", "[1,2]"] {
            std::fs::write(&path, corrupt).unwrap();
            assert_eq!(read_kept(&path), Ok(Some(corrupt.to_string())));
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_page_never_writes_over_a_sign_in_of_this_side() {
        let dir = temp_dir("own-secrets");
        let path = dir.join("secrets.json");
        // Nothing there yet.
        write_page_secrets(&path, r#"{"harbor.trakt.session.v1":"old"}"#).unwrap();
        std::fs::write(
            &path,
            r#"{"harbor.trakt.session.v1":"old","harbor.spotify.v1.webToken":"new"}"#,
        )
        .unwrap();
        let read = || {
            serde_json::from_str::<serde_json::Value>(&read_kept(&path).unwrap().unwrap()).unwrap()
        };
        // An older token, and one that was signed out meanwhile.
        write_page_secrets(
            &path,
            r#"{"harbor.trakt.session.v1":"t","harbor.spotify.v1.webToken":"old","harbor.subsonic.v1.token":"gone"}"#,
        )
        .unwrap();
        assert_eq!(
            read(),
            serde_json::json!({"harbor.trakt.session.v1":"t","harbor.spotify.v1.webToken":"new"})
        );
        // What the page takes off is off.
        write_page_secrets(&path, "{}").unwrap();
        assert_eq!(
            read(),
            serde_json::json!({"harbor.spotify.v1.webToken":"new"})
        );
        // Spotify's own app keeps its settings under another name.
        std::fs::write(&path, r#"{"harbor.spotify.soloist.v1.apiKey":"k"}"#).unwrap();
        write_page_secrets(&path, "{}").unwrap();
        assert_eq!(
            read(),
            serde_json::json!({"harbor.spotify.soloist.v1.apiKey":"k"})
        );
        // A file that can't be read now is left alone.
        let folder = dir.join("closed.json");
        std::fs::create_dir(&folder).unwrap();
        assert!(write_page_secrets(&folder, "{}").is_err());
        // A damaged file is replaced.
        std::fs::write(&path, "{ cut").unwrap();
        write_page_secrets(&path, r#"{"harbor.spotify.v1.webToken":"held"}"#).unwrap();
        assert_eq!(
            read(),
            serde_json::json!({"harbor.spotify.v1.webToken":"held"})
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_file_is_kept_beside_the_new_one() {
        let dir = temp_dir("damaged");
        let path = dir.join("user-data.json");
        let first = b"{\"harbor.watchlist.v1\": \"[{\\\"id\\\"".as_slice();
        std::fs::write(&path, first).unwrap();
        read_kept(&path).unwrap();
        // The same damage read again makes no second copy.
        read_kept(&path).unwrap();
        write_atomic(&path, "{}").unwrap();
        read_kept(&path).unwrap();
        assert_eq!(
            std::fs::read(dir.join("user-data.damaged.json")).unwrap(),
            first
        );
        assert!(!dir.join("user-data.damaged-2.json").exists());
        std::fs::write(&path, "again").unwrap();
        read_kept(&path).unwrap();
        assert_eq!(
            std::fs::read(dir.join("user-data.damaged.json")).unwrap(),
            first
        );
        assert_eq!(
            std::fs::read(dir.join("user-data.damaged-2.json")).unwrap(),
            b"again"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn bytes_that_are_not_text_are_kept_and_still_answered() {
        let dir = temp_dir("bytes");
        let path = dir.join("user-data.json");
        std::fs::write(&path, [b'{', 0xff, 0, b'}']).unwrap();
        assert!(read_kept(&path).unwrap().is_some());
        assert_eq!(
            std::fs::read(dir.join("user-data.damaged.json")).unwrap(),
            [b'{', 0xff, 0, b'}']
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
