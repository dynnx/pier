import SwiftUI
import XCTest
@testable import Harbor

/// A question window writes its buttons in the tint it gets, and the chosen button is white: an orange accent can't be read there.
@MainActor final class SystemWindowTests: XCTestCase {
    private let accent = Color(red: 1, green: 0.5, blue: 0)

    func testAQuestionNeverTakesTheAccent() async throws {
        let plain = try await tint(of: Text("Page").tint(accent).alert("Play?", isPresented: .constant(true)) { Button("Play") {} })
        let alert = try await tint(of: Text("Page").systemAlert("Play?", isPresented: .constant(true)) { Button("Play") {} } message: { Text("Why") }.tint(accent))
        let about = try await tint(of: Text("Page").systemAlert("Play?", isPresented: .constant(true), presenting: 1) { _ in Button("Play") {} } message: { _ in Text("Why") }.tint(accent))
        let dialog = try await tint(of: Text("Page").systemDialog("Remove?", isPresented: .constant(true), titleVisibility: .visible) { Button("Remove") {} }.tint(accent))
        XCTAssertFalse(isAccent(plain), "no accent around the window: the system's own color")
        XCTAssertFalse(isAccent(alert))
        XCTAssertFalse(isAccent(about))
        XCTAssertFalse(isAccent(dialog))
    }

    /// Every window goes through the two in SystemWindows.swift.
    func testNoWindowIsAskedPastThem() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("tvOS/HarborTV")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil)).compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "SystemWindows.swift" }
        XCTAssertGreaterThan(files.count, 100)
        for file in files {
            let text = try String(contentsOf: file, encoding: .utf8)
            XCTAssertFalse(text.contains(".alert(") || text.contains(".confirmationDialog("), file.lastPathComponent)
        }
    }

    private func tint(of page: some View) async throws -> UIColor {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let before = scene.windows.first(where: \.isKeyWindow), window = UIWindow(windowScene: scene)
        let host = UIHostingController(rootView: page)
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; before?.makeKey() }
        for _ in 0..<50 where host.presentedViewController == nil { try await Task.sleep(for: .milliseconds(100)) }
        return try XCTUnwrap(host.presentedViewController?.view.tintColor, "the window never came")
    }

    private func isAccent(_ color: UIColor) -> Bool {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        return abs(r - 1) < 0.05 && abs(g - 0.5) < 0.05 && b < 0.05
    }
}

/// The source page of a film nobody has a source for, in the look with the system's menu across the top (BUG 946).
@MainActor final class SourcePageRoomTests: XCTestCase {
    func testNothingOnTheSourcePageStartsUnderTheMenu() async throws {
        let settings = AppSettings.shared, before = settings.activeProfileID, url = "http://127.0.0.1:9/manifest.json"
        let ids = [settings.addProfile(name: "Made-up child", isKid: true).id, settings.addProfile(name: "Made-up grown-up").id]
        defer {
            settings.switchProfile(to: before)
            NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
            for id in ids { settings.deleteProfile(id: id) }
        }
        let resources = try JSONDecoder().decode([AddonResource].self, from: Data(#"["stream"]"#.utf8))
        for (id, buttons) in zip(ids, [3, 4]) { for size in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            settings.switchProfile(to: id)
            settings[.themeID] = HarborTheme.harbor.id
            settings[.menuPosition] = MenuPosition.top.rawValue
            settings[.installedAddons] = [AddonStoreEntry(url: url)]
            DiskCache.data.save(settings.profileFile("addon-manifests.json"), [url: AddonManifest(id: "made-up", name: "Made-up", version: nil, description: nil, logo: nil,
                background: nil, types: ["movie"], idPrefixes: nil, resources: resources, catalogs: nil, behaviorHints: nil)])
            NotificationCenter.default.post(name: .harborProfileChanged, object: nil)
            XCTAssertEqual(AddonStore.shared.enabledAddons.map(\.transportUrl), [url])
            let film = MediaItem(id: "tt9900946", type: .movie, title: "Made-up", year: 2004, imdbID: "tt9900946")
            let (menu, page) = try await items(on: StreamPickerView(item: film, episode: nil, episodes: [], autoPlay: false), size, until: buttons)
            let end = try XCTUnwrap(menu.map(\.maxY).max(), "no menu"), top = try XCTUnwrap(page.map(\.minY).min(), "no buttons")
            XCTAssertGreaterThanOrEqual(top, end, "child \(id == ids[0]), \(size.rawValue)")
            XCTAssertLessThan(top, end + 60, "far below the menu")
            XCTAssertEqual(page.count, buttons, "more is a way to filter nothing: \(page)")
        } }
    }

    /// Where everything is that can have focus: in the menu, and on the page.
    private func items(on page: some View, _ size: UIContentSizeCategory, until count: Int) async throws -> (menu: [CGRect], page: [CGRect]) {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let before = scene.windows.first(where: \.isKeyWindow), window = UIWindow(windowScene: scene)
        window.traitOverrides.preferredContentSizeCategory = size
        window.rootViewController = UIHostingController(rootView: TabView {
            Tab("Home", systemImage: "house") { RoomStack { page } }
            Tab("Kids", systemImage: "star") { Text("Kids") }
        }.tabViewStyle(.tabBarOnly))
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil; before?.makeKey() }
        var menu: [CGRect] = [], other: [CGRect] = [], seen: Set<ObjectIdentifier> = []
        func look(_ place: any UIFocusEnvironment, inMenu: Bool) {
            guard seen.insert(ObjectIdentifier(place)).inserted else { return }
            let inMenu = inMenu || place is UITabBar
            if let container = place.focusItemContainer {
                for item in container.focusItems(in: container.coordinateSpace.bounds) {
                    // A row that reaches up to the screen's edge keeps its buttons below that edge; their frames leave it out.
                    var up: (any UIFocusEnvironment)? = item
                    while let now = up, !(now is UIScrollView) { up = now.parentFocusEnvironment }
                    let edge = (up as? UIScrollView).map { $0.safeAreaInsets.top - $0.adjustedContentInset.top } ?? 0
                    let frame = container.coordinateSpace.convert(item.frame, to: window.coordinateSpace).offsetBy(dx: 0, dy: edge)
                    if item.canBecomeFocused, !(item is UITabBar), !(item is UIScrollView), !seen.contains(ObjectIdentifier(item)) {
                        if inMenu { menu.append(frame) } else { other.append(frame) }
                    }
                    look(item, inMenu: inMenu)
                }
            }
            if let view = place as? UIView { for part in view.subviews { look(part, inMenu: inMenu) } }
        }
        // Until the search is over and the page has settled.
        for _ in 0..<24 where menu.isEmpty || other.count != count {
            try await Task.sleep(for: .milliseconds(500))
            (menu, other, seen) = ([], [], [])
            look(window, inMenu: false)
        }
        try await Task.sleep(for: .seconds(1))
        (menu, other, seen) = ([], [], [])
        look(window, inMenu: false)
        return (menu, other)
    }
}
