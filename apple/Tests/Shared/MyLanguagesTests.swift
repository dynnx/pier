@testable import Harbor
import XCTest

/// "Languages I understand": the same cases as `my-languages.test.ts` of the computers.
final class MyLanguagesTests: XCTestCase {
    private func voice(_ text: String) -> SourceVoice { SourceVoice(said: StreamParser.languages(in: text), text: text, parse: StreamParser.languages) }
    private func order(_ titles: [String], mine: [String] = ["en"], original: String? = "en", anime: Bool = false, only: String? = nil) -> [String] {
        let wish = LanguageWish(mine: mine, original: original, isAnime: anime, only: only)
        return titles.enumerated().sorted { a, b in
            let (x, y) = (wish.place(voice(a.element)), wish.place(voice(b.element)))
            return x == y ? a.offset < b.offset : x < y
        }.map(\.element)
    }
    private func fit(_ text: String, mine: [String] = ["en"], original: String? = nil) -> LanguageWish.Fit { LanguageWish(mine: mine, original: original).fit(voice(text)).fit }

    func testALanguageIsFoundByAnyOfItsNames() {
        let list = LanguageBook.entries(in: Locale(identifier: "en"))
        for (typed, code) in [("hin", "hi"), ("हिन्दी", "hi"), ("ह", "hi"), ("deutsch", "de"), ("ger", "de"), ("espanol", "es"), ("Españ", "es"), ("turkce", "tr"),
                              ("日本", "ja"), ("にほん", "ja"), ("рус", "ru"), ("العربية", "ar"), ("عرب", "ar"), ("한국", "ko"), ("中文", "zh"), ("brasil", "pt-br"),
                              ("latino", "es-419"), ("farsi", "fa"), ("FR", "fr")] {
            XCTAssertEqual(LanguageBook.find(typed, in: list).first?.code, code, typed)
        }
        XCTAssertEqual(LanguageBook.find("hin", in: list).map(\.code), ["hi"])
        XCTAssertEqual(LanguageBook.find("zzzz", in: list), [])
        XCTAssertEqual(LanguageBook.find("  ", in: list).count, LanguageBook.codes.count)
        XCTAssertEqual(LanguageBook.find("japonais", in: LanguageBook.entries(in: Locale(identifier: "fr"))).first?.code, "ja")
        XCTAssertEqual(LanguageBook.find("Japanisch", in: LanguageBook.entries(in: Locale(identifier: "de"))).first?.code, "ja")
    }

    func testCodesAndNamesMeanTheSame() {
        for (text, code) in [("eng", "en"), ("en-GB", "en"), ("pt-BR", "pt-br"), ("pob", "pt-br"), ("es-MX", "es-419"), ("zh-Hant", "zh"), ("iw", "he"), ("nb", "no"),
                             ("Portuguese (Brazil)", "pt-br"), ("Filipino", "tl"), ("Klingon", "klingon"), ("", "")] {
            XCTAssertEqual(LanguageBook.code(text), code, text)
        }
        for code in LanguageBook.codes { XCTAssertEqual(LanguageBook.code(LanguageBook.englishName(code)), code) }
        XCTAssertEqual(MyLanguages.codes(["German", "Spanish (Latin America)", "German", "Klingon"]), ["de", "es-419", "Klingon"])
        XCTAssertEqual(MyLanguages.names(["de", "es-419", "Klingon"]), ["German", "Spanish (Latin America)", "Klingon"])
    }

    func testSubtitlesAndWordsOfATitleAreNotWhatIsSpoken() {
        XCTAssertEqual(voice("Iron Man 3 1080p BluRay").languages, [])
        XCTAssertEqual(voice("Harbour Lights VOSTFR 1080p").languages, [])
        XCTAssertEqual(voice("Harbour Lights ENG Subs: FRENCH").languages, ["English"])
        XCTAssertEqual(voice("Harbour Lights Sub English 1080p").languages, [])
        XCTAssertEqual(voice("Harbour Lights Sub (English) HINDI").languages, ["Hindi"])
        XCTAssertEqual(voice("Harbour Lights DUBLADO 1080p").languages, ["Portuguese (Brazil)"])
        XCTAssertEqual(voice("Harbour Lights 🇲🇽 1080p").languages, ["Spanish (Latin America)"])
    }

    func testTheirLanguageBeatsABetterPicture() {
        XCTAssertEqual(order(["A 2160p HINDI", "A 1080p ENGLISH", "A 720p ENGLISH"], original: "ko"), ["A 1080p ENGLISH", "A 720p ENGLISH", "A 2160p HINDI"])
        XCTAssertEqual(order(["A 2160p HINDI", "A 1080p KOREAN", "A 720p"], original: "ko"), ["A 1080p KOREAN", "A 720p", "A 2160p HINDI"])
        XCTAssertEqual(order(["A 2160p MULTi FRENCH", "A 1080p MULTi", "A 720p ENG"]), ["A 720p ENG", "A 1080p MULTi", "A 2160p MULTi FRENCH"])
        XCTAssertEqual(order(["A HINDI", "A ENG"], mine: []), ["A HINDI", "A ENG"])
    }

    func testNothingSaidIsTheOriginalSound() {
        XCTAssertEqual(fit("A 1080p BluRay", original: "en"), .mine)
        XCTAssertEqual(fit("A 1080p BluRay", original: "ko"), .original)
        XCTAssertEqual(fit("A 1080p BluRay"), .unsure)
        XCTAssertEqual(fit("A 2160p MULTi FRENCH", original: "en"), .unsure)
        XCTAssertEqual(fit("A MULTi FRENCH ENGLISH"), .mine)
    }

    func testTheOrderOfTheListCountsAndTheRegionToo() {
        XCTAssertEqual(order(["A ENGLISH", "A GERMAN"], mine: ["de", "en"]), ["A GERMAN", "A ENGLISH"])
        XCTAssertEqual(order(["A SPANISH", "A LATINO", "A ENGLISH"], mine: ["es-419", "en"]), ["A LATINO", "A SPANISH", "A ENGLISH"])
    }

    func testAnimeStartsWithItsOwnVoicesAsReadily() {
        let all = ["A HINDI", "A JAPANESE Sub", "A ENGLISH Dub"]
        XCTAssertEqual(order(all, original: "ja", anime: true), ["A JAPANESE Sub", "A ENGLISH Dub", "A HINDI"])
        XCTAssertEqual(order(all, original: nil, anime: true, only: "en").first, "A ENGLISH Dub")
    }

    func testWhatWasWatchedGoesOnOnlyWhenUnderstood() {
        let wish = LanguageWish(mine: ["en"], original: "ko")
        XCTAssertTrue(wish.isUnderstood(voice("A KOREAN")))
        XCTAssertTrue(wish.isUnderstood(voice("A 1080p")))
        XCTAssertFalse(wish.isUnderstood(voice("A HINDI")))
        XCTAssertFalse(wish.isUnderstood(voice("A MULTI FRENCH")))
        XCTAssertTrue(LanguageWish().isUnderstood(voice("A HINDI")))
        XCTAssertTrue(wish.isOther(voice("A HINDI")))
        XCTAssertFalse(wish.isOther(voice("A KOREAN")))
    }

    func testSoundAndSubtitlesFollowUntilSetByHand() {
        XCTAssertEqual(MyLanguages.audio(for: ["de", "en"]), ["de", "en", "ja"])
        XCTAssertEqual(MyLanguages.audio(for: ["ja", "en"]), ["ja", "en"])
        XCTAssertEqual(MyLanguages.audio(for: []), [])
        XCTAssertTrue(MyLanguages.audioFollows(["en"], ["en"]))
        XCTAssertTrue(MyLanguages.audioFollows(["en", "ja"], ["en"]))
        XCTAssertFalse(MyLanguages.audioFollows(["fr"], ["en"]))
        XCTAssertFalse(MyLanguages.subtitlesFollow([], ["en"]))
        XCTAssertTrue(MyLanguages.subtitlesFollow(["eng"], ["en"]))
    }

    /// Older versions refuse a whole list for one code with a region.
    func testAShortListOnTheWayKeepsTheRegionsHere() {
        XCTAssertEqual(MyLanguages.short(["pt-br", "es-419", "es", "en"]), ["pt", "es", "en"])
        XCTAssertEqual(MyLanguages.long(["pt", "en"], had: ["pt-br", "en"]), ["pt-br", "en"])
        XCTAssertEqual(MyLanguages.long(["en", "pt", "fr"], had: ["pt-br", "en"]), ["en", "pt-br", "fr"])
    }

    // MARK: Faults that were found on the computers (`my-languages-faults.test.ts`)

    func testWordsOfATitleAreNotTheLanguage() {
        for title in ["The Italian Job 2003 2160p BluRay", "The.Spanish.Prisoner.1997.1080p", "THE ITALIAN JOB 2003 1080p", "The Good German 2006 1080p", "French Kiss",
                      "The French Harbour 1080p WEB-DL"] { XCTAssertEqual(voice(title).languages, [], title) }
        XCTAssertEqual(voice("The English Harbour 2160p HINDI").languages, ["Hindi"])
        XCTAssertEqual(voice("The.Italian.Job.2003.1080p.GERMAN.x264").languages, ["German"])
        for title in ["The Night Ferry Hindi", "HD-2 Hindi 1080p", "Ferry.HINDI.2024.720p", "Ferry Hindi S01E02 720p", "Audio: Hindi 1080p"] {
            XCTAssertEqual(voice(title).languages, ["Hindi"], title)
        }
    }
    func testADubIsKnownHoweverItIsWritten() {
        for (title, spoken) in [("Ferry 2160p AUDIO ITA SUB ENG", ["Italian"]), ("Ferry 2160p ITA SUB ITA", ["Italian"]), ("Ferry 2160p VF", ["French"]),
                                ("Ferry 2160p TRUEFRENCH", ["French"]), ("Ferry 2160p pt-br", ["Portuguese (Brazil)"]), ("Ferry 1080p English Subs French Subs", []),
                                ("Ferry 1080p ENG SUB GERMAN DUB", ["German"])] {
            XCTAssertEqual(voice(title).languages, spoken, title)
        }
        for dub in ["AUDIO ITA SUB ENG", "ITA SUB ITA", "VF", "pt-br"] { XCTAssertEqual(order(["A 2160p \(dub)", "A 1080p ENG"]).first, "A 1080p ENG", dub) }
        XCTAssertEqual(order(["A 2160p TRUEFRENCH", "A 1080p KOREAN"], original: "ko").first, "A 1080p KOREAN")
        XCTAssertEqual(order(["A 2160p DUBBED", "A 1080p KOREAN"], original: "ko").first, "A 1080p KOREAN")
        XCTAssertFalse(LanguageWish(mine: ["en"], original: "ko").isGoodEnough(voice("A 2160p DUBBED")))
    }
    func testASoundListSetByHandDecides() {
        XCTAssertEqual(MyLanguages.sound(["fr"], ["en"]), ["fr", "en"])
        XCTAssertEqual(MyLanguages.sound(["en", "ja"], ["de"]), ["de"])
        XCTAssertEqual(MyLanguages.sound([], ["de", "en"]), ["de", "en"])
        XCTAssertEqual(MyLanguages.sound(["de", "ja"], ["de"]), ["de"])
    }

    func testARowSaysWhatIsSpoken() {
        XCTAssertEqual(voice("A ENG").label, "English")
        XCTAssertEqual(voice("A MULTI").label, "Several languages")
        XCTAssertEqual(voice("A MULTI FRENCH").label, "French and others")
        XCTAssertEqual(voice("A 1080p").label, "")
    }

    func testAChosenLanguageAndKindAreOnlyWhatTheySay() {
        let wish = LanguageWish(mine: ["en", "de"], original: "ko")
        let voices = ["A HINDI", "A KOREAN", "A 1080p", "A ENGLISH HINDI", "A MULTI"].map(voice)
        let found = SourceChoice.found(voices, wish)
        XCTAssertEqual(found.mine, [.init(code: "en", count: 1), .init(code: "de", count: 0)])
        XCTAssertEqual(found.others, [.init(code: "hi", count: 2), .init(code: "ko", count: 2)], "nothing said is the Korean original")
        XCTAssertEqual(voices.filter { SourceChoice(language: "ko").holds(.torrent, $0, wish) }.count, 2)
        XCTAssertFalse(SourceChoice(kind: .online).holds(.unsure, voices[0], wish))
        XCTAssertTrue(SourceChoice(kind: .torrents).holds(.usenet, voices[0], wish))
        XCTAssertFalse(SourceChoice().isSet)
    }

    func testTheOriginalLanguageIsAskedFor() async {
        OriginalLanguage.pretend = { url in
            if url.host == "api.themoviedb.org" {
                return url.path.hasSuffix("/find/tt0000001") ? ["movie_results": [["original_language": "ko"]], "tv_results": []]
                    : url.path.hasSuffix("/tv/77") ? ["original_language": "de"] : ["movie_results": [], "tv_results": []]
            }
            let isTwo = url.absoluteString.contains("tt0000003")
            let rows = [["iso1": ["value": "fr"]]] + (isTwo ? [["iso1": ["value": "en"]]] : [])
            return ["results": ["bindings": rows]]
        }
        defer { OriginalLanguage.pretend = nil }
        let film = await OriginalLanguage.find("tt0000001", imdb: nil, isSeries: false, tmdbKey: "k")
        let show = await OriginalLanguage.find("tmdb:77", imdb: nil, isSeries: true, tmdbKey: "k")
        let unknownThere = await OriginalLanguage.find("tt0000002", imdb: nil, isSeries: false, tmdbKey: "k")
        let two = await OriginalLanguage.find("tt0000003", imdb: nil, isSeries: false, tmdbKey: "")
        XCTAssertEqual([film, show, unknownThere, two], ["ko", "de", "fr", nil])
        XCTAssertEqual(OriginalLanguage.found("tt0000001"), "ko")
        nonisolated(unsafe) var asked = 0
        OriginalLanguage.pretend = { _ in asked += 1; return nil }
        for _ in 0..<3 { _ = await OriginalLanguage.find("tt0000009", imdb: nil, isSeries: true, tmdbKey: "k") }
        XCTAssertEqual(asked, 2, "not again for every episode")
    }
    func testAJapaneseDubNeverTakesOver() {
        let mine = ["en"], audio = MyLanguages.audio(for: mine)
        XCTAssertEqual(MyLanguages.heard(audio, mine, original: "ko"), ["en"])
        for original in ["ja", nil] { XCTAssertEqual(MyLanguages.heard(audio, mine, original: original), ["en", "ja"]) }
        XCTAssertEqual(MyLanguages.heard(["ja"], mine, original: "ko"), ["ja"], "set by hand")
        XCTAssertEqual(MyLanguages.heard(["en", "ja"], ["en", "ja"], original: "ko"), ["en", "ja"], "understood")
    }
}
