@testable import Harbor
import XCTest

/// Where a source comes from: the same cases as `source-origin.test.ts` of the computers.
final class SourceOriginTests: XCTestCase {
    private let link = "https://proxy.test/play/abc", torrentID = String(repeating: "a", count: 40)
    private let gb: Int64 = 1 << 30
    private func isFile(_ said: SourceOrigin.Said) -> Bool { SourceKind.torrents.holds(SourceOrigin(said)) }

    /// Only two pictures as a name, a large remux over a proxy.
    func testTheCaseThatWasSeen() {
        var said = SourceOrigin.Said(url: link, name: "✨ 🎟️", details: "Harbour Lights 1990 2160p UHD BluRay REMUX MULTi VFF", addonID: "mix.one",
                                     addonName: "Mixed Shelf | Hosted", file: "Harbour.Lights.1990.MULTi.2160p.REMUX.mkv", size: 56 * gb)
        XCTAssertTrue(isFile(said))
        said.name = "✨ 🎫"
        XCTAssertEqual(SourceOrigin(said), .torrent)
        said.name = "✨"
        XCTAssertEqual(SourceOrigin(said), .unsure)
        (said.details, said.file) = ("4K", nil)
        XCTAssertEqual(SourceOrigin(said), .unsure)
    }

    func testATorrentThroughDebridIsATorrent() {
        let all: [SourceOrigin.Said] = [
            .init(infoHash: torrentID), .init(url: "magnet:?xt=urn:btih:" + torrentID), .init(url: link, trackers: ["tracker:udp://t.test:80"]),
            .init(url: "https://box.torbox.app/api/play/1"), .init(url: "https://12.download.real-debrid.com/d/X/file.mkv"),
            .init(url: "https://addon.test/resolve/realdebrid/x/1/file.mkv"), .init(url: link, name: "[RD+] Shelf 1080p"), .init(url: link, name: "[TB⚡] Shelf"),
            .init(url: link, name: "Shelf 🧲 TRB ⚡️ 2160p"), .init(url: link, name: "TorBox\n(Instant) (1080p)"),
            .init(url: link, group: "shelf|realdebrid|true|1080p"), .init(url: link, group: "comet|torbox|hash"),
            .init(url: link, title: "Harbour Lights\n👤 42 💾 2 GB"), .init(url: link, details: "Size: 4 GB | Type: Torrent | Seeders: 432"),
            .init(url: link, seeders: 12), .init(url: link, details: "Premiumize"), .init(url: link, details: "Offcloud ready"), .init(url: link, name: "⚡ Ready"),
            .init(url: "http://127.0.0.1:9000/" + torrentID + "/0"), .init(url: "http://192.168.1.5:11470/" + torrentID + "/0"),
            .init(url: "http://192.168.1.5:8090/stream/film.mkv?link=" + torrentID + "&index=1&play"),
        ]
        for said in all { XCTAssertEqual(SourceOrigin(said), .torrent, "\(said)") }
    }

    func testUsenetIsItsOwnThing() {
        let all: [SourceOrigin.Said] = [.init(nzbURL: "https://i.test/a.nzb"), .init(url: "https://members.easynews.com/dl/a.mkv"), .init(url: link, details: "Type: Usenet"),
                                        .init(url: link, group: "shelf|usenet|1080p")]
        for said in all {
            XCTAssertEqual(SourceOrigin(said), .usenet, "\(said)")
            XCTAssertTrue(isFile(said))
        }
    }

    func testAWebStreamIsOnline() {
        let all: [SourceOrigin.Said] = [
            .init(url: "https://cdn.test/a/master.m3u8", name: "Server 1 1080p"), .init(url: "https://cdn.test/a.mp4", name: "HD-1", title: "Episode 4 Sub"),
            .init(url: "https://cdn.test/a.mpd", name: "⚡ Fast server"), .init(externalURL: "https://site.test/watch/1", name: "Watch on the site"), .init(youTubeID: "abc"),
            .init(url: "https://cdn.test/a/master.m3u8", name: "Server 2", addonName: "AIOStreams"),
        ]
        for said in all { XCTAssertEqual(SourceOrigin(said), .online, "\(said)") }
    }

    func testATorrentBehindAPlainLinkIsNeverOnline() {
        let all: [SourceOrigin.Said] = [
            .init(url: link, name: "1080p", addonName: "Torrents+"), .init(url: link, name: "1080p", addonName: "Pirate Torrents"),
            .init(url: link, name: "1080p", addonID: "org.example.torrent"), .init(url: link, name: "RD 1080p"), .init(url: link, name: "(RD) Shelf"),
            .init(url: link, details: "S: 45 P: 3 1.4 GB"), .init(url: "https://x.example/" + torrentID + "/1/f.mkv"), .init(externalURL: "magnet:?xt=urn:btih:" + torrentID),
        ]
        for said in all { XCTAssertFalse(SourceOrigin(said).isOnline, "\(said)") }
    }
    /// Unsure is not under online, unless torrents are off: then it would be nowhere.
    func testWithTorrentsOffWhatDoesNotSayStaysToBeFound() {
        let file = SourceOrigin(.init(url: "https://films.example/f.mkv", title: "The.Film.1994.1080p.WEB-DL.x264-QUAY"))
        XCTAssertTrue(SourceKind.torrents.holds(file))
        XCTAssertFalse(SourceKind.online.holds(file))
        XCTAssertTrue(SourceKind.online.holds(file, torrentsOff: true))
        XCTAssertFalse(SourceKind.online.holds(.torrent, torrentsOff: true))
    }

    func testAPlainLinkOfAMixedAddonIsNotCalledOnline() { XCTAssertEqual(SourceOrigin(.init(url: link, name: "1080p", addonName: "AIOStreams")), .unsure) }

    func testNoneOfTheKnownFileAddonsIsOnline() {
        XCTAssertEqual(Self.samples.count, 17)
        for said in Self.samples { XCTAssertTrue(isFile(said), "\(said)") }
    }

    func testANameInWords() {
        XCTAssertEqual(SourceName.words("✨ 🎟️"), "")
        XCTAssertEqual(SourceName.words("🇺🇸 HD-1 ⚡"), "HD-1")
        XCTAssertEqual(SourceName.words("Shelf | 🎫"), "Shelf")
        XCTAssertEqual(SourceName.words("Полка 1"), "Полка 1")
        XCTAssertEqual(SourceName.words("👨‍👩‍👧 Family"), "Family")
        XCTAssertEqual(SourceName.server("✨ 🎟️\n4K", addon: "Shelf | Hosted"), "Shelf | Hosted")
        XCTAssertEqual(SourceName.server("HD-1 1080p\nmore", addon: "Shelf"), "HD-1")
    }

    private static let samples: [SourceOrigin.Said] = [
        .init(infoHash: "0000000000000000000000000000000000000001", name: "[TB⚡] Comet 1080p", title: "Show.Title.S01E01.1080p.WEB-DL.x264-GROUP\n💾 5.43 GB | 👤 42 | 🇬🇧", addonID: "community.comet", addonName: "Comet", group: "comet|torbox|hash|file"),
        .init(infoHash: "0000000000000000000000000000000000000002", name: "[RD⚡] Comet 4K", title: "Movie.Name.2024.2160p.HDR.WEB-DL.x265\n💾 18.2 GB | 👤 117", addonID: "community.comet", addonName: "Comet", group: "comet|realdebrid|hash|file"),
        .init(infoHash: "0000000000000000000000000000000000000003", name: "[TB⬇️] Comet 1080p", title: "Show.Title.S01E01.1080p.WEB-DL\n💾 5.43 GB | 👤 12", addonID: "community.comet", addonName: "Comet"),
        .init(infoHash: "0000000000000000000000000000000000000004", name: "[RD+] Jackettio 1080p", title: "Show.Title.S01E02.1080p.WEB-DL.x264\n💾2.1 GB 👥87 ⚙️jackett-rarbg", addonID: "community.jackettio", addonName: "Jackettio"),
        .init(infoHash: "0000000000000000000000000000000000000005", name: "[RD] Jackettio 1080p", title: "Movie.2023.1080p.x264\n💾4.7 GB 👥3 ⚙️jackett", addonID: "community.jackettio", addonName: "Jackettio"),
        .init(infoHash: "0000000000000000000000000000000000000006", name: "[AD+] knightcrawler\n720p", title: "Show.Title.S05E10.720p.WEB-DL.x264-GROUP\n💾 1.4 GB", addonID: "community.knightcrawler", addonName: "Knightcrawler", group: "knightcrawler|imdb|episode"),
        .init(infoHash: "0000000000000000000000000000000000000007", name: "[RD download] knightcrawler\n1080p | HDR10", title: "Movie.2024.1080p.HDR.WEB-DL.x265-GROUP\n💾 7.8 GB", addonID: "community.knightcrawler", addonName: "Knightcrawler"),
        .init(infoHash: "0000000000000000000000000000000000000010", name: "[RD+] Torrentio\n1080p", title: "Show.S01E01.1080p.WEB-DL.x264-GROUP\n👤 152 💾 2.1 GB ⚙️ TheRARBG", addonID: "com.stremio.torrentio.addon", addonName: "Torrentio"),
        .init(infoHash: "0000000000000000000000000000000000000011", name: "[RD download] Torrentio\n4K", title: "Movie.2024.2160p.UHD.BluRay.x265-GROUP\n👤 28 💾 25.4 GB", addonID: "com.stremio.torrentio.addon", addonName: "Torrentio"),
        .init(infoHash: "0000000000000000000000000000000000000020", name: "MediaFusion 🧲 TRB ⚡️ 2160p", details: "📂 Movie.2024.2160p.WEB-DL.x265-GROUP\n📺 2160p 🎞️ x265 🎵 Atmos\n📦 18.5 GB\n🌐 English", addonID: "community.mediafusion", addonName: "MediaFusion", size: 19864000000),
        .init(infoHash: "0000000000000000000000000000000000000021", name: "MediaFusion 🧲 RD ⏳ 1080p", details: "📂 Show.S01E01.1080p.WEB-DL\n📺 1080p 🎞️ x264\n📦 2.3 GB", addonID: "community.mediafusion", addonName: "MediaFusion"),
        .init(infoHash: "0000000000000000000000000000000000000030", name: "[RD+] AIOStreams\n1080p", details: "Show.Title.S01E01.1080p.WEB-DL.x264\n💾 3.2 GB · 👤 102", addonID: "community.aiostreams", addonName: "AIOStreams"),
        .init(url: "https://torbox.app/api/play/abc123", name: "TorBox\n(Instant) (1080p)", details: "Quality: 1080p\nName: Movie.2024.1080p.WEB-DL\nSize: 4 GB | Source: yts | Type: Torrent | Seeders: 432", addonID: "community.aiostreams", addonName: "AIOStreams"),
        .init(url: "https://stream.example/play/xyz", name: "⚡instant\nReal-Debrid", details: "Movie.2024.1080p.WEB-DL.x264\n💾 4.5 GB · 👥 220", addonID: "community.streamfusion", addonName: "StreamFusion"),
        .init(infoHash: "0000000000000000000000000000000000000040", name: "⬇️​​download\nReal-Debrid", details: "Movie.2024.1080p.WEB-DL.x264\n💾 4.5 GB · 👥 7", addonID: "community.streamfusion", addonName: "StreamFusion"),
        .init(url: "https://easynews.com/dl/abcdef.mkv", name: "Easynews+\n1080p", details: "The.Movie.2024.1080p.BluRay.x264-GROUP.mkv\n🕛 1h 58m\n📦 4.2 GB", addonID: "community.easynews", addonName: "Easynews+", group: "Easynews+-1080p", size: 4509715660),
        .init(url: "https://easynews.com/dl/qrstuv.mkv", name: "Easynews++\n4K", details: "Movie.4K.HDR.BluRay.x265.mkv\n🕛 2h 5m\n📦 22 GB", addonID: "community.easynews-plus-plus", addonName: "Easynews++", group: "Easynews++-4K", size: 23622320128),
    ]
}
