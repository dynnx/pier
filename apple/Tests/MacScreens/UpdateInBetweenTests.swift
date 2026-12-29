import Foundation
import XCTest

/// An extension removed, switched or set up while its update downloads stays that way, on the iPhone and the Apple TV (BUG 802).
@MainActor
final class UpdateInBetweenTests: XCTestCase {
    private let old = manifest("1.0")
    override func setUp() async throws {
        Net.during = nil
        (Files.written, MangaStore.shared.activeServerId) = ([], nil)
        AppSettings.shared.activeProfileID = "one"
    }

    /// One app's kind of extension: puts version 1.0 there, changes it, updates it or adds it, and says what is there.
    private struct Kind {
        let name: String
        let start: (Bool) -> Void
        let remove, change, other: () -> Void
        let update, add: () async throws -> Void
        let now: () -> (version: String, value: String?, isOn: Bool)?
    }
    private var kinds: [Kind] {
        let store = MangaExtensionStore(), foreign = ForeignAddons.shared, entry = ForeignEntry(key: "abc", version: "1.0"), old = old
        return [
            Kind(name: "iPhone manga", start: { store.installed = $0 ? [.init(manifest: old, source: "old", values: ["a": "1"])] : [] },
                 remove: { store.installed = [] }, change: { store.installed[0].values = ["a": "2"]; store.installed[0].isEnabled = false },
                 other: { store.installed[0].manifest.version = "3.0" },
                 update: { try await store.install(old, updating: store.installed.first ?? .init(manifest: old, source: "old")) }, add: { try await store.install(old) },
                 now: { store.installed.first.map { ($0.manifest.version, $0.values["a"], $0.isEnabled) } }),
            Kind(name: "iPhone other apps", start: { foreign.installed = $0 ? [.init(entry: entry, values: ["a": "1"])] : [] },
                 remove: { foreign.installed = [] }, change: { foreign.installed[0].values = ["a": "2"]; foreign.installed[0].isOn = false },
                 other: { foreign.installed[0].entry.version = "3.0" }, update: { try await foreign.update("abc") }, add: { try await foreign.add(entry, from: nil) },
                 now: { foreign.installed.first.map { ($0.entry.version, $0.values["a"], $0.isOn) } }),
            Kind(name: "TV manga", start: { TVManga.installed = $0 ? [.init(manifest: old, values: ["a": "1"])] : [] },
                 remove: { TVManga.installed = [] }, change: { TVManga.installed[0].values = ["a": "2"]; TVManga.installed[0].isEnabled = false },
                 other: { TVManga.installed[0].manifest.version = "3.0" },
                 update: { try await TVManga.install(old, updating: TVManga.installed.first ?? .init(manifest: old)) }, add: { try await TVManga.install(old) },
                 now: { TVManga.installed.first.map { ($0.manifest.version, $0.values["a"], $0.isEnabled) } }),
            Kind(name: "TV other apps", start: { TVForeign.installed = $0 ? [.init(entry: entry, values: ["a": "1"])] : [] },
                 remove: { TVForeign.installed = [] }, change: { TVForeign.installed[0].values = ["a": "2"]; TVForeign.installed[0].isOn = false },
                 other: { TVForeign.installed[0].entry.version = "3.0" }, update: { try await TVForeign.update("abc") }, add: { try await TVForeign.add(entry, from: nil) },
                 now: { TVForeign.installed.first.map { ($0.entry.version, $0.values["a"], $0.isOn) } }),
        ]
    }

    func testAnUndisturbedUpdateAndAFirstInstallAreAsBefore() async throws {
        for k in kinds {
            k.start(true)
            try await k.update()
            XCTAssertEqual(k.now()?.version, "2.0", k.name); XCTAssertEqual(k.now()?.value, "1", k.name); XCTAssertEqual(k.now()?.isOn, true, k.name)
            k.start(false)
            try await k.add()
            XCTAssertEqual(k.now()?.version, "2.0", k.name); XCTAssertNil(k.now()?.value ?? nil, k.name)
        }
        XCTAssertEqual(MangaStore.shared.activeServerId, "sx:abc", "a new source is opened")
    }

    /// At the first and at the last wait of each update.
    func testRemovedMeanwhileStaysRemoved() async throws {
        for k in kinds { for step in [Net.Step.look, .code, .trial] {
            k.start(true); Files.written = []; Net.at(step, k.remove)
            try await k.update()
            XCTAssertNil(k.now(), "\(k.name) \(step)"); XCTAssertEqual(Files.written, [], "\(k.name) \(step): no code is left behind")
        } }
        XCTAssertNil(MangaStore.shared.activeServerId)
    }

    func testChangesMadeMeanwhileStay() async throws {
        for k in kinds { for step in [Net.Step.look, .code, .trial] {
            k.start(true); Net.at(step, k.change)
            try await k.update()
            XCTAssertEqual(k.now()?.version, "2.0", "\(k.name) \(step)"); XCTAssertEqual(k.now()?.value, "2", "\(k.name) \(step)"); XCTAssertEqual(k.now()?.isOn, false, "\(k.name) \(step)")
        } }
    }

    func testAnotherVersionMeanwhileStays() async throws {
        for k in kinds {
            k.start(true); Net.at(.trial, k.other)
            try await k.update()
            XCTAssertEqual(k.now()?.version, "3.0", k.name)
        }
    }

    /// An extension that had gone before its update began, as the row on screen still showed it.
    func testAnUpdateOfARemovedOneAddsNothing() async throws {
        for k in kinds { k.start(false); try await k.update(); XCTAssertNil(k.now(), k.name) }
    }
}

// MARK: What the functions ask of the rest of Pier

func manifest(_ version: String) -> MangaExtensionManifest {
    try! JSONDecoder().decode(MangaExtensionManifest.self, from: Data(#"{"id":"abc","name":"Abc","version":"\#(version)","type":"manga-provider","language":"javascript","manifestURI":"list","payloadURI":"code"}"#.utf8))
}
/// The answers, and what a person does while one is on its way: while the list is read, the code downloads, or it is tried out.
@MainActor enum Net {
    enum Step { case look, code, trial }
    static var during: (Step, () -> Void)?
    static func at(_ step: Step, _ act: @escaping () -> Void) { during = (step, act) }
    static func pass(_ step: Step) async {
        await Task.yield()
        if let d = during, d.0 == step { during = nil; d.1() }
    }
    static func download(_ address: String) async -> Data {
        await pass(address == "list" ? .look : .code)
        return address == "list" ? try! JSONEncoder().encode(manifest("2.0")) : Data("code".utf8)
    }
}
@MainActor enum Files { static var written: [String] = [] }
enum MangaFormat { static func languageName(_ code: String) -> String? { code } }

extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
@MainActor final class MangaStore { static let shared = MangaStore(); var activeServerId: String? }

@MainActor final class MangaExtensionStore {
    nonisolated static let prefix = "sx:"
    struct Failure: Error { var message: String }
    var installed: [Installed] = []
    static func download(_ address: String) async throws -> Data { await Net.download(address) }
    nonisolated static func manifest(_ raw: [String: Any]) -> MangaExtensionManifest? { (try? JSONSerialization.data(withJSONObject: raw)).flatMap { try? JSONDecoder().decode(MangaExtensionManifest.self, from: $0) } }
    static func script(_ e: Installed) async throws -> Int { await Net.pass(.trial); return 0 }
    func changed(_ id: String) {}
}
struct MangaExtension: Identifiable { var manifest: MangaExtensionManifest, values: [String: String] = [:], isEnabled = true; var id: String { manifest.id } }
@MainActor enum TVManga {
    struct Failure: Error { var message: String }
    static var installed: [MangaExtension] = []
    static func download(_ address: String) async throws -> Data { await Net.download(address) }
    nonisolated static func manifest(_ raw: [String: Any]) -> MangaExtensionManifest? { MangaExtensionStore.manifest(raw) }
    static func script(_ e: MangaExtension, source: String) async throws -> Int { await Net.pass(.trial); return 0 }
    static func file(_ m: MangaExtensionManifest) -> String { m.id }
    static func save(_ list: [MangaExtension]) { installed = list }
}

struct ForeignEntry { var key: String, version: String }
struct ForeignAddon: Identifiable { var entry: ForeignEntry, listUrl: String? = nil, fields: [Int] = [], values: [String: String] = [:], isOn = true; var id: String { entry.key } }
struct ForeignError: Error { var message: String }
@MainActor struct Formats {
    func fetch(_ e: ForeignEntry, web: Int) async throws -> (ForeignEntry, code: String) { await Net.pass(.code); return (ForeignEntry(key: e.key, version: "2.0"), "code") }
    func tryOut(_ a: ForeignAddon, code: String, secrets: [String: String], web: Int, reader: Int) async throws -> [Int] { await Net.pass(.trial); return [] }
    func updates(for a: [ForeignAddon], web: Int) async -> [String: ForeignEntry] { await Net.pass(.look); return [a[0].id: a[0].entry] }
}
@MainActor final class ForeignAddons {
    static let shared = ForeignAddons(), formats = Formats(), reader = 0, webForLinks = 0
    static func web(_ e: ForeignEntry) -> Int { 0 }
    var installed: [ForeignAddon] = [], running: [String: Int] = [:]
    func addon(_ id: String) -> ForeignAddon? { installed.first { $0.id == id } }
    func secrets(_ a: ForeignAddon) -> [String: String] { [:] }
    func codeFile(_ e: ForeignEntry) -> String { Files.written.append(e.key); return e.key }
    func save() {}
}
enum Storage { static func url(_ file: String) -> URL { FileManager.default.temporaryDirectory.appending(path: "pier-802-" + file) } }
enum CastHere { static let name = "iPhone" }
@MainActor enum TVForeign {
    static let formats = Formats(), reader = 0, web = 0
    static func web(_ e: ForeignEntry) -> Int { 0 }
    static var installed: [ForeignAddon] = []
    static func addon(_ id: String) -> ForeignAddon? { installed.first { $0.id == id } }
    static func file(_ e: ForeignEntry) -> String { e.key }
    static func save(_ list: [ForeignAddon]) { installed = list }
}
@MainActor final class AppSettings { static let shared = AppSettings(); var activeProfileID = "one" }
@MainActor enum DiskCache { static let data = DiskCache.Folder(); struct Folder { @MainActor func write(_ file: String, _ data: Data) { Files.written.append(file) } } }
enum ForeignSecrets { static func read(_ id: String) -> [String: String] { [:] } }
