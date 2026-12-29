@testable import Harbor
import XCTest

/// A file that can't be read is not an empty one.
@MainActor
final class StorageRestoreTests: XCTestCase {
    private struct Film: Codable, Equatable {
        var id: String
        var minutes: Int
    }
    private struct Choices: Codable, Equatable {
        var teams: [String] = []
        var only: Bool?
    }
    private var folder = "", file = ""

    override func setUp() async throws {
        folder = "restore-test-" + UUID().uuidString
        file = folder + "/films.json"
        try FileManager.default.createDirectory(at: Storage.url(folder), withIntermediateDirectories: true)
    }
    override func tearDown() async throws {
        Storage.remove(folder)
        XCTAssertNil(Storage.lostAt([file]))
    }

    private func put(_ text: String) throws { try Data(text.utf8).write(to: Storage.url(file)) }
    private var aside: [String] {
        get throws { try FileManager.default.contentsOfDirectory(atPath: Storage.url(folder).path).filter { $0.contains("unreadable") } }
    }

    func testAGoodFileIsReadAndNotCalledLost() throws {
        XCTAssertNil(Storage.restore([String: Film].self, from: file))
        let films = ["a": Film(id: "a", minutes: 90)]
        Storage.save(films, to: file)
        XCTAssertEqual(Storage.restore([String: Film].self, from: file), films)
        XCTAssertNil(Storage.lostAt([file]))
        XCTAssertTrue(try aside.isEmpty)
    }

    func testOneBrokenEntryCostsNoOther() throws {
        try put(#"{"a":{"id":"a","minutes":90},"b":{"id":"b","minutes":"long"},"c":{"id":"c","minutes":5}}"#)
        XCTAssertEqual(Storage.restore([String: Film].self, from: file)?.keys.sorted(), ["a", "c"])
        XCTAssertNotNil(Storage.lostAt([file]))
        let kept = try XCTUnwrap(aside.first)
        XCTAssertTrue(try String(contentsOf: Storage.url(folder + "/" + kept), encoding: .utf8).contains("long"), "the damaged file stays as it was")
        XCTAssertEqual(Storage.load([String: Film].self, from: file)?.count, 2, "saved at once")
    }

    func testTheOlderCopyStandsInOnlyForWhatIsBroken() throws {
        try put(#"[{"id":"a","minutes":1},{"id":"b","minutes":2},{"id":"gone","minutes":3}]"#)
        XCTAssertEqual(Storage.restore([Film].self, from: file)?.count, 3)
        try put(#"[{"id":"a","minutes":10},{"id":"b","minutes":null}]"#)
        XCTAssertEqual(Storage.restore([Film].self, from: file), [Film(id: "a", minutes: 10), Film(id: "b", minutes: 2)])
    }

    func testAFileOfRubbishGoesBackToTheOlderCopy() throws {
        try put(#"[{"id":"a","minutes":1}]"#)
        _ = Storage.restore([Film].self, from: file)
        try put(#"[{"id":"a","minu"#)
        XCTAssertEqual(Storage.restore([Film].self, from: file), [Film(id: "a", minutes: 1)])
        XCTAssertEqual(try aside.count, 1)
    }

    func testAMissingFileComesFromTheCopyUnlessItWasRemoved() throws {
        try put(#"[{"id":"a","minutes":1}]"#)
        _ = Storage.restore([Film].self, from: file)
        try FileManager.default.removeItem(at: Storage.url(file))
        XCTAssertEqual(Storage.restore([Film].self, from: file)?.count, 1)
        XCTAssertNotNil(Storage.lostAt([file]))
        Storage.remove(file)
        XCTAssertNil(Storage.restore([Film].self, from: file))
        XCTAssertNil(Storage.lostAt([file]))
    }

    func testOneBrokenChoiceKeepsTheRest() throws {
        try put(#"{"teams":["x"],"only":"perhaps"}"#)
        XCTAssertEqual(Storage.restore(Choices.self, from: file), Choices(teams: ["x"], only: nil))
    }

    func testAFileThatCannotBeOpenedIsNotWrittenOver() throws {
        try put(#"[{"id":"a","minutes":1}]"#)
        let path = Storage.url(file).path
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
        XCTAssertNil(Storage.restore([Film].self, from: file))
        XCTAssertTrue(Storage.isClosed(file))
        Storage.save([Film](), to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
        XCTAssertEqual(Storage.restore([Film].self, from: file)?.count, 1)
        XCTAssertFalse(Storage.isClosed(file))
    }

    func testABrokenProfileIsNotForgotten() throws {
        let suite = "restore-test-" + UUID().uuidString, d = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { d.removePersistentDomain(forName: suite) }
        let people = [Profile(id: "default", name: "One"), Profile(id: "two", name: "Two")]
        d.set(try JSONEncoder().encode(people), forKey: ProfileStore.key)
        XCTAssertEqual(ProfileStore.stored(d), people)
        d.set(Data(#"[{"id":"default","name":"New","colorIndex":0,"avatar":"x"},{"id":"two","name":7}]"#.utf8), forKey: ProfileStore.key)
        XCTAssertEqual(ProfileStore.stored(d).map(\.name), ["New", "Two"])
        XCTAssertNotNil(d.data(forKey: ProfileStore.key + ".unreadable"))
        d.set(Data("[{".utf8), forKey: ProfileStore.key)
        XCTAssertEqual(ProfileStore.stored(d).map(\.id), ["default", "two"])
    }
}
