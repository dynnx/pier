import SwiftUI
import XCTest

/// Home's two older banners while VoiceOver reads them out. Waits their real 7 and 10 seconds.
@MainActor
final class StillBannerTests: XCTestCase {
    func testTheyWaitForVoiceOverAndGoOnWithoutIt() async throws {
        let read: [BannerState] = [HomeBanner(voiceOver: true), TileBanner(voiceOver: true)]
        let seen: [BannerState] = [HomeBanner(voiceOver: false), TileBanner(voiceOver: false)]
        let turning = (read + seen).map { banner in Task { await banner.turn() } }
        try await Task.sleep(for: .seconds(11))
        turning.forEach { $0.cancel() }
        XCTAssertEqual(read.map(\.showing), ["a", "a"], "it changed while it was read out")
        XCTAssertEqual(seen.map(\.showing), ["b", "b"])
    }
}

/// What the two loops ask of their views.
@MainActor class BannerState {
    struct Title { var id: String }
    let voiceOver: Bool
    init(voiceOver: Bool) { self.voiceOver = voiceOver }
    let items = [Title(id: "a"), Title(id: "b")], reduceMotion = false, scenePhase = ScenePhase.active, userTouched = false, isHeld = false
    var metas: [Title] { items }
    var current: String? = "a", shown: String?
    var showing: String? { shown ?? current }
    func turn() async {}
}
extension Animation { static func harbor(_ seconds: Double = 0.3) -> Animation { .linear(duration: seconds) } }
