import XCTest

/// A film sent to a TV while a Watch Together room watches it.
@MainActor
final class RoomCastTests: XCTestCase {
    private var store: TogetherStore { .shared }
    private var told: [TogetherSyncState] { store.client.published }
    private var player: PlayerViewModel!
    private var clock: Timer?

    override func setUp() async throws {
        ProfileStore.shared.active = Profile()
        player = PlayerViewModel(film: "tt1")
        player.position = 600
        let player = player!
        // The player moves on while it plays.
        clock = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
            MainActor.assumeIsolated { if !player.isPaused { player.position += 0.05 * player.speed } }
        }
        PlayerViewModel.current = player
        store.createRoom()
    }
    override func tearDown() async throws {
        clock?.invalidate()
        CastStore.shared.media = nil
        store.leave()
        PlayerViewModel.current = nil
        UIApplication.shared.applicationState = .active
    }

    private func wait(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
    private func cast() {
        CastStore.shared.media = CastMedia(url: player.currentURL)
        CastStore.shared.playerState = .playing
        player.castStarted()
    }

    func testTheRoomGoesOnWhileTheHostsTVPlays() async throws {
        await wait(0.8)
        XCTAssertEqual(told.last?.playing, true)
        cast()
        let before = told.count
        await wait(2.6)
        XCTAssertGreaterThan(told.count, before)
        XCTAssertTrue(told.allSatisfy(\.playing), "nobody is stopped")
        XCTAssertEqual(try XCTUnwrap(told.last).positionSeconds, 603, accuracy: 1.5)
        XCTAssertTrue(player.isPaused)

        // Back on the phone: it joins the room again, not the other way round.
        CastStore.shared.media = nil
        player.seek(to: 700)
        await wait(2.4)
        XCTAssertFalse(player.isPaused)
        XCTAssertTrue(told.allSatisfy(\.playing))
        XCTAssertEqual(try XCTUnwrap(told.last).positionSeconds, 605.5, accuracy: 2)
    }

    /// The system player has a guest's video (AirPlay): the player underneath stands still, and the room must not stop for it.
    func testAGuestsCoveredPlayerDoesNotStopTheRoom() async throws {
        func say(_ position: Double) {
            var state = TogetherSyncState(
                mediaId: "tt1", mediaTitle: "tt1", episode: nil, posterUrl: nil, positionSeconds: position,
                playing: true, updatedAt: TogetherWire.nowMs(), updatedBy: "sam"
            )
            state.buffering = false
            state.sampledAt = TogetherWire.nowMs()
            store.client.snapshot.hostClientId = "sam"
            store.client.snapshot.started = true
            store.client.snapshot.syncState = state
            store.client.onEvent?(.snapshot)
            store.client.onEvent?(.state(state))
        }
        say(600)
        await wait(0.8)
        XCTAssertFalse(player.isPaused)
        player.pause()
        player.isCovered = true
        await wait(1)
        store.client.commands = []
        for second in 1...4 {
            say(601.8 + Double(second))
            await wait(1)
        }
        XCTAssertEqual(store.client.commands, [])
        XCTAssertTrue(player.isPaused)
    }

    func testAGuestCanPauseTheHostsTV() async throws {
        await wait(0.8)
        cast()
        await wait(0.5)
        store.client.onEvent?(.command(from: "sam", .pause))
        await wait(0.5)
        XCTAssertTrue(CastStore.shared.isPaused)
        XCTAssertEqual(told.last?.playing, false)
        XCTAssertEqual(told.last?.cause?.by, "sam")
        store.client.onEvent?(.command(from: "sam", .play))
        await wait(0.5)
        XCTAssertFalse(CastStore.shared.isPaused)
        XCTAssertEqual(told.last?.playing, true)
        XCTAssertTrue(player.isPaused, "not the phone")
    }

    func testTheRoomGoesOnWhenTheHostClosesThePlayerHere() async throws {
        await wait(0.8)
        cast()
        await wait(0.5)
        player.close()
        let before = told.count
        await wait(2.4)
        XCTAssertGreaterThan(told.count, before, "guests run on for half a minute at most without a word")
        XCTAssertTrue(told.allSatisfy(\.playing))
        XCTAssertEqual(try XCTUnwrap(told.last).positionSeconds, 603.5, accuracy: 1.5)
        // The TV is done too, and nothing here holds the player any more.
        clock?.invalidate()
        player = nil
        CastStore.shared.media = nil
        await wait(0.6)
        XCTAssertEqual(told.last?.playing, false)
    }

    func testThePauseOnTheCastBarIsToldToTheRoom() async throws {
        await wait(0.8)
        cast()
        await wait(0.5)
        CastStore.shared.pause()
        await wait(1.8)
        XCTAssertEqual(told.last?.playing, false)
        XCTAssertEqual(told.last?.cause?.action, "pause")
        XCTAssertEqual(told.last?.cause?.by, store.clientId)
        CastStore.shared.play()
        await wait(1.8)
        XCTAssertEqual(told.last?.playing, true)
        // A moment's pause while the TV loads is nobody's.
        let before = told.count
        CastStore.shared.pause()
        await wait(0.5)
        CastStore.shared.play()
        await wait(1.5)
        XCTAssertTrue(told[before...].allSatisfy(\.playing))
    }

    func testAGuestsTVAsksNothingOfTheRoom() async throws {
        let host = "sam"
        func say(_ position: Double) {
            var state = TogetherSyncState(mediaId: "tt1", mediaTitle: "tt1", episode: nil, posterUrl: nil, positionSeconds: position,
                                          playing: true, updatedAt: TogetherWire.nowMs(), updatedBy: host)
            state.buffering = false
            state.sampledAt = TogetherWire.nowMs()
            store.client.snapshot.hostClientId = host
            store.client.snapshot.started = true
            store.client.snapshot.syncState = state
            store.client.onEvent?(.snapshot)
            store.client.onEvent?(.state(state))
        }
        say(600)
        await wait(0.8)
        XCTAssertFalse(player.isPaused)
        cast()
        for i in 1...3 { say(600.8 + Double(i) * 0.5); await wait(0.5) }
        XCTAssertEqual(store.client.commands, [], "no pause for everybody")
        XCTAssertTrue(player.isPaused, "the phone doesn't play along")
        CastStore.shared.media = nil
        player.seek(to: 700)
        await wait(0.8)
        XCTAssertEqual(store.client.commands, [])
        XCTAssertFalse(player.isPaused)
        XCTAssertEqual(player.position, 603.5, accuracy: 2)
    }
}
