import XCTest
@testable import Harbor

/// Seanime add-ons run on this device with the script files the app carries: what they ask of Seanime has to be there.
final class SeanimeBytesTests: XCTestCase {
    /// `body` is a plain list of bytes, as Seanime gives it (1001), and TextDecoder reads such a list (1007).
    private let search = """
      async search(o) {
        const res = await fetch(this.base + "/search");
        if (!Array.isArray(res.body)) throw "not a list";
        const read = new TextDecoder().decode(res.body);
        return [{ id: res.body.length + "-" + res.body[0] + "-" + read, title: "NAME", subOrDub: "sub" }];
      }
    """

    private func streams(named name: String, from server: LocalServer) async throws -> String {
        let provider = """
        class Provider {
          base = "\(server.root)";
          getSettings() { return { episodeServers: ["one"], supportsDub: false }; }
        \(search.replacingOccurrences(of: "NAME", with: name))
          async findEpisodes(id) { return [{ id, number: 5, url: id }]; }
          async findEpisodeServer(e) {
            return { server: "one", headers: {}, videoSources: [{ url: "https://cdn.test/" + e.id + ".m3u8", type: "m3u8", quality: "auto", subtitles: [] }] };
          }
        }
        """
        let script = try await ForeignAddons.formats.call("compose", ["seanime-stream", provider, #"{"id":"site","name":"Site"}"#])
        let running = try await ForeignScript(name: "site", script: script, web: ForeignWeb(permits: { _ in true }), reader: ForeignAddons.reader)
        defer { running.close() }
        let show = try XCTUnwrap(ForeignJSON.parse(Data("""
        {"type":"series","id":"kitsu:46474:5","ids":["kitsu:46474:5"],"title":"Frieren: Beyond Journey's End","year":2023,"season":1,"episode":5,
         "absoluteEpisode":null,"settings":{},"budgetMs":20000,
         "anime":{"anilistId":154587,"malId":52991,"kitsuId":46474,"titles":{"english":"Frieren: Beyond Journey's End","romaji":"Sousou no Frieren"},
                  "synonyms":[],"format":"TV","status":"FINISHED","episodeCount":28,"absoluteOffset":0,"startDate":{"year":2023,"month":9,"day":29},
                  "isAdult":false,"episode":5}}
        """.utf8)))
        let found = try await running.call("streams", [show], timeout: 30)
        return String(decoding: found, as: UTF8.self).replacingOccurrences(of: "\\/", with: "/")
    }

    func testAnAnimeAddonReadsTheBytesOfAnAnswer() async throws {
        let server = try await LocalServer { _ in (200, "abcd") }
        defer { server.stop() }
        let found = try await streams(named: "Sousou no Frieren", from: server)
        XCTAssertTrue(found.contains("https://cdn.test/4-97-abcd.m3u8"), found)
    }

    /// Its site calls the season "Saison", "Staffel" or "Temporada" (1002).
    func testASeasonNamedInAnotherLanguageIsFound() async throws {
        let server = try await LocalServer { _ in (200, "abcd") }
        defer { server.stop() }
        for name in ["Sousou no Frieren: Saison 1", "Sousou no Frieren - Staffel 1", "Sousou no Frieren Temporada 1"] {
            let found = try await streams(named: name, from: server)
            XCTAssertTrue(found.contains("https://cdn.test/4-97-abcd.m3u8"), "\(name): \(found)")
        }
        for name in ["Sousou no Frieren: Saison 2", "Sousou no Frieren - Staffel 2"] {
            let found = (try? await streams(named: name, from: server)) ?? ""
            XCTAssertFalse(found.contains("cdn.test"), "\(name): \(found)")
        }
    }

    func testAMangaExtensionReadsTheBytesOfAnAnswer() async throws {
        let server = try await LocalServer { _ in (200, "abcd") }
        UserDefaults.standard.set(true, forKey: "debugLocalExtensions")
        defer { UserDefaults.standard.removeObject(forKey: "debugLocalExtensions"); server.stop() }
        let source = """
        class Provider {
          base = "\(server.root)";
        \(search.replacingOccurrences(of: "NAME", with: "Frieren"))
          async findChapters(id) { return []; }
          async findChapterPages(id) { return []; }
        }
        """
        let script = try MangaScript(name: "Site", source: source, preferences: [:])
        let found = String(decoding: try await script.call("search", [["query": "Frieren"]], timeout: 30), as: UTF8.self)
        XCTAssertTrue(found.contains("4-97-abcd"), found)
    }
}
