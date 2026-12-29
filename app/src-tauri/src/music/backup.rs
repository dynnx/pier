//! The songs a person liked and played last, and their own playlists, as one text for a backup.
//!
//! The text has no keys and no sign-ins, and no address a stream was found at. Putting it back only
//! adds: whatever is in the database already stays as it is.

use super::db::{upsert_track_in_transaction, MusicDb};
use super::library::unique_remote_playlist_name;
use super::{duration_label, MusicTrack};
use rusqlite::{params, Connection, OpenFlags, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::time::Duration;

const RECENTS: usize = 50;
/// A cover can be the picture itself. One that long would be most of the file.
const LONGEST_COVER: usize = 2000;

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(number: &usize) -> bool {
    *number == 0
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Library {
    /// How many songs could not go along, for whoever makes the file. It goes first, so that it can
    /// be read without all the rest.
    #[serde(skip_serializing_if = "is_zero")]
    left_out: usize,
    songs: Vec<Song>,
    /// The id of a song and when it was liked, in milliseconds.
    liked: Vec<(String, i64)>,
    recents: Vec<(String, i64)>,
    playlists: Vec<Playlist>,
}

#[derive(Serialize, Deserialize)]
struct Song {
    id: String,
    connector: String,
    source: String,
    title: String,
    artist: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    album: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    artwork: String,
    #[serde(default)]
    seconds: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    explicit: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Playlist {
    id: String,
    name: String,
    created: i64,
    updated: i64,
    /// The playlist of a service that this one follows: connector, id there, last time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<(String, String, i64)>,
    songs: Vec<(String, i64)>,
}

fn text(error: rusqlite::Error) -> String {
    // The error for a file that does not open names the file, and so the person.
    match error.sqlite_error_code() {
        Some(code) => format!("Music database: {code:?}"),
        None => "Music database can't be read".to_string(),
    }
}

/// `None` when there is no database, an error when there is one that can't be read.
fn open(path: &Path) -> Result<Option<Connection>, String> {
    let size = match std::fs::metadata(path) {
        Ok(file) => file.len(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Music database: {:?}", error.kind())),
    };
    if size == 0 {
        return Err("Music database is an empty file".to_string());
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let mut connection = Connection::open_with_flags(path, flags).map_err(text)?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(text)?;
    let state = connection
        .query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0))
        .map_err(text)?;
    if state != "ok" {
        return Err("Music database is damaged".to_string());
    }
    // Without its tables it is not a new one either: the app makes them with the file.
    connection
        .query_row("SELECT COUNT(*) FROM music_tracks", [], |_| Ok(()))
        .map_err(text)?;
    MusicDb::configure(&mut connection)?;
    Ok(Some(connection))
}

const KEY_WORDS: [&str; 11] = [
    "token",
    "key",
    "auth",
    "pass",
    "pwd",
    "user",
    "secret",
    "sig",
    "session",
    "credential",
    "jwt",
];

fn names_a_key(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    matches!(name.as_str(), "u" | "p" | "t" | "s" | "pw")
        || KEY_WORDS.iter().any(|word| name.contains(word))
}

/// Whether an address can hold a key or a sign-in, itself or in an address inside it.
fn holds_key(address: &str) -> bool {
    if address.starts_with("data:") {
        return false;
    }
    let mut text = address.to_string();
    for _ in 0..5 {
        if shows_key(&text) {
            return true;
        }
        let inside = decoded(&text);
        if inside == text {
            return false;
        }
        text = inside;
    }
    true
}

/// `%3A` and the like as the letters they stand for.
fn decoded(text: &str) -> String {
    let mut parts = text.split('%');
    let mut out = parts.next().unwrap_or_default().to_string();
    for part in parts {
        let code = part
            .get(..2)
            .filter(|code| code.bytes().all(|b| b.is_ascii_hexdigit()));
        match code.and_then(|code| u8::from_str_radix(code, 16).ok()) {
            Some(letter) => {
                out.push(char::from(letter));
                out.push_str(&part[2..]);
            }
            None => {
                out.push('%');
                out.push_str(part);
            }
        }
    }
    out
}

fn shows_key(address: &str) -> bool {
    let site_of = |text: &str| -> bool {
        let end = text.find(['/', '?', '#']).unwrap_or(text.len());
        text[..end].contains('@')
    };
    let end = address.find(['/', '?', '#', '\\']).unwrap_or(address.len());
    let start = &address[..end];
    let login = start.find('@').is_some_and(|at| start[..at].contains(':'));
    login
        || address.split("//").skip(1).any(site_of)
        || address
            .split(['?', '&', ';', '#'])
            .skip(1)
            .filter_map(|pair| pair.split_once('='))
            .any(|(name, _)| !name.contains('/') && names_a_key(name))
}

/// The same for the address a song plays from. Such an address can hold a key under any name, or
/// as a part of the path.
fn stream_holds_key(address: &str) -> bool {
    let is_key = |part: &str| {
        part.len() >= 24
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '='))
            && part.chars().any(|c| c.is_ascii_digit())
            && part.chars().any(|c| c.is_ascii_alphabetic())
    };
    if !address.contains("://") && !address.starts_with("//") {
        return false;
    }
    holds_key(address)
        || url::Url::parse(address).map_or(true, |address| {
            address.query().is_some() || address.path().split('/').any(is_key)
        })
}

fn rows<T>(
    connection: &Connection,
    sql: &str,
    read: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, String> {
    let mut statement = connection.prepare(sql).map_err(text)?;
    let rows = statement.query_map([], read).map_err(text)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(text)
}

fn collect(connection: &Connection) -> Result<Library, String> {
    let pair =
        |row: &rusqlite::Row<'_>| Ok((row.get(0)?, row.get::<_, Option<i64>>(1)?.unwrap_or(0)));
    let songs = rows(
        connection,
        "SELECT id, connector, source_id, title, artist, album, artwork, duration_seconds, media_kind, explicit, version
         FROM music_tracks WHERE id IN (
           SELECT track_id FROM music_liked UNION SELECT track_id FROM music_recents
           UNION SELECT track_id FROM playlist_tracks) ORDER BY id",
        |row| {
            Ok(Song {
                id: row.get(0)?,
                connector: row.get(1)?,
                source: row.get(2)?,
                title: row.get(3)?,
                artist: row.get(4)?,
                album: row.get(5)?,
                artwork: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                seconds: row.get::<_, Option<i64>>(7)?.unwrap_or(0).max(0) as u64,
                kind: row.get(8)?,
                explicit: row.get(9)?,
                version: row.get(10)?,
            })
        },
    )?;
    // A song that plays from an address with a key can't go along without the key.
    let (songs, left_out): (Vec<_>, Vec<_>) = songs
        .into_iter()
        .partition(|song| !stream_holds_key(&song.source) && !stream_holds_key(&song.id));
    let left_out: HashSet<String> = left_out.into_iter().map(|song| song.id).collect();
    let songs = songs
        .into_iter()
        .map(|mut song| {
            if song.artwork.len() > LONGEST_COVER || holds_key(&song.artwork) {
                song.artwork.clear();
            }
            song
        })
        .collect();
    let goes = |entry: &(String, i64)| !left_out.contains(&entry.0) && !stream_holds_key(&entry.0);

    let mut liked = rows(
        connection,
        "SELECT track_id, CAST(liked_at AS INTEGER) FROM music_liked ORDER BY 2 DESC, 1",
        pair,
    )?;
    liked.retain(goes);
    let mut recents = rows(
        connection,
        "SELECT r.track_id, CAST(r.played_at AS INTEGER) FROM music_recents r
         JOIN music_tracks t ON t.id = r.track_id ORDER BY 2 DESC, 1",
        pair,
    )?;
    recents.retain(goes);

    let mut in_playlist: HashMap<String, Vec<(String, i64)>> = HashMap::new();
    for (playlist, song) in rows(
        connection,
        "SELECT p.playlist_id, p.track_id, CAST(d.added_at AS INTEGER) FROM playlist_tracks p
         LEFT JOIN playlist_track_dates d ON d.playlist_id = p.playlist_id AND d.track_id = p.track_id
         ORDER BY p.playlist_id, p.position",
        |row| {
            let added = row.get::<_, Option<i64>>(2)?.unwrap_or(0);
            Ok((row.get::<_, String>(0)?, (row.get::<_, String>(1)?, added)))
        },
    )? {
        if goes(&song) {
            in_playlist.entry(playlist).or_default().push(song);
        }
    }
    let playlists = rows(
        connection,
        "SELECT p.id, p.name, CAST(p.created_at AS INTEGER), CAST(p.updated_at AS INTEGER),
                s.connector_id, s.source_id, CAST(s.synced_at AS INTEGER)
         FROM playlists p LEFT JOIN playlist_sources s ON s.playlist_id = p.id
         ORDER BY CAST(p.updated_at AS INTEGER) DESC, p.id",
        |row| {
            let source = match (
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
            ) {
                (Some(connector), Some(id)) if !stream_holds_key(&id) => {
                    Some((connector, id, row.get::<_, Option<i64>>(6)?.unwrap_or(0)))
                }
                _ => None,
            };
            let id: String = row.get(0)?;
            Ok(Playlist {
                songs: in_playlist.remove(&id).unwrap_or_default(),
                id,
                name: row.get(1)?,
                created: row.get(2)?,
                updated: row.get(3)?,
                source,
            })
        },
    )?;
    Ok(Library {
        left_out: left_out.len(),
        songs,
        liked,
        recents,
        playlists,
    })
}

/// What a backup keeps of the database at `path`. `None` when there is nothing in it, or no database.
/// Only the number of songs that were left out when none of the others is there.
pub fn read(path: &Path) -> Result<Option<String>, String> {
    let Some(mut connection) = open(path)? else {
        return Ok(None);
    };
    // One look at everything, also when a song is liked in the meantime.
    let moment = connection.transaction().map_err(text)?;
    let library = collect(&moment)?;
    if library.liked.is_empty() && library.recents.is_empty() && library.playlists.is_empty() {
        return Ok((library.left_out > 0).then(|| format!("{{\"left_out\":{}}}", library.left_out)));
    }
    serde_json::to_string(&library)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// Adds what `saved` has and the database at `path` does not. Twice gives the same as once.
pub fn restore(path: &Path, saved: &str) -> Result<(), String> {
    let library: Library = serde_json::from_str(saved)
        .map_err(|_| "The Music in this backup can't be read".to_string())?;
    let nothing_yet = std::fs::metadata(path).is_ok_and(|file| file.len() == 0);
    let found = if nothing_yet { None } else { open(path)? };
    let mut connection = match found {
        Some(connection) => connection,
        None => {
            if let Some(folder) = path.parent() {
                std::fs::create_dir_all(folder)
                    .map_err(|error| format!("Music database: {:?}", error.kind()))?;
            }
            let mut connection = Connection::open(path).map_err(text)?;
            MusicDb::configure(&mut connection)?;
            connection
        }
    };
    let transaction = connection.transaction().map_err(text)?;
    add(&transaction, &library)?;
    transaction.commit().map_err(text)
}

fn add(transaction: &Transaction<'_>, library: &Library) -> Result<(), String> {
    let id = |row: &rusqlite::Row<'_>| row.get::<_, String>(0);
    let mut known: HashSet<String> = rows(transaction, "SELECT id FROM music_tracks", id)?
        .into_iter()
        .collect();
    for song in &library.songs {
        if known.insert(song.id.clone()) {
            upsert_track_in_transaction(transaction, &song.track())?;
        }
    }
    for (song, at) in &library.liked {
        transaction
            .execute(
                "INSERT OR IGNORE INTO music_liked (track_id, liked_at) VALUES (?1, ?2)",
                params![song, at],
            )
            .map_err(text)?;
    }
    // The app keeps the last fifty. The ones from here keep their place among them.
    let mut recent: HashSet<String> = rows(transaction, "SELECT track_id FROM music_recents", id)?
        .into_iter()
        .collect();
    for (song, at) in &library.recents {
        if recent.len() >= RECENTS {
            break;
        }
        if known.contains(song) && recent.insert(song.clone()) {
            transaction
                .execute(
                    "INSERT INTO music_recents (track_id, played_at) VALUES (?1, ?2)",
                    params![song, at],
                )
                .map_err(text)?;
        }
    }
    for playlist in &library.playlists {
        add_playlist(transaction, playlist, &known)?;
    }
    Ok(())
}

/// Whether `own` has all of `saved`, in the same order.
fn has_all(own: &[String], saved: &[&str]) -> bool {
    let mut own = own.iter();
    saved.iter().all(|song| own.any(|here| here == song))
}

fn songs_of(transaction: &Transaction<'_>, playlist: &str) -> Result<Vec<String>, String> {
    let mut statement = transaction
        .prepare_cached(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position",
        )
        .map_err(text)?;
    let rows = statement
        .query_map(params![playlist], |row| row.get(0))
        .map_err(text)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(text)
}

fn exists(transaction: &Transaction<'_>, sql: &str, values: &[&str]) -> Result<bool, String> {
    transaction
        .query_row(sql, rusqlite::params_from_iter(values), |row| row.get(0))
        .map_err(text)
}

/// Always the same id for the same songs, so that a second restore finds the first one's copy.
fn copy_id(playlist: &str, songs: &[&str], number: u32) -> String {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    hash.update(format!("{number}\n{playlist}"));
    for song in songs {
        hash.update("\n");
        hash.update(song);
    }
    let bytes: [u8; 16] = hash.finalize()[..16].try_into().unwrap_or_default();
    uuid::Builder::from_custom_bytes(bytes)
        .into_uuid()
        .to_string()
}

fn add_playlist(
    transaction: &Transaction<'_>,
    playlist: &Playlist,
    known: &HashSet<String>,
) -> Result<(), String> {
    const HERE: &str = "SELECT EXISTS(SELECT 1 FROM playlists WHERE id = ?1)";
    let mut once = HashSet::new();
    let songs: Vec<&(String, i64)> = playlist
        .songs
        .iter()
        .filter(|(song, _)| known.contains(song) && once.insert(song.as_str()))
        .collect();
    let ids: Vec<&str> = songs.iter().map(|(song, _)| song.as_str()).collect();

    let mut id = playlist.id.clone();
    let mut number = 0;
    while exists(transaction, HERE, &[&id])? {
        if has_all(&songs_of(transaction, &id)?, &ids) {
            return Ok(());
        }
        id = copy_id(&playlist.id, &ids, number);
        number += 1;
    }
    let same_name = rows_with(
        transaction,
        "SELECT id FROM playlists WHERE name = ?1 COLLATE NOCASE",
        &playlist.name,
    )?;
    for other in same_name {
        if songs_of(transaction, &other)? == ids {
            return Ok(());
        }
    }

    let name = unique_remote_playlist_name(transaction, &playlist.name, None)
        .or_else(|_| unique_remote_playlist_name(transaction, "Playlist", None))?;
    transaction
        .execute(
            "INSERT INTO playlists (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params![
                id,
                name,
                playlist.created.to_string(),
                playlist.updated.to_string()
            ],
        )
        .map_err(text)?;
    for (position, (song, added)) in songs.into_iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)",
                params![id, position as i64, song],
            )
            .map_err(text)?;
        transaction
            .execute(
                "INSERT INTO playlist_track_dates (playlist_id, track_id, added_at) VALUES (?1, ?2, ?3)",
                params![id, song, added.to_string()],
            )
            .map_err(text)?;
    }
    // A second copy that follows the same playlist would be written over with the next look at it.
    let Some((connector, source, at)) = playlist.source.as_ref().filter(|_| id == playlist.id)
    else {
        return Ok(());
    };
    const FOLLOWED: &str =
        "SELECT EXISTS(SELECT 1 FROM playlist_sources WHERE connector_id = ?1 AND source_id = ?2)";
    if !exists(transaction, FOLLOWED, &[connector, source])? {
        transaction
            .execute(
                "INSERT INTO playlist_sources (playlist_id, connector_id, source_id, synced_at) VALUES (?1, ?2, ?3, ?4)",
                params![id, connector, source, at.to_string()],
            )
            .map_err(text)?;
    }
    Ok(())
}

fn rows_with(transaction: &Transaction<'_>, sql: &str, value: &str) -> Result<Vec<String>, String> {
    let mut statement = transaction.prepare(sql).map_err(text)?;
    let rows = statement
        .query_map(params![value], |row| row.get(0))
        .map_err(text)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(text)
}

impl Song {
    fn track(&self) -> MusicTrack {
        // These two play from where they are, so for them it is the source as well.
        let plays_from_source = matches!(self.connector.as_str(), "local" | "direct");
        MusicTrack {
            explicit: self.explicit,
            version: self.version.clone(),
            media_kind: self.kind.clone(),
            id: self.id.clone(),
            connector_id: Some(self.connector.clone()),
            source_id: Some(self.source.clone()),
            playback_url: plays_from_source.then(|| self.source.clone()),
            title: self.title.clone(),
            artist: self.artist.clone(),
            album: self.album.clone(),
            artwork: self.artwork.clone(),
            duration_seconds: self.seconds,
            duration_label: duration_label(self.seconds),
        }
    }
}

#[cfg(test)]
#[path = "backup_tests.rs"]
mod tests;
