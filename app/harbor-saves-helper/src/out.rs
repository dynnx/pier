//! What goes to the app. A thread of its own writes it, so that nothing here ever waits for an
//! app that stopped reading: a backup that waits would keep Pier from its turn.
use serde_json::Value;
use std::{
    collections::VecDeque,
    io::Write,
    sync::{Condvar, Mutex, MutexGuard},
    time::Duration,
};

/// News past this is left out. The app gets one line to ask for everything again.
const NEWS_MAX: usize = 500;
/// An app that leaves this many answers is not reading any more.
const ANSWERS_MAX: usize = 1_000;

struct Waiting {
    /// With whether it is news.
    lines: VecDeque<(bool, String)>,
    answers: usize,
    news: usize,
    /// Written, but not taken by the app yet.
    writing: bool,
    /// Nobody listens any more.
    gone: bool,
}
pub struct Out {
    waiting: Mutex<Waiting>,
    moved: Condvar,
}
pub static OUT: Out = Out {
    waiting: Mutex::new(Waiting {
        lines: VecDeque::new(),
        answers: 0,
        news: 0,
        writing: false,
        gone: false,
    }),
    moved: Condvar::new(),
};
impl Out {
    fn lock(&self) -> MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// Never left out.
    pub fn answer(&self, line: Value) {
        let mut waiting = self.lock();
        if !waiting.gone {
            waiting.lines.push_back((false, line.to_string()));
            waiting.answers += 1;
        }
        self.moved.notify_all();
    }
    /// Whether the app still reads its answers.
    pub fn heard(&self) -> bool {
        let waiting = self.lock();
        !waiting.gone && waiting.answers < ANSWERS_MAX
    }
    pub fn news(&self, line: Value) {
        let mut waiting = self.lock();
        let line = (true, line.to_string());
        if waiting.gone || waiting.news >= NEWS_MAX || waiting.lines.contains(&line) {
            return;
        }
        waiting.news += 1;
        // The last one that fits says that there was more.
        let last = waiting.news == NEWS_MAX;
        let more = || (true, r#"{"event":"changed","data":{}}"#.into());
        waiting.lines.push_back(if last { more() } else { line });
        self.moved.notify_all();
    }
    pub fn write(&self) {
        let mut waiting = self.lock();
        loop {
            let Some((news, line)) = waiting.lines.pop_front() else {
                waiting = self.moved.wait(waiting).unwrap_or_else(|e| e.into_inner());
                continue;
            };
            if news {
                waiting.news -= 1;
            } else {
                waiting.answers -= 1;
            }
            waiting.writing = true;
            drop(waiting);
            let mut out = std::io::stdout().lock();
            let sent = writeln!(out, "{line}").and_then(|()| out.flush());
            drop(out);
            waiting = self.lock();
            waiting.writing = false;
            if sent.is_err() {
                waiting.gone = true;
                waiting.lines.clear();
                (waiting.answers, waiting.news) = (0, 0);
            }
            self.moved.notify_all();
        }
    }
    /// Before the end: what is left goes out, if the app still takes it.
    pub fn empty(&self, patience: Duration) {
        let left = |waiting: &mut Waiting| waiting.writing || !waiting.lines.is_empty();
        let _ = self.moved.wait_timeout_while(self.lock(), patience, left);
    }
}
