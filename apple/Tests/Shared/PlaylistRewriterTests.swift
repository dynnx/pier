import XCTest
@testable import Harbor

final class PlaylistRewriterTests: XCTestCase {
    private func hls(_ text: String, base: String = "https://a.test/live/list.m3u8?key=1") -> String {
        PlaylistRewriter.rewrite(text, .hls, base: URL(string: base)!, file: { "<\($0)>" }, folder: { "{\($0)}" })
    }
    private func dash(_ text: String, base: String = "https://a.test/v/film.mpd") -> String {
        PlaylistRewriter.rewrite(text, .dash, base: URL(string: base)!, file: { "<\($0)>" }, folder: { "{\($0)}" })
    }

    func testEveryAddressInAListIsSwapped() {
        XCTAssertEqual(hls("""
        #EXTM3U
        #EXT-X-KEY:METHOD=AES-128,URI="https://b.test/key?x=1,2",IV=0x1
        #EXT-X-MAP:URI="init.mp4"
        #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="URI",URI="/sound/a.m3u8"
        #EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="//c.test/i.m3u8"
        #EXT-X-PART:DURATION=1,URI="p1.mp4"
        #EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAA"
        #EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://film"
        #EXTINF:4,A name, with a comma
        seg 1.ts
        #EXTINF:4,
        http://b.test/2.ts

        """), """
        #EXTM3U
        #EXT-X-KEY:METHOD=AES-128,URI="<https://b.test/key?x=1,2>",IV=0x1
        #EXT-X-MAP:URI="<https://a.test/live/init.mp4>"
        #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="URI",URI="<https://a.test/sound/a.m3u8>"
        #EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="<https://c.test/i.m3u8>"
        #EXT-X-PART:DURATION=1,URI="<https://a.test/live/p1.mp4>"
        #EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAA"
        #EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://film"
        #EXTINF:4,A name, with a comma
        <https://a.test/live/seg%201.ts>
        #EXTINF:4,
        <http://b.test/2.ts>

        """)
    }

    func testLineEndsAndSignInsInTheAddressStay() {
        XCTAssertEqual(hls("#EXTM3U\r\n#EXTINF:4,\r\na.ts\r\n"), "#EXTM3U\r\n#EXTINF:4,\r\n<https://a.test/live/a.ts>\r\n")
        XCTAssertEqual(hls("#EXTM3U\na.ts", base: "http://me:pw@a.test/x/l.m3u8"), "#EXTM3U\n<http://me:pw@a.test/x/a.ts>")
    }

    func testDash() {
        // No base of its own: the folder of the list becomes one.
        XCTAssertEqual(dash(#"<?xml version="1.0"?><MPD type="static"><Period><SegmentTemplate media="$Number$.m4s" initialization="/i/init.mp4"/></Period></MPD>"#),
                       #"<?xml version="1.0"?><MPD type="static"><BaseURL>{https://a.test/v/}</BaseURL><Period><SegmentTemplate media="$Number$.m4s" initialization="{https://a.test/i/}init.mp4"/></Period></MPD>"#)
        XCTAssertEqual(dash(#"<MPD><BaseURL>https://b.test/x/</BaseURL><Period><BaseURL>low/</BaseURL><SegmentTemplate media="https://c.test/s/$Number$.m4s?a=1&amp;b=/2"/></Period></MPD>"#),
                       #"<MPD><BaseURL>{https://b.test/x/}</BaseURL><Period><BaseURL>low/</BaseURL><SegmentTemplate media="{https://c.test/s/}$Number$.m4s?a=1&amp;b=/2"/></Period></MPD>"#)
        XCTAssertEqual(dash(#"<MPD><Location>https://a.test/v/film.mpd?t=1</Location><Period><BaseURL>https://b.test/x/film.mp4?t=1</BaseURL></Period></MPD>"#),
                       #"<MPD><BaseURL>{https://a.test/v/}</BaseURL><Location>{https://a.test/v/}film.mpd?t=1</Location><Period><BaseURL>{https://b.test/x/}film.mp4?t=1</BaseURL></Period></MPD>"#)
    }

    func testWhatAnAnswerIs() {
        func kind(_ text: String, ended: Bool = false) -> PlaylistRewriter.Kind?? { PlaylistRewriter.kind(of: Data(text.utf8), ended: ended) }
        XCTAssertEqual(kind("#EXTM3U\n"), .some(.hls))
        XCTAssertEqual(kind("\u{FEFF}\r\n#EXTM3U8"), .some(.hls))
        XCTAssertNil(kind("#EXT") as Any?)
        XCTAssertEqual(kind("#EXT", ended: true), .some(nil))
        XCTAssertEqual(kind("G@\u{11}"), .some(nil))
        XCTAssertEqual(kind("<?xml version=\"1.0\"?>\n<MPD "), .some(.dash))
        XCTAssertEqual(kind("<html>", ended: true), .some(nil))
        XCTAssertEqual(kind("1\n00:00:00,000 --> 00:00:01,000"), .some(nil))
    }

    func testTheEndingStays() {
        for (address, ending) in [("https://a.test/x/film.mkv?t=1.2", ".mkv"), ("https://a.test/get.php?f=a.ts", ".php"), ("https://a.test/get?f=a.ts", ".ts"),
                                  ("https://a.test", ""), ("https://a.test/film", ""), ("https://a.test/a.b/film", ""), ("https://a.test/x.toolong", "")] {
            XCTAssertEqual(HeaderRelay.ending(of: address), ending, address)
        }
    }
}
