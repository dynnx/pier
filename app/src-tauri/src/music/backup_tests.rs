use super::super::library::{
    add_to_playlist, add_tracks_to_playlist, create_playlist, delete_playlist, list_playlists,
    rename_playlist,
};
use super::super::store::{add_recent, liked_ids, liked_tracks, recents, set_liked};
use super::*;
use std::path::PathBuf;

/// A folder with the databases of one pretend device.
struct Device(PathBuf);

impl Device {
    fn new() -> Self {
        let folder =
            std::env::temp_dir().join(format!("pier-music-backup-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        Self(folder)
    }
    fn file(&self) -> PathBuf {
        self.0.join("music.db")
    }
    fn music(&self) -> MusicDb {
        let database = MusicDb::new();
        database.initialize(&self.file()).unwrap();
        database
    }
    fn saved(&self) -> String {
        read(&self.file()).unwrap().expect("there is Music here")
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn song(connector: &str, id: &str) -> MusicTrack {
    Song {
        id: id.to_string(),
        connector: connector.to_string(),
        source: id.to_string(),
        title: format!("Title {id}"),
        artist: "Ana".to_string(),
        album: Some("First".to_string()),
        artwork: "https://pictures.example/a.jpg".to_string(),
        seconds: 200,
        kind: None,
        explicit: Some(true),
        version: None,
    }
    .track()
}

fn ids(tracks: Vec<MusicTrack>) -> Vec<String> {
    tracks.into_iter().map(|track| track.id).collect()
}

/// Every playlist by name, with its songs.
fn playlists(device: &Device) -> Vec<(String, Vec<String>)> {
    let connection = open(&device.file()).unwrap().unwrap();
    let mut all: Vec<_> = collect(&connection)
        .unwrap()
        .playlists
        .into_iter()
        .map(|one| (one.name, one.songs.into_iter().map(|(id, _)| id).collect()))
        .collect();
    all.sort();
    all
}

#[test]
fn liked_songs_playlists_and_recents_come_back_on_an_empty_device() {
    let (old, new) = (Device::new(), Device::new());
    let music = old.music();
    set_liked(&music, &song("deezer", "a"), true).unwrap();
    std::thread::sleep(Duration::from_millis(3));
    set_liked(&music, &song("deezer", "b"), true).unwrap();
    add_recent(&music, &song("youtube", "c")).unwrap();
    let list = create_playlist(&music, "Road").unwrap();
    for id in ["b", "d", "a"] {
        add_to_playlist(&music, &list.id, &song("deezer", id)).unwrap();
    }
    create_playlist(&music, "Nothing yet").unwrap();

    restore(&new.file(), &old.saved()).unwrap();

    let there = new.music();
    assert_eq!(ids(liked_tracks(&there).unwrap()), ["b", "a"]);
    assert_eq!(ids(recents(&there).unwrap()), ["c"]);
    let back = there.get_track("a").unwrap().unwrap();
    assert_eq!(
        (back.title.as_str(), back.album.as_deref()),
        ("Title a", Some("First"))
    );
    assert_eq!((back.duration_seconds, back.explicit), (200, Some(true)));
    assert_eq!(playlists(&new), playlists(&old));
    assert_eq!(list_playlists(&there).unwrap().len(), 2);
    // Nothing is lost on the way either: the next backup says the same.
    assert_eq!(new.saved(), old.saved());
}

#[test]
fn a_restore_only_adds() {
    let (old, new) = (Device::new(), Device::new());
    let music = old.music();
    set_liked(&music, &song("deezer", "a"), true).unwrap();
    let mut other = song("deezer", "shared");
    other.title = "Title in the file".to_string();
    set_liked(&music, &other, true).unwrap();
    for number in 0..50 {
        add_recent(&music, &song("deezer", &format!("old-{number}"))).unwrap();
    }

    let there = new.music();
    set_liked(&there, &song("deezer", "shared"), true).unwrap();
    set_liked(&there, &song("deezer", "own"), true).unwrap();
    for number in 0..20 {
        add_recent(&there, &song("deezer", &format!("new-{number}"))).unwrap();
    }
    let liked_before = new.saved();
    restore(&new.file(), &old.saved()).unwrap();

    let mut liked = liked_ids(&there).unwrap();
    liked.sort();
    assert_eq!(liked, ["a", "own", "shared"]);
    assert_eq!(
        there.get_track("shared").unwrap().unwrap().title,
        "Title shared"
    );
    let played = ids(recents(&there).unwrap());
    assert_eq!(played.len(), 50);
    assert_eq!(
        played.iter().filter(|id| id.starts_with("new-")).count(),
        20
    );
    assert!(
        played.contains(&"old-49".to_string()),
        "the newest of the file fill the rest"
    );
    assert!(!played.contains(&"old-0".to_string()));
    // When something was liked here is not changed either.
    let own = |text: &str| serde_json::from_str::<Library>(text).unwrap().liked;
    for entry in own(&liked_before) {
        assert!(own(&new.saved()).contains(&entry));
    }
}

#[test]
fn a_playlist_that_is_different_here_is_kept_twice_and_only_twice() {
    let (old, new) = (Device::new(), Device::new());
    let list = create_playlist(&old.music(), "Road").unwrap();
    let three = ["a", "b", "c"].map(|id| song("deezer", id));
    add_tracks_to_playlist(&old.music(), &list.id, &three).unwrap();
    let first = old.saved();
    restore(&new.file(), &first).unwrap();
    let there = new.music();
    add_to_playlist(&old.music(), &list.id, &song("deezer", "in-the-file")).unwrap();
    add_to_playlist(&there, &list.id, &song("deezer", "only-here")).unwrap();

    let second = old.saved();
    for _ in 0..3 {
        restore(&new.file(), &second).unwrap();
        // All of this one is in the playlist here.
        restore(&new.file(), &first).unwrap();
    }
    let text = |ids: &[&str]| ids.iter().map(|id| id.to_string()).collect::<Vec<_>>();
    assert_eq!(
        playlists(&new),
        [
            ("Road".to_string(), text(&["a", "b", "c", "only-here"])),
            (
                "Road (2)".to_string(),
                text(&["a", "b", "c", "in-the-file"])
            ),
        ]
    );

    // The copy was changed here as well: then it stays, and the file's comes once more.
    let copy = list_playlists(&there)
        .unwrap()
        .into_iter()
        .find(|one| one.id != list.id)
        .unwrap();
    let copy = copy.id;
    let connection = open(&new.file()).unwrap().unwrap();
    connection
        .execute(
            "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = 'a'",
            [&copy],
        )
        .unwrap();
    for _ in 0..2 {
        restore(&new.file(), &second).unwrap();
    }
    assert_eq!(playlists(&new).len(), 3);
}

#[test]
fn a_name_that_is_taken_and_a_playlist_with_a_new_name() {
    let (old, new) = (Device::new(), Device::new());
    let list = create_playlist(&old.music(), "Road").unwrap();
    add_to_playlist(&old.music(), &list.id, &song("deezer", "a")).unwrap();
    let there = new.music();
    let other = create_playlist(&there, "road").unwrap();
    add_to_playlist(&there, &other.id, &song("deezer", "z")).unwrap();
    restore(&new.file(), &old.saved()).unwrap();
    let names = |device: &Device| {
        playlists(device)
            .into_iter()
            .map(|(name, _)| name)
            .collect::<Vec<_>>()
    };
    assert_eq!(names(&new), ["Road (2)", "road"]);

    rename_playlist(&there, &list.id, "On the way").unwrap();
    restore(&new.file(), &old.saved()).unwrap();
    assert_eq!(
        names(&new),
        ["On the way", "road"],
        "the name from here stays"
    );

    // The same list, made on another device: once is enough.
    let third = Device::new();
    let twin = create_playlist(&third.music(), "Road").unwrap();
    add_to_playlist(&third.music(), &twin.id, &song("deezer", "a")).unwrap();
    restore(&third.file(), &old.saved()).unwrap();
    assert_eq!(names(&third), ["Road"]);

    delete_playlist(&third.music(), &twin.id).unwrap();
    restore(&third.file(), &old.saved()).unwrap();
    assert_eq!(names(&third), ["Road"]);
}

#[test]
fn a_followed_playlist_is_followed_once() {
    let (old, new) = (Device::new(), Device::new());
    let follow = |device: &Device, id: &str| {
        let connection = open(&device.file()).unwrap().unwrap();
        connection
            .execute(
                "INSERT INTO playlist_sources VALUES (?1, 'deezer', 'theirs', '7')",
                [id],
            )
            .unwrap();
    };
    let followed = |device: &Device| {
        let all = list_playlists(&device.music()).unwrap();
        all.into_iter()
            .filter(|one| one.source.is_some())
            .map(|one| one.id)
            .collect::<Vec<_>>()
    };
    let list = create_playlist(&old.music(), "Theirs").unwrap();
    add_to_playlist(&old.music(), &list.id, &song("deezer", "a")).unwrap();
    follow(&old, &list.id);
    restore(&new.file(), &old.saved()).unwrap();
    assert_eq!(followed(&new), [list.id.clone()]);

    add_to_playlist(&old.music(), &list.id, &song("deezer", "b")).unwrap();
    restore(&new.file(), &old.saved()).unwrap();
    assert_eq!(playlists(&new).len(), 2);
    assert_eq!(followed(&new), [list.id]);
}

#[test]
fn a_cover_with_a_key_in_any_form_stays_out() {
    let (old, new) = (Device::new(), Device::new());
    let music = old.music();
    let bad = [
        "https://m.example/a.jpg?pw=HUSH",
        "https://m.example/a.jpg?jwt=HUSH",
        "//me:HUSH@m.example/a.jpg",
        "me:HUSH@m.example/a.jpg",
        "https://p.example/?url=https%3A%2F%2Fm.example%2Fa%3Ft%3DHUSH",
        "https://p.example/?url=https%253A%252F%252Fme%253AHUSH%2540m.example%252Fa",
        "https://p.example/https%3A%2F%2Fm.example%2Fa%3Fpw%3DHUSH/200",
    ];
    let good = [
        "https://m.example/a.jpg?w=200&h=200",
        "https://p.example/?url=https%3A%2F%2Fm.example%2Fa.jpg%3Fw%3D1",
        "//m.example/50%25.jpg",
        "data:image/png;base64,KEY//w==",
        "C:\\Covers\\me@home.jpg",
    ];
    for (at, cover) in bad.iter().chain(&good).enumerate() {
        let mut one = song("deezer", &format!("deezer:{at}"));
        one.artwork = cover.to_string();
        set_liked(&music, &one, true).unwrap();
    }
    let mut own = song("local", "local:C:\\Music\\me@home.flac");
    own.source_id = Some("C:\\Music\\me@home.flac".to_string());
    own.playback_url = own.source_id.clone();
    set_liked(&music, &own, true).unwrap();
    let saved = old.saved();
    assert!(!saved.contains("HUSH"), "{saved}");
    restore(&new.file(), &saved).unwrap();
    let there = new.music();
    assert_eq!(liked_ids(&there).unwrap().len(), bad.len() + good.len() + 1);
    for (at, cover) in good.iter().enumerate() {
        let id = format!("deezer:{}", bad.len() + at);
        assert_eq!(there.get_track(&id).unwrap().unwrap().artwork, *cover);
    }
}

#[test]
fn no_key_and_no_stream_address_is_in_the_file() {
    let (old, new) = (Device::new(), Device::new());
    let music = old.music();
    let like = |connector: &str, id: &str, source: &str, artwork: &str| {
        let mut one = song(connector, id);
        one.source_id = Some(source.to_string());
        one.playback_url = matches!(connector, "local" | "direct").then(|| source.to_string());
        one.artwork = artwork.to_string();
        set_liked(&music, &one, true).unwrap();
        one
    };
    like(
        "plex",
        "plex:1",
        "1",
        "http://192.168.0.2:32400/art/1?X-Plex-Token=HUSH1",
    );
    like(
        "subsonic",
        "subsonic:2",
        "2",
        "http://home.example/rest/getCoverArt?id=2&u=ana&t=HUSH2&s=HUSH3",
    );
    let cover = "https://i.ytimg.com/vi/x/hq720.jpg?sqp=abc&rs=def";
    like("youtube", "abcdefghijk", "abcdefghijk", cover);
    like(
        "direct",
        "m3u:3",
        "https://ana:HUSH4@radio.example/live",
        "",
    );
    like("direct", "m3u:4", "https://radio.example/live?x=HUSH5", "");
    let keyed = like(
        "direct",
        "m3u:5",
        "https://radio.example/d/HUSH6abcdefghijklmnop0123456789/a.mp3",
        "",
    );
    like("direct", "m3u:6", "https://radio.example/live.mp3", "");
    like("local", "local:7", "C:/Music/One.flac", "C:/Covers/one.jpg");
    like(
        "deezer",
        "deezer:8",
        "8",
        &format!("data:image/png;base64,{}", "HUSH7".repeat(1000)),
    );
    let list = create_playlist(&music, "Mixed").unwrap();
    add_tracks_to_playlist(
        &music,
        &list.id,
        &[song("deezer", "one"), keyed, song("deezer", "two")],
    )
    .unwrap();
    // Where the app found the stream of a song the last time.
    let connection = open(&old.file()).unwrap().unwrap();
    connection
        .execute(
            "UPDATE music_tracks SET resolved_url = 'https://cdn.example/HUSH8', resolved_metadata = 'HUSH9', resolved_at = '1' WHERE connector = 'youtube'",
            [],
        )
        .unwrap();

    let saved = old.saved();
    assert!(
        !saved.contains("HUSH") && !saved.contains("cdn.example"),
        "{saved}"
    );
    assert!(saved.contains(cover));
    assert!(saved.starts_with("{\"left_out\":3,"), "{saved}");
    restore(&new.file(), &saved).unwrap();
    let there = new.music();
    let mut liked = liked_ids(&there).unwrap();
    liked.sort();
    assert_eq!(
        liked,
        [
            "abcdefghijk",
            "deezer:8",
            "local:7",
            "m3u:6",
            "plex:1",
            "subsonic:2"
        ]
    );
    let plays = |id: &str| there.get_track(id).unwrap().unwrap().playback_url;
    assert_eq!(
        plays("m3u:6").as_deref(),
        Some("https://radio.example/live.mp3")
    );
    assert_eq!(plays("local:7").as_deref(), Some("C:/Music/One.flac"));
    assert_eq!(
        playlists(&new),
        [(
            "Mixed".to_string(),
            vec!["one".to_string(), "two".to_string()]
        )]
    );
    // On the device it came from, the song that was left out makes no second playlist.
    restore(&old.file(), &saved).unwrap();
    assert_eq!(playlists(&old).len(), 1);
}

#[test]
fn with_only_songs_that_stay_out_the_backup_still_says_so() {
    let (old, new) = (Device::new(), Device::new());
    let music = old.music();
    let mut one = song("direct", "m3u:1");
    one.source_id = Some("https://radio.example/live?x=HUSH".to_string());
    add_recent(&music, &one).unwrap();
    assert_eq!(old.saved(), "{\"left_out\":1}");
    restore(&new.file(), &old.saved()).unwrap();
    assert_eq!(read(&new.file()).unwrap(), None);
    let mut other = one.clone();
    other.id = "m3u:2".to_string();
    other.source_id = Some("https://radio.example/live.mp3".to_string());
    let music = new.music();
    set_liked(&music, &other, true).unwrap();
    assert!(!new.saved().contains("left_out"));
}

#[test]
fn a_database_that_cannot_be_read_is_not_an_empty_one() {
    let device = Device::new();
    assert_eq!(
        read(&device.file()),
        Ok(None),
        "no database is nothing to keep"
    );
    assert!(!device.file().exists(), "and none is made by looking");
    device.music();
    assert_eq!(read(&device.file()), Ok(None));

    let good = Device::new();
    let music = good.music();
    for number in 0..500 {
        set_liked(&music, &song("deezer", &format!("song-{number}")), true).unwrap();
    }
    let saved = good.saved();
    drop(music);
    let whole = std::fs::read(good.file()).unwrap();
    let mut torn = whole.clone();
    torn[8192..40960].fill(0x5a);
    for damaged in [
        b"not a database at all, only text ".repeat(50),
        torn,
        Vec::new(),
    ] {
        let device = Device::new();
        std::fs::write(device.file(), &damaged).unwrap();
        let error = read(&device.file()).expect_err("it must be told");
        assert!(!error.contains("music.db"), "{error}");
        assert_eq!(
            std::fs::read(device.file()).unwrap(),
            damaged,
            "and it stays as it is"
        );
        if !damaged.is_empty() {
            restore(&device.file(), &saved).expect_err("nothing is written into it");
            assert_eq!(std::fs::read(device.file()).unwrap(), damaged);
        }
    }
}

#[test]
fn an_older_database_and_one_that_is_in_use() {
    let device = Device::new();
    let music = device.music();
    set_liked(&music, &song("deezer", "a"), true).unwrap();
    // Open in the app the whole time, as it is when somebody makes a backup.
    assert!(device.saved().contains("Title a"));
    drop(music);
    let connection = Connection::open(device.file()).unwrap();
    connection
        .execute_batch("DROP TABLE playlist_sources; PRAGMA user_version = 6;")
        .unwrap();
    drop(connection);
    assert!(device.saved().contains("Title a"));
}

#[test]
fn twenty_thousand_songs_go_along() {
    let (old, new) = (Device::new(), Device::new());
    old.music();
    let mut connection = open(&old.file()).unwrap().unwrap();
    let transaction = connection.transaction().unwrap();
    let mut long = Vec::new();
    for number in 0..20_000_i64 {
        let one = song("deezer", &format!("deezer:track:{number}"));
        upsert_track_in_transaction(&transaction, &one).unwrap();
        transaction
            .execute(
                "INSERT INTO music_liked VALUES (?1, ?2)",
                params![one.id, number],
            )
            .unwrap();
        if number % 4 == 0 {
            long.push(one.id);
        }
    }
    transaction
        .execute(
            "INSERT INTO playlists VALUES ('long', 'Long', '1', '2')",
            [],
        )
        .unwrap();
    for (position, id) in long.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO playlist_tracks VALUES ('long', ?1, ?2)",
                params![position as i64, id],
            )
            .unwrap();
    }
    transaction.commit().unwrap();

    let began = std::time::Instant::now();
    let saved = old.saved();
    let read_in = began.elapsed();
    restore(&new.file(), &saved).unwrap();
    println!(
        "{} bytes, read {read_in:?}, all {:?}",
        saved.len(),
        began.elapsed()
    );
    assert!(saved.len() < 8 * 1024 * 1024, "{} bytes", saved.len());
    assert_eq!(
        liked_ids(&new.music()).unwrap(),
        liked_ids(&old.music()).unwrap()
    );
    assert_eq!(playlists(&new), playlists(&old));
    restore(&new.file(), &saved).unwrap();
    assert_eq!(playlists(&new).len(), 1);
}
