import AppKit
import SwiftUI
import Vision
import XCTest

/// BUG 881: the page of a profile whose PIN is on another device never breaks a name inside a word, and what went wrong is in
/// sight, and said, when Unlock was tapped. The scrolling here is the Mac's; the iPhone's own is looked at in the app.
@MainActor
final class LockPageTests: XCTestCase {
    // Of both tests: the number of a page is its own.
    private static var windows: [NSWindow] = []
    private func page(_ size: CGSize, classic: Bool, large: Bool, name: String, after: Bool = false, opens: ArrivedLockSheet.Page = .code, lost: LostPin.Way? = nil, step: UnlockStep? = nil, approved: (() -> Void)? = nil) -> NSView {
        Studio.on = !classic; TextScale.now = large ? 2.2 : 1; Said.words = []; Opens.page = opens; Opens.step = step
        // Its own number, so a page from before isn't tapped with it.
        let profile = Profile(id: "\(Self.windows.count)", name: name)
        LostPin.next = lost ?? .passcode
        let sheet = Group { if lost != nil { LostPinSheet(profile: profile) {} } else if after { RecoveryCodeSheet(profile: profile) } else { ArrivedLockSheet(owner: profile, target: profile, approved: approved) } }.font(.system(size: large ? 53 : 17)).buttonStyle(.plain).textFieldStyle(.plain)
        let view = NSHostingView(rootView: sheet.dynamicTypeSize(large ? .accessibility5 : .large).environment(\.colorScheme, .dark).frame(width: size.width, height: size.height).background(.black))
        view.frame = CGRect(origin: .zero, size: size)
        // Only in a window does a list measure what is in it; this one is never shown.
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false; window.contentView = view; Self.windows.append(window)
        wait(view, 0.3)
        return view
    }
    private func wait(_ view: NSView, _ time: Double) {
        let end = Date() + time
        while Date() < end { view.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date() + 0.03) }
    }
    private func scroller(_ view: NSView) -> NSScrollView? { view as? NSScrollView ?? view.subviews.lazy.compactMap { self.scroller($0) }.first }
    private func read(_ view: NSView, _ name: String) throws -> [String] {
        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: picture)
        if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "lock-\(name).png"))
        }
        let request = VNRecognizeTextRequest(); request.recognitionLanguages = ["en-US"]; request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string.replacing("\u{2019}", with: "'") }
    }

    /// From the top to the end of what scrolls.
    private func readAll(_ view: NSView, _ name: String, _ large: Bool) throws -> [String] {
        var lines = try read(view, name)
        let height = view.bounds.height
        guard let scroll = scroller(view), let all = scroll.documentView?.frame.height, all > height + 1 else { return lines }
        XCTAssertTrue(large, "\(name) scrolls")
        var top: CGFloat = 0
        while top < all - height {
            top = min(top + height * 0.5, all - height)
            scroll.contentView.scroll(to: CGPoint(x: 0, y: top)); scroll.reflectScrolledClipView(scroll.contentView)
            wait(view, 0.1)
            lines += try read(view, name + (top >= all - height ? "-end" : "-middle"))
        }
        return lines
    }

    func testNoNameIsBroken() throws {
        for classic in [false, true] { for width in [320.0, 402] { for large in [false, true] {
            let name = "\(classic ? "classic" : "studio")-\(Int(width))-\(large ? "largest" : "usual")"
            let lines = try read(page(CGSize(width: width, height: 700), classic: classic, large: large, name: "Alexandria-Josephine Fairweather"), name)
            for word in ["Alexandria-", "Josephine", "Fairweather", "PIN"] { XCTAssertTrue(lines.contains { $0.contains(word) }, "\(name), \(word): \(lines)") }
        } } }
    }

    /// The page that comes after a PIN was set.
    func testNoNameIsBrokenOnTheRecoveryCodePage() throws {
        for classic in [false, true] { for size in [CGSize(width: 320, height: 548), CGSize(width: 402, height: 781)] { for large in [false, true] {
            let name = "after-\(classic ? "classic" : "studio")-\(Int(size.width))-\(large ? "largest" : "usual")"
            let view = page(size, classic: classic, large: large, name: "Alexandria-Josephine Fairweather", after: true)
            let lines = try readAll(view, name, large)
            for word in ["Recovery", "Alexandria-", "Josephine", "Fairweather", "only", "once", "Profiles", "K7QM-2XRT-9WBN-4HVC", "wrote", "down"] { XCTAssertTrue(lines.contains { $0.contains(word) }, "\(name), \(word): \(lines)") }
            XCTAssertFalse(lines.contains { $0.contains("...") || $0.contains("…") }, "\(name), cut: \(lines)")
        } } }
    }

    /// The page of a profile whose PIN is lost, with its longest words and with its button.
    func testNothingIsBrokenOrCutWhereAPinIsLost() throws {
        let long = "This iPhone no longer has this profile's PIN, but your synced data may. Connect to the internet, sign in under Settings, Pier account, enter your sync passphrase there and try again. On another device with Pier the PIN still works."
        for classic in [false, true] { for size in [CGSize(width: 320, height: 548), CGSize(width: 402, height: 781)] { for large in [false, true] { for stays in [true, false] {
            let name = "lost-\(stays ? "stays" : "passcode")-\(classic ? "classic" : "studio")-\(Int(size.width))-\(large ? "largest" : "usual")"
            let view = page(size, classic: classic, large: large, name: "Alexandria-Josephine Fairweather", lost: stays ? .stays(long) : .passcode)
            let lines = try readAll(view, name, large)
            for word in ["Alexandria-", "Josephine", "Fairweather"] + (stays ? ["synced", "Connect", "passphrase", "another", "works."] : ["longer", "backup.", "Use", "passcode"]) {
                XCTAssertTrue(lines.contains { $0.contains(word) }, "\(name), \(word): \(lines)")
            }
            XCTAssertFalse(lines.contains { $0.contains("...") || $0.contains("…") }, "\(name), cut: \(lines)")
            // The words above the button name the passcode too, so only what follows them counts.
            if !stays {
                let end = try read(view, name + "-button").joined(separator: " ")
                XCTAssertTrue(end.components(separatedBy: "open it.").last?.contains("Use iPhone passcode") == true, "\(name), button: \(end)")
            }
        } } } }
    }

    /// Its button is below the words that say what went wrong.
    func testWhatWentWrongWhereAPinIsLostIsSeen() throws {
        for classic in [false, true] { for large in [false, true] {
            let name = "lost-wrong-\(classic ? "classic" : "studio")-\(large ? "largest" : "usual")"
            let view = page(CGSize(width: 320, height: 430), classic: classic, large: large, name: "Alexandria-Josephine Fairweather", lost: .passcode)
            for turn in 1...2 {
                if let scroll = scroller(view), let all = scroll.documentView?.frame.height, all > 430 {
                    scroll.contentView.scroll(to: CGPoint(x: 0, y: all - 430)); scroll.reflectScrolledClipView(scroll.contentView)
                }
                NotificationCenter.default.post(name: .tapUnlock, object: "\(Self.windows.count - 1)")
                wait(view, 1)
                let found = try read(view, "\(name)-\(turn)").joined(separator: " ")
                for word in ["That", "didn't", "work", "locked."] { XCTAssertTrue(found.contains(word), "\(name), \(turn), \(word): \(found)") }
                XCTAssertEqual(Said.words, Array(repeating: "That didn't work, so the profile stays locked.", count: turn), name)
            }
        } }
    }

    /// The same where the new PIN, or none, can't be saved, every time (found by the second look at BUG 881).
    func testWhatCouldNotBeSavedIsToldEveryTime() throws {
        LostPin.letsIn = true; defer { LostPin.letsIn = false }
        for classic in [false, true] { for large in [false, true] {
            let name = "lost-unsaved-\(classic ? "classic" : "studio")-\(large ? "largest" : "usual")"
            let view = page(CGSize(width: 320, height: 430), classic: classic, large: large, name: "Alexandria-Josephine Fairweather", lost: .passcode)
            let tap = "\(Self.windows.count - 1)"
            NotificationCenter.default.post(name: .tapUnlock, object: tap)
            wait(view, 0.5)
            XCTAssertEqual(Said.words, [], "let in")
            for turn in 1...3 {
                if let scroll = scroller(view), let all = scroll.documentView?.frame.height, all > 430 {
                    scroll.contentView.scroll(to: CGPoint(x: 0, y: all - 430)); scroll.reflectScrolledClipView(scroll.contentView)
                }
                NotificationCenter.default.post(name: .tapUnlock, object: tap)
                wait(view, 1)
                let found = try read(view, "\(name)-\(turn)").joined(separator: " ")
                for word in ["couldn't", "save", "locked."] { XCTAssertTrue(found.contains(word), "\(name), \(turn), \(word): \(found)") }
                XCTAssertEqual(Said.words, Array(repeating: "This iPhone couldn't save that. The profile stays locked.", count: turn), name)
            }
        } }
    }

    /// What GitHub refused stands under other buttons, and comes from the sync.
    func testWhatGitHubSaidIsSeen() throws {
        defer { PhoneCloudHome.shared.sync = CloudSync() }
        for classic in [false, true] { for large in [false, true] {
            // Its own, so the pages before this one don't speak too.
            let sync = CloudSync(); sync.isSignedIn = false; PhoneCloudHome.shared.sync = sync
            let name = "github-\(classic ? "classic" : "studio")-320-\(large ? "largest" : "usual")"
            let view = page(CGSize(width: 320, height: 430), classic: classic, large: large, name: "Alexandria-Josephine Fairweather", opens: .ways)
            sync.problem = "This is another account."
            wait(view, 1)
            let found = try read(view, name).joined(separator: " ")
            for word in ["This", "another", "account."] { XCTAssertTrue(found.contains(word), "\(name), \(word): \(found)") }
            XCTAssertEqual(Said.words, ["This is another account."], name)
        } }
    }

    /// So does what stands under Start, where the 24 hours ask for a new sign-in first (BUG 883).
    func testWhatGitHubSaidUnderStartIsSeen() throws {
        defer { PhoneCloudHome.shared.sync = CloudSync() }
        for classic in [false, true] { for large in [false, true] { for isAsked in [false, true] {
            let sync = CloudSync(); sync.needsNew = true; PhoneCloudHome.shared.sync = sync
            let name = "start-\(classic ? "classic" : "studio")-\(isAsked ? "new" : "lock")-\(large ? "largest" : "usual")"
            let view = page(CGSize(width: 320, height: 430), classic: classic, large: large, name: "Alexandria-Josephine Fairweather", opens: .wait, step: .over, approved: isAsked ? {} : nil)
            sync.problem = "This is another account."
            wait(view, 1)
            let found = try read(view, name).joined(separator: " ")
            for word in ["This", "another", "account."] { XCTAssertTrue(found.contains(word), "\(name), \(word): \(found)") }
            XCTAssertEqual(Said.words, ["This is another account."], name)
        } } }
    }

    /// A profile that waits for a grown-up's yes has only its name for a title (BUG 882).
    func testANewProfilesNameIsNotBroken() throws {
        for classic in [false, true] {
            let name = "new-\(classic ? "classic" : "studio")-320-largest"
            let lines = try read(page(CGSize(width: 320, height: 700), classic: classic, large: true, name: "Alexandria-Josephine Fairweather", opens: .ways, approved: {}), name)
            for word in ["Alexandria-", "Josephine", "Fairweather", "another"] { XCTAssertTrue(lines.contains { $0.contains(word) }, "\(name), \(word): \(lines)") }
            XCTAssertFalse(lines.contains { $0.contains("has a") }, "\(name): \(lines)")
        }
    }

    /// A new profile's page speaks of a PIN that opens it only where one can be entered (BUG 916).
    func testNoPinIsPromisedWithoutItsRow() throws {
        let store = ProfileStore.shared
        defer { store.profiles = []; store.counts = false }
        for counts in [false, true] { for isSeveral in [false, true] { for classic in [false, true] { for large in [false, true] {
            store.counts = counts
            store.profiles = [Profile(id: "ann", name: "Ann")] + (isSeveral ? [Profile(id: "bo", name: "Bo")] : [])
            let name = "yes-\(counts ? "pin" : "loss")-\(isSeveral ? "two" : "one")-\(classic ? "classic" : "studio")-\(large ? "largest" : "usual")"
            let view = page(CGSize(width: 320, height: large ? 1500 : 700), classic: classic, large: large, name: "Ann", opens: .ways, approved: {})
            let found = try readAll(view, name, large).joined(separator: " ")
            XCTAssertEqual(found.contains("Enter a"), counts, "\(name): \(found)")
            XCTAssertTrue(found.contains("another"), "\(name): \(found)")
            XCTAssertEqual(found.contains("opens"), counts, "\(name): \(found)")
            XCTAssertEqual(found.contains("I don't"), counts, "\(name): \(found)")
            XCTAssertEqual(found.contains("Open without"), !counts, "\(name): \(found)")
        } } } }
    }

    /// The synced data is open and this profile's PIN isn't in it: nothing is left to unlock there, only the other ways (BUG 907).
    func testUnlockGoesWhereThePinIsNotInTheData() throws {
        defer { PhoneCloudHome.shared.sync = CloudSync() }
        for classic in [false, true] { for large in [false, true] {
            let sync = CloudSync(); sync.isSealReady = true; PhoneCloudHome.shared.sync = sync
            let name = "nopin-\(classic ? "classic" : "studio")-\(large ? "largest" : "usual")"
            let view = page(CGSize(width: 402, height: 781), classic: classic, large: large, name: "Sam", opens: .passphrase)
            XCTAssertTrue(try readAll(view, name + "-before", large).contains { $0.contains("Unlock") }, name)
            NotificationCenter.default.post(name: .tapUnlock, object: "\(Self.windows.count - 1)")
            wait(view, 1)
            let lines = try readAll(view, name, large), found = lines.joined(separator: " ")
            XCTAssertFalse(found.contains("Unlock") || found.contains("opens it"), "\(name): \(lines)")
            for word in ["another device", "Allow", "recovery", "None", "synced"] { XCTAssertTrue(found.contains(word), "\(name), \(word): \(lines)") }
            XCTAssertEqual(Said.words, ["This profile's PIN isn't in your synced data. Use another way."], name)
        } }
    }

    private func hasField(_ view: NSView) -> Bool { view is NSSecureTextField || view.subviews.contains { hasField($0) } }
    private func tap(_ what: Notification.Name) { NotificationCenter.default.post(name: what, object: "\(Self.windows.count - 1)") }
    private func eachLook(_ sync: @escaping () -> CloudSync, _ run: (NSView, CloudSync, String, Bool) throws -> Void) rethrows {
        defer { PhoneCloudHome.shared.sync = CloudSync() }
        for classic in [false, true] { for large in [false, true] {
            let one = sync(); PhoneCloudHome.shared.sync = one
            try run(page(CGSize(width: 402, height: 781), classic: classic, large: large, name: "Sam", opens: .passphrase), one, "\(classic ? "classic" : "studio")-\(large ? "largest" : "usual")", large)
        } }
    }
    // What comes back is said only on the visit that asked (BUG 907).
    func testAWrongPassphraseKeepsFieldAndUnlock() throws {
        try eachLook({ let s = CloudSync(); s.right = false; return s }) { view, sync, name, large in
            for _ in 1...2 { tap(.tapUnlock); wait(view, 0.5) }
            let found = try readAll(view, "x1" + name, large).joined(separator: " ")
            XCTAssertTrue(found.contains("Unlock") && hasField(view) && found.contains("right"), "\(name): \(found)"); XCTAssertEqual(sync.looks, 0)
            XCTAssertEqual(Said.words, Array(repeating: "That passphrase isn't right. Try again.", count: 2))
        }
    }
    func testNoInternetKeepsFieldAndUnlock() throws {
        try eachLook({ CloudSync() }) { view, _, name, large in
            tap(.tapUnlock); wait(view, 0.5)
            let found = try readAll(view, "x2" + name, large).joined(separator: " ")
            XCTAssertTrue(found.contains("Unlock") && hasField(view) && found.contains("internet"), "\(name): \(found)")
        }
    }
    func testUnreadableDataKeepsUnlock() throws {
        for typed in [true, false] { try eachLook({ let s = CloudSync(); s.answer = .unknown; if typed { s.right = true } else { s.isSealReady = true }; return s }) { view, sync, name, large in
            XCTAssertEqual(hasField(view), typed); tap(.tapUnlock); wait(view, 0.5)
            let found = try readAll(view, "x3" + name, large).joined(separator: " ")
            XCTAssertTrue(found.contains("Unlock") && found.contains("read") && !found.contains("None of"), "\(name): \(found)")
            sync.answer = .none; tap(.tapUnlock); wait(view, 0.5)
            XCTAssertFalse(try readAll(view, "x3b" + name, large).joined(separator: " ").contains("Unlock"), "again, now not there: \(name)"); XCTAssertEqual(sync.looks, 2)
        } }
    }
    func testWithoutACodeThereAreStillWaysOn() throws {
        try eachLook({ let s = CloudSync(); s.right = true; s.hasCode = false; return s }) { view, _, name, large in
            tap(.tapUnlock); wait(view, 0.5)
            let found = try readAll(view, "x4" + name, large).joined(separator: " ")
            XCTAssertTrue(found.contains("Allow") && found.contains("None") && !found.contains("recovery") && !found.contains("Unlock") && !hasField(view), "\(name): \(found)")
            tap(.tapBack); wait(view, 0.3); let back = try readAll(view, "x4b" + name, large).joined(separator: " ")
            XCTAssertTrue(back.contains("passphrase") && !back.contains("synced"), "\(name): \(back)")
        }
    }
    func testALateAnswerOnTheCodePage() throws {
        ProfileStore.shared.keeps = true; defer { ProfileStore.shared.keeps = false }
        for (a, what) in [(CloudSync.Held.none, "none"), (.unknown, "unknown"), (.pin("1234"), "pin")] { try eachLook({ let s = CloudSync(); s.isSealReady = true; s.answer = a; s.delay = 600; return s }) { view, _, name, large in
            tap(.tapUnlock); wait(view, 0.1); tap(.tapBack); wait(view, 0.1); tap(.tapBack); wait(view, 1.2)
            let found = try readAll(view, "x6" + name, large).joined(separator: " ")
            XCTAssertTrue(found.contains("Enter the code") && !found.contains("synced"), "LATE on code, \(what) \(name): \(found)")
        } }
    }
    /// The PIN is taken off on its own device while it is looked up here (BUG 909).
    func testAPinTakenOffMeanwhileIsNotKept() throws {
        let store = ProfileStore.shared
        store.keeps = true; defer { store.keeps = false; store.isOff = false; store.held = [] }
        for isOff in [false, true] { try eachLook({ let s = CloudSync(); s.isSealReady = true; s.answer = .pin("1234"); s.delay = 300; return s }) { view, _, name, _ in
            store.isOff = false; store.held = []
            tap(.tapUnlock); wait(view, 0.1); store.isOff = isOff; wait(view, 0.8)
            XCTAssertEqual(store.held, isOff ? [] : ["1234"], name)
        } }
    }
    func testBackAndInAgainLooksAgain() throws {
        try eachLook({ let s = CloudSync(); s.isSealReady = true; s.delay = 500; return s }) { view, sync, name, _ in
            tap(.tapUnlock); wait(view, 0.1); tap(.tapBack); wait(view, 0.1); tap(.tapIn); wait(view, 0.1); tap(.tapUnlock); wait(view, 1.2)
            XCTAssertEqual(sync.looks, 2, name); XCTAssertEqual(Said.words.count, 1, name)
        }
    }
    func testALateAnswerAfterBack() throws {
        for (a, what) in [(CloudSync.Held.none, "none"), (.unknown, "unknown"), (.pin("1234"), "pin")] { try eachLook({ let s = CloudSync(); s.isSealReady = true; s.answer = a; s.delay = 400; return s }) { view, _, name, large in
            tap(.tapUnlock); wait(view, 0.1); tap(.tapBack); wait(view, 1)
            let found = try readAll(view, "x5" + name, large).joined(separator: " ")
            XCTAssertTrue(found.contains("passphrase") && !found.contains("synced") && !found.contains("read"), "LATE \(what) \(name): \(found)"); XCTAssertEqual(Said.words, [], "said")
        } }
    }

    /// 250 points are what the keyboard leaves on the smallest phone.
    func testWhatWentWrongIsSeen() throws {
        for classic in [false, true] { for size in [CGSize(width: 320, height: 250), CGSize(width: 402, height: 440)] { for large in [false, true] {
            let name = "wrong-\(classic ? "classic" : "studio")-\(Int(size.width))-\(large ? "largest" : "usual")"
            let view = page(size, classic: classic, large: large, name: "Alexandria-Josephine Fairweather")
            for turn in 1...2 {
                NotificationCenter.default.post(name: .tapUnlock, object: "\(Self.windows.count - 1)")
                wait(view, 1)
                let found = try read(view, name).joined(separator: " ")
                for word in ["That", "code", "isn't", "right", "Try", "again"] { XCTAssertTrue(found.contains(word), "\(name), \(turn), \(word): \(found)") }
                XCTAssertEqual(Said.words, Array(repeating: "That code isn't right. Try again.", count: turn), name)
            }
        } } }
    }
}

// MARK: What the page asks of the rest of Pier

extension Notification.Name { static let tapUnlock = Notification.Name("tapUnlock"), tapBack = Notification.Name("tapBack"), tapIn = Notification.Name("tapIn") }
enum Opens { nonisolated(unsafe) static var page = ArrivedLockSheet.Page.code; nonisolated(unsafe) static var step: UnlockStep? }
enum Said { nonisolated(unsafe) static var words: [String] = [] }
/// In place of the system's, which can't be listened to.
enum AccessibilityNotification { struct Announcement { let text: AttributedString; init(_ text: AttributedString) { self.text = text }; func post() { Said.words.append(String(text.characters)) } } }
enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
typealias UIFont = NSFont
enum UIPasteboard { static let general = Board(); final class Board { var string: String? } }
enum Studio { nonisolated(unsafe) static var on = true; static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now } }
extension Color { static let ink = Color.white, inkMuted = Color(white: 0.7), danger = Color.red, accent = Color.orange, onAccent = Color.black, elevated = Color.gray, edgeSoft = Color.gray }
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) }
    static func displayPoints(_ size: CGFloat) -> CGFloat { size * min(TextScale.now, 1.5) }
    static func display(_ size: CGFloat) -> Font { displayExactly(displayPoints(size)) }
    static func displayExactly(_ size: CGFloat) -> Font { .system(size: size, weight: .medium, design: .serif) }
}
extension View { func harborList() -> some View { self }; func harborRows() -> some View { self }; func settingsField() -> some View { self } }
struct Profile: Identifiable { let id: String, name: String; var isKid = false }
enum CastHere { static let name = "iPhone" }
enum Haptics { static func warn() {}; static func success() {} }
enum ProfileLocks { static func list(_ names: [String]) -> String { names.joined(separator: " and ") }; static let lastWay = "None of these works" }
enum CloudSeal { static let shortest = 8 }
enum PinTries {
    static func wait(_ record: String) -> Double { 0 }
    static func note(isRight: Bool, _ record: String) {}
}
struct RecoveryCode: Sendable { var hash = Data([1]); init(_ words: String = "") {}; static func make() -> String { "K7QM-2XRT-9WBN-4HVC" }; static func plain(_ text: String) -> String? { text }; func fits(_ text: String) -> Bool { false } }
enum UnlockStep: Equatable { case refused, over, offline, waiting, open, stopped(Date), runs(Date, String?); func isDue(at now: Date) -> Bool { false } }
struct LockVisit { var now: Int? { 0 }; let isAway = false; func change(isAway: Bool) {}; func lets(_ step: UnlockStep, askedIn visit: Int?) -> Bool { step == .open } }
struct SignInCode { let user: String, address: URL }
@MainActor @Observable final class CloudSync {
    enum Seal { case wrong, ready }
    enum Held { case pin(String), none, unknown }
    var isSignedIn = true
    var problem: String?
    @ObservationIgnored let isStarting = false
    @ObservationIgnored var isUnlocking = false
    @ObservationIgnored var right: Bool?
    @ObservationIgnored var answer = Held.none
    @ObservationIgnored var delay = 0
    @ObservationIgnored var hasCode = true
    @ObservationIgnored var looks = 0
    @ObservationIgnored let hasPassphrase = true
    var isSealReady = false
    @ObservationIgnored var sealState = Seal.ready
    @ObservationIgnored let code: SignInCode? = nil
    @ObservationIgnored var needsNew = false
    @ObservationIgnored let newSignIn: String? = nil
    func signIn(for id: String) {}
    func forgetNewSignIn() {}
    func wasUnlocked(_ id: String) {}
    func needsNewSignIn(for id: String) -> Bool { needsNew }
    func openTogether(with id: String, named: [String]) -> Int { 1 }
    func keep(_ code: RecoveryCode, for id: String) {}
    func cancelSignIn() {}
    func unlock(_ words: String) { if right == true { isSealReady = true } else if right == false { sealState = .wrong } }
    func recoveryCode(of id: String) -> RecoveryCode? { hasCode ? RecoveryCode() : nil }
    func heldPin(of id: String) async -> Held { looks += 1; let ms = delay, a = answer; await Task.detached { try? await Task.sleep(for: .milliseconds(ms)) }.value; return a }
    func askToOpen(_ id: String, for target: String) async -> UnlockStep { .waiting }
    func answerToAsking(_ id: String, for target: String) async -> UnlockStep { .waiting }
    func waitToOpen(_ id: String, for target: String, starts: Bool, with named: [String]? = nil, isHere: () -> Bool = { true }) async -> UnlockStep { .waiting }
}
@MainActor final class PhoneCloudHome { static let shared = PhoneCloudHome(); var sync = CloudSync() }
struct ProfileNote { let text: String }
@MainActor enum LostPin {
    enum Way: Equatable { case stays(String), cameBack, passcode }
    static var next = Way.passcode
    static func needsGrownUpFirst(_ profile: Profile) -> Bool { false }
    static func way(into profile: Profile) async -> Way { next }
    static var letsIn = false
    static func passes(_ profile: Profile) async -> Bool { try? await Task.sleep(for: .milliseconds(50)); return letsIn }
}
@MainActor final class ProfileStore {
    static let shared = ProfileStore()
    let active = Profile(id: "b", name: "Bo")
    /// Everybody's here has a lock, unless a test takes it off.
    var isOff = false, held: [String] = []
    var arrivedLocked: [String: Bool] { isOff ? [:] : Dictionary(uniqueKeysWithValues: (0..<1_000).map { ("\($0)", true) }) }
    typealias PinNote = ProfileNote
    /// The new ones that wait, and whether a PIN here counts for them.
    var profiles: [Profile] = [], counts = false
    var asking: [Profile] { profiles }
    func canApprove(_ id: String) -> Bool { counts }
    func together(with id: String, of named: [String]? = nil) -> [String] { named ?? profiles.map(\.id) }
    func approve(_ pin: String, for id: String, named: [String]) -> Bool { false }
    func approveWait(for id: String) -> Double { 0 }
    func asks(_ id: String) -> Bool { true }
    func grownUpPinNote(_ text: String) -> ProfileNote { ProfileNote(text: text) }
    func checkGrownUpPin(_ pin: String) -> Bool { false }
    func grownUpPinWait() -> Double { 0 }
    func isPinLost(_ id: String) -> Bool { true }
    func setPin(_ pin: String?, for id: String) -> Bool { false }
    func hasPin(_ id: String) -> Bool { false }
    func checkPin(_ pin: String, for id: String) -> Bool { false }
    func pinWait(for id: String) -> Double { 0 }
    var keeps = false
    func checksPin(of id: String) -> Bool { keeps }
    func setHeldPin(_ pin: String, for id: String) { held.append(pin) }
    func setPinAfterUnlock(_ pin: String, for id: String) -> Bool { false }
    func switchTo(_ id: String, parent: Bool) {}
}
struct ProfilePinSheet: View {
    init(title: String, note: ProfileNote, check: @escaping (String) -> Bool, wait: @escaping () -> Double, closes: Bool = true, onUnlocked: @escaping () -> Void) {}
    var body: some View { EmptyView() }
}
struct PinSetupSheet: View { init(isChange: Bool, done: @escaping (String) -> Void) {}; var body: some View { EmptyView() } }
extension View { func harborBackground() -> some View { background(.black) } }
struct UIFontMetrics { init(forTextStyle: NSFont.TextStyle) {}; func scaledValue(for size: CGFloat) -> CGFloat { size * (TextScale.now > 1 ? 3.1 : 1) } }
enum Radius { static let lg: CGFloat = 12 }
extension Animation { static func harbor(_ time: Double) -> Animation { .easeOut(duration: time) } }
