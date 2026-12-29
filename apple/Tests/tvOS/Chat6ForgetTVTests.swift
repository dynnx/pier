import CryptoKit
import UIKit
import XCTest
@testable import Harbor

/// BUG 705: a phone that the old version moved to the open person is let in after the update. "Forget <iPhone>" has to shut it out.
/// Runs after Chat6UpdateTVTests.testRead, on the same saved data, and asks the running server over the network as a phone does.
/// `testForget` first, then `testStillForgotten` in a newly started app.
@MainActor
final class Chat6ForgetTVTests: XCTestCase {
    private var phones: [String: String] = [:]
    private var version = "?"

    override func setUp() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["CHAT6_UPDATE"] == "1", "only for the update from an older version")
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("chat6-update.plist")
        let held = try XCTUnwrap(PropertyListSerialization.propertyList(from: Data(contentsOf: url), format: nil) as? [String: Any])
        phones = held["phones"] as! [String: String]; version = held["version"] as! String
        AppGates.isPastGates = true
        RemoteSync.shared.install()
        RemoteServer.shared.install()
        if !RemoteServer.shared.isRunning { NotificationCenter.default.post(name: UIApplication.didBecomeActiveNotification, object: UIApplication.shared) }
        for _ in 0..<50 where RemoteServer.shared.phase != .listening { try await Task.sleep(for: .milliseconds(200)) }
        XCTAssertEqual(RemoteServer.shared.phase, .listening)
        try await Task.sleep(for: .seconds(2.5))
    }

    private func call(_ method: String, _ path: String, _ token: String, _ body: String? = nil) async throws -> (Int, String) {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(AppSettings.shared[.remotePort])/remote/v1\(path)")!, timeoutInterval: 40)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body { request.httpBody = Data(body.utf8); request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, answer) = try await URLSession.shared.data(for: request)
        return ((answer as! HTTPURLResponse).statusCode, String(decoding: data, as: UTF8.self))
    }
    /// The phone's half of the exchange of channel lists and keys, as the iPhone app does it: a one-time key, then sealed boxes.
    private let own = LinkVaultBox.Private()
    private func keys(_ token: String, screen: String, between: () -> Void = {}) async throws -> (first: Int, second: Int, opened: String) {
        let (first, offer) = try await call("GET", "/vault", token)
        between()
        let once = LinkVaultBox.Private(), pub = LinkVaultBox.text(once), offered = LinkValue(data: Data(offer.utf8))?["pub"]?.string ?? LinkVaultBox.text(LinkVaultBox.Private())
        let box = try XCTUnwrap(LinkVaultBox(once: once, own: own, theirOnce: XCTUnwrap(LinkVaultBox.publicKey(offered)), their: XCTUnwrap(LinkVaultBox.publicKey(screen)), token: token, phoneOnce: pub, screenOnce: offered))
        var body = box.seal(.request, LinkValue.object(["v": .number(1), "items": .object([:])]).data)
        body["pub"] = .string(pub)
        let (second, answer) = try await call("POST", "/vault", token, String(decoding: LinkValue.object(body).data, as: UTF8.self))
        let opened = LinkValue(data: Data(answer.utf8)).flatMap { box.open(.answer, $0) }.map { String(decoding: $0, as: UTF8.self) } ?? ""
        return (first, second, opened)
    }
    private func hasKeys(_ text: String) -> Bool { text.contains("made-up-password") || text.contains("127.0.0.1:9") || text.contains("127.0.0.1:9".replacingOccurrences(of: "/", with: "\\/")) }

    /// Everything a phone can ask. The command and the page don't exist, so nothing happens on the Apple TV.
    private func all(_ token: String) async throws -> [(String, Int, String)] {
        var found: [(String, Int, String)] = []
        for (method, path, body) in [("POST", "/sync", #"{"v":1,"items":{}}"#), ("GET", "/vault", nil), ("GET", "/state", nil), ("POST", "/command", #"{"command":"made-up"}"#),
                                     ("POST", "/open", #"{"made-up":1}"#), ("POST", "/manga/sync", "{}")] as [(String, String, String?)] {
            let (status, text) = try await call(method, path, token, body)
            found.append((path, status, text))
        }
        return found
    }
    private func short(_ list: [(String, Int, String)]) -> String { list.map { "\($0.0) \($0.1)" }.joined(separator: ", ") }

    func testForget() async throws {
        let moved = phones["asked"]!, mine = phones["mine"]!
        let device = try XCTUnwrap(RemoteDevices.device(token: moved))
        XCTAssertEqual(device.id, "made-up-asked")
        let before = try await all(moved)
        print("UPDATE \(version) moved phone before Forget: \(short(before)); this person's list in it: \(before[0].2.contains("tt9990001"))")
        XCTAssertNotEqual(before[0].1, 401); XCTAssertNotEqual(before[2].1, 401)

        // Its keys too: as a phone that showed its key while pairing and was allowed the keys (off unless switched on in Settings).
        RemoteDevices.update(device.id) { $0.key = LinkVaultBox.text(own); $0.gives = true }
        let given = try await keys(moved, screen: RemoteSync.identityText)
        print("UPDATE \(version) moved phone, keys before Forget: \(given.first) \(given.second), made-up logins in it: \(hasKeys(given.opened)), \(given.opened.count) characters")
        XCTAssertEqual(given.second, 200); XCTAssertTrue(hasKeys(given.opened), "otherwise the refusal below says nothing: \(given.opened.prefix(600))")

        // What the button "Forget <iPhone>" in Settings, iPhone Remote does.
        let late = try await keys(moved, screen: RemoteSync.identityText) { RemoteDevices.forget(device.id) }
        print("UPDATE \(version) forgotten in the middle of the exchange: \(late.first) \(late.second)")
        XCTAssertEqual(late.second, 401); XCTAssertFalse(hasKeys(late.opened))
        let refused = try await keys(moved, screen: RemoteSync.identityText)
        print("UPDATE \(version) moved phone, keys after Forget: \(refused.first) \(refused.second)")
        XCTAssertEqual(refused.first, 401); XCTAssertEqual(refused.second, 401); XCTAssertFalse(hasKeys(refused.opened))

        let after = try await all(moved)
        print("UPDATE \(version) moved phone after Forget: \(short(after))")
        for (path, status, text) in after {
            XCTAssertEqual(status, 401, path); XCTAssertTrue(text.contains("pair"), path); XCTAssertFalse(text.contains("tt9990001"), path)
        }
        XCTAssertNil(RemoteDevices.device(token: moved))
        // Only that one is out.
        let others = try await all(mine)
        print("UPDATE \(version) this person's own phone after it: \(short(others))")
        XCTAssertEqual(others[0].1, 200)
        XCTAssertEqual(RemoteDevices.all.map(\.id).sorted(), ["made-up-mine", "made-up-other", "made-up-silent"])
        // Ends at once, as if Pier was closed right after the button. The script starts it again without installing it and asks.
    }

    func testStillForgotten() async throws {
        XCTAssertNil(RemoteDevices.device(token: phones["asked"]!))
        let after = try await all(phones["asked"]!)
        print("UPDATE \(version) moved phone after a restart: \(short(after))")
        for (path, status, _) in after { XCTAssertEqual(status, 401, path) }
        let refused = try await keys(phones["asked"]!, screen: RemoteSync.identityText)
        XCTAssertEqual(refused.first, 401); XCTAssertEqual(refused.second, 401)
        let still = try await all(phones["mine"]!)
        XCTAssertEqual(still[0].1, 200)

        // Pairing again, with the code on the television (HARBOR_PAIR_CODE makes it a known one).
        let code = try XCTUnwrap(ProcessInfo.processInfo.environment["HARBOR_PAIR_CODE"])
        let start = try await call("POST", "/pair/start", "", #"{"deviceId":"made-up-asked","deviceName":"Made-up iPhone"}"#)
        XCTAssertEqual(start.0, 200)
        let wrong = try await call("POST", "/pair/finish", "", #"{"deviceId":"made-up-asked","code":"0000"}"#)
        XCTAssertEqual(wrong.0, 403)
        let early = try await all(phones["asked"]!)
        XCTAssertEqual(early[0].1, 401, "not before the right code")
        let finish = try await call("POST", "/pair/finish", "", String(decoding: LinkValue.object(["deviceId": .string("made-up-asked"), "code": .string(code), "key": .string(LinkVaultBox.text(own))]).data, as: UTF8.self))
        XCTAssertEqual(finish.0, 200)
        let paired = LinkValue(data: Data(finish.1.utf8)), token = try XCTUnwrap(paired?["token"]?.string), screen = try XCTUnwrap(paired?["key"]?.string)
        XCTAssertEqual(RemoteDevices.device(token: token)?.profile, AppSettings.shared.activeProfileID)
        let again = try await all(token), sealed = try await keys(token, screen: screen)
        print("UPDATE \(version) paired again: \(short(again)); this person's list in it: \(again[0].2.contains("tt9990001")); keys \(sealed.first) \(sealed.second), made-up logins in it: \(hasKeys(sealed.opened))")
        XCTAssertEqual(again[0].1, 200); XCTAssertTrue(again[0].2.contains("tt9990001")); XCTAssertEqual(sealed.second, 200)
        XCTAssertFalse(hasKeys(sealed.opened), "the keys are off until someone switches them on")
        let old = try await all(phones["asked"]!)
        print("UPDATE \(version) its old pairing after that: \(short(old))")
        for (path, status, _) in old { XCTAssertEqual(status, 401, path) }

        // How long the system takes to write a Forget to disk: until then only a loss of power undoes it.
        let file = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Preferences/\(Bundle.main.bundleIdentifier!).plist")
        func onDisk() -> Bool { (try? Data(contentsOf: file))?.range(of: Data("made-up-asked".utf8)) != nil }
        for _ in 0..<400 where !onDisk() { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertTrue(onDisk(), "the new pairing got to disk")
        let since = Date()
        RemoteDevices.forget("made-up-asked")
        for _ in 0..<600 where onDisk() { try await Task.sleep(for: .milliseconds(100)) }
        print("UPDATE \(version) a Forget is on disk after \(String(format: "%.1f", Date().timeIntervalSince(since))) seconds: \(!onDisk())")
        XCTAssertFalse(onDisk())
    }

    /// A phone paired the real way, forgotten, and Pier closed at once. The script then starts Pier by itself and asks with the token kept here.
    func testPairThenForget() async throws {
        let code = try XCTUnwrap(ProcessInfo.processInfo.environment["HARBOR_PAIR_CODE"])
        let start = try await call("POST", "/pair/start", "", #"{"deviceId":"made-up-real","deviceName":"Made-up iPhone"}"#)
        XCTAssertEqual(start.0, 200)
        let finish = try await call("POST", "/pair/finish", "", String(decoding: LinkValue.object(["deviceId": .string("made-up-real"), "code": .string(code), "key": .string(LinkVaultBox.text(own))]).data, as: UTF8.self))
        let token = try XCTUnwrap(LinkValue(data: Data(finish.1.utf8))?["token"]?.string)
        let before = try await all(token)
        XCTAssertEqual(before[0].1, 200)
        try Data(token.utf8).write(to: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("chat6-real.txt"))
        // Long enough that the pairing itself is on disk, so that losing the Forget would show.
        try await Task.sleep(for: .seconds(15))
        RemoteDevices.forget("made-up-real")
        let after = try await all(token)
        print("UPDATE real pairing: before \(short(before)); after Forget \(short(after))")
        for (path, status, _) in after { XCTAssertEqual(status, 401, path) }
    }
}
