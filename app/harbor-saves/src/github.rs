//! Backups in a private repository of the person's own GitHub account. It holds the same files as a
//! backup folder, so a download of it can be added to Pier as one.
//!
//! Nothing in here talks to the internet itself: the app brings a `Web`.
use crate::{
    files::{self, SaveResult},
    service::lock,
    vault::FOLDER,
};
use base64::Engine;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub const REPO: &str = "pier-game-saves";
/// GitHub takes no bigger file.
pub const MAX_FILE: u64 = 100_000_000;
/// At most so much goes there on one look at whether the repository is still private.
const BATCH_FILES: u32 = 10;
const BATCH_BYTES: u64 = 5_000_000;
const BATCH_TIME: Duration = Duration::from_secs(10);
const API: &str = "https://api.github.com";
const WEB: &str = "https://github.com";
/// The same public number as the sign-in in src/lib/cloud/config.ts; a device sign-in has no secret.
const CLIENT: &str = "Ov23liXl4XM0sgAVHMhk";
/// Private repositories need all of `repo`; GitHub has nothing smaller for this kind of sign-in.
const SCOPE: &str = "repo";
const ANSWER_MAX: u64 = 64 * 1024 * 1024;
/// GitHub asks for a second between things that are made.
const PACE: Duration = Duration::from_secs(1);

pub struct Ask<'a> {
    pub method: &'static str,
    pub url: &'a str,
    pub token: Option<&'a str>,
    pub accept: &'static str,
    /// Its kind and contents.
    pub body: Option<(&'static str, Vec<u8>)>,
    /// A longer answer is refused.
    pub max: u64,
}
#[derive(Clone, Debug)]
pub struct Answer {
    pub status: u16,
    /// Seconds GitHub wants to be left alone (`retry-after`, or until the hour's limit is over).
    pub wait: Option<u64>,
    pub body: Vec<u8>,
}
/// The way to the internet. No redirects: a repository that moved is not ours any more.
pub trait Web: Send + Sync {
    /// "save_away" when there is no answer. `beat` hears of every piece that arrives and says
    /// whether to go on.
    fn send(&self, ask: Ask, beat: &mut dyn FnMut(u64) -> bool) -> SaveResult<Answer>;
    fn pause(&self, time: Duration) {
        std::thread::sleep(time);
    }
}

pub struct Approval {
    pub device: String,
    pub code: String,
    pub page: String,
    pub seconds: u64,
    pub every: u64,
}
pub enum Approved {
    Yes(String),
    NotYet,
    Slower,
}
/// Another word for a page of GitHub is not believed.
const PAGE: &str = "https://github.com/login/device";

/// The files in the repository as of one commit.
#[derive(Clone, Default)]
pub struct Shelf {
    pub branch: String,
    pub commit: String,
    tree: String,
    /// By path inside the backup folder: GitHub's own checksum and the size.
    pub names: HashMap<String, (String, u64)>,
    /// The number in its pier-saves.json.
    pub id: String,
}
pub enum Entry {
    /// Small text, sent along with the list.
    Text(String),
    /// GitHub's checksum of something that is there already.
    Blob(String, u64),
    Remove,
}
pub type Entries = BTreeMap<String, Entry>;

pub struct GitHub {
    web: Arc<dyn Web>,
    login: String,
    token: String,
    /// When GitHub wants a break: how many seconds.
    pub wait: AtomicU64,
    /// Contents sent since the repository was last seen to be private: from when, how many and
    /// how much.
    batch: Mutex<Option<(Instant, u32, u64)>>,
}
pub(crate) type Beat<'a> = &'a mut dyn FnMut(u64) -> bool;

fn text(value: &Value, name: &str) -> String {
    value[name].as_str().unwrap_or_default().into()
}
/// GitHub's names for things: only letters and digits may go into an address.
fn hex(value: &str) -> SaveResult<String> {
    let good = (40..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit());
    good.then(|| value.into()).ok_or("save_record")
}
fn word(value: &str, more: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && !value.contains("..")
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || more.contains(c))
}
fn parse(answer: &Answer) -> SaveResult<Value> {
    serde_json::from_slice(&answer.body).map_err(|_| "save_away")
}

fn form(web: &dyn Web, path: &str, fields: &[(&str, &str)]) -> SaveResult<Value> {
    // Every value is a number of ours or one of GitHub's, checked below.
    let body: Vec<String> = fields.iter().map(|(k, v)| format!("{k}={v}")).collect();
    let answer = web.send(
        Ask {
            method: "POST",
            url: &format!("{WEB}{path}"),
            token: None,
            accept: "application/json",
            body: Some((
                "application/x-www-form-urlencoded",
                body.join("&").into_bytes(),
            )),
            max: 100_000,
        },
        &mut |_| true,
    )?;
    parse(&answer)
}
pub fn begin(web: &dyn Web) -> SaveResult<Approval> {
    let answer = form(
        web,
        "/login/device/code",
        &[("client_id", CLIENT), ("scope", SCOPE)],
    )?;
    let (device, code) = (text(&answer, "device_code"), text(&answer, "user_code"));
    if !word(&device, "-_") || !word(&code, "-") {
        return Err("save_away");
    }
    Ok(Approval {
        device,
        code,
        page: PAGE.into(),
        seconds: answer["expires_in"].as_u64().unwrap_or(900).min(3600),
        every: answer["interval"].as_u64().unwrap_or(5).clamp(1, 60),
    })
}
pub fn approved(web: &dyn Web, device: &str) -> SaveResult<Approved> {
    let answer = form(
        web,
        "/login/oauth/access_token",
        &[
            ("client_id", CLIENT),
            ("device_code", device),
            (
                "grant_type",
                "urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code",
            ),
        ],
    )?;
    let token = text(&answer, "access_token");
    if !token.is_empty() {
        // Goes into a header.
        return if token.len() <= 1000 && token.bytes().all(|b| b.is_ascii_graphic()) {
            Ok(Approved::Yes(token))
        } else {
            Err("save_away")
        };
    }
    match text(&answer, "error").as_str() {
        "authorization_pending" => Ok(Approved::NotYet),
        "slow_down" => Ok(Approved::Slower),
        "expired_token" => Err("save_expired"),
        "access_denied" => Err("save_denied"),
        _ => Err("save_away"),
    }
}

impl GitHub {
    pub fn new(web: Arc<dyn Web>, login: &str, token: &str) -> Self {
        Self {
            web,
            login: login.into(),
            token: token.into(),
            wait: AtomicU64::new(0),
            batch: Mutex::default(),
        }
    }
    /// Whose sign-in this is.
    pub fn login(&self, beat: Beat) -> SaveResult<String> {
        let login = text(&self.good("GET", "/user", None, beat)?, "login");
        word(&login, "-_").then_some(login).ok_or("save_away")
    }
    fn send(
        &self,
        method: &'static str,
        path: &str,
        accept: &'static str,
        body: Option<&Value>,
        max: u64,
        beat: Beat,
    ) -> SaveResult<Answer> {
        if method != "GET" {
            self.web.pause(PACE);
        }
        let body = match body {
            Some(body) => Some((
                "application/json",
                serde_json::to_vec(body).map_err(|_| "save_record")?,
            )),
            None => None,
        };
        let answer = self.web.send(
            Ask {
                method,
                url: &format!("{API}{path}"),
                token: Some(&self.token),
                accept,
                body,
                max,
            },
            beat,
        )?;
        match answer.status {
            401 => Err("save_signin"),
            403 | 429 if answer.wait.is_some() || answer.status == 429 => {
                self.wait
                    .store(answer.wait.unwrap_or(60).clamp(1, 3600), Ordering::Relaxed);
                Err("save_wait")
            }
            500..=599 => Err("save_away"),
            _ => Ok(answer),
        }
    }
    fn json(
        &self,
        method: &'static str,
        path: &str,
        body: Option<&Value>,
        beat: Beat,
    ) -> SaveResult<Answer> {
        let accept = "application/vnd.github+json";
        self.send(method, path, accept, body, ANSWER_MAX, beat)
    }
    fn good(
        &self,
        method: &'static str,
        path: &str,
        body: Option<&Value>,
        beat: Beat,
    ) -> SaveResult<Value> {
        let answer = self.json(method, path, body, beat)?;
        match answer.status {
            200..=299 => parse(&answer),
            _ => Err("save_refused"),
        }
    }
    /// Somebody can make the repository public at any moment. Asked right before anything goes
    /// there: before every change of the branch, and for contents before each small batch. What is
    /// already under way in that batch can't be called back.
    fn private(&self, bytes: u64, now: bool, beat: Beat) -> SaveResult<()> {
        {
            let mut batch = lock(&self.batch);
            if let (Some((since, files, sum)), false) = (batch.as_mut(), now) {
                let small = *files < BATCH_FILES && *sum + bytes <= BATCH_BYTES;
                if small && since.elapsed() < BATCH_TIME {
                    (*files, *sum) = (*files + 1, *sum + bytes);
                    return Ok(());
                }
            }
            *batch = None;
        }
        let path = format!("/repos/{}/{REPO}", self.login);
        let answer = self.json("GET", &path, None, beat)?;
        if answer.status != 200 {
            return Err("save_folder");
        }
        if parse(&answer)?["private"] != true {
            return Err("save_public");
        }
        *lock(&self.batch) = Some((Instant::now(), 1, bytes));
        Ok(())
    }
    fn git(&self, rest: &str) -> String {
        format!("/repos/{}/{REPO}/git/{rest}", self.login)
    }

    /// Finds the repository, or makes it when there never was one (`known`: the number of the one
    /// from before). Asked every time, for somebody can make it public.
    pub fn open(&self, known: Option<&str>, last: Option<&Shelf>, beat: Beat) -> SaveResult<Shelf> {
        let path = format!("/repos/{}/{REPO}", self.login);
        let answer = self.json("GET", &path, None, beat)?;
        let mut made = false;
        let about = match answer.status {
            200 => parse(&answer)?,
            // Only at the first visit: one that is gone later was taken away by the person.
            404 if known.is_none() => {
                made = true;
                let wish = json!({
                    "name": REPO,
                    "private": true,
                    "auto_init": true,
                    "description": "Game save backups made by Pier",
                });
                self.good("POST", "/user/repos", Some(&wish), beat)?
            }
            _ => return Err("save_folder"),
        };
        if about["private"] != true {
            return Err("save_public");
        }
        let owner = text(&about["owner"], "login");
        let branch = text(&about, "default_branch");
        if !owner.eq_ignore_ascii_case(&self.login)
            || text(&about, "name") != REPO
            || !word(&branch, "-_.")
        {
            return Err("save_folder");
        }
        let commit = self.head(&branch, beat)?;
        if let Some(last) = last.filter(|last| last.commit == commit && last.branch == branch) {
            return Ok(last.clone());
        }
        let (mut shelf, strange) = self.read(&branch, commit, beat)?;
        if !shelf.names.contains_key("pier-saves.json") {
            // A repository of the same name with other things in it.
            if known.is_some() || !made && strange {
                return Err("save_folder");
            }
            let id = uuid::Uuid::new_v4();
            let text = json!({"version": 1, "id": id.to_string()}).to_string();
            self.commit(
                &mut shelf,
                Entries::from([("pier-saves.json".into(), Entry::Text(text))]),
                beat,
            )?;
        }
        // Read back also when it was made just now: another computer may have been faster.
        let bytes = self.get(&shelf, "pier-saves.json", 10_000, beat)?;
        let mark: Value = serde_json::from_slice(&bytes).map_err(|_| "save_record")?;
        // A newer Pier may keep them in another way.
        if mark["version"] != 1 {
            return Err("save_record");
        }
        shelf.id = text(&mark, "id");
        if uuid::Uuid::parse_str(&shelf.id).is_err() {
            return Err("save_record");
        }
        if known.is_some_and(|known| known != shelf.id) {
            return Err("save_folder");
        }
        Ok(shelf)
    }
    fn head(&self, branch: &str, beat: Beat) -> SaveResult<String> {
        let path = self.git(&format!("ref/heads/{branch}"));
        hex(&text(
            &self.good("GET", &path, None, beat)?["object"],
            "sha",
        ))
    }
    /// Also gives whether there is anything that isn't Pier's.
    fn read(&self, branch: &str, commit: String, beat: Beat) -> SaveResult<(Shelf, bool)> {
        let about = self.good("GET", &self.git(&format!("commits/{commit}")), None, beat)?;
        let tree = hex(&text(&about["tree"], "sha"))?;
        let mut shelf = Shelf {
            branch: branch.into(),
            commit,
            tree: tree.clone(),
            names: HashMap::new(),
            id: String::new(),
        };
        let mut strange = false;
        // A very long list comes in pieces: then folder by folder.
        let mut todo = vec![(String::new(), tree)];
        while let Some((folder, sha)) = todo.pop() {
            let whole = self.git(&format!("trees/{sha}?recursive=1"));
            let mut list = self.good("GET", &whole, None, beat)?;
            let pieces = list["truncated"] == true;
            if pieces {
                list = self.good("GET", &self.git(&format!("trees/{sha}")), None, beat)?;
                if list["truncated"] == true {
                    return Err("save_record");
                }
            }
            for one in list["tree"].as_array().ok_or("save_away")? {
                let path = format!("{folder}{}", text(one, "path"));
                let sha = hex(&text(one, "sha"))?;
                match (text(one, "type").as_str(), text(one, "mode").as_str()) {
                    ("tree", _) if pieces => todo.push((format!("{path}/"), sha)),
                    ("tree", _) => {}
                    ("blob", "100644" | "100755") => {
                        let own = path
                            .strip_prefix(FOLDER)
                            .and_then(|rest| rest.strip_prefix('/'));
                        match own {
                            Some(own) => {
                                let size = one["size"].as_u64().unwrap_or(0);
                                shelf.names.insert(own.into(), (sha, size));
                            }
                            None => strange |= path != "README.md",
                        }
                    }
                    // Links and other repositories.
                    _ => strange = true,
                }
            }
        }
        Ok((shelf, strange))
    }
    pub fn get(&self, shelf: &Shelf, path: &str, max: u64, beat: Beat) -> SaveResult<Vec<u8>> {
        let (sha, bytes) = shelf.names.get(path).ok_or("save_record")?;
        if *bytes > max {
            return Err("save_record");
        }
        let path = self.git(&format!("blobs/{sha}"));
        let raw = "application/vnd.github.raw+json";
        let answer = self.send("GET", &path, raw, None, max, beat)?;
        match answer.status {
            200 => Ok(answer.body),
            404 => Err("save_integrity"),
            _ => Err("save_refused"),
        }
    }
    /// Contents that nothing points to yet. "save_big" when GitHub doesn't want them.
    pub fn send_blob(&self, bytes: &[u8], beat: Beat) -> SaveResult<String> {
        if bytes.len() as u64 > MAX_FILE {
            return Err("save_big");
        }
        let body = json!({
            "encoding": "base64",
            "content": base64::engine::general_purpose::STANDARD.encode(bytes),
        });
        self.private(bytes.len() as u64, false, beat)?;
        let answer = self.json("POST", &self.git("blobs"), Some(&body), beat)?;
        match answer.status {
            201 => hex(&text(&parse(&answer)?, "sha")),
            413 | 422 => Err("save_big"),
            _ => Err("save_refused"),
        }
    }
    /// All of it at once or nothing. When another computer was faster, on top of what it did.
    pub fn commit(&self, shelf: &mut Shelf, mut entries: Entries, beat: Beat) -> SaveResult<()> {
        for _ in 0..5 {
            // What another computer deleted meanwhile doesn't come back.
            entries.retain(|path, entry| match (entry, path.strip_suffix(".json")) {
                (_, Some("pier-saves")) => !shelf.names.contains_key(path),
                (Entry::Remove, _) => shelf.names.contains_key(path),
                (_, Some(path)) => !shelf.names.contains_key(&format!("{path}.gone")),
                _ => true,
            });
            if entries.is_empty() {
                return Ok(());
            }
            let list: Vec<Value> = entries
                .iter()
                .map(|(path, entry)| {
                    let mut one = json!({
                        "path": format!("{FOLDER}/{path}"), "mode": "100644", "type": "blob",
                    });
                    match entry {
                        Entry::Text(text) => one["content"] = json!(text),
                        Entry::Blob(sha, _) => one["sha"] = json!(sha),
                        Entry::Remove => one["sha"] = Value::Null,
                    }
                    one
                })
                .collect();
            let wish = json!({"base_tree": shelf.tree, "tree": list});
            // The records are in this one.
            self.private(0, true, beat)?;
            let made = self.good("POST", &self.git("trees"), Some(&wish), beat)?;
            let tree = hex(&text(&made, "sha"))?;
            let wish = json!({
                "message": "Game save backup", "tree": tree, "parents": [shelf.commit],
            });
            let made = self.good("POST", &self.git("commits"), Some(&wish), beat)?;
            let commit = hex(&text(&made, "sha"))?;
            let head = self.git(&format!("refs/heads/{}", shelf.branch));
            let wish = json!({"sha": commit, "force": false});
            self.private(0, true, beat)?;
            let answer = self.json("PATCH", &head, Some(&wish), beat)?;
            *lock(&self.batch) = None;
            let done = match answer.status {
                200 => true,
                409 | 422 => false,
                _ => return Err("save_refused"),
            };
            let now = if done {
                commit
            } else {
                self.head(&shelf.branch, beat)?
            };
            let id = std::mem::take(&mut shelf.id);
            *shelf = self.read(&shelf.branch, now, beat)?.0;
            shelf.id = id;
            if done {
                return Ok(());
            }
        }
        Err("save_busy")
    }
}
/// Safe to send as text: comes back exactly as it was.
pub fn plain(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok()?;
    (bytes.len() <= 256 * 1024 && !text.chars().any(char::is_control)).then(|| text.into())
}
/// Where contents are inside the backup folder.
pub fn contents(sha: &str) -> SaveResult<String> {
    if !files::is_digest(sha) {
        return Err("save_record");
    }
    Ok(format!("files/{}/{sha}", &sha[..2]))
}
