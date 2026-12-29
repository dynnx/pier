import AppKit
import SwiftUI
import XCTest

/// Settings rows and the PIN pages never break a word at the largest text sizes, and are as they were at the usual ones.
@MainActor
final class SettingsRowTests: XCTestCase {
    /// What the list leaves for a row beside its arrow, on phones 320, 375 and 402 points wide.
    private let widths: [CGFloat] = [200, 255, 282]
    private func height(_ view: some View, _ size: DynamicTypeSize, _ width: CGFloat) -> CGFloat {
        TextScale.now = size.isAccessibilitySize ? 2.2 : 1
        return NSHostingController(rootView: view.dynamicTypeSize(size)).sizeThatFits(in: CGSize(width: width, height: 10_000)).height
    }
    private func row(_ title: String, _ detail: String = "Up", _ value: String? = nil) -> SettingsLinkLabel {
        SettingsLinkLabel(title: title, detail: detail, symbol: "bolt", value: value)
    }

    func testNoWordIsBroken() {
        for studio in [true, false] {
            Studio.on = studio
            for width in widths {
                // A broken word would add a line.
                XCTAssertLessThanOrEqual(height(row("Debrid services"), .accessibility5, width), height(row("Up\nup"), .accessibility5, width), "\(studio) \(width)")
                for word in ["AllDebrid,", "Premiumize", "Debrid-Link,", "Notifications", "subtitles", "authorization"] {
                    XCTAssertLessThanOrEqual(height(row("Up", word), .accessibility5, width), height(row("Up", word.contains("-") ? "Up\nup" : "Up"), .accessibility5, width), "\(studio) \(width) \(word)")
                }
            }
        }
    }

    func testARowStandsApartFromTheNextOneAtTheLargestText() {
        let row = SettingsRowStack { Color.red.frame(width: 10, height: 10); Color.red.frame(width: 10, height: 10) }
        XCTAssertEqual(height(row, .accessibility1, 200), 46)     // 6 inside, 10 over and under it
        XCTAssertEqual(height(row, .xxxLarge, 200), 10)
    }

    func testServersAndTheYearKeepTheirWordsWhole() {
        for studio in [true, false] {
            Studio.on = studio
            for width in widths {
                for word in ["Audiobookshelf", "Fellowship", "Livingroom"] {
                    XCTAssertLessThanOrEqual(height(ServerRow(title: word, detail: "Up"), .accessibility5, width), height(ServerRow(title: "Up", detail: "Up"), .accessibility5, width), "\(studio) \(width) \(word)")
                    XCTAssertLessThanOrEqual(height(YearRow(title: word, detail: "Up"), .accessibility5, width), height(YearRow(title: "Up", detail: "Up"), .accessibility5, width), "\(studio) \(width) \(word)")
                }
                XCTAssertLessThanOrEqual(height(ServerRow(title: "Up", detail: "Audiobooks"), .accessibility5, width), height(ServerRow(title: "Up", detail: "Up"), .accessibility5, width), "\(studio) \(width)")
            }
        }
    }

    // MARK: Choices and switches (BUG 914)

    func testAChoiceOrSwitchKeepsItsWordsWhole() {
        for studio in [true, false] {
            Studio.on = studio
            for width in [CGFloat(256), 311, 338] {
                func words(_ title: String, _ detail: String) -> CGFloat { height(SettingLabel(title: title, detail: detail), .accessibility5, width) }
                for word in ["landscape", "Notifications", "recommendations"] { XCTAssertLessThanOrEqual(words(word, "Up"), words("Up", "Up"), "\(studio) \(width) \(word)") }
                for word in ["automatically", "authorization"] { XCTAssertLessThanOrEqual(words("Up", word), words("Up", "Up"), "\(studio) \(width) \(word)") }
            }
        }
    }

    private func toggle(_ title: String) -> some View { SettingToggle(title: title, detail: "Up", isOn: .constant(true)).modifier(StudioToggles()) }

    func testASwitchStandsUnderTheWordsOnlyInASettingsRowAtTheLargestText() {
        for studio in [true, false] {
            Studio.on = studio
            for width in [CGFloat(256), 311, 338] {
                let words = SettingLabel(title: "Open in landscape", detail: "Up"), row = toggle("Open in landscape")
                let under = height(row.environment(\.isSettingsRow, true), .accessibility5, width) - height(words, .accessibility5, width)
                XCTAssertGreaterThan(under, 40, "\(studio) \(width)")          // the switch, 6 over it, 10 around the row
                XCTAssertLessThan(under, 60, "\(studio) \(width)")
                // The player's panels and the menus keep theirs, and so does every row at the usual sizes.
                XCTAssertGreaterThanOrEqual(height(row, .accessibility5, width), height(words, .accessibility5, width - 58), "\(studio) \(width)")
                for size in [DynamicTypeSize.xSmall, .large, .xxxLarge] { XCTAssertEqual(height(row.environment(\.isSettingsRow, true), size, width), height(row, size, width), "\(studio) \(width)") }
            }
        }
    }

    func testTheChosenValueStandsUnderTheWordsOnlyAtTheLargestText() {
        for studio in [true, false] {
            Studio.on = studio
            for width in [CGFloat(256), 311, 338] {
                let label = SettingLabel(title: "Stall wait", detail: "Up")
                let row = SettingPicker(selection: .constant(20)) { ForEach([10, 20], id: \.self) { Text("\($0) seconds").tag($0) } } label: { label }
                let plain = Picker(selection: .constant(20)) { ForEach([10, 20], id: \.self) { Text("\($0) seconds").tag($0) } } label: { label }
                XCTAssertGreaterThan(height(row, .accessibility5, width), height(label, .accessibility5, width) + 30, "\(studio) \(width)")
                for size in [DynamicTypeSize.xSmall, .large, .xxxLarge] { XCTAssertEqual(height(row, size, width), height(plain, size, width), "\(studio) \(width)") }
            }
        }
    }

    /// On a phone 320 points wide, beside the cover and the button.
    func testWhyADownloadFailedIsNeverCut() {
        let line = Text("This can't be downloaded right now. Ask a grown-up.").font(.system(size: 12.5))
        let whole = height(line.fixedSize(horizontal: false, vertical: true), .large, 130)
        XCTAssertEqual(height(line.modifier(DownloadDetailLines(lines: 2, failed: true)), .large, 130), whole)
        XCTAssertLessThan(height(line.modifier(DownloadDetailLines(lines: 2, failed: false)), .large, 130), whole)
    }

    func testTheNoteUnderATileNeverStartsALineWithTheComma() {
        for width in [CGFloat(100), 110, 160] {
            func note(_ text: String) -> CGFloat { height(WholeWords(text, style: .footnote, 13, usual: .footnote), .accessibility5, width) }
            for word in ["Banner,", "available"] { XCTAssertLessThanOrEqual(note(word), note("Up"), "\(width) \(word)") }
        }
    }

    func testTheValueStandsUnderTheWordsOnlyAtTheLargestText() {
        Studio.on = true
        for width in widths {
            XCTAssertGreaterThan(height(row("Debrid", "Up", "None"), .accessibility5, width), height(row("Debrid"), .accessibility5, width) + 20)
            for size in [DynamicTypeSize.xSmall, .large, .xxxLarge] { XCTAssertEqual(height(row("Debrid", "Up", "None"), size, width), height(row("Debrid"), size, width)) }
        }
    }

    func testThePinPagesKeepTheirWordsWhole() {
        for studio in [true, false] {
            Studio.on = studio
            for width in [CGFloat(150), 185, 244] {
                XCTAssertLessThanOrEqual(height(PinTitle("Nosferatu"), .accessibility5, width), height(PinTitle("Up"), .accessibility5, width), "\(studio) \(width)")
                func button(_ name: String) -> some View { Button {} label: { PinButtonName(name) }.buttonStyle(AccentButtonStyle()) }
                for name in ["Unlock", "Continue"] { XCTAssertLessThanOrEqual(height(button(name), .accessibility5, width), height(button("Up"), .accessibility5, width), "\(studio) \(width) \(name)") }
            }
        }
    }

    /// PICTURES=folder run.sh SettingsRowTests draws the rows on three phones and the PIN page of a small one held sideways.
    func testDrawPictures() throws {
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { throw XCTSkip("only when asked") }
        func draw(_ name: String, _ view: some View, _ size: CGSize, _ type: DynamicTypeSize) throws {
            TextScale.now = type.isAccessibilitySize ? 2.2 : 1
            let host = NSHostingView(rootView: view.frame(width: size.width, height: size.height, alignment: .top).background(.black).dynamicTypeSize(type))
            host.frame = CGRect(origin: .zero, size: size)
            host.layoutSubtreeIfNeeded()
            let picture = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
            host.cacheDisplay(in: host.bounds, to: picture)
            try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: name + ".png"))
        }
        for studio in [true, false] {
            Studio.on = studio
            let look = studio ? "studio" : "classic"
            for (text, type) in [("largest", DynamicTypeSize.accessibility5), ("usual", .large)] {
                for (phone, width) in zip([320, 375, 402], widths) {
                    let rows = VStack(alignment: .leading, spacing: 14) {
                        row("Add-ons", "Sources, catalogs and subtitles", "2")
                        row("Debrid services", "Real-Debrid, TorBox, AllDebrid, Premiumize or Debrid-Link, so torrent streams play instantly", "None")
                    }
                    try draw("settings-\(look)-\(phone)-\(text)", HStack(spacing: 10) { rows; Image(systemName: "chevron.right").foregroundStyle(.gray) }.frame(width: width + 24).padding(.top, 16),
                             CGSize(width: CGFloat(phone), height: text == "largest" ? 900 : 200), type)
                }
                let page = PinPage {
                    PinTitle("Nosferatu", classic: 26)
                    Text("Ask a grown-up to enter the parent PIN.").font(.studio(15)).foregroundStyle(Color.inkMuted)
                } entry: {
                    Button {} label: { PinButtonName("Unlock") }.buttonStyle(AccentButtonStyle()).frame(maxWidth: 320)
                }
                try draw("pin-\(look)-sideways-\(text)", page.environment(\.testHeight, .compact), CGSize(width: 568, height: 288), type)
            }
        }
    }
}

// MARK: What the files ask of the rest of Pier

enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
typealias UIFont = NSFont
struct UIFontMetrics {
    init(forTextStyle: NSFont.TextStyle) {}
    func scaledValue(for size: CGFloat) -> CGFloat { size * (TextScale.now > 1 ? 3.1 : 1) }
}
extension Font {
    static func studio(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * TextScale.now, weight: weight) }
    static func displayPoints(_ size: CGFloat) -> CGFloat { size * min(TextScale.now, 1.5) }
    static func displayExactly(_ size: CGFloat) -> Font { .system(size: size, weight: .medium, design: .serif) }
}
enum Studio {
    nonisolated(unsafe) static var on = true
    static let metaSize: CGFloat = 13, labelSize: CGFloat = 14, bodySize: CGFloat = 15
    static func points(_ size: CGFloat) -> CGFloat { size * TextScale.now }
}
enum Radius { static let lg: CGFloat = 12 }
extension Animation { static func harbor(_ time: Double) -> Animation { .easeOut(duration: time) }; static var studioBase: Animation { .harbor(0.22) } }
enum Haptics { static func select() {} }
struct RGBA { var luminance = 0.4; init(_ color: Color) {} }   // the accent here is orange
extension Color { static let ink = Color.white, inkMuted = Color.gray, inkSubtle = Color.gray, elevated = Color(white: 0.2), edgeSoft = Color(white: 0.3), accent = Color.orange, onAccent = Color.black, raised = Color(white: 0.3) }
extension EnvironmentValues { @Entry var testHeight: UserInterfaceSizeClass? = nil }

extension EnvironmentValues { @Entry var pinTitleScale: CGFloat = 1; @Entry var pinIsTight = false; @Entry var pinIsShort = false }
