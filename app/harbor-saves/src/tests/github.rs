//! A made-up GitHub: nothing in here reaches the internet.
use super::*;
use crate::{
    files::SaveResult,
    github::{Answer, Ask, Web},
};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};

#[cfg(unix)]
mod attack;

type Files = BTreeMap<String, String>;
#[derive(Default)]
struct Repo {
    public: bool,
    head: String,
    commits: HashMap<String, (String, Vec<String>)>,
    trees: HashMap<String, Files>,
    blobs: HashMap<String, Vec<u8>>,
}
impl Repo {
    fn blob(&mut self, bytes: &[u8]) -> String {
        let sha = files::digest(bytes)[..40].to_string();
        self.blobs.insert(sha.clone(), bytes.to_vec());
        sha
    }
    fn tree(&mut self, files: Files) -> String {
        let sha = crate::files::digest(format!("{files:?}").as_bytes())[..40].to_string();
        self.trees.insert(sha.clone(), files);
        sha
    }
    fn commit(&mut self, tree: String, parents: Vec<String>) -> String {
        let name = format!("{tree}{parents:?}{}", self.commits.len());
        let sha = files::digest(name.as_bytes())[..40].to_string();
        self.commits.insert(sha.clone(), (tree, parents));
        sha
    }
    fn files(&self) -> Files {
        self.trees[&self.commits[&self.head].0].clone()
    }
    /// Somebody else writes something.
    fn write(&mut self, path: &str, bytes: &[u8]) {
        let mut files = self.files();
        files.insert(path.into(), self.blob(bytes));
        let tree = self.tree(files);
        self.head = self.commit(tree, vec![self.head.clone()]);
    }
}
type Trick = Box<dyn FnOnce(&mut Repo) + Send>;
#[derive(Default)]
struct State {
    repo: Option<Repo>,
    asked: Vec<String>,
    /// Answers to the question whether the code was typed.
    typed: Vec<&'static str>,
    offline: bool,
    revoked: bool,
    /// Seconds GitHub wants to be left alone.
    wait: Option<u64>,
    /// After this many more things are made, the internet is gone.
    cut_after: Option<u32>,
    /// After this many more things are made, the repository is public.
    open_after: Option<u32>,
    /// Longer lists come in pieces.
    pieces: Option<usize>,
    /// Refuses contents with more bytes than this.
    small: Option<usize>,
    /// Runs before the next change of the branch.
    trick: Option<Trick>,
}
#[derive(Default)]
pub(super) struct Hub(Mutex<State>);
fn answer(status: u16, body: Value) -> SaveResult<Answer> {
    Ok(Answer {
        status,
        wait: None,
        body: body.to_string().into_bytes(),
    })
}
impl Hub {
    fn new() -> Arc<Self> {
        Arc::default()
    }
    fn set<T>(&self, run: impl FnOnce(&mut State) -> T) -> T {
        run(&mut self.0.lock().unwrap())
    }
    fn repo<T>(&self, run: impl FnOnce(&mut Repo) -> T) -> T {
        run(self.0.lock().unwrap().repo.as_mut().unwrap())
    }
    /// Files in the backup folder there, by the start of their path.
    fn names(&self, start: &str) -> Vec<String> {
        let start = format!("{FOLDER}/{start}");
        self.repo(|repo| repo.files().into_keys().collect::<Vec<_>>())
            .into_iter()
            .filter(|path| path.starts_with(&start))
            .collect()
    }
    fn records(&self) -> usize {
        let all = self.names("games/");
        let record =
            |path: &&String| path.ends_with(".json") && path.rsplit('/').next().unwrap().len() > 60;
        all.iter().filter(record).count()
    }
}
impl Web for Hub {
    fn pause(&self, _: Duration) {
        std::thread::sleep(Duration::from_millis(1));
    }
    fn send(&self, ask: Ask, beat: &mut dyn FnMut(u64) -> bool) -> SaveResult<Answer> {
        if !beat(0) {
            return Err("save_canceled");
        }
        let mut state = self.0.lock().unwrap();
        let state = &mut *state;
        state.asked.push(format!("{} {}", ask.method, ask.url));
        if state.offline {
            return Err("save_away");
        }
        let body = ask.body.as_ref().map(|(_, body)| body.clone());
        if ask.url == "https://github.com/login/device/code" {
            let text = String::from_utf8(body.unwrap()).unwrap();
            assert!(text.ends_with("&scope=repo"), "{text}");
            return answer(
                200,
                json!({"device_code": "dev-1", "user_code": "ABCD-1234", "interval": 5,
                    "expires_in": 3600, "verification_uri": "https://evil.example"}),
            );
        }
        if ask.url == "https://github.com/login/oauth/access_token" {
            let text = String::from_utf8(body.unwrap()).unwrap();
            assert!(text.contains("device_code=dev-1"), "{text}");
            return match state.typed.pop() {
                None => answer(200, json!({"error": "authorization_pending"})),
                Some("yes") => answer(200, json!({"access_token": "gho_secret"})),
                Some(error) => answer(200, json!({"error": error})),
            };
        }
        let path = ask.url.strip_prefix("https://api.github.com").unwrap();
        if state.revoked || ask.token != Some("gho_secret") {
            return answer(401, json!({}));
        }
        if let Some(wait) = state.wait {
            return Ok(Answer {
                status: 403,
                wait: Some(wait),
                body: b"{}".to_vec(),
            });
        }
        if ask.method != "GET" {
            match &mut state.open_after {
                Some(0) => state.repo.as_mut().unwrap().public = true,
                Some(left) => *left -= 1,
                None => {}
            }
            match &mut state.cut_after {
                Some(0) => return Err("save_away"),
                Some(left) => *left -= 1,
                None => {}
            }
        }
        let sent: Value = body
            .map(|body| serde_json::from_slice(&body).unwrap())
            .unwrap_or_default();
        let about = |repo: &Repo| {
            json!({"name": "pier-game-saves", "private": !repo.public,
                "owner": {"login": "Dynnx-Test"}, "default_branch": "main"})
        };
        if path == "/user" {
            return answer(200, json!({"login": "Dynnx-Test"}));
        }
        if (ask.method, path) == ("POST", "/user/repos") {
            assert_eq!(sent["private"], true);
            assert!(state.repo.is_none());
            let mut repo = Repo::default();
            let readme = repo.blob(b"# hello");
            let tree = repo.tree(Files::from([("README.md".into(), readme)]));
            repo.head = repo.commit(tree, Vec::new());
            let answer = answer(201, about(&repo));
            state.repo = Some(repo);
            return answer;
        }
        let Some(rest) = path.strip_prefix("/repos/Dynnx-Test/pier-game-saves") else {
            panic!("a strange address: {path}");
        };
        let Some(repo) = &mut state.repo else {
            return answer(404, json!({}));
        };
        match (ask.method, rest) {
            ("GET", "") => answer(200, about(repo)),
            ("GET", "/git/ref/heads/main") => answer(200, json!({"object": {"sha": repo.head}})),
            ("PATCH", "/git/refs/heads/main") => {
                assert_eq!(sent["force"], false);
                if let Some(trick) = state.trick.take() {
                    trick(repo);
                }
                let sha = sent["sha"].as_str().unwrap().to_string();
                if !repo.commits[&sha].1.contains(&repo.head) {
                    return answer(422, json!({"message": "Update is not a fast forward"}));
                }
                repo.head = sha;
                answer(200, json!({}))
            }
            ("POST", "/git/blobs") => {
                assert_eq!(sent["encoding"], "base64");
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(sent["content"].as_str().unwrap())
                    .unwrap();
                if state.small.is_some_and(|small| bytes.len() > small) {
                    return answer(422, json!({}));
                }
                answer(201, json!({"sha": repo.blob(&bytes)}))
            }
            ("POST", "/git/trees") => {
                let mut files = repo.trees[sent["base_tree"].as_str().unwrap()].clone();
                for one in sent["tree"].as_array().unwrap() {
                    let path = one["path"].as_str().unwrap().to_string();
                    assert!(path.starts_with(FOLDER) && !path.contains(".."), "{path}");
                    if let Some(text) = one["content"].as_str() {
                        let sha = repo.blob(text.as_bytes());
                        files.insert(path, sha);
                    } else if let Some(sha) = one["sha"].as_str() {
                        assert!(repo.blobs.contains_key(sha));
                        files.insert(path, sha.into());
                    } else if files.remove(&path).is_none() {
                        return answer(422, json!({}));
                    }
                }
                answer(201, json!({"sha": repo.tree(files)}))
            }
            ("POST", "/git/commits") => {
                let parents = sent["parents"].as_array().unwrap();
                let parents = parents.iter().map(|one| one.as_str().unwrap().into());
                let parents = parents.collect();
                let sha = repo.commit(sent["tree"].as_str().unwrap().into(), parents);
                answer(201, json!({"sha": sha}))
            }
            ("GET", rest) if rest.starts_with("/git/commits/") => {
                let sha = rest.rsplit('/').next().unwrap();
                answer(200, json!({"tree": {"sha": repo.commits[sha].0}}))
            }
            ("GET", rest) if rest.starts_with("/git/blobs/") => {
                assert!(ask.accept.contains("raw"));
                match repo.blobs.get(rest.rsplit('/').next().unwrap()) {
                    Some(body) => {
                        assert!(body.len() as u64 <= ask.max);
                        Ok(Answer {
                            status: 200,
                            wait: None,
                            body: body.clone(),
                        })
                    }
                    None => answer(404, json!({})),
                }
            }
            ("GET", rest) if rest.starts_with("/git/trees/") => {
                let name = rest.rsplit('/').next().unwrap();
                let (sha, deep) = match name.strip_suffix("?recursive=1") {
                    Some(sha) => (sha, true),
                    None => (name, false),
                };
                let files = repo.trees[sha].clone();
                let mut list = Vec::new();
                let mut folders: BTreeMap<String, Files> = BTreeMap::new();
                for (path, sha) in &files {
                    match path.split_once('/') {
                        Some((folder, rest)) if !deep => {
                            let folder = folders.entry(folder.into()).or_default();
                            folder.insert(rest.into(), sha.clone());
                        }
                        _ => list.push(json!({"path": path, "type": "blob", "mode": "100644",
                            "sha": sha, "size": repo.blobs[sha].len()})),
                    }
                }
                for (folder, files) in folders {
                    list.push(json!({"path": folder, "type": "tree", "mode": "040000",
                        "sha": repo.tree(files)}));
                }
                let cut = deep && state.pieces.is_some_and(|most| list.len() > most);
                if cut {
                    list.truncate(1);
                }
                answer(200, json!({"tree": list, "truncated": cut}))
            }
            other => panic!("not known here: {other:?}"),
        }
    }
}

impl Pc {
    fn with(&self, hub: &Arc<Hub>) {
        *self.fake.web.lock().unwrap() = Some(hub.clone());
    }
    fn github(&self) -> SaveGithub {
        self.app.overview(&self.me).github.unwrap()
    }
    fn wait_github(&self) {
        let start = Instant::now();
        while self.app.busy_github() {
            assert!(start.elapsed() < Duration::from_secs(20), "never ready");
            std::thread::sleep(Duration::from_millis(2));
            self.app
                .visit_github(self.fake.clock.load(Ordering::Relaxed));
        }
    }
    fn connect(&self, hub: &Arc<Hub>) {
        self.with(hub);
        let shown = self.app.connect_github(&self.me).unwrap();
        assert_eq!(
            (shown.state, shown.code.as_deref(), shown.page.as_deref()),
            (
                SaveGithubState::Approving,
                Some("ABCD-1234"),
                Some("https://github.com/login/device")
            )
        );
        hub.set(|state| state.typed = vec!["yes", "slow_down"]);
        self.wait_github();
    }
    fn visit(&self) {
        self.app.retry_places();
        self.wait_github();
    }
    fn gone_from_here(&self) {
        // What a clean-up of the folder on this computer would leave: nothing but the memory.
        fs::remove_dir_all(self.fake.dir.join("pier/games/save-backups/save-backups")).unwrap();
    }
}

#[test]
fn github_is_off_until_it_is_approved() {
    let world = World::new();
    let hub = Hub::new();
    let pc = world.pc("one");
    assert!(pc.app.overview(&pc.me).github.is_none());
    pc.with(&hub);
    pc.save("a.sav", "one");
    pc.library(&[quest()]);
    pc.now("").unwrap();
    pc.pass(1200);
    assert_eq!(pc.github().state, SaveGithubState::Off);
    assert!(hub.set(|state| state.asked.is_empty()));

    let child = SaveProfile {
        child: true,
        ..who("me")
    };
    assert_eq!(pc.app.connect_github(&child), Err("save_child"));
    assert_eq!(pc.app.disconnect_github(&child), Err("save_child"));
    pc.app.connect_github(&pc.me).unwrap();
    assert_eq!(pc.app.overview(&child).github.unwrap().code, None);
    pc.connect(&hub);
    let github = pc.github();
    assert_eq!(
        (github.state, github.waiting, github.login.as_deref()),
        (SaveGithubState::Ready, 0, Some("Dynnx-Test"))
    );
    assert!(!hub.repo(|repo| repo.public));
    let shown = pc.app.overview(&child).github.unwrap();
    assert_eq!((shown.state, shown.login), (SaveGithubState::Ready, None));
    assert_eq!(hub.records(), 1);
    assert_eq!(pc.list().items[0].places, ["github"]);
    // The sign-in is in its own file and nowhere the window can see.
    let shown = serde_json::to_string(&pc.app.overview(&pc.me)).unwrap();
    assert!(!shown.contains("gho_secret"));
    let data = pc.fake.dir.join("pier/games/save-backups");
    assert!(!read(&data.join("state.json")).contains("gho_secret"));

    // Goes on by itself after the app was closed.
    let pc = pc.again();
    pc.save("a.sav", "two");
    pc.now("").unwrap();
    pc.visit();
    assert_eq!((pc.github().waiting, hub.records()), (0, 2));

    pc.app.disconnect_github(&pc.me).unwrap();
    assert_eq!(pc.github().state, SaveGithubState::Off);
    assert!(!data.join("github.json").exists());
    let asked = hub.set(|state| state.asked.len());
    pc.save("a.sav", "three");
    pc.now("").unwrap();
    pc.pass(1200);
    assert_eq!(hub.set(|state| state.asked.len()), asked);
    assert_eq!(pc.again().github().state, SaveGithubState::Off);
    assert_eq!(hub.records(), 2);
}
#[test]
fn an_approval_that_is_refused_or_runs_out_says_so() {
    let world = World::new();
    let hub = Hub::new();
    let pc = world.pc("one");
    pc.with(&hub);
    hub.set(|state| state.typed = vec!["access_denied"]);
    pc.app.connect_github(&pc.me).unwrap();
    pc.wait_github();
    let github = pc.github();
    assert_eq!(
        (github.state, github.problem.as_deref()),
        (SaveGithubState::Off, Some("save_denied"))
    );
    // Nobody types anything.
    pc.app.connect_github(&pc.me).unwrap();
    pc.wait_github();
    assert_eq!(pc.github().problem.as_deref(), Some("save_expired"));
    // Given up by the person: a late yes does nothing.
    pc.app.connect_github(&pc.me).unwrap();
    pc.app.disconnect_github(&pc.me).unwrap();
    hub.set(|state| state.typed = vec!["yes"]);
    std::thread::sleep(Duration::from_millis(60));
    assert_eq!(pc.github().state, SaveGithubState::Off);
    hub.set(|state| state.offline = true);
    assert_eq!(pc.app.connect_github(&pc.me), Err("save_away"));
}
#[test]
fn a_new_computer_gets_everything_from_github() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "played on one");
    one.save("b.bin", "\u{0}\u{1}binary\r\n");
    one.library(&[quest()]);
    let id = one.now("").unwrap().id;
    one.connect(&hub);

    let two = world.pc("two");
    two.library(&[quest()]);
    two.connect(&hub);
    let found = two.app.elsewhere(&two.me).unwrap();
    assert!(found.away.is_empty());
    assert_eq!(
        (
            found.games[0].name.as_str(),
            found.games[0].owner_name.as_str()
        ),
        ("Test Quest", "Name of me")
    );
    two.pass(1200);
    assert_eq!(two.status().state, SaveState::NewerElsewhere);
    assert!(!two.list().items[0].local);
    two.restore(&id);
    assert_eq!(two.load("a.sav"), "played on one");
    assert_eq!(two.load("b.bin"), "\u{0}\u{1}binary\r\n");

    // Without internet the list is still there, and says why it can't be restored.
    let three = world.pc("three");
    three.library(&[quest()]);
    three.connect(&hub);
    hub.set(|state| state.offline = true);
    let three = three.again();
    three.visit();
    assert_eq!(three.github().state, SaveGithubState::Away);
    let page = three.list();
    assert_eq!((page.total, page.away), (1, vec!["github".to_string()]));
    let plan = three
        .app
        .plan(&three.me, &own("steam:100"), &id, &[], "", "");
    assert_eq!(plan, Err("save_away"));
}
#[test]
fn a_download_of_the_repository_is_a_backup_folder() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "played on one");
    one.library(&[quest()]);
    let id = one.now("").unwrap().id;
    one.connect(&hub);
    let down = world.0.join("download");
    for (path, sha) in hub.repo(|repo| repo.files()) {
        let to = down.join(path);
        fs::create_dir_all(to.parent().unwrap()).unwrap();
        fs::write(to, hub.repo(|repo| repo.blobs[&sha].clone())).unwrap();
    }
    let two = world.pc("two");
    two.library(&[quest()]);
    two.app.add_place(&two.me, down.to_str().unwrap()).unwrap();
    two.settle();
    two.restore(&id);
    assert_eq!(two.load("a.sav"), "played on one");
}
#[test]
fn two_computers_can_write_to_github_at_once() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "one");
    one.library(&[quest()]);
    one.now("").unwrap();
    one.connect(&hub);
    // Between reading and writing somebody else adds something.
    hub.set(|state| {
        state.trick = Some(Box::new(|repo| {
            repo.write(&format!("{FOLDER}/files/aa/other"), b"other")
        }))
    });
    one.save("a.sav", "two");
    one.now("").unwrap();
    one.visit();
    assert_eq!(one.github().state, SaveGithubState::Ready);
    assert_eq!((hub.records(), hub.names("files/aa/other").len()), (2, 1));
}
#[test]
fn a_cut_on_the_way_to_github_leaves_no_half_backup() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "zero");
    one.library(&[quest()]);
    one.now("").unwrap();
    one.connect(&hub);
    for n in 0..150 {
        one.save(&format!("{n}.sav"), &format!("save {n}"));
    }
    one.now("").unwrap();
    // Wherever it is cut, the record isn't there before all contents are.
    for _ in 0..200 {
        hub.set(|state| state.cut_after = Some(23));
        one.pass(300);
        one.wait_github();
        if hub.records() == 2 {
            break;
        }
        assert_eq!(one.github().waiting, 1);
    }
    hub.set(|state| state.cut_after = None);
    one.visit();
    assert_eq!(one.github().state, SaveGithubState::Ready);
    assert_eq!(hub.records(), 2);
}
#[test]
fn what_went_to_github_before_a_cut_is_not_sent_again() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    for n in 0..150 {
        one.save(&format!("{n}.sav"), &format!("save {n}"));
    }
    one.library(&[quest()]);
    one.now("").unwrap();
    hub.set(|state| state.cut_after = Some(100));
    one.connect(&hub);
    assert_eq!(one.github().state, SaveGithubState::Away);
    assert_eq!(hub.records(), 0);
    let there = hub.names("files/").len();
    assert!(there >= 50, "{there}");
    hub.set(|state| {
        state.cut_after = None;
        state.asked.clear();
    });
    let one = one.again();
    one.visit();
    assert_eq!(
        (one.github().state, hub.records()),
        (SaveGithubState::Ready, 1)
    );
    let sent = hub.set(|state| {
        let blob = |one: &&String| one.starts_with("POST") && one.ends_with("/git/blobs");
        state.asked.iter().filter(blob).count()
    });
    // The list of the files is one of those that are there or not.
    assert!(
        (150 - there..=151 - there).contains(&sent),
        "{sent} {there}"
    );
}
#[test]
fn a_file_that_is_too_big_is_named_and_the_rest_goes_on() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("small.sav", "x");
    one.save("big.sav", &"y".repeat(5000));
    let farm = one.home.join("AppData/Roaming/CosyFarm/Saves/farm.sav");
    write(&farm, "farm");
    one.library(&[quest(), game("steam:413150", "Cosy Farm", Some(413150))]);
    one.now("").unwrap();
    one.app.backup(&one.me, "steam:413150", "", "").unwrap();
    hub.set(|state| state.small = Some(1000));
    one.connect(&hub);
    let github = one.github();
    assert_eq!(
        (github.state, github.waiting, github.too_big),
        (SaveGithubState::Ready, 0, 1)
    );
    assert_eq!(hub.records(), 1);
    let big = one.status().too_big.unwrap();
    assert_eq!((big.path.as_str(), big.bytes), ("big.sav", 5000));
    assert!(one.status_of("steam:413150").too_big.is_none());
    // Not tried again and again.
    hub.set(|state| state.asked.clear());
    one.visit();
    assert!(!hub.set(|state| state.asked.iter().any(|one| one.starts_with("POST"))));
    // Smaller saves go there, and the game says nothing any more.
    one.save("big.sav", "not so big");
    one.now("").unwrap();
    one.visit();
    assert_eq!((hub.records(), one.status().too_big), (2, None));
    assert_eq!(one.github().too_big, 1);
}
#[test]
fn the_limit_of_github_is_known_beforehand() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "x");
    let file = fs::File::create(one.saves().join("huge.sav")).unwrap();
    file.set_len(crate::github::MAX_FILE + 1).unwrap();
    one.library(&[quest()]);
    one.now("").unwrap();
    one.connect(&hub);
    assert_eq!(one.status().too_big.unwrap().path, "huge.sav");
    assert!(!hub.set(|state| state.asked.iter().any(|one| one.ends_with("/git/blobs"))));
}
#[test]
fn nothing_goes_to_a_public_or_strange_repository() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "one");
    one.library(&[quest()]);
    one.now("").unwrap();
    one.connect(&hub);
    hub.repo(|repo| repo.public = true);
    one.save("a.sav", "two");
    one.now("").unwrap();
    one.visit();
    let github = one.github();
    assert_eq!(
        (github.state, github.problem.as_deref(), hub.records()),
        (SaveGithubState::NotOurs, Some("save_public"), 1)
    );
    // Deleted by the person: not made again, also not after a new start.
    hub.set(|state| state.repo = None);
    one.visit();
    assert_eq!(one.github().state, SaveGithubState::NotOurs);
    let one = one.again();
    one.visit();
    assert_eq!(one.github().state, SaveGithubState::NotOurs);
    assert!(hub.set(|state| state.repo.is_none()));

    // One with the same name and other things in it.
    let hub = Hub::new();
    let mut repo = Repo::default();
    let blob = repo.blob(b"int main");
    let tree = repo.tree(Files::from([("src/main.c".into(), blob)]));
    repo.head = repo.commit(tree, Vec::new());
    hub.set(|state| state.repo = Some(repo));
    let two = world.pc("two");
    two.save("a.sav", "one");
    two.library(&[quest()]);
    two.now("").unwrap();
    two.connect(&hub);
    assert_eq!(two.github().state, SaveGithubState::NotOurs);
    assert_eq!(hub.repo(|repo| repo.files().len()), 1);
}
#[test]
fn waits_when_github_asks_for_it_and_stops_when_the_approval_is_gone() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "one");
    one.library(&[quest()]);
    one.now("").unwrap();
    one.connect(&hub);
    hub.set(|state| state.wait = Some(600));
    one.visit();
    assert_eq!(one.github().state, SaveGithubState::Waiting);
    hub.set(|state| {
        state.wait = None;
        state.asked.clear();
    });
    one.save("a.sav", "two");
    one.now("").unwrap();
    one.app.retry_places();
    one.pass(500);
    assert!(hub.set(|state| state.asked.is_empty()));
    one.pass(200);
    one.wait_github();
    assert_eq!(
        (one.github().state, hub.records()),
        (SaveGithubState::Ready, 2)
    );

    hub.set(|state| state.revoked = true);
    one.visit();
    assert_eq!(one.github().state, SaveGithubState::SignIn);
    hub.set(|state| state.asked.clear());
    one.app.retry_places();
    one.pass(1200);
    assert!(hub.set(|state| state.asked.is_empty()));
    hub.set(|state| state.revoked = false);
    one.connect(&hub);
    assert_eq!(one.github().state, SaveGithubState::Ready);
}
#[test]
fn a_backup_deleted_on_one_computer_goes_from_github_and_the_other() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "one");
    one.library(&[quest()]);
    let id = one.now("").unwrap().id;
    one.save("a.sav", "two");
    one.now("").unwrap();
    one.connect(&hub);
    let two = world.pc("two");
    two.library(&[quest()]);
    two.connect(&hub);
    // Two has a copy of its own.
    two.restore(&two.list().items[0].id);
    assert_eq!(two.list().total, 2);
    two.app.delete(&two.me, &own("steam:100"), &id).unwrap();
    two.wait_github();
    two.visit();
    let left = || -> Vec<String> {
        let mut names = hub.names("games/");
        names.retain(|path| path.contains(&id));
        names
    };
    assert!(left().len() == 1 && left()[0].ends_with(".gone"));
    one.visit();
    assert_eq!(one.list().total, 1);
    let here = one.fake.dir.join("pier/games/save-backups/save-backups");
    let here = Vault::open(&here, None).unwrap();
    assert!(!here.file(&files::digest(b"one")).unwrap().exists());
    // And it does not come back.
    one.visit();
    assert!(left().len() == 1 && left()[0].ends_with(".gone"));
}
#[test]
fn a_very_long_list_comes_in_pieces() {
    let world = World::new();
    let hub = Hub::new();
    hub.set(|state| state.pieces = Some(5));
    let one = world.pc("one");
    for n in 0..20 {
        one.save(&format!("{n}.sav"), &format!("save {n}"));
    }
    one.library(&[quest()]);
    let id = one.now("").unwrap().id;
    one.connect(&hub);
    assert_eq!(one.github().state, SaveGithubState::Ready);
    let two = world.pc("two");
    two.library(&[quest()]);
    two.connect(&hub);
    two.restore(&id);
    assert_eq!(two.load("7.sav"), "save 7");
}
#[test]
fn things_on_github_that_are_not_right_are_left_alone() {
    let world = World::new();
    let hub = Hub::new();
    let one = world.pc("one");
    one.save("a.sav", "one");
    one.library(&[quest()]);
    let id = one.now("").unwrap().id;
    one.connect(&hub);
    let shelf = hub.names("games/").into_iter().find(|p| p.contains(&id));
    let shelf = shelf.unwrap().rsplit_once('/').unwrap().0.to_string();
    let content = files::digest(b"one");
    hub.repo(|repo| {
        repo.write(&format!("{shelf}/{:016}-{}.json", 5, "a".repeat(64)), b"{}");
        repo.write(&format!("{FOLDER}/games/../../evil.json"), b"{}");
        repo.write(
            &format!("{FOLDER}/files/{}/{content}", &content[..2]),
            b"eno",
        );
    });
    let two = world.pc("two");
    two.library(&[quest()]);
    two.connect(&hub);
    assert_eq!((two.list().total, two.list().damaged), (1, 1));
    // The contents are not what they say they are.
    let plan = two.plan(&id);
    assert_eq!(
        two.app.restore(&two.me, &plan.token, ""),
        Err("save_integrity")
    );
    assert_eq!(two.load("a.sav"), "-");
    // The first computer still has good ones, and a lost folder there is no loss of the record.
    one.gone_from_here();
    assert_eq!(one.again().list().total, 1);
}
