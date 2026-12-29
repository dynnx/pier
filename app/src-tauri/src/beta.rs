//! Pier Beta: the next big version of Pier for Windows as an app of its own beside the normal one
//! (tauri.windows-beta.conf.json). Everything that must differ between the two asks this module;
//! what the first start copies is in beta_import.rs. In every other build all of it does nothing.

use std::sync::atomic::{AtomicBool, Ordering};

pub const ID: &str = "io.github.dynnx.harborplus.beta";
static ON: AtomicBool = AtomicBool::new(false);

pub fn is(identifier: &str) -> bool {
    identifier == ID
}

/// Whether this program is Pier Beta, once `prepare` ran.
pub fn on() -> bool {
    ON.load(Ordering::Relaxed)
}

/// What windows, the tray and other devices call this app.
pub fn name() -> &'static str {
    if on() {
        "Pier Beta"
    } else {
        "Pier"
    }
}

/// The normal Pier keeps its own port for phones and browsers, also while it is closed.
pub fn web_port(normal: u16) -> u16 {
    if on() {
        normal + 1
    } else {
        normal
    }
}

/// Before anything reads or writes a file. False: the user would rather not start now.
pub fn prepare(identifier: &str) -> bool {
    if !is(identifier) {
        return true;
    }
    ON.store(true, Ordering::Relaxed);
    // Pier empties its temporary files at the start, which could be the other one's.
    let temp = std::env::temp_dir().join(identifier);
    if std::fs::create_dir_all(&temp).is_ok() {
        for variable in ["TEMP", "TMP"] {
            std::env::set_var(variable, &temp);
        }
    }
    #[cfg(windows)]
    return crate::beta_import::run(identifier);
    #[cfg(not(windows))]
    true
}

fn script(copied: bool) -> String {
    format!(
        "if (location.hostname === 'tauri.localhost' || location.protocol === 'tauri:') {{
Object.defineProperty(window, '__PIER_BETA__', {{ value: true, writable: false, configurable: false }});
if ({copied}) ({})(localStorage);
}}",
        include_str!("beta-first-start.js")
    )
}

/// Tells the page which app it is in, before any of its own code runs.
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    #[cfg(windows)]
    let copied = std::env::var_os("APPDATA")
        .is_some_and(|roaming| crate::beta_import::was_copied(std::path::Path::new(&roaming), ID));
    #[cfg(not(windows))]
    let copied = false;
    tauri::plugin::Builder::new("pier-beta")
        .js_init_script(script(copied))
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_beta_is_the_beta() {
        for other in [
            "io.github.dynnx.harborplus",
            "io.github.dynnx.harborplus.check",
            "app.harbor",
        ] {
            assert!(!is(other));
            assert!(prepare(other));
        }
        assert!(!on());
        assert_eq!((name(), web_port(11471)), ("Pier", 11471));
        assert!(is(ID));
    }
}
