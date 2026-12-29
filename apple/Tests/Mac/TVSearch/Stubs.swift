import Foundation

// What the real code asks of the rest of the app. Everything that would go out ends in `Sent`.

enum Sent {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var held: [String] = []
    static var words: [String] { lock.withLock { held } }
    static func add(_ words: String) { lock.withLock { held.append(words) } }
    static func clear() { lock.withLock { held = [] } }
}

enum MediaType { case movie, series, tv }
struct MediaItem: Identifiable, Sendable {
    var id: String, title: String, type = MediaType.movie, year: Int? = nil, poster: String? = "p"
    var imdbID: String? = nil, tmdbID: Int? = nil, kitsuID: Int? = nil, malID: Int? = nil
}
struct Credit: Sendable { var name = "", photo: String? = nil }
struct IPTVChannel: Sendable { var url: String }
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
extension Error { var plainMessage: String { "Failed" } }
struct Gone: Error {}
enum JSONValue { case string(String), number(Double) }

struct SettingKey<Value> { var name: String, fallback: Value; init(_ name: String, default fallback: Value) { (self.name, self.fallback) = (name, fallback) } }
extension SettingKey where Value == [String] { static let hiddenRooms = SettingKey("rooms", default: []) }
extension SettingKey where Value == Bool { static let showAdult = SettingKey("adult", default: false) }
final class AppSettings: @unchecked Sendable {
    static let shared = AppSettings()
    var values: [String: Any] = [:]
    let activeProfileID = "me"
    subscript<Value>(_ key: SettingKey<Value>) -> Value { get { values[key.name] as? Value ?? key.fallback } set { values[key.name] = newValue } }
}
@MainActor enum ParentalGate {
    static var isActive = false
    nonisolated static let includeAdult = false
    static func suited(_ items: [MediaItem]) -> [MediaItem] { items }
}
@MainActor enum MetadataService { static var hasTMDB = true }
enum RoomID: String { case anime, live }
@MainActor final class IPTVStore {
    static let shared = IPTVStore()
    let hasPlaylists = true
    func start() {}
    func search(_ text: String, limit: Int) async -> [IPTVChannel] { Sent.add(text); return [IPTVChannel(url: text)] }
}
enum KidsCatalog {
    static let rails: [Int] = []
    static func page(_ rail: Int, page: Int) async throws -> [MediaItem] { [] }
    static func cinemetaRail(genre: String) async -> [MediaItem]? { nil }
}

/// The network side of the search room, handing on to the guarded functions as the app does.
enum SearchSources {
    static let minimumLength = 2, channelLimit = 5
    static func withDeadline<T: Sendable>(_ seconds: Double = 1, fallback: T, _ work: @escaping @Sendable () async -> T) async -> T { await work() }
    static func tmdb(_ text: String, kidSafe: Bool) async throws -> SearchTitleAnswer { Sent.add(text); return SearchTitleAnswer(movies: [MediaItem(id: "1", title: text)]) }
    static func cinemeta(_ text: String, kidSafe: Bool) async -> SearchTitleAnswer { Sent.add(text); return SearchTitleAnswer(movies: [MediaItem(id: "1", title: text)]) }
    static func anime(_ text: String) async -> [MediaItem] { Sent.add(text); return [] }
    static func topResults(query: String, movies: [MediaItem], shows: [MediaItem], anime: [MediaItem], popularity: [String: Double]) -> [MediaItem] { [] }
    static func queryNamesPerson(_ query: String, people: [Credit], topTitle: MediaItem?) -> Bool { false }
}

struct AddonHints: Sendable { var adult: Bool? }
struct AddonExtra: Sendable { var name = "search", isRequired: Bool? = nil, options: [String]? = nil }
struct AddonCatalog: Sendable { var type = "movie", id = "top", extra: [AddonExtra]? = [AddonExtra()] }
struct AddonManifest: Sendable { var id = "org.example", behaviorHints: AddonHints?, catalogs: [AddonCatalog]? = [AddonCatalog()] }
struct InstalledAddon: Sendable { var manifest = AddonManifest() }
struct AddonSearchGroup: Sendable { var addon: InstalledAddon, catalog: AddonCatalog, items: [MediaItem]; var id: String { "g" }; var title: String { "Films" } }
enum StremioAddonMatch { static func isSearchable(_ catalog: AddonCatalog) -> Bool { true } }
@MainActor final class AddonStore { static let shared = AddonStore(); let enabledAddons = [InstalledAddon()] }
enum AddonClient {
    static let searchCatalogLimit = 24, searchResultsPerCatalog = 20, searchResultsAggregated = 100
    static func requiredExtrasIgnoringSearch(_ catalog: AddonCatalog) -> [String: String] { [:] }
    static func catalog(addon: InstalledAddon, type: String, id: String, extra: [String: String]) async throws -> [MediaItem] { extra.values.forEach(Sent.add); return [] }
}
struct AddonIndexPage { var entries: [Int], page: Int, total: Int, hasNextPage: Bool }
enum AddonCatalogIndex {
    enum Sort { case stars }
    static func list(sort: Sort, category: String?, search: String, page: Int, showAdult: Bool?) async -> AddonIndexPage { Sent.add(search); return AddonIndexPage(entries: [], page: 1, total: 0, hasNextPage: false) }
}
enum CinemetaClient {
    enum List { case top }
    static let genres: [String] = []
    static func top(_ type: MediaType) async throws -> [MediaItem] { [] }
    static func catalog(_ type: MediaType, _ list: List, search: String) async throws -> [MediaItem] { Sent.add(search); return [] }
}

struct TMDBSearchResults { var titles: [MediaItem], people: [Credit], page: Int, totalPages: Int }
struct TMDBPaged<T> { var items: [T], page: Int, totalPages: Int, totalResults: Int; static var empty: Self { Self(items: [], page: 1, totalPages: 0, totalResults: 0) } }
struct TMDBRawTitle { var mediaType: String?, popularity: Double? }
struct TMDBRawPage<T> { var results: [T]?, page: Int?, totalPages: Int?, totalResults: Int? }
struct TMDBClient {
    enum Window { case day }; enum Kinds { case all }; enum TTL { static let search = 1.0 }
    static let shared = TMDBClient()
    let listLanguage: String? = nil
    func trending(_ kinds: Kinds, window: Window) async throws -> TMDBPaged<MediaItem> { .empty }
    func searchParams(_ query: String, page: Int) -> [String: String] { ["query": query] }
    func get<T>(_ path: String, _ params: [String: String], ttl: Double) async throws -> TMDBRawPage<T> { params.values.forEach(Sent.add); return TMDBRawPage() }
    static func kind(of row: TMDBRawTitle) -> MediaType? { nil }
    func mediaItem(_ row: TMDBRawTitle, kind: MediaType, language: String?) -> MediaItem { MediaItem(id: "1", title: "") }
    func credit(_ row: TMDBRawTitle) -> Credit { Credit() }
}
struct KitsuAnime { var mediaItem: MediaItem { MediaItem(id: "k", title: "") } }
enum KitsuClient { static func list(_ path: String, _ query: [(String, String)]) async -> [KitsuAnime] { Sent.add(query[0].1); return [] } }
enum JikanClient { static func search(_ text: String, limit: Int) async throws -> [MediaItem] { Sent.add(text); return [] } }
enum AnimeCatalog {}

struct MangaSource: Sendable { enum Side { case manga, comics }; var id: String, name: String }
struct MangaSummary: Sendable {}
struct MangaItem: Sendable {}
enum MangaError: Error { case sourceGone }
struct MangaProvider { func searchAll(_ query: String, languages: [String], adult: Bool, onChunk: @escaping @Sendable ([MangaSummary]) async -> Void) async throws { Sent.add(query) } }
enum MangaCatalog {
    static let languages: [String] = [], adult = false
    static func provider(id: String) -> MangaProvider? { MangaProvider() }
}
actor MangaChunkCollector { var items: [MangaSummary] = []; func add(_ more: [MangaSummary]) { items += more } }
@MainActor enum MangaDirectory {
    final class Found {
        var page: Int?, failure: Error?, hits: [String: [MangaSummary]] = [:]
        let sources = [MangaSource(id: "m", name: "Manga")], items: [MangaItem] = []
        init(_ text: String) {}
    }
}
enum Comics {
    @MainActor final class Found { var items: [MangaItem] = [], failed: [String] = []; func add(_ chunk: [MangaSummary], from source: MangaSource) -> Bool { true } }
    static func sources(_ side: MangaSource.Side) -> [MangaSource] { [MangaSource(id: "c", name: "Comics")] }
}
enum MangaUpdatesClient {
    struct Info { var isNovel = false }
    struct Hit { struct Record { var info: Info? }; var record: Record? }
    struct SearchBody { var search: String?; var perpage: Int }
    static func search(_ body: SearchBody) async throws -> [Hit] { body.search.map(Sent.add); return [] }
}
struct AniListEntry { enum Kind: String { case manga = "MANGA" }; var format = "" }
struct Answer { subscript(_ key: String) -> Answer? { nil }; var array: [Answer]? { nil } }
enum AniListAPI {
    static let mediaFields = ""
    static func read(_ query: String, _ values: [String: JSONValue]) async throws -> Answer { for case .string(let text) in values.values { Sent.add(text) }; return Answer() }
    static func entry(_ answer: Answer, _ kind: AniListEntry.Kind) -> AniListEntry? { nil }
    static func mangaPage(search: String, page: Int) async throws -> Int { Sent.add(search); return 1 }
}

struct NovelSummary { var id = "n" }
struct BookItem { var isComic = false }
enum BookToRead { case novel(NovelSummary), book(BookItem) }
struct Novels {
    func search(_ query: String, page: Int) async throws -> [NovelSummary] { Sent.add(query); return [] }
    func popular(page: Int) async throws -> [NovelSummary] { [] }
}
struct BookSource { var id = "b", novels: Novels? = Novels(); static func debugFail(_ id: String) throws {} }
struct BookShelf { func searchBooks(_ query: String) async throws -> [BookItem] { Sent.add(query); return [] } }
enum OwnServers { static func books(_ id: String) -> BookShelf? { BookShelf() } }
enum BookLibrary {}
/// A struct like the real page, with its state beside it.
@MainActor struct BookServerPage {
    struct Server { let id = "s" }
    final class Opening { var task: Task<Void, Never>?; func run(_ work: @escaping @MainActor () async throws -> Void) { task = Task { try? await work() } } }
    final class Found { var books: [BookItem]? }
    let query: String, server = Server(), state = Opening(), found = Found()
    var results: [BookItem]? { get { found.books } nonmutating set { found.books = newValue } }
    init(_ query: String) { self.query = query }
}
@MainActor final class NovelPage {
    let searched: String, source = Novels()
    var isLoading = false, hasMore = true, page = 0, novels: [NovelSummary] = [], problem: String?
    init(_ query: String) { searched = query }
}

struct MediaServerConnection {}
struct MediaServerEntry { static func suited(_ found: [MediaServerEntry]) -> [MediaServerEntry] { found } }
enum MediaServerStore {
    struct Client { func search(_ text: String, limit: Int) async throws -> [MediaServerEntry] { Sent.add(text); return [] } }
    static func client(for connection: MediaServerConnection) async throws -> Client { Client() }
}
struct AudioLibrary { var id = "a" }
struct AudioItem {}
enum OwnServerHTTP { static func encode(_ s: String) -> String { s } }
enum J { static func list(_ v: Any?) -> [[String: Any]] { [] }; static func object(_ v: Any?) -> [String: Any] { [:] } }
struct AudiobookshelfClient {
    func json(_ path: String, _ query: [(String, String)]) async throws -> [String: Any] { Sent.add(query[0].1); return [:] }
    func item(_ o: [String: Any]) -> AudioItem? { nil }
}
