//! Game save backups. See swarm/plans/game-saves.md for the why.
#[cfg(test)]
extern crate self as harbor_saves;

pub mod api;
mod check;
mod classic;
pub mod files;
pub mod github;
mod glob;
mod history;
mod kin;
pub mod list;
pub mod locate;
mod offsite;
pub mod places;
mod restore;
pub mod service;
mod share;
mod state;
mod swap;
mod sync;
pub mod vault;
mod whose;

#[cfg(test)]
#[allow(dead_code)]
mod old;
#[cfg(test)]
mod tests;
