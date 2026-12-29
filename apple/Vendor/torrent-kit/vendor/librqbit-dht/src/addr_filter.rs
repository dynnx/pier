//! Pier: strangers on the internet (trackers, DHT nodes, other peers) tell us
//! which addresses to connect to. None of them has a reason to send us to a
//! device in the user's home, and on iOS such a connection also brings up the
//! "find devices on your local network" question. So local addresses are skipped.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};

static ALLOW_LOCAL: AtomicBool = AtomicBool::new(false);

/// Off by default. Tests turn it on to download from this computer.
pub fn set_allow_local_addrs(allow: bool) {
    ALLOW_LOCAL.store(allow, Ordering::Relaxed);
}

pub fn addr_allowed(addr: &SocketAddr) -> bool {
    ALLOW_LOCAL.load(Ordering::Relaxed) || (addr.port() != 0 && !is_home(addr.ip()))
}

/// This device and the home network, however that is written. Trackers are held to it too (src/home.rs), and it is
/// the same rule as in Pier for computers (`is_home_ip`).
pub fn is_home(ip: IpAddr) -> bool {
    let ip = match ip {
        IpAddr::V6(v6) => v4_inside(v6).map_or(ip, IpAddr::V4),
        v4 => v4,
    };
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_multicast()
                || a == 0
                || (a == 100 && (64..=127).contains(&b))
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || s[0] & 0xffc0 == 0xfe80
                || s[0] & 0xfe00 == 0xfc00
                // NAT64 for a network's own use: what it hides can't be told.
                || s[..3] == [0x64, 0xff9b, 1]
        }
    }
}

/// The IPv4 address written inside an IPv6 one: ::a.b.c.d, ::ffff:a.b.c.d,
/// ::ffff:0:a.b.c.d, 64:ff9b::a.b.c.d (NAT64) and 2002:: (6to4).
fn v4_inside(ip: Ipv6Addr) -> Option<Ipv4Addr> {
    let v4 = |hi: u16, lo: u16| Ipv4Addr::from((u32::from(hi) << 16) | u32::from(lo));
    match ip.segments() {
        [0x2002, hi, lo, ..] => Some(v4(hi, lo)),
        // `::` and `::1` are IPv6's own.
        [0, 0, 0, 0, 0, 0, 0, 0 | 1] => None,
        [0, 0, 0, 0, 0, 0 | 0xffff, hi, lo]
        | [0, 0, 0, 0, 0xffff, 0, hi, lo]
        | [0x64, 0xff9b, 0, 0, 0, 0, hi, lo] => Some(v4(hi, lo)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_internet_addresses_pass() {
        let allowed = |s: &str| addr_allowed(&SocketAddr::new(s.parse().unwrap(), 6881));
        for ip in [
            "8.8.8.8", "100.128.0.1", "172.32.0.1", "2001:4860:4860::8888", "::ffff:8.8.8.8",
            "64:ff9b::808:808", "2002:808:808::1",
        ] {
            assert!(allowed(ip), "{ip}");
        }
        let passed: Vec<_> = [
            "127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.1.1", "0.0.0.0",
            "224.0.0.251", "255.255.255.255", "::1", "fe80::1", "fd00::1", "::ffff:192.168.1.1",
            "ff02::fb",
            // Tailscale and the like, and an address at home inside an IPv6 one (BUG 1227).
            "100.64.1.1", "100.100.100.100", "::192.168.1.1", "::ffff:0:10.0.0.1",
            "2002:c0a8:101::1", "64:ff9b::c0a8:101", "64:ff9b:1::1",
        ]
        .into_iter()
        .filter(|ip| allowed(ip))
        .collect();
        assert!(passed.is_empty(), "{passed:?}");
    }
}
