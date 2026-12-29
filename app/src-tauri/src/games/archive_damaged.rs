//! A list of unpacking jobs that cannot be read as a whole.
//!
//! The damaged file is kept under a name of its own and every entry that can still be read goes
//! on. No folder is touched: one whose entry was lost simply stays where it is.
use super::*;
use std::{collections::HashSet, path::Path};

/// The jobs in the file, and whether the file is damaged. An error leaves everything as it is.
pub(super) fn read(bytes: &[u8]) -> Result<(Vec<ArchiveJob>, bool)> {
    let mut ids = HashSet::new();
    if let Ok(store) = serde_json::from_slice::<Store>(bytes) {
        if store.version == 1
            && store.jobs.len() <= MAX_JOBS
            && store
                .jobs
                .iter()
                .all(|job| sound(job) && ids.insert(job.id.clone()))
        {
            return Ok((store.jobs, false));
        }
    }
    // The list of a newer Pier is not damaged. An older one must not push it aside.
    if version(bytes).is_some_and(|version| version > 1) {
        return Err("archive_store");
    }
    ids.clear();
    let jobs = entries(bytes)
        .into_iter()
        .filter(|job| sound(job) && ids.insert(job.id.clone()))
        .take(MAX_JOBS)
        .collect();
    Ok((jobs, true))
}

/// Keeps the damaged file under a second, unused name. The list itself is replaced only by the
/// next complete one, so there is no moment without either.
pub(super) fn keep(path: &Path) -> Result<PathBuf> {
    let name = format!("jobs-damaged-{}-{}.json", now(), uuid::Uuid::new_v4());
    let kept = path.with_file_name(name);
    fs::hard_link(path, &kept).map_err(|_| "archive_store")?;
    Ok(kept)
}

fn version(bytes: &[u8]) -> Option<u64> {
    if let Ok(whole) = serde_json::from_slice::<serde_json::Value>(bytes) {
        return whole.get("version")?.as_u64();
    }
    // Every Pier writes the version first, so it is still there when the end is missing.
    let key = b"\"version\"";
    let head = &bytes[..bytes.len().min(256)];
    let at = head.windows(key.len()).position(|part| part == key)? + key.len();
    let text = String::from_utf8_lossy(&head[at..]).into_owned();
    let value = text.trim_start().strip_prefix(':')?.trim_start();
    let digits = value.bytes().take_while(u8::is_ascii_digit).count();
    value[..digits].parse().ok()
}

fn entries(bytes: &[u8]) -> Vec<ArchiveJob> {
    use serde_json::{from_value, Deserializer, Value};
    if let Ok(whole) = serde_json::from_slice::<Value>(bytes) {
        let jobs = whole.get("jobs").and_then(Value::as_array);
        return jobs
            .into_iter()
            .flatten()
            .filter_map(|job| from_value(job.clone()).ok())
            .collect();
    }
    // Pier writes an entry's id first. After a broken entry, go on from the next such place;
    // smaller parts that also start with an id are no complete entries and fall out.
    let start = b"{\"id\":";
    let mut found = Vec::new();
    let mut at = 0;
    while let Some(next) = bytes[at..]
        .windows(start.len())
        .position(|part| part == start)
    {
        at += next;
        let mut values = Deserializer::from_slice(&bytes[at..]).into_iter::<Value>();
        let value = values.next().and_then(|value| value.ok());
        match value.and_then(|value| from_value(value).ok()) {
            Some(job) => {
                found.push(job);
                at += values.byte_offset().max(1);
            }
            None => at += 1,
        }
    }
    found
}
