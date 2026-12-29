import XCTest
@testable import Harbor

/// Removing a title from the Simkl list: what is asked, what is said, and what Simkl is told. Simkl is a stand-in that notes every call.
@MainActor
final class SimklListTests: XCTestCase {
    private let film = MediaItem(id: "tt0111161", type: .movie, title: "Film")
    private let show = MediaItem(id: "tt0944947", type: .series, title: "Show")
    private var calls: [String] = []
    /// Holds back the next answer to such a call.
    private var waits: [String: () async -> Void] = [:]
    /// Simkl's list from now on.
    private var listAfter: String?

    /// The room with both titles listed. `watched`: the show's watched episodes in Simkl's words; `fails`: the calls that go wrong.
    private func room(watched: String = "0", fails: [String] = []) -> LibraryRoomModel {
        let model = LibraryRoomModel()
        model.simklWatchlist = .loaded([film, show])
        let list = """
        {"movies": [{"movie": {"title": "Film", "ids": {"imdb": "tt0111161", "tmdb": "7"}}}],
         "shows": [{"watched_episodes_count": \(watched), "show": {"title": "Show", "ids": {"imdb": "tt0944947", "tmdb": "7"}}}]}
        """
        model.askSimkl = { _ in { path, method, body in
            let sent = try body.map { String(decoding: try JSONSerialization.data(withJSONObject: $0, options: .sortedKeys), as: UTF8.self) } ?? ""
            self.calls.append("\(method) \(path.prefix { $0 != "?" }) \(sent)".trimmingCharacters(in: .whitespaces))
            if let wait = self.waits[method] { self.waits[method] = nil; await wait() }
            if fails.contains(method) { throw URLError(.notConnectedToInternet) }
            return try JSONDecoder().decode(JSONValue.self, from: Data((self.listAfter ?? list).utf8))
        } }
        return model
    }
    private let look = "GET /sync/all-items/all/plantowatch"
    private func rows(_ model: LibraryRoomModel) -> [String] { (model.simklWatchlist.value ?? []).map(\.id) }

    func testAFilmIsAskedAboutAndThenRemoved() async {
        let model = room()
        await model.askToRemoveFromSimkl(film)
        XCTAssertTrue(model.showsSimklRemoval)
        XCTAssertEqual(model.simklRemoval?.title, "Remove from Simkl?")
        XCTAssertEqual(model.simklRemoval?.message, "Simkl also deletes this film's watch history and rating.")
        XCTAssertEqual(calls, [], "nothing is sent for a question")
        XCTAssertEqual(rows(model), [film.id, show.id])

        await model.removeFromSimkl(film)
        XCTAssertEqual(calls, [look, #"POST /sync/history/remove {"movies":[{"ids":{"imdb":"tt0111161"}}]}"#])
        XCTAssertEqual(rows(model), [show.id])
    }

    func testTheRemoteGoesToTheTitleNextToTheRemovedOne() async {
        let model = room()
        let order = model.entries(for: .simklWatchlist).map(\.item.id)
        XCTAssertEqual(order.count, 2)
        for (gone, next) in [(order[0], order[1]), (order[1], order[0])] {
            let item = gone == film.id ? film : show
            model.simklWatchlist = .loaded([film, show]); model.simklNext = nil
            model.simklFocus = nil
            await model.removeFromSimkl(item)
            XCTAssertNil(model.simklNext, "the remote was elsewhere")
            model.simklWatchlist = .loaded([film, show])
            model.simklFocus = gone
            await model.removeFromSimkl(item)
            XCTAssertEqual(model.simklNext, next)
        }
        model.simklWatchlist = .loaded([film]); model.simklNext = nil; model.simklFocus = film.id
        await model.removeFromSimkl(film)
        XCTAssertNil(model.simklNext, "nothing is left")
    }

    func testAShowWithNothingWatched() async {
        let model = room()
        await model.askToRemoveFromSimkl(show)
        XCTAssertEqual(model.simklRemoval?.kind, .question)
        XCTAssertEqual(model.simklRemoval?.message, "Simkl also deletes this show's rating.")
        XCTAssertEqual(calls, [look])
        XCTAssertEqual(rows(model), [film.id, show.id])

        await model.removeFromSimkl(show)
        XCTAssertEqual(calls, [look, look, #"POST /sync/history/remove {"shows":[{"ids":{"imdb":"tt0944947"}}]}"#])
        XCTAssertEqual(rows(model), [film.id])
    }

    func testAShowWithWatchedEpisodesStays() async {
        let model = room(watched: "3")
        await model.askToRemoveFromSimkl(show)
        XCTAssertTrue(model.showsSimklRemoval)
        XCTAssertEqual(model.simklRemoval?.kind, .hasWatchedEpisodes)
        XCTAssertEqual(model.simklRemoval?.message, "This show has watched episodes on Simkl, so Pier can't remove it from the list. You can remove it on Simkl.")
        // Watched while the question was open.
        await model.removeFromSimkl(show)
        XCTAssertEqual(model.simklRemoval?.kind, .hasWatchedEpisodes)
        XCTAssertEqual(calls, [look, look], "only looked, nothing sent")
        XCTAssertEqual(rows(model), [film.id, show.id])
    }

    func testNotKnowingSendsNothing() async {
        let offline = room(fails: ["GET"])
        await offline.askToRemoveFromSimkl(show)
        XCTAssertEqual(offline.simklRemoval?.kind, .problem(PlainError.network(.notConnectedToInternet)))
        await offline.removeFromSimkl(film)
        XCTAssertEqual(rows(offline), [film.id, show.id])

        // Simkl answers, but without the number of watched episodes.
        let silent = room(watched: "null")
        await silent.askToRemoveFromSimkl(show)
        guard case .problem = silent.simklRemoval?.kind else { return XCTFail("\(String(describing: silent.simklRemoval))") }
        XCTAssertEqual(calls, [look, look, look])
        XCTAssertEqual(rows(silent), [film.id, show.id])
    }

    private func until(_ what: String, _ isTrue: () -> Bool) async {
        for _ in 0..<500 where !isTrue() { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(isTrue(), what)
    }

    func testTooSlowIsSaidAndASecondPressSendsNothing() async {
        let model = room()
        model.simklPatience = 0.3
        XCTAssertEqual(LibraryRoomModel().simklPatience, 8)
        waits["GET"] = { try? await Task.detached { try await Task.sleep(for: .seconds(1)) }.value }
        let press = Task { await model.askToRemoveFromSimkl(show) }
        await until("busy") { model.simklBusy == show.id && calls.count == 1 }
        await model.askToRemoveFromSimkl(show)
        await model.askToRemoveFromSimkl(film)
        await model.removeFromSimkl(show)
        XCTAssertFalse(model.showsSimklRemoval)
        await until("told") { model.showsSimklRemoval }
        XCTAssertEqual(model.simklRemoval?.kind, .problem(PlainError.network(.timedOut)))
        model.showsSimklRemoval = false
        await press.value
        XCTAssertNil(model.simklBusy)
        XCTAssertFalse(model.showsSimklRemoval, "a late answer asks nothing")
        XCTAssertEqual(calls, [look])
        XCTAssertEqual(rows(model), [film.id, show.id])
    }

    func testRemovingTwiceSendsOnce() async {
        let model = room()
        waits["POST"] = { try? await Task.sleep(for: .milliseconds(200)) }
        let press = Task { await model.removeFromSimkl(film) }
        await until("sent") { calls.count == 2 }
        XCTAssertEqual(model.simklBusy, film.id)
        await model.removeFromSimkl(film)
        await press.value
        XCTAssertEqual(calls.filter { $0.hasPrefix("POST") }.count, 1)
        XCTAssertEqual(rows(model), [show.id])
    }

    func testAfterTheWordsOnlyTheListTakesTheRowAway() async {
        func slowRemoval(_ model: LibraryRoomModel) async {
            calls = []
            model.simklPatience = 0.3
            waits["POST"] = { try? await Task.detached { try await Task.sleep(for: .seconds(1)) }.value }
            let press = Task { await model.removeFromSimkl(film) }
            await until("told") { model.showsSimklRemoval }
            XCTAssertEqual(rows(model), [film.id, show.id])
            await press.value
            XCTAssertEqual(calls.map { $0.hasPrefix("POST") }, [false, true, false], "looked, sent once, looked again")
        }
        // Simkl says it is done, but still lists it.
        let kept = room()
        await slowRemoval(kept)
        XCTAssertEqual(rows(kept), [film.id, show.id])

        let gone = room()
        let look = Task { await until("sent") { calls.count == 2 }; listAfter = #"{"movies": [], "shows": []}"# }
        await slowRemoval(gone)
        await look.value
        XCTAssertEqual(rows(gone), [show.id])
    }

    func testNothingIsSentOnceTheTimeIsUp() async {
        let model = room()
        model.simklPatience = 0.3
        waits["GET"] = { try? await Task.detached { try await Task.sleep(for: .seconds(1)) }.value }
        await model.removeFromSimkl(film)
        XCTAssertEqual(calls, [look, look], "it looked too slowly, so it never sent the removal")
        XCTAssertEqual(rows(model), [film.id, show.id])
    }

    func testRetriesEndWithTheTime() async {
        final class Count: @unchecked Sendable { var calls = 0; var timeout: TimeInterval? }
        let count = Count(), start = Date()
        let api = SimklAPI { _, _, _, _, timeout in
            count.calls += 1
            count.timeout = timeout
            return IntegrationResponse(status: 503, headers: [:], data: Data())
        }
        do {
            _ = try await api.request("/x", authed: false, until: Date(timeIntervalSinceNow: 2.5))
            XCTFail("no answer expected")
        } catch { XCTAssertEqual(error.plainMessage, PlainError.answer("Simkl", 503)) }
        XCTAssertLessThan(Date().timeIntervalSince(start), 2.6)
        XCTAssertTrue((1...2).contains(count.calls), "\(count.calls)")
        XCTAssertLessThanOrEqual(count.timeout ?? 99, 2.5)

        let before = count.calls
        do { _ = try await api.request("/x", authed: false, until: Date(timeIntervalSinceNow: -1)); XCTFail("too late") } catch {}
        XCTAssertEqual(count.calls, before, "nothing is sent after the time")
    }

    func testTheRowStaysWhenSimklRefuses() async {
        let model = room(fails: ["POST"])
        await model.removeFromSimkl(film)
        XCTAssertEqual(model.simklRemoval?.kind, .problem(PlainError.network(.notConnectedToInternet)))
        XCTAssertEqual(rows(model), [film.id, show.id])
    }
}
