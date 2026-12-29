import Foundation

// Stand-ins for the app around the real add-on list: settings kept in memory, and a pretend Stremio.
struct DebridStop: Hashable {}
struct OwnTune: Hashable {}

struct SettingKey<Value: Codable> {
  enum Scope { case global, profile }
  let name: String
  let defaultValue: Value
  let scope: Scope
  init(_ name: String, default defaultValue: Value, scope: Scope = .profile) { self.name = name; self.defaultValue = defaultValue; self.scope = scope }
}

extension SettingKey where Value == Bool { static let showAdult = SettingKey("adult", default: false) }
extension SettingKey where Value == String {
  static let region = SettingKey("region", default: "US")
  static let metadataLanguage = SettingKey("language", default: "en")
}

extension Notification.Name {
  static let harborProfileChanged = Notification.Name("harbor.profileChanged")
  static let harborSourcesChanged = Notification.Name("harbor.sourcesChanged")
}

final class AppSettings: @unchecked Sendable {
  static let shared = AppSettings()
  struct Profile { let id: String }
  private(set) var profiles = [Profile(id: "one")]
  private(set) var activeProfileID = "one"
  private var kept: [String: Any] = [:]
  subscript<V: Codable>(key: SettingKey<V>) -> V {
    get { kept[place(key)] as? V ?? key.defaultValue }
    set { kept[place(key)] = newValue }
  }
  func value<V: Codable>(_ key: SettingKey<V>, of id: String) -> V { kept[place(key, id)] as? V ?? key.defaultValue }
  private func place<V>(_ key: SettingKey<V>, _ id: String? = nil) -> String { key.scope == .global ? key.name : "\(id ?? activeProfileID).\(key.name)" }
  func profileFile(_ name: String) -> String { "\(activeProfileID)-\(name)" }
  func switchProfile(to id: String) {
    activeProfileID = id
    if !profiles.contains(where: { $0.id == id }) { profiles.append(Profile(id: id)) }
    NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
  }
}

final class DiskCache: @unchecked Sendable {
  static let data = DiskCache()
  private var kept: [String: Any] = [:]
  func load<T>(_ type: T.Type, _ key: String) -> T? { kept[key] as? T }
  func save<T>(_ key: String, _ value: T) { kept[key] = value }
}

enum PlainError { static func answer(_ who: String, _ status: Int) -> String { "\(who) \(status)" } }

/// Stremio's list per sign-in, exactly as it was written, and every add-on's own page.
@MainActor final class Service {
  static let shared = Service()
  var lists: [String: [JSONValue]] = [:]
  var writes = 0
  /// Runs once, after a list was read and before the app hears of it.
  var afterRead: (() async -> Void)?
  /// Runs once, while an add-on's page is loading.
  var duringPage: (() -> Void)?
  var answersEmpty = false
  /// Says that a list wasn't saved.
  var refuses = false
  /// The next answer to every read of a list, as it is.
  var says: JSONValue?
  /// Pages of the same add-on with other settings: address to id.
  var ids: [String: String] = [:]
  /// Every read takes a moment, so that two changes can meet.
  var isSlow = false

  func answer(_ method: String, _ body: JSONValue) async -> JSONValue {
    let key = body["authKey"]?.string ?? ""
    switch method {
    case "addonCollectionGet":
      if let says { return says }
      let list = answersEmpty ? [] : lists[key] ?? []
      let then = afterRead
      afterRead = nil
      await then?()
      if isSlow { try? await Task.sleep(for: .milliseconds(60)) }
      return .object(["result": .object(["addons": .array(list)])])
    case "addonCollectionSet":
      if refuses { return .object(["result": .object(["success": .bool(false)])]) }
      writes += 1
      lists[key] = body["addons"]?.array ?? []
      return .object(["result": .object(["success": .bool(true)])])
    default:
      return .object(["result": .object(["_id": .string(key), "email": .string("\(key)@example.org")])])
    }
  }

  func page(_ url: String) -> JSONValue {
    let then = duringPage
    duringPage = nil
    then?()
    return .object(["id": .string(ids[url] ?? url), "name": .string("Made up"), "types": .array([.string("movie")]), "resources": .array([.string("stream")])])
  }
}

enum HTTP {
  enum Failure: Error { case status(Int); var statusCode: Int? { if case .status(let code) = self { return code }; return nil } }
  static func data(_ url: String, headers: [String: String] = [:], timeout: TimeInterval? = nil) async throws -> Data {
    try JSONEncoder().encode(await Service.shared.page(url))
  }
  static func send(_ url: String, json: JSONValue, timeout: TimeInterval? = nil) async throws -> Data {
    try JSONEncoder().encode(await Service.shared.answer(url.split(separator: "/").last.map(String.init) ?? "", json))
  }
}

/// These tests are about the account, not about children: a grown-up's profile, and nothing is marked 18+.
@MainActor enum ParentalGate {
  static let isActive = false
  static let includeAdult = false
}

enum AddonCatalogIndex {
  static func isAdult(_ addon: InstalledAddon) -> Bool { false }
}

/// No other device is linked, and the library is not looked at here.
@MainActor final class RemoteSync {
  static let shared = RemoteSync()
  func signedOut(_ key: String) -> Bool { false }
}

@MainActor final class LibraryStore {
  static let shared = LibraryStore()
  func accountAnswered(before: StremioUser, now: StremioUser) {}
}
