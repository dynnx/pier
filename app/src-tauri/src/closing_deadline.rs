//! Pier ends by a fixed time, whatever hangs.

use std::path::PathBuf;
use std::time::Duration;

/// Ends the process when `deadline` is over and it is still there. `stage` names the step that
/// hangs, for the log file, since a GUI launch has no console.
pub(crate) fn end_process_after(
    deadline: Duration,
    code: i32,
    log: Option<PathBuf>,
    stage: impl Fn() -> &'static str + Send + 'static,
) {
    std::thread::spawn(move || {
        std::thread::sleep(deadline);
        note_stall(deadline, log, stage());
        end_now(code);
    });
}

fn note_stall(deadline: Duration, log: Option<PathBuf>, stage: &str) {
    use std::io::Write;
    let _ = writeln!(
        std::io::stderr(),
        "[harbor::shutdown] closing exceeded {deadline:?} at stage '{stage}'; exiting"
    );
    let Some(path) = log else { return };
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or(0);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(
            file,
            "{millis} pid={} forced exit: closing exceeded {}ms at stage '{stage}'",
            std::process::id(),
            deadline.as_millis()
        );
    }
}

fn end_now(code: i32) -> ! {
    // The usual exit runs the end code of every loaded library, and a player or a graphics driver
    // that hangs there would keep the process after all.
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
        let _ = TerminateProcess(GetCurrentProcess(), code as u32);
    }
    std::process::exit(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_process_that_hangs_is_ended_and_the_step_is_noted() {
        const LOG: &str = "PIER_CLOSING_TEST_LOG";
        if let Some(log) = std::env::var_os(LOG) {
            end_process_after(Duration::from_millis(100), 7, Some(log.into()), || "a step");
            loop {
                std::thread::park();
            }
        }
        let log = std::env::temp_dir().join(format!("pier-closing-{}.log", std::process::id()));
        let started = std::time::Instant::now();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["a_process_that_hangs", "--test-threads=1"])
            .env(LOG, &log)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(7));
        assert!(started.elapsed() < Duration::from_secs(5));
        let text = std::fs::read_to_string(&log).unwrap();
        let _ = std::fs::remove_file(&log);
        assert!(
            text.contains("closing exceeded 100ms at stage 'a step'"),
            "{text}"
        );
    }
}
