import Foundation
import Observation
import SwiftUI
import UserNotifications

/// What Pier needs of iOS's queue of alerts.
protocol AlertQueue {
    func requestAuthorization(options: UNAuthorizationOptions) async throws -> Bool
    func pendingNotificationRequests() async -> [UNNotificationRequest]
    func add(_ request: UNNotificationRequest) async throws
    func removePendingNotificationRequests(withIdentifiers identifiers: [String])
}
extension UNUserNotificationCenter: AlertQueue {}

/// "Tell me when this programme starts." Local notifications only.
struct LiveReminder: Codable, Hashable, Identifiable, Sendable {
    var channelID: String
    var channelName: String
    var title: String
    var start: Int
    var end: Int
    var id: String { Self.key(channelID, start) }
    static func key(_ channelID: String, _ start: Int) -> String { "\(channelID)|\(start)" }
}

@MainActor
@Observable
final class LiveReminders {
    static let shared = LiveReminders()
    private static let prefix = "harbor.live."
    private static let file = "livetv-reminders.json"
    /// Minutes ahead; 0 only when it starts.
    static let leads = [0, 5, 10, 15, 30]
    /// iOS keeps 64 pending alerts per app; episodes and sports use most of them.
    private static let limit = 12

    private(set) var reminders: [LiveReminder]
    private(set) var denied = false
    var lead: Int { didSet { UserDefaults.standard.set(lead, forKey: "live.reminderLead"); Task { await schedule() } } }
    /// Stands in for iOS in the tests.
    @ObservationIgnored var queue: (any AlertQueue)?
    @ObservationIgnored private var center: any AlertQueue { queue ?? UNUserNotificationCenter.current() }

    private static func stored() -> [LiveReminder] {
        let now = Int(Date().timeIntervalSince1970)
        return (Storage.restore([LiveReminder].self, from: file) ?? []).filter { $0.end > now }
    }
    /// The file couldn't be opened before.
    func openAgain() { if Storage.isClosed(Self.file) { reminders = Self.stored() } }

    private init() {
        reminders = Self.stored()
        lead = UserDefaults.standard.object(forKey: "live.reminderLead") as? Int ?? 5
    }

    var upcoming: [LiveReminder] {
        let now = Int(Date().timeIntervalSince1970)
        return reminders.filter { $0.end > now }.sorted { $0.start < $1.start }
    }

    func has(_ programme: EPGProgramme, on channel: LiveChannel) -> Bool {
        let id = LiveReminder.key(channel.id, programme.start)
        return reminders.contains { $0.id == id }
    }

    func toggle(_ programme: EPGProgramme, on channel: LiveChannel) async {
        let reminder = LiveReminder(channelID: channel.id, channelName: channel.name, title: programme.title, start: programme.start, end: programme.end)
        if has(programme, on: channel) { return remove(reminder.id) }
        let allowed = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        denied = !allowed
        guard allowed else { return }
        reminders.append(reminder)
        Haptics.success()
        await save()
    }

    func remove(_ id: String) {
        reminders.removeAll { $0.id == id }
        Task { await save() }
    }

    func forget(playlistID: String) {
        guard reminders.contains(where: { $0.channelID.hasPrefix(playlistID + "::") }) else { return }
        reminders.removeAll { $0.channelID.hasPrefix(playlistID + "::") }
        Task { await save() }
    }

    private func save() async {
        Storage.save(reminders, to: Self.file)
        await schedule()
    }

    /// The next few whose alert has yet to come, less those that are waiting in iOS already.
    static func missing(_ reminders: [LiveReminder], waiting: Set<String>, lead: Int, now: Date = Date(), limit: Int = LiveReminders.limit) -> [LiveReminder] {
        reminders.filter { Double($0.start - lead * 60) > now.timeIntervalSince1970 }.sorted { $0.start < $1.start }.prefix(limit)
            .filter { !waiting.contains($0.id) }
    }

    /// As alerts come, later reminders take their places. Nothing is taken away here: an alert that has just come would come again.
    func topUp() async {
        guard !reminders.isEmpty else { return }
        let waiting = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Self.prefix) }
        for reminder in Self.missing(reminders, waiting: Set(waiting.map { String($0.dropFirst(Self.prefix.count)) }), lead: lead) { await add(reminder) }
    }

    /// The next few, soonest first. Called after every change.
    func schedule() async {
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Self.prefix) }
        center.removePendingNotificationRequests(withIdentifiers: old)
        let now = Date()
        for reminder in upcoming.filter({ Double($0.start) > now.timeIntervalSince1970 }).prefix(Self.limit) { await add(reminder, now: now) }
    }

    private func add(_ reminder: LiveReminder, now: Date = Date()) async {
        let start = Date(timeIntervalSince1970: TimeInterval(reminder.start))
        let ahead = start.addingTimeInterval(Double(-lead) * 60)
        let moment = ahead > now ? ahead : start
        let content = UNMutableNotificationContent()
        content.title = reminder.title
        content.body = moment == start ? "Starting now on \(reminder.channelName)."
            : "Starts at \(start.formatted(date: .omitted, time: .shortened)) on \(reminder.channelName)."
        content.sound = .default
        let parts = Calendar.current.dateComponents([.timeZone, .year, .month, .day, .hour, .minute, .second], from: moment)
        try? await center.add(UNNotificationRequest(identifier: Self.prefix + reminder.id, content: content,
                                                    trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
    }
}

/// The reminders that are set, and how early they come.
struct LiveRemindersView: View {
    @State private var store = LiveReminders.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            Section {
                SettingPicker("Tell me", selection: $store.lead) {
                    ForEach(LiveReminders.leads, id: \.self) { Text($0 == 0 ? "When it starts" : "\($0) minutes before").tag($0) }
                }
                .harborRows()
            }
            Section {
                ForEach(store.upcoming) { reminder in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(reminder.title).font(Studio.wins(.live) ? .studio(Studio.bodySize, .medium) : .body).foregroundStyle(Color.ink)
                        Text("\(Date(timeIntervalSince1970: TimeInterval(reminder.start)).formatted(.dateTime.weekday(.wide).hour().minute())) \u{00B7} \(reminder.channelName)")
                            .font(Studio.wins(.live) ? .studio(Studio.metaSize) : .footnote).foregroundStyle(Color.inkMuted)
                    }
                    .harborRows()
                    .swipeActions { Button("Remove", systemImage: "trash", role: .destructive) { store.remove(reminder.id) } }
                }
            } footer: {
                Text(store.upcoming.isEmpty ? "Open a programme in the TV guide and tap Remind me." : "Swipe left to remove one.")
            }
        }
        .scrollContentBackground(.hidden)
        .harborBackground()
        .navigationTitle("Reminders")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .tint(Color.accent)
    }
}
