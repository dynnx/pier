import Foundation
import XCTest

/// BUG 892: a torrent link, its hash or its name put into a search field went to every add-on and search service, and into the
/// recent searches. Runs the real search functions; `Sent` holds whatever they ask of anybody.
@MainActor
final class PastedLinkTests: XCTestCase {
    static let info = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a"
    static let magnet = "magnet:?xt=urn:btih:\(info)&dn=Some.Film.2024.1080p.WEB-GRP&tr=udp%3A%2F%2Ftracker.example%3A1337"
    static let links = [
        magnet, " \(magnet)\n", magnet.uppercased(), info, info.uppercased(), String(magnet.prefix(30)), String(info.prefix(20)), "c12f e1c0 6bba 254a 9dc9 f519 b335 aa7c 1367 a88a", "https://files.example/Some.Film.torrent", "files.example/Some.Film.torrent?key=1", "MFRGG2LTMVRGG33NNV4XG5DJ", "magnet:",
        "MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U", "abcdefghijklmnopqrstuvwxyzabcdef", "magnet%3A%3Fxt%3Durn%3Abtih%3A\(info)",
        "xt=urn:btih:\(info)", "?dn=Some.Film.2024.1080p.WEB-GRP&tr=udp", "urn:btmh:1220\(info)aabbccddeeff001122334455",
        "https://site.example/torrent/\(info)/some-film", "Some Film \(info)", "play \(magnet)",
    ]
    /// Manga sources find a title by its address.
    static let byAddress: Set = ["comics", "manga", "one manga source", "one manga source's list", "another manga source"]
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
    static let titles = [
        "Up", "1917", "Magnet", "Magnolia", "The Matrix 1999", "2001: A Space Odyssey", "Blade Runner 2049", "Fullmetal Alchemist", "進撃の巨人", "Se7en",
        "Accede", "20000101", "Facade 2", "Supercalifragilisticexpialidocious", "S.W.A.T. 2017", "What's Up, Doc?", "Dead & Buried", "K-19", "Amélie",
    ]

    override func setUp() { super.setUp(); MainActor.assumeIsolated { Sent.words = []; ProfileSpace.current.defaults.removeObject(forKey: "search.recents") } }

    private func settle(_ model: SearchModel, _ text: String) async {
        model.queryChanged(text, immediately: true)
        for _ in 0..<200 where model.phase != .finished { try? await Task.sleep(for: .milliseconds(5)) }
    }

    func testTheSearchPageAsksNobody() async {
        for text in Self.links + Self.files + Self.home + Self.capitals {
            let model = SearchModel()
            await settle(model, text)
            XCTAssertEqual(Sent.words, [], text)
            XCTAssertEqual(model.phase, .finished, text)
            XCTAssertFalse(model.hasResults, text)
            model.retry()
            try? await Task.sleep(for: .milliseconds(20))
            XCTAssertEqual(Sent.words, [], text)
            Sent.words = []
        }
    }

    func testTitlesAreStillSearched() async {
        for text in Self.titles + Self.ordinary + Self.withSigns {
            let model = SearchModel()
            await settle(model, text)
            XCTAssertEqual(Sent.words, [text], text)
            XCTAssertTrue(model.hasResults, text)
            Sent.words = []
        }
    }

    /// One letter after the other: what goes out before it can be told from a title never holds more than nineteen signs of the hash.
    func testWhileTyping() async {
        let model = SearchModel()
        for end in 1...Self.magnet.count { await settleTyped(model, String(Self.magnet.prefix(end))) }
        XCTAssertEqual(Sent.words, ["ma", "mag", "magn", "magne", "magnet"])
        Sent.words = []
        for end in 1...Self.info.count { await settleTyped(model, String(Self.info.prefix(end))) }
        XCTAssertLessThanOrEqual(Sent.words.map(\.count).max() ?? 0, 19)
        // Of a server's address only where it is, never what stands behind it.
        for address in ["192.168.1.5:11470/\(Self.key)", "[fd00::5]:11470/\(Self.key)", "my-mac.local:11470/\(Self.key)", "Nas:11470/\(Self.key)", "nas:80/\(Self.key)", "nas:11470\\\(Self.key)"] {
            Sent.words = []
            for end in 1...address.count { await settleTyped(model, String(address.prefix(end))) }
            XCTAssertFalse(Sent.words.contains { $0.contains("MADE") || $0.contains("/M") || $0.contains("\\M") }, "\(address): \(Sent.words)")
        }
    }
    private func settleTyped(_ model: SearchModel, _ text: String) async { model.queryChanged(text, immediately: true); try? await Task.sleep(for: .milliseconds(8)) }

    func testRecentSearches() {
        let defaults = ProfileSpace.current.defaults
        defaults.set(["Up", Self.magnet, Self.info, Self.files[0], "Se7en"], forKey: "search.recents")
        let model = SearchModel()
        XCTAssertEqual(model.recents, ["Up", "Se7en"])
        XCTAssertEqual(defaults.stringArray(forKey: "search.recents"), ["Up", "Se7en"])
        for text in Self.links + Self.files + Self.home + Self.capitals { model.saveRecent(text) }
        XCTAssertEqual(model.recents, ["Up", "Se7en"])
        model.saveRecent("1917")
        XCTAssertEqual(defaults.stringArray(forKey: "search.recents"), ["1917", "Up", "Se7en"])
    }

    func testEveryOtherSearch() async {
        let source = MangaServer(id: "s", name: "Source")
        let ways: [(String, (String) async -> Void)] = [
            ("add-on", { _ = try? await AddonStore.shared.catalog(AddonStore.shared.searchCatalogs()[0], search: $0) }),
            ("children", { _ = await KidsGate.search($0) }),
            ("comics", { await Comics.search($0) { _ in } }),
            ("manga", { try? await MangaCatalog.search($0) { _ in } }),
            ("AniList", { _ = try? await AniListStore.shared.search($0, .manga) }),
            ("one manga source", { let page = MangaSourcePage($0); page.reload(); await page.done() }),
            ("one manga source's list", { let page = MangaSourcePage($0); page.selectedTag = MangaTag(id: "x"); page.reload(); await page.done() }),
            ("another manga source", { await OtherSource(query: $0, source: source).ask() }),
            ("books", { _ = try? await BookLibrary.find($0, in: BookSource()) }),
            ("media server", { _ = try? await MediaServerClient(provider: .plex).items(in: MediaServerLibrary(), start: 0, search: $0) }),
            ("media server 2", { _ = try? await MediaServerClient(provider: .jellyfin).items(in: MediaServerLibrary(), start: 0, search: $0) }),
            ("audiobooks", { _ = try? await AudiobookshelfClient().search($0, in: AudioLibrary()) }),
            ("community add-ons", { _ = try? await CommunityAddonsAPI.list(page: 1, sort: .stars, search: $0, category: nil, includeAdult: false) }),
            ("video site", { _ = try? await ForeignSiteRunner().search($0) }),
            ("channels", { _ = try? await ForeignSiteRunner().channels($0) }),
            ("sports", { _ = try? await SportsESPNClient().search($0) }),
        ]
        for (name, ask) in ways {
            Sent.words = []
            for text in Self.links + Self.home + (Self.byAddress.contains(name) ? [] : Self.files + Self.capitals) { await ask(text) }
            XCTAssertEqual(Sent.words, [], name)
            Sent.words = []
            await ask("Matrix")
            XCTAssertTrue(Sent.words.contains { $0.contains("Matrix") }, name)
            await ask("christopherjones23")
            XCTAssertTrue(Sent.words.contains { $0.contains("christopherjones23") }, name)
        }
    }
}

// MARK: - What the real code asks of the rest of the app

@MainActor enum Sent { static var words: [String] = [] }
@MainActor private func send(_ words: String) { Sent.words.append(words) }

struct CatalogDef { var type = "movie", id = "top" }
struct Manifest { var id = "org.example", name = "Example" }
struct Addon { var manifest = Manifest() }
struct CatalogRef { var addon = Addon(), catalog = CatalogDef(); var id: String { addon.manifest.id }; var title: String { "Films" } }
struct MetaItem: Identifiable, Equatable { var id: String, name: String, type = "movie", poster: String? = "p"; var isMovie: Bool { true } }
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
extension Error { var plainWords: String { "Failed" } }

struct ProfileSpace {
    @MainActor static let current = ProfileSpace()
    let defaults = UserDefaults(suiteName: "pier.mac-tests.\(ProcessInfo.processInfo.processIdentifier).links")!
}
@MainActor final class AddonStore: AddonCatalogs {
    static let shared = AddonStore()
    func cinemetaCatalog(type: String) async throws -> [MetaItem] { [] }
}
@MainActor enum AddonClient {
    static func catalog(_ addon: Addon, type: String, id: String, extra: [(String, String)]) async throws -> [MetaItem] {
        for pair in extra { send(pair.1) }
        return [MetaItem(id: "tt1", name: "A film")]
    }
}
@MainActor class AddonCatalogs {
    /// Nobody here is a child.
    static func isLocked(_ addon: Addon) -> Bool { false }
    var catalogCache: [String: (at: Date, items: [MetaItem])] = [:]
    func searchCatalogs() -> [CatalogRef] { [CatalogRef()] }
}

@MainActor enum TMDB {
    static let key = "k", isEnabled = false
    static func list(_ path: String) async -> [MetaItem] { [] }
    static func get(_ path: String, _ query: [String: String], key: String) async throws -> [String: Any] { query.values.forEach(send); return [:] }
    static func item(from: [String: Any], fallbackType: String) -> MetaItem? { nil }
}
@MainActor enum KidsGate { static let age = 7; static func allowed(_ hits: [MetaItem], age: Int, key: String) async -> [MetaItem] { hits } }

struct MangaServer { var id: String, name: String }
struct MangaSummary: Identifiable, Sendable { var id = "m" }
struct MangaItem {}
struct MangaTag { var id: String }
actor MangaHits { var items: [MangaSummary] = []; func add(_ more: [MangaSummary]) { items += more } }
protocol MangaSourceClient: Sendable {}
protocol OwnServerFiles {}
enum SuwayomiKind { case popular, search }
extension MangaSourceClient {
    func searchEverySource(_ query: String, onChunk: @escaping @Sendable ([MangaSummary]) async -> Void) async throws { await send(query) }
    func browse(_ id: String, _ kind: SuwayomiKind, offset: Int, query: String) async throws -> [MangaSummary] { await send(query); return [] }
    func categoryManga(_ id: String, query: String) async throws -> [MangaSummary] { await send(query); return [] }
    func mergedPopular(refresh: Bool) async throws -> [MangaSummary] { [] }
}
struct MangaDexClient: MangaSourceClient {}
struct FreeComicsSource: MangaSourceClient {}
struct ForeignMangaClient: MangaSourceClient {}
@MainActor final class MangaStore {
    static let shared = MangaStore()
    let comicSources = [MangaServer(id: "c", name: "Comics")], mangaSources = [MangaServer(id: "m", name: "Manga")]
    func client(for id: String) -> (any MangaSourceClient)? { MangaDexClient() }
}
@MainActor enum Comics { final class Found { var hits: [String: [MangaSummary]] = [:] } }
@MainActor enum MangaCatalog {
    final class Found {
        var page: AniListStore.MangaPage?, failure: Error?, hits: [String: [MangaSummary]] = [:]
        let items: [MangaItem] = []
        init(_ text: String) {}
    }
}
struct AniListEntry { enum Kind { case manga } }
@MainActor final class AniListStore {
    static let shared = AniListStore()
    struct MangaPage {}
    func mangaPage(search: String, page: Int) async throws -> MangaPage { send(search); return MangaPage() }
    func page(_ args: String, _ kind: AniListEntry.Kind, _ variables: [String: Any], _ types: String) async throws -> [AniListEntry] { send(variables["q"] as! String); return [] }
}
@MainActor final class MangaSourcePage {
    var task: Task<Void, Never>?, generation = 0, items: [MangaSummary] = [], isLoading = false, isLoadingMore = false, error: String?, canPage = false
    var selectedTag: MangaTag?
    let client: (any MangaSourceClient)? = MangaDexClient(), trimmedQuery: String
    init(_ query: String) { trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines) }
    func done() async { await task?.value; XCTAssertFalse(isLoading, trimmedQuery); XCTAssertNil(error, trimmedQuery) }
}
/// A struct like the real row, with its state beside it.
@MainActor struct OtherSource {
    final class State { var status: String?, items: [MangaSummary] = [] }
    let query: String, source: MangaServer, state = State()
    var status: String? { get { state.status } nonmutating set { state.status = newValue } }
    var items: [MangaSummary] { get { state.items } nonmutating set { state.items = newValue } }
}

struct NovelSummary {}
struct BookItem {}
enum BookToRead { case novel(NovelSummary), book(BookItem) }
@MainActor struct BookSource {
    struct Novels { func search(_ query: String, page: Int) async throws -> [NovelSummary] { await send(query); return [] } }
    var id = "b", novels: Novels? = Novels()
    static func debugFail(_ id: String) throws {}
}
@MainActor final class OwnServerStore {
    struct Books { func searchBooks(_ query: String) async throws -> [BookItem] { [] } }
    static let shared = OwnServerStore()
    func books(_ id: String) -> Books? { nil }
}
@MainActor final class BookLibrary {}

typealias JSON = [String: Any]
struct MediaServerItem {}
struct MediaServerLibrary { enum Kind { case movie, series }; var id = "1", kind = Kind.movie }
@MainActor struct MediaServerClient {
    enum Provider { case plex, jellyfin, emby }
    let provider: Provider
    var userId = "u"
    static let pageSize = 50, listFields = ""
    static func enc(_ s: String) -> String { s }
    static func int(_ v: Any?) -> Int? { v as? Int }
    static func queryString(_ q: [(String, String)]) -> String { q.map { "\($0.0)=\($0.1)" }.joined(separator: "&") }
    func object(_ path: String, extraHeaders: [String: String] = [:]) async throws -> JSON { send(path); return [:] }
    func plexItem(_ j: JSON) -> MediaServerItem? { nil }
    func jellyfinItem(_ j: JSON) -> MediaServerItem? { nil }
}

typealias JSONObject = [String: Any]
enum J { static func object(_ v: Any?) -> JSONObject { v as? JSONObject ?? [:] }; static func list(_ v: Any?) -> [JSONObject] { v as? [JSONObject] ?? [] } }
struct AudioLibrary { var id = "a" }
struct AudioTitle {}
@MainActor struct AudiobookshelfClient {
    func json(_ path: String, _ query: [(String, String)]) async throws -> Any { query.forEach { send($0.1) }; return JSONObject() }
    func title(_ o: JSONObject) -> AudioTitle? { nil }
}

enum HTTPError: Error { case badURL }
struct StremioCommunityAddon: Decodable {}
@MainActor enum CommunityAddonsAPI {
    enum Sort: String { case stars }
    struct Page { var addons: [StremioCommunityAddon], hasNextPage: Bool }
    struct Pagination: Decodable { var hasNextPage: Bool? }
    struct ListResponse: Decodable { var addons: [StremioCommunityAddon] = []; var pagination: Pagination? }
    static let base = "https://list.example"
}
@MainActor enum HTTP { static func json<T>(_ type: T.Type, _ url: URL, timeout: Double) async throws -> T { send(url.absoluteString); throw HTTPError.badURL } }

struct ForeignJSON { var text: String; static func string(_ text: String) -> ForeignJSON { ForeignJSON(text: text) } }
struct ForeignSitePage { init() {}; init(_ json: ForeignJSON?) {} }
@MainActor struct ForeignSiteRunner { func ask(_ method: String, _ question: [String: ForeignJSON]) async throws -> ForeignJSON { question.values.forEach { send($0.text) }; return .string("") } }

struct SportsSearchResults {}
struct SportsJSON {}
enum SportsProfileParser { static func search(_ data: SportsJSON) -> SportsSearchResults { SportsSearchResults() } }
@MainActor struct SportsESPNClient { func json(_ url: String) async throws -> SportsJSON { send(url); return SportsJSON() } }
