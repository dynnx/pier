@testable import Harbor
import XCTest

/// The whole way on the Apple TV: what add-ons answer, read and put in order by the languages somebody understands.
@MainActor
final class SourceOrderTests: XCTestCase {
    private let hindi = "Harbour.Lights.2010.2160p.WEB-DL.HINDI-GRP.mkv", english = "Harbour.Lights.2010.1080p.WEB-DL.ENGLISH-GRP.mkv"
    private let plain = "Harbour.Lights.2010.720p.WEB-DL-GRP.mkv"
    private func ranked(_ files: [String], mine: [String], original: String? = "ko") -> StreamCollection {
        var wanted = StreamPreferences()
        wanted.myLanguages = mine
        wanted.preferredLanguages = mine.map(LanguageBook.englishName)
        let film = MediaItem(id: "tt7654321", type: .movie, title: "Harbour Lights", year: 2010, imdbID: "tt7654321")
        var context = StreamRequestContext(item: film, episode: nil, preferences: wanted)
        context.originalLanguage = original
        return StreamPipeline.run(files.map(candidate), context: context)
    }
    private func candidate(_ file: String) -> StreamCandidate {
        let offer = StreamOffer(url: "https://cdn.test/\(file)", name: "Shelf", behaviorHints: .init(filename: file, videoSize: 4_000_000_000))
        return StreamCandidate(offer: offer, facts: StreamParser.parse(offer, addonName: "Shelf"),
                               addon: StreamAddonRef(id: "shelf", name: "Shelf", transportUrl: "", priority: 0), returnIndex: 0, key: file)
    }

    func testABetterPictureNeverBeatsALanguageTheyUnderstand() {
        let found = ranked([hindi, plain, english], mine: ["en"])
        XCTAssertEqual(found.streams.map(\.id), [english, plain, hindi])
        XCTAssertEqual(found.best?.id, english)
        XCTAssertEqual(ranked([hindi, plain], mine: ["en"]).best?.id, plain, "the original sound before a dub")
        XCTAssertEqual(ranked([hindi], mine: ["en"]).best?.id, hindi, "better than nothing")
        XCTAssertEqual(ranked([english, hindi], mine: []).best?.id, hindi, "without languages as before")
    }

    /// Sub and Dub never change by themselves: neither at the start nor for the next episode. The very same file goes on.
    func testAnAnimeStaysInItsVoices() throws {
        let sub = "Harbour.Lights.S01E02.2160p.WEB.ENG.SUBS-A.mkv", dub = "Harbour.Lights.S01E02.720p.WEB.ENGLISH.DUB-B.mkv"
        func found(_ files: [String], _ voice: SourceVoice.Kind?) -> StreamCollection {
            let show = MediaItem(id: "kitsu:77", type: .series, title: "Harbour Lights")
            var context = StreamRequestContext(item: show, episode: nil, preferences: StreamPreferences())
            XCTAssertTrue(context.isAnime)
            context.voice = voice
            return StreamPipeline.run(files.map(candidate), context: context)
        }
        XCTAssertEqual(PlayEngine.autoCandidates(in: found([sub, dub], .dub)).map(\.id), [dub])
        XCTAssertEqual(PlayEngine.autoCandidates(in: found([dub, sub], .sub)).map(\.id), [sub])
        XCTAssertTrue(PlayEngine.autoCandidates(in: found([sub], .dub)).isEmpty)
        XCTAssertEqual(PlayEngine.autoCandidates(in: found([sub], .dub), anyVoice: true).map(\.id), [sub], "the list still has it")
        XCTAssertEqual(Set(PlayEngine.autoCandidates(in: found([sub, dub], nil)).map(\.id)), [sub, dub])
        let row = try XCTUnwrap(found([dub], .dub).streams.first)
        XCTAssertEqual(PlayPickerFormat.badges(for: row, configured: []).first, "Dub in English")
    }

    /// What a title was heard in is kept, and a list saved before this version is still read.
    func testTheVoicesAreRemembered() throws {
        let show = MediaItem(id: "kitsu:\(Int.random(in: 1_000_000...9_000_000))", type: .series, title: "Harbour Lights")
        func stream(_ file: String) throws -> RankedStream {
            try XCTUnwrap(StreamPipeline.run([candidate(file)], context: StreamRequestContext(item: show, episode: nil, preferences: StreamPreferences())).streams.first)
        }
        PlaySourceMemory.remember(try stream("Harbour.Lights.S01E02.720p.WEB.ENGLISH.DUB-B.mkv"), for: show)
        XCTAssertEqual(PlaySourceMemory.entry(for: show)?.voice, .dub)
        PlaySourceMemory.remember(try stream("Harbour.Lights.S01E03.1080p.WEB.Dual.Audio-C.mkv"), for: show)
        XCTAssertEqual(PlaySourceMemory.entry(for: show)?.voice, .dub, "one with both says nothing")
        PlaySourceMemory.remember(try stream("Harbour.Lights.S01E04.1080p.WEB-D.mkv"), for: show)
        XCTAssertEqual(PlaySourceMemory.entry(for: show)?.voice, .sub)
        var old = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(try XCTUnwrap(PlaySourceMemory.entry(for: show)))) as? [String: Any])
        old["voice"] = nil
        XCTAssertNil(try JSONDecoder().decode(PlaySourceMemory.self, from: JSONSerialization.data(withJSONObject: old)).voice)
    }

    func testSoundAndSubtitlesGoAlong() {
        let s = AppSettings.shared
        let kept = (s[.myLanguages], s[.audioLanguages], s[.subtitleLanguages])
        defer { (s[.myLanguages], s[.audioLanguages], s[.subtitleLanguages]) = kept }
        (s[.myLanguages], s[.audioLanguages], s[.subtitleLanguages]) = (["en"], ["en"], ["en"])
        s.setMyLanguages(["de", "en"])
        XCTAssertEqual([s[.audioLanguages], s[.subtitleLanguages]], [MyLanguages.audio(for: ["de", "en"]), ["de", "en"]])
        s.setMyLanguages([]); s.setMyLanguages(["en"])
        XCTAssertEqual([s[.audioLanguages], s[.subtitleLanguages]], [MyLanguages.audio(for: ["en"]), ["en"]], "all taken off, then another")
        s[.audioLanguages] = ["ja"]
        s.setMyLanguages(["fr"])
        XCTAssertEqual([s[.audioLanguages], s[.subtitleLanguages]], [["ja"], ["fr"]])
    }

    private func fresh(_ check: (AppSettings) -> Void) {
        let s = AppSettings.shared
        let kept = (s.isChosen(.myLanguages) ? s[.myLanguages] : nil, s.isChosen(.audioLanguages) ? s[.audioLanguages] : nil, s.isChosen(.subtitleLanguages) ? s[.subtitleLanguages] : nil)
        s.reset(.myLanguages); s.reset(.audioLanguages); s.reset(.subtitleLanguages)
        check(s)
        s.reset(.myLanguages); s.reset(.audioLanguages); s.reset(.subtitleLanguages)
        if let a = kept.0 { s[.myLanguages] = a }; if let a = kept.1 { s[.audioLanguages] = a }; if let a = kept.2 { s[.subtitleLanguages] = a }
    }
    /// Updated from 1060407 with Japanese as the only sound: the subtitles stay in the language they were in, also when the list is set later.
    func testAnUpdateLeavesTheSubtitlesAlone() {
        fresh { s in
            let subtitles = s[.subtitleLanguages]
            s[.audioLanguages] = ["ja"]
            XCTAssertEqual(AppSettings()[.subtitleLanguages], subtitles); XCTAssertEqual(AppSettings().languagesIUnderstand, ["ja"])
            s[.myLanguages] = ["ja", "ko"]      // from a computer
            XCTAssertEqual(s[.subtitleLanguages], subtitles); XCTAssertEqual(s[.audioLanguages], ["ja"])
        }
    }
    func testWhatWasSetByHandIsThereAfterARestart() {
        fresh { s in
            s[.audioLanguages] = ["ja"]; s[.subtitleLanguages] = ["fr"]
            for _ in 0..<2 { let again = AppSettings(); XCTAssertEqual([again[.audioLanguages], again[.subtitleLanguages]], [["ja"], ["fr"]]) }
        }
    }
    /// Torrents off, no debrid: "Try another stream" goes only to what may play, also when nothing else is left.
    func testAnotherStreamIsNeverATorrentWhenTheyAreOff() {
        var wanted = StreamPreferences()
        wanted.torrentsDisabled = true
        let film = MediaItem(id: "tt7654321", type: .movie, title: "Harbour Lights", year: 2010, imdbID: "tt7654321")
        let offer = StreamOffer(infoHash: String(repeating: "a", count: 40), name: "Shelf", behaviorHints: .init(filename: english))
        let torrent = StreamCandidate(offer: offer, facts: StreamParser.parse(offer, addonName: "Shelf"),
                                      addon: StreamAddonRef(id: "shelf", name: "Shelf", transportUrl: "", priority: 0), returnIndex: 1, key: "torrent")
        func names(_ all: [StreamCandidate]) -> [String] {
            PlayEngine.autoCandidates(in: StreamPipeline.run(all, context: StreamRequestContext(item: film, episode: nil, preferences: wanted))).map(\.id)
        }
        XCTAssertEqual(names([torrent, candidate(plain)]), [plain])
        XCTAssertEqual(names([torrent]), [])
    }
}
