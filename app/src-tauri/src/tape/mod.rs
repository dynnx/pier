//! Recording live channels on Android TV, where there is no mpv to do it.
//!
//! The commands and events are those of `dvr.rs` on the desktop, so the page
//! needs no second way of talking to a recorder. On top of them come plans:
//! shows picked in the guide, kept in a file and started by this process, also
//! while the page is busy with something else. Pier has to be running for it.
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

pub mod playlist;
pub mod record;
pub mod ts;
pub mod writer;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::tv_disk;

/// A recording that starts with less room than this is over before it is any use.
const ROOM_TO_START: u64 = 300 * 1024 * 1024;
/// Streams of one provider at the same time; most allow one, few more than two.
const AT_ONCE: usize = 2;
const BUSY: &str = "too-many-recordings";
/// Nobody wants a forgotten recording to fill the disk for days.
const LONGEST_MS: i64 = 6 * 3600 * 1000;
/// How long a plan that could not be made stays in the list to say so.
const KEEP_MISSED_MS: i64 = 3 * 24 * 3600 * 1000;
/// A show whose channel gave nothing is tried again this often while it is on.
const AGAIN_MS: i64 = 60_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StartArgs {
    pub url: String,
    pub output_dir: String,
    pub filename: String,
    /// 0 is until someone stops it.
    pub duration_sec: f64,
    pub channel_name: String,
    pub program_title: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub output_path: String,
    pub channel_name: String,
    /// Missing in books of older versions.
    #[serde(default)]
    pub url: Option<String>,
    pub program_title: Option<String>,
    pub started_at_ms: i64,
    pub planned_duration_sec: f64,
    pub bytes_written: u64,
    pub elapsed_sec: f64,
    pub state: String,
    pub error: Option<String>,
    /// Nothing came, and its plan tries again: no word about this one.
    #[serde(default)]
    pub again: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub show: StartArgs,
    /// Why it was not recorded, once that is certain.
    #[serde(default)]
    pub missed: Option<String>,
    /// What went wrong at the last try, and when the next one is.
    #[serde(default)]
    pub tried: Option<String>,
    #[serde(default)]
    pub again_ms: i64,
}

/// A recording under way, written down so that a closed app can go on with it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Running {
    session: Session,
    show: StartArgs,
    end_ms: i64,
    /// Where it came from. It goes back into the list when nothing was saved.
    #[serde(default)]
    plan: Option<Plan>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Book {
    #[serde(default)]
    plans: Vec<Plan>,
    #[serde(default)]
    running: Vec<Running>,
    /// Ended while nobody was there to be told.
    #[serde(default)]
    ended: Vec<Session>,
}

#[derive(Default)]
struct Inner {
    file: Option<PathBuf>,
    book: Book,
    stops: HashMap<String, Arc<AtomicBool>>,
}

impl Inner {
    fn put_back(&mut self, plan: Plan) {
        if !self.book.plans.iter().any(|p| p.id == plan.id) {
            self.book.plans.push(plan);
            self.book.plans.sort_by_key(|p| p.start_ms);
        }
    }

    fn save(&self) {
        let (Some(file), Ok(text)) = (&self.file, serde_json::to_vec(&self.book)) else {
            return;
        };
        let fresh = file.with_extension("new");
        if std::fs::write(&fresh, text).is_ok() {
            let _ = std::fs::rename(&fresh, file);
        }
    }
}

#[derive(Clone, Default)]
pub struct TapeState(Arc<Mutex<Inner>>);

impl TapeState {
    fn with<T>(&self, work: impl FnOnce(&mut Inner) -> T) -> T {
        let mut inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
        work(&mut inner)
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn safe_name(raw: &str) -> String {
    let text: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    // File systems count bytes, and the files beside it need a few more.
    let mut end = text.len().min(150);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let text = text[..end].trim_matches(['.', ' ']);
    if text.is_empty() {
        "Recording".into()
    } else {
        text.into()
    }
}

fn free_path(folder: &Path, name: &str) -> PathBuf {
    let name = safe_name(name);
    (1..1000)
        .map(|n| {
            folder.join(if n == 1 {
                format!("{name}.m3u8")
            } else {
                format!("{name} ({n}).m3u8")
            })
        })
        .find(|p| !writer::files_of(p).iter().any(|f| f.exists()))
        .unwrap_or_else(|| folder.join(format!("{name} {}.m3u8", now_ms())))
}

#[derive(Debug, PartialEq)]
enum Due {
    Later,
    Now,
    Missed,
}

fn due(plan: &Plan, now: i64) -> Due {
    if now < plan.start_ms {
        Due::Later
    } else if now + 60_000 >= plan.end_ms {
        Due::Missed
    } else if now < plan.again_ms {
        Due::Later
    } else {
        Due::Now
    }
}

/// The plan of a recording that ended without a single byte, for another try. Not when a
/// person stopped it: that ends without an error, before the show does.
fn after_nothing(plan: Plan, result: &Result<(), String>, now: i64) -> Option<Plan> {
    let why = match result {
        Err(why) => why.clone(),
        Ok(()) if now >= plan.end_ms => record::NOTHING.into(),
        Ok(()) => return None,
    };
    Some(Plan {
        // Another try doesn't open what is locked.
        missed: (why == record::LOCKED).then(|| why.clone()),
        tried: Some(why),
        again_ms: now + AGAIN_MS,
        ..plan
    })
}

fn begin(
    app: &AppHandle,
    state: &TapeState,
    show: StartArgs,
    end_ms: i64,
    old: Option<Session>,
    plan: Option<Plan>,
) -> Result<String, String> {
    let folder = PathBuf::from(&show.output_dir);
    std::fs::create_dir_all(&folder).map_err(|e| tv_disk::write_problem(&e))?;
    if !tv_disk::fits(&folder, ROOM_TO_START) {
        return Err(tv_disk::FULL.into());
    }
    let running = state.with(|inner| {
        if inner.stops.len() >= AT_ONCE {
            return Err(BUSY.to_string());
        }
        let now = now_ms();
        let session = old.unwrap_or_else(|| Session {
            id: uuid::Uuid::new_v4().to_string(),
            output_path: free_path(&folder, &show.filename)
                .to_string_lossy()
                .into_owned(),
            channel_name: show.channel_name.clone(),
            url: Some(show.url.clone()),
            program_title: show.program_title.clone(),
            started_at_ms: now,
            planned_duration_sec: show.duration_sec,
            bytes_written: 0,
            elapsed_sec: 0.0,
            state: "recording".into(),
            error: None,
            again: false,
        });
        // Claimed right away, so that a second one takes another name.
        let _ = std::fs::File::options()
            .create(true)
            .append(true)
            .open(&session.output_path);
        let stop = Arc::new(AtomicBool::new(false));
        inner.stops.insert(session.id.clone(), stop.clone());
        if let Some(plan) = &plan {
            inner.book.plans.retain(|p| p.id != plan.id);
        }
        let running = Running {
            session,
            show,
            end_ms,
            plan,
        };
        inner.book.running.push(running.clone());
        inner.save();
        Ok((running, stop))
    })?;
    let id = running.0.session.id.clone();
    let (app, state) = (app.clone(), state.clone());
    tauri::async_runtime::spawn(async move { work(app, state, running.0, running.1).await });
    Ok(id)
}

async fn work(app: AppHandle, state: TapeState, running: Running, stop: Arc<AtomicBool>) {
    let Running {
        session,
        show,
        end_ms,
        plan,
    } = running;
    let source = record::Source {
        url: show.url,
        headers: show.headers,
    };
    let main = PathBuf::from(&session.output_path);
    let last = Mutex::new(session);
    let _ = app.emit("dvr://progress", &*last.lock().unwrap());
    let result = {
        let report = |p: record::Progress| {
            if let Ok(mut s) = last.lock() {
                s.bytes_written = p.bytes;
                s.elapsed_sec = p.seconds;
                let _ = app.emit("dvr://progress", &*s);
            }
        };
        let end = stop.clone();
        let clock = async move {
            while now_ms() < end_ms {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if end.load(Ordering::Relaxed) {
                    break;
                }
            }
            end.store(true, Ordering::Relaxed);
        };
        let clock = tauri::async_runtime::spawn(clock);
        let result = record::run(&source, &main, false, &stop, &report).await;
        clock.abort();
        result
    };
    let mut session = last.into_inner().unwrap_or_else(|e| e.into_inner());
    if session.bytes_written == 0 {
        for file in writer::files_of(&main) {
            let _ = std::fs::remove_file(file);
        }
    }
    let plan = plan
        .filter(|_| session.bytes_written == 0)
        .and_then(|plan| after_nothing(plan, &result, now_ms()));
    let planned = plan.is_some();
    session.again = planned;
    session.error = result.err();
    session.state = if session.error.is_some() { "error" } else { "done" }.into();
    state.with(|inner| {
        inner.stops.remove(&session.id);
        inner.book.running.retain(|r| r.session.id != session.id);
        if session.bytes_written > 0 {
            inner.book.ended.push(session.clone());
        }
        if let Some(plan) = plan {
            inner.put_back(plan);
        }
        inner.save();
    });
    if planned {
        told(&app, &state);
    }
    let topic = if session.error.is_some() {
        "dvr://error"
    } else {
        "dvr://done"
    };
    let _ = app.emit(topic, &session);
}

fn told(app: &AppHandle, state: &TapeState) {
    let plans = state.with(|inner| inner.book.plans.clone());
    let _ = app.emit("dvr://plans", plans);
}

/// Reads what was planned and under way, and watches the clock from then on.
pub fn start(app: &AppHandle) {
    let state = app.state::<TapeState>().inner().clone();
    let Ok(folder) = app.path().app_data_dir() else {
        return;
    };
    let _ = std::fs::create_dir_all(&folder);
    let file = folder.join("recordings.json");
    let book: Book = std::fs::read(&file)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let unfinished = state.with(|inner| {
        inner.file = Some(file);
        inner.book = book;
        std::mem::take(&mut inner.book.running)
    });
    for r in unfinished {
        // The rest of a show that is still on goes into the same recording.
        let more = r.show.duration_sec > 0.0 && now_ms() + 60_000 < r.end_ms;
        if more && begin(app, &state, r.show.clone(), r.end_ms, Some(r.session.clone()), r.plan.clone()).is_ok() {
            continue;
        }
        let main = PathBuf::from(&r.session.output_path);
        for list in [
            main.clone(),
            writer::beside(&main, writer::VIDEO_LIST),
            writer::beside(&main, writer::SOUND_LIST),
        ] {
            writer::mend(&list);
        }
        state.with(|inner| {
            if r.session.bytes_written > 0 || writer::beside(&main, writer::VIDEO).exists() {
                let size = std::fs::metadata(writer::beside(&main, writer::VIDEO)).map_or(0, |m| m.len());
                inner.book.ended.push(Session {
                    state: "done".into(),
                    bytes_written: r.session.bytes_written.max(size),
                    ..r.session
                });
            } else if let Some(plan) = r.plan {
                inner.put_back(plan);
            }
        });
    }
    state.with(|inner| inner.save());
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            look_at_plans(&app, &state);
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

fn look_at_plans(app: &AppHandle, state: &TapeState) {
    let now = now_ms();
    let open = state.with(|inner| {
        inner
            .book
            .plans
            .iter()
            .filter(|p| p.missed.is_none() && due(p, now) != Due::Later)
            .cloned()
            .collect::<Vec<_>>()
    });
    let mut changed = false;
    for plan in open {
        let missed = if due(&plan, now) == Due::Missed {
            Some(plan.tried.clone().unwrap_or_else(|| "closed".into()))
        } else {
            let mut show = plan.show.clone();
            show.duration_sec = (plan.end_ms - now) as f64 / 1000.0;
            match begin(app, state, show, plan.end_ms, None, Some(plan.clone())) {
                // Another one is running: the rest of the show may still fit.
                Err(e) if e == BUSY => continue,
                Err(why) => Some(why),
                Ok(_) => None,
            }
        };
        changed = true;
        let Some(why) = missed else { continue };
        state.with(|inner| {
            for p in inner.book.plans.iter_mut().filter(|p| p.id == plan.id) {
                p.missed = Some(why.clone());
            }
            inner.save();
        });
    }
    state.with(|inner| {
        let before = inner.book.plans.len();
        inner
            .book
            .plans
            .retain(|p| p.missed.is_none() || p.end_ms + KEEP_MISSED_MS > now);
        if inner.book.plans.len() != before {
            changed = true;
            inner.save();
        }
    });
    if changed {
        told(app, state);
    }
}

// Desktop has its own command of this name in dvr.rs; Tauri's command macros clash at the crate root.
#[cfg(mobile)]
#[tauri::command]
pub fn dvr_start(app: AppHandle, state: State<'_, TapeState>, args: StartArgs) -> Result<String, String> {
    let length = if args.duration_sec > 0.0 {
        (args.duration_sec * 1000.0) as i64
    } else {
        LONGEST_MS
    };
    begin(&app, &state, args, now_ms() + length, None, None)
}

// Desktop has its own command of this name in dvr.rs; Tauri's command macros clash at the crate root.
#[cfg(mobile)]
#[tauri::command]
pub fn dvr_stop(state: State<'_, TapeState>, id: String) {
    state.with(|inner| {
        if let Some(stop) = inner.stops.get(&id) {
            stop.store(true, Ordering::Relaxed);
        }
    });
}

// Desktop has its own command of this name in dvr.rs; Tauri's command macros clash at the crate root.
#[cfg(mobile)]
#[tauri::command]
pub fn dvr_list(state: State<'_, TapeState>) -> Vec<Session> {
    state.with(|inner| {
        inner
            .book
            .running
            .iter()
            .map(|r| r.session.clone())
            .collect()
    })
}

/// Recordings that ended, until the page says it has them in its list.
#[tauri::command]
pub fn dvr_ended(state: State<'_, TapeState>, seen: Vec<String>) -> Vec<Session> {
    state.with(|inner| {
        if !seen.is_empty() {
            inner.book.ended.retain(|s| !seen.contains(&s.id));
            inner.save();
        }
        inner.book.ended.clone()
    })
}

// Desktop has its own command of this name in dvr.rs; Tauri's command macros clash at the crate root.
#[cfg(mobile)]
#[tauri::command]
pub fn dvr_default_dir(app: AppHandle) -> Result<String, String> {
    let downloads = app.path().download_dir().map_err(|e| e.to_string())?;
    let folder = downloads.parent().unwrap_or(&downloads).join("Recordings");
    let _ = std::fs::create_dir_all(&folder);
    Ok(folder.to_string_lossy().into_owned())
}

/// Deletes a recording or a saved film that came in pieces, with all its files.
// Desktop has its own command of this name in dvr.rs; Tauri's command macros clash at the crate root.
#[cfg(mobile)]
#[tauri::command]
pub fn dvr_trash(state: State<'_, TapeState>, path: String) -> Result<(), String> {
    let main = PathBuf::from(&path);
    if !main.is_absolute() || main.extension().and_then(|e| e.to_str()) != Some("m3u8") {
        return Err("not a recording".into());
    }
    let running = state.with(|inner| {
        inner
            .book
            .running
            .iter()
            .any(|r| r.session.output_path == path)
    });
    if running {
        return Err("still recording".into());
    }
    for file in writer::files_of(&main) {
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

#[tauri::command]
pub fn dvr_plans(state: State<'_, TapeState>) -> Vec<Plan> {
    state.with(|inner| inner.book.plans.clone())
}

#[tauri::command]
pub fn dvr_plan_add(app: AppHandle, state: State<'_, TapeState>, plan: Plan) -> Result<(), String> {
    if plan.end_ms <= now_ms() || plan.end_ms <= plan.start_ms {
        return Err("over".into());
    }
    state.with(|inner| {
        inner.book.plans.retain(|p| p.id != plan.id);
        inner.book.plans.push(Plan {
            missed: None,
            tried: None,
            again_ms: 0,
            end_ms: plan.end_ms.min(plan.start_ms + LONGEST_MS),
            ..plan
        });
        inner.book.plans.sort_by_key(|p| p.start_ms);
        inner.save();
    });
    look_at_plans(&app, &state);
    told(&app, &state);
    Ok(())
}

#[tauri::command]
pub fn dvr_plan_remove(app: AppHandle, state: State<'_, TapeState>, id: String) {
    state.with(|inner| {
        inner.book.plans.retain(|p| p.id != id);
        inner.save();
    });
    told(&app, &state);
}

#[tauri::command]
pub fn storage_room(path: String) -> Option<tv_disk::Room> {
    tv_disk::room(Path::new(&path))
}

#[tauri::command]
pub fn download_hold(on: bool) {
    tv_disk::hold(on);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(start_ms: i64, end_ms: i64) -> Plan {
        Plan {
            id: "p".into(),
            start_ms,
            end_ms,
            show: StartArgs {
                url: "http://x/1".into(),
                output_dir: "/tmp".into(),
                filename: "News".into(),
                duration_sec: 0.0,
                channel_name: "One".into(),
                program_title: None,
                headers: HashMap::new(),
            },
            missed: None,
            tried: None,
            again_ms: 0,
        }
    }

    #[test]
    fn a_show_whose_channel_gives_nothing_is_tried_again_until_it_is_over() {
        let gone = Err(record::NOTHING.to_string());
        let p = after_nothing(plan(1_000_000, 2_000_000), &gone, 1_045_000).unwrap();
        assert_eq!((p.missed.clone(), p.tried.as_deref()), (None, Some(record::NOTHING)));
        assert_eq!(due(&p, 1_050_000), Due::Later);
        assert_eq!(due(&p, 1_105_000), Due::Now);
        // The next one failed just before the end: no other, also not while it would wait.
        let p = after_nothing(p, &gone, 1_939_000).unwrap();
        assert_eq!(due(&p, 1_945_000), Due::Missed);
        // Nothing until the clock ended it.
        assert!(after_nothing(p.clone(), &Ok(()), 2_000_000).is_some());
        // Stopped by a person.
        assert_eq!(after_nothing(p.clone(), &Ok(()), 1_500_000), None);
        // Copy protection doesn't go away.
        let locked = after_nothing(p, &Err(record::LOCKED.into()), 1_500_000).unwrap();
        assert_eq!(locked.missed.as_deref(), Some(record::LOCKED));
    }

    #[test]
    fn a_plan_goes_back_once_and_in_order() {
        let mut inner = Inner::default();
        inner.put_back(Plan { id: "late".into(), ..plan(5, 9) });
        inner.put_back(plan(1, 4));
        // Planned again meanwhile: that one counts.
        inner.put_back(Plan { tried: Some("x".into()), ..plan(1, 4) });
        let ids: Vec<_> = inner.book.plans.iter().map(|p| (p.id.as_str(), p.tried.is_some())).collect();
        assert_eq!(ids, [("p", false), ("late", false)]);
    }

    #[test]
    fn a_plan_is_made_while_its_show_is_on() {
        let p = plan(1_000_000, 2_000_000);
        assert_eq!(due(&p, 999_999), Due::Later);
        assert_eq!(due(&p, 1_000_000), Due::Now);
        // Switched on halfway: the rest is still worth having.
        assert_eq!(due(&p, 1_500_000), Due::Now);
        // Not for the last minute.
        assert_eq!(due(&p, 1_950_000), Due::Missed);
        assert_eq!(due(&p, 3_000_000), Due::Missed);
    }

    #[test]
    fn names_are_safe_and_never_taken_twice() {
        assert_eq!(safe_name("A/B: \"C\"?\n D."), "A B C D");
        assert_eq!(safe_name(" . "), "Recording");
        assert!(safe_name(&"é".repeat(200)).len() <= 150);
        let dir = std::env::temp_dir().join(format!("pier-tape-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = free_path(&dir, "News");
        assert_eq!(first, dir.join("News.m3u8"));
        // The video alone still counts: its list may be gone.
        std::fs::write(writer::beside(&first, writer::VIDEO), b"x").unwrap();
        assert_eq!(free_path(&dir, "News"), dir.join("News (2).m3u8"));
    }

    #[test]
    fn the_book_survives_a_version_that_knows_more() {
        let text = r#"{"plans":[{"id":"a","startMs":1,"endMs":2,"new":true,"show":{"url":"u","outputDir":"d","filename":"f","durationSec":0,"channelName":"c","programTitle":null}}]}"#;
        let book: Book = serde_json::from_str(text).unwrap();
        assert_eq!(book.plans[0].show.channel_name, "c");
        assert!(book.running.is_empty() && book.ended.is_empty());
        // And one that knew less: a recording under way from before.
        let text = r#"{"running":[{"endMs":2,"show":{"url":"u","outputDir":"d","filename":"f","durationSec":0,"channelName":"c","programTitle":null},"session":{"id":"s","outputPath":"p","channelName":"c","programTitle":null,"startedAtMs":1,"plannedDurationSec":0,"bytesWritten":0,"elapsedSec":0,"state":"recording","error":null}}]}"#;
        let book: Book = serde_json::from_str(text).unwrap();
        assert!(book.running[0].plan.is_none() && !book.running[0].session.again);
    }

    #[test]
    fn a_book_without_addresses_still_opens() {
        let text = r#"{"ended":[{"id":"a","outputPath":"p","channelName":"c","programTitle":null,"startedAtMs":1,"plannedDurationSec":0,"bytesWritten":5,"elapsedSec":1,"state":"done","error":null}]}"#;
        let book: Book = serde_json::from_str(text).unwrap();
        assert_eq!(book.ended[0].url, None);
    }
    /// Starting one needs the app itself, which a test has not, so this reads the one place
    /// where a new recording is made.
    #[test]
    fn a_new_recording_keeps_the_address_of_its_channel() {
        let source = include_str!("mod.rs");
        let begin = source.split("fn begin(").nth(1).unwrap();
        let begin = begin.split("async fn work(").next().unwrap();
        let begin = begin.split_whitespace().collect::<Vec<_>>().join(" ");
        let made = begin.split("unwrap_or_else(|| Session {").nth(1).unwrap();
        let made = made.split("});").next().unwrap();
        assert!(made.contains(" url: Some(show.url.clone()),"));
    }
}
