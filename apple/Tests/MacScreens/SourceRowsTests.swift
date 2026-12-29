import AppKit
import SwiftUI
import XCTest

/// The rows of the source page and of the download page grow at the largest text sizes, break no word there, and are as they
/// were at the usual sizes.
@MainActor
final class SourceRowsTests: XCTestCase {
    private let widths: [CGFloat] = [288, 343, 370]
    private let best = ScoredStream(res: "4K", hdr: "DV+HDR10", tier: .uhdDv, rest: ["HEVC", "Atmos", "7.1", "REMUX"], size: "13 GB", file: "The.General.1963.2160p.BluRay.REMUX.DV.HDR10.HEVC.TrueHD.7.1.Atmos-LONGGROUP.mkv", isCached: true)
    private let plain = ScoredStream(res: "1080p", hdr: nil, tier: .p1080, rest: ["AVC", "DTS-HD MA", "5.1", "BluRay"], size: "12 GB", file: "The.General.1963.1080p.BluRay.mkv", isCached: false)
    private func size(_ view: some View, _ type: DynamicTypeSize, _ width: CGFloat) -> CGSize {
        TextScale.now = type.isAccessibilitySize ? 3.1 : type == .xxxLarge ? 1.35 : 1
        return NSHostingController(rootView: view.dynamicTypeSize(type)).sizeThatFits(in: CGSize(width: width, height: 10_000))
    }

    func testTheRowsGrowAndStayInsideTheScreen() {
        for studio in [true, false] {
            Studio.on = studio
            for width in widths {
                for s in [best, plain] {
                    let row = StreamRow(stream: s, isBest: true, isResolving: false) {}
                    let large = size(row, .accessibility5, width), usual = size(row, .large, width)
                    XCTAssertGreaterThan(large.height, usual.height * 1.7, "\(studio) \(width)")
                    XCTAssertLessThanOrEqual(large.width, width)
                    XCTAssertLessThan(large.height, 480, "\(studio) \(width)")
                }
            }
        }
    }

    func testNoWordIsBroken() {
        TextScale.now = 3.1
        for studio in [true, false] {
            Studio.on = studio
            for word in ["DV+HDR10", "2160p", "BluRay,", "Portuguese,", "grown-up."] {
                let longest = WholeWords.longestWord(word, points: Studio.points(Studio.bodySize))
                XCTAssertLessThan(longest, 288 - 24 - 38, word)
            }
        }
    }

    /// The classic letters have one size at all the usual text sizes.
    func testTheUsualSizesAreAsTheyWere() {
        for (scale, wanted) in [(CGFloat(0.85), CGFloat(13)), (1, 13), (1.35, 13), (1.65, 21.45), (3.1, 28.6)] {
            TextScale.now = scale
            XCTAssertEqual(Studio.steadyPoints(13), wanted, accuracy: 0.01)
        }
        Studio.on = false
        for width in widths {
            let row = StreamRow(stream: plain, isBest: false, isResolving: false) {}
            XCTAssertEqual(size(row, .large, width), size(row, .xxxLarge, width))
            let download = DownloadRow(title: "720p", detail: "Good, and quick to download", size: "10 GB")
            XCTAssertEqual(size(download, .large, width), size(download, .xxxLarge, width))
            XCTAssertGreaterThan(size(download, .accessibility5, width).height, size(download, .large, width).height * 2)
        }
    }

    /// BUG 849: a child who can play none of the sources gets the one line with the lock, no list that repeats it.
    func testAChildWithNothingToPlayGetsNoList() {
        defer { PlaybackBuilder.plays = { _ in true } }
        PlaybackBuilder.plays = { _ in false }
        XCTAssertTrue(StreamPickerView.childFindsNothing(.init(all: [best, plain], rejected: [])))
        XCTAssertTrue(StreamPickerView.childFindsNothing(.init(all: [], rejected: [1])))
        XCTAssertFalse(StreamPickerView.childFindsNothing(.init(all: [], rejected: [])), "nothing came at all, which has its own words")
        PlaybackBuilder.plays = { $0.behaviorHints?.filename?.contains("1080p") == true }
        XCTAssertFalse(StreamPickerView.childFindsNothing(.init(all: [best, plain], rejected: [])), "one of them plays")
    }

    /// Where the line over the list says to ask a grown-up, a row that can't be played doesn't say it again.
    func testARowDoesNotRepeatTheLineOverTheList() {
        defer { PlaybackBuilder.plays = { _ in true } }
        for studio in [true, false] {
            Studio.on = studio
            for type in [DynamicTypeSize.large, .accessibility5] {
                PlaybackBuilder.plays = { _ in true }
                let playable = size(childsRow(plain, saysWhy: true), type, 343).height
                PlaybackBuilder.plays = { _ in false }
                XCTAssertGreaterThan(size(childsRow(plain, saysWhy: true), type, 343).height, playable + 5, "\(studio) \(type)")
                XCTAssertEqual(size(childsRow(plain, saysWhy: false), type, 343).height, playable, accuracy: 0.5, "\(studio) \(type)")
            }
        }
    }

    /// PICTURES=folder run.sh SourceRowsTests draws the rows on three phones.
    func testDrawPictures() throws {
        guard let folder = ProcessInfo.processInfo.environment["PICTURES"] else { throw XCTSkip("only when asked") }
        for studio in [true, false] {
            Studio.on = studio
            for (text, type) in [("largest", DynamicTypeSize.accessibility5), ("usual", .large)] {
                for width in widths {
                    TextScale.now = type.isAccessibilitySize ? 3.1 : 1
                    let page = VStack(alignment: .leading, spacing: 10) {
                        StreamRow(stream: best, isBest: true, isResolving: false) {}
                        StreamRow(stream: plain, isBest: false, isResolving: false) {}
                        DownloadRow(title: "720p", detail: "Good, and quick to download", size: "10 GB")
                    }
                    let area = CGSize(width: width + 32, height: text == "largest" ? 1000 : 330)
                    let host = NSHostingView(rootView: page.padding(16).frame(width: area.width, height: area.height, alignment: .top).background(.black).dynamicTypeSize(type))
                    host.frame = CGRect(origin: .zero, size: area)
                    host.layoutSubtreeIfNeeded()
                    let picture = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
                    host.cacheDisplay(in: host.bounds, to: picture)
                    try XCTUnwrap(picture.representation(using: .png, properties: [:])).write(to: URL(fileURLWithPath: folder).appending(path: "sources-\(studio ? "studio" : "classic")-\(Int(width) + 32)-\(text).png"))
                }
            }
        }
    }
}

// MARK: What the files ask of the rest of Pier

typealias UIFont = NSFont
extension Color { static let ink = Color.white, inkMuted = Color.gray, inkSubtle = Color.gray, elevated = Color(white: 0.2), surface = Color(white: 0.12), edgeSoft = Color(white: 0.3), accent = Color.orange, danger = Color.red, onAccent = Color.black }

enum TextScale { nonisolated(unsafe) static var now: CGFloat = 1 }
struct UIFontMetrics {
    static let `default` = UIFontMetrics()
    func scaledValue(for size: CGFloat) -> CGFloat { size * TextScale.now }
}
enum Studio {
    nonisolated(unsafe) static var on = true
    static let metaSize: CGFloat = 13, labelSize: CGFloat = 14, bodySize: CGFloat = 15, microSize: CGFloat = 11, sectionSize: CGFloat = 19
}
enum Radius { static let md: CGFloat = 10, lg: CGFloat = 14 }
struct PressScale: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
extension ButtonStyle where Self == PressScale { static var pressScale: PressScale { PressScale() } }
enum KidsGate { static let isActive = true }
enum NothingStarts { static let message = "Ask a grown-up." }
enum PlaybackBuilder { nonisolated(unsafe) static var plays: (AddonStream) -> Bool = { _ in true }; static func canTry(_ s: AddonStream) -> Bool { plays(s) } }
struct RankedStreams { let all: [ScoredStream], rejected: [Int] }
enum StreamTier { case uhdDv, uhdHdr, uhd, p1080Hdr, p1080, p720, sd, rough }
struct AddonStream {
    struct Hints { var filename: String? }
    var addonName = "", name: String?, behaviorHints: Hints?, title: String?, description: String?
}
struct ScoredStream {
    struct Name { var label: String }
    struct Parsed { var resolution: Name, hdr: Name?; var voice = SourceVoice(), origin = SourceOrigin.torrent }
    let parsed: Parsed, stream: AddonStream, tier: StreamTier, badges: [String], size: String, isCached: Bool, headline = ""
    init(res: String, hdr: String?, tier: StreamTier, rest: [String], size: String, file: String, isCached: Bool) {
        parsed = Parsed(resolution: Name(label: res), hdr: hdr.map { Name(label: $0) })
        stream = AddonStream(behaviorHints: .init(filename: file))
        (self.tier, self.size, self.isCached) = (tier, size, isCached)
        badges = [res] + (hdr.map { [$0] } ?? []) + rest
    }
    func detailLine(forChild: Bool) -> String { size + " · Multi, English, German, French" }
}
extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }
