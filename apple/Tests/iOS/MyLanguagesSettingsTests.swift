@testable import Harbor
import XCTest

/// Sound and subtitles go by "Languages I understand" until something else is picked.
@MainActor
final class MyLanguagesSettingsTests: XCTestCase {
    private var kept: ([String]?, String, String, Bool)!
    /// Asked for each time: another profile's test before this one leaves a new object.
    private var s: AppSettings { .shared }
    override func setUp() async throws { kept = (s.chosenLanguages, s.audioLanguage, s.subtitleLanguage, s.subtitlesWhenNeeded) }
    override func tearDown() async throws { (s.chosenLanguages, s.audioLanguage, s.subtitleLanguage, s.subtitlesWhenNeeded) = kept }

    func testSoundAndSubtitlesGoAlong() {
        (s.preferredLanguages, s.audioLanguage, s.subtitleLanguage) = (["en"], "en", "en")
        s.setMyLanguages(["pt-br", "en"])
        XCTAssertEqual([s.audioLanguage, s.subtitleLanguage], ["pt", "pt"], "older apps only know the short code")
        XCTAssertEqual(s.shownSubtitleLanguages, ["pt-br", "en"])
        XCTAssertTrue(s.soundLanguages.contains("en"))
        s.audioLanguage = "ja"
        s.setMyLanguages(["de"])
        XCTAssertEqual([s.audioLanguage, s.subtitleLanguage], ["ja", "de"])
        XCTAssertEqual(s.soundLanguages, ["ja"])
    }
    func testOffStaysOff() {
        (s.preferredLanguages, s.subtitleChoice) = (["en"], "")
        s.setMyLanguages(["de"])
        XCTAssertEqual(s.subtitleChoice, "")
        XCTAssertEqual(s.shownSubtitleLanguages, [])
        s.subtitleChoice = AppSettings.subtitlesWhenNeededTag
        s.setMyLanguages(["fr"])
        XCTAssertEqual([s.subtitleChoice, s.subtitleLanguage], [AppSettings.subtitlesWhenNeededTag, ""])
        s.subtitleChoice = "de"
        XCTAssertEqual([s.subtitleChoice, s.subtitleLanguage], ["de", "de"])
    }
    func testWhatCountsAsForeign() {
        XCTAssertTrue(PlayerViewModel.isForeign("ja", to: ["en", "de"]))
        XCTAssertFalse(PlayerViewModel.isForeign("de", to: ["en", "de"]))
        XCTAssertFalse(PlayerViewModel.isForeign(nil, to: ["en"]), "nothing known is not foreign")
        XCTAssertFalse(PlayerViewModel.isForeign("ja", to: []))
    }

    // What a new start finds, from what is stored.
    private func restarted(_ stored: [String: Any?], _ check: (AppSettings) -> Void) {
        let d = ProfileSpace.current.defaults, keys = ["preferredLanguages", "audioLanguage", "subtitleLanguage", "subtitlesWhenNeeded"]
        let before = keys.map { d.object(forKey: $0) }
        defer { for (key, old) in zip(keys, before) { if let old { d.set(old, forKey: key) } else { d.removeObject(forKey: key) } } }
        for key in keys { if let new = stored[key] ?? nil { d.set(new, forKey: key) } else { d.removeObject(forKey: key) } }
        check(AppSettings())
    }

    /// Japanese sources first, chosen in 1060409, never meant subtitles in Japanese.
    func testAnUpdateDoesNotTurnTheSourceListIntoSubtitles() {
        for sources in [["ja"], ["ja", "en"]] {
            restarted(["preferredLanguages": sources]) { s in
                XCTAssertEqual([s.subtitleChoice, s.subtitleLanguage], ["", ""]); XCTAssertEqual(s.preferredLanguages, sources); XCTAssertEqual(s.sourceLanguages, sources)
            }
            restarted(["preferredLanguages": sources, "subtitleLanguage": "en", "audioLanguage": "en"]) { s in
                XCTAssertEqual(s.shownSubtitleLanguages, ["en"]); XCTAssertEqual(s.soundLanguages, ["en"]); XCTAssertEqual(s.preferredLanguages, sources)
            }
        }
        restarted(["subtitleLanguage": ""]) { XCTAssertEqual($0.subtitleChoice, "", "Off by hand stays off") }
        restarted([:]) { XCTAssertEqual($0.subtitleChoice, AppSettings.subtitlesWhenNeededTag, "from new") }
    }
    /// From new: what is set by hand before the first restart is still there after it.
    func testWhatWasSetByHandIsThereAfterARestart() {
        restarted([:]) { s in
            (s.audioLanguage, s.subtitleLanguage) = ("ja", "fr")
            for _ in 0..<2 { let again = AppSettings(); XCTAssertEqual([again.audioLanguage, again.subtitleLanguage], ["ja", "fr"]); XCTAssertEqual(again.soundLanguages, ["ja"]) }
            s.subtitleChoice = ""
            XCTAssertEqual(AppSettings().subtitleChoice, "")
        }
    }
    func testTakingTheOnlyLanguageOffAndAddingAnother() {
        (s.preferredLanguages, s.audioLanguage, s.subtitleLanguage) = (["en"], "en", "en")
        s.setMyLanguages([]); XCTAssertEqual(s.soundLanguages, ["en"])
        s.setMyLanguages(["de"])
        XCTAssertEqual([s.audioLanguage, s.subtitleLanguage], ["de", "de"]); XCTAssertEqual(s.sourceLanguages, ["de"])
    }
    /// The other apps have no "Only when needed", and would take an empty list as "Off".
    func testOnlyWhenNeededIsNotToldAsOff() throws {
        let line = try XCTUnwrap(LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }).first { $0.key == "pref|subtitleLanguages" })
        s.subtitleChoice = AppSettings.subtitlesWhenNeededTag
        XCTAssertNil(line.read())
        s.subtitleChoice = ""
        XCTAssertEqual(line.read()?["pref|subtitleLanguages"], .array([]))
        s.subtitleChoice = "de"
        XCTAssertEqual(line.read()?["pref|subtitleLanguages"], .array([.string("de")]))
    }

    /// The phone's own language is worked out when read: not stored, not told, not in a backup.
    func testTheDevicesLanguageIsNeverStored() throws {
        restarted([:]) { fresh in
            XCTAssertEqual(fresh.preferredLanguages, [AppSettings.deviceLanguage]); XCTAssertNil(fresh.chosenLanguages)
            XCTAssertNil(ProfileSpace.current.defaults.object(forKey: "preferredLanguages"))
        }
        let lines = LinkSyncTable.lines(held: { _ in nil }, playlists: LinkPlaylistKeys { }) + CloudSettings.lines
        for key in ["set|web|preferredLanguages", "set|ios|preferredLanguages"] {
            let line = try XCTUnwrap(lines.first { $0.key == key }, key)
            s.chosenLanguages = nil
            XCTAssertNil(line.read()?[key], key)
            s.setMyLanguages([AppSettings.deviceLanguage])
            XCTAssertNotNil(line.read()?[key], "chosen by hand")
            line.write([key: .null])
            XCTAssertNil(s.chosenLanguages, key); XCTAssertNil(ProfileSpace.current.defaults.object(forKey: "preferredLanguages"))
        }
    }

    private func track(_ type: String, _ lang: String) -> PlayerTrack { PlayerTrack(node: ["id": Int64(1), "type": type, "lang": lang, "selected": type == "audio"])! }
    private func foreignFilm() -> PlayerViewModel {
        let vm = PlayerViewModel(request: PlaybackRequest(url: URL(string: "https://media.invalid/film.mkv")!, title: "Harbour Lights"))
        vm.audioTracks = [track("audio", "kor")]
        vm.isReady = true
        return vm
    }
    private func file(_ lang: String) -> SubtitleTrack { SubtitleTrack(id: "s-\(lang)", url: "https://media.invalid/\(lang).srt", lang: lang) }

    /// The file has the second language, an add-on the first: the first one is shown, however late it comes.
    func testTheFirstLanguageBeatsASecondOneInTheFile() {
        for choice in ["en", AppSettings.subtitlesWhenNeededTag] {
            (s.preferredLanguages, s.subtitleChoice) = (["en", "es"], choice)
            let vm = foreignFilm()
            vm.subtitleTracks = [track("sub", "spa")]
            vm.selectPreferredExternalSubtitle()
            XCTAssertNil(vm.loadingExternalSubtitleID, "what the file has, meanwhile")
            vm.addSubtitles([file("es")]); XCTAssertNil(vm.loadingExternalSubtitleID)
            vm.addSubtitles([file("en")]); XCTAssertEqual(vm.loadingExternalSubtitleID, "s-en", choice)
        }
    }
    func testOffInThePlayerStaysOffWhenAnAddonAnswersLate() {
        (s.preferredLanguages, s.subtitleChoice) = (["en"], AppSettings.subtitlesWhenNeededTag)
        let vm = foreignFilm()
        vm.selectSubtitle(nil)
        vm.addSubtitles([file("en")]); XCTAssertNil(vm.loadingExternalSubtitleID)
        let other = foreignFilm()
        other.addSubtitles([file("en")]); XCTAssertEqual(other.loadingExternalSubtitleID, "s-en")
    }
}
