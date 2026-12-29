//! The `*`, `?`, `[ab]` and `**` of the save list.
pub fn is_pattern(part: &str) -> bool {
    part.contains(['*', '?', '['])
}
/// Says which game it means, also in a folder of many programs: at least four letters or digits
/// before the first star, and after it a folder with a full name or the ending of a file.
pub fn names_a_game(pattern: &[String]) -> bool {
    let Some((first, rest)) = pattern.split_first() else {
        return false;
    };
    let wild = |c: char| "*?[]{}".contains(c);
    let start = first.split(wild).next().unwrap_or_default();
    let end = first.rsplit(wild).next().unwrap_or_default();
    let ending = |end: &str| {
        let ending = end.rsplit_once('.').map(|(_, ending)| ending);
        ending.is_some_and(|e| !e.is_empty() && e.chars().all(char::is_alphanumeric))
    };
    start.chars().filter(|c| c.is_alphanumeric()).count() >= 4
        && if rest.is_empty() {
            ending(end)
        } else {
            rest.iter().any(|part| !is_pattern(part))
        }
}
/// A pattern without a single letter of its own.
pub fn catches_all(part: &str) -> bool {
    let mut rest = part;
    loop {
        rest = rest.trim_start_matches(['*', '?']);
        if rest.is_empty() {
            return true;
        }
        let Some(end) = rest.strip_prefix('[').and_then(|set| set.find(']')) else {
            return false;
        };
        rest = &rest[end + 2..];
    }
}
/// One name against one part of a pattern. Capitals count only where the disk tells them apart.
pub fn matches(pattern: &str, name: &str, exact: bool) -> bool {
    let fold = |text: &str| -> Vec<char> {
        if exact {
            text.chars().collect()
        } else {
            text.to_lowercase().chars().collect()
        }
    };
    let (pattern, name) = (fold(pattern), fold(name));
    let (mut p, mut n) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while n < name.len() {
        let step = match pattern.get(p) {
            Some('*') => {
                star = Some((p, n));
                p += 1;
                continue;
            }
            Some('?') => Some(p + 1),
            Some('[') => class(&pattern, p, name[n]),
            Some(c) if *c == name[n] => Some(p + 1),
            _ => None,
        };
        match (step, star) {
            (Some(next), _) => {
                p = next;
                n += 1;
            }
            (None, Some((at, from))) => {
                star = Some((at, from + 1));
                p = at + 1;
                n = from + 1;
            }
            (None, None) => return false,
        }
    }
    pattern[p..].iter().all(|c| *c == '*')
}
fn class(pattern: &[char], at: usize, c: char) -> Option<usize> {
    let close = (at + 2..pattern.len()).find(|i| pattern[*i] == ']');
    let Some(close) = close else {
        return (c == '[').then_some(at + 1);
    };
    let mut set = &pattern[at + 1..close];
    let not = matches!(set.first(), Some('!') | Some('^'));
    if not {
        set = &set[1..];
    }
    let mut hit = false;
    let mut i = 0;
    while i < set.len() {
        if i + 2 < set.len() && set[i + 1] == '-' {
            hit |= set[i] <= c && c <= set[i + 2];
            i += 3;
        } else {
            hit |= set[i] == c;
            i += 1;
        }
    }
    (hit != not).then_some(close + 1)
}
/// A path of names against the parts of a pattern. A pattern that names a folder takes
/// everything in it.
pub fn takes(pattern: &[String], path: &[&str], exact: bool) -> bool {
    match (pattern.first(), path.first()) {
        (None, _) => true,
        (Some(part), _) if part == "**" => {
            // A closing `**` means everything below.
            pattern.len() == 1 && !path.is_empty()
                || (0..path.len()).any(|skip| takes(&pattern[1..], &path[skip..], exact))
        }
        (Some(part), Some(name)) => {
            matches(part, name, exact) && takes(&pattern[1..], &path[1..], exact)
        }
        (Some(_), None) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patterns_of_the_list() {
        for all in ["*", "**", "***", "?*", "*?", "[!.]*", "[a-z]*[0-9]"] {
            assert!(catches_all(all), "{all}");
        }
        for some in ["*.sav", "save?", "[odd", "[a]b*"] {
            assert!(!catches_all(some), "{some}");
        }
        for (pattern, name, hit) in [
            ("*.sav", "Slot1.SAV", true),
            ("*.sav", "slot.sav.bak", false),
            ("save?.dat", "save1.dat", true),
            ("save?.dat", "save10.dat", false),
            ("save[0-9]", "save5", true),
            ("save[!0-9]", "save5", false),
            ("a*b*c", "axxbyyc", true),
            ("a*b*c", "axxbyy", false),
            ("[odd", "[odd", true),
            ("*", "", true),
        ] {
            assert_eq!(matches(pattern, name, false), hit, "{pattern} {name}");
        }
        assert!(!matches("Save", "save", true));
        let parts = |text: &str| text.split('/').map(String::from).collect::<Vec<_>>();
        for (pattern, path, hit) in [
            ("**/*.sav", "a/b/c.sav", true),
            ("**/*.sav", "c.sav", true),
            ("**/*.sav", "c.txt", false),
            ("Slot*", "Slot1/deep/file", true),
            ("*.sav", "a/c.sav", false),
            ("**", "a/b", true),
        ] {
            let path: Vec<_> = path.split('/').collect();
            assert_eq!(
                takes(&parts(pattern), &path, false),
                hit,
                "{pattern} {path:?}"
            );
        }
    }
}
