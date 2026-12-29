import XCTest
@testable import Harbor

/// iOS holds only so many alerts, so Pier hands it the next twelve; the rest have to follow.
@MainActor
final class LiveRemindersTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_790_000_000)
    private func reminder(_ hours: Int) -> LiveReminder {
        let start = Int(now.timeIntervalSince1970) + hours * 3600
        return LiveReminder(channelID: "p::1", channelName: "Harbor One", title: "Show \(hours)", start: start, end: start + 1800)
    }

    func testTheThirteenthFollowsWhenOneHasCome() {
        let all = (1...14).map(reminder), waiting = Set(all.prefix(12).map(\.id))
        XCTAssertEqual(LiveReminders.missing(all, waiting: waiting, lead: 5, now: now), [])
        let later = now.addingTimeInterval(3600)
        XCTAssertEqual(LiveReminders.missing(all, waiting: Set(all[1...11].map(\.id)), lead: 5, now: later), [all[12]])
    }

    /// The real queue: twelve wait, and when the first has come the thirteenth is handed over.
    func testTheQueueIsFilledUpAgain() async {
        let alerts = HeldAlerts(), store = LiveReminders.shared
        XCTAssertEqual(store.reminders, [])
        store.queue = alerts
        let channel = LiveChannel(id: "test::1", playlistID: "test", name: "Harbor One", url: "")
        // The first starts so soon that its alert is no longer ahead of it.
        let starts = [120] + (1...13).map { $0 * 7200 }, now = Int(Date().timeIntervalSince1970)
        for start in starts { await store.toggle(EPGProgramme(start: now + start, end: now + start + 1800, title: "Show"), on: channel) }
        func id(_ i: Int) -> String { "harbor.live." + LiveReminder.key(channel.id, now + starts[i]) }
        XCTAssertEqual(alerts.ids, (0..<12).map(id).sorted())
        alerts.removePendingNotificationRequests(withIdentifiers: [id(0)])
        await store.topUp()
        XCTAssertEqual(alerts.ids, (1..<13).map(id).sorted())
        store.forget(playlistID: "test")
        for _ in 0..<100 where !alerts.ids.isEmpty { try? await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(alerts.ids, [])
        store.queue = nil
    }

    /// Four minutes ahead of the start, the five minute alert has been: it must not come a second time.
    func testAnAlertThatHasComeIsNotSetAgain() {
        XCTAssertEqual(LiveReminders.missing([reminder(1)], waiting: [], lead: 5, now: now.addingTimeInterval(56 * 60)), [])
    }
}
