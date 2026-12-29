import XCTest

/// The real library on a disk that is really full: run.sh puts the home folder on a small one.
@MainActor
final class FullPhoneTests: XCTestCase {
    private let filler = Storage.directory.appendingPathComponent("filler")
    private func fill() throws {
        FileManager.default.createFile(atPath: filler.path, contents: nil)
        let file = try FileHandle(forWritingTo: filler)
        for size in [1 << 20, 1 << 12, 1] { while (try? file.write(contentsOf: Data(count: size))) != nil {} }
        try? file.close()
    }
    private func film(_ id: String) -> MediaRef { MediaRef(metaId: id, type: "movie", videoId: id, name: id) }
    private func saved(_ id: String) -> Double? { Storage.load([String: LibraryEntry].self, from: LibraryStore.file)?[id]?.progress?.position }
    private func play(_ id: String, at seconds: Double) {
        LibraryStore.shared.playbackProgress(media: film(id), position: seconds, duration: 6000)
        LibraryStore.shared.flush()
    }

    func testAFullPhoneIsToldAndThePlaceBeforeStays() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SMALL_DISK"] != nil)
        defer { try? FileManager.default.removeItem(at: filler) }
        play("one", at: 100)
        XCTAssertEqual(saved("one"), 100)
        XCTAssertNil(UnsavedPlace.takeNotice("one"))

        try fill()
        play("one", at: 200)
        XCTAssertEqual(saved("one"), 100, "nothing was written")
        XCTAssertNil(UnsavedPlace.takeNotice("two"))
        XCTAssertEqual(UnsavedPlace.takeNotice("one"), "Storage is full, so your place isn't being saved.")
        play("one", at: 300)
        XCTAssertNil(UnsavedPlace.takeNotice("one"), "once")
        play("two", at: 50)
        XCTAssertNotNil(UnsavedPlace.takeNotice("two"), "another title is told too")
        play("three", at: 50)
        try FileManager.default.removeItem(at: filler)
        play("three", at: 60)
        XCTAssertNil(UnsavedPlace.takeNotice("three"), "there is room again")
        XCTAssertEqual(saved("one"), 300)
    }

    /// BUG 599: room was made after the last save and before the next word about it.
    func testRoomMadeMeanwhileIsNotToldAsFull() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["SMALL_DISK"] != nil)
        defer { try? FileManager.default.removeItem(at: filler) }
        play("four", at: 100)
        try fill()
        play("four", at: 200)
        try FileManager.default.removeItem(at: filler)
        XCTAssertNil(UnsavedPlace.takeNotice("four"))
        XCTAssertEqual(saved("four"), 200, "it is kept now")
        try fill()
        play("four", at: 300)
        XCTAssertNotNil(UnsavedPlace.takeNotice("four"), "full again, and not told yet")
    }

    func testOnlyAFullPhoneIsCalledFull() {
        XCTAssertTrue(Storage.isFull(CocoaError(.fileWriteOutOfSpace)))
        XCTAssertTrue(Storage.isFull(NSError(domain: "x", code: 1, userInfo: [NSUnderlyingErrorKey: POSIXError(.ENOSPC)])))
        XCTAssertFalse(Storage.isFull(CocoaError(.fileWriteNoPermission)))
    }
}
