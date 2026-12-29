import XCTest
@testable import Harbor

/// The welcome page and "How do you want to watch?": which picture, which language, and what is saved.
final class WelcomeTests: XCTestCase {
    func testTheClockChoosesThePicture() {
        for hour in 0 ..< 24 { XCTAssertEqual(WelcomeTime(hour: hour), (7 ... 18).contains(hour) ? .day : .night, "\(hour)") }
        var tokyo = Calendar(identifier: .gregorian)
        tokyo.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        // 23:30 in London, half past eight in the morning in Tokyo.
        XCTAssertEqual(WelcomeTime(Date(timeIntervalSince1970: 1_798_068_600), calendar: tokyo), .day)
    }

    func testItOpensInWhatWasChosenElseInTheDevicesLanguage() {
        XCTAssertEqual(Welcome.start(saved: "tr", device: ["fr-FR"]), "tr")
        XCTAssertEqual(Welcome.start(saved: nil, device: ["nl-NL", "pt-BR", "en-US"]), "pt")
        XCTAssertEqual(Welcome.start(saved: "xx", device: ["zh-Hans-CN"]), "zh")
        XCTAssertEqual(Welcome.start(saved: nil, device: ["nl-NL"]), "en")
        XCTAssertEqual(Welcome.start(saved: nil, device: []), "en")
    }

    func testEveryLanguageHasItsOwnWords() {
        XCTAssertEqual(Set(Welcome.order), Set(PierSetup.greetings.map(\.code)))
        for code in Welcome.order {
            let words = WelcomeWords.of(code)
            if code != "en" { XCTAssertNotEqual(words, .of("en"), code) }
            XCTAssertTrue(words.with.contains("{language}"), code)
            XCTAssertFalse(words.with("X").contains("{"), code)
        }
    }

    func testTheRowTurnsToThePickedLanguage() {
        for code in Welcome.order {
            let day = Welcome.row(Welcome.order, picked: code, centered: false), night = Welcome.row(Welcome.order, picked: code, centered: true)
            XCTAssertEqual(day.first, code)
            XCTAssertEqual(night[7], code)
            XCTAssertEqual(Set(day), Set(Welcome.order)); XCTAssertEqual(Set(night), Set(Welcome.order))
        }
    }

    func testTheWordStandsOnThePierInEveryWindow() {
        for size in [CGSize(width: 320, height: 568), CGSize(width: 375, height: 667), CGSize(width: 440, height: 956), CGSize(width: 956, height: 440), CGSize(width: 667, height: 375), CGSize(width: 1032, height: 1376)] {
            for wide in [1.4, 2.3, 4.8] as [CGFloat] {
                let n = Welcome.night(size, wide: wide, tallScript: false)
                XCTAssertLessThanOrEqual(wide * n.font, size.width * 0.81, "\(size) \(wide)")
                XCTAssertLessThan(n.baseline, n.deck); XCTAssertLessThan(n.deck, n.horizon); XCTAssertLessThan(n.horizon, n.water)
                XCTAssertGreaterThan(n.baseline - n.font, 0)
                XCTAssertGreaterThanOrEqual(Welcome.questionSize(size, wide: wide * 4), 20)
            }
        }
    }

    // MARK: How do you want to watch?

    func testTheLanguagesToLearnLeaveOutTheViewersOwn() {
        XCTAssertFalse(Welcome.toLearn(ui: "en", learned: nil).contains("en"))
        XCTAssertEqual(Welcome.toLearn(ui: "tr", learned: nil).count, PierSetup.films.count)
        XCTAssertEqual(Welcome.guess(ui: "en", learned: nil), "ja")
        XCTAssertEqual(Welcome.guess(ui: "ja", learned: ""), "en")
    }

    func testALanguageAlreadyLearnedIsTheOneOffered() {
        XCTAssertEqual(Welcome.guess(ui: "en", learned: "zh-CN"), "zh")
        XCTAssertEqual(Welcome.guess(ui: "en", learned: "sv"), "sv")
        XCTAssertEqual(Welcome.toLearn(ui: "en", learned: "sv").first, "sv")
        XCTAssertEqual(Welcome.guess(ui: "fr", learned: "fr"), "ja", "nobody learns their own language")
    }

    func testGoingOnWithoutChoosingKeepsSublingAsItWas() {
        XCTAssertEqual(Welcome.subling(learning: true, language: "zh", wasOn: true, learned: "zh-CN", greetingChanged: false, native: "en"), .keep)
        XCTAssertEqual(Welcome.subling(learning: true, language: "sv", wasOn: true, learned: "sv", greetingChanged: false, native: "en"), .keep)
        XCTAssertEqual(Welcome.subling(learning: true, language: "sv", wasOn: true, learned: "sv", greetingChanged: true, native: "zh"), .on(target: "sv", native: "zh-CN"))
        XCTAssertEqual(Welcome.subling(learning: false, language: "ja", wasOn: false, learned: "ko", greetingChanged: true, native: "en"), .keep)
    }

    func testAChoiceIsSaved() {
        XCTAssertEqual(Welcome.subling(learning: true, language: "zh", wasOn: false, learned: "", greetingChanged: false, native: "en"), .on(target: "zh-CN", native: "en"))
        XCTAssertEqual(Welcome.subling(learning: true, language: "ko", wasOn: true, learned: "ja", greetingChanged: false, native: "en"), .on(target: "ko", native: "en"))
        XCTAssertEqual(Welcome.subling(learning: false, language: "ja", wasOn: true, learned: "ja", greetingChanged: false, native: "en"), .off)
    }

    func testADoubleTapDoesNotGoOnToo() {
        XCTAssertFalse(Welcome.counts(tap: 10.2, after: 10))
        XCTAssertTrue(Welcome.counts(tap: 10.5, after: 10))
        XCTAssertTrue(Welcome.counts(tap: 10, after: nil))
    }

    /// Someone who has used Pier before never sees the setup again, and a child never sees it at all.
    func testOnlyANewPersonSeesTheSetup() {
        XCTAssertEqual(FirstPage.of(isKid: false, hasOnboarded: false), .setup)
        XCTAssertEqual(FirstPage.of(isKid: false, hasOnboarded: true), .app)
        XCTAssertEqual(FirstPage.of(isKid: true, hasOnboarded: false), .kids)
        XCTAssertEqual(FirstPage.of(isKid: true, hasOnboarded: true), .kids)
    }
}
