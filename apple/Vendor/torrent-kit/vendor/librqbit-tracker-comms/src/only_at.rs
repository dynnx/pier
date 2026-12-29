//! Pier's addition: a tracker comes with a torrent, so it must not be able to lead into the home.

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use url::{Host, Url};

/// Whether a tracker may be at an address.
pub type MayBeAt = fn(IpAddr) -> bool;

/// The address in `url`, if it has one and not a name.
pub fn written_out(url: &Url) -> Option<IpAddr> {
    match url.host()? {
        Host::Ipv4(ip) => Some(ip.into()),
        Host::Ipv6(ip) => Some(ip.into()),
        Host::Domain(_) => None,
    }
}

struct Lookup(MayBeAt);

impl Resolve for Lookup {
    fn resolve(&self, name: Name) -> Resolving {
        let may_be_at = self.0;
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0))
                .await?
                .filter(|addr| may_be_at(addr.ip()))
                .collect();
            if found.is_empty() {
                return Err("a tracker can't be there".into());
            }
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

/// Lets a client reach only what `may_be_at` allows, whatever a name or a redirect says.
pub fn only_at(builder: reqwest::ClientBuilder, may_be_at: MayBeAt) -> reqwest::ClientBuilder {
    builder
        .dns_resolver(Arc::new(Lookup(may_be_at)))
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() > 5 {
                attempt.error("too many redirects")
            } else if written_out(attempt.url()).is_some_and(|ip| !may_be_at(ip)) {
                attempt.error("a tracker can't be there")
            } else {
                attempt.follow()
            }
        }))
}
