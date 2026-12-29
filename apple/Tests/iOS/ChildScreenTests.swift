@testable import Harbor
import SwiftUI
import XCTest

/// What is really on the screen when a child comes after a grown-up whose Home has an add-on marked 18+ (BUG 971).
@MainActor
final class ChildScreenTests: XCTestCase {
    private var profiles: ProfileStore { .shared }
    private var before = "", made: [String] = [], server: LocalServer!, picture: URL!
    private let gate = Gate()
    /// Holds the add-on's answers back until a test lets them go.
    private final class Gate: @unchecked Sendable {
        private let lock = NSLock()
        private var shut = false, came = 0
        var asked: Int { lock.withLock { came } }
        func set(shut: Bool) { lock.withLock { self.shut = shut } }
        func pass() async {
            lock.withLock { came += 1 }
            while lock.withLock({ shut }) { try? await Task.sleep(for: .milliseconds(10)) }
        }
    }

    override func setUp() async throws {
        try XCTSkipIf(ParentalStore.shared.locksAdult || profiles.hasGrownUpPin, "Somebody's own PIN is set here.")
        // The marked add-on's posters are one colour that nothing else here has.
        picture = FileManager.default.temporaryDirectory.appending(path: "marked-\(UUID().uuidString).png")
        try UIGraphicsImageRenderer(size: CGSize(width: 200, height: 300)).pngData { UIColor(red: 1, green: 0, blue: 1, alpha: 1).setFill(); $0.fill(CGRect(x: 0, y: 0, width: 200, height: 300)) }.write(to: picture)
        let poster = picture.absoluteString
        server = try await LocalServer { [gate] request in
            if request.path.contains("/catalog/") { await gate.pass() }
            let metas = (0..<12).map { "{\"id\": \"made\($0)\", \"type\": \"movie\", \"name\": \"Marked \($0)\", \"poster\": \"\(poster)\"}" }.joined(separator: ",")
            return (200, "{\"metas\": [\(metas)], \"streams\": [], \"subtitles\": []}")
        }
        before = profiles.activeID
    }
    override func tearDown() async throws {
        gate.set(shut: false)
        guard !before.isEmpty else { return }
        profiles.isPicking = false
        profiles.switchTo(before, parent: true)
        for id in made { profiles.delete(id) }
        server.stop()
        try? FileManager.default.removeItem(at: picture)
    }
    private func add(_ name: String, kid: Bool = false) -> String {
        let id = profiles.add(Profile(id: "", name: name, kid: kid ? KidSettings() : nil)).id
        made.append(id)
        return id
    }
    private func marked() throws -> Addon {
        let manifest = """
        {"id": "test.marked", "version": "1.0.0", "name": "marked", "types": ["movie"], "resources": ["catalog"],
         "catalogs": [{"type": "movie", "id": "a", "name": "One"}, {"type": "movie", "id": "b", "name": "Two"}, {"type": "movie", "id": "c", "name": "Three"}], "behaviorHints": {"adult": true}}
        """
        return Addon(transportUrl: server.root + "/marked/manifest.json", manifest: try JSONDecoder().decode(AddonManifest.self, from: Data(manifest.utf8)))
    }

    /// How much of the screen has that colour, also thinned out by a fade.
    private func share(settled: Bool = false) -> Double { look(settled: settled).share }
    /// How strong it is where it is strongest: 255 in full, less in a fade.
    private func strength() -> Int { look().strength }
    private func look(settled: Bool = false) -> (share: Double, strength: Int) {
        guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.windows.first }).first else { return (-1, -1) }
        let w = 60, h = 130
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let format = UIGraphicsImageRendererFormat(); format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: format).image { _ in window.drawHierarchy(in: CGRect(x: 0, y: 0, width: w, height: h), afterScreenUpdates: settled) }
        let context = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.draw(image.cgImage!, in: CGRect(x: 0, y: 0, width: w, height: h))
        var hits = 0, strongest = 0
        for i in stride(from: 0, to: bytes.count, by: 4) {
            let r = Int(bytes[i]), g = Int(bytes[i + 1]), b = Int(bytes[i + 2])
            if abs(r - b) < 30 { strongest = max(strongest, min(r, b) - g) }
            if min(r, b) - g > 12, abs(r - b) < 30 { hits += 1 }
        }
        return (Double(hits) / Double(w * h), strongest)
    }
    /// The most there is of it, from the first picture drawn after what was just done.
    private func most(for seconds: Double) async -> Double {
        // What the screen shows until then is from before. On a busy computer drawing it can lag, so it isn't a fixed time:
        // `settled` waits until what was just done is drawn.
        try? await Task.sleep(for: .milliseconds(30))
        let start = Date()
        var most = share(settled: true)
        if most > 0 { NSLog("SEEN at once %f", most) }
        while Date().timeIntervalSince(start) < seconds {
            let now = share()
            if now > 0 { NSLog("SEEN %f after %f", now, Date().timeIntervalSince(start)) }
            most = max(most, now)
            try? await Task.sleep(for: .milliseconds(10))
        }
        return most
    }
    /// A grown-up with adult titles allowed, on a Home that shows every list of the marked add-on. `held`: they were asked for and haven't come.
    private func grownUp(held: Bool = false) async throws {
        gate.set(shut: held)
        profiles.switchTo(add("Ann"), parent: true)
        AppSettings.shared.hasOnboarded = true
        AppSettings.shared.hideAdult = false
        for addon in AddonStore.shared.addons { AddonStore.shared.remove(addon) }
        AddonStore.shared.add(try marked())
        HomeRailsStore.shared.classicHome = true
        // A page an earlier test left open, such as a new recovery code, would cover Home.
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first?.rootViewController }.forEach { $0.dismiss(animated: false) }
        for _ in 0..<200 where held ? gate.asked < 3 : share() < 0.05 { try await Task.sleep(for: .milliseconds(50)) }
        if held { XCTAssertGreaterThanOrEqual(gate.asked, 3, "the control: they were asked for") }
        else { XCTAssertGreaterThan(share(), 0.05, "the control: a grown-up sees them") }
    }
    private func check(_ what: String, line: UInt = #line) async {
        gate.set(shut: false)
        XCTAssertTrue(KidsGate.isActive, what, line: line)
        let most = await most(for: 1.5)
        XCTAssertEqual(most, 0, what, line: line)
    }
    private func makeAChilds() {
        var ann = profiles.active
        ann.kid = KidSettings()
        profiles.update(ann)
    }

    /// The control for the ones below: a late answer does reach a grown-up's screen, and a fade is seen as one.
    func testWhatAGrownUpSees() async throws {
        try await grownUp(held: true)
        XCTAssertEqual(share(), 0)
        gate.set(shut: false)
        for _ in 0..<200 where share() < 0.05 { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertGreaterThan(share(), 0.05)
        try await Task.sleep(for: .seconds(1))
        // The page's own fade counts, whatever `withAnimation` says: a quarter of a second, nearly all of it in the first tenth. So the
        // whole of it is looked at, not one moment. More than once, as a busy computer can draw nothing in between.
        var between: [Int] = []
        for turn in 0..<5 where between.isEmpty {
            XCTAssertGreaterThan(strength(), 240, "there in full before it")
            let start = Date()
            var seen: [(at: Int, strength: Int)] = []
            withAnimation(.harbor()) { profiles.isPicking = true }
            while Date().timeIntervalSince(start) < 1 {
                seen.append((Int(Date().timeIntervalSince(start) * 1000), strength()))
                try await Task.sleep(for: .milliseconds(5))
            }
            NSLog("FADE %d: %@", turn, seen.map { "\($0.at):\($0.strength)" }.joined(separator: " "))
            between = seen.map(\.strength).filter { $0 > 12 && $0 < 240 }
            // The covering page's own greys end 1 to 3 apart when drawn this small; anything of the posters coming back is more.
            for (one, next) in zip(seen, seen.dropFirst()) { XCTAssertLessThanOrEqual(next.strength, one.strength + 3, "it only goes, at \(next.at) ms") }
            XCTAssertEqual(share(settled: true), 0, "covered")
            if between.isEmpty { profiles.isPicking = false; try await Task.sleep(for: .seconds(1)) }
        }
        XCTAssertFalse(between.isEmpty, "half faded under \u{201C}Who's watching?\u{201D}")
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(share(), 0)
    }
    /// Picked on "Who's watching?", the way a tap there does it.
    func testAChildIsPicked() async throws {
        for held in [false, true] {
            let kim = add("Kim", kid: true)
            try await grownUp(held: held)
            withAnimation(.harbor()) { profiles.isPicking = true }
            try await Task.sleep(for: .seconds(1))
            profiles.switchTo(kim)
            await check("picked, held: \(held)")
        }
    }
    /// The same before that page has covered Home, and with nothing over Home at all.
    func testAChildComesAtOnce() async throws {
        for (held, picking) in [(false, false), (true, false), (false, true), (true, true)] {
            let kim = add("Kim", kid: true)
            try await grownUp(held: held)
            if picking { withAnimation(.harbor()) { profiles.isPicking = true }; try await Task.sleep(for: .milliseconds(60)) }
            profiles.switchTo(kim)
            await check("at once, held: \(held), picking: \(picking)")
        }
    }
    /// The open profile is made a child's, here or on another device.
    func testTheOpenProfileIsMadeAChilds() async throws {
        for held in [false, true] {
            try await grownUp(held: held)
            makeAChilds()
            await check("made a child's, held: \(held)")
        }
    }
    /// The same within a change that fades.
    func testMadeAChildsWithAFade() async throws {
        try await grownUp()
        withAnimation(.harbor()) { makeAChilds() }
        await check("made a child's, fading")
    }
}
