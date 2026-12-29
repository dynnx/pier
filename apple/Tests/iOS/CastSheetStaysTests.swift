import SwiftUI
import XCTest
@testable import Harbor

/// The cast list stays open while a film plays: the controls it hangs on don't hide behind it.
@MainActor
final class CastSheetStaysTests: XCTestCase {
    private struct Screen: View {
        let vm: PlayerViewModel
        @State private var top: CGFloat = 0
        @State private var bottom: CGFloat = 0
        var body: some View {
            ZStack {
                Color.black
                if vm.controlsVisible { PlayerControls(vm: vm, topEnd: $top, bottomHeight: $bottom, close: {}) }
            }
        }
    }

    func testTheListStaysWhileAFilmPlays() async throws {
        let vm = PlayerViewModel(request: PlaybackRequest(url: URL(string: "https://media.invalid/film.mp4")!, title: "Harbour Lights"))
        (vm.phase, vm.isReady, vm.isPaused, vm.duration) = (.playing, true, false, 5400)
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 5
        let host = UIHostingController(rootView: Screen(vm: vm))
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .seconds(0.5))

        vm.showControls()
        vm.castListOpen = true
        try await Task.sleep(for: .seconds(1.5))
        XCTAssertNotNil(host.presentedViewController, "the list opens")
        try await Task.sleep(for: .seconds(4))
        XCTAssertTrue(vm.controlsVisible)
        XCTAssertNotNil(host.presentedViewController, "and is still there after the controls' time")

        vm.castListOpen = false
        try await Task.sleep(for: .seconds(5))
        XCTAssertNil(host.presentedViewController)
        XCTAssertFalse(vm.controlsVisible, "closed, they hide again by themselves")
    }
}
