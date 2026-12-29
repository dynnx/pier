use super::EngineFile;
use std::path::PathBuf;

#[test]
fn keeps_the_season_folder_in_the_path() {
    let relative: PathBuf = ["Show", "Season 02", "Episode 03.mkv"].iter().collect();
    let file = EngineFile::new(4, &relative, 42);
    assert_eq!(file.idx, 4);
    assert_eq!(file.name, "Episode 03.mkv");
    assert_eq!(file.path, "Show/Season 02/Episode 03.mkv");
    assert_eq!(file.length, 42);
}

#[test]
fn a_single_file_torrent_path_is_its_name() {
    let file = EngineFile::new(0, &PathBuf::from("Movie.2024.mkv"), 1);
    assert_eq!(file.name, "Movie.2024.mkv");
    assert_eq!(file.path, "Movie.2024.mkv");
}

#[test]
fn a_paused_torrent_that_is_still_needed_is_not_cleared_away() {
    let hash = "ab".repeat(20);
    super::torrent_engine_keep(vec![hash.to_uppercase()]);
    assert!(super::in_use(&hash, true));
    assert!(!super::in_use(&"cd".repeat(20), true));
    assert!(super::in_use(&"cd".repeat(20), false));
    super::torrent_engine_keep(Vec::new());
    assert!(!super::in_use(&hash, true));
}
