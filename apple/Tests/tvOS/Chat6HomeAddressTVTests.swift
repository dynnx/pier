import XCTest
@testable import Harbor

/// BUG 149: an extension must not reach a home address through a public name, asked for directly or by a redirect.
/// Needs home.dylib (names that end in pier-test.example, answered inside this process) and PIER_HOME_TEST=1. Nothing leaves this Mac.
final class Chat6HomeAddressTVTests: XCTestCase {
    private let nas = "http://nas.pier-test.example/secret", web = "http://web.pier-test.example"
    /// Name of the case, address, and whether it is one an extension may have.
    private var cases: [(String, String, Bool)] {
        [("an ordinary site", web + "/ok", true), ("a redirect between ordinary sites", web + "/away-web", true),
         ("a public name that leads home", nas, false), ("the same in capitals", nas.replacingOccurrences(of: "nas.pier", with: "NAS.Pier"), false),
         ("a redirect to that name", web + "/away-name", false), ("a redirect to an address with a dot at the end", web + "/away-dot", false),
         ("a redirect to IPv4 inside IPv6", web + "/away-six", false)]
    }

    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PIER_HOME_TEST"] == "1", "only with the pretend names")
        XCTAssertFalse(UserDefaults.standard.bool(forKey: "debugLocalExtensions"), "the guard is switched off")
    }
    private func log() -> String { (try? String(contentsOfFile: ProcessInfo.processInfo.environment["PIER_BLOCK_LOG"] ?? "", encoding: .utf8)) ?? "" }
    private func hits() -> Int { log().components(separatedBy: "hit nas.").count + log().components(separatedBy: "192.168.1.250").count }

    func testAMangaExtension() async throws {
        let source = """
        class Provider {
            async search(o) { try { const r = await fetch(o.query); return [{ id: String(r.status), title: await r.text() }] } catch (e) { return [{ id: "refused", title: String(e) }] } }
            async findChapters() { return [] }
            async findChapterPages() { return [] }
        }
        """
        for (what, address, may) in cases {
            let before = hits()
            let script = try MangaScript(name: "Made up", source: source, preferences: [:])
            let text = String(decoding: try await script.call("search", [["query": address]]), as: UTF8.self)
            print("CHAT6 149 manga | \(what) | \(text)")
            XCTAssertEqual(text.contains("web page"), may, what)
            XCTAssertFalse(text.contains("HOME SECRET"), what)
            XCTAssertEqual(hits(), before, "nothing may be asked at home: " + what)
        }
    }

    func testAnAddonOfAnotherApp() async throws {
        for (what, address, may) in cases {
            let before = hits()
            var text = ""
            do { text = try await ForeignWeb().send(.init(url: address)).text } catch { text = "refused: \(error.localizedDescription)" }
            print("CHAT6 149 addon | \(what) | \(text)")
            XCTAssertEqual(text.contains("web page"), may, what)
            XCTAssertFalse(text.contains("HOME SECRET"), what)
            XCTAssertEqual(hits(), before, "nothing may be asked at home: " + what)
        }
    }
}
