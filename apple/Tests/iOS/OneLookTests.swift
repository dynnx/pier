import SwiftUI
import XCTest
@testable import Harbor

/// One layout for every theme on the iPhone: a theme changes the colours, and Pier classic its letters too.
@MainActor final class OneLookTests: XCTestCase {
    private var before: String!
    private var own: String?
    private let areas: [Studio.Area] = [.homeRows, .discover, .books, .live, .sports, .settings]

    override func setUp() async throws {
        before = ThemeStore.shared.activeID
        try XCTSkipIf(ThemeStore.shared.isKid)
    }

    override func tearDown() async throws {
        if let own { ThemeStore.shared.remove(own) }
        ThemeStore.shared.use(before)
    }

    private func layout() -> [Bool] { [Studio.on, Studio.library] + areas.map { Studio.wins($0) } }

    func testEveryThemeHasTheSameLayout() {
        ThemeStore.shared.select(.studio)
        let first = layout()
        XCTAssertTrue(first[0])
        for preset in ThemePreset.allCases {
            ThemeStore.shared.select(preset)
            XCTAssertEqual(layout(), first, preset.title)
        }
        XCTAssertEqual(Set(ThemePreset.offered), Set(ThemePreset.allCases), "every theme can still be picked")
    }

    private func hex(_ color: Color) -> [Int] { let c = RGBA(color); return [c.r, c.g, c.b].map { Int(($0 * 255).rounded()) } }

    /// "Why is Pier orange on the Nord thing?": the standard orange belongs to Pier classic only.
    func testEveryThemeBringsItsOwnAccent() {
        for preset in ThemePreset.allCases where preset != .harbor {
            ThemeStore.shared.select(preset)
            XCTAssertEqual(hex(.accent), hex(preset.palette.accent), preset.title)
        }
        ThemeStore.shared.select(.nord)
        XCTAssertEqual(hex(.accent), [0x88, 0xC0, 0xD0])
        ThemeStore.shared.pickedAccent = "rose"
        XCTAssertEqual(hex(.accent), hex(AccentPreset.rose.color), "one picked by hand wins")
        ThemeStore.shared.useThemeAccent()
    }

    func testAThemeWithoutANoteAboutTheAccentKeepsItsOwn() {
        let space = ProfileSpace.current.defaults, key = "themePresetAccentBaseline", note = space.string(forKey: key), accent = AppSettings.shared.accent
        defer { space.set(note, forKey: key); AppSettings.shared.accent = accent; ThemeStore.useActiveProfile() }
        ThemeStore.shared.select(.nord)
        AppSettings.shared.accent = .amber
        space.removeObject(forKey: key)
        ThemeStore.useActiveProfile()
        XCTAssertEqual(ThemeStore.shared.pickedAccent, "")
        XCTAssertEqual(hex(.accent), [0x88, 0xC0, 0xD0])
    }

    func testABackupDoesNotPaintAThemeOrange() {
        let accent = AppSettings.shared.accent
        defer { AppSettings.shared.accent = accent; ThemeStore.shared.useThemeAccent() }
        AppSettings.shared.accent = .coral
        ThemeStore.shared.select(.nord)
        ThemeStore.shared.restoreAccent(.amber, wasPicked: nil)
        XCTAssertEqual(hex(.accent), [0x88, 0xC0, 0xD0], "an old backup doesn't say")
        ThemeStore.shared.restoreAccent(.rose, wasPicked: true)
        XCTAssertEqual(hex(.accent), hex(AccentPreset.rose.color))
        ThemeStore.shared.restoreAccent(.amber, wasPicked: false)
        XCTAssertEqual(hex(.accent), [0x88, 0xC0, 0xD0])
    }

    func testOnlyPierClassicChangesTheLetters() {
        for preset in ThemePreset.allCases {
            ThemeStore.shared.select(preset)
            XCTAssertEqual(ThemeStore.shared.serif, preset == .harbor, preset.title)
        }
    }

    /// A theme from another device or an older version comes in by its id.
    func testAThemeFromAnotherDeviceChangesNoLayout() {
        let first = layout()
        for id in ["nord", "cool-grey", "midnight", "studio"] {
            XCTAssertTrue(ThemeStore.shared.use(id), id)
            XCTAssertEqual(layout(), first, id)
        }
        let kept = ThemeStore.shared.activeID
        XCTAssertFalse(ThemeStore.shared.use("a-theme-of-a-newer-version"))
        XCTAssertEqual(ThemeStore.shared.activeID, kept)
    }

    func testAnOwnThemeSaysItsLettersItself() throws {
        for serif in [true, false] {
            let theme = PortableTheme(id: PortableTheme.newID("Mine"), name: "Mine",
                                      colors: .init(canvas: "#101418", surface: "#181d22", elevated: "#20262c", raised: "#2a3138", ink: "#f0f4f8", inkMuted: "#a8b2bc",
                                                    inkSubtle: "#7c8894", edge: "#ffffff20", edgeSoft: "#ffffff10", accent: "#88c0d0", danger: "#e06c75"), serif: serif)
            XCTAssertTrue(ThemeStore.shared.save(theme)); own = theme.id
            XCTAssertTrue(ThemeStore.shared.use(theme.id))
            XCTAssertEqual(ThemeStore.shared.serif, serif)
            XCTAssertTrue(Studio.on)
            ThemeStore.shared.remove(theme.id); own = nil
        }
    }

    // MARK: The Library's look, settled once

    private func space(_ values: [String: Any]) -> UserDefaults {
        let name = "onelook.\(UUID().uuidString)", d = UserDefaults(suiteName: name)!
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: name) }
        for (k, v) in values { d.set(v, forKey: k) }
        return d
    }

    func testTheOldLibraryStaysForWhoeverHadAnotherTheme() {
        XCTAssertTrue(LibraryLook.settled(space(["themePreset": "nord", "themeStudioMoved": true]), isKid: false))
        XCTAssertTrue(LibraryLook.settled(space(["themePreset": "harbor", "themeStudioMoved": true]), isKid: false))
        XCTAssertTrue(LibraryLook.settled(space(["themePreset": "studio", "themeCustom": "user:a", "themeStudioMoved": true]), isKid: false))
    }

    func testNobodyElseGetsIt() {
        XCTAssertFalse(LibraryLook.settled(space([:]), isKid: false), "new phone")
        XCTAssertFalse(LibraryLook.settled(space(["themePreset": "studio", "themeStudioMoved": true]), isKid: false))
        XCTAssertFalse(LibraryLook.settled(space(["themePreset": "harbor"]), isKid: false), "from before Studio, never chosen")
        XCTAssertFalse(LibraryLook.settled(space(["themePreset": "nord", "classicLibrary": false]), isKid: false), "their own choice wins")
    }

    func testItIsSettledOnlyOnce() {
        let d = space(["themePreset": "nord", "themeStudioMoved": true])
        XCTAssertTrue(LibraryLook.settled(d, isKid: false))
        d.set(false, forKey: "classicLibrary")
        XCTAssertFalse(LibraryLook.settled(d, isKid: false), "switched off by hand stays off")
        let fresh = space(["themePreset": "studio"])
        XCTAssertFalse(LibraryLook.settled(fresh, isKid: false))
        fresh.set("nord", forKey: "themePreset")
        XCTAssertFalse(LibraryLook.settled(fresh, isKid: false), "a theme picked later changes only colours")
    }

    func testAChildIsSettledWhenGrown() {
        let d = space(["themePreset": "nord", "themeStudioMoved": true])
        XCTAssertFalse(LibraryLook.settled(d, isKid: true))
        XCTAssertFalse(d.bool(forKey: LibraryLook.key))
        XCTAssertTrue(LibraryLook.settled(d, isKid: false))
    }

    // MARK: Sports

    func testThePartOfTheMenuThatIsGoneIsLetGo() {
        XCTAssertNil(SportsScoresDay.still("live", live: 0, sports: ["football"]))
        XCTAssertEqual(SportsScoresDay.still("live", live: 1, sports: []), "live")
        XCTAssertEqual(SportsScoresDay.still("football", live: 0, sports: ["football"]), "football")
        XCTAssertNil(SportsScoresDay.still("football", live: 0, sports: ["hockey"]))
        XCTAssertNil(SportsScoresDay.still(nil, live: 3, sports: ["hockey"]))
    }

    func testTheScheduleUnderTheScores() throws {
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(identifier: "America/New_York")!
        let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 26, hour: 12)))
        func game(_ id: String, _ league: String, hours: Double, _ state: SportsGameState = .pre) -> SportsGame {
            SportsGame(id: id, league: league, state: state, detail: "", home: SportsSide(name: "A"), away: SportsSide(name: "B"), start: now.addingTimeInterval(hours * 3600))
        }
        let games = [game("later", "NFL", hours: 50), game("tonight", "NFL", hours: 6), game("tomorrow", "NBA", hours: 26), game("over", "NBA", hours: 27, .post)]
        let days = SportsScoresDay.next(games, after: now, group: nil, now: now, calendar: calendar)
        XCTAssertEqual(days.map { $0.games.map(\.id) }, [["tomorrow"], ["later"]], "from the day after, day by day, only what is still to come")
        XCTAssertEqual(SportsScoresDay.next(games, after: now, group: "football", now: now, calendar: calendar).flatMap(\.games).map(\.id), ["later"])
        XCTAssertEqual(SportsScoresDay.next(games, after: now, group: nil, limit: 1, now: now, calendar: calendar).flatMap(\.games).map(\.id), ["tomorrow"])
        let last = try XCTUnwrap(calendar.date(byAdding: .day, value: -3, to: now))
        XCTAssertEqual(SportsScoresDay.next(games, after: last, group: nil, now: now, calendar: calendar).first?.games.map(\.id), ["tonight"], "a day in the past never lists games that already began")
    }
}
