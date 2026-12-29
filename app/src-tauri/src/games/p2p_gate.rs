//! Whether Pier may join the swarm of a game torrent. The window decides with the rules it has for
//! videos (src/lib/torrent/direct-gate.ts) and tells them here, where every review, download and
//! seed is admitted by its hash. Until the window has said anything, nothing is.
use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard, OnceLock},
};
use tokio_util::sync::CancellationToken;

pub const BLOCKED: &str = "torrent_blocked";

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SwarmPolicy {
    /// Any torrent may be joined without asking.
    pub open: bool,
    /// Hashes somebody said yes to.
    pub agreed: Vec<String>,
}
impl SwarmPolicy {
    fn allows(&self, hash: &str) -> bool {
        self.open || self.agreed.iter().any(|one| one.eq_ignore_ascii_case(hash))
    }
}

#[derive(Default)]
struct State {
    policy: SwarmPolicy,
    next: u64,
    live: HashMap<u64, (String, CancellationToken)>,
}

#[derive(Default)]
pub struct Gate(Mutex<State>);

/// Held for as long as a torrent waits, runs or seeds.
pub struct Pass {
    gate: Arc<Gate>,
    id: u64,
}
impl Drop for Pass {
    fn drop(&mut self) {
        self.gate.state().live.remove(&self.id);
    }
}

#[cfg(test)]
impl Gate {
    pub fn opened() -> Arc<Self> {
        let gate = Arc::new(Self::default());
        gate.set(SwarmPolicy { open: true, agreed: Vec::new() });
        gate
    }
}

impl Gate {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(|held| held.into_inner())
    }
    /// One lock for the answer and the list, so a change of the rules can't slip in between.
    pub fn admit(self: &Arc<Self>, hash: &str, cancel: &CancellationToken) -> Result<Pass, &'static str> {
        let mut state = self.state();
        if !state.policy.allows(hash) {
            return Err(BLOCKED);
        }
        state.next += 1;
        let id = state.next;
        state.live.insert(id, (hash.to_owned(), cancel.clone()));
        Ok(Pass { gate: self.clone(), id })
    }
    /// Stops what the new rules no longer allow. Files and records stay.
    pub fn set(&self, policy: SwarmPolicy) {
        let mut state = self.state();
        for (hash, cancel) in state.live.values() {
            if !policy.allows(hash) {
                cancel.cancel();
            }
        }
        state.policy = policy;
    }
}

pub fn shared() -> Arc<Gate> {
    static GATE: OnceLock<Arc<Gate>> = OnceLock::new();
    GATE.get_or_init(Arc::default).clone()
}
