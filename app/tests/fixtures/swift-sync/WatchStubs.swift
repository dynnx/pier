import Foundation
// Stand-ins for the app around the real sync lines, the real merge and the real library changes.
enum MediaType { case movie, series, anime }
struct MediaItem: Hashable { var id: String; var type: MediaType; var title: String; var poster: URL? }
enum StremioLibraryIDs { static func isAnime(_ id: String) -> Bool { false } }
struct StremioResumePoint { var position: Double, duration: Double, at: Double }
struct ContinueWatchingEntry { var item: MediaItem; var episodeID: String?; var position: Double; var duration: Double; var lastWatched: Date?; var isUpNext = false }
enum StremioDate {
  static func string(_ d: Date = Date()) -> String { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.string(from: d) }
  static func parse(_ t: String?) -> Date? { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return t.flatMap(f.date(from:)) }
}
struct State { var videoID: String?; var timeWatched: Int64 = 0, timeOffset: Int64 = 0, duration: Int64 = 0; var flaggedWatched = 0; var lastWatched: String?; var lastWatchedDate: Date? { StremioDate.parse(lastWatched) }
  var ratio: Double? { duration > 0 ? Double(timeOffset) / Double(duration) : nil } }
struct Record { var id: String; var name: String; var state = State(); var removed = true, temp = true; var mtime = ""; var created: Date?; var poster: String?; var isBookmarked: Bool { !removed && !temp }; var modified: Date? { StremioDate.parse(mtime) }
  var mediaItem: MediaItem { MediaItem(id: id, type: .series, title: name, poster: nil) } }
struct Mirror { var items: [String: Record] = [:]; var dismissed: [String: Double] = [:]; var resume: [String: StremioResumePoint] = [:]; var declined: [String: Double]?; var unticked: [String: Double]?; var isAnother: Bool?; var gone: [String: Double]?; var takenOff: Set<String>?
  var chosen: [String: Double]?; var lent: Set<String>?; var watched: [String: Set<String>] = [:]
  struct PlayedLimit { var ratio: Double, at: String }
  var played: [String: PlayedLimit]?
  func playedLimit(_ record: Record) -> Double { played?[record.id].flatMap { $0.at == record.state.lastWatched ? $0.ratio : nil } ?? 0.9 } }
struct Flags: OptionSet { let rawValue: Int; static let state = Flags(rawValue: 1), membership = Flags(rawValue: 2) }
@MainActor final class LibraryStore {
  static var shared = LibraryStore(); nonisolated static let upNextWindow: TimeInterval = 45 * 86400
  var mirror = Mirror(); var pushed: [Record] = []; var isLost = false, isWaitingForAccount = false; var missed: Set<String> = []; var file = "stremio-library.json"
  /// Who changed something, as in the real library.
  enum Source { case viewer, device, app }
  // One person alone uses the account in these cases: nothing here is somebody else's.
  var lent: Set<String> { [] }; var lentPlaces: Set<String> { [] }
  var toldPlaces: [ContinueWatchingEntry] { own.continueWatching }
  func isTheirs(_ ids: some Sequence<String>) {}
  func keepOwnPlace(_ id: String, video: String, position: Double, duration: Double, next: Bool, at: Double) { fatalError("nobody shares this account") }
  func dropOwnPlace(_ id: String, video: String?, at: Double) { fatalError("nobody shares this account") }
  func scheduleSave() {}
  struct Own { var watchlist: [MediaItem]; var continueWatching: [ContinueWatchingEntry] }
  var shown: Mirror { mirror }
  var own: Own { Own(watchlist: mirror.items.values.filter(\.isBookmarked).map(\.mediaItem), continueWatching: mirror.items.values.compactMap { r in
    guard r.state.timeOffset > 0, mirror.dismissed[r.id] == nil else { return nil }
    return ContinueWatchingEntry(item: r.mediaItem, episodeID: r.state.videoID, position: Double(r.state.timeOffset) / 1000, duration: Double(r.state.duration) / 1000, lastWatched: r.state.lastWatchedDate) }.sorted { ($0.lastWatched ?? .distantPast) > ($1.lastWatched ?? .distantPast) }) }
  func ownRecord(for i: MediaItem) -> Record? { mirror.items[i.id] }
  func record(for i: MediaItem) -> Record? { mirror.items[i.id] }
  func newRecord(for i: MediaItem, removed: Bool, temp: Bool, now: String) -> Record { Record(id: i.id, name: i.title, removed: removed, temp: temp, mtime: now) }
  func recordID(for i: MediaItem) -> String { i.id }
  func trimResume() {}; func changed(_ id: String) {}
  func commit(_ r: Record, flags: Flags, delay: Double, by source: Source = .viewer, isPlay: Bool = false) { mirror.items[r.id] = r; pushed.append(r) }
}
struct Playing { var item: MediaItem? }
@MainActor final class PlayerPresenter { static let shared = PlayerPresenter(); var current: Playing? }
@MainActor final class StremioAccount { static let shared = StremioAccount(); let isShared = false }
@MainActor final class AppSettings { static let shared = AppSettings(); func profileFile(_ name: String) -> String { name } }
