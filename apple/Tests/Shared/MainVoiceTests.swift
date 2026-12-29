@testable import Harbor
import XCTest

/// "I mainly watch" and Sub and Dub on the sources of an anime (`voice-choice.ts` of the computers).
@MainActor
final class MainVoiceTests: XCTestCase {
    private func voice(_ text: String, anime: Bool = true) -> SourceVoice {
        var voice = SourceVoice(said: StreamParser.languages(in: text), text: text, parse: StreamParser.languages)
        voice.isAnime = anime
        return voice
    }
    private let sub = "[Group] Show - 05 (1080p) [Eng Subs]", bare = "Show S01E05 1080p WEB", dub = "Show S01E05 English Dub 1080p", dual = "Show S01E05 1080p Dual Audio"
    private func order(_ titles: [String], _ wanted: SourceVoice.Kind?, mine: [String] = ["en"]) -> [String] {
        let wish = LanguageWish(mine: mine, original: "ja", isAnime: true, voice: wanted)
        return titles.enumerated().sorted { a, b in
            let (x, y) = (wish.place(voice(a.element)), wish.place(voice(b.element)))
            return x == y ? a.offset < b.offset : x < y
        }.map(\.element)
    }

    func testATitleGoesOnInWhatItWasHeardIn() {
        XCTAssertEqual(MainVoice.wanted(heard: .dub, main: .sub), .dub)
        XCTAssertEqual(MainVoice.wanted(heard: .sub, main: .dub), .sub)
        XCTAssertEqual(MainVoice.wanted(heard: nil, main: .dub), .dub)
        XCTAssertNil(MainVoice.wanted(heard: nil, main: .none))
        XCTAssertEqual([voice(sub).heard, voice(bare).heard, voice(dub).heard, voice(dual).heard], [.sub, .sub, .dub, nil])
        XCTAssertNil(voice(dub, anime: false).heard, "a film dubbed into a language isn't about Sub and Dub")
    }

    func testTheWantedVoicesComeFirst() {
        XCTAssertEqual(order([sub, bare, dub, dual], .dub).suffix(2), [sub, bare])
        XCTAssertEqual(order([dub, sub, dual, bare], .sub), [sub, dual, bare, dub])
        XCTAssertEqual(order([dub, sub], .sub, mine: []), [sub, dub], "also without a language")
        XCTAssertEqual(order([dub, sub, bare], nil), [dub, sub, bare], "nothing chosen: as before")
    }

    func testOtherVoicesNeverStartByThemselves() {
        let wish = LanguageWish(mine: ["en"], original: "ja", isAnime: true, voice: .dub)
        for text in [sub, bare] {
            XCTAssertFalse(wish.keepsVoice(voice(text)), text)
            XCTAssertFalse(wish.isGoodEnough(voice(text)), text)
            XCTAssertFalse(wish.isUnderstood(voice(text)), text)
        }
        XCTAssertTrue(wish.isGoodEnough(voice(dub)))
        XCTAssertTrue(wish.keepsVoice(voice(dual)))
        XCTAssertNotNil(wish.lack(among: [voice(sub), voice(bare)]))
        XCTAssertNil(wish.lack(among: [voice(sub), voice(dub)]))
        XCTAssertNil(wish.lack(among: []), "no source at all is something else")
    }

    func testOtherWaysToWriteADub() {
        for text in ["Show S01E05 VF 1080p", "Show S01E05 TRUEFRENCH 1080p", "Show S01E05 Latino 1080p", "Show S01E05 DUBBED 1080p"] { XCTAssertEqual(voice(text).heard, .dub, text) }
        for text in ["Show S01E05 VOSTFR 1080p", "Show S01E05 1080p [PT-BR Subs]", "Show S01E05 JAPANESE 1080p"] { XCTAssertEqual(voice(text).heard, .sub, text) }
        XCTAssertNil(voice("Show.S01E05.German.DL.1080p.BluRay").heard, "German and the original")
        XCTAssertNotNil(voice("Show.S01E05.German.Dubbed.1080p.WEB-DL").heard)
        let wish = LanguageWish(mine: ["en"], original: "ja", isAnime: true, voice: .dub)
        XCTAssertTrue(wish.isGoodEnough(voice("Show S01E05 DUBBED 1080p")))
        XCTAssertEqual(order(["Show German Dub", "Show DUBBED", dub], .dub), [dub, "Show DUBBED", "Show German Dub"])
    }

    func testOnlyAnimeIsMeant() {
        let wish = LanguageWish(mine: ["en"], original: "ko", isAnime: false, voice: .dub)
        XCTAssertTrue(wish.keepsVoice(voice(bare, anime: false)))
        XCTAssertEqual(wish.place(voice("Show 1080p KOREAN", anime: false)), LanguageWish(mine: ["en"], original: "ko").place(voice("Show 1080p KOREAN", anime: false)))
        XCTAssertTrue(LanguageWish(isAnime: false, voice: .sub).isEmpty)
        XCTAssertNil(voice(dub, anime: false).mark)
    }

    func testTheWordsOfARow() {
        XCTAssertEqual(voice(sub).line, "Sub")
        XCTAssertEqual(voice(dub).line, "Dub in English")
        XCTAssertEqual(voice("Show S01E05 German Dub 1080p").line, "Dub in German")
        XCTAssertTrue(voice(dual).line.hasPrefix("Sub and Dub"))
        XCTAssertEqual(voice(bare).line, "", "it doesn't say, so nothing is claimed")
    }

    // MARK: Two devices

    @MainActor private final class Device {
        let book = LinkBook()
        var main = MainVoice.none
        let knows: Bool
        init(knows: Bool = true) { self.knows = knows }
        var table: LinkTable { LinkTable(knows ? [MainVoice.line(read: { self.main }, write: { self.main = $0 })] : []) }
    }
    private var now = 1_800_000_000_000.0
    private func meet(_ a: Device, _ b: Device) async throws {
        now += 10_000
        let at = now
        try await LinkSync.exchange(a.book, a.table, now: { at }) { LinkSync.answer(.init(book: b.book, table: b.table), $0, now: at).body }
    }
    private func pick(_ device: Device, _ main: MainVoice) {
        now += 10_000
        device.main = main
        LinkSync.look(device.book, device.table, now: now)
    }

    func testItReachesTheOtherDevice() async throws {
        let phone = Device(), tv = Device()
        try await meet(phone, tv)
        pick(phone, .dub)
        try await meet(phone, tv)
        XCTAssertEqual(tv.main, .dub)
        pick(tv, .sub)
        try await meet(phone, tv)
        XCTAssertEqual(phone.main, .sub)
        pick(tv, .none)
        try await meet(phone, tv)
        XCTAssertEqual(phone.main, MainVoice.none)
    }

    func testAnOlderVersionBetweenThemLosesNothing() async throws {
        let phone = Device(), old = Device(knows: false), tv = Device()
        for other in [phone, tv] { try await meet(other, old) }
        pick(phone, .dub)
        try await meet(phone, old)
        try await meet(phone, tv)
        try await meet(tv, old)
        XCTAssertEqual([phone.main, tv.main], [.dub, .dub])
    }

    func testAWordOfANewerVersionChangesNothing() {
        var main = MainVoice.dub
        MainVoice.line(read: { main }, write: { main = $0 }).write(["set|web|animeMainVoice": .string("both-at-once")])
        XCTAssertEqual(main, .dub)
    }
}
