import Foundation
import XCTest

/// BUG 892: a torrent link, its hash or its name put into a search field went to TMDB, Cinemeta, Kitsu and every add-on, and
/// into the recent searches. Runs the real search functions; `Sent` holds whatever they ask of anybody.
@MainActor
final class PastedLinkTVTests: XCTestCase {
    static let info = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a"
    static let magnet = "magnet:?xt=urn:btih:\(info)&dn=Some.Film.2024.1080p.WEB-GRP&tr=udp%3A%2F%2Ftracker.example%3A1337"
    static let links = [
        magnet, " \(magnet)\n", magnet.uppercased(), info, info.uppercased(), String(magnet.prefix(30)), String(info.prefix(20)), "c12f e1c0 6bba 254a 9dc9 f519 b335 aa7c 1367 a88a", "https://files.example/Some.Film.torrent", "files.example/Some.Film.torrent?key=1", "MFRGG2LTMVRGG33NNV4XG5DJ", "magnet:",
        "MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U", "abcdefghijklmnopqrstuvwxyzabcdef", "magnet%3A%3Fxt%3Durn%3Abtih%3A\(info)",
        "xt=urn:btih:\(info)", "?dn=Some.Film.2024.1080p.WEB-GRP&tr=udp", "https://site.example/torrent/\(info)/some-film", "Some Film \(info)", "play \(magnet)",
    ]
    /// Manga sources find a title by its address.
    static let byAddress: Set = ["one manga source", "manga", "comics"]
    static let files = ["https://files.example/a/Some.Film.mkv", "HTTP://files.example/live/index.m3u8?token=1", "http://example.org", "https://films.example/watch/paper",
                        "rtsp://films.example/paper", "films.example/a/paper", "films.example/Some.Film.mkv", "look https://films.example/paper"]
    /// Typed without "http://" (BUG 903). The first can hold the private key of the person's own streaming server. The key is made up.
    static let home = ["192.168.1.5:11470/\(key)", "192.168.1.5/\(key)", "192.168.1.5:11470", "192.168.1.5:11470?k=\(key)", "192.168.1.5:11470/#\(key)", "[fd00::5]:11470/\(key)", "[FE80::1%25en0]:11470/\(key)",
                       "localhost:11470/\(key)", "Localhost:11470/\(key)", "my-mac.local:11470/\(key)", "My-Mac.local/\(key)", "Nas:11470/\(key)", "nas:80/\(key)", "Nas:8080/\(key)", "nas:80\\\(key)", "192.168.1.5\\\(key)", "me:\(key)@192.168.1.5:11470", "me:\(key)@home.example",
                       "http:/192.168.1.5:11470/\(key)", "http://192.168.1.5:11470/\(key)", "home.example:11470/\(key)", "look 192.168.1.5:11470/\(key)", " 192.168.1.5:11470/\(key)\n"]
    static let key = "MADEUPKEY7QXW"
    static let capitals = ["Films.example/a/paper?key=\(key)", "Films.example/a/paper", "Films.example/Some.Film.mkv", "FILMS.EXAMPLE/A/PAPER?KEY=\(key)", "films.example?key=\(key)", "look Films.example/a/paper?key=\(key)"]
    static let withSigns = ["9/11", "Face/Off", "AC/DC", "Fate/Zero", "Fate:24/7", "Fahrenheit:9/11", "2:22", "S.W.A.T.", "11.22.63", "Dr.No/Dr.Who", "Mr.Robot:2019", "11.22.63/2016", "Space:1999/1975", "Season:2019/2020", "Re:Zero", "3:10 to Yuma", "[REC]", "V/H/S/94",
                            "The Local", "Localhost", "Local.Hero", "Love@First.Sight", "What.If...?", ".hack//SIGN", "Mr.Robot/Dexter", "https://www.youtube.com/@some.name"]
    /// They look a little like one, or are pages everybody can open.
    static let ordinary = ["christopherjones23", "missionimpossible7", "beef2024", "deadbeef2024", "decade2000", "facade2", "ac/dc", "24/7", "Fate/stay night", "Mr. Robot", "x-men 97", "50/50",
                           "id:a1c7c817-4e59-43b7-9365-09675a149a6f", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]
    static let titles = ["Up", "1917", "Magnet", "The Matrix 1999", "2001: A Space Odyssey", "Fullmetal Alchemist", "進撃の巨人", "Se7en", "Facade 2",
                         "Supercalifragilisticexpialidocious", "S.W.A.T. 2017", "Dead & Buried", "K-19", "Amélie"]

    override func setUp() { super.setUp(); MainActor.assumeIsolated { Sent.clear(); AppSettings.shared.values = [:]; ParentalGate.isActive = false; MetadataService.hasTMDB = true } }

    private func search(_ text: String) async -> SearchRoomModel {
        let model = SearchRoomModel()
        model.query = text
        model.retry()
        for _ in 0..<400 where model.phase != .settled { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(model.phase, .settled, text)
        return model
    }

    func testTheSearchRoomAsksNobody() async {
        for (kid, tmdb) in [(false, true), (false, false), (true, true)] {
            (ParentalGate.isActive, MetadataService.hasTMDB) = (kid, tmdb)
            for text in Self.links + Self.files + Self.home + Self.capitals {
                let model = await search(text)
                XCTAssertEqual(Sent.words, [], text)
                XCTAssertFalse(model.hasResults, text)
                XCTAssertFalse(model.isStale, text)
                XCTAssertTrue(model.pending.isEmpty, text)
                Sent.clear()
            }
        }
    }

    func testALinkAfterATitleClearsTheRows() async {
        let model = await search("The Matrix")
        XCTAssertTrue(model.hasResults)
        Sent.clear()
        model.query = Self.magnet
        for _ in 0..<400 where model.phase != .settled || model.isStale { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertFalse(model.hasResults)
        XCTAssertEqual(Sent.words, [])
    }

    func testTitlesAreStillSearched() async {
        for text in Self.titles + Self.ordinary + Self.withSigns {
            let model = await search(text)
            XCTAssertTrue(model.hasResults, text)
            XCTAssertEqual(Set(Sent.words), [text], text)
            XCTAssertEqual(Sent.words.count, 4, "\(text): TMDB, Kitsu, the add-on, the channels")
            Sent.clear()
        }
    }

    func testRecentSearches() {
        AppSettings.shared.values["search.recent"] = ["Up", Self.magnet, Self.info, Self.files[0], "Se7en"]
        let model = SearchRoomModel()
        XCTAssertEqual(model.recent, ["Up", "Se7en"])
        XCTAssertEqual(AppSettings.shared.values["search.recent"] as? [String], ["Up", "Se7en"])
        for text in Self.links + Self.files + Self.home + Self.capitals { model.query = text; model.commit() }
        XCTAssertEqual(model.recent, ["Up", "Se7en"])
        model.query = "1917"; model.commit()
        XCTAssertEqual(AppSettings.shared.values["search.recent"] as? [String], ["1917", "Up", "Se7en"])
        // The next profile's own list.
        AppSettings.shared.values["search.recent"] = [Self.info, "Heat"]
        model.profileChanged()
        XCTAssertEqual(model.recent, ["Heat"])
        XCTAssertFalse(model.suggestions.contains(Self.info))
    }

    func testEveryOtherSearch() async {
        let source = MangaSource(id: "s", name: "Source")
        let ways: [(String, (String) async -> Void)] = [
            ("add-ons", { _ = await AddonClient.search(query: $0) }),
            ("Cinemeta", { _ = try? await CinemetaClient.search(.movie, $0) }),
            ("TMDB", { _ = try? await TMDBClient.shared.searchMulti($0) }),
            ("TMDB's people", { _ = try? await TMDBClient.shared.searchPeople($0) }),
            ("Kitsu", { _ = await KitsuClient.search($0) }),
            ("anime", { _ = await AnimeCatalog.search($0) }),
            ("one manga source", { try? await MangaCatalog.search($0, in: source) { _ in } }),
            ("manga", { try? await MangaDirectory.search($0) { _ in } }),
            ("comics", { await Comics.search($0) { _, failed in XCTAssertEqual(failed, []) } }),
            ("MangaUpdates", { _ = await MangaUpdatesClient.search($0) }),
            ("AniList", { _ = try? await AniListAPI.search($0, .manga) }),
            ("books", { _ = try? await BookLibrary.find($0, in: BookSource()) }),
            ("a server's books", { let page = BookServerPage($0); page.search(); await page.state.task?.value }),
            ("a source's novels", { await NovelPage($0).more() }),
            ("media server", { _ = try? await MediaServerStore.search($0, on: MediaServerConnection(), limit: 9) }),
            ("audiobooks", { _ = try? await AudiobookshelfClient().search($0, in: AudioLibrary()) }),
            ("add-on list", { _ = await AddonCatalogIndex.search(query: $0) }),
        ]
        for (name, ask) in ways {
            Sent.clear()
            for text in Self.links + Self.home + (Self.byAddress.contains(name) ? [] : Self.files + Self.capitals) { await ask(text) }
            XCTAssertEqual(Sent.words, [], name)
            Sent.clear()
            await ask("Matrix")
            XCTAssertTrue(Sent.words.contains("Matrix"), name)
            await ask("christopherjones23")
            XCTAssertTrue(Sent.words.contains { $0.contains("christopherjones23") }, name)
        }
    }
}
