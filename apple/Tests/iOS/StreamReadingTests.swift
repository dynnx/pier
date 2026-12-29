import XCTest
@testable import Harbor

/// What is read from the name of a release.
final class StreamReadingTests: XCTestCase {
    private func read(_ name: String, title: String? = nil) -> ParsedStream { StreamParser.parse(stream(name, title: title)) }
    private func stream(_ name: String, title: String? = nil) -> AddonStream {
        let more = title.map { ",\"title\":\"\($0)\"" } ?? ""
        return try! JSONDecoder().decode(AddonStream.self, from: Data("""
        {"name":"Addon"\(more),"url":"https://example.com/a","behaviorHints":{"filename":"\(name)","videoSize":4000000000}}
        """.utf8))
    }
    private func refused(_ name: String, _ options: TrustOptions) -> String? {
        StreamTrust.applyTrust([read(name)], options, now: Date(timeIntervalSince1970: 1_800_000_000)).1.first?.reason
    }

    func testAWordEndingInEpIsNoEpisode() {
        XCTAssertNil(read("Doctor.Sleep.2019.1080p.BluRay.x264-GRP.mkv").episode)
        XCTAssertEqual(read("Show.Ep.05.1080p.mkv").episode, 5)
        XCTAssertEqual(read("Show.S02EP07.1080p.mkv").episode, 7)
    }
    func testSeasonAndEpisodeMayBeApart() {
        for name in ["Show.S01E05.720p.mkv", "Show.S01.E05.720p.mkv", "Show.S01-E05.720p.mkv", "Show.1x05.720p.mkv"] {
            XCTAssertEqual(read(name).season, 1, name)
            XCTAssertEqual(read(name).episode, 5, name)
        }
    }
    func testAPictureSizeIsNoEpisode() {
        let film = read("Movie.2020.1920x1080.WEB-DL.AAC5.1x264-GRP.mkv")
        XCTAssertNil(film.season)
        XCTAssertNil(film.episode)
        XCTAssertEqual(film.resolution, .p1080)
        XCTAssertEqual(read("Movie.2020.3840x2160.WEB-DL.mkv").resolution, .uhd)
    }
    func testTelesyncByItsShortName() {
        XCTAssertEqual(read("Movie.2026.TS.1080p.x264.mkv").source, .ts)
        XCTAssertEqual(read("Movie.2026.TC.mkv").source, .tc)
        XCTAssertEqual(read("Movie (2026) TS 720p.mkv").source, .ts)
        XCTAssertNotEqual(read("Movie.2026.1080p.ts").source, .ts)
        XCTAssertNotEqual(read("Movie.2026.ts", title: "1080p stream").source, .ts)
    }
    func testWordsOfATitleAreNoLanguage() {
        XCTAssertEqual(read("Iron.Man.2008.1080p.BluRay.mkv", title: "Iron Man (2008)").audioLanguages, [])
        XCTAssertEqual(read("It.2017.1080p.BluRay.mkv").audioLanguages, [])
        XCTAssertEqual(read("It.2017.iTA.1080p.BluRay.mkv").audioLanguages, ["Italian"])
        XCTAssertEqual(read("The.Italian.Job.2003.ENG.1080p.mkv").audioLanguages, ["English"])
        XCTAssertEqual(read("Iron.Man.German.DL.2008.1080p.mkv").audioLanguages, ["German"])
        XCTAssertEqual(read("Cam.2018.1080p.WEB-DL.mkv").source, .webDl)
        XCTAssertEqual(read("Movie.HDCAM.2026.mkv").source, .cam)
    }
    func testATitleIsNoTrailer() {
        var asked = TrustOptions()
        asked.kind = "series"; asked.expectedTitle = "Extras"; asked.expectedSeason = 1; asked.expectedEpisode = 2
        XCTAssertNil(refused("Extras.S01E02.1080p.WEB-DL.mkv", asked))
        XCTAssertEqual(refused("Extras.S01E02.Trailer.1080p.mkv", asked), "trailer-or-extra")
        asked.expectedTitle = "Another Show"
        XCTAssertEqual(refused("Another.Show.S01E02.Extras.1080p.mkv", asked), "trailer-or-extra")
    }
    func testASeriesCarriesItsFirstYear() {
        var asked = ScoreOptions()
        asked.mediaKind = "series"; asked.releaseDate = "2015-04-12"; asked.firstYear = 2011
        func penalty(_ year: Int) -> Bool {
            let now = 1_800_000_000_000.0, p = read("Show.\(year).S05E01.1080p.WEB-DL.mkv")
            let scored = StreamScoring.scoreStream(p, asked, StreamScoring.computeCorpusStats([p], asked, nowMs: now), run: .init(asked, nowMs: now))
            return "\(scored)".contains("year-")
        }
        XCTAssertFalse(penalty(2011))
        XCTAssertFalse(penalty(2015))
        XCTAssertTrue(penalty(1999))
        asked.mediaKind = "movie"
        XCTAssertTrue(penalty(2011))
    }
    func testAWantedLanguageMustBeAmongThoseNamed() {
        var wanted = StreamPreferences()
        wanted.requirePreferredLanguage = true
        wanted.preferredLanguages = ["en"]
        let context = StreamContext(kind: "movie")
        let streams = [stream("Movie.2020.ITA.FRENCH.1080p.mkv"), stream("Movie.2020.ENG.1080p.WEB-DL.mkv")]
        let one = streams.enumerated().map { i, s in var s = s; s.addonReturnIdx = i; return s }
        let ranked = StreamEngine.rank(one, context: context, preferences: wanted, now: Date(timeIntervalSince1970: 1_800_000_000))
        XCTAssertTrue(ranked.rejected.contains { $0.reason == "other-language" })
    }
}
