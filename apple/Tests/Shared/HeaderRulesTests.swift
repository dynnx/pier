import XCTest
@testable import Harbor

/// The same cases as the computer app's `http_redirect.rs`, plus the one step from http to https.
final class HeaderRulesTests: XCTestCase {
    private let sent: HeaderRules.Headers = [
        ("X-Test-Token", "synthetic-only"), ("Authorization", "Bearer synthetic-only"), ("Cookie", "test=synthetic-only"),
        ("Referer", "https://example.com/private"), ("Origin", "https://example.com"), ("Range", "bytes=0-100"), ("Accept", "video/*"),
    ]
    private func url(_ text: String) -> URL { URL(string: text)! }
    private func names(_ headers: HeaderRules.Headers) -> [String] { headers.map { $0.name.lowercased() }.sorted() }
    private func value(_ name: String, _ headers: HeaderRules.Headers) -> String? { headers.first { $0.name.lowercased() == name }?.value }

    func testAnotherSiteGetsNoSignIn() {
        let next = HeaderRules.carry(sent, from: url("https://a.test/start"), to: url("https://b.test/echo"))
        XCTAssertEqual(names(next), ["accept", "origin", "range", "referer"])
        XCTAssertEqual(value("range", next), "bytes=0-100")
        XCTAssertEqual(names(HeaderRules.carry(sent, from: url("http://films.test:1000/start"), to: url("http://films.test:1001/echo"))), ["accept", "range"])
    }

    func testTheSameSiteKeepsEverything() throws {
        let from = url("https://a.test/dir/start?x=1")
        let next = try XCTUnwrap(HeaderRules.target("../echo", from: from))
        XCTAssertEqual(next.absoluteString, "https://a.test/echo")
        XCTAssertEqual(HeaderRules.carry(sent, from: from, to: next).count, sent.count)
    }

    func testWhatIsLeftBehindDoesNotComeBack() {
        let away = HeaderRules.carry(sent, from: url("https://a.test/1"), to: url("https://b.test/2"))
        XCTAssertNil(value("x-test-token", HeaderRules.carry(away, from: url("https://b.test/2"), to: url("https://a.test/3"))))
    }

    func testOnlyTheSiteIsNamed() {
        func sent(_ referer: String, _ next: String) -> [String?] {
            let headers = HeaderRules.carry([("Referer", referer), ("Origin", "https://example.com"), ("Cookie", "a=b")], from: url("https://api.test/"), to: url(next))
            XCTAssertNil(value("cookie", headers))
            return [value("referer", headers), value("origin", headers)]
        }
        let full = "https://me:secret@example.com/watch?token=1"
        XCTAssertEqual(sent(full, "https://cdn.test/v"), ["https://example.com/", "https://example.com"])
        XCTAssertEqual(sent(full, "http://cdn.test/v"), [nil, nil])
        XCTAssertEqual(sent("token", "https://cdn.test/v"), [nil, "https://example.com"])
        XCTAssertEqual(sent("https://example.com:8443/x", "https://cdn.test/v")[0], "https://example.com:8443/")
    }

    func testWhereASiteEnds() {
        let site = url("https://example.com/")
        for other in ["http://example.com/", "https://example.com:444/", "https://other.example.com/", "https://example.com.evil.test/", "https://example.com@evil.test/"] {
            XCTAssertFalse(HeaderRules.sameSite(site, url(other)), other)
            XCTAssertFalse(HeaderRules.keepsHeaders(from: site, to: url(other)), other)
        }
        XCTAssertTrue(HeaderRules.sameSite(site, url("https://EXAMPLE.com:443/path")))
        for name in ["X-Unknown-Secret", "X-Api-Key", "If-Range", "Origin", "Referer", "Cookie"] { XCTAssertFalse(HeaderRules.isHarmless(name)) }
    }

    func testAServerThatMovesItsVisitorsToHttps() {
        XCTAssertTrue(HeaderRules.keepsHeaders(from: url("http://home.test/a"), to: url("https://home.test/a")))
        XCTAssertTrue(HeaderRules.keepsHeaders(from: url("http://home.test:80/a"), to: url("https://home.test:443/a")))
        for (from, to) in [("https://home.test/a", "http://home.test/a"), ("http://home.test:8096/a", "https://home.test/a"),
                           ("http://home.test/a", "https://home.test:8920/a"), ("http://home.test/a", "https://www.home.test/a")] {
            XCTAssertFalse(HeaderRules.keepsHeaders(from: url(from), to: url(to)), "\(from) \(to)")
        }
    }

    /// Jellyfin sends 8096 on to 8920, a Synology 5000 to 5001.
    func testAServerAtHomeOnAnotherOfItsPorts() {
        for host in ["192.168.1.20", "10.0.0.2", "172.16.0.1", "172.31.255.1", "169.254.3.4", "100.64.0.1", "100.127.1.1", "127.0.0.1", "localhost", "nas", "nas.local", "NAS.lan",
                     "box.home.arpa", "nas.tail1234.ts.net", "[fd12:3456::1]", "[fe80::1]"] {
            XCTAssertTrue(HeaderRules.keepsHeaders(from: url("http://\(host):8096/a"), to: url("https://\(host):8920/a")), host)
            XCTAssertTrue(HeaderRules.keepsHeaders(from: url("http://\(host):5000/a"), to: url("http://\(host):5001/a")), host)
            XCTAssertFalse(HeaderRules.keepsHeaders(from: url("https://\(host):8920/a"), to: url("http://\(host):8096/a")), "never to plain http: \(host)")
        }
        XCTAssertEqual(HeaderRules.carry(sent, from: url("http://nas.local:5000/a"), to: url("https://nas.local:5001/b")).count, sent.count)
        for (from, to) in [("192.168.1.20", "192.168.1.21"), ("nas", "nas.local"), ("nas.local", "tv.local"), ("nas.local", "nas.local.evil.test")] {
            XCTAssertFalse(HeaderRules.keepsHeaders(from: url("http://\(from):8096/a"), to: url("https://\(to):8920/a")), "\(from) \(to)")
        }
    }

    func testAPublicNameOrAddressIsNotHome() {
        for host in ["example.com", "me.dyndns.org", "8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.1.1", "100.63.0.1", "100.128.0.1", "134744072", "0x08080808", "10.1", "010.0.0.1",
                     "10.0.0.1.evil.test", "192.168.1.20.nip.io", "lan.example.com", "evillocal.test", "[2001:db8::1]", "[fc::1]", "[::ffff:8.8.8.8]", "[::1]"] {
            XCTAssertFalse(HeaderRules.keepsHeaders(from: url("http://\(host):8096/a"), to: url("https://\(host):8920/a")), host)
        }
    }

    func testWhereARedirectMayLead() {
        let from = url("https://gateway.example/play")
        XCTAssertNotNil(HeaderRules.target("http://192.168.1.20:3000/content/episode.mkv", from: from))
        XCTAssertNil(HeaderRules.target("ftp://host/file", from: from))
        XCTAssertNil(HeaderRules.target("file:///etc/hosts", from: from))
        XCTAssertNil(HeaderRules.target("", from: from))
        XCTAssertEqual(HeaderRules.target("/my film.mkv", from: from)?.absoluteString, "https://gateway.example/my%20film.mkv")
    }

    func testASignInInsideAnAddress() {
        let taken = HeaderRules.takeSignIn(from: url("http://webdav:p%40ss@host.test:81/a%20b?q=1"))
        XCTAssertEqual(taken.url.absoluteString, "http://host.test:81/a%20b?q=1")
        XCTAssertEqual(taken.authorization, "Basic d2ViZGF2OnBAc3M=")
        XCTAssertNil(HeaderRules.takeSignIn(from: url("http://host.test/a")).authorization)
        for (text, plain) in [("p%40ss", "p@ss"), ("a%2Bb%20c", "a+b c"), ("plain", "plain"), ("bad%2", "bad%2"), ("bad%zz", "bad%zz")] {
            XCTAssertEqual(HeaderRules.percentDecoded(text), plain)
        }
    }

    func testWhichVideosHoldASignIn() {
        XCTAssertFalse(HeaderRules.holdsPrivate([:]))
        XCTAssertFalse(HeaderRules.holdsPrivate(["user-agent": "x", "Accept": "*/*"]))
        XCTAssertTrue(HeaderRules.holdsPrivate(["Referer": "https://a.test/"]))
        XCTAssertTrue(HeaderRules.holdsPrivate(["x-api-token": "1"]))
    }
}
