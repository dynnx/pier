//! TAR uses the same reviewed paths, staged publication, space reservation and cancellation as ZIP.
use super::*;
use flate2::read::MultiGzDecoder;

/// All extra headers of one file together stay far below this.
const MAX_EXTRA: u64 = 1024 * 1024;

/// What an extra header holds. It is only text about the file behind it.
fn extra(item: &mut impl Read, bytes: u64) -> Result<Vec<u8>> {
    if bytes > MAX_EXTRA {
        return Err("archive_limit");
    }
    let mut held = Vec::with_capacity(bytes as usize);
    item.read_to_end(&mut held)
        .map_err(|_| "archive_checksum")?;
    if held.len() as u64 != bytes {
        return Err("archive_format");
    }
    Ok(held)
}

/// The name and the size in a pax header, "27 path=Game/bin/play" and so on, if it gives them.
fn pax(mut held: &[u8]) -> Result<(Option<Vec<u8>>, Option<u64>)> {
    let (mut name, mut size) = (None, None);
    while !held.is_empty() {
        let space = held.iter().take(10).position(|byte| *byte == b' ');
        let space = space.ok_or("archive_format")?;
        let long: usize = std::str::from_utf8(&held[..space])
            .ok()
            .and_then(|digits| digits.parse().ok())
            .ok_or("archive_format")?;
        if long <= space + 1 || long > held.len() || held[long - 1] != b'\n' {
            return Err("archive_format");
        }
        let line = &held[space + 1..long - 1];
        let equals = line.iter().position(|byte| *byte == b'=');
        let (key, value) = line.split_at(equals.ok_or("archive_format")?);
        let value = &value[1..];
        if key == b"path" {
            name = Some(value.to_vec());
        } else if key == b"size" {
            let digits = std::str::from_utf8(value).ok();
            size = Some(
                digits
                    .and_then(|v| v.parse().ok())
                    .ok_or("archive_format")?,
            );
        } else if key.starts_with(b"GNU.sparse.") {
            return Err("archive_links");
        }
        held = &held[long..];
    }
    Ok((name, size))
}

/// Iterate raw headers to bound metadata allocation and reject links, devices and sparse files. Extra headers are
/// read here, so the name in them goes through the same checks as any other.
pub(super) fn visit(
    file: &mut File,
    gzip: bool,
    work: &Work,
    mut visit: impl FnMut(&ArchiveEntry, &mut dyn Read, u32) -> Result<()>,
) -> Result<()> {
    file.seek(SeekFrom::Start(0)).map_err(|_| "archive_read")?;
    let input = file.try_clone().map_err(|_| "archive_read")?;
    let mut reader: Box<dyn Read> = if gzip {
        Box::new(MultiGzDecoder::new(input))
    } else {
        Box::new(input)
    };
    let mut archive = tar::Archive::new(&mut reader);
    let mut identities = HashMap::new();
    let mut parents = HashSet::new();
    let mut expanded = 0u64;
    let mut buffer = [0; 64 * 1024];
    let mut index = 0;
    // The real name of the next file, when its own header has no room for it or no such letters.
    let mut named: Option<Vec<u8>> = None;
    let mut sized: Option<u64> = None;
    // Extra headers in a row since the last file.
    let mut extras = 0;
    for item in archive.entries().map_err(|_| "archive_format")?.raw(true) {
        canceled(work)?;
        if index >= MAX_ENTRIES {
            return Err("archive_limit");
        }
        let mut item = item.map_err(|_| "archive_format")?;
        let header = item.header();
        let kind = header.entry_type();
        let global = kind.is_pax_global_extensions();
        if global || kind.is_pax_local_extensions() || kind.is_gnu_longname() {
            extras += 1;
            if extras > 8 {
                return Err("archive_limit");
            }
            let bytes = header.size().map_err(|_| "archive_format")?;
            expanded = expanded.checked_add(bytes).ok_or("archive_limit")?;
            let mut held = extra(&mut item, bytes)?;
            let (name, size) = if kind.is_gnu_longname() {
                while held.last() == Some(&0) {
                    held.pop();
                }
                (Some(held), None)
            } else {
                pax(&held)?
            };
            // One name for all files, or two names for one file, is nothing an archive needs.
            if (global && (name.is_some() || size.is_some()))
                || (name.is_some() && named.is_some())
                || (size.is_some() && sized.is_some())
            {
                return Err("archive_format");
            }
            named = named.or(name);
            sized = sized.or(size);
            continue;
        }
        if !kind.is_file() && !kind.is_dir() {
            return Err("archive_links");
        }
        index += 1;
        extras = 0;
        let bytes = header.size().map_err(|_| "archive_format")?;
        // The next header is looked for by the size in this one, so they have to agree.
        if sized.take().is_some_and(|size| size != bytes) {
            return Err("archive_format");
        }
        let mode = header.mode().map_err(|_| "archive_format")?;
        expanded = expanded.checked_add(bytes).ok_or("archive_limit")?;
        if expanded > MAX_EXPANDED || (kind.is_dir() && bytes != 0) {
            return Err("archive_limit");
        }
        let name = match named.take() {
            Some(name) => name.into(),
            None => item.path_bytes(),
        };
        let name = std::str::from_utf8(&name).map_err(|_| "archive_path")?;
        let name = name.trim_start_matches("./");
        // Many Unix archives start with a harmless ./ directory header.
        if kind.is_dir() && (name.is_empty() || name == ".") {
            continue;
        }
        let path = relative(name, kind.is_dir())?;
        let identity = path.to_lowercase();
        if identities.insert(identity.clone(), kind.is_dir()).is_some() {
            return Err("archive_collision");
        }
        let mut parent = identity.as_str();
        while let Some((next, _)) = parent.rsplit_once('/') {
            parents.insert(next.to_string());
            parent = next;
        }
        let entry = ArchiveEntry {
            path,
            bytes,
            directory: kind.is_dir(),
        };
        visit(&entry, &mut item, mode)?;
        // Read, rather than seek past, all file data so truncation and gzip CRC errors are checked.
        loop {
            canceled(work)?;
            if item.read(&mut buffer).map_err(|_| "archive_checksum")? == 0 {
                break;
            }
        }
    }
    if named.is_some() || sized.is_some() {
        // They told about a file that is not there.
        return Err("archive_format");
    }
    if identities
        .iter()
        .any(|(path, directory)| !*directory && parents.contains(path))
    {
        return Err("archive_collision");
    }
    drop(archive);
    // Finish the compression stream (CRC/trailer) without accepting unbounded padding or extra archives.
    let mut padding = 0;
    loop {
        canceled(work)?;
        let n = reader.read(&mut buffer).map_err(|_| "archive_checksum")?;
        if n == 0 {
            break;
        }
        padding += n;
        if padding > 1024 * 1024 {
            return Err("archive_limit");
        }
        if buffer[..n].iter().any(|byte| *byte != 0) {
            return Err("archive_format");
        }
    }
    Ok(())
}
