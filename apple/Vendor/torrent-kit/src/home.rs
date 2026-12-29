//! A torrent's trackers come from strangers, so they are never on this device or in the home network.

use std::net::IpAddr;

/// Whether a tracker may be at an address. Names and redirects are held to it as well. The rule is the one for
/// peers and DHT nodes: vendor/librqbit-dht/src/addr_filter.rs.
pub fn tracker_may_be_at(ip: IpAddr) -> bool {
    !librqbit::dht::is_home(ip)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tracker_is_never_at_home_however_that_is_written() {
        for ip in [
            "127.0.0.1",
            "0.0.0.0",
            "0.1.2.3",
            "10.0.0.5",
            "172.16.0.9",
            "172.31.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "100.100.100.100",
            "224.0.0.251",
            "255.255.255.255",
            "::",
            "::1",
            "fe80::1",
            "fc00::1",
            "fd12::1",
            "ff02::fb",
            "::192.168.1.1",
            "::ffff:10.0.0.1",
            "::ffff:0:10.0.0.1",
            "2002:c0a8:101::1",
            "64:ff9b::7f00:1",
            "64:ff9b::c0a8:101",
            "64:ff9b:1::1",
        ] {
            assert!(!tracker_may_be_at(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "1.1.1.1",
            "93.184.215.14",
            "192.169.1.1",
            "172.32.0.1",
            "100.128.0.1",
            "198.18.0.5",
            "2606:4700::1111",
            "2606:4700::ffff:c0a8:101",
            "::ffff:8.8.8.8",
            "64:ff9b::808:808",
            "2002:808:808::1",
        ] {
            assert!(tracker_may_be_at(ip.parse().unwrap()), "{ip}");
        }
    }
}
