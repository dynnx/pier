//! Standalone harness for the app's redirect helper.
//!
//! `src-tauri/src/http_redirect.rs` reaches into the Tauri crate for the rules on which
//! addresses may be asked. This harness compiles the same file with those rules as they stand in
//! `src-tauri/src/http_fetch.rs` (build.rs takes them out of it) instead of pulling in the whole
//! application. Keeping the helper's tests runnable without a Tauri build is the point of this
//! crate.

// Helpers the app calls from other native modules look unused from here.
#![allow(dead_code)]

pub mod http_fetch {
    use std::net::IpAddr;

    include!(concat!(env!("OUT_DIR"), "/address_rules.rs"));
}

pub mod home_way {
    /// Stands for the app's own, whose tests are in `home_way.rs`. None can be made here, so it
    /// never gives an answer of its own.
    pub enum HomeWatch {}

    impl HomeWatch {
        pub async fn stops(&self, _from: &reqwest::Url, _next: &reqwest::Url) -> bool {
            match *self {}
        }
    }
}

include!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../src-tauri/src/http_redirect.rs"
));
