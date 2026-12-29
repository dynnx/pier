use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::header::{
    HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_TYPE, ORIGIN,
    REFERER, TRANSFER_ENCODING,
};
use reqwest::{Client, Method, RequestBuilder, Response, Url};
use url::Host;

const MAX_REDIRECTS: usize = 10;

/// Why a request got no answer. It never says the address, which can hold a key.
pub(crate) enum SendError {
    Request(reqwest::Error),
    Redirect(&'static str),
}

impl std::fmt::Display for SendError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Request(error) => error.fmt(f),
            Self::Redirect(reason) => reason.fmt(f),
        }
    }
}

impl From<reqwest::Error> for SendError {
    fn from(error: reqwest::Error) -> Self {
        Self::Request(error.without_url())
    }
}

pub(crate) fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// A name or address that only counts at home: private addresses, one without a dot, and the
/// endings home networks and Tailscale use. There one name is one computer, whatever the port.
/// An IPv4 address inside an IPv6 one goes by the rule for IPv4.
pub(crate) fn is_home(url: &Url) -> bool {
    let v4 = |ip: std::net::Ipv4Addr| {
        let [a, b, ..] = ip.octets();
        ip.is_loopback()
            || ip.is_private()
            || ip.is_link_local()
            || (a == 100 && (64..128).contains(&b))
    };
    match url.host() {
        Some(Host::Ipv4(ip)) => v4(ip),
        Some(Host::Ipv6(ip)) => crate::http_fetch::embedded_v4(ip).map_or_else(
            || {
                let start = ip.segments()[0];
                ip.is_loopback() || start & 0xfe00 == 0xfc00 || start & 0xffc0 == 0xfe80
            },
            v4,
        ),
        Some(Host::Domain(name)) => {
            // "nas.local." with the dot is the same name as "nas.local".
            let name = name.strip_suffix('.').unwrap_or(name);
            !name.contains('.')
                || [".local", ".lan", ".home.arpa", ".ts.net"]
                    .iter()
                    .any(|end| name.ends_with(end))
        }
        None => false,
    }
}

/// The same site, or that site moving on from plain HTTP to HTTPS on the usual ports.
pub(crate) fn same_or_secured(a: &Url, b: &Url) -> bool {
    let is = |url: &Url, scheme, port| {
        url.scheme() == scheme && url.port_or_known_default() == Some(port)
    };
    same_origin(a, b)
        || (a.host_str() == b.host_str() && is(a, "http", 80) && is(b, "https", 443))
}

/// Whether what a video's own site was given may go along from `a` to `b`: the same site, that
/// site moving on from plain HTTP to HTTPS on the usual ports, as home servers behind a proxy do,
/// or a home server moving to another port of itself. Never from HTTPS to plain HTTP.
pub(crate) fn same_video_site(a: &Url, b: &Url) -> bool {
    same_or_secured(a, b)
        || (a.host_str() == b.host_str()
            && is_home(a)
            && (a.scheme() == b.scheme() || (a.scheme() == "http" && b.scheme() == "https")))
}

// Custom headers can contain credentials under any name. Only protocol metadata
// may cross an origin boundary; a denylist of known token names is insufficient.
pub(crate) fn safe_cross_origin_header(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "accept" | "accept-language" | "accept-encoding" | "user-agent" | "range"
    )
}

fn strip_cross_origin_headers(headers: &mut HeaderMap) {
    let remove: Vec<_> = headers
        .keys()
        .filter(|name| !safe_cross_origin_header(name.as_str()))
        .cloned()
        .collect();
    for name in remove {
        headers.remove(name);
    }
}

/// The site a `Referer` or `Origin` names, without its path, query or sign-in. A header
/// in any other shape names nothing.
fn site_only(value: &HeaderValue) -> Option<(HeaderValue, bool)> {
    let url = Url::parse(value.to_str().ok()?).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let site = url.origin().ascii_serialization();
    Some((HeaderValue::from_str(&site).ok()?, url.scheme() == "https"))
}

/// Leaves an origin. For playback the next host is still told which site the video belongs to,
/// the way a browser tells it (`strict-origin-when-cross-origin`): many video hosts answer
/// nobody else. Only the site is named, and an HTTPS site is never named over plain HTTP.
fn leave_origin(headers: &mut HeaderMap, next: &Url, playback: bool) {
    let site = |name| headers.get(name).and_then(site_only);
    let (referer, origin) = (site(REFERER), site(ORIGIN));
    strip_cross_origin_headers(headers);
    if !playback {
        return;
    }
    let allowed = |secure: bool| !secure || next.scheme() == "https";
    if let Some((value, _)) = referer.filter(|(_, secure)| allowed(*secure)) {
        if let Ok(value) = HeaderValue::from_str(&format!("{}/", value.to_str().unwrap_or(""))) {
            headers.insert(REFERER, value);
        }
    }
    if let Some((value, _)) = origin.filter(|(_, secure)| allowed(*secure)) {
        headers.insert(ORIGIN, value);
    }
}

/// Goes from one address to the next. What is dropped on the way never comes back.
fn step(headers: &mut HeaderMap, from: &Url, to: &Url, playback: bool) {
    let same = if playback { same_video_site } else { same_origin };
    if !same(from, to) {
        leave_origin(headers, to, playback);
    }
}

/// True when no header says who is asking, so all of them may go to any site.
pub(crate) fn only_harmless(headers: &std::collections::HashMap<String, String>) -> bool {
    headers.keys().all(|name| safe_cross_origin_header(name))
}

/// The headers of one site as another may see them at `next` (see [leave_origin]).
pub(crate) fn headers_elsewhere(
    headers: &std::collections::HashMap<String, String>,
    next: &Url,
) -> std::collections::HashMap<String, String> {
    let mut map = HeaderMap::new();
    for (name, value) in headers {
        let name = reqwest::header::HeaderName::from_bytes(name.as_bytes());
        if let (Ok(name), Ok(value)) = (name, HeaderValue::from_str(value)) {
            map.insert(name, value);
        }
    }
    leave_origin(&mut map, next, true);
    map.iter()
        .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
        .collect()
}

/// Asks for a video or subtitle at `origin`, whose headers these are. `client` must have automatic
/// redirects disabled: those would name the whole address, with any key in it, to the next site.
pub(crate) async fn send_for_video(
    client: &Client,
    request: RequestBuilder,
    headers: &std::collections::HashMap<String, String>,
    origin: &str,
) -> Result<Response, String> {
    let named = only_harmless(headers);
    send_get_checked(client, request, origin, false, true, named, None)
        .await
        .map_err(str::to_string)
}

/// A hop is usable when it speaks HTTP(S). Playback additionally accepts the two
/// things a player accepts: an HTTPS link that hands off to plain HTTP, and a
/// redirect target that carries basic-auth credentials in its URL (they are
/// lifted into an `Authorization` header, never sent inside the request line).
fn validate_hop(current: &Url, next: &Url, playback: bool) -> Result<(), &'static str> {
    if !matches!(next.scheme(), "http" | "https") {
        return Err("invalid redirect target");
    }
    if !playback && (!next.username().is_empty() || next.password().is_some()) {
        return Err("invalid redirect target");
    }
    if !playback && current.scheme() == "https" && next.scheme() != "https" {
        return Err("HTTPS downgrade is not allowed");
    }
    Ok(())
}

/// Moves `user:password@` out of a redirect target into an `Authorization`
/// header, exactly as the initial request URL is handled. The credentials are
/// percent-decoded first: basic auth is defined over the decoded pair.
fn apply_url_credentials(headers: &mut HeaderMap, url: &mut Url) -> Result<(), &'static str> {
    let username = url.username().to_string();
    let password = url.password().unwrap_or("").to_string();
    if username.is_empty() && password.is_empty() {
        return Ok(());
    }
    let pair = format!(
        "{}:{}",
        percent_decode(&username),
        percent_decode(&password)
    );
    let value = HeaderValue::from_str(&format!("Basic {}", BASE64.encode(pair)))
        .map_err(|_| "invalid redirect target")?;
    headers.insert(AUTHORIZATION, value);
    url.set_username("")
        .map_err(|_| "invalid redirect target")?;
    url.set_password(None)
        .map_err(|_| "invalid redirect target")?;
    Ok(())
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2]))
            {
                out.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// For a public-only request: this computer is never allowed. The home network is, as long as the
/// way has not left it: the user's own server may send on to another one, a site outside may not.
/// `at_home` starts true, because the first address is the one the user gave.
async fn validate_public(
    url: &Url,
    public_only: bool,
    at_home: &mut bool,
) -> Result<(), &'static str> {
    if !public_only {
        return Ok(());
    }
    let home = crate::http_fetch::validate_not_home(url).await.is_err();
    if home
        && (!*at_home
            || crate::http_fetch::validate_target(url, false)
                .await
                .is_err())
    {
        return Err("blocked internal target");
    }
    *at_home = home;
    Ok(())
}

/// The client must have automatic redirects disabled. Keep origin-bound headers
/// on same-origin hops, but never restore them after leaving that origin.
pub(crate) async fn send_get(
    client: &Client,
    builder: RequestBuilder,
    credential_origin: &str,
) -> Result<Response, &'static str> {
    send_get_checked(client, builder, credential_origin, false, false, false, None).await
}

/// Same as `send_get`, but also refuses this computer on every hop, and the home network once a
/// site outside it was asked (see [validate_public]). Use it when the URL came from an add-on.
pub(crate) async fn send_get_public(
    client: &Client,
    builder: RequestBuilder,
    credential_origin: &str,
) -> Result<Response, &'static str> {
    send_get_checked(client, builder, credential_origin, true, false, false, None).await
}

/// Follows redirects for a user-selected playback URL the way the player does.
///
/// The stream proxy stands in for mpv here, and mpv (libcurl) follows an HTTPS
/// link that hands off to a plain-HTTP host on the viewer's own network, and
/// carries the basic-auth credentials a redirect target such as an NzbDAV link
/// puts in its URL. The stricter [send_get] refuses both, which turns a link
/// that Stremio, Nuvio and mpv open into an immediate `502` from the local
/// proxy. Credential isolation at origin changes is unchanged: the add-on's
/// headers still stop there, apart from the bare name of the site (see [leave_origin]).
pub(crate) async fn send_get_playback(
    client: &Client,
    builder: RequestBuilder,
    credential_origin: &str,
) -> Result<Response, &'static str> {
    send_get_checked(client, builder, credential_origin, false, true, false, None).await
}

/// [send_get_playback], stopping before a device in the home that `watch` doesn't know.
pub(crate) async fn send_for_playback_watched(
    client: &Client,
    builder: RequestBuilder,
    credential_origin: &str,
    named: bool,
    watch: &crate::home_way::HomeWatch,
) -> Result<Response, &'static str> {
    send_get_checked(client, builder, credential_origin, false, true, named, Some(watch)).await
}

/// Follows redirects as reqwest does, for a request with a key in its address or its headers.
/// Another site hears only the name of the first one and none of its headers, apart from those
/// every request has. A home server on another port of itself keeps them, see `same_video_site`,
/// but hears no address either. `limit` is for the whole way. A body goes to another site only if
/// `body_may_leave`. The client must have automatic redirects disabled.
pub(crate) async fn send_with_key(
    client: &Client,
    builder: RequestBuilder,
    limit: std::time::Duration,
    body_may_leave: bool,
) -> Result<Response, SendError> {
    let started = std::time::Instant::now();
    let mut request = builder.build()?;
    for redirects in 0..=MAX_REDIRECTS {
        *request.timeout_mut() = Some(limit.saturating_sub(started.elapsed()));
        let again = request.try_clone();
        let response = client.execute(request).await?;
        let status = response.status().as_u16();
        let location = response.headers().get(reqwest::header::LOCATION);
        let (301 | 302 | 303 | 307 | 308, Some(location)) = (status, location) else {
            return Ok(response);
        };
        if redirects == MAX_REDIRECTS {
            return Err(SendError::Redirect("too many redirects"));
        }
        let from = response.url();
        let mut next = location
            .to_str()
            .ok()
            .and_then(|to| from.join(to).ok())
            .filter(|to| matches!(to.scheme(), "http" | "https"))
            .ok_or(SendError::Redirect("invalid redirect"))?;
        request = again.ok_or(SendError::Redirect("request cannot be replayed"))?;
        let post = *request.method() == Method::POST;
        if (status == 303 && *request.method() != Method::HEAD) || (status < 303 && post) {
            *request.method_mut() = Method::GET;
            *request.body_mut() = None;
            for name in [
                CONTENT_TYPE,
                CONTENT_LENGTH,
                CONTENT_ENCODING,
                TRANSFER_ENCODING,
            ] {
                request.headers_mut().remove(name);
            }
        }
        let here = same_origin(from, &next);
        let referer = if here {
            let mut page = from.clone();
            page.set_fragment(None);
            page.to_string()
        } else {
            format!("{}/", from.origin().ascii_serialization())
        };
        if let Ok(referer) = HeaderValue::from_str(&referer) {
            request.headers_mut().insert(REFERER, referer);
        }
        if !same_video_site(from, &next) {
            if request.body().is_some() && !body_may_leave {
                return Err(SendError::Redirect("redirected to another site"));
            }
            let kind = request.headers().get(CONTENT_TYPE).cloned();
            leave_origin(request.headers_mut(), &next, true);
            if let Some(kind) = kind {
                request.headers_mut().insert(CONTENT_TYPE, kind);
            }
        }
        apply_url_credentials(request.headers_mut(), &mut next).map_err(SendError::Redirect)?;
        *request.url_mut() = next;
    }
    unreachable!()
}

/// `named`: a site that sends on to another is named to it, when no header names one already.
async fn send_get_checked(
    client: &Client,
    builder: RequestBuilder,
    credential_origin: &str,
    public_only: bool,
    playback: bool,
    named: bool,
    watch: Option<&crate::home_way::HomeWatch>,
) -> Result<Response, &'static str> {
    let origin = Url::parse(credential_origin).map_err(|_| "invalid request origin")?;
    let mut request = builder.build().map_err(|_| "invalid upstream request")?;
    if request.method() != Method::GET {
        return Err("redirect helper requires GET");
    }
    validate_hop(&origin, request.url(), playback)?;
    let mut at_home = true;
    validate_public(request.url(), public_only, &mut at_home).await?;
    let to = request.url().clone();
    step(request.headers_mut(), &origin, &to, playback);
    for redirects in 0..=MAX_REDIRECTS {
        let next_request = request.try_clone().ok_or("request cannot be replayed")?;
        let response = client
            .execute(request)
            .await
            .map_err(|_| "upstream request failed")?;
        let status = response.status().as_u16();
        if !matches!(status, 301 | 302 | 303 | 307 | 308) {
            return Ok(response);
        }
        let Some(location) = response.headers().get(reqwest::header::LOCATION) else {
            return Ok(response);
        };
        if redirects == MAX_REDIRECTS {
            return Err("too many redirects");
        }
        let mut next = response
            .url()
            .join(location.to_str().map_err(|_| "invalid redirect")?)
            .map_err(|_| "invalid redirect")?;
        validate_hop(response.url(), &next, playback)?;
        validate_public(&next, public_only, &mut at_home).await?;
        if let Some(watch) = watch {
            if watch.stops(response.url(), &next).await {
                return Err("leads to a device in the home");
            }
        }
        request = next_request;
        if named
            && !same_video_site(response.url(), &next)
            && !request.headers().contains_key(REFERER)
        {
            // Cut down to the site's name, like one that was given.
            if let Ok(from) = HeaderValue::from_str(response.url().as_str()) {
                request.headers_mut().insert(REFERER, from);
            }
        }
        step(request.headers_mut(), response.url(), &next, playback);
        // After the strip: these arrive with the redirect target itself, so they
        // are that host's credentials, not the previous origin's.
        if playback {
            apply_url_credentials(request.headers_mut(), &mut next)?;
        }
        *request.url_mut() = next;
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{http::HeaderMap, routing::get, Json, Router};
    use std::collections::HashMap;

    struct Server {
        url: String,
        task: tokio::task::JoinHandle<()>,
    }
    impl Drop for Server {
        fn drop(&mut self) {
            self.task.abort();
        }
    }
    async fn serve(router: Router) -> Server {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        Server { url, task }
    }
    fn echo() -> Router {
        Router::new().route(
            "/echo",
            get(|headers: HeaderMap| async move {
                Json(
                    headers
                        .iter()
                        .map(|(k, v)| (k.to_string(), v.to_str().unwrap().to_string()))
                        .collect::<HashMap<_, _>>(),
                )
            }),
        )
    }
    fn redirect(target: String, status: u16) -> Router {
        Router::new().route(
            "/start",
            get(move || {
                let target = target.clone();
                async move {
                    (
                        axum::http::StatusCode::from_u16(status).unwrap(),
                        [("location", target)],
                    )
                }
            }),
        )
    }
    fn client() -> Client {
        Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .unwrap()
    }
    fn request(client: &Client, url: &str) -> RequestBuilder {
        client
            .get(url)
            .header("x-test-token", "synthetic-only")
            .header("authorization", "Bearer synthetic-only")
            .header("cookie", "test=synthetic-only")
            .header("referer", "https://example.com/private")
            .header("origin", "https://example.com")
            .header("range", "bytes=0-100")
            .header("accept", "video/*")
    }

    #[tokio::test]
    async fn a_request_with_a_key_changes_nothing_on_its_own_site() {
        let there = serve(echo().route(
            "/start",
            get(|| async { (axum::http::StatusCode::FOUND, [("location", "/echo")]) }),
        ))
        .await;
        let client = client();
        let ask = client
            .get(format!("{}/start?key=made-up", there.url))
            .header("x-test-token", "synthetic-only");
        let wait = std::time::Duration::from_secs(5);
        let answer = send_with_key(&client, ask, wait, false).await.ok().unwrap();
        let headers: HashMap<String, String> = answer.json().await.unwrap();
        assert_eq!(headers["x-test-token"], "synthetic-only");
        assert_eq!(
            headers["referer"],
            format!("{}/start?key=made-up", there.url)
        );
    }

    #[tokio::test]
    async fn a_request_with_a_key_ends_in_time_and_in_a_ring() {
        let ring = serve(Router::new().route(
            "/start",
            get(|| async { (axum::http::StatusCode::FOUND, [("location", "/start")]) }),
        ))
        .await;
        let slow = serve(Router::new().route(
            "/start",
            get(|| async {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                (axum::http::StatusCode::FOUND, [("location", "/start")])
            }),
        ))
        .await;
        let client = client();
        let ask = |site: &Server| client.get(format!("{}/start?key=made-up", site.url));
        let wait = std::time::Duration::from_secs(5);
        let error = send_with_key(&client, ask(&ring), wait, false)
            .await
            .err()
            .unwrap();
        assert_eq!(error.to_string(), "too many redirects");
        // Each step is quick enough, all of them together are not.
        let wait = std::time::Duration::from_millis(350);
        let error = send_with_key(&client, ask(&slow), wait, false)
            .await
            .err()
            .unwrap();
        assert!(matches!(&error, SendError::Request(e) if e.is_timeout()));
        assert!(!error.to_string().contains("made-up"));
    }

    #[test]
    fn a_home_server_on_another_port_stays_the_same_one() {
        let stays = |a, b| same_video_site(&Url::parse(a).unwrap(), &Url::parse(b).unwrap());
        assert!(stays("http://music.test/a", "https://music.test/b"));
        assert!(!stays("https://music.test/a", "http://music.test/b"));
        assert!(!stays("http://music.test/a", "https://other.test/a"));
        assert!(!stays("http://music.test:4533/a", "https://music.test/a"));
        assert!(!stays("http://music.test/a", "https://music.test:8443/a"));
        assert!(stays("http://nas:8096/a", "https://nas:8920/a"));
        assert!(stays("http://192.168.1.2:4533/a", "https://192.168.1.2/a"));
        assert!(!stays("https://nas:8920/a", "http://nas:8096/a"));
        assert!(!stays("http://nas:8096/a", "https://nas2:8920/a"));
    }

    #[test]
    fn home_is_every_private_address_and_the_names_home_networks_use() {
        let moves = |host: &str| {
            let at = |port| Url::parse(&format!("http://{host}:{port}/a")).unwrap();
            same_video_site(&at(8096), &at(8920))
        };
        for host in [
            // Tailscale's own range, from its first address to its last.
            "100.64.0.1",
            "100.127.255.254",
            "nas.tail1234.ts.net",
            "[fd7a:115c:a1e0::1]",
            "[fc00::5]",
            "[fe80::5]",
            "[febf::5]",
            "nas.local",
            "NAS.Local",
            "nas.lan",
            "nas.home.arpa",
            // This computer, IPv4 inside IPv6 in all its ways, and a name with the dot at its end.
            "[::1]",
            "[::ffff:192.168.1.5]",
            "[::ffff:127.0.0.1]",
            "[::ffff:100.64.0.1]",
            "[::192.168.1.5]",
            "[::ffff:0:192.168.1.5]",
            "[64:ff9b::192.168.1.5]",
            "[2002:c0a8:105::1]",
            "nas.",
            "nas.local.",
            "nas.tail1234.ts.net.",
        ] {
            assert!(moves(host), "{host} is at home");
        }
        for host in [
            "100.63.255.254",
            "100.128.0.1",
            "[2606:4700:4700::1111]",
            "[fec0::5]",
            "nas.local.test",
            "nas.lan.test",
            "nas.mylan",
            "home.arpa.test",
            "nas.ts.net.test",
            "nasts.net",
            "[::ffff:8.8.8.8]",
            "[::ffff:100.128.0.1]",
            "[::8.8.8.8]",
            "[::ffff:0:8.8.8.8]",
            "[64:ff9b::8.8.8.8]",
            "[2002:808:808::1]",
            "[::2]",
            "films.test.",
            "nas.local.test.",
        ] {
            assert!(!moves(host), "{host} is not at home");
        }
    }

    #[tokio::test]
    async fn a_home_server_on_another_port_keeps_its_sign_in_but_hears_no_address() {
        let there = serve(Router::new().fallback(|headers: HeaderMap| async move {
            let told = headers
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_str().unwrap().to_string()));
            Json(told.collect::<HashMap<_, _>>())
        }))
        .await;
        let to = format!("{}/echo", there.url);
        let here = serve(Router::new().fallback(move || {
            let to = to.clone();
            async move {
                (
                    axum::http::StatusCode::TEMPORARY_REDIRECT,
                    [("location", to)],
                )
            }
        }))
        .await;
        let client = client();
        for method in [Method::GET, Method::POST] {
            let ask = client
                .request(method.clone(), format!("{}/start?key=made-up", here.url))
                .header("x-test-token", "synthetic-only");
            let ask = if method == Method::POST {
                ask.body("made-up")
            } else {
                ask
            };
            let wait = std::time::Duration::from_secs(5);
            let answer = send_with_key(&client, ask, wait, false).await.ok().unwrap();
            let headers: HashMap<String, String> = answer.json().await.unwrap();
            assert_eq!(headers["x-test-token"], "synthetic-only");
            assert_eq!(headers["referer"], format!("{}/", here.url));
        }
    }

    /// Answers for every address, so nothing in these tests leaves this computer: what
    /// follows the question mark is where it sends on to, and without that it is a file.
    async fn everywhere() -> (Server, Client) {
        let site = serve(Router::new().fallback(|uri: axum::http::Uri| async move {
            let next = uri.query().unwrap_or("");
            let status = if next.is_empty() { 200 } else { 302 };
            let status = axum::http::StatusCode::from_u16(status).unwrap();
            let (first, rest) = next.split_once('|').unwrap_or((next, ""));
            let query = if rest.is_empty() { "" } else { "?" };
            (status, [("location", format!("{first}{query}{rest}"))])
        }))
        .await;
        let client = Client::builder()
            .proxy(reqwest::Proxy::all(&site.url).unwrap())
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        (site, client)
    }

    #[tokio::test]
    async fn a_site_outside_cannot_send_a_public_only_request_home() {
        let (_site, client) = everywhere().await;
        let way = |stops: &str| {
            let (first, rest) = stops.split_once('|').unwrap_or((stops, ""));
            let url = format!("{first}?{rest}");
            let client = &client;
            async move {
                send_get_public(client, client.get(&url), &url)
                    .await
                    .map(|_| ())
            }
        };
        let blocked = Err("blocked internal target");
        for home in [
            "http://192.168.1.2/f",
            "http://10.0.0.2/f",
            "http://172.16.0.2/f",
            "http://100.64.0.2/f",
            "http://169.254.1.2/f",
            "http://127.0.0.1/f",
            "http://3232235778/f",
            "http://0xc0a80102/f",
            "http://192.168.258/f",
            "http://[fd00::2]/f",
            "http://[fe80::2]/f",
            "http://[::1]/f",
            "http://[::ffff:192.168.1.2]/f",
            "http://[::192.168.1.2]/f",
            "http://[64:ff9b::192.168.1.2]/f",
            "http://[2002:c0a8:102::]/f",
            "http://localhost/f",
            "http://localhost./f",
        ] {
            let now = format!("http://203.0.113.5/a|{home}");
            assert_eq!(way(&now).await, blocked, "{home}");
            let later = format!("http://203.0.113.5/a|http://203.0.113.6/b|{home}");
            assert_eq!(way(&later).await, blocked, "{home}");
        }
        // Once outside, the way home stays closed, also for a request that began there.
        let back = "http://192.168.1.2/a|http://203.0.113.5/b|http://192.168.1.2/f";
        assert_eq!(way(back).await, blocked);
    }

    #[tokio::test]
    async fn ordinary_sites_and_the_users_own_servers_keep_working() {
        let (_site, client) = everywhere().await;
        for stops in [
            "http://203.0.113.5/a|http://203.0.113.6/f",
            "http://203.0.113.5/a|http://198.18.0.7/f",
            "http://203.0.113.5/a|http://[2606:4700::1]/f",
            "http://192.168.1.2/a|http://192.168.1.2:8096/f",
            "http://192.168.1.2/a|http://10.0.0.2/f",
            "http://192.168.1.2/a|http://203.0.113.5/f",
            "http://[fd00::2]/a|http://[fd00::3]/f",
        ] {
            let (first, rest) = stops.split_once('|').unwrap();
            let url = format!("{first}?{rest}");
            let answer = send_get_public(&client, client.get(&url), &url).await;
            assert_eq!(answer.map(|r| r.status().as_u16()), Ok(200), "{stops}");
        }
        // Without the rule for add-ons a server at home may be reached from anywhere.
        let url = "http://203.0.113.5/a?http://192.168.1.2/f";
        for answer in [
            send_get(&client, client.get(url), url).await,
            send_get_playback(&client, client.get(url), url).await,
        ] {
            assert_eq!(answer.map(|r| r.status().as_u16()), Ok(200));
        }
    }

    #[tokio::test]
    async fn baseline_default_redirects_forward_custom_tokens() {
        let target = serve(echo()).await;
        let source = serve(redirect(format!("{}/echo", target.url), 302)).await;
        let default_client = Client::builder().no_proxy().build().unwrap();
        let headers: HashMap<String, String> =
            request(&default_client, &format!("{}/start", source.url))
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
        assert_eq!(headers.get("x-test-token").unwrap(), "synthetic-only");
    }

    #[tokio::test]
    async fn cross_origin_redirects_drop_all_credentials_and_keep_range() {
        let target = serve(echo()).await;
        for status in [301, 302, 303, 307, 308] {
            let source = serve(redirect(format!("{}/echo", target.url), status)).await;
            let client = client();
            let headers: HashMap<String, String> = send_get(
                &client,
                request(&client, &format!("{}/start", source.url)),
                &source.url,
            )
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
            for key in [
                "x-test-token",
                "authorization",
                "cookie",
                "referer",
                "origin",
            ] {
                assert!(!headers.contains_key(key), "forwarded {key} on {status}");
            }
            assert_eq!(headers["range"], "bytes=0-100");
            assert_eq!(headers["accept"], "video/*");
        }
    }

    #[tokio::test]
    async fn same_origin_relative_redirect_keeps_provider_credentials() {
        let server = serve(echo().merge(redirect("/echo".into(), 307))).await;
        let client = client();
        let headers: HashMap<String, String> = send_get(
            &client,
            request(&client, &format!("{}/start", server.url)),
            &server.url,
        )
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        assert_eq!(headers["x-test-token"], "synthetic-only");
        assert_eq!(headers["authorization"], "Bearer synthetic-only");
        assert_eq!(headers["cookie"], "test=synthetic-only");
    }

    #[tokio::test]
    async fn cross_origin_playlist_targets_do_not_receive_original_headers() {
        let target = serve(echo()).await;
        let client = client();
        let headers: HashMap<String, String> = send_get(
            &client,
            request(&client, &format!("{}/echo", target.url)),
            "http://example.com/playlist",
        )
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        assert!(!headers.contains_key("x-test-token"));
    }

    #[tokio::test]
    async fn credentials_are_not_restored_after_returning_to_original_origin() {
        let original = serve(echo()).await;
        let away = serve(redirect(format!("{}/echo", original.url), 302)).await;
        let client = client();
        let headers: HashMap<String, String> = send_get(
            &client,
            request(&client, &format!("{}/start", away.url)),
            &original.url,
        )
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        assert!(!headers.contains_key("x-test-token"));
    }

    #[tokio::test]
    async fn redirect_loops_are_bounded() {
        let server = serve(redirect("/start".into(), 302)).await;
        let client = client();
        assert_eq!(
            send_get(
                &client,
                client.get(format!("{}/start", server.url)),
                &server.url
            )
            .await
            .unwrap_err(),
            "too many redirects"
        );
    }

    #[tokio::test]
    async fn playback_still_drops_addon_credentials_at_an_origin_change() {
        let target = serve(echo()).await;
        // By another name: at home, another port of the same name is still the same site.
        let there = target.url.replace("127.0.0.1", "localhost");
        let source = serve(redirect(format!("{there}/echo"), 302)).await;
        let client = client();
        let headers: HashMap<String, String> = send_get_playback(
            &client,
            request(&client, &format!("{}/start", source.url)),
            &source.url,
        )
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        for key in [
            "x-test-token",
            "authorization",
            "cookie",
            "referer",
            "origin",
        ] {
            assert!(
                !headers.contains_key(key),
                "forwarded {key} across an origin"
            );
        }
        assert_eq!(headers["range"], "bytes=0-100");
    }

    /// A download address holds a key, and nothing else says who is asking.
    #[tokio::test]
    async fn an_address_with_a_key_is_never_named_to_the_next_site() {
        let mut target = serve(echo()).await;
        target.url = target.url.replace("127.0.0.1", "localhost");
        let source = serve(redirect(format!("{}/echo", target.url), 302)).await;
        let none = HashMap::new();
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let url = format!("{}/start?key=made-up", source.url);
        let ask = |url: &str| client.get(url).header("range", "bytes=0-");
        let answer = send_for_video(&client, ask(&url), &none, &url).await.unwrap();
        let headers: HashMap<String, String> = answer.json().await.unwrap();
        // The second site hears which site sent it on, as a browser would tell it.
        assert_eq!(headers["referer"], format!("{}/", source.url));
        assert_eq!(headers["range"], "bytes=0-");
        // Without a redirect nothing is added.
        let direct = format!("{}/echo?key=made-up", target.url);
        let answer = send_for_video(&client, ask(&direct), &none, &direct).await.unwrap();
        let headers: HashMap<String, String> = answer.json().await.unwrap();
        assert!(!headers.contains_key("referer"));
    }

    #[test]
    fn playback_names_only_the_site_to_the_next_host() {
        let sent = |referer: &str, next: &str, playback: bool| {
            let mut headers = HeaderMap::new();
            headers.insert(REFERER, HeaderValue::from_str(referer).unwrap());
            headers.insert(ORIGIN, HeaderValue::from_static("https://example.com"));
            headers.insert("cookie", HeaderValue::from_static("a=b"));
            leave_origin(&mut headers, &Url::parse(next).unwrap(), playback);
            assert!(!headers.contains_key("cookie"));
            let text = |name| headers.get(name).map(|v| v.to_str().unwrap().to_string());
            (text(REFERER), text(ORIGIN))
        };
        let site = Some("https://example.com/".to_string());
        let origin = Some("https://example.com".to_string());
        let full = "https://me:secret@example.com/watch?token=1";
        assert_eq!(sent(full, "https://cdn.test/v", true), (site, origin));
        assert_eq!(sent(full, "http://cdn.test/v", true), (None, None));
        assert_eq!(sent(full, "https://cdn.test/v", false), (None, None));
        assert_eq!(sent("token", "https://cdn.test/v", true).0, None);
    }

    #[tokio::test]
    async fn playback_redirect_loops_are_bounded() {
        let server = serve(redirect("/start".into(), 302)).await;
        let client = client();
        assert_eq!(
            send_get_playback(
                &client,
                client.get(format!("{}/start", server.url)),
                &server.url
            )
            .await
            .unwrap_err(),
            "too many redirects"
        );
    }

    #[tokio::test]
    async fn playback_applies_credentials_from_a_redirect_target() {
        // The real chain: AIOStreams' playback route redirects to an NzbDAV link
        // that carries its webdav user and password in the URL.
        let target = serve(echo()).await;
        let secured = target.url.replacen("http://", "http://webdav:p%40ss@", 1);
        let source = serve(redirect(format!("{secured}/echo"), 302)).await;
        let client = client();
        let headers: HashMap<String, String> = send_get_playback(
            &client,
            request(&client, &format!("{}/start", source.url)),
            &source.url,
        )
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
        // base64("webdav:p@ss")
        assert_eq!(headers["authorization"], "Basic d2ViZGF2OnBAc3M=");
        assert_eq!(headers["range"], "bytes=0-100");
    }

    #[tokio::test]
    async fn strict_fetch_still_refuses_credentials_in_a_redirect_target() {
        let target = serve(echo()).await;
        let secured = target.url.replacen("http://", "http://webdav:secret@", 1);
        let source = serve(redirect(format!("{secured}/echo"), 302)).await;
        let client = client();
        assert_eq!(
            send_get(
                &client,
                client.get(format!("{}/start", source.url)),
                &source.url
            )
            .await
            .unwrap_err(),
            "invalid redirect target"
        );
    }

    #[test]
    fn playback_accepts_the_lan_hop_the_strict_policy_refuses() {
        let secure = Url::parse("https://gateway.example/play").unwrap();
        // A provider gateway that hands playback to a LAN NzbDAV over plain HTTP.
        let lan = Url::parse("http://192.168.1.20:3000/content/episode.mkv").unwrap();
        assert_eq!(
            validate_hop(&secure, &lan, false),
            Err("HTTPS downgrade is not allowed")
        );
        assert!(validate_hop(&secure, &lan, true).is_ok());
        assert!(validate_hop(&secure, &Url::parse("ftp://host/file").unwrap(), true).is_err());
        // Credentials in a redirect target: refused for add-on data, accepted for
        // playback (they become an Authorization header, not part of the URL).
        let secured = Url::parse("http://webdav:secret@host/file").unwrap();
        assert_eq!(
            validate_hop(&secure, &secured, false),
            Err("invalid redirect target")
        );
        assert!(validate_hop(&secure, &secured, true).is_ok());
    }

    #[test]
    fn url_credentials_are_percent_decoded_before_basic_auth() {
        assert_eq!(percent_decode("p%40ss"), "p@ss");
        assert_eq!(percent_decode("a%2Bb%20c"), "a+b c");
        assert_eq!(percent_decode("plain"), "plain");
        assert_eq!(percent_decode("bad%2"), "bad%2");
        assert_eq!(percent_decode("bad%zz"), "bad%zz");
    }

    #[tokio::test]
    async fn public_fetch_refuses_internal_targets_before_requesting() {
        let server = serve(echo()).await;
        let client = client();
        let result = send_get_public(
            &client,
            request(&client, &format!("{}/echo", server.url)),
            &server.url,
        )
        .await;
        assert!(matches!(result, Err("blocked internal target")));
    }

    /// The same cases as on Google TV (SignInCheck.kt) and Pier Server (site-headers.test.js).
    #[test]
    fn only_a_site_that_moves_from_http_to_https_keeps_what_was_given() {
        let walk = |hops: &[&str], playback: bool| {
            let mut headers = HeaderMap::new();
            headers.insert("x-emby-token", HeaderValue::from_static("synthetic-only"));
            headers.insert("range", HeaderValue::from_static("bytes=0-0"));
            let hops: Vec<Url> = hops.iter().map(|hop| Url::parse(hop).unwrap()).collect();
            let mut kept = vec![true];
            for pair in hops.windows(2) {
                step(&mut headers, &pair[0], &pair[1], playback);
                kept.push(headers.contains_key("x-emby-token"));
                assert!(headers.contains_key("range"));
            }
            kept
        };
        for (name, hops, kept) in [
            ("same name", vec!["http://a.test/f", "https://a.test/f"], vec![true, true]),
            ("ports written out", vec!["http://a.test:80/f", "https://A.test:443/f"], vec![true, true]),
            ("https to http", vec!["https://a.test/f", "http://a.test/f"], vec![true, false]),
            ("from port 8096", vec!["http://a.test:8096/f", "https://a.test/f"], vec![true, false]),
            ("to port 8920", vec!["http://a.test/f", "https://a.test:8920/f"], vec![true, false]),
            ("another name", vec!["http://a.test/f", "https://b.a.test/f"], vec![true, false]),
            (
                "another site in between",
                vec!["http://a.test/f", "https://b.test/f", "https://a.test/g"],
                vec![true, false, false],
            ),
            (
                "to https and back",
                vec!["http://a.test/f", "https://a.test/f", "http://a.test/g"],
                vec![true, true, false],
            ),
        ] {
            assert_eq!(walk(&hops, true), kept, "{name}");
        }
        // Everything that is not a video keeps the strict rule.
        assert_eq!(walk(&["http://a.test/f", "https://a.test/f"], false), [true, false]);
    }

    #[test]
    fn a_book_server_that_moves_to_https_is_still_the_same_one() {
        let same = |a, b| same_or_secured(&Url::parse(a).unwrap(), &Url::parse(b).unwrap());
        assert!(same("http://books.test/opds", "https://books.test/opds"));
        assert!(same("http://books.test:80/opds", "https://Books.test:443/opds"));
        assert!(same("https://books.test/opds", "https://books.test/opds/new"));
        for (from, to) in [
            ("https://books.test/opds", "http://books.test/opds"),
            ("http://books.test/opds", "https://books.test:8443/opds"),
            ("http://books.test:8080/opds", "https://books.test/opds"),
            ("http://books.test/opds", "https://other.test/opds"),
            ("http://books.test/opds", "https://books.test.evil.test/opds"),
            ("http://192.168.1.5:8080/opds", "http://192.168.1.5:9090/opds"),
        ] {
            assert!(!same(from, to), "{from} to {to}");
        }
    }

    #[test]
    fn security_boundaries_include_port_scheme_and_url_credentials() {
        let https = Url::parse("https://example.com/").unwrap();
        for target in [
            "http://example.com/",
            "https://example.com:444/",
            "https://other.example.com/",
        ] {
            assert!(!same_origin(&https, &Url::parse(target).unwrap()));
        }
        assert!(same_origin(
            &https,
            &Url::parse("https://example.com:443/path").unwrap()
        ));
        for target in [
            "http://example.com/",
            "file:///tmp/test",
            "https://user:pass@example.com/",
        ] {
            assert!(validate_hop(&https, &Url::parse(target).unwrap(), false).is_err());
        }
        for name in [
            "X-Unknown-Secret",
            "X-Api-Key",
            "If-Range",
            "Origin",
            "Referer",
            "Cookie",
        ] {
            assert!(!safe_cross_origin_header(name));
        }
    }
}
