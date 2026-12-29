use std::{
    process::{Child, Command},
    time::Duration,
};

// One archive worker with one decode thread. Windows limits committed
// memory; Linux limits data allocations separately from its larger mapped address space.
// macOS refuses such a cap at start, so there the real memory is watched (mod guard).
// Allocation failures stay inside the worker.
pub const MEMORY: usize = 512 * 1024 * 1024;
#[cfg(target_os = "linux")]
const LINUX_ADDRESS_SPACE: usize = 2 * 1024 * 1024 * 1024;

/// How long one worker may take. Only macOS uses it: it stands beside the memory watch
/// there, for an archive that keeps a worker busy without filling its memory.
#[derive(Clone, Copy)]
pub struct Allowance {
    cpu_seconds: u64,
    wall: Duration,
}
impl Allowance {
    pub const REVIEW: Self = Self {
        cpu_seconds: 120,
        wall: Duration::from_secs(10 * 60),
    };
    /// Room for slow formats and slow disks: 1 MiB per processor second, 256 KiB per second.
    pub fn extract(expanded: u64) -> Self {
        Self {
            cpu_seconds: 600 + expanded / (1024 * 1024),
            wall: Duration::from_secs(1800 + expanded / (256 * 1024)),
        }
    }
}
pub fn worker_started() {
    #[cfg(target_os = "macos")]
    guard::watch_self();
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Diagnostics::Debug::{
            SetErrorMode, SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SEM_NOOPENFILEERRORBOX,
        };
        // Decoder failure belongs in Harbor's inline status, never an OS dialog.
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    }
}
pub fn configure(command: &mut Command, allowance: Allowance) {
    configure_with_file_limit(command, allowance, 0);
}
pub fn configure_with_file_limit(command: &mut Command, allowance: Allowance, file_limit: u64) {
    #[cfg(not(target_os = "macos"))]
    let _ = allowance;
    // libudfread's optional diagnostic environment must never create a file.
    command
        .env_remove("UDFREAD_LOG_FILE")
        .env_remove("UDFREAD_LOG")
        .env_remove("UDFREAD_TRACE");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000 | 0x0000_4000); // hidden, below-normal priority
    }
    #[cfg(unix)]
    unsafe {
        use std::os::unix::process::CommandExt;
        command.pre_exec(move || {
            // RLIMIT_AS counts the Rust executable, shared libraries and reserved thread
            // stacks. The 512 MiB ceiling can reject valid 7z decoding on Linux even when
            // the decompressor's allocations are well below that budget. On Linux 4.7+,
            // RLIMIT_DATA also covers anonymous mmap allocations (including Rust heaps).
            #[cfg(target_os = "linux")]
            {
                let data = libc::rlimit {
                    rlim_cur: MEMORY as _,
                    rlim_max: MEMORY as _,
                };
                if libc::setrlimit(libc::RLIMIT_DATA, &data) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            #[cfg(target_os = "linux")]
            let address_space = LINUX_ADDRESS_SPACE;
            #[cfg(not(any(target_os = "linux", target_os = "macos")))]
            let address_space = MEMORY;
            #[cfg(not(target_os = "macos"))]
            {
                let limit = libc::rlimit {
                    rlim_cur: address_space as _,
                    rlim_max: address_space as _,
                };
                if libc::setrlimit(libc::RLIMIT_AS, &limit) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            // macOS answers RLIMIT_AS below the already mapped size with EINVAL, and every
            // program maps more than MEMORY. Limits::attach watches the memory instead.
            #[cfg(target_os = "macos")]
            {
                let cpu = libc::rlimit {
                    rlim_cur: allowance.cpu_seconds,
                    rlim_max: allowance.cpu_seconds,
                };
                if libc::setrlimit(libc::RLIMIT_CPU, &cpu) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            let zero = libc::rlimit {
                rlim_cur: 0,
                rlim_max: 0,
            };
            if libc::setrlimit(libc::RLIMIT_CORE, &zero) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            // Archives write no files; migration workers write only their owned snapshot.
            let files = libc::rlimit {
                rlim_cur: file_limit as _,
                rlim_max: file_limit as _,
            };
            if libc::setrlimit(libc::RLIMIT_FSIZE, &files) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            libc::nice(10);
            #[cfg(target_os = "linux")]
            {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
    #[cfg(not(any(windows, unix)))]
    let _ = command;
    #[cfg(not(unix))]
    let _ = file_limit;
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn worker_keeps_linux_allocation_cap_with_room_for_runtime_mappings() {
        // Run through the production pre-exec setup and inspect both limits in the child.
        let mut command = Command::new("sh");
        command.args(["-c", "ulimit -d; ulimit -v"]);
        configure(&mut command, Allowance::REVIEW);
        let output = command.output().expect("spawn limited worker");
        assert!(output.status.success(), "read limited worker limits");
        let stdout = String::from_utf8(output.stdout).expect("numeric shell limits");
        let limits: Vec<usize> = stdout
            .lines()
            .map(|line| line.trim().parse().expect("limit in KiB"))
            .collect();
        assert_eq!(limits, vec![MEMORY / 1024, LINUX_ADDRESS_SPACE / 1024]);
    }
}
#[cfg(windows)]
pub struct Limits(windows::Win32::Foundation::HANDLE);
#[cfg(windows)]
impl Limits {
    pub fn attach(child: &Child, _: Allowance) -> std::io::Result<Self> {
        use std::os::windows::io::AsRawHandle;
        use windows::{
            core::PCWSTR,
            Win32::{Foundation::HANDLE, System::JobObjects::*},
        };
        unsafe {
            let guard = Self(CreateJobObjectW(None, PCWSTR::null())?);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                | JOB_OBJECT_LIMIT_PROCESS_MEMORY
                | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
            info.BasicLimitInformation.ActiveProcessLimit = 1;
            info.ProcessMemoryLimit = MEMORY;
            SetInformationJobObject(
                guard.0,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of_val(&info) as u32,
            )?;
            // Input is sent only after assignment succeeds, before any archive parsing.
            AssignProcessToJobObject(guard.0, HANDLE(child.as_raw_handle()))?;
            Ok(guard)
        }
    }
}
#[cfg(windows)]
impl Drop for Limits {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}
#[cfg(target_os = "macos")]
pub use guard::Limits;
#[cfg(target_os = "macos")]
mod guard {
    use super::{Allowance, MEMORY};
    use std::{
        io,
        process::Child,
        sync::mpsc::{self, RecvTimeoutError, Sender},
        thread::{Builder, JoinHandle},
        time::{Duration, Instant},
    };
    const TICK: Duration = Duration::from_millis(20);

    pub(super) struct Usage {
        started: u64,
        /// The most physical memory (what Activity Monitor shows) the process ever held,
        /// so a peak between two looks counts too.
        pub(super) peak: u64,
    }
    pub(super) fn usage(pid: libc::pid_t) -> io::Result<Usage> {
        let mut info = std::mem::MaybeUninit::<libc::rusage_info_v4>::zeroed();
        let result =
            unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V4, info.as_mut_ptr().cast()) };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        let info = unsafe { info.assume_init() };
        Ok(Usage {
            started: info.ri_proc_start_abstime,
            peak: info
                .ri_phys_footprint
                .max(info.ri_lifetime_max_phys_footprint),
        })
    }

    /// Ends the worker when it holds more than MEMORY or takes longer than allowed.
    pub struct Limits {
        stop: Option<Sender<()>>,
        thread: Option<JoinHandle<()>>,
    }
    impl Limits {
        /// An error here means the worker can't be watched. Callers end it then, before it
        /// has received its request, so no archive is ever opened without this watch.
        pub fn attach(child: &Child, allowance: Allowance) -> io::Result<Self> {
            let pid = child.id() as libc::pid_t;
            let started = usage(pid)?.started;
            let ends = Instant::now() + allowance.wall;
            let (stop, stopped) = mpsc::channel::<()>();
            let thread = Builder::new()
                .name("archive-guard".into())
                .spawn(move || loop {
                    let over = match usage(pid) {
                        // The worker is gone and its number belongs to another program.
                        Ok(now) if now.started != started => return,
                        Ok(now) => now.peak > MEMORY as u64 || Instant::now() >= ends,
                        Err(error) if error.raw_os_error() == Some(libc::ESRCH) => return,
                        Err(_) => true,
                    };
                    if over {
                        unsafe { libc::kill(pid, libc::SIGKILL) };
                        return;
                    }
                    if stopped.recv_timeout(TICK) != Err(RecvTimeoutError::Timeout) {
                        return;
                    }
                })?;
            Ok(Self {
                stop: Some(stop),
                thread: Some(thread),
            })
        }
    }
    impl Drop for Limits {
        fn drop(&mut self) {
            self.stop.take();
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    /// In the worker itself: Pier may crash or be ended, and its watch ends with it. macOS
    /// does not end a worker with its parent, as Windows and Linux do here.
    pub(super) fn watch_self() {
        let (parent, own) = unsafe { (libc::getppid(), libc::getpid()) };
        let watch = Builder::new()
            .name("worker-guard".into())
            .spawn(move || loop {
                let within = usage(own).is_ok_and(|now| now.peak <= MEMORY as u64);
                if !within || unsafe { libc::getppid() } != parent {
                    unsafe { libc::_exit(3) };
                }
                std::thread::sleep(TICK);
            });
        if watch.is_err() {
            std::process::exit(3);
        }
    }
}
#[cfg(not(any(windows, target_os = "macos")))]
pub struct Limits;
#[cfg(not(any(windows, target_os = "macos")))]
impl Limits {
    pub fn attach(_: &Child, _: Allowance) -> std::io::Result<Self> {
        if cfg!(unix) {
            Ok(Self)
        } else {
            Err(std::io::Error::other("archive_platform"))
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
#[path = "archive_decoder_limits_tests.rs"]
mod mac_tests;
