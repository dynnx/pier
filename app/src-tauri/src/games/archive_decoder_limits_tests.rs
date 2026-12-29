use super::*;
use std::{
    process::Stdio,
    time::{Duration, Instant},
};

const ROLE: &str = "HARBOR_LIMITS_TEST_ROLE";
const MIB: usize = 1024 * 1024;

/// The program under watch in the tests below. Does nothing in an ordinary run.
#[test]
#[ignore = "started by the other tests here"]
fn watched_program() {
    match std::env::var(ROLE).as_deref() {
        Ok("fill") => fill(),
        Ok("fill-watching-itself") => {
            worker_started();
            fill()
        }
        Ok("wait-watching-itself") => {
            worker_started();
            std::thread::sleep(Duration::from_secs(20));
        }
        Ok("spin") => {
            let end = Instant::now() + Duration::from_secs(20);
            while Instant::now() < end {
                std::hint::black_box(0);
            }
        }
        _ => {}
    }
}
/// Really uses 3 GiB, then stops by itself, so a broken watch can't fill the computer.
fn fill() {
    let mut held = Vec::new();
    for _ in 0..192 {
        held.push(vec![7u8; 16 * MIB]);
        std::hint::black_box(&held);
    }
}
fn program(role: &str, allowance: Allowance) -> Command {
    let module = module_path!().split_once("::").unwrap().1;
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args([
            &format!("{module}::watched_program"),
            "--exact",
            "--ignored",
            "--nocapture",
        ])
        .env(ROLE, role)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    configure(&mut command, allowance);
    command
}
/// Exit status and the most memory the program ever held.
fn wait(child: &Child) -> (i32, usize) {
    let mut status = 0;
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::zeroed();
    let pid = child.id() as libc::pid_t;
    assert_eq!(
        unsafe { libc::wait4(pid, &mut status, 0, usage.as_mut_ptr()) },
        pid
    );
    (status, unsafe { usage.assume_init() }.ru_maxrss as usize)
}
fn signal(status: i32) -> Option<i32> {
    libc::WIFSIGNALED(status).then(|| libc::WTERMSIG(status))
}

#[test]
fn a_program_that_takes_too_much_memory_is_ended() {
    let began = Instant::now();
    let child = program("fill", Allowance::REVIEW).spawn().unwrap();
    let guard = Limits::attach(&child, Allowance::REVIEW).unwrap();
    let (status, most) = wait(&child);
    drop(guard);
    eprintln!("ended after {:?} with {} MiB", began.elapsed(), most / MIB);
    assert_eq!(signal(status), Some(libc::SIGKILL));
    assert!(
        most >= MEMORY / 2 && most < 3 * MEMORY,
        "{} MiB",
        most / MIB
    );
}

#[test]
fn a_worker_ends_itself_when_nobody_else_watches_its_memory() {
    let child = program("fill-watching-itself", Allowance::REVIEW)
        .spawn()
        .unwrap();
    let (status, most) = wait(&child);
    assert!(libc::WIFEXITED(status) && libc::WEXITSTATUS(status) == 3);
    assert!(most < 3 * MEMORY, "{} MiB", most / MIB);
}

#[test]
fn a_program_that_takes_too_long_is_ended() {
    let short = Allowance {
        cpu_seconds: 60,
        wall: Duration::from_millis(300),
    };
    let began = Instant::now();
    let child = program("wait-watching-itself", short).spawn().unwrap();
    let _guard = Limits::attach(&child, short).unwrap();
    assert_eq!(signal(wait(&child).0), Some(libc::SIGKILL));
    assert!(began.elapsed() < Duration::from_secs(5));
}

#[test]
fn a_program_that_only_calculates_is_ended_by_its_processor_time() {
    let short = Allowance {
        cpu_seconds: 1,
        wall: Duration::from_secs(60),
    };
    let child = program("spin", short).spawn().unwrap();
    let _guard = Limits::attach(&child, short).unwrap();
    let signal = signal(wait(&child).0);
    assert!(
        [Some(libc::SIGXCPU), Some(libc::SIGKILL)].contains(&signal),
        "{signal:?}"
    );
}

#[test]
fn a_worker_ends_when_pier_is_gone() {
    let module = module_path!().split_once("::").unwrap().1;
    // A shell stands in for Pier: it starts the worker, says its number and ends.
    let output = Command::new("/bin/sh")
        .args([
            "-c",
            "\"$0\" \"$1\" --exact --ignored >/dev/null 2>&1 & echo $!; sleep 1",
        ])
        .arg(std::env::current_exe().unwrap())
        .arg(format!("{module}::watched_program"))
        .env(ROLE, "wait-watching-itself")
        .output()
        .unwrap();
    let pid: libc::pid_t = String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while guard::usage(pid).is_ok() {
        assert!(Instant::now() < deadline, "still running without Pier");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_program_that_can_not_be_watched_is_refused() {
    let mut child = program("", Allowance::REVIEW).spawn().unwrap();
    child.wait().unwrap();
    // Its number is free again: the same answer as for any process macOS won't measure.
    assert!(Limits::attach(&child, Allowance::REVIEW).is_err());
}
