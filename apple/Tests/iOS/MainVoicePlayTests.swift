@testable import Harbor
import XCTest

/// Sub and Dub never change by themselves on the iPhone.
@MainActor
final class MainVoicePlayTests: XCTestCase {
    private var s: AppSettings { .shared }
    private func ranked(_ titles: [String], _ voice: SourceVoice.Kind?) -> RankedStreams {
        var context = StreamContext(kind: "series", title: "Harbour Lights", isAnime: true)
        (context.originalLanguage, context.voice) = ("ja", voice)
        var wanted = StreamPreferences()
        wanted.preferredLanguages = ["en"]
        let streams = titles.map { title in
            var one = AddonStream(name: "Shelf", title: title, url: "https://cdn.test/\(abs(title.hashValue)).mkv")
            (one.addonId, one.addonName) = ("shelf", "Shelf")
            return one
        }
        return StreamEngine.rank(streams, context: context, preferences: wanted, now: Date(timeIntervalSince1970: 1_800_000_000))
    }
    private let sub = "Harbour Lights 2160p WEB [Eng Subs]", dub = "Harbour Lights 720p WEB English Dub"

    func testTheWantedVoicesLead() {
        XCTAssertEqual(ranked([sub, dub], .dub).primary?.stream.title, dub)
        XCTAssertEqual(ranked([dub, sub], .sub).primary?.stream.title, sub)
        let row = ranked([dub], .dub).all.first
        XCTAssertEqual(row?.parsed.voice.mark, .dub)
        XCTAssertTrue(row?.detailLine.contains("Dub in English") == true, row?.detailLine ?? "")
    }

    /// One that is ready at once is no reason to change the voices.
    func testAReadyDubDoesNotGoBeforeTheSub() {
        var context = StreamContext(kind: "series", title: "Harbour Lights", isAnime: true)
        (context.originalLanguage, context.voice) = ("ja", .sub)
        let ready = AddonStream(name: "[RD+] Shelf", title: dub, url: "https://cdn.test/a.mkv"), waits = AddonStream(name: "Shelf", title: sub, url: "https://cdn.test/b.mkv")
        let found = StreamEngine.rank([ready, waits], context: context, preferences: StreamPreferences(), now: Date(timeIntervalSince1970: 1_800_000_000))
        XCTAssertEqual(found.primary?.stream.title, sub)
        XCTAssertEqual(found.inVoice.map(\.stream.title), [sub])
        XCTAssertEqual(found.all.count, 2, "the list has both")
    }

    func testATitleRemembersWhatItWasHeardIn() throws {
        let library = LibraryStore.shared, id = "kitsu:\(Int.random(in: 1_000_000...9_000_000))"
        let meta = MetaItem(id: id, type: "series", name: "Harbour Lights")
        let main = s.animeMainVoice
        defer { s.animeMainVoice = main }
        s.animeMainVoice = .sub
        XCTAssertEqual(PlaybackBuilder.context(meta: meta, video: nil).voice, .sub, "nothing heard yet")
        library.playbackProgress(media: MediaRef(metaId: id, type: "series", videoId: id + ":1", name: "Harbour Lights"), position: 300, duration: 1400)
        library.rememberVoice(metaId: id, try XCTUnwrap(ranked([dub], nil).all.first).parsed.voice)
        XCTAssertEqual(PlaybackBuilder.context(meta: meta, video: nil).voice, .dub)
        library.rememberVoice(metaId: id, try XCTUnwrap(ranked(["Harbour Lights 1080p Dual Audio"], nil).all.first).parsed.voice)
        XCTAssertEqual(PlaybackBuilder.context(meta: meta, video: nil).voice, .dub, "one with both says nothing")
        // A library written by an older version has no such word.
        let entry = try XCTUnwrap(library.entry(id))
        var old = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(entry)) as? [String: Any])
        XCTAssertNotNil(old["preferredVoice"])
        old["preferredVoice"] = nil
        XCTAssertNil(try JSONDecoder().decode(LibraryEntry.self, from: JSONSerialization.data(withJSONObject: old)).preferredVoice)
    }

    func testABackupCarriesTheSetting() throws {
        let main = s.animeMainVoice
        defer { s.animeMainVoice = main }
        s.animeMainVoice = .dub
        let backup = SettingsSnapshot(s)
        s.animeMainVoice = .none
        backup.apply(to: s)
        XCTAssertEqual(s.animeMainVoice, .dub)
    }
}
