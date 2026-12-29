import AppKit
import SwiftUI
import Vision
import XCTest

/// The private key of a computer's streaming server is never in a backup file (BUG 813, rule 4). The key here is made up.
@MainActor
final class ServerKeyBackupTests: XCTestCase {
    private let key = "MADEUPKEY7QXW"

    private func file(_ address: String) throws -> String {
        let settings = AppSettings(); settings.streamingServerURL = address; settings.tmdbKey = "other"
        return String(decoding: try JSONEncoder().encode(SettingsSnapshot(settings)), as: UTF8.self)
    }

    func testTheKeyStaysOut() throws {
        for address in ["http://192.168.1.5:11470/\(key)", "192.168.1.5:11470/\(key)/", "  http://my-mac.local:11470/\(key)  ", "https://me:\(key)@home.example",
                        "http://192.168.1.5:11470?k=\(key)", "http://192.168.1.5:11470/#\(key)", "HTTP://[fd00::5]:11470/\(key)"] {
            let text = try file(address)
            XCTAssertFalse(text.contains(key), address); XCTAssertFalse(text.contains("11470"), address)
            XCTAssertTrue(text.contains("other"), "the rest is in it")
        }
    }

    func testAnAddressWithoutAKeyStaysIn() throws {
        for address in ["http://192.168.1.5:11470", "192.168.1.5:11470/", "http://[fd00::5]:11470", "my-mac.local:11470"] {
            let settings = AppSettings(); settings.streamingServerURL = address
            let read = try JSONDecoder().decode(SettingsSnapshot.self, from: JSONEncoder().encode(SettingsSnapshot(settings)))
            XCTAssertEqual(read.streamingServerURL, address)
        }
    }

    func testARestoreKeepsTheAddressThatIsThere() throws {
        let settings = AppSettings(); settings.streamingServerURL = "http://192.168.1.5:11470/\(key)"
        let saved = SettingsSnapshot(settings)
        settings.streamingServerURL = "http://192.168.1.5:11470/NEWER"
        saved.apply(to: settings)
        XCTAssertEqual(settings.streamingServerURL, "http://192.168.1.5:11470/NEWER")
    }
}

extension ServerKeyBackupTests {
    private static let key = "MADEUPKEY7QXW"
    /// Mistyped before the key (BUG 905): it can't be told where the computer's address ends.
    static let mistyped = ["http://192.168.1.5:11470\\\(key)", "192.168.1.5:11470:\(key)", "http://192.168.1.5\\\(key)", "http://192.168.1.5:\(key)", "http://192.168.1.5:11470\(key)", "http://192.168.1.5\(key)", "http://my-mac.local:11470 \(key)",
                           "http:\\\\192.168.1.5:11470\\\(key)", "http:/192.168.1.5:11470\\\(key)", "http://192.168.1.5,11470\\\(key)", "http://192.168.1.5:11470@\(key)", "http://[fd00::5]:11470\\\(key)", "http://nas:114700\(key)"]
    static let clean = ["http://192.168.1.5:11470", "192.168.1.5:11470/", "http://[fd00::5]:11470", "my-mac.local:11470", "https://home.example", "nas", "5tb-nas:11470", "http://my_mac.local.:11470", "HTTP://NAS:80"]

    func testAMistypedAddressStaysOutAndIsAskedForAgain() throws {
        for address in Self.mistyped {
            XCTAssertFalse(try file(address).contains("QXW"), address)
            let from = AppSettings(); from.streamingServerURL = address
            let read = try JSONDecoder().decode(SettingsSnapshot.self, from: JSONEncoder().encode(SettingsSnapshot(from)))
            // It is no answer to the question either.
            for here in ["", address] {
                let to = AppSettings(); to.streamingServerURL = here
                read.apply(to: to)
                XCTAssertTrue(to.streamingServerNeedsKey, address)
                to.streamingServerURL = address
                XCTAssertTrue(to.streamingServerNeedsKey, address)
                to.streamingServerURL = "http://192.168.1.5:11470/\(Self.key)"
                XCTAssertFalse(to.streamingServerNeedsKey, address)
            }
        }
        for address in Self.clean { XCTAssertTrue(try file(address).contains(address.replacingOccurrences(of: "/", with: "\\/")), address) }
    }

    private var words: String { "Add your streaming server's address again. Its private key isn't kept in backups." }

    /// Said only where the backup had one and none with a key is here, until one is saved.
    func testARestoreAsksForTheAddressAgain() throws {
        for (had, here, asks) in [("http://192.168.1.5:11470/\(key)", "", true), ("http://192.168.1.5:11470/\(key)", "http://192.168.1.5:11470", true),
                                  ("http://192.168.1.5:11470/\(key)", "http://192.168.1.5:11470/NEWER", false), ("http://192.168.1.5:11470", "", false), ("", "", false)] {
            let from = AppSettings(); from.streamingServerURL = had
            let read = try JSONDecoder().decode(SettingsSnapshot.self, from: JSONEncoder().encode(SettingsSnapshot(from)))
            let to = AppSettings(); to.streamingServerURL = here
            read.apply(to: to)
            XCTAssertEqual(to.streamingServerNeedsKey, asks, "\(had), \(here)")
            to.streamingServerURL = "http://192.168.1.9:11470"
            XCTAssertEqual(to.streamingServerNeedsKey, asks, "one without a key doesn't answer it")
            to.streamingServerURL = "http://192.168.1.9:11470/ANOTHER"
            XCTAssertFalse(to.streamingServerNeedsKey)
        }
        XCTAssertEqual(ServerKey.again, words)
    }

    func testTheHintStandsUnderTheField() throws {
        for classic in [false, true] { for large in [false, true] { for asks in [true, false] {
            Studio.on = !classic; TextScale.now = large ? 2.4 : 1
            let settings = AppSettings(); settings.streamingServerNeedsKey = asks; settings.streamingServerURL = "http://192.168.1.5:11470"
            let name = "\(asks ? "hint" : "none")-\(classic ? "classic" : "studio")-320-\(large ? "largest" : "usual")"
            let page = VStack(alignment: .leading, spacing: 22) {
                StreamingServerSection(settings: settings)
                if asks { StatusLine(kind: .success, text: "Backup imported: settings, 4 add-ons and 12 library titles. " + ServerKey.again) }
            }.buttonStyle(.plain).textFieldStyle(.plain).padding(20).frame(width: 320).background(.black).environment(\.colorScheme, .dark).dynamicTypeSize(large ? .accessibility5 : .large)
            let view = NSHostingView(rootView: page); view.frame = CGRect(origin: .zero, size: view.fittingSize)
            let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: true)
            window.isReleasedWhenClosed = false; window.contentView = view
            view.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date() + 0.2)
            let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: picture)
            if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
                try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "server-\(name).png"))
            }
            let request = VNRecognizeTextRequest(); request.recognitionLanguages = ["en-US"]; request.usesLanguageCorrection = false
            try VNImageRequestHandler(cgImage: XCTUnwrap(picture.cgImage)).perform([request])
            let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            XCTAssertFalse(lines.contains { $0.contains("Reachable") }, name)
            // Twice: under the field and with the result.
            for word in ["streaming", "address", "private", "backups."] {
                let found = lines.joined(separator: " ").components(separatedBy: word).count - 1
                if asks { XCTAssertGreaterThanOrEqual(found, 2, "\(name), \(word): \(lines)") } else { XCTAssertEqual(word == "backups." ? found : 0, 0, name) }
            }
        } } }
    }
}

// MARK: Large text (BUG 912 and 913)

extension ServerKeyBackupTests {
    private func picture(_ page: some View, _ name: String) throws -> NSBitmapImageRep {
        let view = NSHostingView(rootView: page.buttonStyle(.plain).textFieldStyle(.plain).padding(20).frame(width: 320).background(.black)
            .environment(\.colorScheme, .dark).dynamicTypeSize(TextScale.now > 1 ? .accessibility5 : .large))
        view.frame = CGRect(origin: .zero, size: view.fittingSize)
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false; window.contentView = view
        view.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date() + 0.2)
        let picture = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: picture)
        if let folder = ProcessInfo.processInfo.environment["PICTURES"] {
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "page-\(name).png"))
        }
        return picture
    }

    func testTheButtonAndItsAnswerKeepTheirWordsWhole() throws {
        for classic in [false, true] { for (answer, word) in [(StreamingServerSection.Probe.idle, "connection"), (.reachable, "Reachable"), (.unreachable, "Unreachable")] {
            Studio.on = !classic; TextScale.now = 3.1
            let settings = AppSettings(); settings.streamingServerURL = "http://192.168.1.5:11470"
            let shown = try picture(StreamingServerSection(settings: settings, probe: answer), "\(word)-\(classic ? "classic" : "studio")")
            let request = VNRecognizeTextRequest(); request.recognitionLanguages = ["en-US"]; request.usesLanguageCorrection = false
            try VNImageRequestHandler(cgImage: XCTUnwrap(shown.cgImage)).perform([request])
            let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            for whole in ["connection", word] { XCTAssertTrue(lines.contains { $0.contains(whole) }, "\(whole), classic \(classic): \(lines)") }
        } }
    }

    /// The page is grey, so a coloured letter is a link.
    func testTheExampleIsNoLink() throws {
        for classic in [false, true] { for scale in [1, 3.1] {
            Studio.on = !classic; TextScale.now = scale
            let shown = try picture(StreamingServerSection(settings: AppSettings()), "example-\(classic ? "classic" : "studio")-\(scale)")
            var coloured = 0
            for y in 0..<shown.pixelsHigh { for x in 0..<shown.pixelsWide {
                guard let c = shown.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
                if max(c.redComponent, c.greenComponent, c.blueComponent) - min(c.redComponent, c.greenComponent, c.blueComponent) > 0.2 { coloured += 1 }
            } }
            XCTAssertEqual(coloured, 0, "classic \(classic), \(scale)")
        } }
    }

    func testTheHeadingGrowsInBothLooks() throws {
        for classic in [false, true] {
            Studio.on = !classic
            func height(_ scale: CGFloat) -> CGFloat { TextScale.now = scale; return NSHostingView(rootView: SettingsHeader("Data").fixedSize()).fittingSize.height }
            XCTAssertGreaterThan(height(3.1), height(1) * 1.5, "classic \(classic)")
        }
    }
}

// MARK: What the settings and the page are made of

enum Studio { nonisolated(unsafe) static var on = true; static func points(_ size: CGFloat) -> CGFloat { size * min(TextScale.now, 2.2) } }
enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
enum Haptics { static func warn() {}; static func success() {} }
extension Color { static let ink = Color.white, inkMuted = Color(white: 0.7), inkSubtle = Color(white: 0.5), danger = Color.red, success = Color.green }
extension Animation { static func harbor() -> Animation { .default } }
extension View { func harborRows() -> some View { self } }
typealias UIFont = NSFont
/// The phone's own styles at its largest text size.
struct UIFontMetrics { init(forTextStyle: NSFont.TextStyle) {}; func scaledValue(for size: CGFloat) -> CGFloat { size * (TextScale.now > 1 ? 3.1 : 1) } }
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * min(TextScale.now, 2.2), weight: weight) }
    static func steady(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { studio(size, weight) }
}

enum AccentPreset: String, Codable { case amber }
enum QualityCap: String, Codable { case any }
struct StreamCustomFilter: Codable, Identifiable { var id: String }
