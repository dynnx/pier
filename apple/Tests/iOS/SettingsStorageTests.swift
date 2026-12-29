import XCTest
@testable import Harbor

/// Where the iPhone app keeps settings. These names are on people's phones: changing one loses that setting.
@MainActor
final class SettingsStorageTests: XCTestCase {
    func testProfileSpaceNames() {
        XCTAssertEqual(ProfileSpace.firstID, "default")
        XCTAssertEqual(ProfileSpace.activeKey, "harbor.activeProfile")
        let first = ProfileSpace(id: "default")
        XCTAssertTrue(first.isFirst)
        XCTAssertTrue(first.defaults === UserDefaults.standard)
        XCTAssertEqual(first.vault("token"), "token")
        XCTAssertEqual(first.file("x.json"), "x.json")
        let other = ProfileSpace(id: "kid1")
        XCTAssertEqual(other.suite, "harbor.profile.kid1")
        XCTAssertEqual(other.vault("token"), "profile.kid1.token")
    }

    func testTorrentKeys() {
        XCTAssertEqual(TorrentEngine.onKey, "streams.torrentEngine")
        XCTAssertEqual(TorrentEngine.cacheKey, "streams.torrentCacheMB")
        XCTAssertEqual(TorrentEngine.noticeKey, "streams.torrentNoticeShown")
        XCTAssertEqual(TorrentEngine.yesKey, "streams.torrentGrownUpYes")
    }

    /// A few settings of each kind, written through AppSettings and read back from the profile's UserDefaults
    /// under the name it always had. Each value is put back afterwards.
    func testSettingsLandUnderTheirOldNames() {
        let s = AppSettings.shared
        let d = ProfileSpace.current.defaults

        let amoled = s.amoledBlack
        s.amoledBlack = !amoled
        XCTAssertEqual(d.object(forKey: "amoledBlack") as? Bool, !amoled)
        s.amoledBlack = amoled

        let size = s.maxSizeGB
        s.maxSizeGB = 12.5
        XCTAssertEqual(d.double(forKey: "maxSizeGB"), 12.5)
        s.maxSizeGB = size

        let langs = s.preferredLanguages
        s.preferredLanguages = ["xx", "yy"]
        XCTAssertEqual(d.stringArray(forKey: "preferredLanguages"), ["xx", "yy"])
        s.preferredLanguages = langs

        let server = s.streamingServerURL
        s.streamingServerURL = "http://test.invalid:11470"
        XCTAssertEqual(d.string(forKey: "streamingServerURL"), "http://test.invalid:11470")
        s.streamingServerURL = server

        let cap = s.qualityCap
        s.qualityCap = cap
        XCTAssertEqual(d.object(forKey: "qualityCap") as? String, cap.rawValue)

        let live = s.cwLiveTv
        s.cwLiveTv = !live
        XCTAssertEqual(d.object(forKey: "cwLiveTv") as? Bool, !live)
        s.cwLiveTv = live
    }

    /// The lines the other apps know these settings and keys by (KEYS.md, tools/parity).
    func testSharedLines() {
        let playlists = LinkPlaylistKeys(ready: {})
        let keys = Set(LinkSyncTable.lines(held: { _ in nil }, playlists: playlists).map(\.key) + LinkSyncTable.sealedLines(playlists).map(\.key))
        for key in ["pref|skipIntro", "pref|skipRecap", "pref|skipCredits", "pref|hideSpoilers", "pref|hideCinema", "sports.hideScores",
                    "set|web|cwLiveTv", "set|web|sportsScoreAlerts", "key|wyzie", "key|theintrodb"] {
            XCTAssertTrue(keys.contains(key), key)
        }
    }

    func testWyzieAsksByStremioID() {
        XCTAssertEqual(AddonStore.wyzieQuery(type: "series", id: "tt0944947:2:5")?.map(\.value), ["tt0944947", "2", "5"])
        XCTAssertEqual(AddonStore.wyzieQuery(type: "movie", id: "tt0133093")?.map(\.value), ["tt0133093"])
        XCTAssertEqual(AddonStore.wyzieQuery(type: "movie", id: "tmdb:movie:603")?.map(\.value), ["603"])
        XCTAssertNil(AddonStore.wyzieQuery(type: "series", id: "kitsu:1:5"))
    }
}
