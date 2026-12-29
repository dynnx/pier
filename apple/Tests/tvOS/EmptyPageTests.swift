import SwiftUI
import XCTest
@testable import Harbor

/// BUG 942: on a page with nothing to light, Back closed Pier, and a world that didn't load said it was empty.
@MainActor final class EmptyPageTests: XCTestCase {
    private struct Broken: Error {}
    private func film(_ id: Int) -> MediaItem { MediaItem(id: "tmdb:\(id)", type: .movie, title: "Film \(id)", tmdbID: id) }

    // MARK: A world that didn't load

    /// Without a key every question to TMDB fails, and nothing leaves this Mac.
    func testAWorldThatFailedSaysSo() async {
        let key = AppSettings.shared[.tmdbKey]
        AppSettings.shared[.tmdbKey] = ""
        defer { AppSettings.shared[.tmdbKey] = key }
        let sources: [KidsFranchise.Source] = [.collections(["Toy Story Collection"]), .titles([.init(type: .movie, query: "Bluey", year: 2018)]), .keyword("lego")]
        for source in sources {
            let world = KidsFranchise(id: "test", name: "Test", colors: [], symbol: "star", source: source)
            do {
                let items = try await KidsCatalog.items(of: world, page: 1, ageBand: 7)
                XCTFail("\(source) answers with \(items.count) titles")
            } catch {}
        }
    }
    func testOnePartThatFailedIsLeftOut() async throws {
        let one = film(1)
        let items = try await KidsCatalog.gathered([1, 2], by: { $0 }) { if $0 == 2 { throw Broken() }; return [one] }
        XCTAssertEqual(items.map(\.id), [one.id])
    }
    func testNothingLeftToShowAndOnePartFailed() async {
        do { _ = try await KidsCatalog.gathered([1, 2], by: { $0 }) { if $0 == 2 { throw Broken() }; return [] }; XCTFail("empty") } catch { XCTAssert(error is Broken) }
        let one = film(1)
        do { _ = try await KidsCatalog.gathered([1, 2], by: { _ in [] }) { if $0 == 2 { throw Broken() }; return [one] }; XCTFail("empty") } catch { XCTAssert(error is Broken) }
    }
    func testAnEmptyWorldIsNoFailure() async throws {
        let items = try await KidsCatalog.gathered([1, 2], by: { $0 }) { _ in [] }
        XCTAssertEqual(items.count, 0)
    }
    func testAPageThatWasLeftIsNoFailure() async {
        let load = Task { try await KidsCatalog.gathered([1], by: { $0 }) { _ in try await Task.sleep(for: .seconds(30)); return [] } }
        load.cancel()
        do { _ = try await load.value; XCTFail("empty") } catch { XCTAssert(error is CancellationError) }
    }

    /// The page of a world that failed looks the same to a child whatever went wrong; a grown-up reads the reason.
    func testAChildIsNotToldWhichServerFailed() async throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { settings.switchProfile(to: before); settings.deleteProfile(id: child) }
        for profile in [child, before] {
            settings.switchProfile(to: profile)
            let one = try await picture(of: "a.example is having trouble right now. Try again later.")
            let same = try await picture(of: "a.example is having trouble right now. Try again later.")
            let other = try await picture(of: "Something else altogether went wrong with this one.")
            XCTAssertEqual(one, same, "the same page is not always the same picture, so this test can't tell")
            if profile == child { XCTAssertEqual(one, other, "a child reads the reason") } else { XCTAssertNotEqual(one, other, "a grown-up misses the reason") }
        }
    }
    private struct Trouble: LocalizedError { let errorDescription: String? }
    private func picture(of trouble: String) async throws -> Data {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let before = scene.windows.first(where: \.isKeyWindow), window = UIWindow(windowScene: scene)
        let world = GridSpec(id: "test-\(trouble)", title: "Made-up world", subtitle: "Pick a world") { _ in throw Trouble(errorDescription: trouble) }
        window.rootViewController = UIHostingController(rootView: MediaGridScreen(spec: world).background(Color.black))
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; before?.makeKey() }
        try await wait("Try again has the light") { UIFocusSystem.focusSystem(for: window)?.focusedItem != nil }
        try await Task.sleep(for: .seconds(1.5))
        return try XCTUnwrap(UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }.pngData())
    }

    // MARK: A rating that comes late

    /// The first question runs into its time limit, the second one is answered: the film opens, and not before that.
    func testASlowRatingIsNoMissingRating() async throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, child = settings.addProfile(name: "Made-up child", isKid: true).id
        let key = settings[.tmdbKey], search = PlaylistFilm.search
        settings.switchProfile(to: child)
        settings[.tmdbKey] = "made-up"
        defer { settings[.tmdbKey] = key; PlaylistFilm.search = search; settings.switchProfile(to: before); settings.deleteProfile(id: child) }
        var known = film(Int.random(in: 900_000_000...999_999_999))
        (known.title, known.year) = ("Made-up slow one", 2020)
        var rated = known; rated.certification = "G"
        _ = ParentalGate.settle(rated, card: known)
        var asked = 0, opened = 0
        PlaylistFilm.search = { [known] _ in
            asked += 1
            guard asked == 1 else { return [known] }
            try await Task.sleep(for: .seconds(15))
            throw URLError(.timedOut)
        }
        let entry = IPTVVodMovie(id: "vod:made-up::xtvod::6942", playlistID: "made-up", title: known.title, year: 2020, url: "http://127.0.0.1/1.mp4").mediaItem
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let front = scene.windows.first(where: \.isKeyWindow), window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: KidTitleGate(item: entry) { Button("The film") {}.onAppear { opened = asked } })
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; front?.makeKey() }
        for _ in 0..<200 where opened == 0 { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertEqual(opened, 2, "0: the film stays shut; 1: it opened before its rating was known")
    }
    func testAskingAgainEnds() async {
        typealias Gate = KidTitleGate<Never>
        let one = film(1)
        func times(_ answer: Gate.Answer, takes: Duration, most: Duration = .milliseconds(500)) async -> Int {
            var asked = 0
            let end = await Gate.look(one, limit: .milliseconds(100), most: most) { _ in asked += 1; try? await Task.sleep(for: takes); return answer }
            XCTAssertEqual(end, answer)
            return asked
        }
        let quick = await times(.failed, takes: .zero), slow = await times(.failed, takes: .milliseconds(200))
        XCTAssertEqual(quick, 1, "no connection: said at once")
        XCTAssertTrue((2...3).contains(slow), "\(slow)")
        for answer in [Gate.Answer.fits, .refused, .unrated] { let asked = await times(answer, takes: .milliseconds(200)); XCTAssertEqual(asked, 1) }
        let left = Task { await times(.failed, takes: .milliseconds(200), most: .seconds(60)) }
        left.cancel()
        let asked = await left.value
        XCTAssertEqual(asked, 1, "the page was left")
    }

    // MARK: Back

    func testWhoAnswersBack() {
        for light in [RoomBack.Light.nowhere, .elsewhere] {
            XCTAssertTrue(RoomBack.answers(depth: 1, light: light, isInFront: true))
            XCTAssertFalse(RoomBack.answers(depth: 0, light: light, isInFront: true), "the top of a room is left to the system")
            XCTAssertFalse(RoomBack.answers(depth: 1, light: light, isInFront: false), "something lies over the page")
        }
        XCTAssertFalse(RoomBack.answers(depth: 1, light: .onPage, isInFront: true), "the page answers itself")
        XCTAssertFalse(RoomBack.answers(depth: 1, light: .inOwnMenu, isInFront: true), "Studio's menu answers itself")
    }

    func testInAWindow() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let before = scene.windows.first(where: \.isKeyWindow), window = UIWindow(windowScene: scene), navigator = Navigator()
        window.rootViewController = UIHostingController(rootView: RoomStack(navigator: navigator) { Button("Open") {} })
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; before?.makeKey() }
        try await wait("a room") { !RoomBack.isReady && FocusKeeper.hasFocus }
        navigator.push(Route(id: "loading") { Text("Loading") })
        try await wait("a page with nothing to light") { RoomBack.isReady }
        navigator.push(Route(id: "empty") { StatusView(symbol: "tray", title: "Nothing here yet", goesBack: true) })
        try await wait("Go back has the light") { !RoomBack.isReady && FocusKeeper.hasFocus }
        navigator.popToRoot()
        try await wait("the room again") { !RoomBack.isReady && FocusKeeper.hasFocus }
    }
    /// With the system's left menu a room's own part is out of the window while a page is open.
    func testInTheLeftMenu() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let before = scene.windows.first(where: \.isKeyWindow), window = UIWindow(windowScene: scene), navigator = Navigator(), current = Navigator.current
        window.rootViewController = UIHostingController(rootView: TabView {
            Tab("Kids", systemImage: "star") { RoomStack(navigator: navigator) { Button("Open") {} } }
            Tab("Home", systemImage: "house") { Text("Home") }
        }.inLeftMenu())
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; before?.makeKey(); Navigator.current = current }
        try await wait("a room") { !RoomBack.isReady && FocusKeeper.hasFocus }
        navigator.push(Route(id: "loading") { Text("Loading") })
        try await wait("a page with nothing to light") { RoomBack.isReady }
        navigator.pop()
        try await wait("the room again") { !RoomBack.isReady }
    }
    /// It has to stay so for a moment: on the way from page to page nothing has the light.
    private func wait(_ what: String, _ isSo: () -> Bool) async throws {
        var times = 0
        for _ in 0..<80 {
            try await Task.sleep(for: .milliseconds(100))
            times = isSo() ? times + 1 : 0
            if times == 6 { return }
        }
        XCTFail(what)
    }
}
