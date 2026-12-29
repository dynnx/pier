//! How long a film says it is itself. For servers that never tell and just close the line.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// The boxes an MP4 is made of at its top. After anything else nothing is known any more.
const BOXES: [&[u8; 4]; 17] = [
    b"ftyp", b"styp", b"moov", b"moof", b"mdat", b"mfra", b"free", b"skip", b"wide", b"uuid",
    b"meta", b"pdin", b"sidx", b"ssix", b"emsg", b"prft", b"udta",
];

/// True when the film itself says that it goes on after what is here. False when it does not, or
/// when nothing can be told from it.
pub fn goes_on(path: &Path) -> bool {
    File::open(path)
        .and_then(|mut file| {
            let here = file.metadata()?.len();
            Ok(says(&mut file, here)?.is_some_and(|end| end > here))
        })
        .unwrap_or(false)
}

/// Where the film ends by its own account, looking no further than the first part that is not whole.
fn says(file: &mut (impl Read + Seek), here: u64) -> std::io::Result<Option<u64>> {
    let mut head = [0; 12];
    file.read_exact(&mut head)?;
    if head[..4] == [0x1a, 0x45, 0xdf, 0xa3] {
        return matroska(file);
    }
    if &head[..4] == b"RIFF" && &head[8..] == b"AVI " {
        let long = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
        return Ok(Some(8 + u64::from(long)));
    }
    mp4(file, here)
}

fn mp4(file: &mut (impl Read + Seek), here: u64) -> std::io::Result<Option<u64>> {
    let mut at: u64 = 0;
    while here.saturating_sub(at) >= 16 {
        let mut head = [0; 16];
        file.seek(SeekFrom::Start(at))?;
        file.read_exact(&mut head)?;
        if !BOXES.iter().any(|name| name[..] == head[4..8]) {
            return Ok(None);
        }
        let long = match u32::from_be_bytes([head[0], head[1], head[2], head[3]]) {
            1 => u64::from_be_bytes(head[8..].try_into().unwrap_or_default()),
            long => u64::from(long),
        };
        // Zero means up to the end of the file, wherever that is.
        let Some(next) = at.checked_add(long).filter(|_| long >= 8) else {
            return Ok(None);
        };
        at = next;
    }
    Ok(Some(at))
}

fn matroska(file: &mut (impl Read + Seek)) -> std::io::Result<Option<u64>> {
    file.seek(SeekFrom::Start(4))?;
    let Some(intro) = number(file)? else {
        return Ok(None);
    };
    file.seek_relative(intro.min(1 << 20) as i64)?;
    let mut name = [0; 4];
    file.read_exact(&mut name)?;
    if name != [0x18, 0x53, 0x80, 0x67] {
        return Ok(None);
    }
    let long = number(file)?;
    let from = file.stream_position()?;
    Ok(long.and_then(|long| from.checked_add(long)))
}

/// A length as Matroska writes it. A film made while it was being sent has none.
fn number(file: &mut impl Read) -> std::io::Result<Option<u64>> {
    let mut first = [0];
    file.read_exact(&mut first)?;
    let more = first[0].leading_zeros() as usize;
    if more > 7 {
        return Ok(None);
    }
    let mut all = [0; 8];
    file.read_exact(&mut all[8 - more..])?;
    all[7 - more] = first[0] & (0x7f_u8 >> more);
    let value = u64::from_be_bytes(all);
    let unknown = (1 << (7 * (more + 1))) - 1;
    Ok(Some(value).filter(|value| *value != unknown))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn end(film: &[u8]) -> Option<u64> {
        says(&mut Cursor::new(film), film.len() as u64).unwrap_or(None)
    }

    fn mp4_box(name: &[u8; 4], long: u32, body: usize) -> Vec<u8> {
        let mut all = long.to_be_bytes().to_vec();
        all.extend(name);
        all.resize(8 + body, 7);
        all
    }

    #[test]
    fn an_mp4_says_where_it_ends() {
        let mut film = mp4_box(b"ftyp", 32, 24);
        film.extend(mp4_box(b"moov", 508, 500));
        assert_eq!(end(&film), Some(540));
        film.extend(mp4_box(b"mdat", 5_000, 100));
        assert_eq!(end(&film), Some(5_540));
        // One over 4 GB has its length after the name.
        let mut long = mp4_box(b"ftyp", 32, 24);
        long.extend(mp4_box(b"mdat", 1, 0));
        long.extend(6_000_000_000_u64.to_be_bytes());
        assert_eq!(end(&long), Some(6_000_000_032));
    }

    #[test]
    fn a_film_with_an_open_end_or_something_behind_it_says_nothing() {
        let mut open = mp4_box(b"ftyp", 32, 24);
        open.extend(mp4_box(b"mdat", 0, 100));
        assert_eq!(end(&open), None);
        let mut padded = mp4_box(b"ftyp", 32, 24);
        padded.extend([0xff; 40]);
        assert_eq!(end(&padded), None);
        assert_eq!(end(&[0x47; 1_000]), None);
        assert_eq!(end(b"short"), None);
    }

    #[test]
    fn matroska_and_avi_say_it_too() {
        let mkv = |long: &[u8]| {
            let mut all = vec![0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4];
            all.extend([0x18, 0x53, 0x80, 0x67]);
            all.extend(long);
            all.extend([0; 50]);
            all
        };
        assert_eq!(end(&mkv(&[0x43, 0xe8])), Some(15 + 1_000));
        assert_eq!(end(&mkv(&[1, 0, 0, 0, 0, 0, 0x10, 0])), Some(21 + 4_096));
        assert_eq!(end(&mkv(&[0xff])), None);
        assert_eq!(end(&mkv(&[1, 255, 255, 255, 255, 255, 255, 255])), None);
        let mut avi = b"RIFF".to_vec();
        avi.extend(9_000_u32.to_le_bytes());
        avi.extend(b"AVI LIST");
        assert_eq!(end(&avi), Some(9_008));
    }
}
