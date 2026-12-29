import XCTest

/// Where a film on the TV is remembered.
@MainActor
final class CastProgressTests: XCTestCase {
    private final class Library: PlaybackReporting {
        var places: [Double] = [], ends: [(position: Double, finished: Bool)] = []
        func playbackProgress(media: MediaRef, position: Double, duration: Double) { places.append(position) }
        func playbackEnded(media: MediaRef, position: Double, duration: Double, finished: Bool) { ends.append((position, finished)) }
    }
    private let library = Library()

    override func setUp() async throws {
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        PlayerPresenter.shared.reporter = library
    }
    override func tearDown() async throws { ProfileSpace.current = ProfileSpace(id: "test-parent") }

    func testAFilmOnTheTVStaysOutOfTheNextProfile() {
        let player = PlayerViewModel(film: "tt1")
        player.castStarted()
        XCTAssertTrue(player.isPaused)
        player.castReached(600, of: "tt1")
        XCTAssertEqual(library.places, [600])
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        player.castReached(660, of: "tt1")
        player.close()
        XCTAssertEqual(library.places, [600])
        XCTAssertEqual(library.ends.count, 0)
        ProfileSpace.current = ProfileSpace(id: "test-parent")
        player.castReached(720, of: "tt1")
        XCTAssertEqual(library.places, [600, 720])
    }

    func testAnEpisodeFinishedOnTheTVIsFinishedHere() {
        let player = PlayerViewModel(film: "tt1")
        player.castStarted()
        player.castReached(3000, of: "tt1")
        player.close()
        XCTAssertEqual(library.ends.map(\.finished), [false])
        player.castEnded(at: 5990, of: "tt1")
        XCTAssertEqual(library.ends.map(\.finished), [false, true])
        XCTAssertEqual(library.ends.last?.position, 5990)
    }

    func testStoppedHalfwayOrForAnotherEpisodeIsNot() {
        let player = PlayerViewModel(film: "tt1")
        player.castEnded(at: 1200, of: "tt1")
        XCTAssertEqual(player.position, 1200)
        player.castEnded(at: 5990, of: "tt2")
        XCTAssertEqual(player.position, 1200, "another episode is open here")
        player.close()
        player.castEnded(at: 2400, of: "tt1")
        XCTAssertEqual(library.ends.map(\.finished), [false])
    }

    /// Told every 15 seconds, and a jump on the cast bar right before Stop isn't told at all.
    func testStoppedWithThePlayerClosedKeepsThePlace() {
        let player = PlayerViewModel(film: "tt1")
        player.castStarted()
        player.castReached(600, of: "tt1")
        player.close()
        player.castEnded(at: 1800)
        XCTAssertEqual(library.places, [600, 1800])
        ProfileSpace.current = ProfileSpace(id: "test-kid")
        player.castEnded(at: 1900)
        XCTAssertEqual(library.places, [600, 1800], "none of the next profile's business")
    }

    /// The last place belongs to the profile that is being left.
    func testClosingAtOnceSavesTheLastPlace() {
        let player = PlayerViewModel(film: "tt1")
        PlayerViewModel.current = player
        PlayerPresenter.shared.current = player.request
        player.position = 300
        PlayerPresenter.shared.closeNow()
        XCTAssertNil(PlayerPresenter.shared.current)
        XCTAssertTrue(player.closed)
        XCTAssertEqual(library.ends.map(\.position), [300])
    }
}
