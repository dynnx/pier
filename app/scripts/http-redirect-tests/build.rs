//! Takes the rules on addresses out of the app's `http_fetch.rs`, which needs Tauri as a whole.
//! A rule that is renamed or that calls another one stops the build, rather than being tried in
//! an old form.

use std::{env, fs, path::Path};

const RULES: [&str; 7] = [
    "embedded_v4",
    "without_v6_wrapping",
    "is_home_ip",
    "is_blocked_ip",
    "host_is_blocked_literal",
    "validate_target",
    "validate_not_home",
];

fn main() {
    let source = "../../src-tauri/src/http_fetch.rs";
    println!("cargo:rerun-if-changed={source}");
    println!("cargo:rerun-if-changed=build.rs");
    // Windows may check the file out with its own line ends.
    let text = fs::read_to_string(source).unwrap().replace("\r\n", "\n");
    let mut rules = String::new();
    for name in RULES {
        let start = ["", "async "]
            .into_iter()
            .flat_map(|kind| ["", "pub(crate) "].map(|seen| format!("\n{seen}{kind}fn {name}(")))
            .find_map(|head| text.find(&head))
            .unwrap_or_else(|| panic!("{source} has no function {name}"));
        let end = text[start..].find("\n}\n").expect("the end of a function") + start + 3;
        rules.push_str(&text[start..end]);
    }
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("address_rules.rs");
    fs::write(out, rules).unwrap();
}
