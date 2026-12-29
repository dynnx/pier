import Foundation

// One file for the iPhone and the Apple TV (apple/Shared).

/// Which of a video's headers may go to which site. A header can hold a sign-in under any name, so only a short list of
/// harmless ones may leave the site they were given for. The same rule as the computer app's (`http_redirect.rs`).
enum HeaderRules {
    typealias Headers = [(name: String, value: String)]

    static let maxRedirects = 10

    static func isHarmless(_ name: String) -> Bool {
        ["accept", "accept-language", "accept-encoding", "user-agent", "range"].contains(name.lowercased())
    }

    /// Whether these headers hold anything that has to stay with its own site.
    static func holdsPrivate(_ headers: [String: String]) -> Bool { headers.keys.contains { !isHarmless($0) } }

    static func sameSite(_ a: URL, _ b: URL) -> Bool {
        guard let first = site(a), let second = site(b) else { return false }
        return first == second
    }

    /// Whether everything may go along from `a` to `b`: on the same site, and where a server only moves its visitors from
    /// plain http to https under the same name and on the usual ports, or a server at home to another of its own ports, such as
    /// 8096 to 8920. Never from https to http.
    static func keepsHeaders(from a: URL, to b: URL) -> Bool {
        guard let first = site(a), let second = site(b) else { return false }
        return first == second
            || (first.scheme == "http" && first.port == 80 && second.scheme == "https" && second.port == 443 && first.host == second.host)
            || (first.host == second.host && isHome(first.host) && !(first.scheme == "https" && second.scheme == "http"))
    }

    /// A name or address that only exists at home. Under a public name another port can belong to somebody else.
    static func isHome(_ host: String) -> Bool {
        let host = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if host.contains(":") {
            // Before the zone, as in fe80::1%en0. All of these start with four written digits.
            guard let first = host.split(separator: ":", omittingEmptySubsequences: false).first, first.count == 4, let start = UInt16(first, radix: 16) else { return false }
            return start & 0xfe00 == 0xfc00 || start & 0xffc0 == 0xfe80
        }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        // A name ends in a letter at least once: a plain number or 0x… is an address in disguise.
        guard let last = parts.last, last.first?.isLetter == true else {
            let bytes = parts.compactMap { $0.count <= 3 && ($0 == "0" || $0.first != "0") ? UInt8($0) : nil }
            guard bytes.count == 4, parts.count == 4 else { return false }
            switch (bytes[0], bytes[1]) {
            case (127, _), (10, _), (172, 16...31), (192, 168), (169, 254), (100, 64...127): return true
            default: return false
            }
        }
        guard parts.count > 1 else { return true }
        return !parts.contains("") && [".local", ".lan", ".home.arpa", ".ts.net"].contains { host.hasSuffix($0) }
    }

    /// The headers for `next` after a step from `current`. What is left behind does not come back.
    static func carry(_ headers: Headers, from current: URL, to next: URL) -> Headers {
        if keepsHeaders(from: current, to: next) { return headers }
        var kept: Headers = []
        for header in headers {
            switch header.name.lowercased() {
            // The next site is still told which site the video belongs to, the way a browser does: many answer nobody else.
            // Only the name, and an https site is never named over plain http.
            case "referer", "origin":
                guard let url = URL(string: header.value), let named = site(url), named.scheme == "http" || next.scheme?.lowercased() == "https" else { continue }
                kept.append((header.name, header.name.lowercased() == "referer" ? named.text + "/" : named.text))
            default:
                if isHarmless(header.name) { kept.append(header) }
            }
        }
        return kept
    }

    /// Where a redirect leads, or nil when it leads nowhere a player goes.
    static func target(_ location: String, from current: URL) -> URL? {
        guard let next = address(location, relativeTo: current), site(next) != nil else { return nil }
        return next
    }

    /// An address as servers and playlists write it, unescaped letters included.
    static func address(_ text: String, relativeTo base: URL? = nil) -> URL? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        return (URL(string: text, relativeTo: base)
            ?? text.addingPercentEncoding(withAllowedCharacters: allowed).flatMap { URL(string: $0, relativeTo: base) })?.absoluteURL
    }

    /// Takes `user:password@` out of an address. It belongs to that address's own site and is sent as a header.
    static func takeSignIn(from url: URL) -> (url: URL, authorization: String?) {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: true), parts.percentEncodedUser != nil || parts.percentEncodedPassword != nil else {
            return (url, nil)
        }
        let pair = percentDecoded(parts.percentEncodedUser ?? "") + ":" + percentDecoded(parts.percentEncodedPassword ?? "")
        parts.percentEncodedPassword = nil
        parts.percentEncodedUser = nil
        guard let bare = parts.url else { return (url, nil) }
        return (bare, pair == ":" ? nil : "Basic " + Data(pair.utf8).base64EncodedString())
    }

    static func setting(_ name: String, _ value: String, in headers: Headers) -> Headers {
        headers.filter { $0.name.lowercased() != name.lowercased() } + [(name, value)]
    }

    /// Text that is not a proper escape stays as it is.
    static func percentDecoded(_ text: String) -> String {
        let bytes = Array(text.utf8)
        var out: [UInt8] = []
        var index = 0
        while index < bytes.count {
            if bytes[index] == UInt8(ascii: "%"), index + 2 < bytes.count,
               let high = Character(UnicodeScalar(bytes[index + 1])).hexDigitValue, let low = Character(UnicodeScalar(bytes[index + 2])).hexDigitValue {
                out.append(UInt8(high * 16 + low))
                index += 3
            } else {
                out.append(bytes[index])
                index += 1
            }
        }
        return String(decoding: out, as: UTF8.self)
    }

    private struct Site: Equatable {
        var scheme: String, host: String, port: Int
        var text: String {
            let usual = port == (scheme == "https" ? 443 : 80)
            let name = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
            return "\(scheme)://\(name)" + (usual ? "" : ":\(port)")
        }
    }

    private static func site(_ url: URL) -> Site? {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", let host = url.host?.lowercased(), !host.isEmpty else { return nil }
        return Site(scheme: scheme, host: host, port: url.port ?? (scheme == "https" ? 443 : 80))
    }

    private static let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~:/?#[]@!$&'()*+,;=%")
}
