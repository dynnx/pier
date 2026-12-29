@testable import Harbor
import XCTest

/// The rules for a profile that arrives locked (BUG 547, part B), by times that GitHub gives.
final class ProfileLockTests: XCTestCase {
    private let start = 1_790_000_000_000.0, minute = 60_000.0, hour = 3_600_000.0

    func testARecoveryCode() throws {
        let words = RecoveryCode.make()
        XCTAssertEqual(words.split(separator: "-").map(\.count), [4, 4, 4, 4])
        XCTAssertNotEqual(words, RecoveryCode.make())
        let code = try XCTUnwrap(RecoveryCode(words, rounds: 100_000)), held = try XCTUnwrap(ProfileLock(LinkValue(data: ProfileLock(hasPin: true, code: code).value.data)))
        XCTAssertEqual(held.code, code, "as it comes back from the file")
        for typed in [words, words.lowercased(), words.replacingOccurrences(of: "-", with: ""), " " + words.replacingOccurrences(of: "-", with: " \u{2013} ") + "\n"] {
            XCTAssertEqual(held.code?.fits(typed), true, typed)
        }
        let wrong = (words.hasPrefix("A") ? "B" : "A") + words.dropFirst()
        for typed in [String(wrong), "", String(words.dropLast()), words + "A", words.replacingOccurrences(of: "-", with: "O")] { XCTAssertEqual(held.code?.fits(typed), false, typed) }
        let text = String(decoding: held.value.data, as: UTF8.self)
        XCTAssertFalse(text.contains(words) || text.contains(words.replacingOccurrences(of: "-", with: "")))
        XCTAssertNotEqual(RecoveryCode(words, rounds: 100_000)?.hash, code.hash, "its own salt every time")
    }
    /// The same as in the other apps: PBKDF2-HMAC-SHA256 of the 16 characters without dashes.
    func testAKnownCode() throws {
        let value = LinkValue.object(["salt": .string(Data("saltsalt".utf8).base64EncodedString()), "rounds": .number(100_000), "hash": .string(Data(count: 32).base64EncodedString())])
        XCTAssertEqual(RecoveryCode(value)?.fits("ABCD-EFGH-JKMN-PQRS"), false)
        let known = Data([20, 164, 199, 219, 27, 27, 87, 129, 27, 138, 178, 99, 194, 179, 160, 248, 88, 252, 170, 148, 92, 73, 32, 143, 149, 237, 50, 250, 125, 114, 119, 231] as [UInt8])
        var right = try XCTUnwrap(RecoveryCode(value))
        right.hash = known
        XCTAssertTrue(right.fits("abcd efgh jkmn pqrs"))
    }

    func testALockThatCannotBeRead() {
        for value in [nil, .null, .string("x"), .object([:]), .object(["pin": .string("true")])] as [LinkValue?] { XCTAssertNil(ProfileLock(value)) }
        let odd = ProfileLock(.object(["pin": .bool(true), "code": .object(["salt": .string("x"), "rounds": .number(1), "hash": .string("y")])]))
        XCTAssertEqual(odd, ProfileLock(hasPin: true), "locked, without a code")
        XCTAssertNil(ProfileLock(hasPin: false, code: RecoveryCode(RecoveryCode.make(), rounds: 100_000)).code)
    }

    func testAnAnswerCountsOnceForTenMinutes() throws {
        var ask = UnlockAsk(from: "Sam's phone", at: start)
        XCTAssertFalse(ask.opens(ask.id, at: start + minute), "not answered")
        ask.state = .yes
        ask = try XCTUnwrap(UnlockAsk(ask.value))
        XCTAssertEqual(ask.from, "Sam's phone")
        XCTAssertTrue(ask.opens(ask.id, at: start + 10 * minute))
        XCTAssertFalse(ask.opens(ask.id, at: start + 10 * minute + 1))
        XCTAssertFalse(ask.opens(ask.id, at: start - hour), "from the future")
        XCTAssertFalse(ask.opens("another", at: start + minute))
        for state in [UnlockAsk.State.no, .used, .asked] { ask.state = state; XCTAssertFalse(ask.opens(ask.id, at: start + minute), "\(state)") }
        XCTAssertNil(UnlockAsk(.object(["id": .string("a"), "t": .number(start), "state": .string("maybe")])))
    }

    func testTheWait() throws {
        var wait = UnlockWait(from: nil, at: start)
        wait = try XCTUnwrap(UnlockWait(wait.value))
        XCTAssertFalse(wait.opens(wait.id, at: start + 24 * hour - 1))
        XCTAssertTrue(wait.opens(wait.id, at: start + 24 * hour))
        XCTAssertFalse(wait.opens("another", at: start + 25 * hour))
        XCTAssertFalse(UnlockWait.mayStart(after: wait, at: start + 24 * hour - 1), "one that runs is not replaced")
        XCTAssertTrue(UnlockWait.mayStart(after: wait, at: start + 24 * hour), "the device that began it may be gone")
        wait.state = .stopped
        XCTAssertFalse(wait.opens(wait.id, at: start + 25 * hour))
        XCTAssertFalse(UnlockWait.mayStart(after: wait, at: start + 23 * hour))
        XCTAssertTrue(UnlockWait.mayStart(after: wait, at: start + 24 * hour))
        wait.state = .done
        XCTAssertTrue(UnlockWait.mayStart(after: wait, at: start + hour))
        XCTAssertTrue(UnlockWait.mayStart(after: nil, at: start))
    }

    func testWhatReplacesAnItemIsNewer() {
        let held = LinkItem(at: start, v: .null)
        XCTAssertEqual(ProfileLocks.item(.null, after: held, now: start - hour).at, start + 1)
        XCTAssertEqual(ProfileLocks.item(.null, after: held, now: start + hour).at, start + hour)
        XCTAssertTrue(ProfileLocks.writesLocks)
    }
}
