import XCTest

/// The private key of a computer's streaming server is in no part of a backup, the locked one included (BUG 813, rule 4).
/// Every key here is made up, and nothing is written: the settings are only registered.
@MainActor
final class ServerKeyBackupTVTests: XCTestCase {
    private let key = "MADEUPKEY7QXW", stored = "harbor.p.ann.streams.remoteServerUrl"

    private func opened(_ address: String) throws -> HarborBackup {
        func box(_ value: String) throws -> Data { try JSONSerialization.data(withJSONObject: ["v": value]) }
        UserDefaults.standard.register(defaults: [stored: try box(address), "harbor.p.ann.keys.tmdb": try box("other")])
        let plain = try HarborBackup.current(code: nil)
        XCTAssertNil(plain.values[stored], "never in the open part"); XCTAssertNil(plain.locked)
        let code = HarborBackup.newCode()
        var file = try HarborBackup.decode(HarborBackup.current(code: code).encoded())
        XCTAssertNil(file.values[stored])
        try file.unlock(code)
        XCTAssertEqual(file.values["harbor.p.ann.keys.tmdb"]?.contains("other"), true, "the rest is in it")
        return file
    }

    func testTheKeyStaysOut() throws {
        for address in ["http://192.168.1.5:11470/\(key)", "http://my-mac.local:11470/\(key)/", "http://me:\(key)@192.168.1.5:11470", "http://192.168.1.5:11470?k=\(key)"] {
            let file = try opened(address)
            XCTAssertNil(file.values[stored], address)
            XCTAssertFalse(file.values.values.contains { $0.contains(key) }, address)
            XCTAssertEqual(file.serverKeyLeftOut, ["ann"], address)
            XCTAssertFalse(String(decoding: try file.encoded(), as: UTF8.self).contains("11470"), address)
        }
    }

    func testAnAddressWithoutAKeyStaysInTheLockedPart() throws {
        for address in ["http://192.168.1.5:11470", "http://my-mac.local:11470"] {
            let file = try opened(address), text = try XCTUnwrap(file.values[stored])
            XCTAssertNil(file.serverKeyLeftOut)
            XCTAssertEqual((try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: String])?["v"], address)
        }
    }
}

extension ServerKeyBackupTVTests {
    /// Said only where an address was left out and none with a key is here.
    func testARestoreSaysWhatIsMissing() throws {
        let settings = AppSettings.shared, words = "Add your streaming server's address again. Its private key isn't kept in backups."
        for (had, here, says) in [("http://192.168.1.5:11470/\(key)", "", true), ("http://192.168.1.5:11470/\(key)", "http://192.168.1.5:11470", true),
                                  ("http://192.168.1.5:11470/\(key)", "http://192.168.1.5:11470/NEWER", false), ("http://192.168.1.5:11470", "", false), ("", "", false)] {
            let file = try opened(had)
            settings.held = ["ann": here]; settings.needs = []
            file.noteServerKeys(for: ["ann"])
            XCTAssertEqual(file.serverNote, says ? words : nil, "\(had), \(here)"); XCTAssertEqual(settings.needs, says ? ["ann"] : [])
        }
        var other = try opened("http://192.168.1.5:11470/\(key)")
        other.serverKeyLeftOut = ["../x"]; settings.held = [:]; settings.needs = []
        other.noteServerKeys(for: ["ann"])
        XCTAssertNil(other.serverNote, "only for people of the file")
    }
}

extension ServerKeyBackupTVTests {
    private static let key = "MADEUPKEY7QXW"
    /// Mistyped before the key (BUG 905): it can't be told where the computer's address ends.
    static let mistyped = ["http://192.168.1.5:11470\\\(key)", "192.168.1.5:11470:\(key)", "http://192.168.1.5\\\(key)", "http://192.168.1.5:\(key)", "http://192.168.1.5:11470\(key)", "http://192.168.1.5\(key)", "http://my-mac.local:11470 \(key)",
                           "http:\\\\192.168.1.5:11470\\\(key)", "http:/192.168.1.5:11470\\\(key)", "http://192.168.1.5,11470\\\(key)", "http://192.168.1.5:11470@\(key)", "http://[fd00::5]:11470\\\(key)", "http://nas:114700\(key)"]
    static let clean = ["http://192.168.1.5:11470", "192.168.1.5:11470/", "http://[fd00::5]:11470", "my-mac.local:11470", "https://home.example", "nas", "5tb-nas:11470", "http://my_mac.local.:11470", "HTTP://NAS:80"]

    func testAMistypedAddressIsNeitherShownNorKept() async throws {
        defer { AppSettings.shared.held = [:]; AppSettings.shared.needs = [] }
        let settings = AppSettings.shared, spec = SettingsDebridSection.serverSpec
        for address in Self.mistyped + ["http://me:MADE/UPKEY7QXW@home.example"] {
            let file = try opened(address)
            XCTAssertFalse(file.values.values.contains { $0.contains("QXW") }, address)
            XCTAssertEqual(file.serverKeyLeftOut, ["ann"], address)
            settings.held = ["ann": address]; settings.needs = []
            file.noteServerKeys(for: ["ann"])
            XCTAssertEqual(file.serverNote, ServerKey.again, address)
            spec.save(address)
            XCTAssertEqual(settings.needs, ["ann"], "\(address) is no answer to the question")
            XCTAssertEqual(spec.rowValue, "Address not readable", address)
            for answers in [true, false] {
                StreamingServer.answers = answers
                let said: String
                switch await spec.check!("") { case .ok(let text): said = text; XCTAssertTrue(answers); case .failed(let text): said = text; XCTAssertFalse(answers) }
                XCTAssertEqual(said, answers ? "The streaming server answered." : "Address not readable. Check the address and the port.", address)
            }
            spec.save("http://192.168.1.5:11470/\(Self.key)")
            XCTAssertEqual(settings.needs, [])
        }
        for address in Self.clean {
            let file = try opened(address)
            XCTAssertNil(file.serverKeyLeftOut, address); XCTAssertNotNil(file.values[stored], address)
            settings.held = ["ann": address]
            XCTAssertEqual(spec.rowValue, address)
        }
    }

    /// BUG 904: the connection test and the row said the whole address, on a screen the whole room sees.
    func testTheKeyIsNotOnTheScreen() async {
        defer { AppSettings.shared.held = [:] }
        let spec = SettingsDebridSection.serverSpec
        for (typed, place) in [("http://192.168.1.5:11470/\(key)", "192.168.1.5:11470"), ("my-mac.local:11470/\(key)/", "my-mac.local:11470"), ("http://me:\(key)@192.168.1.5:11470", "192.168.1.5:11470"),
                               ("http://192.168.1.5:11470?k=\(key)", "192.168.1.5:11470"), ("http://192.168.1.5:11470/#\(key)", "192.168.1.5:11470"), ("http://[fd00::5]:11470/\(key)", "[fd00::5]:11470"),
                               ("http://192.168.1.5:11470", "http://192.168.1.5:11470")] {
            spec.save(typed)
            for answers in [true, false] {
                StreamingServer.answers = answers
                let said: String
                switch await spec.check!("") { case .ok(let text): said = text; XCTAssertTrue(answers); case .failed(let text): said = text; XCTAssertFalse(answers) }
                XCTAssertTrue(said.contains(" at \(place)."), "\(typed): \(said)")
                XCTAssertFalse(said.contains("QXW") || said.contains("MADE"), said)
            }
            XCTAssertEqual(spec.rowValue, place, typed)
            XCTAssertTrue(typed.contains("QXW") == spec.current().contains("QXW"), "it is still saved, and the field has it to edit")
        }
    }
}

// MARK: What it asks of the rest of Pier

enum SettingsDebridSection {}
enum SettingsCheckOutcome { case ok(String), failed(String) }
enum SettingsFormat { static func masked(_ text: String) -> String { "masked" } }
struct StreamingServer: Sendable { nonisolated(unsafe) static var answers = true; let base: String; func isReachable() async -> Bool { Self.answers } }
extension Notification.Name { static let harborSourcesChanged = Notification.Name("sources") }
extension AppSettings {
    subscript(_ key: SettingKey<String>) -> String { get { held["ann"] ?? "" } set { held["ann"] = newValue } }
    subscript(_ key: SettingKey<Bool>) -> Bool { get { needs.contains("ann") } set { if newValue { needs.insert("ann") } else { needs.remove("ann") } } }
}

struct SettingKey<Value> { let name: String }
struct StreamCustomFilter {}
extension SettingKey where Value == Bool { static var torrentYes: Self { .init(name: "torrent.yes") }; static var torrentNoticeShown: Self { .init(name: "torrent.notice") }; static var streamServerNeedsKey: Self { .init(name: "streams.remoteServerUrl.needsKey") } }
extension SettingKey where Value == String { static var streamActiveFilterID: Self { .init(name: "streams.activeFilterId") }; static var streamRemoteServerURL: Self { .init(name: "streams.remoteServerUrl") } }
extension SettingKey where Value == [StreamCustomFilter] { static var streamCustomFilters: Self { .init(name: "streams.customFilters") } }
enum KidsClock { static let keptName = "kids.clock" }
struct Profile { var id = "ann", name = "Ann", colorIndex = 0, avatar = "person.fill", isKid = false, pin = "" }
@MainActor final class AppSettings { static let shared = AppSettings(); let profiles = [Profile()]
    var held: [String: String] = [:], needs: Set<String> = []
    func value(_ key: SettingKey<String>, of id: String) -> String { held[id] ?? "" }
    func value(_ key: SettingKey<Bool>, of id: String) -> Bool { needs.contains(id) }
    func set(_ key: SettingKey<Bool>, _ value: Bool, of id: String) { needs.insert(id) }
}
enum BackupAdding { static func written(_ name: String, _ text: String, _ person: String) -> String { text } }
struct DiskCache { static let data = DiskCache(); func load<T: Decodable>(_ type: T.Type, _ name: String) -> T? { nil } }
struct CustomList: Codable {}
enum CustomListsStore { static let tooLong = ".tooLong" }
extension Data { var unpacked: Data? { nil } }
