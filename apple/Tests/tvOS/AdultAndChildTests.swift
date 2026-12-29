import XCTest
@testable import Harbor

/// A grown-up who shows adult content, and a child on the same Apple TV (BUG 970 and 971). Every address is on this Mac.
@MainActor
final class AdultAndChildTests: XCTestCase {
    private actor Asked {
        var paths: [String] = []
        func note(_ path: String) { paths.append(path) }
        func take() -> [String] { defer { paths = [] }; return paths }
    }

    private var settings: AppSettings { .shared }
    private let asked = Asked()
    private var server: LocalServer!, before = ""
    private let film = MediaItem(id: "tt9900001", type: .movie, title: "Made Up Film", year: 2020)

    override func setUp() async throws {
        let asked = asked
        server = try await LocalServer { request in
            await asked.note(request.path)
            let is18 = request.path.hasPrefix("/marked/"), id = is18 ? "marked" : "plain"
            if request.path.hasSuffix("/manifest.json") {
                return (200, """
                {"id":"made.up.\(id)","name":"Made-up \(id)","version":"1.0.0","types":["movie"],"idPrefixes":["tt"],
                 "resources":["stream","catalog","meta","subtitles"],"behaviorHints":{"adult":\(is18)},
                 "catalogs":[{"type":"movie","id":"top","name":"Top","extra":[{"name":"search"}]}]}
                """)
            }
            if request.path.contains("/stream/") {
                return (200, #"{"streams":[{"name":"1080p","title":"Made.Up.Film.2020.1080p.WEB-DL.x264","url":"http://127.0.0.1:9/\#(id)/Made.Up.Film.2020.1080p.mp4"}]}"#)
            }
            return (200, #"{"metas":[],"subtitles":[]}"#)
        }
        before = settings.activeProfileID
    }
    override func tearDown() async throws { server.stop() }

    private func install() async throws {
        for name in ["marked", "plain"] { try await AddonStore.shared.install(manifestURL: "\(server.root)/\(name)/manifest.json") }
        _ = await asked.take()
    }
    private func leave(_ ids: [String]) { settings.switchProfile(to: before); ids.forEach(settings.deleteProfile) }
    private func say(_ line: String) { print("970| \(line)") }

    /// What the open profile's lists and searches do with the marked add-on.
    private func lists() async -> (gate: Bool, rows: Bool, search: Bool, anime: Bool) {
        let rows = AddonStore.shared.browsableCatalogs.contains { $0.addon.manifest.id == "made.up.marked" }
        _ = await asked.take()
        _ = await AddonClient.search(query: "made up")
        let search = await asked.take().contains { $0.hasPrefix("/marked/") }
        return (ParentalGate.includeAdult, rows, search, !AnimePolicy.hideAdult)
    }

    /// a) after switching
    func testAfterSwitching() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id, child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { leave([grownUp, child]) }
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        try await install()
        let there = await lists()
        say("grown-up, shown: \(there)")
        XCTAssertTrue(there.gate && there.rows && there.search && there.anime, "the control")
        settings.switchProfile(to: child)
        XCTAssertFalse(settings.isChosen(.showAdult))
        try await install()
        let here = await lists()
        say("child after switching: \(here)")
        XCTAssertFalse(here.gate || here.rows || here.search || here.anime)
    }

    /// a) over a restart: the first run leaves the child open, the second one starts Pier again.
    func testRestart1() async throws {
        let grownUp = settings.addProfile(name: "Restart grown-up").id, child = settings.addProfile(name: "Restart child", isKid: true).id
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        settings.switchProfile(to: child)
        say("left open: \(settings.activeProfile.name)")
    }
    func testRestart2() async throws {
        let left = settings.profiles.filter { $0.name.hasPrefix("Restart ") }
        try XCTSkipIf(left.isEmpty, "the first run comes before it")
        XCTAssertEqual(settings.activeProfile.name, "Restart child")
        let grownUp = try XCTUnwrap(left.first { !$0.isKid })
        XCTAssertTrue(settings.value(.showAdult, of: grownUp.id))
        try await install()
        let here = await lists()
        say("child after a restart: \(here), chosen: \(settings.isChosen(.showAdult))")
        XCTAssertFalse(here.gate || here.rows || here.search || here.anime)
        before = settings.profiles.first { !$0.name.hasPrefix("Restart ") }!.id
        leave(left.map(\.id))
    }

    /// a) what other devices send: the setting is in no synced line, and a grown-up's profile that is made a child's there.
    func testMadeAChildsOnAnotherDevice() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { leave([grownUp]) }
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        try await install()
        var told = try XCTUnwrap(TVCloudHome.shared.profiles.first { $0.id == grownUp })
        told.age = 7
        TVCloudHome.shared.update(told)
        XCTAssertTrue(ParentalGate.isActive)
        let here = await lists()
        say("made a child's by sync: \(here)")
        XCTAssertFalse(here.gate, "gate"); XCTAssertFalse(here.rows, "rows"); XCTAssertFalse(here.search, "search"); XCTAssertFalse(here.anime, "anime")
    }

    /// The same by hand on this Apple TV.
    func testMadeAChildsHere() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { leave([grownUp]) }
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        try await install()
        var held = settings.activeProfile
        held.isKid = true
        settings.updateProfile(held)
        let here = await lists()
        say("made a child's here: \(here)")
        XCTAssertFalse(here.gate, "gate"); XCTAssertFalse(here.rows, "rows"); XCTAssertFalse(here.search, "search"); XCTAssertFalse(here.anime, "anime")
    }

    /// b) who is asked for a film's sources, and what plays by itself.
    private func sources(_ who: String) async throws -> (asked: Bool, listed: Bool, plays: Bool) {
        _ = await asked.take()
        let feed = PlayStreamCache.shared.feed(for: film, episode: nil, fresh: true)
        let found = await feed.waitUntilComplete(timeout: 20)
        let paths = await asked.take()
        say("\(who): asked \(paths.filter { $0.contains("/stream/") }), listed \(found.streams.map(\.addon.name))")
        XCTAssertTrue(paths.contains { $0.hasPrefix("/plain/stream/") }, "the control, \(who)")
        // The marked one alone, so that the pick can only be its.
        let plain = try XCTUnwrap(AddonStore.shared.addons.first { $0.manifest.id == "made.up.plain" })
        AddonStore.shared.setEnabled(plain, false)
        try await Task.sleep(for: .milliseconds(100))
        let model = StreamPickerModel(item: film, episode: nil, episodes: [], autoPlay: true)
        model.start()
        var plays = false
        for _ in 0..<600 {
            if case .starting(let target, _) = model.auto, case .stream(let stream) = target.source { plays = stream.addon.name == "Made-up marked"; break }
            if model.auto == .off { break }
            try await Task.sleep(for: .milliseconds(20))
        }
        model.stop()
        AddonStore.shared.setEnabled(plain, true)
        say("\(who): autoplay picks the marked one: \(plays)")
        return (paths.contains { $0.hasPrefix("/marked/stream/") }, found.streams.contains { $0.addon.name == "Made-up marked" }, plays)
    }

    /// A child that is made while the grown-up is open, one whose own saved setting says "shown", and one with a PIN around it:
    /// hidden in all, and nothing saved is changed for it.
    func testAChildMadeByAGrownUpWhoShowsIt() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        let child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { leave([grownUp, child]) }
        say("a new child's own setting: \(settings.value(.showAdult, of: child))")
        XCTAssertFalse(settings.value(.showAdult, of: child))
        settings.set(.showAdult, true, of: child)
        settings.switchProfile(to: child)
        try await install()
        for pin in ["", "2468"] {
            var held = settings.profiles.first { $0.id == grownUp }!
            held.pin = pin
            settings.updateProfile(held)
            let here = await lists()
            say("child with its own setting on, a grown-up's PIN: \(!pin.isEmpty): \(here)")
            XCTAssertFalse(here.gate || here.rows || here.search || here.anime)
            let got = try await sources("child with its own setting on")
            XCTAssertFalse(got.asked || got.listed || got.plays)
        }
        XCTAssertTrue(settings[.showAdult], "what is saved stays")
        XCTAssertEqual(AddonStore.shared.addons.filter { $0.manifest.id.hasPrefix("made.up.") }.count, 2, "both stay installed")
        XCTAssertTrue(AddonStore.shared.addons.allSatisfy(AddonStore.shared.isEnabled), "and switched on")
        var held = settings.profiles.first { $0.id == grownUp }!
        held.pin = ""
        settings.updateProfile(held)
    }

    /// The list a grown-up's page had gathered is not the child's when that profile is made a child's; a grown-up again sees it all.
    func testAListGatheredBeforeItWasMadeAChilds() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { leave([grownUp]) }
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        try await install()
        func listed() async -> Bool {
            let found = await PlayStreamCache.shared.feed(for: film, episode: nil).waitUntilComplete(timeout: 20)
            return found.streams.contains { $0.addon.name == "Made-up marked" }
        }
        func make(kid: Bool) { var held = settings.activeProfile; held.isKid = kid; settings.updateProfile(held) }
        let first = await listed()
        make(kid: true)
        let child = await listed()
        make(kid: false)
        let again = await listed()
        say("listed: grown-up \(first), made a child's \(child), grown-up again \(again)")
        XCTAssertTrue(first); XCTAssertFalse(child); XCTAssertTrue(again)
        XCTAssertTrue(settings[.showAdult])
    }

    /// Home was open with the marked add-on's row when the profile was made a child's.
    func testHomesRowsGoAtOnce() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { leave([grownUp]) }
        settings.switchProfile(to: grownUp)
        settings[.showAdult] = true
        try await install()
        let home = HomeModel(catalog: { _ in HomeRowCatalog.addonSpecs(dedupAgainst: nil) })
        home.start()
        func names() -> Set<String> { Set(home.specs.compactMap(\.subtitle)) }
        XCTAssertTrue(names().contains("Made-up marked"))
        var held = settings.activeProfile
        held.isKid = true
        settings.updateProfile(held)
        for _ in 0..<100 where names().contains("Made-up marked") { try await Task.sleep(for: .milliseconds(20)) }
        say("rows once it is a child's: \(names().sorted())")
        XCTAssertFalse(names().contains("Made-up marked")); XCTAssertTrue(names().contains("Made-up plain"))
    }

    func testAMarkedAddonAndAChildsFilm() async throws {
        let child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { leave([child]) }
        settings.switchProfile(to: child)
        try await install()
        let got = try await sources("child, adult content hidden")
        XCTAssertFalse(got.asked, "asked"); XCTAssertFalse(got.listed, "listed"); XCTAssertFalse(got.plays, "plays")
    }

    /// Nothing changes for a grown-up: what is installed and on is asked.
    func testAMarkedAddonOfAGrownUp() async throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { leave([grownUp]) }
        settings.switchProfile(to: grownUp)
        try await install()
        let got = try await sources("grown-up, adult content hidden")
        XCTAssertTrue(got.asked, "asked"); XCTAssertTrue(got.listed, "listed"); XCTAssertTrue(got.plays, "plays")
    }

    /// Details and subtitles go to the same add-ons.
    func testDetailsAndSubtitlesOfAChildsFilm() async throws {
        let child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { leave([child]) }
        settings.switchProfile(to: child)
        try await install()
        for resource in ["meta", "subtitles", "stream"] {
            let names = AddonStore.shared.addons(providing: resource, type: "movie", id: film.id).map(\.manifest.name)
            say("child, \(resource) would ask \(names)")
            XCTAssertFalse(names.contains("Made-up marked"), resource)
        }
    }

    /// A row somebody added to Home whose titles come from the marked add-on.
    func testAnAddedRowOfAChild() async throws {
        let child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { leave([child]) }
        settings.switchProfile(to: child)
        try await install()
        for id in ["plain", "marked"] {
            let raw = LinkValue.object(["addonId": .string("made.up.\(id)"), "type": .string("movie"), "catalogId": .string("top")])
            _ = try await XCTUnwrap(HomeSourceFeed(catalog: raw)).load(page: 1)
            let paths = await asked.take()
            say("child, added row of \(id): asked \(paths)")
            XCTAssertEqual(paths.isEmpty, id == "marked", id)
            XCTAssertEqual(try XCTUnwrap(HomeSourceFeed(catalog: raw)).name, id == "marked" ? "Titles" : "Top")
        }
        // The question before an empty Stremio account is filled names what is installed.
        let installed = AddonStore.shared.addons, read = AddonsAccountStrip.names(installed)
        XCTAssertFalse(read.contains("marked"), read); XCTAssertTrue(read.hasSuffix("Made-up plain and 1 more"), read)
        // Not `before`: in the run after the restart that is the child who was left open.
        let grownUp = settings.addProfile(name: "Made-up grown-up").id
        defer { leave([grownUp]) }
        settings.switchProfile(to: grownUp)
        XCTAssertTrue(AddonsAccountStrip.names(installed).contains("Made-up marked"))
    }

    /// b) extensions marked 18+.
    func testAMarkedExtension() throws {
        let grownUp = settings.addProfile(name: "Made-up grown-up").id, child = settings.addProfile(name: "Made-up child", isKid: true).id
        defer { leave([grownUp, child]) }
        let format = try XCTUnwrap(["nuvio"].first { ForeignKind(format: $0) == .streams })
        let marked = ForeignAddon(entry: ForeignEntry(format: format, id: "made-up", name: "Made-up extension", version: "1", lang: [], types: [], animeOnly: false, nsfw: true, fields: []), fields: [])
        settings.switchProfile(to: grownUp)
        settings[.foreignAddons] = [marked]
        XCTAssertTrue(ForeignAddons.usable(.streams).isEmpty, "hidden")
        settings[.showAdult] = true
        XCTAssertEqual(ForeignAddons.usable(.streams).count, 1, "the control")
        settings.switchProfile(to: child)
        settings[.foreignAddons] = [marked]
        XCTAssertTrue(ForeignAddons.usable(.streams).isEmpty, "a child")
        settings[.showAdult] = true
        XCTAssertTrue(ForeignAddons.usable(.streams).isEmpty, "a child whose own setting is on")
        say("extensions checked with \(format)")
    }
}
